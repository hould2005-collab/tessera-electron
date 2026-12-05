// hold keeps a host's terminal sessions running while the app is away.
//
// One server per session holds the session's panes: a PTY each, running a
// program, with the last few MB of its output. A client that attaches to a
// pane gets that output replayed into a fresh xterm.js, with the modes in
// effect where the kept output starts, and then the live output. hold keeps
// no screen: the client's terminal is the only emulator.
//
//	hold new     -d DIR -n NAME -x COLS -y ROWS [-c FOLDER] [-w FOLDER] [-b BYTES] [-e K=V]... [-l LOG] -- CMD ARGS...
//	hold list    -d DIR            one line of JSON per session; {socket, answering: false} for one that didn't answer
//	hold link    -d DIR            relays frames between stdin/stdout and sessions (link.go)
//	hold kill    -d DIR -n NAME    ends a session and its programs
//	hold version                   {"build":…,"protocol":…}
//
// DIR holds the sessions' sockets. A socket's name is the start of the
// SHA-256 of the session's name, and every command changes to DIR before it
// binds or dials, because a socket's path has 104 bytes on macOS.
//
// A frame, both ways: one type byte, the payload's length as a big-endian
// uint32, the payload. A frame with a lowercase type is about one pane, and
// its payload starts with the pane's id, a big-endian uint32.
//
//	first on a connection, client → server
//	  'H'  hello: JSON {v, driver}. v is the protocol version. A driver may
//	       change the session; an observer only watches.
//	  'I'  instead: asks for the session's JSON, answered with one 'I' frame
//	  'K'  instead: kill; the connection closes when the server has gone
//	after a hello, client → server
//	  'P'  the answer to a ping
//	  'C'  colours: JSON {fg, bg, cursor}, as OSC 10, 11 and 12 report them (driver)
//	  'G'  asks for the layout, answered with 'L'
//	  'L'  sets the layout: uint32 the revision read, then the blob (driver)
//	  'N'  opens a pane: JSON {tag, place, cmd, dir, cols, rows, env, budget} (driver). The tag
//	       (at most 256 bytes) and the place (any JSON, at most 512 bytes) are kept in the pane's
//	       JSON: hold reads neither.
//	  'F'  asks what each running pane has in front, answered with 'F' in the order asked
//	       (or refused, busy, while 64 wait)
//	  'a'  attaches to a pane: JSON {cols, rows, redraw, standby}. A driver becomes the pane's
//	       driver. With standby it drives only a pane nobody drives, never sets its size, and
//	       gets the pane again, the oldest first, whenever its driver goes.
//	  'd'  takes the pane from another driver
//	  'i'  input (the pane's driver)
//	  'r'  resize: uint16 cols, uint16 rows (the pane's driver)
//	  'c'  closes a pane: its program is hung up, and it goes when that has ended (driver)
//	  'k'  has seen that the pane ended: it goes (driver)
//	  'm'  the pane has been seen: hold notes when, in its facts (driver)
//	server → client
//	  'S'  after the hello: the session's JSON (as `hold list` prints it)
//	  'L'  the layout: uint32 revision, then the blob. After 'S', on 'G', and to all when set.
//	  'P'  ping, to be answered
//	  'E'  refused: JSON {what, why, tag}
//	  'n'  a pane opened: its JSON
//	  'F'  JSON [{id, pgid, name, folder}]: each running pane's terminal's foreground process
//	       group, and its leader's name and current folder where they can be read ("" where not)
//	  'z'  size, as 'r'
//	  'o'  output
//	  'l'  the replay ends here: JSON {cols, rows, trimmed, keptBytes, redraw, driver, ended}
//	  'd'  one byte: 1, this client is now the pane's driver; 0, it no longer is
//	  'x'  the pane's program ended: its status as text. The pane stays until seen.
//	  'g'  the pane has gone
//	  's'  what the pane's program says of itself changed: its facts, JSON as in the pane's
//	       "attention" (attention.go). At most one each 200 ms a pane, as they are by then.
//	  'e'  refused: JSON {what, why}
//
// A frame the server doesn't know is refused ('E' or 'e', "unknown"), not dropped.
//
// 'n', 'x', 'g' and 's' go to every client of the session; 'z' and 'o' to
// those attached to the pane.
//
// While no driver is attached to a pane, hold answers its program's DA1, DSR 5,
// colour queries (with the colours the app last gave) and OSC 7501's "?".
package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// protocol changes when a frame's meaning does (2: an attach may be a standby, which a server
// of 1 would take as a driver's; 3: a pane keeps its tag and place, 'F', and a frame not known
// is refused, where 2 dropped it). A frame added changes no other's meaning, and an older
// peer refuses it or passes it over, so 3 also has 'm' and 's' (M7 step 7). build is set by
// scripts/hold.sh.
const protocol = 3

var build = "dev"

const (
	maxClientFrame = 1 << 20
	maxLayout      = 64 << 10
	defaultBudget  = 4 << 20
)

func frame(t byte, payload []byte) []byte {
	b := make([]byte, 5, 5+len(payload))
	b[0] = t
	binary.BigEndian.PutUint32(b[1:], uint32(len(payload)))
	return append(b, payload...)
}

func u32(n uint32) []byte { return binary.BigEndian.AppendUint32(nil, n) }

func paneFrame(t byte, id uint32, payload []byte) []byte {
	return frame(t, append(u32(id), payload...))
}

func jsonOf(v any) []byte {
	b, _ := json.Marshal(v)
	return b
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

// sockName is short whatever the session is called, and the same for every
// command that is given the name.
func sockName(session string) string {
	sum := sha256.Sum256([]byte(session))
	return hex.EncodeToString(sum[:8])
}

func isSockName(s string) bool {
	b, err := hex.DecodeString(s)
	return err == nil && len(b) == 8 && s == strings.ToLower(s)
}

type options struct {
	dir, name, folder, paneDir, log string
	cols, rows, budget, ping        int
	env                             envList
	cmd                             []string
}

type envList []string

func (e *envList) String() string     { return strings.Join(*e, " ") }
func (e *envList) Set(v string) error { *e = append(*e, v); return nil }

func parse(cmd string, args []string) (*options, error) {
	o := &options{}
	starts := cmd == "new" || cmd == "serve"
	named := starts || cmd == "kill"
	fs := flag.NewFlagSet("hold "+cmd, flag.ContinueOnError)
	fs.StringVar(&o.dir, "d", "", "the folder of the sessions' sockets")
	if named {
		fs.StringVar(&o.name, "n", "", "the session's name")
	}
	if starts {
		fs.IntVar(&o.cols, "x", 0, "the first pane's columns")
		fs.IntVar(&o.rows, "y", 0, "the first pane's rows")
		fs.IntVar(&o.budget, "b", defaultBudget, "bytes of output to keep for the first pane")
		fs.StringVar(&o.folder, "c", "", "the session's folder")
		fs.StringVar(&o.paneDir, "w", "", "the first pane's folder, when not the session's")
		fs.Var(&o.env, "e", "KEY=VAL for the first pane's program (repeatable)")
		fs.StringVar(&o.log, "l", "", "the server's log file")
		fs.IntVar(&o.ping, "k", 10000, "milliseconds between pings; a client silent for twice that is dropped")
	}
	if err := fs.Parse(args); err != nil {
		return nil, err
	}
	o.cmd = fs.Args()
	switch {
	case o.dir == "":
		return nil, errors.New("-d DIR is needed")
	case named && (o.name == "" || len(o.name) > 200 || strings.ContainsAny(o.name, "\x00\n")):
		return nil, errors.New("-n NAME is needed, of at most 200 bytes on one line")
	case !starts:
	case o.cols < 1 || o.rows < 1 || o.cols > 0xffff || o.rows > 0xffff:
		return nil, errors.New("-x COLS and -y ROWS are needed")
	case len(o.cmd) == 0:
		return nil, errors.New("a command is needed after --")
	case o.ping < 1:
		return nil, errors.New("-k takes milliseconds above 0")
	case o.budget < minBudget || o.budget > maxBudget:
		return nil, errors.New("-b takes 1024 (1 KB) to 67108864 (64 MB)")
	}
	return o, nil
}

func fail(v ...any) int {
	fmt.Fprintln(os.Stderr, append([]any{"hold:"}, v...)...)
	return 1
}

func main() {
	if len(os.Args) < 2 {
		os.Exit(fail("usage: hold new|list|link|kill|version ..."))
	}
	cmd := os.Args[1]
	if cmd == "version" {
		fmt.Println(string(jsonOf(map[string]any{"build": build, "protocol": protocol})))
		return
	}
	run := map[string]func(*options) int{
		"new": cmdNew, "serve": cmdServe, "list": cmdList, "link": cmdLink, "kill": cmdKill,
	}[cmd]
	if run == nil {
		os.Exit(fail("unknown command " + cmd))
	}
	o, err := parse(cmd, os.Args[2:])
	if err != nil {
		os.Exit(fail(err))
	}
	os.Exit(run(o))
}

// readyEnv tells `hold serve` that fd 3 is a pipe to the `hold new` that
// started it: it writes "ok" there once the socket listens and the program
// runs, or the reason it couldn't.
const readyEnv = "HOLD_READY_FD3"

func cmdNew(o *options) int {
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

func cmdServe(o *options) int {
	var ready *os.File
	if os.Getenv(readyEnv) != "" {
		syscall.CloseOnExec(3) // the programs mustn't hold `hold new`'s pipe open
		ready = os.NewFile(3, "ready")
	}
	say := func(msg string) {
		if ready != nil {
			ready.WriteString(msg)
			ready.Close()
		} else if msg != "ok" {
			fail(msg)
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

// ask sends one frame to a session's server from inside DIR, and returns the
// connection for the answer.
func ask(sock string, t byte, patience time.Duration) (net.Conn, error) {
	conn, err := net.DialTimeout("unix", sock, 2*time.Second)
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Now().Add(patience))
	conn.Write(frame(t, nil))
	return conn, nil
}

func cmdList(o *options) int {
	if err := os.Chdir(o.dir); err != nil {
		if os.IsNotExist(err) {
			return 0
		}
		return fail(err)
	}
	entries, err := os.ReadDir(".")
	if err != nil {
		return fail(err)
	}
	// Every socket is asked at once: servers that don't answer each take the
	// whole wait, and one after another they would outlast whoever runs this.
	var socks []string
	for _, e := range entries {
		if isSockName(e.Name()) && e.Type()&os.ModeSocket != 0 {
			socks = append(socks, e.Name())
		}
	}
	lines := make([][]byte, len(socks))
	var wg sync.WaitGroup
	for i, sock := range socks {
		wg.Add(1)
		go func() {
			defer wg.Done()
			lines[i] = listOne(sock)
		}()
	}
	wg.Wait()
	for _, line := range lines {
		if line != nil {
			fmt.Println(string(line))
		}
	}
	return 0
}

// listOne is a session's JSON; nothing for a socket left by a server that
// died, which goes; and for a socket whose server is there but didn't answer
// in time, the socket's name with "answering": false, so whoever lists knows
// a session may be behind it and doesn't take the name for free.
func listOne(sock string) []byte {
	silent := jsonOf(map[string]any{"socket": sock, "answering": false})
	conn, err := ask(sock, 'I', 5*time.Second)
	if errors.Is(err, syscall.ECONNREFUSED) {
		// Checked again with the folder held, so a `hold new` binding the
		// name right now keeps its socket.
		unlock, lerr := lockDir()
		if lerr != nil {
			return nil
		}
		defer unlock()
		if live, _ := clearStale(sock); live {
			return silent
		}
		return nil
	}
	if err != nil {
		if _, lerr := os.Lstat(sock); lerr != nil {
			return nil // it went meanwhile
		}
		return silent
	}
	defer conn.Close()
	_, p, err := readFrame(conn, maxClientFrame)
	if err != nil {
		return silent
	}
	return p
}

func cmdKill(o *options) int {
	if err := os.Chdir(o.dir); err != nil {
		fail(err)
		return 2
	}
	// A kill can take 2 s to the SIGKILL, a second or so for a pane's last
	// output, and 2 s for the clients to be told.
	conn, err := ask(sockName(o.name), 'K', 15*time.Second)
	if err != nil {
		fail(err)
		return 2
	}
	defer conn.Close()
	// The server closes this when it exits, SIGKILL included.
	if _, err := io.Copy(io.Discard, conn); err != nil {
		return fail("the server is still there:", err)
	}
	return 0
}

// absolute makes a folder given to `hold new` mean the same after the server
// has changed to the sockets' folder.
func absolute(path string) string {
	if abs, err := filepath.Abs(path); err == nil && path != "" {
		return abs
	}
	return path
}
