package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/signal"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

// A server is one session: its panes, its layout and its clients. s.mu
// guards all of it and the panes' state; nothing that can wait is done with
// it held.
type server struct {
	name, folder, sock string
	created            int64
	ping               time.Duration
	env                []string
	ln                 net.Listener

	mu      sync.Mutex
	panes   map[uint32]*pane
	last    uint32 // the newest pane's id; ids aren't used again
	clients map[*client]bool
	layout  []byte // the app's: tabs and splits. Opaque here.
	rev     uint32
	colours map[string]string // by OSC number: "10", "11", "12"
	killed  bool
	done    bool
	over    chan struct{} // closed when the session ends
}

type client struct {
	conn   net.Conn
	driver bool
	last   atomic.Int64 // when it last sent a frame

	mu      sync.Mutex
	cond    *sync.Cond
	queue   [][]byte
	queued  int
	limit   int
	closing bool
	flushed chan struct{}
}

type refusal struct {
	What string `json:"what"`
	Why  string `json:"why"`
	Tag  string `json:"tag,omitempty"`
}

var frameNames = map[byte]string{
	'C': "colours", 'L': "layout", 'N': "open",
	'a': "attach", 'd': "drive", 'i': "input", 'r': "resize", 'c': "close", 'k': "seen",
}

func newClient(conn net.Conn, limit int) *client {
	c := &client{conn: conn, limit: limit, flushed: make(chan struct{})}
	c.cond = sync.NewCond(&c.mu)
	c.last.Store(time.Now().UnixNano())
	go c.write()
	return c
}

// send never waits for the client. One that has fallen a whole queue behind
// is cut off: it can attach again and get a replay, and a PTY's reader must
// not stall on it.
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

// grow makes room for a pane's replay.
func (c *client) grow(n int) {
	c.mu.Lock()
	c.limit += n
	c.mu.Unlock()
}

// drop cuts the client off now; its reader then ends and tidies up.
func (c *client) drop() {
	c.mu.Lock()
	c.closing, c.queue = true, nil
	c.conn.Close()
	c.cond.Signal()
	c.mu.Unlock()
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

func startServer(o *options) (*server, error) {
	s := &server{
		name: o.name, folder: absolute(o.folder), sock: sockName(o.name),
		created: time.Now().Unix(), ping: time.Duration(o.ping) * time.Millisecond,
		panes: map[uint32]*pane{}, clients: map[*client]bool{}, colours: map[string]string{},
		over: make(chan struct{}),
	}
	first := paneSpec{Cmd: o.cmd, Dir: absolute(o.paneDir), Cols: o.cols, Rows: o.rows, Env: o.env, Budget: o.budget}
	if s.folder == "" {
		s.folder, _ = os.Getwd()
	}
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, readyEnv+"=") {
			s.env = append(s.env, kv)
		}
	}
	if err := os.MkdirAll(o.dir, 0o700); err != nil {
		return nil, err
	}
	if err := os.Chdir(o.dir); err != nil {
		return nil, err
	}
	conn, err := net.Dial("unix", s.sock)
	if err == nil {
		conn.Close()
		return nil, errors.New("a session named " + o.name + " is already there")
	}
	// A socket nobody listens on is left from a server that died. Anything
	// else at the path isn't ours to remove, and the bind then fails.
	if fi, lerr := os.Lstat(s.sock); lerr == nil && fi.Mode()&os.ModeSocket != 0 && errors.Is(err, syscall.ECONNREFUSED) {
		os.Remove(s.sock)
	}
	if s.ln, err = net.Listen("unix", s.sock); err != nil {
		return nil, err
	}
	if _, err := s.open(first); err != nil {
		s.ln.Close()
		return nil, err
	}
	return s, nil
}

func (s *server) run() int {
	// Caught, not ignored: an ignored signal stays ignored in the programs,
	// and SIGHUP is how a program is told to end.
	sig := make(chan os.Signal, 4)
	signal.Notify(sig, syscall.SIGHUP, syscall.SIGPIPE, syscall.SIGTERM, syscall.SIGINT)
	go func() {
		for got := range sig {
			if got == syscall.SIGTERM || got == syscall.SIGINT {
				os.Remove(s.sock)
				os.Exit(1) // the masters close, which hangs the programs up
			}
		}
	}()
	go s.keepalive()
	go func() {
		for {
			conn, err := s.ln.Accept()
			if err != nil {
				return
			}
			go s.serve(conn)
		}
	}()

	<-s.over
	s.mu.Lock()
	var all []*client
	for c := range s.clients {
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
	os.Remove(s.sock)
	return 0
}

// keepalive pings every client and drops one that has sent nothing for two
// pings' time. A connection that died without closing (the Mac asleep, ssh
// hung) would otherwise stay a pane's driver, and the server would leave the
// programs' queries to it.
func (s *server) keepalive() {
	for range time.Tick(s.ping) {
		s.mu.Lock()
		for c := range s.clients {
			if time.Since(time.Unix(0, c.last.Load())) >= 2*s.ping {
				c.drop()
			} else {
				c.send(frame('P', nil))
			}
		}
		s.mu.Unlock()
	}
}

// all sends to every client of the session. Call with s.mu held.
func (s *server) all(f []byte) {
	for c := range s.clients {
		c.send(f)
	}
}

func (s *server) layoutFrame() []byte {
	return frame('L', append(u32(s.rev), s.layout...))
}

// end is called with s.mu held; run() does the rest.
func (s *server) end() {
	if !s.done {
		s.done = true
		close(s.over)
	}
}

// forget lets a pane go. The session ends with its last pane.
func (s *server) forget(p *pane) {
	delete(s.panes, p.id)
	s.all(paneFrame('g', p.id, nil))
	if len(s.panes) == 0 {
		s.end()
	}
}

func (s *server) kill() {
	s.killed = true
	for _, p := range s.panes {
		if p.ended {
			s.forget(p)
		} else {
			p.hangup()
		}
	}
}

func (s *server) info() []byte {
	panes := []paneInfo{}
	for _, p := range s.panes {
		panes = append(panes, p.info())
	}
	sort.Slice(panes, func(i, j int) bool { return panes[i].ID < panes[j].ID })
	return jsonOf(map[string]any{
		"name": s.name, "folder": s.folder, "created": s.created,
		"protocol": protocol, "build": build, "pid": os.Getpid(), "socket": s.sock,
		"layoutRev": s.rev, "clients": len(s.clients), "panes": panes,
	})
}

func (s *server) serve(conn net.Conn) {
	conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	t, p, err := readFrame(conn, maxClientFrame)
	conn.SetReadDeadline(time.Time{})
	if err != nil {
		conn.Close()
		return
	}
	switch t {
	case 'I':
		s.mu.Lock()
		b := s.info()
		s.mu.Unlock()
		conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		conn.Write(frame('I', b))
		conn.Close()
		return
	case 'K':
		s.mu.Lock()
		s.kill()
		s.mu.Unlock()
		return // left open: it closes when the server exits, which is what `hold kill` waits for
	}
	var h struct {
		V      int  `json:"v"`
		Driver bool `json:"driver"`
	}
	if t != 'H' || json.Unmarshal(p, &h) != nil || h.V != protocol {
		conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		conn.Write(frame('E', jsonOf(refusal{What: "hello", Why: fmt.Sprintf("this is protocol %d", protocol)})))
		conn.Close()
		return
	}

	c := newClient(conn, 16<<20)
	c.driver = h.Driver
	s.mu.Lock()
	if s.done {
		s.mu.Unlock()
		c.finish()
		return
	}
	s.clients[c] = true
	c.send(frame('S', s.info()))
	c.send(s.layoutFrame())
	s.mu.Unlock()

	// This loop must never wait on a program or another client: it is what
	// keeps the connection's pings answered and its other panes served.
	for {
		t, p, err := readFrame(conn, maxClientFrame)
		if err != nil {
			break
		}
		c.last.Store(time.Now().UnixNano())
		s.mu.Lock()
		if !s.done {
			s.handle(c, t, p)
		}
		s.mu.Unlock()
	}
	s.mu.Lock()
	delete(s.clients, c)
	for _, pn := range s.panes {
		delete(pn.clients, c)
		if pn.driver == c {
			pn.driver = nil // the server answers queries until a driver attaches or takes it
		}
	}
	s.mu.Unlock()
	c.finish()
}

// handle is called with s.mu held.
func (s *server) handle(c *client, t byte, p []byte) {
	switch {
	case t == 'P':
	case t == 'G':
		c.send(s.layoutFrame())
	case t >= 'a' && t <= 'z':
		if len(p) >= 4 {
			s.handlePane(c, t, binary.BigEndian.Uint32(p), p[4:])
		}
	default:
		var spec paneSpec
		refuse := func(why string) {
			c.send(frame('E', jsonOf(refusal{What: frameNames[t], Why: why, Tag: spec.Tag})))
		}
		switch {
		case !c.driver:
			refuse("observer")
		case t == 'C':
			var col struct{ Fg, Bg, Cursor string }
			json.Unmarshal(p, &col)
			for n, v := range map[string]string{"10": col.Fg, "11": col.Bg, "12": col.Cursor} {
				if colourOK(v) {
					s.colours[n] = v
				}
			}
		case t == 'L':
			switch {
			case len(p) < 4 || len(p)-4 > maxLayout:
				refuse("too big")
			case binary.BigEndian.Uint32(p) != s.rev:
				// Another Mac wrote first: this one reads again and decides.
				refuse("stale")
				c.send(s.layoutFrame())
			default:
				s.layout, s.rev = p[4:], s.rev+1
				s.all(s.layoutFrame())
			}
		case t == 'N':
			if json.Unmarshal(p, &spec) != nil {
				refuse("not JSON")
			} else if pn, err := s.open(spec); err != nil {
				refuse(err.Error())
			} else {
				i := pn.info()
				i.Tag = spec.Tag
				s.all(paneFrame('n', pn.id, jsonOf(i)))
			}
		}
	}
}

func (s *server) handlePane(c *client, t byte, id uint32, body []byte) {
	pn := s.panes[id]
	refuse := func(why string) {
		c.send(paneFrame('e', id, jsonOf(refusal{What: frameNames[t], Why: why})))
	}
	switch {
	case pn == nil:
		refuse("no pane")
	case t == 'a':
		pn.attach(c, body)
	case !c.driver:
		refuse("observer")
	case t == 'd':
		pn.setDriver(c)
	case t == 'c':
		if pn.closing = true; pn.ended {
			s.forget(pn)
		} else {
			pn.hangup()
		}
	case t == 'k':
		if pn.ended {
			s.forget(pn)
		} else {
			refuse("running")
		}
	case pn.driver != c:
		refuse("not the driver")
	case pn.ended:
	case t == 'i':
		if !pn.enqueue(body) {
			refuse("full")
		}
	case t == 'r' && len(body) == 4:
		pn.resize(int(binary.BigEndian.Uint16(body)), int(binary.BigEndian.Uint16(body[2:])))
		// Sent even when nothing changed, so the client that asked hears back.
		pn.broadcast(paneFrame('z', id, sizeBytes(pn.cols, pn.rows)))
	}
}

// colourOK keeps anything but a colour's own characters out of what is
// written to a program as its terminal's answer.
func colourOK(v string) bool {
	for _, r := range v {
		if !strings.ContainsRune("0123456789abcdefABCDEFrgb:/#", r) {
			return false
		}
	}
	return v != "" && len(v) <= 32
}
