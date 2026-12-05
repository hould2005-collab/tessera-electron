package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	// maxInput is how much input may wait for a program that isn't reading.
	maxInput = 1 << 20
	// A pane's budget is kept within these, so that no client's queue has to
	// take more than it can count.
	minBudget, maxBudget = 1 << 10, 64 << 20
	// recordCost is what a record takes in a replay beside its data: a
	// frame's header and the pane's id. It counts against the budget, so a
	// history of one-byte reads is no larger on the wire than any other.
	recordCost = 9
	// redrawGrace is the least a forced redraw's first size stays: output
	// seen sooner may have been on its way before the resize.
	redrawGrace = 50 * time.Millisecond
)

func sizeOK(cols, rows int) bool {
	return cols >= 1 && rows >= 1 && cols <= 0xffff && rows <= 0xffff
}

// A record is one step of the kept history: 'o' with output as it was read
// from the PTY, or 'z' with a size, in the order they happened. Replaying
// both lets the client's terminal reflow as one attached all along did.
type record struct {
	kind byte
	data []byte
}

// A pane is one program on its PTY. Its fields are guarded by the server's
// mutex, but for the input queue.
type pane struct {
	s        *server
	id       uint32
	cmd      *exec.Cmd
	dir      string
	tag      string
	place    json.RawMessage
	pty, tty *os.File // the master, and the slave kept open (see wait)
	budget   int

	cols, rows           int
	startCols, startRows int // the size where the kept history starts
	hist                 []record
	kept                 int     // bytes of output in hist
	cost                 int     // what hist takes in a replay: held to the budget
	dropped              int64   // bytes of output no longer in hist
	trim                 *parser // has read the dropped output
	cur                  *parser // has read all output
	clients              map[*client]bool
	midSeq               map[*client]bool // attached inside a sequence longer than the budget: sent nothing of it
	driver               *client          // the one client whose terminal answers the program's queries
	standby              []*client        // attached to drive it only when nobody does, oldest first
	answered             int
	drew                 chan struct{} // closed at the next output, for a forced redraw

	input  chan []byte
	queued atomic.Int64

	// What the program says of itself (attention.go).
	facts                          facts
	fpgid                          int       // the foreground group at the last read
	telling                        bool      // the facts go out when tellEvery has passed
	toldAt                         time.Time // when they last went out
	kittyID, kittyTitle, kittyBody string    // an OSC 99 notice still coming in parts

	closing  bool // asked to close: it goes when it has ended, unseen
	ended    bool
	status   int
	dead     chan struct{} // closed when the program has exited
	over     chan struct{} // closed when the pane has ended: its last output is in
	readDone chan struct{}
}

type paneSpec struct {
	Tag    string          `json:"tag"`
	Place  json.RawMessage `json:"place"`
	Cmd    []string        `json:"cmd"`
	Dir    string          `json:"dir"`
	Cols   int             `json:"cols"`
	Rows   int             `json:"rows"`
	Env    []string        `json:"env"`
	Budget int             `json:"budget"`
}

type paneInfo struct {
	ID        uint32          `json:"id"`
	Command   []string        `json:"command"`
	Folder    string          `json:"folder"`
	Pid       int             `json:"pid"`
	Cols      int             `json:"cols"`
	Rows      int             `json:"rows"`
	Ended     bool            `json:"ended"`
	Status    *int            `json:"status"` // null while it runs
	Clients   int             `json:"clients"`
	Driven    bool            `json:"driven"`
	Alt       bool            `json:"alt"`
	KeptBytes int             `json:"keptBytes"`
	Trimmed   bool            `json:"trimmed"`
	Answered  int             `json:"answered"`
	Tag       string          `json:"tag,omitempty"`
	Place     json.RawMessage `json:"place,omitempty"`
	Attention facts           `json:"attention"`
}

const (
	maxTag   = 256
	maxPlace = 512
)

// start runs a pane's program. It takes no lock, so a folder that hangs
// stalls only this; the pane isn't the session's until add.
func (s *server) start(spec paneSpec, id uint32) (*pane, error) {
	if spec.Budget == 0 {
		spec.Budget = defaultBudget
	}
	switch {
	case len(spec.Cmd) == 0 || !sizeOK(spec.Cols, spec.Rows):
		return nil, errors.New("a pane needs a command and a size of 1 to 65535")
	case spec.Budget < minBudget || spec.Budget > maxBudget:
		return nil, errors.New("a pane's budget is 1 KB to 64 MB")
	case len(spec.Tag) > maxTag || len(spec.Place) > maxPlace:
		return nil, errors.New("a pane's tag is at most 256 bytes, and its place 512")
	}
	if string(spec.Place) == "null" {
		spec.Place = nil
	}
	if spec.Dir == "" {
		spec.Dir = s.folder
	}
	master, slave, err := openPTY()
	if err == nil {
		if err = setSize(master, spec.Cols, spec.Rows); err != nil {
			master.Close()
			slave.Close()
		}
	}
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(spec.Cmd[0], spec.Cmd[1:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	cmd.Dir = spec.Dir
	cmd.Env = append(append([]string{}, s.env...), "TERM=xterm-256color")
	cmd.Env = append(append(cmd.Env, spec.Env...), "TESSERA_SESSION="+s.name, fmt.Sprint("TESSERA_PANE=", id))
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	if err := cmd.Start(); err != nil {
		master.Close()
		slave.Close()
		return nil, err
	}
	p := &pane{
		s: s, id: id, cmd: cmd, dir: spec.Dir, tag: spec.Tag, place: spec.Place, pty: master, tty: slave, budget: spec.Budget,
		cols: spec.Cols, rows: spec.Rows, startCols: spec.Cols, startRows: spec.Rows,
		trim: newParser(), cur: newParser(), clients: map[*client]bool{}, midSeq: map[*client]bool{},
		input: make(chan []byte, 1024), dead: make(chan struct{}), over: make(chan struct{}), readDone: make(chan struct{}),
		facts: newFacts(),
	}
	p.cur.query = p.answer
	p.cur.told, p.cur.bell = p.told, p.rang
	return p, nil
}

// add makes a started pane the session's. Call with s.mu held, or before the server runs.
func (s *server) add(p *pane) {
	s.panes[p.id] = p
	go p.read()
	go p.write()
	go p.wait()
}

func (p *pane) info() paneInfo {
	i := paneInfo{
		ID: p.id, Command: p.cmd.Args, Folder: p.dir, Pid: p.cmd.Process.Pid, Cols: p.cols, Rows: p.rows,
		Ended: p.ended, Clients: len(p.clients), Driven: p.driver != nil,
		Alt: p.cur.alt, KeptBytes: p.kept, Trimmed: p.dropped > 0, Answered: p.answered,
		Tag: p.tag, Place: p.place, Attention: p.facts,
	}
	if p.ended {
		i.Status = &p.status
	}
	return i
}

func (p *pane) read() {
	defer close(p.readDone)
	buf := make([]byte, 32<<10)
	for {
		n, err := p.pty.Read(buf)
		if n > 0 {
			data := append([]byte(nil), buf[:n]...)
			p.s.mu.Lock()
			if !p.ended { // what a program left behind writes after the end isn't the pane's
				if p.drew != nil {
					close(p.drew)
					p.drew = nil
				}
				p.front() // before the output, which its reports came from
				p.cur.feed(data)
				p.hist = append(p.hist, record{'o', data})
				p.kept += n
				p.cost += n + recordCost
				p.trimHistory()
				p.send(data)
			}
			p.s.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

// write is the only writer to the program, so that a program that has
// stopped reading stalls this goroutine and nothing else.
func (p *pane) write() {
	for {
		select {
		case b := <-p.input:
			_, err := p.pty.Write(b)
			p.queued.Add(-int64(len(b)))
			if err != nil {
				return
			}
		case <-p.over:
			return
		}
	}
}

// enqueue never waits. It says no when the program is too far behind.
func (p *pane) enqueue(b []byte) bool {
	if n := p.queued.Load(); n > 0 && n+int64(len(b)) > maxInput {
		return false
	}
	select {
	case p.input <- b:
		p.queued.Add(int64(len(b)))
		return true
	default:
		return false
	}
}

func (p *pane) wait() {
	p.cmd.Wait()
	close(p.dead)
	status := 0
	if ws, ok := p.cmd.ProcessState.Sys().(syscall.WaitStatus); ok {
		status = ws.ExitStatus()
		if ws.Signaled() {
			status = 128 + int(ws.Signal())
		}
	}
	// The slave was kept open because on macOS output the program wrote just
	// before exiting is thrown away when the last slave closes. So first let
	// the reader take what is pending; then close the slave, which ends the
	// reader unless something the program started still has the terminal.
	for i := 0; i < 200 && pending(p.pty) > 0; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	p.tty.Close()
	select {
	case <-p.readDone:
	case <-time.After(200 * time.Millisecond):
	}

	s := p.s
	s.mu.Lock()
	p.ended, p.status = true, status
	close(p.over)
	p.noteEnd()
	s.all(paneFrame('x', p.id, []byte(fmt.Sprint(status))))
	// Kept, with its output and status, until a driver has seen it: the app
	// may be away. Unless the app asked for the end.
	if p.closing || s.killed {
		s.forget(p)
	}
	s.mu.Unlock()
	p.pty.Close()
}

// send hands a read of output to the clients. One that attached inside a
// sequence longer than the budget had an empty replay: it gets nothing until
// the sequence ends, and then only what follows it. The history is empty
// until then, and then holds just that (trimHistory). A tail longer than the
// budget is cut by the same trim, so that client gets what a fresh attach
// would, less the modes set in what was cut: only with a budget below a read.
func (p *pane) send(data []byte) {
	if len(p.midSeq) == 0 {
		p.broadcast(paneFrame('o', p.id, data))
		return
	}
	var tail []byte
	if len(p.hist) > 0 {
		tail = p.hist[len(p.hist)-1].data
	}
	for c := range p.clients {
		switch {
		case !p.midSeq[c]:
			c.send(paneFrame('o', p.id, data))
		case len(p.hist) > 0:
			delete(p.midSeq, c)
			c.send(paneFrame('o', p.id, tail))
		}
	}
}

func (p *pane) broadcast(f []byte) {
	for c := range p.clients {
		c.send(f)
	}
}

// answer replies to a query in the output while no driver's terminal is
// there to do it, because programs wait for the reply.
//
// Known limit: the cursor's position (DSR 6) is not answered. That would
// need a model of the screen. A program that asks for it while the app is
// away waits out its own timeout.
func (p *pane) answer(q string) {
	if p.driver != nil {
		return
	}
	var reply string
	switch q {
	case "da1":
		reply = "\x1b[?62;22c"
	case "dsr5":
		reply = "\x1b[0n" // the terminal is fine
	case "7501": // what OSC 7501 says, as zellij answers: Claude Code reports only to a terminal that answers
		reply = "\x1b]7501;" + statusAnswer + "\x1b\\"
	case "7501bel":
		reply = "\x1b]7501;" + statusAnswer + "\x07"
	default: // an OSC's number: the colours the app last gave
		if p.s.colours[q] == "" {
			return
		}
		reply = "\x1b]" + q + ";" + p.s.colours[q] + "\x1b\\"
	}
	if p.enqueue([]byte(reply)) {
		p.answered++
	}
}

// trimHistory keeps the history within the budget, less what it takes to
// start where a fresh terminal can: not inside an escape sequence, a string
// or a character. A sequence longer than the whole budget empties the
// history; what comes next is then passed over until the sequence ends.
func (p *pane) trimHistory() {
	for len(p.hist) > 0 && (p.cost > p.budget || !p.trim.ground()) {
		r := &p.hist[0]
		n := 0
		switch {
		case r.kind == 'z':
			p.startCols = int(binary.BigEndian.Uint16(r.data))
			p.startRows = int(binary.BigEndian.Uint16(r.data[2:]))
			p.cost -= len(r.data)
			r.data = nil
		case p.cost > p.budget:
			n = min(len(r.data), p.cost-p.budget)
			p.trim.feed(r.data[:n])
		default:
			n = p.trim.feedUntilGround(r.data)
		}
		p.kept -= n
		p.cost -= n
		p.dropped += int64(n)
		if r.data = r.data[n:]; len(r.data) == 0 {
			p.cost -= recordCost
			p.hist[0] = record{}
			p.hist = p.hist[1:]
		}
	}
}

func (p *pane) resize(cols, rows int) bool {
	if !sizeOK(cols, rows) || (cols == p.cols && rows == p.rows) {
		return false
	}
	p.cols, p.rows = cols, rows
	setSize(p.pty, cols, rows)
	// Sizes with no output between them are one step: only the last shows.
	if n := len(p.hist); n > 0 && p.hist[n-1].kind == 'z' {
		p.hist[n-1].data = sizeBytes(cols, rows)
	} else {
		p.hist = append(p.hist, record{'z', sizeBytes(cols, rows)})
		p.cost += 4 + recordCost
	}
	return true
}

// setDriver gives the pane to c. There is one driver, so that one terminal
// answers the program; the one before is told, and can take the pane back.
func (p *pane) setDriver(c *client) {
	if p.driver == c {
		return
	}
	if p.driver != nil {
		p.driver.send(paneFrame('d', p.id, []byte{0}))
	}
	p.driver = c
	c.send(paneFrame('d', p.id, []byte{1}))
}

// dropStandby takes c off the pane's standby clients.
func (p *pane) dropStandby(c *client) {
	for i, o := range p.standby {
		if o == c {
			p.standby = append(p.standby[:i:i], p.standby[i+1:]...)
			return
		}
	}
}

// handOver gives a pane whose driver has gone to its oldest standby client,
// so a terminal still answers the program: hold answers only some queries.
func (p *pane) handOver() {
	if p.driver == nil && len(p.standby) > 0 {
		p.setDriver(p.standby[0])
	}
}

// attach replays the pane to c and puts it among the pane's live clients,
// under one hold of the lock, so no output falls between or comes twice.
func (p *pane) attach(c *client, body []byte) {
	var a struct {
		Cols, Rows int
		Redraw     string
		Standby    bool
	}
	json.Unmarshal(body, &a)
	if !p.clients[c] {
		c.grow(p.budget)
	}
	standby := c.driver && a.Standby
	p.dropStandby(c)
	switch {
	case standby:
		// A terminal kept for a pane nobody shows (the app's headless one):
		// it drives only a pane nobody drives, has no say in its size, and
		// gets it again whenever the driver goes (handOver).
		p.standby = append(p.standby, c)
		if p.driver == nil {
			p.setDriver(c)
		}
	case c.driver:
		p.setDriver(c)
		if !p.ended && p.resize(a.Cols, a.Rows) {
			p.broadcast(paneFrame('z', p.id, sizeBytes(p.cols, p.rows)))
		}
	}
	// A full-screen program whose switch to the alternate screen has been
	// trimmed away drew its screen before the kept history starts. Only the
	// program can draw it again.
	redraw := c.driver && !standby && !p.ended && (a.Redraw == "always" ||
		(a.Redraw != "never" && p.cur.alt && p.cur.altAt <= p.dropped))
	c.send(paneFrame('z', p.id, sizeBytes(p.startCols, p.startRows)))
	if pre := p.trim.prefix(); p.dropped > 0 && len(pre) > 0 {
		c.send(paneFrame('o', p.id, pre))
	}
	for _, r := range p.hist {
		c.send(paneFrame(r.kind, p.id, r.data))
	}
	c.send(paneFrame('l', p.id, jsonOf(map[string]any{
		"cols": p.cols, "rows": p.rows, "trimmed": p.dropped > 0, "keptBytes": p.kept,
		"redraw": redraw, "driver": p.driver == c, "ended": p.ended,
	})))
	p.clients[c] = true
	if !p.trim.ground() {
		p.midSeq[c] = true
	}
	if p.ended {
		c.send(paneFrame('x', p.id, []byte(fmt.Sprint(p.status))))
	}
	if redraw {
		go p.forceRedraw()
	}
}

// forceRedraw makes the program draw its screen again the only way a
// terminal can ask: two changes of size, so SIGWINCH arrives with a size that
// really differs. The size goes back when the program has drawn at the first
// one, or after half a second: sooner, a slow program would see only the
// size it already had. And never sooner than a moment (redrawGrace), since
// the first output after the resize may have been on its way before it.
// They aren't recorded: the size ends where it began.
//
// Known limit: a program that prints all the time gets its size back after
// that moment whether or not it has handled the first SIGWINCH by then. It
// still gets both signals; one that redraws only when the size it reads has
// changed may then not redraw.
func (p *pane) forceRedraw() {
	s := p.s
	s.mu.Lock()
	if p.ended || p.drew != nil {
		s.mu.Unlock()
		return
	}
	rows := p.rows - 1
	if rows < 1 {
		rows = p.rows + 1
	}
	setSize(p.pty, p.cols, rows)
	drew := make(chan struct{})
	p.drew = drew
	s.mu.Unlock()
	late := time.After(500 * time.Millisecond)
	time.Sleep(redrawGrace)
	select {
	case <-drew:
	case <-late:
	}
	s.mu.Lock()
	if p.drew == drew {
		p.drew = nil
	}
	if !p.ended {
		setSize(p.pty, p.cols, p.rows)
	}
	s.mu.Unlock()
}

// hangup tells the program to end, and makes it after two seconds.
func (p *pane) hangup() {
	// The program leads its own session, so its pid names its process group.
	pid := p.cmd.Process.Pid
	syscall.Kill(-pid, syscall.SIGHUP)
	go func() {
		select {
		case <-p.dead: // its pid may be another's by now
		case <-time.After(2 * time.Second):
			syscall.Kill(-pid, syscall.SIGKILL)
		}
	}()
}
