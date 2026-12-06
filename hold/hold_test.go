package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

// bin is the built hold; dir is the sockets' folder, which the tests change
// to, as hold does: its path is longer than a socket's may be.
var bin, tmp, dir string

func TestMain(m *testing.M) {
	var err error
	if tmp, err = os.MkdirTemp("/tmp", "hd."); err != nil {
		panic(err)
	}
	bin = filepath.Join(tmp, "hold")
	self, _ := os.Executable()
	built := filepath.Join(filepath.Dir(self), "hold")
	if _, err := exec.LookPath("go"); err == nil {
		c := exec.Command("go", "build", "-o", bin, ".")
		c.Env = append(os.Environ(), "GOPROXY=off", "CGO_ENABLED=0")
		if out, err := c.CombinedOutput(); err != nil {
			panic(string(out))
		}
	} else if _, err := os.Stat(built); err == nil {
		bin = built // no Go here (a Docker host): a `hold` built beside the test binary
	} else {
		panic("no go, and no hold beside the test binary")
	}
	dir = filepath.Join(tmp, strings.Repeat("d", 120))
	if err := os.Mkdir(dir, 0o700); err != nil {
		panic(err)
	}
	if err := os.Chdir(dir); err != nil {
		panic(err)
	}
	code := m.Run()
	os.Chdir("/")
	os.RemoveAll(tmp)
	os.Exit(code)
}

var sessions int

// start runs `hold new` at 80x24 and ends the session when the test does.
func start(t *testing.T, opts []string, cmd ...string) string {
	t.Helper()
	sessions++
	name := fmt.Sprintf("session %d / %s", sessions, t.Name())
	args := append([]string{"new", "-d", dir, "-n", name, "-x", "80", "-y", "24"}, opts...)
	args = append(append(args, "--"), cmd...)
	if out, err := exec.Command(bin, args...).CombinedOutput(); err != nil {
		t.Fatalf("hold new: %v: %s", err, out)
	}
	t.Cleanup(func() { exec.Command(bin, "kill", "-d", dir, "-n", name).Run() })
	return name
}

func info(t *testing.T, name string) map[string]any {
	t.Helper()
	conn, err := net.Dial("unix", sockName(name))
	if err != nil {
		t.Fatalf("no server for %q: %v", name, err)
	}
	defer conn.Close()
	conn.Write(frame('I', nil))
	_, p, err := readFrame(conn, 1<<20)
	var m map[string]any
	if err != nil || json.Unmarshal(p, &m) != nil {
		t.Fatalf("info: %v: %s", err, p)
	}
	return m
}

func paneOf(t *testing.T, name string, id int) map[string]any {
	t.Helper()
	i := info(t, name)
	for _, p := range i["panes"].([]any) {
		if p.(map[string]any)["id"] == float64(id) {
			return p.(map[string]any)
		}
	}
	t.Fatalf("no pane %d in %v", id, i)
	return nil
}

// fr is a frame from a server: for a pane's frame, id is the pane and p the rest.
type fr struct {
	t  byte
	id uint32
	p  []byte
}

type tclient struct {
	t      *testing.T
	write  func(frame []byte)
	close  func()
	frames chan fr
	silent atomic.Bool // answers no pings
	state  map[string]any
}

func (c *tclient) got(k byte, p []byte) {
	switch {
	case k == 'P':
		if !c.silent.Load() {
			c.write(frame('P', nil))
		}
	case k >= 'a' && k <= 'z':
		c.frames <- fr{k, binary.BigEndian.Uint32(p), p[4:]}
	default:
		c.frames <- fr{k, 0, p}
	}
}

func (c *tclient) send(k byte, p []byte)                { c.write(frame(k, p)) }
func (c *tclient) sendPane(k byte, id uint32, p []byte) { c.write(paneFrame(k, id, p)) }

// hello says which the client is, and reads the session's state and layout.
func (c *tclient) hello(driver bool) *tclient {
	c.t.Helper()
	c.send('H', jsonOf(map[string]any{"v": protocol, "driver": driver}))
	json.Unmarshal(c.next("S", 0).p, &c.state)
	c.next("L", 0)
	return c
}

func attach(t *testing.T, name string, driver bool) *tclient {
	t.Helper()
	return attachSlowly(t, name, driver, 0)
}

// slowReader takes 4 KB at a time with a pause before each: a slow link.
type slowReader struct {
	r     io.Reader
	pause time.Duration
}

func (s slowReader) Read(p []byte) (int, error) {
	time.Sleep(s.pause)
	return s.r.Read(p[:min(len(p), 4096)])
}

func attachSlowly(t *testing.T, name string, driver bool, pause time.Duration) *tclient {
	t.Helper()
	conn, err := net.Dial("unix", sockName(name))
	if err != nil {
		t.Fatal(err)
	}
	var from io.Reader = conn
	if pause > 0 {
		from = bufio.NewReaderSize(slowReader{conn, pause}, 4096)
	}
	c := &tclient{t: t, frames: make(chan fr, 100000), close: func() { conn.Close() }}
	c.write = func(f []byte) { conn.Write(f) }
	go func() {
		defer close(c.frames)
		for {
			k, p, err := readFrame(from, 64<<20)
			if err != nil {
				return
			}
			c.got(k, p)
		}
	}()
	t.Cleanup(c.close)
	return c.hello(driver)
}

// next reads up to a frame of one of these kinds (for a pane's kind, of that pane).
func (c *tclient) next(kinds string, id uint32) fr {
	c.t.Helper()
	for {
		select {
		case f, ok := <-c.frames:
			if !ok {
				c.t.Fatalf("the connection closed before a frame of %q", kinds)
			}
			if strings.IndexByte(kinds, f.t) >= 0 && f.id == id {
				return f
			}
		case <-time.After(10 * time.Second):
			c.t.Fatalf("no frame of %q in 10 s", kinds)
		}
	}
}

// rest reads to the connection's end.
func (c *tclient) rest() []fr {
	var all []fr
	for f := range c.frames {
		all = append(all, f)
	}
	return all
}

const at80x24 = `{"cols":80,"rows":24}`

// replay attaches to a pane, reads up to its 'l' frame, and returns the pane's frames before it and what 'l' said.
func (c *tclient) replay(id uint32, how string) ([]fr, map[string]any) {
	c.t.Helper()
	c.sendPane('a', id, []byte(how))
	var got []fr
	for {
		f := c.next("zol", id)
		if f.t == 'l' {
			var m map[string]any
			json.Unmarshal(f.p, &m)
			return got, m
		}
		got = append(got, f)
	}
}

// until reads a pane's live output until it holds want, and returns the output.
func (c *tclient) until(id uint32, want string) string {
	c.t.Helper()
	var b strings.Builder
	for !strings.Contains(b.String(), want) {
		select {
		case f, ok := <-c.frames:
			if !ok {
				c.t.Fatalf("closed before %q; got %q", want, b.String())
			}
			if f.t == 'o' && f.id == id {
				b.Write(f.p)
			}
		case <-time.After(10 * time.Second):
			c.t.Fatalf("no %q in 10 s; got %q", want, b.String())
		}
	}
	return b.String()
}

// watch attaches to a pane and reads until its output, replayed or live, holds want.
func (c *tclient) watch(id uint32, how, want string) string {
	c.t.Helper()
	frames, _ := c.replay(id, how)
	got := output(frames)
	if !strings.Contains(got, want) {
		got += c.until(id, want)
	}
	return got
}

func (c *tclient) refused(kind byte, id uint32) map[string]any {
	c.t.Helper()
	var m map[string]any
	json.Unmarshal(c.next(string(kind), id).p, &m)
	return m
}

func output(frames []fr) string {
	var b strings.Builder
	for _, f := range frames {
		if f.t == 'o' {
			b.Write(f.p)
		}
	}
	return b.String()
}

func gone(pid int) bool {
	for i := 0; i < 100; i++ {
		// As PID 1 in a container this test is the dead server's parent.
		syscall.Wait4(pid, nil, syscall.WNOHANG, nil)
		if syscall.Kill(pid, 0) == syscall.ESRCH {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

func sessionGone(t *testing.T, name string, server int) {
	t.Helper()
	if !gone(server) {
		t.Errorf("the server is still running")
	}
	if _, err := os.Stat(sockName(name)); !os.IsNotExist(err) {
		t.Errorf("the socket is still there: %v", err)
	}
}

func TestParser(t *testing.T) {
	p := newParser()
	step := func(in string, ground bool) {
		t.Helper()
		p.feed([]byte(in))
		if p.ground() != ground {
			t.Fatalf("after %q: ground = %v", in, p.ground())
		}
	}
	prefix := func(want string) {
		t.Helper()
		if got := string(p.prefix()); got != want {
			t.Fatalf("prefix %q, want %q", got, want)
		}
	}
	step("ab\xe4\xb8", false) // two of a character's three bytes
	step("\xad", true)
	step("\x1b[?1049;1006", false)
	step("h", true)
	step("\x1bPq\x07 a DCS doesn't end at BEL", false)
	step("\x1b", false)
	step("\\", true)
	step("\x1b]0;title", false)
	step("\x07", true)
	step("\x1b(", false)
	step("0", true)
	step("\x1b(B\x1b[?1000h\x1b[?1003h\x1b[?25l\x1b[?2004h\x1b[?2004l\x1b=", true)
	prefix("\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[?25l\x1b=")
	if !p.alt || p.altAt != 18 {
		t.Fatalf("alt %v at %d", p.alt, p.altAt)
	}

	// Insert mode, character sets and the shifts between them.
	step("\x1b[4h\x1b(0\x1b)A\x0e\x1b[?1h\x1b[?2004h", true)
	prefix("\x1b[?1049h\x1b[?1h\x1b[?2004h\x1b[?1003h\x1b[?1006h\x1b[?25l\x1b=\x1b[4h\x1b(0\x1b)A\x0e")
	step("\x0f\x1b*0\x1bn\x1b[4l\x1b)B", true)
	prefix("\x1b[?1049h\x1b[?1h\x1b[?2004h\x1b[?1003h\x1b[?1006h\x1b[?25l\x1b=\x1b(0\x1b*0\x1bn")
	// A soft reset keeps the screen and the mouse, and nothing else.
	step("\x1b[!p", true)
	prefix("\x1b[?1049h\x1b[?1003h\x1b[?1006h")
	step("\x1b[4h\x1b(0\x1bc", true) // RIS
	prefix("")

	// C1 controls as xterm.js reads them: U+009B is CSI, U+009D an OSC, U+009C ends a string.
	step("\xc2", false)
	step("\x9b?2004", false)
	step("h", true)
	prefix("\x1b[?2004h")
	step("\xc2\x9d0;title \xc3\xa9", false)
	step("\xc2", false)
	step("\x9c", true)
	step("\xc2\x90 a DCS \xc2\x9b?25l", true) // a C1 CSI starts inside a string, too
	prefix("\x1b[?2004h\x1b[?25l")
	// A character that isn't ASCII ends a sequence, and a terminal can't start inside it.
	step("\x1b[12\xc3", false)
	step("\xa9", true)
	step("\x1b[\xe4", false)
	step("\xb8", false)
	step("\xad", true)
	step("\x1b\xf0\x9f\x99", false)
	step("\x82", true)
	step("\x1b(\xe4\xb8", false)
	step("\xad", true)

	// The queries the holder may answer.
	var asked []string
	p.query = func(q string) { asked = append(asked, q) }
	step("\x1b[c\x1b[0c\x1b[5n\x1b[6n\x1b[>c\x1b]11;?\x07\x1b]10;?;?\x1b\\\x1b]12;?\xc2\x9c", true)
	step("\x1b]11;rgb:00/00/00\x07\x1b]4;1;?\x07\x1b]11;?\x18\x1b]0;"+strings.Repeat("?;", 40)+"\x07", true)
	if got := strings.Join(asked, " "); got != "da1 da1 dsr5 11 10 11 12" {
		t.Fatalf("asked %q", got)
	}
}

func TestVersion(t *testing.T) {
	out, err := exec.Command(bin, "version").Output()
	if want := fmt.Sprintf(`{"build":"dev","protocol":%d}`+"\n", protocol); err != nil || string(out) != want {
		t.Fatalf("hold version: %v: %s", err, out)
	}
}

func TestInputAndOutput(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ ", "-c", "/tmp", "-e", "HOLD_T=from-e"}, "/bin/sh")
	c := attach(t, name, true)
	if c.state["name"] != name || c.state["folder"] != "/tmp" || c.state["protocol"] != float64(protocol) {
		t.Errorf("S said %v", c.state)
	}
	c.replay(1, at80x24)
	c.sendPane('i', 1, []byte("echo hi-$((6*7)) $HOLD_T $TERM \"[$TESSERA_SESSION]\" p$TESSERA_PANE; pwd\n"))
	got := c.until(1, "tmp\r\n")
	if !strings.Contains(got, "hi-42 from-e xterm-256color ["+name+"] p1\r\n") {
		t.Fatalf("got %q", got)
	}
}

func TestDetachAndReplay(t *testing.T) {
	const lines = 20000
	name := start(t, nil, "/bin/sh", "-c",
		`echo first; sleep 0.5; i=0; while [ $i -lt 20000 ]; do echo line-$i; i=$((i+1)); done; echo END; exec sleep 60`)
	var want strings.Builder
	want.WriteString("first\n")
	for i := 0; i < lines; i++ {
		fmt.Fprintf(&want, "line-%d\n", i)
	}
	want.WriteString("END\n")
	check := func(what, got string) {
		t.Helper()
		if got = strings.ReplaceAll(got, "\r", ""); got != want.String() {
			t.Errorf("%s: %d bytes, want %d; starts %q", what, len(got), want.Len(), got[:min(len(got), 60)])
		}
	}
	a := attach(t, name, true)
	a.watch(1, at80x24, "first")
	a.close() // detached while the lines are printed

	// Some attach while the lines come: the replay and the live output must
	// join with nothing lost and nothing twice.
	time.Sleep(450 * time.Millisecond)
	results := make(chan [2]string, 8)
	for i := 0; i < 8; i++ {
		time.Sleep(15 * time.Millisecond)
		go func(i int) {
			c := attach(t, name, false)
			frames, _ := c.replay(1, `{}`)
			got := output(frames)
			if !strings.Contains(got, "END\r\n") {
				got += c.until(1, "END\r\n")
			}
			results <- [2]string{fmt.Sprintf("client %d (replay of %d bytes)", i, len(output(frames))), got}
		}(i)
	}
	for i := 0; i < 8; i++ {
		r := <-results
		t.Log(r[0])
		check(r[0], r[1])
	}
	frames, end := attach(t, name, true).replay(1, at80x24)
	check("after the end", output(frames))
	if end["trimmed"] != false || int(end["keptBytes"].(float64)) != len(output(frames)) {
		t.Errorf("l said %v", end)
	}
}

// cut runs a program that leaves a pane keeping 6000 bytes cut inside a
// string: A is modes and 2000 bytes; B a string's start and 3000 bytes of
// it; C 3000 more, its end, MARK; D 1500 bytes, END. The last 6000 start
// inside B, in the string. It returns the replay.
func cut(t *testing.T, modes, open, shut string) ([]fr, map[string]any, string) {
	t.Helper()
	x := func(s string, n int) string { return strings.Repeat(s, n) }
	script := `printf '` + modes + `'; printf '` + x("a", 2000) + `'; sleep 0.3
printf '` + open + `0;` + x("T", 3000) + `'; sleep 0.3
printf '` + x("T", 3000) + shut + `MARK` + `'; sleep 0.3
printf '` + x("d", 1500) + `END'; exec sleep 60`
	name := start(t, []string{"-b", "6000"}, "/bin/sh", "-c", script)
	attach(t, name, false).watch(1, `{}`, "END")

	frames, end := attach(t, name, false).replay(1, `{}`)
	if end["trimmed"] != true || len(frames) < 3 || frames[0].t != 'z' || frames[1].t != 'o' || frames[2].t != 'o' {
		t.Fatalf("l said %v, %d frames", end, len(frames))
	}
	if got := output(frames[2:]); got != "MARK"+x("d", 1500)+"END" {
		t.Errorf("kept output starts %q (%d bytes)", got[:min(len(got), 40)], len(got))
	}
	return frames, end, name
}

func TestParserKittyKeys(t *testing.T) {
	prefix := func(in, want string) {
		t.Helper()
		p := newParser()
		p.feed([]byte(in))
		if got := string(p.prefix()); got != want {
			t.Errorf("after %q: prefix %q, want %q", in, got, want)
		}
	}
	// Claude Code's way: pushed once, on the main screen.
	prefix("\x1b[>1u", "\x1b[>1u")
	// Popped again: nothing to put back.
	prefix("\x1b[>1u\x1b[<u", "")
	prefix("\x1b[>1u\x1b[<1u", "")
	// A stack: each entry comes back at its depth, so the pops after the replay find them.
	prefix("\x1b[=5u\x1b[>1u\x1b[>3u", "\x1b[=5;1u\x1b[>1u\x1b[>3u")
	prefix("\x1b[>1u\x1b[>0u", "\x1b[>1u\x1b[>0u")
	// Set, added and taken away.
	prefix("\x1b[=1;1u\x1b[=4;2u\x1b[=1;3u", "\x1b[=4;1u")
	// More pops than pushes leave none.
	prefix("\x1b[>1u\x1b[<9u", "")
	// Each screen has its own: neovim pushes on the alternate screen, under a shell that asked for none.
	prefix("\x1b[?1049h\x1b[>1u", "\x1b[?1049h\x1b[>1u")
	// Off the alternate screen its flags stay, for the program's way back: put there too.
	prefix("\x1b[>1u\x1b[?1049h\x1b[>3u\x1b[?1049l", "\x1b[>1u\x1b[?1049h\x1b[>3u\x1b[?1049l")
	prefix("\x1b[?1049h\x1b[>1u\x1b[?1049l", "\x1b[?1049h\x1b[>1u\x1b[?1049l")
	prefix("\x1b[?1049h\x1b[>1u\x1b[<u\x1b[?1049l", "")
	prefix("\x1b[>1u\x1b[?1049h\x1b[>3u", "\x1b[>1u\x1b[?1049h\x1b[>3u")
	// RIS forgets them; a soft reset doesn't. CSI u alone restores the cursor, and CSI ? u only asks.
	prefix("\x1b[>1u\x1bc", "")
	prefix("\x1b[>1u\x1b[!p", "\x1b[>1u")
	prefix("\x1b[>1u\x1b[u\x1b[?u\x1b[13;2u", "\x1b[>1u")
	// The stack keeps its newest sixteen.
	p := newParser()
	p.feed([]byte("\x1b[>1u" + strings.Repeat("\x1b[>0u", 20)))
	if len(p.kstack[0]) != maxKittyStack {
		t.Errorf("stack of %d", len(p.kstack[0]))
	}
}

func TestCutReplayKittyKeys(t *testing.T) {
	frames, _, _ := cut(t, `\033[>1u\033[?2004h`, `\033]`, `\007`)
	if got, want := string(frames[1].p), "\x1b[>1u\x1b[?2004h"; got != want {
		t.Errorf("prefix %q, want %q", got, want)
	}
}

func TestTrim(t *testing.T) {
	frames, _, name := cut(t, `\033[?1049h\033[?1000h\033[?1006h\033[?2004h\033[?25l\033[?1h\033=`, `\033]`, `\007`)
	if got, want := string(frames[1].p), "\x1b[?1049h\x1b[?1h\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[?25l\x1b="; got != want {
		t.Errorf("prefix %q, want %q", got, want)
	}
	if p := paneOf(t, name, 1); p["alt"] != true || p["trimmed"] != true || p["clients"] != 2.0 || p["driven"] != false {
		t.Errorf("pane %v", p)
	}
}

func TestCutReplayModes(t *testing.T) {
	// Bracketed paste goes at the soft reset; insert mode and line drawing
	// in G0, shifted out to G1, come after it. The string is a C1 OSC ended
	// by a C1 ST: read as bytes only, the cut would land inside it.
	frames, _, _ := cut(t, `\033[?2004h\033[?1h\033[!p\033[?1004h\033[4h\033(0\033)0\016`, `\302\235`, `\302\234`)
	if got, want := string(frames[1].p), "\x1b[?1004h\x1b[4h\x1b(0\x1b)0\x0e"; got != want {
		t.Errorf("prefix %q, want %q", got, want)
	}
}

func TestResize(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	c := attach(t, name, true)
	c.replay(1, at80x24)
	watcher := attach(t, name, false)
	watcher.replay(1, `{"cols":10,"rows":5}`)
	// A drag: many sizes with no output between them are one step of the history.
	for _, cols := range []int{97, 98, 99, 100} {
		c.sendPane('r', 1, sizeBytes(cols, 30))
	}
	for _, cl := range []*tclient{c, watcher} {
		f := cl.next("z", 1)
		for string(f.p) != string(sizeBytes(100, 30)) {
			f = cl.next("z", 1)
		}
	}
	c.sendPane('i', 1, []byte("stty size\n"))
	// Up to the prompt: macOS's sh (bash 3.2) reads the terminal's size and
	// sets it again as it gets ready for a line, and a size given between
	// the two would be undone.
	c.until(1, "30 100\r\n$ ")

	// The history holds both sizes in order; an attach with a new size is
	// applied before the replay, which so ends at it.
	frames, end := attach(t, name, true).replay(1, `{"cols":90,"rows":20}`)
	var sizes []string
	for _, f := range frames {
		if f.t == 'z' {
			sizes = append(sizes, fmt.Sprint(f.p))
		}
	}
	// (The shell may draw its prompt again between the drag's sizes, which keeps them apart.)
	want := []string{fmt.Sprint(sizeBytes(80, 24)), fmt.Sprint(sizeBytes(100, 30)), fmt.Sprint(sizeBytes(90, 20))}
	if n := len(sizes); n < 3 || sizes[0] != want[0] || sizes[n-2] != want[1] || sizes[n-1] != want[2] || end["cols"] != 90.0 || end["rows"] != 20.0 {
		t.Errorf("sizes %v, l %v", sizes, end)
	}
	if f := c.next("z", 1); string(f.p) != string(sizeBytes(90, 20)) {
		t.Errorf("the first client was told %v", f.p)
	}
	// A size that doesn't fit a terminal's 16 bits is not taken, in part or whole.
	for _, how := range []string{`{"cols":70000,"rows":24}`, `{"cols":80,"rows":-3}`, `{"cols":65536,"rows":65536}`} {
		if _, end := attach(t, name, true).replay(1, how); end["cols"] != 90.0 || end["rows"] != 20.0 {
			t.Errorf("after %s: l said %v", how, end)
		}
	}
	if p := paneOf(t, name, 1); p["cols"] != 90.0 || p["rows"] != 20.0 {
		t.Errorf("pane %v", p)
	}
	c.sendPane('d', 1, nil)
	c.sendPane('i', 1, []byte("stty size\n"))
	c.until(1, "20 90\r\n")
}

func TestResizesAreOneStep(t *testing.T) {
	// A drag: many sizes with no output between them. The history keeps the last.
	name := start(t, nil, "/bin/sh", "-c", "trap '' WINCH; echo up; exec sleep 60")
	c := attach(t, name, true)
	c.watch(1, at80x24, "up\r\n")
	for cols := 81; cols <= 120; cols++ {
		c.sendPane('r', 1, sizeBytes(cols, 30))
	}
	for f := c.next("z", 1); string(f.p) != string(sizeBytes(120, 30)); {
		f = c.next("z", 1)
	}
	frames, _ := attach(t, name, false).replay(1, `{}`)
	var kinds string
	for _, f := range frames {
		kinds += string(f.t)
	}
	if kinds != "zoz" || string(frames[2].p) != string(sizeBytes(120, 30)) {
		t.Errorf("the history is %q, ending %v", kinds, frames[len(frames)-1].p)
	}
}

func TestForcedRedraw(t *testing.T) {
	// `wait` returns on a trapped signal, so each SIGWINCH is reported at
	// once; or, for a slow program, 0.15 s later, where the size was back
	// already when it was put back after 30 ms.
	for _, slow := range []string{"", "sleep 0.15; "} {
		script := `printf '\033[?1049h'; trap '` + slow + `echo "W:$(stty size)"' WINCH
printf '` + strings.Repeat("f", 5000) + `READY'; sleep 300 & while :; do wait; done`
		name := start(t, []string{"-b", "2000"}, "/bin/sh", "-c", script)
		attach(t, name, false).watch(1, `{}`, "READY")

		never := attach(t, name, true)
		if _, end := never.replay(1, `{"cols":80,"rows":24,"redraw":"never"}`); end["redraw"] != false {
			t.Fatalf("redraw=never: l said %v", end)
		}
		never.close()

		c := attach(t, name, true)
		frames, end := c.replay(1, at80x24)
		if end["redraw"] != true || !strings.HasPrefix(output(frames), "\x1b[?1049h") {
			t.Fatalf("l said %v; replay starts %q", end, output(frames)[:20])
		}
		got := c.until(1, "W:24 80")
		if !strings.Contains(got, "W:23 80\r\nW:24 80") || strings.Count(got, "W:") != 2 {
			t.Errorf("slow %q: the program saw %q", slow, got)
		}
		frames, _ = attach(t, name, false).replay(1, `{}`)
		for _, f := range frames[1:] {
			if f.t == 'z' {
				t.Errorf("the redraw's sizes are in the history: %v", f.p)
			}
		}
	}
}

func TestForcedRedrawWhilePrinting(t *testing.T) {
	// A program that prints all along: output on its way before the resize
	// must not put the size back before the program has seen the new one.
	script := `printf '\033[?1049h'; trap 'echo "W:$(stty size)"' WINCH
(while :; do echo tick; sleep 0.02; done) & while :; do wait; done`
	name := start(t, nil, "/bin/sh", "-c", script)
	attach(t, name, false).watch(1, `{}`, "tick")
	// The machine may be busy enough for the trap to take longer than the
	// moment hold gives it, so: in one of three tries.
	var got string
	for try := 0; try < 3; try++ {
		c := attach(t, name, true)
		if _, end := c.replay(1, `{"cols":80,"rows":24,"redraw":"always"}`); end["redraw"] != true {
			t.Fatalf("l said %v", end)
		}
		got = c.until(1, "W:24 80")
		c.close()
		if strings.Contains(got, "W:23 80") {
			return
		}
		time.Sleep(300 * time.Millisecond)
	}
	t.Errorf("the program never saw the first size: %q", got)
}

func TestExit(t *testing.T) {
	name := start(t, nil, "/bin/sh", "-c", "read line; echo bye; exit 3")
	server := int(info(t, name)["pid"].(float64))
	d, o := attach(t, name, true), attach(t, name, false)
	unattached := attach(t, name, false)
	d.replay(1, at80x24)
	o.replay(1, `{}`)
	d.sendPane('i', 1, []byte("\n"))
	for _, c := range []*tclient{d, o} {
		c.until(1, "bye\r\n")
		if f := c.next("x", 1); string(f.p) != "3" {
			t.Errorf("x %q", f.p)
		}
	}
	unattached.next("x", 1) // every client hears of an end
	// The pane stays, ended, until a driver has seen it.
	time.Sleep(100 * time.Millisecond)
	if p := paneOf(t, name, 1); p["ended"] != true || p["status"] != 3.0 {
		t.Errorf("pane %v", p)
	}
	o.sendPane('k', 1, nil)
	if r := o.refused('e', 1); r["what"] != "seen" || r["why"] != "observer" {
		t.Errorf("an observer's 'k': %v", r)
	}
	// Input to it goes nowhere, and its writer is told: one that waits for its
	// input to be read mustn't take that as written.
	d.sendPane('i', 1, []byte("ignored\n"))
	if r := d.refused('e', 1); r["what"] != "input" || r["why"] != "ended" {
		t.Errorf("input for an ended pane: %v", r)
	}
	d.sendPane('k', 1, nil)
	// The end's 's' goes out within tellEvery of the pane's last one, so it may
	// come before the 'g' or not at all: the session may be gone first.
	for _, c := range []*tclient{d, o, unattached} {
		var all []fr
		for _, f := range c.rest() {
			if f.t != 's' {
				all = append(all, f)
			}
		}
		if len(all) != 1 || all[0].t != 'g' || all[0].id != 1 {
			t.Errorf("after the 'k': %v", all)
		}
	}
	sessionGone(t, name, server)
}

func TestExitWhileAway(t *testing.T) {
	name := start(t, nil, "/bin/sh", "-c", "echo last words; exit 7")
	server := int(info(t, name)["pid"].(float64))
	for i := 0; paneOf(t, name, 1)["ended"] != true; i++ {
		if i == 100 {
			t.Fatal("the pane hasn't ended")
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
	out, err := exec.Command(bin, "list", "-d", dir).Output()
	if err != nil || !strings.Contains(string(out), `"ended":true,"status":7`) {
		t.Fatalf("hold list: %v: %s", err, out)
	}

	// Nobody was attached: the output and the status are still there.
	for _, driver := range []bool{false, true} {
		c := attach(t, name, driver)
		frames, end := c.replay(1, at80x24)
		if got := output(frames); got != "last words\r\n" || end["ended"] != true {
			t.Errorf("driver %v: replay %q, l %v", driver, got, end)
		}
		if f := c.next("x", 1); string(f.p) != "7" {
			t.Errorf("x %q", f.p)
		}
		if driver {
			c.sendPane('k', 1, nil)
			c.rest()
		}
	}
	sessionGone(t, name, server)
}

func TestObserver(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	o := attach(t, name, false)
	o.replay(1, `{"cols":10,"rows":5}`)
	o.sendPane('i', 1, []byte("echo OBS-$((1+2))\n"))
	if r := o.refused('e', 1); r["what"] != "input" || r["why"] != "observer" {
		t.Errorf("an observer's input: %v", r)
	}
	o.sendPane('r', 1, sizeBytes(50, 10))
	o.send('L', append(u32(0), "mine"...))
	if r := o.refused('E', 0); r["what"] != "layout" || r["why"] != "observer" {
		t.Errorf("an observer's layout: %v", r)
	}
	c := attach(t, name, true)
	c.replay(1, at80x24)
	if p := paneOf(t, name, 1); p["clients"] != 2.0 || p["driven"] != true || p["cols"] != 80.0 || p["rows"] != 24.0 {
		t.Errorf("pane %v", p)
	}
	c.sendPane('i', 1, []byte("stty size; echo done-$((2+2))\n"))
	c.until(1, "done-4")
	got := o.until(1, "done-4")
	if !strings.Contains(got, "24 80\r\n") || strings.Contains(got, "OBS") {
		t.Errorf("the observer saw %q", got)
	}
}

func TestDrivers(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	a := attach(t, name, true)
	if _, end := a.replay(1, at80x24); end["driver"] != true {
		t.Fatalf("l said %v", end)
	}
	// One driver per pane: the newest to attach. The one before is told, and can take it back.
	b := attach(t, name, true)
	b.replay(1, at80x24)
	if f := a.next("d", 1); string(f.p) != "\x00" {
		t.Fatalf("a was told %v", f.p)
	}
	a.sendPane('i', 1, []byte("echo A-$((1+1))\n"))
	if r := a.refused('e', 1); r["what"] != "input" || r["why"] != "not the driver" {
		t.Errorf("a's input: %v", r)
	}
	a.sendPane('d', 1, nil)
	if f := a.next("d", 1); string(f.p) != "\x01" {
		t.Fatalf("a was told %v", f.p)
	}
	if f := b.next("d", 1); string(f.p) != "\x00" {
		t.Fatalf("b was told %v", f.p)
	}
	a.sendPane('i', 1, []byte("echo again-$((1+1))\n"))
	if got := b.until(1, "again-2"); strings.Contains(got, "A-2") {
		t.Errorf("the refused input ran: %q", got)
	}
	// The driver gone, nobody drives until one attaches or takes the pane.
	a.close()
	for i := 0; paneOf(t, name, 1)["driven"] != false; i++ {
		if i == 100 {
			t.Fatal("still driven")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestQueries(t *testing.T) {
	// Asks, and prints each answer without its ESC: for the device attributes
	// at once, with nobody attached; for the background after a line of input
	// and a moment; and for the device attributes again after another line.
	ask := `r=$(dd bs=1 count=$c 2>/dev/null); echo "GOT$n:${r#?}"`
	name := start(t, nil, "/bin/sh", "-c", `stty -echo -icanon min 1 time 0
n=1; c=9; printf '\033[c'; `+ask+`
read line; sleep 0.4; n=2; c=25; printf '\033]10;?\007\033]11;?\007'; `+ask+`
read line; n=3; c=9; printf '\033[c'; `+ask+`; exec sleep 60`)
	answered := func(n float64) {
		t.Helper()
		for i := 0; paneOf(t, name, 1)["answered"] != n; i++ {
			if i == 100 {
				t.Fatalf("not answered %v times: %v", n, paneOf(t, name, 1))
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	answered(1)
	c := attach(t, name, true)
	c.watch(1, at80x24, "GOT1:[?62;22c")
	// The app gives its colours and goes. The foreground it never gave isn't answered for.
	c.send('C', []byte(`{"bg":"rgb:2121/2222/2c2c","cursor":"\u001b[31m"}`))
	c.sendPane('i', 1, []byte("\n"))
	c.send('G', nil)
	c.next("L", 0) // the server has read all of it
	c.close()
	answered(2)

	c = attach(t, name, true)
	c.watch(1, at80x24, "GOT2:]11;rgb:2121/2222/2c2c")
	// With a driver attached, the answer is its terminal's.
	c.sendPane('i', 1, []byte("\n"))
	c.until(1, "\x1b[c")
	time.Sleep(100 * time.Millisecond) // time for a wrong answer from the server to get in first
	c.sendPane('i', 1, []byte("\x1b[?61;11c"))
	c.until(1, "GOT3:[?61;11c")
	answered(2)
}

func TestNewOnALiveSocket(t *testing.T) {
	name := start(t, nil, "/bin/sh", "-c", "exec sleep 60")
	i := info(t, name)
	server, prog := int(i["pid"].(float64)), int(paneOf(t, name, 1)["pid"].(float64))
	again := []string{"new", "-d", dir, "-n", name, "-x", "80", "-y", "24", "--", "/bin/sh", "-c", "exec sleep 60"}
	out, err := exec.Command(bin, again...).CombinedOutput()
	if err == nil || err.(*exec.ExitError).ExitCode() != 1 || !strings.Contains(string(out), "already") {
		t.Fatalf("a second new: %v: %s", err, out)
	}
	if int(info(t, name)["pid"].(float64)) != server {
		t.Fatal("the first server was replaced")
	}

	// A server that died leaves its socket file, and the program is hung up.
	syscall.Kill(server, syscall.SIGKILL)
	if !gone(server) || !gone(prog) {
		t.Fatal("the server or its program is still running")
	}
	if _, err := os.Stat(sockName(name)); err != nil {
		t.Fatal("expected the stale socket file")
	}
	if out, err := exec.Command(bin, again...).CombinedOutput(); err != nil {
		t.Fatalf("new on a stale socket: %v: %s", err, out)
	}
	if int(info(t, name)["pid"].(float64)) == server {
		t.Fatal("no new server")
	}
	bad := []string{"new", "-d", dir, "-n", name + " x", "-x", "80", "-y", "24", "--", "/no/such/program"}
	if out, err := exec.Command(bin, bad...).CombinedOutput(); err == nil {
		t.Fatalf("new with no such program: %s", out)
	}
}

func TestKill(t *testing.T) {
	// Ignores SIGHUP, so it takes the SIGKILL two seconds later.
	name := start(t, nil, "/bin/sh", "-c", `trap "" HUP; echo up; while :; do sleep 1; done`)
	server := int(info(t, name)["pid"].(float64))
	c := attach(t, name, true)
	c.replay(1, at80x24)
	// A second pane that has ended and waits to be seen goes with the session.
	c.send('N', []byte(`{"cmd":["/bin/sh","-c","exit 4"],"cols":80,"rows":24}`))
	c.next("x", 2)
	began := time.Now()
	if out, err := exec.Command(bin, "kill", "-d", dir, "-n", name).CombinedOutput(); err != nil {
		t.Fatalf("hold kill: %v: %s", err, out)
	}
	if d := time.Since(began); d < 1500*time.Millisecond {
		t.Errorf("gone after %v: SIGHUP was meant to be ignored", d)
	}
	var said []string
	for _, f := range c.rest() {
		if f.t == 'x' || f.t == 'g' {
			said = append(said, fmt.Sprintf("%c%d %s", f.t, f.id, f.p))
		}
	}
	if got := strings.Join(said, ", "); got != "g2 , x1 137, g1 " {
		t.Errorf("the client heard %q", got)
	}
	sessionGone(t, name, server)
	if err := exec.Command(bin, "kill", "-d", dir, "-n", name).Run(); err == nil || err.(*exec.ExitError).ExitCode() != 2 {
		t.Errorf("hold kill with no server: %v", err)
	}
}

func TestPanes(t *testing.T) {
	name := start(t, []string{"-e", "PS1=one$ ", "-c", "/tmp"}, "/bin/sh")
	server := int(info(t, name)["pid"].(float64))
	c, o := attach(t, name, true), attach(t, name, false)
	c.replay(1, at80x24)

	o.send('N', []byte(`{"cmd":["/bin/sh"],"cols":80,"rows":24}`))
	if r := o.refused('E', 0); r["what"] != "open" || r["why"] != "observer" {
		t.Errorf("an observer's 'N': %v", r)
	}
	c.send('N', []byte(`{"tag":"t1","place":{"of": 1, "dir":"right"},"cmd":["/bin/sh"],"dir":"/","cols":60,"rows":10,"env":["PS1=two$ ","HOLD_T=second"]}`))
	for _, cl := range []*tclient{c, o} {
		var n map[string]any
		json.Unmarshal(cl.next("n", 2).p, &n)
		if n["id"] != 2.0 || n["tag"] != "t1" || n["folder"] != "/" || n["cols"] != 60.0 || n["ended"] != false {
			t.Errorf("n said %v", n)
		}
	}
	// The tag and place stay with the pane, for a client that comes later; hold reads neither.
	if p := paneOf(t, name, 2); p["tag"] != "t1" || fmt.Sprint(p["place"]) != "map[dir:right of:1]" {
		t.Errorf("pane 2 kept %v, %v", p["tag"], p["place"])
	}
	if p := paneOf(t, name, 1); p["tag"] != nil || p["place"] != nil {
		t.Errorf("pane 1 has %v, %v", p["tag"], p["place"])
	}
	// Each pane has its own program, size and history, and its frames say which it is.
	c.replay(2, `{"cols":60,"rows":10}`)
	c.sendPane('i', 2, []byte("echo $HOLD_T-$TESSERA_PANE; stty size; pwd\n"))
	c.sendPane('i', 1, []byte("echo first-$TESSERA_PANE-$HOLD_T.; pwd\n"))
	if got := c.until(2, "/\r\ntwo$ "); !strings.Contains(got, "second-2\r\n10 60\r\n") || strings.Contains(got, "first") {
		t.Errorf("pane 2 said %q", got)
	}
	o.watch(1, `{}`, "first-1-.\r\n")
	if frames, _ := o.replay(2, `{}`); !strings.Contains(output(frames), "second-2\r\n") || strings.Contains(output(frames), "first") {
		t.Errorf("pane 2's replay: %q", output(frames))
	}
	if i := info(t, name); len(i["panes"].([]any)) != 2 || paneOf(t, name, 2)["command"].([]any)[0] != "/bin/sh" {
		t.Errorf("info %v", i)
	}

	// Closing a pane ends its program; nobody has to see that end.
	c.sendPane('c', 2, nil)
	for _, cl := range []*tclient{c, o} {
		cl.next("x", 2)
		cl.next("g", 2)
	}
	c.sendPane('i', 2, []byte("echo\n"))
	if r := c.refused('e', 2); r["what"] != "input" || r["why"] != "no pane" {
		t.Errorf("input for a pane that went: %v", r)
	}
	c.sendPane('k', 1, nil)
	if r := c.refused('e', 1); r["what"] != "seen" || r["why"] != "running" {
		t.Errorf("'k' for a running pane: %v", r)
	}
	// What can't be opened is refused, with the tag: no such program, sizes and
	// budgets out of range (one of them would overflow a client's queue).
	for tag, spec := range map[string]string{
		"no such":   `"cmd":["/no/such/program"],"cols":80,"rows":24`,
		"a size":    `"cmd":["/bin/sh"],"cols":70000,"rows":24`,
		"a size ":   `"cmd":["/bin/sh"],"cols":80,"rows":0`,
		"budget":    `"cmd":["/bin/sh"],"cols":80,"rows":24,"budget":9223372036854775807`,
		"budget ":   `"cmd":["/bin/sh"],"cols":80,"rows":24,"budget":100`,
		"budget  ":  `"cmd":["/bin/sh"],"cols":80,"rows":24,"budget":-1`,
		"a command": `"cols":80,"rows":24`,
		"place":     `"cmd":["/bin/sh"],"cols":80,"rows":24,"place":"` + strings.Repeat("p", 511) + `"`,
	} {
		c.send('N', []byte(`{"tag":"`+tag+`",`+spec+`}`))
		if r := c.refused('E', 0); r["what"] != "open" || r["tag"] != tag || !strings.Contains(r["why"].(string), strings.TrimSpace(tag)) {
			t.Errorf("%s: %v", tag, r)
		}
	}
	long := strings.Repeat("t", 257)
	c.send('N', []byte(`{"tag":"`+long+`","cmd":["/bin/sh"],"cols":80,"rows":24}`))
	if r := c.refused('E', 0); r["tag"] != long || !strings.Contains(r["why"].(string), "tag") {
		t.Errorf("a long tag: %v", r)
	}
	// A new pane's id isn't one used before; the session ends with its last pane.
	c.send('N', []byte(`{"cmd":["/bin/sh","-c","exit 0"],"cols":80,"rows":24,"budget":1024}`))
	var id uint32
	for f := range c.frames {
		if f.t == 'n' {
			id = f.id
			break
		}
	}
	if id <= 2 {
		t.Fatalf("the new pane is %d", id)
	}
	c.next("x", id)
	c.sendPane('k', id, nil)
	c.next("g", id)
	if i := info(t, name); len(i["panes"].([]any)) != 1 {
		t.Errorf("info %v", i)
	}
	c.sendPane('c', 1, nil)
	c.rest()
	sessionGone(t, name, server)
}

func TestKeepalive(t *testing.T) {
	name := start(t, []string{"-k", "500"}, "/bin/sh", "-c", "exec sleep 60")
	quiet, live := attach(t, name, true), attach(t, name, false)
	quiet.silent.Store(true)
	quiet.replay(1, at80x24)
	live.replay(1, `{}`)
	if p := paneOf(t, name, 1); p["driven"] != true || p["clients"] != 2.0 {
		t.Fatalf("pane %v", p)
	}
	// The silent one's connection is open and reads, as a dead ssh's would be;
	// it stops counting as the driver once two pings went unanswered.
	began := time.Now()
	quiet.rest()
	if d := time.Since(began); d < 500*time.Millisecond || d > 8*time.Second {
		t.Errorf("dropped after %v", d)
	}
	for i := 0; paneOf(t, name, 1)["driven"] != false; i++ {
		if i == 100 {
			t.Fatal("still driven")
		}
		time.Sleep(20 * time.Millisecond)
	}
	// The one that answers is still there three pings later.
	time.Sleep(1500 * time.Millisecond)
	if p := paneOf(t, name, 1); p["clients"] != 1.0 {
		t.Errorf("pane %v", p)
	}
	live.send('G', nil)
	live.next("L", 0)
}

func TestKeepaliveSlowReplay(t *testing.T) {
	// About 1.5 MB of history, taken at some 400 KB a second: the pings wait
	// behind it for longer than a silent client is given.
	name := start(t, []string{"-k", "300"}, "/bin/sh", "-c",
		`i=0; while [ $i -lt 30000 ]; do echo "line $i of a log that is being held for later"; i=$((i+1)); done; echo END; exec sleep 60`)
	attach(t, name, false).watch(1, `{}`, "END\r\n")
	began := time.Now()
	c := attachSlowly(t, name, true, 10*time.Millisecond)
	frames, end := c.replay(1, at80x24)
	if got := output(frames); !strings.HasSuffix(got, "END\r\n") || len(got) != int(end["keptBytes"].(float64)) {
		t.Fatalf("replayed %d bytes, l %v", len(got), end)
	}
	if d := time.Since(began); d < 1200*time.Millisecond {
		t.Errorf("the replay took %v: not slow enough to try the keepalive", d)
	}
	c.send('G', nil)
	c.next("L", 0)
	if p := paneOf(t, name, 1); p["driven"] != true {
		t.Errorf("pane %v", p)
	}
}

func TestLongFrame(t *testing.T) {
	// After a frame too long to take, the connection is closed, not left to a peer that may never read.
	name := start(t, nil, "/bin/sh", "-c", "exec sleep 60")
	c := attach(t, name, true)
	c.write([]byte{'i', 0x7f, 0xff, 0xff, 0xff})
	if all := c.rest(); len(all) != 0 {
		t.Errorf("then: %v", all)
	}
	if i := info(t, name); i["clients"] != 0.0 {
		t.Errorf("info %v", i)
	}
}

func TestConcurrentNew(t *testing.T) {
	// A dead server's socket, and many `hold new` for its name at once: one gets it.
	sessions++
	name := fmt.Sprintf("session %d / %s", sessions, t.Name())
	ln, err := net.Listen("unix", sockName(name))
	if err != nil {
		t.Fatal(err)
	}
	ln.(*net.UnixListener).SetUnlinkOnClose(false)
	ln.Close()
	t.Cleanup(func() { exec.Command(bin, "kill", "-d", dir, "-n", name).Run() })
	const n = 16
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		go func() {
			errs <- exec.Command(bin, "new", "-d", dir, "-n", name, "-x", "80", "-y", "24", "--", "/bin/sh", "-c", "exec sleep 60").Run()
		}()
	}
	ok := 0
	for i := 0; i < n; i++ {
		if <-errs == nil {
			ok++
		}
	}
	if ok != 1 {
		t.Errorf("%d of %d started", ok, n)
	}
	// And the one that did still has its socket.
	if p := paneOf(t, name, 1); p["ended"] != false {
		t.Errorf("pane %v", p)
	}
	out, _ := exec.Command(bin, "list", "-d", dir).Output()
	if strings.Count(string(out), jsonString(name)) != 1 {
		t.Errorf("listed %s", out)
	}
	for _, b := range []string{"0", "100", "67108865"} {
		bad := exec.Command(bin, "new", "-d", dir, "-n", name+" b", "-b", b, "-x", "80", "-y", "24", "--", "/bin/sh")
		if out, err := bad.CombinedOutput(); err == nil || !strings.Contains(string(out), "-b takes") {
			t.Errorf("-b %s: %v: %s", b, err, out)
		}
	}
}

func jsonString(s string) string { return string(jsonOf(s)) }

func TestSequenceLongerThanBudget(t *testing.T) {
	// A string of 6000 bytes into a pane that keeps 1024: the history
	// empties inside it, and nothing is kept until it has ended.
	x := strings.Repeat("T", 2000)
	script := `printf 'before'; printf '\033]52;c;` + x + `'; sleep 0.2; printf '` + x + `'; sleep 0.2
printf '` + x + `'; sleep 0.2; printf '` + strings.Repeat("T", 300) + `\007\344\270\255AFTER'; exec sleep 60`
	name := start(t, []string{"-b", "1024"}, "/bin/sh", "-c", script)
	attach(t, name, false).watch(1, `{}`, "AFTER")
	frames, end := attach(t, name, false).replay(1, `{}`)
	if got := output(frames); got != "\xe4\xb8\xadAFTER" || end["trimmed"] != true || end["keptBytes"] != 8.0 {
		t.Errorf("replayed %q, l %v", got[:min(len(got), 60)], end)
	}
}

func TestAttachInsideLongSequence(t *testing.T) {
	// A client that attaches while a string longer than the budget is still
	// arriving gets none of it: an empty replay, then only what follows it.
	// The string starts only once the first client has typed, so that one is
	// attached before it.
	x := strings.Repeat("T", 2000)
	script := `read go; printf '\033]52;c;` + x + `'; sleep 0.2; printf '` + x + `'; sleep 1.5
printf '` + x + `\007\344\270\255AFTER'; exec sleep 60`
	name := start(t, []string{"-b", "1024"}, "/bin/sh", "-c", script)
	first := attach(t, name, true)
	first.replay(1, at80x24)
	first.sendPane('i', 1, []byte("go\n"))
	first.until(1, strings.Repeat("T", 4000))
	c := attach(t, name, false)
	frames, end := c.replay(1, `{}`)
	if got := output(frames); got != "" || end["keptBytes"] != 0.0 {
		t.Errorf("replayed %q, l %v", got[:min(len(got), 60)], end)
	}
	if got := c.until(1, "AFTER"); got != "\xe4\xb8\xadAFTER" {
		t.Errorf("then %q", got[:min(len(got), 60)])
	}
}

func TestKillWhileOpening(t *testing.T) {
	// The first pane takes two seconds to die; a pane asked for meanwhile
	// must not keep the session.
	name := start(t, nil, "/bin/sh", "-c", `trap "" HUP; while :; do sleep 1; done`)
	server := int(info(t, name)["pid"].(float64))
	c := attach(t, name, true)
	c.replay(1, at80x24)
	kill := exec.Command(bin, "kill", "-d", dir, "-n", name)
	if err := kill.Start(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	c.send('N', []byte(`{"cmd":["/bin/sh","-c","exec sleep 60"],"cols":80,"rows":24}`))
	if err := kill.Wait(); err != nil {
		t.Errorf("hold kill: %v", err)
	}
	sessionGone(t, name, server)
}

func TestStalledProgram(t *testing.T) {
	// The program never reads, and its terminal doesn't throw input away.
	name := start(t, nil, "/bin/sh", "-c", "stty raw -echo; echo READY; exec sleep 60")
	c := attach(t, name, true)
	c.watch(1, at80x24, "READY")
	time.Sleep(100 * time.Millisecond) // for stty
	began := time.Now()
	chunk := []byte(strings.Repeat("x", 64<<10))
	for i := 0; i < 64; i++ {
		c.sendPane('i', 1, chunk)
	}
	if r := c.refused('e', 1); r["what"] != "input" || r["why"] != "full" {
		t.Errorf("refused with %v", r)
	}
	// The connection is still served: the layout, and another pane.
	c.send('L', append(u32(0), "tabs"...))
	if f := c.next("L", 0); string(f.p) != "\x00\x00\x00\x01tabs" {
		t.Errorf("L %q", f.p)
	}
	c.send('N', []byte(`{"cmd":["/bin/sh"],"cols":80,"rows":24}`))
	c.next("n", 2)
	c.replay(2, at80x24)
	c.sendPane('i', 2, []byte("echo alive-$((1+1))\n"))
	c.until(2, "alive-2")
	if d := time.Since(began); d > 5*time.Second {
		t.Errorf("took %v", d)
	}
}

func TestLayout(t *testing.T) {
	name := start(t, nil, "/bin/sh", "-c", "exec sleep 60")
	a, b := attach(t, name, true), attach(t, name, true)
	layout := func(c *tclient) (uint32, string) {
		t.Helper()
		f := c.next("L", 0)
		return binary.BigEndian.Uint32(f.p), string(f.p[4:])
	}
	a.send('G', nil)
	if rev, blob := layout(a); rev != 0 || blob != "" {
		t.Fatalf("at first: %d %q", rev, blob)
	}
	a.send('L', append(u32(0), "from a"...))
	for _, c := range []*tclient{a, b} {
		if rev, blob := layout(c); rev != 1 || blob != "from a" {
			t.Fatalf("after a's: %d %q", rev, blob)
		}
	}
	// b wrote at the revision it had read before a's: refused, and told what is there.
	b.send('L', append(u32(0), "from b"...))
	if r := b.refused('E', 0); r["what"] != "layout" || r["why"] != "stale" {
		t.Errorf("b's: %v", r)
	}
	if rev, blob := layout(b); rev != 1 || blob != "from a" {
		t.Errorf("b was told %d %q", rev, blob)
	}
	b.send('L', append(u32(1), strings.Repeat("x", maxLayout+1)...))
	if r := b.refused('E', 0); r["why"] != "too big" {
		t.Errorf("65 KB: %v", r)
	}
	big := strings.Repeat("y", maxLayout)
	b.send('L', append(u32(1), big...))
	if rev, blob := layout(a); rev != 2 || blob != big {
		t.Errorf("a was told %d and %d bytes", rev, len(blob))
	}
	// A client that comes later is given it with the session's state.
	if i := info(t, name); i["layoutRev"] != 2.0 {
		t.Errorf("info %v", i)
	}
	conn, _ := net.Dial("unix", sockName(name))
	defer conn.Close()
	conn.Write(frame('H', []byte(fmt.Sprintf(`{"v":%d,"driver":false}`, protocol))))
	readFrame(conn, 1<<20)
	if k, p, _ := readFrame(conn, 1<<20); k != 'L' || string(p) != "\x00\x00\x00\x02"+big {
		t.Errorf("at hello: %c and %d bytes", k, len(p))
	}
	// Another protocol's client is told so.
	old, _ := net.Dial("unix", sockName(name))
	defer old.Close()
	old.Write(frame('H', []byte(`{"v":0,"driver":true}`)))
	if k, p, _ := readFrame(old, 1<<20); k != 'E' || !strings.Contains(string(p), fmt.Sprintf("protocol %d", protocol)) {
		t.Errorf("a hello at v 0: %c %s", k, p)
	}
}

func TestList(t *testing.T) {
	one := start(t, []string{"-c", "/tmp"}, "/bin/sh", "-c", "exec sleep 60")
	two := start(t, nil, "/bin/sh", "-c", "exit 5")
	// A socket nobody answers on goes; what isn't a session's socket stays.
	stale, other := "00000000deadbeef", "notes.txt"
	if ln, err := net.Listen("unix", stale); err != nil {
		t.Fatal(err)
	} else {
		ln.(*net.UnixListener).SetUnlinkOnClose(false)
		ln.Close()
	}
	os.WriteFile(other, nil, 0o600)
	os.WriteFile("00000000deadbee5", nil, 0o600)
	defer os.Remove(other)
	defer os.Remove("00000000deadbee5")
	for i := 0; paneOf(t, two, 1)["ended"] != true; i++ {
		if i == 100 {
			t.Fatal("the pane hasn't ended")
		}
		time.Sleep(20 * time.Millisecond)
	}

	out, err := exec.Command(bin, "list", "-d", dir).Output()
	if err != nil {
		t.Fatalf("hold list: %v", err)
	}
	found := map[string]map[string]any{}
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatalf("line %q: %v", line, err)
		}
		found[m["name"].(string)] = m
	}
	a, b := found[one], found[two]
	if a == nil || b == nil {
		t.Fatalf("listed %s", out)
	}
	if a["folder"] != "/tmp" || a["protocol"] != float64(protocol) || a["build"] != "dev" ||
		time.Since(time.Unix(int64(a["created"].(float64)), 0)) > time.Minute {
		t.Errorf("one: %v", a)
	}
	pa, pb := a["panes"].([]any)[0].(map[string]any), b["panes"].([]any)[0].(map[string]any)
	if pa["id"] != 1.0 || fmt.Sprint(pa["command"]) != "[/bin/sh -c exec sleep 60]" || pa["ended"] != false || pa["status"] != nil {
		t.Errorf("one's pane: %v", pa)
	}
	if pb["ended"] != true || pb["status"] != 5.0 {
		t.Errorf("two's pane: %v", pb)
	}
	if _, err := os.Lstat(stale); !os.IsNotExist(err) {
		t.Errorf("the stale socket is still there")
	}
	for _, f := range []string{other, "00000000deadbee5", sockName(one), sockName(two)} {
		if _, err := os.Lstat(f); err != nil {
			t.Errorf("%s went: %v", f, err)
		}
	}
	if out, err := exec.Command(bin, "list", "-d", filepath.Join(tmp, "nowhere")).CombinedOutput(); err != nil || len(out) != 0 {
		t.Errorf("list of no folder: %v: %s", err, out)
	}
}

// Servers that are there but don't answer are each named as not answering,
// and asked at once: two take no longer than one.
func TestListSilent(t *testing.T) {
	live := start(t, nil, "/bin/sh", "-c", "exec sleep 60")
	stuck := []string{"00000000000000a1", "00000000000000a2"}
	for _, sock := range stuck {
		// Listening, never accepting: a dial is taken, and nothing comes back.
		ln, err := net.Listen("unix", sock)
		if err != nil {
			t.Fatal(err)
		}
		defer ln.Close()
	}
	began := time.Now()
	out, err := exec.Command(bin, "list", "-d", dir).Output()
	if err != nil {
		t.Fatalf("hold list: %v", err)
	}
	if took := time.Since(began); took < 4*time.Second || took > 8*time.Second {
		t.Errorf("it took %v: each silent server is given 5 s, all at once", took)
	}
	silent, named := map[string]bool{}, false
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatalf("line %q: %v", line, err)
		}
		if m["answering"] == false {
			if _, has := m["name"]; has || len(m) != 2 {
				t.Errorf("a silent entry says more than its socket: %v", m)
			}
			silent[m["socket"].(string)] = true
		} else if m["name"] == live && m["socket"] == sockName(live) {
			named = true
		}
	}
	if !named || len(silent) != 2 || !silent[stuck[0]] || !silent[stuck[1]] {
		t.Errorf("listed %s", out)
	}
	// Nobody removed them: a server is behind each.
	for _, sock := range stuck {
		if _, err := os.Lstat(sock); err != nil {
			t.Errorf("%s went: %v", sock, err)
		}
	}
}

// tlink is a `hold link` and the clients on its channels.
type tlink struct {
	t     *testing.T
	cmd   *exec.Cmd
	in    io.WriteCloser
	mu    sync.Mutex
	chans map[uint32]*tclient
	own   chan fr // channel 0's frames: id is the channel they are about
}

func link(t *testing.T) *tlink {
	t.Helper()
	l := &tlink{t: t, cmd: exec.Command(bin, "link", "-d", dir), chans: map[uint32]*tclient{}, own: make(chan fr, 100)}
	l.in, _ = l.cmd.StdinPipe()
	out, _ := l.cmd.StdoutPipe()
	if err := l.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.cmd.Process.Kill() })
	go func() {
		defer close(l.own)
		for {
			var head [4]byte
			if _, err := io.ReadFull(out, head[:]); err != nil {
				return
			}
			k, p, err := readFrame(out, 64<<20)
			if err != nil {
				return
			}
			ch := binary.BigEndian.Uint32(head[:])
			l.mu.Lock()
			c := l.chans[ch]
			switch {
			case ch == 0 && k == 'V':
				l.own <- fr{k, 0, p}
			case ch == 0:
				about := binary.BigEndian.Uint32(p)
				if k == '-' && l.chans[about] != nil {
					close(l.chans[about].frames)
					delete(l.chans, about)
				}
				l.own <- fr{k, about, p[4:]}
			case c != nil:
				c.got(k, p)
			default:
				t.Errorf("a frame %c on channel %d, which nothing is attached to", k, ch)
			}
			l.mu.Unlock()
		}
	}()
	return l
}

func (l *tlink) write(ch uint32, f []byte) { l.in.Write(append(u32(ch), f...)) }

func (l *tlink) said() fr {
	l.t.Helper()
	select {
	case f, ok := <-l.own:
		if !ok {
			l.t.Fatal("the link ended")
		}
		return f
	case <-time.After(10 * time.Second):
		l.t.Fatal("nothing from the link in 10 s")
	}
	return fr{}
}

// attach puts a session on a channel; the client's hello is left to the caller.
func (l *tlink) attach(ch uint32, name string) *tclient {
	c := &tclient{t: l.t, frames: make(chan fr, 100000), close: func() {}}
	c.write = func(f []byte) { l.write(ch, f) }
	l.mu.Lock()
	l.chans[ch] = c
	l.mu.Unlock()
	l.write(0, frame('+', append(u32(ch), name...)))
	return c
}

func TestLink(t *testing.T) {
	one := start(t, []string{"-e", "PS1=$ ", "-e", "WHO=one"}, "/bin/sh")
	two := start(t, []string{"-e", "PS1=$ ", "-e", "WHO=two"}, "/bin/sh")
	l := link(t)
	if f := l.said(); f.t != 'V' || string(f.p) != fmt.Sprintf(`{"build":"dev","protocol":%d}`, protocol) {
		t.Fatalf("first: %c %s", f.t, f.p)
	}
	a, b := l.attach(7, one), l.attach(8, two)
	for _, ch := range []uint32{7, 8} {
		if f := l.said(); f.t != '+' || f.id != ch {
			t.Fatalf("attaching %d: %c %d %s", ch, f.t, f.id, f.p)
		}
	}
	// Two sessions through one process, each on its channel.
	a.hello(true)
	b.hello(true)
	if a.state["name"] != one || b.state["name"] != two {
		t.Fatalf("S said %v and %v", a.state["name"], b.state["name"])
	}
	a.replay(1, at80x24)
	b.replay(1, at80x24)
	a.sendPane('i', 1, []byte("echo i-am-$WHO\n"))
	b.sendPane('i', 1, []byte("echo i-am-$WHO\n"))
	a.until(1, "i-am-one\r\n")
	b.until(1, "i-am-two\r\n")
	if p := paneOf(t, one, 1); p["driven"] != true {
		t.Errorf("pane %v", p)
	}

	// What the link says of its channels.
	l.write(0, frame('+', append(u32(8), one...)))
	if f := l.said(); f.t != 'E' || f.id != 8 || !strings.Contains(string(f.p), "in use") {
		t.Errorf("a channel twice: %c %d %s", f.t, f.id, f.p)
	}
	l.attach(9, "no such session")
	if f := l.said(); f.t != '-' || f.id != 9 || string(f.p) != "no session" {
		t.Errorf("no session: %c %d %s", f.t, f.id, f.p)
	}
	l.write(0, frame('-', u32(7)))
	if f := l.said(); f.t != '-' || f.id != 7 || string(f.p) != "detached" {
		t.Errorf("detaching: %c %d %s", f.t, f.id, f.p)
	}
	l.write(0, frame('-', u32(7)))
	if f := l.said(); f.t != '-' || f.id != 7 || string(f.p) != "not attached" {
		t.Errorf("detaching again: %c %d %s", f.t, f.id, f.p)
	}
	for i := 0; paneOf(t, one, 1)["driven"] != false; i++ {
		if i == 100 {
			t.Fatal("one is still driven")
		}
		time.Sleep(20 * time.Millisecond)
	}
	// The channel can be used again, and the session is as it was left.
	a = l.attach(7, one)
	l.said()
	a.hello(true)
	if frames, _ := a.replay(1, at80x24); !strings.Contains(output(frames), "i-am-one\r\n") {
		t.Errorf("one's replay: %q", output(frames))
	}
	// A session that ends: its last frames, then the link's word.
	b.sendPane('i', 1, []byte("exit 6\n"))
	if f := b.next("x", 1); string(f.p) != "6" {
		t.Errorf("x %q", f.p)
	}
	b.sendPane('k', 1, nil)
	b.next("g", 1)
	if f := l.said(); f.t != '-' || f.id != 8 || string(f.p) != "ended" {
		t.Errorf("two ended: %c %d %s", f.t, f.id, f.p)
	}
	// The link goes with its stdin, and the session stays.
	l.in.Close()
	if err := l.cmd.Wait(); err != nil {
		t.Errorf("hold link: %v", err)
	}
	if p := paneOf(t, one, 1); p["ended"] != false {
		t.Errorf("pane %v", p)
	}
}

func TestStandby(t *testing.T) {
	name := start(t, nil, "/bin/sh")
	size := func() string { p := paneOf(t, name, 1); return fmt.Sprint(p["cols"], "x", p["rows"]) }
	before := size()
	const standby = `{"cols":50,"rows":10,"standby":true}`

	// Nobody drives the pane: a standby client does, at the pane's own size.
	s := attach(t, name, true)
	if _, end := s.replay(1, standby); end["driver"] != true || size() != before {
		t.Errorf("standby alone: l %v, size %s (was %s)", end, size(), before)
	}
	// A driver attaching takes it, and sets the size; a second standby client takes nothing.
	d := attach(t, name, true)
	d.replay(1, `{"cols":100,"rows":30}`)
	if f := s.next("d", 1); string(f.p) != "\x00" {
		t.Errorf("the standby client was told %q", f.p)
	}
	s2 := attach(t, name, true)
	if _, end := s2.replay(1, standby); end["driver"] != false || size() != "100x30" {
		t.Errorf("standby under a driver: l %v, size %s", end, size())
	}
	// The driver goes: the oldest standby client drives, without changing the size.
	d.close()
	if f := s.next("d", 1); string(f.p) != "\x01" {
		t.Errorf("after the driver went, the first standby client was told %q", f.p)
	}
	s.sendPane('i', 1, []byte("echo standby-$((40+2))\n"))
	s.until(1, "standby-42")
	if size() != "100x30" {
		t.Errorf("size %s", size())
	}
	// It goes too: the next one.
	s.close()
	if f := s2.next("d", 1); string(f.p) != "\x01" {
		t.Errorf("the second standby client was told %q", f.p)
	}
	// A standby client that takes the pane is a driver like any other, and still a standby
	// after: when the driver that took it from it goes, it has it again.
	d2 := attach(t, name, true)
	d2.replay(1, `{"cols":100,"rows":30}`)
	s2.next("d", 1)
	s2.sendPane('d', 1, nil)
	if f := s2.next("d", 1); string(f.p) != "\x01" {
		t.Errorf("a standby client that took the pane was told %q", f.p)
	}
	if f := d2.next("d", 1); string(f.p) != "\x00" {
		t.Errorf("the driver it was taken from was told %q", f.p)
	}
	d3 := attach(t, name, true)
	d3.replay(1, `{"cols":100,"rows":30}`)
	s2.next("d", 1)
	d3.close()
	if f := s2.next("d", 1); string(f.p) != "\x01" {
		t.Errorf("after the driver that took it went, the standby client was told %q", f.p)
	}
	d2.close()
	// One that attaches plainly drives, and sets the size.
	s2.sendPane('a', 1, []byte(`{"cols":90,"rows":20}`))
	s2.next("l", 1)
	if size() != "90x20" {
		t.Errorf("attached plainly: size %s", size())
	}
}

func TestForeground(t *testing.T) {
	folder, _ := filepath.EvalSymlinks(t.TempDir()) // /var is /private/var on macOS, as the kernel says it
	sub := filepath.Join(folder, "a b")
	os.Mkdir(sub, 0o700)
	name := start(t, []string{"-e", "PS1=$ ", "-c", folder}, "/bin/sh")
	shell := int(paneOf(t, name, 1)["pid"].(float64))
	c, o := attach(t, name, true), attach(t, name, false)
	c.replay(1, at80x24)
	foreground := func(cl *tclient) map[string]any {
		t.Helper()
		cl.send('F', nil)
		var all []map[string]any
		json.Unmarshal(cl.next("F", 0).p, &all)
		if len(all) != 1 || all[0]["id"] != 1.0 {
			t.Fatalf("F said %v", all)
		}
		return all[0]
	}
	if f := foreground(o); f["pgid"] != float64(shell) || f["folder"] != folder || f["name"] == "" {
		t.Errorf("the shell, to an observer: %v", f)
	}
	// With job control, what the shell runs has the terminal: F tells of it, not the pane's program.
	c.sendPane('i', 1, []byte("set -m; cd 'a b' && sleep 30\n"))
	var f map[string]any
	for i := 0; i < 200; i++ {
		if f = foreground(c); f["name"] == "sleep" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if f["name"] != "sleep" || f["folder"] != sub || f["pgid"] == float64(shell) {
		t.Errorf("sleep: %v", f)
	}
	c.sendPane('i', 1, []byte{3})
	for i := 0; i < 200; i++ {
		if f = foreground(c); f["pgid"] == float64(shell) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if f["pgid"] != float64(shell) || f["folder"] != sub {
		t.Errorf("the shell, after: %v", f)
	}
	// An ended pane isn't asked of.
	c.sendPane('i', 1, []byte("exit\n"))
	c.next("x", 1)
	c.send('F', nil)
	if got := string(c.next("F", 0).p); got != "[]" {
		t.Errorf("F after the end: %s", got)
	}
}

func TestUnknownFrames(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	c, o := attach(t, name, true), attach(t, name, false)
	c.replay(1, at80x24)
	for _, cl := range []*tclient{c, o} {
		cl.send('Q', []byte("?"))
		if r := cl.refused('E', 0); r["what"] != "'Q'" || r["why"] != "unknown" {
			t.Errorf("'Q': %v", r)
		}
		cl.send('H', jsonOf(map[string]any{"v": protocol}))
		if r := cl.refused('E', 0); r["what"] != "'H'" || r["why"] != "unknown" {
			t.Errorf("a second hello: %v", r)
		}
		cl.send('a', []byte{0, 0})
		if r := cl.refused('E', 0); r["what"] != "attach" || r["why"] != "no pane id" {
			t.Errorf("'a' without a pane: %v", r)
		}
		cl.sendPane('q', 1, nil)
		if r := cl.refused('e', 1); r["what"] != "'q'" || r["why"] != "unknown" {
			t.Errorf("'q': %v", r)
		}
		cl.sendPane('o', 9, []byte("x"))
		if r := cl.refused('e', 9); r["what"] != "'o'" || r["why"] != "unknown" {
			t.Errorf("'o', which only a server sends: %v", r)
		}
	}
	c.sendPane('r', 1, []byte{0, 80})
	if r := c.refused('e', 1); r["what"] != "resize" || r["why"] != "not a size" {
		t.Errorf("a short resize: %v", r)
	}
	// Still served.
	c.sendPane('i', 1, []byte("echo still-$((1+1))\n"))
	c.until(1, "still-2")
}
