package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

var bin, tmp string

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
	code := m.Run()
	os.RemoveAll(tmp)
	os.Exit(code)
}

var socks int

// start runs `hold new` at 80x24 and ends the session when the test does.
func start(t *testing.T, opts []string, cmd ...string) string {
	t.Helper()
	socks++
	sock := filepath.Join(tmp, fmt.Sprintf("s%d", socks))
	args := append([]string{"new", "-s", sock, "-x", "80", "-y", "24"}, opts...)
	args = append(append(args, "--"), cmd...)
	if out, err := exec.Command(bin, args...).CombinedOutput(); err != nil {
		t.Fatalf("hold new: %v: %s", err, out)
	}
	t.Cleanup(func() { exec.Command(bin, "kill", "-s", sock).Run() })
	return sock
}

func info(t *testing.T, sock string) map[string]any {
	t.Helper()
	out, err := exec.Command(bin, "info", "-s", sock).Output()
	var m map[string]any
	if err != nil || json.Unmarshal(out, &m) != nil {
		t.Fatalf("hold info: %v: %s", err, out)
	}
	return m
}

type fr struct {
	t byte
	p []byte
}

type tclient struct {
	t      *testing.T
	w      io.WriteCloser
	frames chan fr
}

const driver = `{"observer":false,"cols":80,"rows":24}`
const observer = `{"observer":true,"cols":10,"rows":5}`

func attachTo(t *testing.T, r io.Reader, w io.WriteCloser, hello string) *tclient {
	c := &tclient{t: t, w: w, frames: make(chan fr, 100000)}
	go func() {
		defer close(c.frames)
		for {
			k, p, err := readFrame(r, 64<<20)
			if err != nil {
				return
			}
			c.frames <- fr{k, p}
		}
	}()
	c.send('H', []byte(hello))
	t.Cleanup(func() { w.Close() })
	return c
}

func attach(t *testing.T, sock, hello string) *tclient {
	t.Helper()
	conn, err := net.Dial("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	return attachTo(t, conn, conn, hello)
}

func (c *tclient) send(k byte, p []byte) { c.w.Write(frame(k, p)) }

func (c *tclient) next() fr {
	c.t.Helper()
	select {
	case f, ok := <-c.frames:
		if !ok {
			c.t.Fatal("the connection closed")
		}
		return f
	case <-time.After(10 * time.Second):
		c.t.Fatal("no frame in 10 s")
	}
	return fr{}
}

// replay reads up to the 'l' frame and returns the frames before it and what 'l' said.
func (c *tclient) replay() ([]fr, map[string]any) {
	c.t.Helper()
	var got []fr
	for {
		f := c.next()
		if f.t == 'l' {
			var m map[string]any
			json.Unmarshal(f.p, &m)
			return got, m
		}
		got = append(got, f)
	}
}

// until reads live frames until the output holds want, and returns the output.
func (c *tclient) until(want string) string {
	c.t.Helper()
	var b strings.Builder
	for !strings.Contains(b.String(), want) {
		select {
		case f, ok := <-c.frames:
			if !ok {
				c.t.Fatalf("closed before %q; got %q", want, b.String())
			}
			if f.t == 'o' {
				b.Write(f.p)
			}
		case <-time.After(10 * time.Second):
			c.t.Fatalf("no %q in 10 s; got %q", want, b.String())
		}
	}
	return b.String()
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

func TestParser(t *testing.T) {
	p := newParser()
	step := func(in string, ground bool) {
		t.Helper()
		p.feed([]byte(in))
		if p.ground() != ground {
			t.Fatalf("after %q: ground = %v", in, p.ground())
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
	step("\x1b[?1000h\x1b[?1003h\x1b[?25l\x1b[?2004h\x1b[?2004l\x1b=", true)
	if got, want := string(p.prefix()), "\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[?25l\x1b="; got != want {
		t.Fatalf("prefix %q, want %q", got, want)
	}
	if !p.alt || p.altAt != 18 {
		t.Fatalf("alt %v at %d", p.alt, p.altAt)
	}
}

func TestInputAndOutput(t *testing.T) {
	sock := start(t, []string{"-e", "PS1=$ ", "-c", "/tmp", "-e", "HOLD_T=from-e"}, "/bin/sh")
	c := attach(t, sock, driver)
	c.replay()
	c.send('i', []byte("echo hi-$((6*7)) $HOLD_T $TERM; pwd\n"))
	got := c.until("tmp\r\n")
	if !strings.Contains(got, "hi-42 from-e xterm-256color") {
		t.Fatalf("got %q", got)
	}
}

func TestDetachAndReplay(t *testing.T) {
	const lines = 20000
	sock := start(t, nil, "/bin/sh", "-c",
		`echo first; sleep 0.5; i=0; while [ $i -lt 20000 ]; do echo line-$i; i=$((i+1)); done; echo END; exec sleep 60`)
	var want strings.Builder
	want.WriteString("first\n")
	for i := 0; i < lines; i++ {
		fmt.Fprintf(&want, "line-%d\n", i)
	}
	want.WriteString("END\n")
	check := func(name, got string) {
		t.Helper()
		if got = strings.ReplaceAll(got, "\r", ""); got != want.String() {
			t.Errorf("%s: %d bytes, want %d; starts %q", name, len(got), want.Len(), got[:min(len(got), 60)])
		}
	}
	a := attach(t, sock, driver)
	if frames, _ := a.replay(); !strings.Contains(output(frames), "first") {
		a.until("first")
	}
	a.w.Close() // detached while the lines are printed

	// Some attach while the lines come: the replay and the live output must
	// join with nothing lost and nothing twice.
	time.Sleep(450 * time.Millisecond)
	results := make(chan [2]string, 8)
	for i := 0; i < 8; i++ {
		time.Sleep(15 * time.Millisecond)
		go func(i int) {
			c := attach(t, sock, observer)
			frames, _ := c.replay()
			got := output(frames)
			if !strings.Contains(got, "END\r\n") {
				got += c.until("END\r\n")
			}
			results <- [2]string{fmt.Sprintf("client %d (replay of %d bytes)", i, len(output(frames))), got}
		}(i)
	}
	for i := 0; i < 8; i++ {
		r := <-results
		t.Log(r[0])
		check(r[0], r[1])
	}
	frames, end := attach(t, sock, driver).replay()
	check("after the end", output(frames))
	if end["trimmed"] != false || int(end["keptBytes"].(float64)) != len(output(frames)) {
		t.Errorf("l said %v", end)
	}
}

func TestTrim(t *testing.T) {
	// Budget 6000. A: modes and 2000 bytes. B: an OSC's start and 3000
	// bytes of it. C: 3000 more, its end, MARK. D: 1500 bytes, END. Whole
	// records are dropped until 6000 are left, which is inside B or between
	// B and C: in the OSC either way.
	x := func(s string, n int) string { return strings.Repeat(s, n) }
	script := `printf '\033[?1049h\033[?1000h\033[?1006h\033[?2004h\033[?25l\033[?1h\033='; printf '` + x("a", 2000) + `'; sleep 0.3
printf '\033]0;` + x("T", 3000) + `'; sleep 0.3
printf '` + x("T", 3000) + `\007MARK` + `'; sleep 0.3
printf '` + x("d", 1500) + `END'; exec sleep 60`
	sock := start(t, []string{"-b", "6000"}, "/bin/sh", "-c", script)
	attach(t, sock, observer).until("END")

	c := attach(t, sock, observer)
	frames, end := c.replay()
	if end["trimmed"] != true || len(frames) < 3 || frames[0].t != 'z' || frames[1].t != 'o' || frames[2].t != 'o' {
		t.Fatalf("l said %v, %d frames", end, len(frames))
	}
	if got, want := string(frames[1].p), "\x1b[?1049h\x1b[?1h\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[?25l\x1b="; got != want {
		t.Errorf("prefix %q, want %q", got, want)
	}
	if got := output(frames[2:]); got != "MARK"+x("d", 1500)+"END" {
		t.Errorf("kept output starts %q (%d bytes)", got[:min(len(got), 40)], len(got))
	}
	if i := info(t, sock); i["alt"] != true || i["trimmed"] != true || i["observers"] != 2.0 {
		t.Errorf("info %v", i)
	}
}

func TestResize(t *testing.T) {
	sock := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	c := attach(t, sock, driver)
	c.replay()
	watcher := attach(t, sock, observer)
	watcher.replay()
	c.send('r', sizeBytes(100, 30))
	for _, cl := range []*tclient{c, watcher} {
		f := cl.next()
		for f.t != 'z' {
			f = cl.next()
		}
		if string(f.p) != string(sizeBytes(100, 30)) {
			t.Fatalf("z %v", f.p)
		}
	}
	c.send('i', []byte("stty size\n"))
	c.until("30 100\r\n")

	// The history holds both sizes in order; a hello with a new size is
	// applied before the replay, which so ends at it.
	frames, end := attach(t, sock, `{"observer":false,"cols":90,"rows":20}`).replay()
	var sizes []string
	for _, f := range frames {
		if f.t == 'z' {
			sizes = append(sizes, fmt.Sprint(f.p))
		}
	}
	want := fmt.Sprint([]string{fmt.Sprint(sizeBytes(80, 24)), fmt.Sprint(sizeBytes(100, 30)), fmt.Sprint(sizeBytes(90, 20))})
	if fmt.Sprint(sizes) != want || end["cols"] != 90.0 || end["rows"] != 20.0 {
		t.Errorf("sizes %v, l %v", sizes, end)
	}
	f := c.next()
	for f.t != 'z' { // the prompt after `stty size` may come first
		f = c.next()
	}
	if string(f.p) != string(sizeBytes(90, 20)) {
		t.Errorf("the first client was told %v", f.p)
	}
}

func TestForcedRedraw(t *testing.T) {
	// `wait` returns on a trapped signal, so each SIGWINCH is reported at once.
	script := `printf '\033[?1049h'; trap 'echo "W:$(stty size)"' WINCH
printf '` + strings.Repeat("f", 5000) + `READY'; sleep 300 & while :; do wait; done`
	sock := start(t, []string{"-b", "2000"}, "/bin/sh", "-c", script)
	attach(t, sock, observer).until("READY")

	never := attach(t, sock, `{"observer":false,"cols":80,"rows":24,"redraw":"never"}`)
	if _, end := never.replay(); end["redraw"] != false {
		t.Fatalf("redraw=never: l said %v", end)
	}
	never.w.Close()

	c := attach(t, sock, driver)
	frames, end := c.replay()
	if end["redraw"] != true || !strings.HasPrefix(output(frames), "\x1b[?1049h") {
		t.Fatalf("l said %v; replay starts %q", end, output(frames)[:20])
	}
	got := c.until("W:24 80")
	if !strings.Contains(got, "W:23 80\r\nW:24 80") || strings.Count(got, "W:") != 2 {
		t.Errorf("the program saw %q", got)
	}
	frames, _ = attach(t, sock, observer).replay()
	for _, f := range frames[1:] {
		if f.t == 'z' {
			t.Errorf("the redraw's sizes are in the history: %v", f.p)
		}
	}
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

func TestExit(t *testing.T) {
	sock := start(t, nil, "/bin/sh", "-c", "sleep 0.7; echo bye; exit 3")
	server := int(info(t, sock)["serverPid"].(float64))

	// Through `hold attach`, as over ssh.
	cmd := exec.Command(bin, "attach", "-s", sock)
	in, _ := cmd.StdinPipe()
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	relayed := attachTo(t, out, in, driver)
	direct := attach(t, sock, observer)
	for _, c := range []*tclient{relayed, direct} {
		c.replay()
		var all []fr
		for f := range c.frames {
			all = append(all, f)
		}
		if last := all[len(all)-1]; last.t != 'x' || string(last.p) != "3" || !strings.Contains(output(all), "bye\r\n") {
			t.Errorf("got %q, last %c %q", output(all), last.t, last.p)
		}
	}
	if err := cmd.Wait(); err != nil {
		t.Errorf("hold attach after 'x': %v", err)
	}
	if _, err := os.Stat(sock); !os.IsNotExist(err) {
		t.Errorf("the socket is still there: %v", err)
	}
	if !gone(server) {
		t.Errorf("the server is still running")
	}
	if err := exec.Command(bin, "attach", "-s", sock).Run(); err == nil || err.(*exec.ExitError).ExitCode() != 2 {
		t.Errorf("hold attach with no server: %v", err)
	}
}

func TestObserver(t *testing.T) {
	sock := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	o := attach(t, sock, observer)
	o.replay()
	o.send('i', []byte("echo OBS-$((1+2))\n"))
	o.send('r', sizeBytes(50, 10))
	c := attach(t, sock, driver)
	c.replay()
	if i := info(t, sock); i["clients"] != 2.0 || i["observers"] != 1.0 || i["cols"] != 80.0 || i["rows"] != 24.0 {
		t.Errorf("info %v", i)
	}
	c.send('i', []byte("stty size; echo done-$((2+2))\n"))
	c.until("done-4")
	got := o.until("done-4")
	if !strings.Contains(got, "24 80\r\n") || strings.Contains(got, "OBS") {
		t.Errorf("the observer saw %q", got)
	}
}

func TestQueries(t *testing.T) {
	// Asks for the device attributes twice and prints each 9-byte answer
	// without its ESC: at once, with nobody attached, and after a line of input.
	ask := `printf '\033[c'; r=$(dd bs=1 count=9 2>/dev/null); echo "GOT$n:${r#?}"`
	sock := start(t, nil, "/bin/sh", "-c", `stty -echo -icanon min 1 time 0; n=1; `+ask+`; read line; n=2; `+ask+`; exec sleep 60`)
	for i := 0; info(t, sock)["answered"] != 1.0; i++ {
		if i == 100 {
			t.Fatalf("not answered while detached: info %v", info(t, sock))
		}
		time.Sleep(50 * time.Millisecond)
	}
	c := attach(t, sock, driver)
	frames, _ := c.replay()
	if got := output(frames); !strings.Contains(got, "GOT1:[?62;22c") {
		got += c.until("GOT1:[?62;22c")
	}
	c.send('i', []byte("\n"))
	c.until("\x1b[c")
	time.Sleep(100 * time.Millisecond) // time for a wrong answer from the server to get in first
	c.send('i', []byte("\x1b[?61;11c"))
	c.until("GOT2:[?61;11c")
	if i := info(t, sock); i["answered"] != 1.0 {
		t.Errorf("info %v", i)
	}
}

func TestNewOnALiveSocket(t *testing.T) {
	sock := start(t, nil, "/bin/sh", "-c", "exec sleep 60")
	i := info(t, sock)
	again := []string{"new", "-s", sock, "-x", "80", "-y", "24", "--", "/bin/sh", "-c", "exec sleep 60"}
	out, err := exec.Command(bin, again...).CombinedOutput()
	if err == nil || err.(*exec.ExitError).ExitCode() != 1 || !strings.Contains(string(out), "already") {
		t.Fatalf("a second new: %v: %s", err, out)
	}
	if info(t, sock)["pid"] != i["pid"] {
		t.Fatal("the first server was replaced")
	}

	// A server that died leaves its socket file, and the program is hung up.
	syscall.Kill(int(i["serverPid"].(float64)), syscall.SIGKILL)
	if !gone(int(i["serverPid"].(float64))) || !gone(int(i["pid"].(float64))) {
		t.Fatal("the server or its program is still running")
	}
	if _, err := os.Stat(sock); err != nil {
		t.Fatal("expected the stale socket file")
	}
	if out, err := exec.Command(bin, again...).CombinedOutput(); err != nil {
		t.Fatalf("new on a stale socket: %v: %s", err, out)
	}
	if info(t, sock)["pid"] == i["pid"] {
		t.Fatal("no new program")
	}
	if out, err := exec.Command(bin, "new", "-s", sock+"x", "-x", "80", "-y", "24", "--", "/no/such/program").CombinedOutput(); err == nil {
		t.Fatalf("new with no such program: %s", out)
	}
}

func TestKill(t *testing.T) {
	// Ignores SIGHUP, so it takes the SIGKILL two seconds later.
	sock := start(t, nil, "/bin/sh", "-c", `trap "" HUP; echo up; while :; do sleep 1; done`)
	c := attach(t, sock, driver)
	c.replay()
	began := time.Now()
	if out, err := exec.Command(bin, "kill", "-s", sock).CombinedOutput(); err != nil {
		t.Fatalf("hold kill: %v: %s", err, out)
	}
	if d := time.Since(began); d < 1500*time.Millisecond {
		t.Errorf("gone after %v: SIGHUP was meant to be ignored", d)
	}
	var last fr
	for f := range c.frames {
		last = f
	}
	if last.t != 'x' || string(last.p) != "137" {
		t.Errorf("last %c %q", last.t, last.p)
	}
	if _, err := os.Stat(sock); !os.IsNotExist(err) {
		t.Errorf("the socket is still there")
	}
}
