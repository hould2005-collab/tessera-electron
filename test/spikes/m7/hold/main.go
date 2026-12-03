// hold keeps a terminal session alive while the app comes and goes.
//
// This is a spike for M7 step 4 (docs/M7-PLAN.md, option b), not part of the
// app. One server per session holds a PTY running a program and the last few
// MB of its output. A client that attaches gets that output replayed into a
// fresh xterm.js, with the modes in effect where the kept output starts, and
// then the live output.
//
//	hold new    -s SOCK -x COLS -y ROWS [-b BYTES] [-c DIR] [-e K=V]... [-l LOG] -- CMD ARGS...
//	hold attach -s SOCK   relays stdin and stdout to the socket (so ssh can carry it)
//	hold info   -s SOCK   one line of JSON
//	hold kill   -s SOCK   hangs the program up
//
// Frames, both ways: one type byte, the payload's length as a big-endian
// uint32, the payload.
//
//	client → server
//	  'H'  hello, first and once: JSON {observer, cols, rows, redraw}
//	  'i'  input for the program
//	  'r'  resize: uint16 cols, uint16 rows, big-endian
//	  'I'  instead of a hello: asks for the info, answered with one 'I' frame
//	  'K'  instead of a hello: kill; the connection closes when the server has gone
//	server → client
//	  'z'  size, as 'r'
//	  'o'  output
//	  'l'  the replay ends here: JSON {cols, rows, trimmed, keptBytes, redraw}
//	  'x'  the program exited; the payload is its status as text
package main

import (
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
)

const maxClientFrame = 1 << 20

func frame(t byte, payload []byte) []byte {
	b := make([]byte, 5, 5+len(payload))
	b[0] = t
	binary.BigEndian.PutUint32(b[1:], uint32(len(payload)))
	return append(b, payload...)
}

func readFrame(r io.Reader, limit uint32) (byte, []byte, error) {
	var h [5]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return 0, nil, err
	}
	n := binary.BigEndian.Uint32(h[1:])
	if n > limit {
		return 0, nil, errors.New("frame too long")
	}
	p := make([]byte, n)
	_, err := io.ReadFull(r, p)
	return h[0], p, err
}

func sizeBytes(cols, rows int) []byte {
	return []byte{byte(cols >> 8), byte(cols), byte(rows >> 8), byte(rows)}
}

type options struct {
	sock, dir, log     string
	cols, rows, budget int
	env                envList
	cmd                []string
}

type envList []string

func (e *envList) String() string     { return strings.Join(*e, " ") }
func (e *envList) Set(v string) error { *e = append(*e, v); return nil }

func parse(name string, args []string) (*options, error) {
	o := &options{}
	fs := flag.NewFlagSet("hold "+name, flag.ContinueOnError)
	fs.StringVar(&o.sock, "s", "", "socket path")
	if name == "new" || name == "serve" {
		fs.IntVar(&o.cols, "x", 0, "columns")
		fs.IntVar(&o.rows, "y", 0, "rows")
		fs.IntVar(&o.budget, "b", 4<<20, "bytes of output to keep")
		fs.StringVar(&o.dir, "c", "", "the program's working folder")
		fs.Var(&o.env, "e", "KEY=VAL for the program (repeatable)")
		fs.StringVar(&o.log, "l", "", "the server's log file")
	}
	if err := fs.Parse(args); err != nil {
		return nil, err
	}
	o.cmd = fs.Args()
	switch {
	case o.sock == "":
		return nil, errors.New("-s SOCK is needed")
	case name != "new" && name != "serve":
	case o.cols < 1 || o.rows < 1 || o.cols > 0xffff || o.rows > 0xffff:
		return nil, errors.New("-x COLS and -y ROWS are needed")
	case len(o.cmd) == 0:
		return nil, errors.New("a command is needed after --")
	}
	return o, nil
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: hold new|attach|info|kill -s SOCK ...")
		os.Exit(1)
	}
	name := os.Args[1]
	run := map[string]func(*options) int{
		"new": cmdNew, "serve": cmdServe, "attach": cmdAttach, "info": cmdInfo, "kill": cmdKill,
	}[name]
	if run == nil {
		fmt.Fprintln(os.Stderr, "hold: unknown command "+name)
		os.Exit(1)
	}
	o, err := parse(name, os.Args[2:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "hold:", err)
		os.Exit(1)
	}
	os.Exit(run(o))
}

// readyEnv tells `hold serve` that fd 3 is a pipe to the `hold new` that
// started it: it writes "ok" there once the socket listens and the program
// runs, or the reason it couldn't.
const readyEnv = "HOLD_READY_FD3"

func cmdNew(o *options) int {
	fail := func(v ...any) int {
		fmt.Fprintln(os.Stderr, append([]any{"hold:"}, v...)...)
		return 1
	}
	self, err := os.Executable()
	if err != nil {
		return fail(err)
	}
	r, w, err := os.Pipe()
	if err != nil {
		return fail(err)
	}
	c := exec.Command(self, append([]string{"serve"}, os.Args[2:]...)...)
	c.Env = append(os.Environ(), readyEnv+"=1")
	c.ExtraFiles = []*os.File{w}
	// Its own session, so the ssh that ran `hold new` can close without
	// taking the server with it.
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if o.log != "" {
		f, err := os.OpenFile(o.log, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o600)
		if err != nil {
			return fail(err)
		}
		c.Stdout, c.Stderr = f, f
	}
	if err := c.Start(); err != nil {
		return fail(err)
	}
	w.Close()
	said, _ := io.ReadAll(r)
	if string(said) != "ok" {
		if len(said) == 0 {
			said = []byte("the server stopped before it was ready")
		}
		return fail(strings.TrimSpace(string(said)))
	}
	c.Process.Release()
	return 0
}

func dial(o *options) (net.Conn, bool) {
	conn, err := net.DialTimeout("unix", o.sock, 5*time.Second)
	if err != nil {
		fmt.Fprintln(os.Stderr, "hold:", err)
		return nil, false
	}
	return conn, true
}

// cmdAttach only carries bytes. It reads the frame headers going out to see
// whether the server said the program exited, which decides the exit status.
func cmdAttach(o *options) int {
	conn, ok := dial(o)
	if !ok {
		return 2
	}
	var sawExit atomic.Bool
	done := make(chan struct{}, 2)
	go func() {
		io.Copy(conn, os.Stdin)
		done <- struct{}{}
	}()
	go func() {
		buf := make([]byte, 32<<10)
		var head [5]byte
		have, skip := 0, 0
		for {
			n, err := conn.Read(buf)
			for i := 0; i < n; {
				if skip > 0 {
					k := min(skip, n-i)
					skip, i = skip-k, i+k
					continue
				}
				head[have] = buf[i]
				have, i = have+1, i+1
				if have == 5 {
					if head[0] == 'x' {
						sawExit.Store(true)
					}
					have, skip = 0, int(binary.BigEndian.Uint32(head[1:]))
				}
			}
			if _, werr := os.Stdout.Write(buf[:n]); err != nil || werr != nil {
				break
			}
		}
		done <- struct{}{}
	}()
	<-done
	if sawExit.Load() {
		return 0
	}
	return 1
}

func cmdInfo(o *options) int {
	conn, ok := dial(o)
	if !ok {
		return 2
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	conn.Write(frame('I', nil))
	_, p, err := readFrame(conn, maxClientFrame)
	if err != nil {
		fmt.Fprintln(os.Stderr, "hold:", err)
		return 1
	}
	fmt.Println(string(p))
	return 0
}

func cmdKill(o *options) int {
	conn, ok := dial(o)
	if !ok {
		return 2
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	conn.Write(frame('K', nil))
	// The server closes this when it exits, SIGKILL included.
	if _, err := io.Copy(io.Discard, conn); err != nil {
		fmt.Fprintln(os.Stderr, "hold: the server is still there:", err)
		return 1
	}
	return 0
}
