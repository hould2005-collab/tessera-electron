package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
)

// A record is one step of the kept history: 'o' with output as it was read
// from the PTY, or 'z' with a size, in the order they happened. Replaying
// both lets the client's terminal reflow as one attached all along did.
type record struct {
	kind byte
	data []byte
}

type server struct {
	opt *options
	ln  net.Listener
	pty *os.File
	cmd *exec.Cmd

	mu                   sync.Mutex
	cols, rows           int
	startCols, startRows int // the size where the kept history starts
	hist                 []record
	kept                 int     // bytes of output in hist
	dropped              int64   // bytes of output no longer in hist
	trim                 *parser // has read the dropped output
	cur                  *parser // has read all output
	clients              map[*client]bool
	drivers              int // clients that aren't observers
	answered             int
	done                 bool

	input chan []byte
}

type client struct {
	conn     net.Conn
	observer bool

	mu      sync.Mutex
	cond    *sync.Cond
	queue   [][]byte
	queued  int
	limit   int
	closing bool
	flushed chan struct{}
}

func newClient(conn net.Conn, limit int) *client {
	c := &client{conn: conn, limit: limit, flushed: make(chan struct{})}
	c.cond = sync.NewCond(&c.mu)
	go c.write()
	return c
}

// send never waits for the client. One that has fallen a whole queue behind
// is cut off: it can attach again and get a replay, and the PTY's reader
// must not stall on it.
func (c *client) send(b []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closing {
		return
	}
	if c.queued+len(b) > c.limit {
		c.closing, c.queue = true, nil
		c.conn.Close()
	} else {
		c.queue = append(c.queue, b)
		c.queued += len(b)
	}
	c.cond.Signal()
}

// finish closes the connection once what is queued has been written.
func (c *client) finish() {
	c.mu.Lock()
	c.closing = true
	c.cond.Signal()
	c.mu.Unlock()
}

func (c *client) write() {
	defer close(c.flushed)
	defer c.conn.Close()
	for {
		c.mu.Lock()
		for len(c.queue) == 0 && !c.closing {
			c.cond.Wait()
		}
		if len(c.queue) == 0 {
			c.mu.Unlock()
			return
		}
		b := c.queue[0]
		c.queue = c.queue[1:]
		c.queued -= len(b)
		c.mu.Unlock()
		if _, err := c.conn.Write(b); err != nil {
			return
		}
	}
}

func cmdServe(o *options) int {
	var ready *os.File
	if os.Getenv(readyEnv) != "" {
		syscall.CloseOnExec(3) // the program mustn't hold `hold new`'s pipe open
		ready = os.NewFile(3, "ready")
	}
	say := func(msg string) {
		if ready != nil {
			ready.WriteString(msg)
			ready.Close()
		} else if msg != "ok" {
			fmt.Fprintln(os.Stderr, "hold:", msg)
		}
	}
	s, err := startServer(o)
	if err != nil {
		say(err.Error())
		return 1
	}
	say("ok")
	return s.run()
}

func startServer(o *options) (*server, error) {
	if conn, err := net.Dial("unix", o.sock); err == nil {
		conn.Close()
		return nil, errors.New("a server already answers on " + o.sock)
	}
	// A socket nothing answers on is left from a server that died; anything else at the path
	// isn't ours to remove.
	if fi, err := os.Lstat(o.sock); err == nil {
		if fi.Mode()&os.ModeSocket == 0 {
			return nil, errors.New(o.sock + " is there and is not a socket")
		}
		os.Remove(o.sock)
	}
	ln, err := net.Listen("unix", o.sock)
	if err != nil {
		return nil, err
	}
	master, slave, err := openPTY()
	if err == nil {
		err = setSize(master, o.cols, o.rows)
	}
	if err != nil {
		ln.Close()
		return nil, err
	}
	cmd := exec.Command(o.cmd[0], o.cmd[1:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	cmd.Dir = o.dir
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, readyEnv+"=") {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	cmd.Env = append(append(cmd.Env, "TERM=xterm-256color"), o.env...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	if err := cmd.Start(); err != nil {
		ln.Close()
		return nil, err
	}
	// The slave stays open here on purpose: on macOS, output the program
	// wrote just before exiting is thrown away when the last slave closes.
	// So the master never reads end-of-file, and run() looks at what is
	// pending instead.
	s := &server{
		opt: o, ln: ln, pty: master, cmd: cmd,
		cols: o.cols, rows: o.rows, startCols: o.cols, startRows: o.rows,
		trim: newParser(), cur: newParser(),
		clients: map[*client]bool{},
		input:   make(chan []byte, 256),
	}
	s.cur.query = s.answer
	return s, nil
}

func (s *server) run() int {
	// Caught, not ignored: an ignored signal stays ignored in the program,
	// and SIGHUP is how the program is told to end.
	sig := make(chan os.Signal, 4)
	signal.Notify(sig, syscall.SIGHUP, syscall.SIGPIPE, syscall.SIGTERM, syscall.SIGINT)
	go func() {
		for got := range sig {
			if got == syscall.SIGTERM || got == syscall.SIGINT {
				os.Remove(s.opt.sock)
				os.Exit(1) // the master closes, which hangs the program up
			}
		}
	}()
	go s.readPTY()
	go func() {
		for b := range s.input {
			s.pty.Write(b)
		}
	}()
	go func() {
		for {
			conn, err := s.ln.Accept()
			if err != nil {
				return
			}
			go s.serve(conn)
		}
	}()

	s.cmd.Wait()
	status := 0
	if ws, ok := s.cmd.ProcessState.Sys().(syscall.WaitStatus); ok {
		status = ws.ExitStatus()
		if ws.Signaled() {
			status = 128 + int(ws.Signal())
		}
	}
	// Let the reader take the program's last output (see startServer), then
	// a moment for it to hand on what it has just read.
	for i := 0; i < 200 && pending(s.pty) > 0; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)

	s.mu.Lock()
	s.done = true
	var all []*client
	for c := range s.clients {
		c.send(frame('x', []byte(fmt.Sprint(status))))
		c.finish()
		all = append(all, c)
	}
	s.mu.Unlock()
	late := time.After(2 * time.Second)
	for _, c := range all {
		select {
		case <-c.flushed:
		case <-late:
		}
	}
	s.ln.Close()
	os.Remove(s.opt.sock)
	return 0
}

func (s *server) readPTY() {
	buf := make([]byte, 32<<10)
	for {
		n, err := s.pty.Read(buf)
		if n > 0 {
			data := append([]byte(nil), buf[:n]...)
			s.mu.Lock()
			s.cur.feed(data)
			s.hist = append(s.hist, record{'o', data})
			s.kept += n
			s.trimHistory()
			s.broadcast(frame('o', data))
			s.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

func (s *server) broadcast(f []byte) {
	for c := range s.clients {
		c.send(f)
	}
}

// answer replies to a query in the output when no terminal is attached to do
// it, because some programs wait for the reply.
//
// Known limit: only DA1 and DSR 5 are answered. The cursor's position (DSR 6)
// would need a model of the screen, and the colours (OSC 10/11) are the
// client's to know. A program that asks for those while nobody is attached
// waits, or goes on without.
func (s *server) answer(reply string) {
	if s.drivers > 0 {
		return // its xterm.js answers
	}
	s.answered++
	select {
	case s.input <- []byte(reply):
	default:
	}
}

func (s *server) dropFirst() {
	r := s.hist[0]
	s.hist[0] = record{}
	s.hist = s.hist[1:]
	if r.kind == 'z' {
		s.startCols = int(binary.BigEndian.Uint16(r.data))
		s.startRows = int(binary.BigEndian.Uint16(r.data[2:]))
		return
	}
	s.trim.feed(r.data)
	s.kept -= len(r.data)
	s.dropped += int64(len(r.data))
}

func (s *server) trimHistory() {
	for s.kept > s.opt.budget && len(s.hist) > 0 {
		s.dropFirst()
	}
	// A fresh terminal can't start inside an escape sequence or a
	// character: move the start on to where the one cut through ends.
	for !s.trim.ground() && len(s.hist) > 0 {
		r := &s.hist[0]
		if r.kind == 'z' {
			s.dropFirst()
			continue
		}
		n := s.trim.feedUntilGround(r.data)
		s.kept -= n
		s.dropped += int64(n)
		if r.data = r.data[n:]; len(r.data) == 0 {
			s.hist[0] = record{}
			s.hist = s.hist[1:]
		}
	}
}

// resize is for a client that isn't an observer. Call with s.mu held.
func (s *server) resize(cols, rows int) bool {
	if cols < 1 || rows < 1 || (cols == s.cols && rows == s.rows) {
		return false
	}
	s.cols, s.rows = cols, rows
	setSize(s.pty, cols, rows)
	s.hist = append(s.hist, record{'z', sizeBytes(cols, rows)})
	return true
}

type hello struct {
	Observer bool   `json:"observer"`
	Cols     int    `json:"cols"`
	Rows     int    `json:"rows"`
	Redraw   string `json:"redraw"`
}

func (s *server) serve(conn net.Conn) {
	t, p, err := readFrame(conn, maxClientFrame)
	if err != nil {
		conn.Close()
		return
	}
	switch t {
	case 'I':
		conn.Write(frame('I', s.info()))
		conn.Close()
		return
	case 'K':
		s.kill()
		return // left open: it closes when the server exits, which is what `hold kill` waits for
	}
	var h hello
	if t != 'H' || json.Unmarshal(p, &h) != nil {
		conn.Close()
		return
	}

	c := newClient(conn, 16<<20+s.opt.budget)
	c.observer = h.Observer
	// The replay and the place among the live clients under one lock, so no
	// output falls between them or comes twice.
	s.mu.Lock()
	if s.done {
		s.mu.Unlock()
		c.finish()
		return
	}
	if !h.Observer {
		s.drivers++
		if s.resize(h.Cols, h.Rows) {
			s.broadcast(frame('z', sizeBytes(s.cols, s.rows)))
		}
	}
	// A full-screen program whose switch to the alternate screen has been
	// trimmed away drew its screen before the kept history starts. Only the
	// program can draw it again.
	redraw := !h.Observer && (h.Redraw == "always" ||
		(h.Redraw != "never" && s.cur.alt && s.cur.altAt <= s.dropped))
	c.send(frame('z', sizeBytes(s.startCols, s.startRows)))
	if pre := s.trim.prefix(); s.dropped > 0 && len(pre) > 0 {
		c.send(frame('o', pre))
	}
	for _, r := range s.hist {
		c.send(frame(r.kind, r.data))
	}
	end, _ := json.Marshal(map[string]any{
		"cols": s.cols, "rows": s.rows, "trimmed": s.dropped > 0, "keptBytes": s.kept, "redraw": redraw,
	})
	c.send(frame('l', end))
	s.clients[c] = true
	s.mu.Unlock()
	if redraw {
		go s.forceRedraw()
	}

	for {
		t, p, err := readFrame(conn, maxClientFrame)
		if err != nil {
			break
		}
		switch {
		case h.Observer:
		case t == 'i':
			s.input <- p
		case t == 'r' && len(p) == 4:
			s.mu.Lock()
			s.resize(int(binary.BigEndian.Uint16(p)), int(binary.BigEndian.Uint16(p[2:])))
			// Sent even when nothing changed, so the client that asked hears back.
			s.broadcast(frame('z', sizeBytes(s.cols, s.rows)))
			s.mu.Unlock()
		}
	}
	s.mu.Lock()
	if s.clients[c] {
		delete(s.clients, c)
		if !h.Observer {
			s.drivers--
		}
	}
	s.mu.Unlock()
	c.finish()
}

// forceRedraw makes the program draw its screen again the only way a
// terminal can ask: two changes of size, so SIGWINCH arrives with a size that
// really differs. They aren't recorded: the size ends where it began.
func (s *server) forceRedraw() {
	s.mu.Lock()
	rows := s.rows - 1
	if rows < 1 {
		rows = s.rows + 1
	}
	setSize(s.pty, s.cols, rows)
	s.mu.Unlock()
	time.Sleep(30 * time.Millisecond)
	s.mu.Lock()
	setSize(s.pty, s.cols, s.rows)
	s.mu.Unlock()
}

func (s *server) kill() {
	// The program leads its own session, so its pid names its process group.
	pid := s.cmd.Process.Pid
	syscall.Kill(-pid, syscall.SIGHUP)
	go func() {
		time.Sleep(2 * time.Second)
		syscall.Kill(-pid, syscall.SIGKILL)
	}()
}

func (s *server) info() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, _ := json.Marshal(map[string]any{
		"pid": s.cmd.Process.Pid, "serverPid": os.Getpid(),
		"cols": s.cols, "rows": s.rows,
		"clients": len(s.clients), "observers": len(s.clients) - s.drivers,
		"alt": s.cur.alt, "keptBytes": s.kept, "trimmed": s.dropped > 0, "answered": s.answered,
	})
	return b
}
