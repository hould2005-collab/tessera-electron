// Stand-ins for M7 step 4's spike (not the app): programs that use a terminal the way the
// coding agents and a build do, so each holder can be tried with their screens without running
// a real agent. In Go, built for this Mac and the Linux test hosts, which have no Node or Python.
//
//	standin ink [-log F]   an inline UI redrawn in place, as Claude Code's (Ink) is
//	standin tui [-log F]   an inline viewport at the bottom, history pushed up above it through a
//	                       scroll region, asking where the cursor is first, as Codex's (ratatui) is
//	standin log N          a build log: colours, wide characters, long lines, \r progress
//	standin query F Q...   asks the terminal (da1 dsr6 osc11 xtversion kitty), writes what came back
//	standin winch          prints its size at start and on each resize
//	standin progress N     N small writes, 200 µs apart, as a progress bar redrawn with \r
//	standin alt N          a full-screen program: N whole frames on the alternate screen, then it
//	                       waits, drawing a whole frame again on each resize; q leaves
//
// The -log file gets a JSON line per event (replies, sizes, input), for the spike's checks.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var logFile *os.File

func note(v map[string]any) {
	if logFile == nil {
		return
	}
	v["at"] = time.Now().UnixMilli()
	b, _ := json.Marshal(v)
	logFile.Write(append(b, '\n'))
}

func size() (int, int) {
	var ws struct{ Row, Col, X, Y uint16 }
	syscall.Syscall(syscall.SYS_IOCTL, 1, syscall.TIOCGWINSZ, uintptr(unsafe.Pointer(&ws)))
	if ws.Col == 0 {
		return 80, 24
	}
	return int(ws.Col), int(ws.Row)
}

// Raw input as Node's setRawMode makes it (libuv's UV_TTY_MODE_RAW), which keeps \n → \r\n on
// output: the agents write lines with \n.
func raw() func() {
	var t syscall.Termios
	syscall.Syscall(syscall.SYS_IOCTL, 0, ioctlGet, uintptr(unsafe.Pointer(&t)))
	old := t
	t.Iflag &^= syscall.BRKINT | syscall.ICRNL | syscall.INPCK | syscall.ISTRIP | syscall.IXON
	t.Oflag |= syscall.OPOST | syscall.ONLCR
	t.Cflag |= syscall.CS8
	t.Lflag &^= syscall.ECHO | syscall.ICANON | syscall.IEXTEN | syscall.ISIG
	t.Cc[syscall.VMIN], t.Cc[syscall.VTIME] = 1, 0
	syscall.Syscall(syscall.SYS_IOCTL, 0, ioctlSet, uintptr(unsafe.Pointer(&t)))
	return func() { syscall.Syscall(syscall.SYS_IOCTL, 0, ioctlSet, uintptr(unsafe.Pointer(&old))) }
}

func out(s string) { os.Stdout.WriteString(s) }

// Input split into what a program tells apart: replies to queries, pastes, focus, keys.
type event struct {
	kind string // reply, paste, focus, key
	data string
}

func reader(ch chan<- event) {
	buf := make([]byte, 4096)
	var pend []byte
	inPaste := false
	var paste []byte
	for {
		n, err := os.Stdin.Read(buf)
		if err != nil {
			close(ch)
			return
		}
		pend = append(pend, buf[:n]...)
		for len(pend) > 0 {
			if inPaste {
				i := strings.Index(string(pend), "\x1b[201~")
				if i < 0 {
					paste = append(paste, pend...)
					pend = nil
					break
				}
				paste = append(paste, pend[:i]...)
				pend = pend[i+6:]
				inPaste = false
				ch <- event{"paste", string(paste)}
				paste = nil
				continue
			}
			if pend[0] != 0x1b {
				ch <- event{"key", string(pend[:1])}
				pend = pend[1:]
				continue
			}
			l, kind := escLen(pend)
			if l == 0 {
				// An escape and nothing after it yet: wait a little, then it is the Esc key.
				if len(pend) == 1 {
					ch <- event{"key", "\x1b"}
					pend = pend[1:]
				}
				break
			}
			s := string(pend[:l])
			pend = pend[l:]
			switch {
			case s == "\x1b[200~":
				inPaste = true
			case s == "\x1b[I" || s == "\x1b[O":
				ch <- event{"focus", s[2:]}
			case kind == "reply":
				ch <- event{"reply", s}
			default:
				ch <- event{"key", s}
			}
		}
	}
}

// The length of the escape sequence at the start of b (0 if it isn't complete yet), and whether
// it is a terminal's reply (CSI ? … c, CSI … R, CSI ? … u, OSC, DCS) or a key.
func escLen(b []byte) (int, string) {
	if len(b) < 2 {
		return 0, ""
	}
	switch b[1] {
	case '[':
		for i := 2; i < len(b); i++ {
			if b[i] >= 0x40 && b[i] <= 0x7e {
				s := string(b[:i+1])
				if strings.HasPrefix(s, "\x1b[?") && (b[i] == 'c' || b[i] == 'u') || b[i] == 'R' || strings.HasPrefix(s, "\x1b[>") && b[i] == 'c' || b[i] == 'n' {
					return i + 1, "reply"
				}
				return i + 1, "key"
			}
		}
		return 0, ""
	case ']', 'P':
		for i := 2; i < len(b); i++ {
			if b[i] == 0x07 {
				return i + 1, "reply"
			}
			if b[i] == 0x1b && i+1 < len(b) && b[i+1] == '\\' {
				return i + 2, "reply"
			}
		}
		return 0, ""
	case 'O':
		if len(b) < 3 {
			return 0, ""
		}
		return 3, "key"
	}
	return 2, "key"
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: standin ink|tui|log|query|winch")
		os.Exit(2)
	}
	args := os.Args[2:]
	if len(args) >= 2 && args[0] == "-log" {
		logFile, _ = os.OpenFile(args[1], os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
		args = args[2:]
	}
	switch os.Args[1] {
	case "ink":
		ink()
	case "tui":
		tui()
	case "log":
		n, _ := strconv.Atoi(args[0])
		buildLog(n)
	case "query":
		query(args[0], args[1:])
	case "winch":
		winch()
	case "alt":
		n, _ := strconv.Atoi(args[0])
		alt(n)
	case "progress":
		n, _ := strconv.Atoi(args[0])
		for i := 1; i <= n; i++ {
			bar := strings.Repeat("#", i*40/n) + strings.Repeat(" ", 40-i*40/n)
			fmt.Printf("\r%s[%s] %d/%d", green, bar, i, n)
			time.Sleep(200 * time.Microsecond)
		}
		fmt.Printf("%s\nPROGRESS DONE %d\n", reset, n)
	}
}

var queries = map[string]string{
	"da1": "\x1b[c", "dsr6": "\x1b[6n", "osc11": "\x1b]11;?\x1b\\", "xtversion": "\x1b[>0q", "kitty": "\x1b[?u",
}

func query(file string, names []string) {
	restore := raw()
	defer restore()
	ch := make(chan event, 64)
	go reader(ch)
	var got []string
	for _, n := range names {
		out(queries[n])
		end := time.After(700 * time.Millisecond)
	wait:
		for {
			select {
			case e, ok := <-ch:
				if !ok {
					break wait
				}
				got = append(got, n+" "+strconv.Quote(e.data))
			case <-end:
				break wait
			}
		}
	}
	os.WriteFile(file, []byte(strings.Join(got, "\n")+"\n"), 0o600)
}

func winch() {
	sig := make(chan os.Signal, 8)
	signal.Notify(sig, syscall.SIGWINCH)
	c, r := size()
	fmt.Printf("size %d %d\n", r, c)
	for range sig {
		c, r := size()
		fmt.Printf("size %d %d\n", r, c)
	}
}

func alt(n int) {
	restore := raw()
	out("\x1b[?1049h\x1b[?25l")
	defer func() { out("\x1b[?25h\x1b[?1049l"); restore() }()
	sig := make(chan os.Signal, 8)
	signal.Notify(sig, syscall.SIGWINCH)
	ch := make(chan event, 64)
	go reader(ch)
	frame := func(label string) {
		cols, rows := size()
		var b strings.Builder
		b.WriteString("\x1b[?2026h")
		for r := 1; r <= rows; r++ {
			l := fmt.Sprintf("%s row %d 世界 %s", label, r, strings.Repeat("·", cols))
			fmt.Fprintf(&b, "\x1b[%d;1H\x1b[7m%s\x1b[0m", r, wrap(l, cols-1)[0])
		}
		b.WriteString("\x1b[?2026l")
		out(b.String())
	}
	for i := 1; i <= n; i++ {
		frame("frame " + strconv.Itoa(i))
	}
	last := "frame " + strconv.Itoa(n)
	for {
		select {
		case <-sig:
			last = "redrawn " + last
			frame(last)
		case e, ok := <-ch:
			if !ok || e.data == "q" {
				return
			}
		}
	}
}

const (
	green = "\x1b[32m"
	red   = "\x1b[31m"
	bold  = "\x1b[1m"
	dim   = "\x1b[2m"
	reset = "\x1b[0m"
)

func buildLog(n int) {
	for i := 1; i <= n; i++ {
		pct := i * 100 / n
		switch {
		case i%500 == 0:
			for p := 0; p <= 100; p += 25 {
				fmt.Printf("\rDownloading deps %3d%%", p)
			}
			fmt.Print("\n")
		case i%100 == 0:
			fmt.Printf("%s警告%s: 世界のファイル %d ✻ 한국어 — wide line\n", red, reset, i)
		case i%50 == 0:
			fmt.Printf("%s[%3d%%]%s %s\n", green, pct, reset, strings.Repeat(fmt.Sprintf("long-%d ", i), 30))
		default:
			fmt.Printf("%s[%3d%%]%s Building CXX object src/module_%d/file_%d.cc.o\n", green, pct, reset, i%37, i)
		}
	}
	fmt.Printf("%sBUILD DONE %d%s\n", bold, n, reset)
}

// The spinners turn for this many ticks of 100 ms after the last input, then stop, so screens
// settle to be compared, and turn while the app is away.
const ticks = 50

var spinner = []string{"⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"}

// The answer the agents print for a prompt: a wrapped paragraph, wide characters, a coloured diff.
func answer(prompt string, cols int) []string {
	return []string{
		"",
		bold + "> " + prompt + reset,
		"",
		"⏺ Read the prompt (" + strconv.Itoa(len(prompt)) + " bytes). 世界の答え ✻ " + strings.Repeat("words that wrap ", cols/12),
		"  " + green + "+ added line 一" + reset,
		"  " + red + "- removed line 二" + reset,
	}
}

// Claude Code's way (Ink's log-update): the frame below the printed lines is erased line by line
// and written again on every change, inside synchronized output.
func ink() {
	restore := raw()
	out("\x1b[?2004h\x1b[?1004h\x1b[?25l")
	defer func() { out("\x1b[?2004l\x1b[?1004l\x1b[?25h"); restore() }()
	ch := make(chan event, 64)
	go reader(ch)
	sig := make(chan os.Signal, 8)
	signal.Notify(sig, syscall.SIGWINCH)
	// It asks the background colour to pick a light or dark look, and goes on without it.
	out(queries["osc11"])
	note(map[string]any{"start": "ink"})
	fmt.Print(bold + "Stand-in agent ✻ 世界" + reset + "\n" + dim + "ink-style: redrawn in place" + reset + "\n")
	input, status, prev, frame, idle := "", "focus: ?", 0, 0, 0
	tick := time.NewTicker(100 * time.Millisecond)
	draw := func() {
		cols, _ := size()
		bar := strings.Repeat("─", max(cols-2, 0))
		lines := []string{
			"╭" + bar + "╮",
			"│ > " + input + strings.Repeat(" ", max(cols-5-width(input), 0)) + "│",
			"╰" + bar + "╯",
			"  " + spinner[frame%len(spinner)] + " Thinking… (" + strconv.Itoa(frame/10) + "s · esc to interrupt) " + status,
		}
		var b strings.Builder
		b.WriteString("\x1b[?2026h")
		for i := 0; i < prev; i++ {
			b.WriteString("\x1b[2K")
			if i < prev-1 {
				b.WriteString("\x1b[1A")
			}
		}
		if prev > 0 {
			b.WriteString("\x1b[G")
		}
		b.WriteString(strings.Join(lines, "\n") + "\n")
		b.WriteString("\x1b[?2026l")
		out(b.String())
		prev = len(lines) + 1
	}
	commit := func(ls []string) {
		var b strings.Builder
		for i := 0; i < prev; i++ {
			b.WriteString("\x1b[2K")
			if i < prev-1 {
				b.WriteString("\x1b[1A")
			}
		}
		b.WriteString("\x1b[G")
		out(b.String() + strings.Join(ls, "\n") + "\n")
		prev = 0
	}
	draw()
	for {
		select {
		case <-tick.C:
			if idle < ticks {
				idle++
				frame++
				draw()
			}
		case <-sig:
			c, r := size()
			note(map[string]any{"size": []int{c, r}})
			draw()
		case e, ok := <-ch:
			if !ok {
				return
			}
			note(map[string]any{e.kind: e.data})
			// Focus coming and going redraws a frame but doesn't start the spinner again:
			// a reattach is then quiet.
			if e.kind != "focus" {
				idle = 0
			}
			switch e.kind {
			case "reply":
			case "focus":
				status = "focus: " + map[string]string{"I": "in", "O": "out"}[e.data]
			case "paste":
				input += fmt.Sprintf("[Pasted text +%d lines]", lineCount(e.data))
			case "key":
				switch e.data {
				case "\x03":
					commit([]string{"bye"})
					return
				case "\r":
					cols, _ := size()
					commit(answer(input, cols))
					input = ""
				case "\x7f":
					if r := []rune(input); len(r) > 0 {
						input = string(r[:len(r)-1])
					}
				default:
					if e.data[0] >= 0x20 && e.data[0] != 0x1b {
						input += e.data
					}
				}
			}
			draw()
		}
	}
}

// Codex's way (ratatui's inline viewport): it asks where the cursor is, keeps a viewport of a
// few rows at the bottom drawn by absolute position, and puts history above it by scrolling a
// region that ends just above the viewport.
func tui() {
	restore := raw()
	defer restore()
	ch := make(chan event, 64)
	go reader(ch)
	sig := make(chan os.Signal, 8)
	signal.Notify(sig, syscall.SIGWINCH)
	started := time.Now()
	out(queries["dsr6"])
	row := 0
	end := time.After(2 * time.Second)
ask:
	for {
		select {
		case e := <-ch:
			if e.kind == "reply" && strings.HasSuffix(e.data, "R") {
				fmt.Sscanf(e.data, "\x1b[%d;", &row)
				break ask
			}
		case <-end:
			break ask
		}
	}
	note(map[string]any{"start": "tui", "cursorRow": row, "askedMs": time.Since(started).Milliseconds()})
	// As crossterm asks whether the keyboard enhancement is there: kitty's query, then DA1.
	out(queries["kitty"] + queries["da1"])
	out("\x1b[?2004h\x1b[?1004h")
	defer out("\x1b[?2004l\x1b[?1004l\x1b[r\x1b[?25h")
	const h = 5
	cols, rows := size()
	if row == 0 {
		row = rows
	}
	// Room for the viewport: scroll the screen up from the bottom row if the cursor is too low.
	top := row
	if row+h-1 > rows {
		out(fmt.Sprintf("\x1b[%d;1H", rows) + strings.Repeat("\n", row+h-1-rows))
		top = rows - h + 1
	}
	input, status, frame, idle := "", "focus: ?", 0, 0
	draw := func() {
		var b strings.Builder
		b.WriteString("\x1b[?2026h\x1b[?25l")
		lines := []string{
			dim + strings.Repeat("─", cols) + reset,
			"▌ " + input,
			"",
			"  " + spinner[frame%len(spinner)] + " Working (" + strconv.Itoa(frame/10) + "s • Esc to interrupt) " + status,
			dim + "  ⏎ send   ⌃C quit" + reset,
		}
		for i, l := range lines {
			fmt.Fprintf(&b, "\x1b[%d;1H\x1b[2K%s", top+i, l)
		}
		fmt.Fprintf(&b, "\x1b[%d;%dH\x1b[?25h\x1b[?2026l", top+1, 3+width(input))
		out(b.String())
	}
	history := func(ls []string) {
		var b strings.Builder
		// While there is room below, the viewport moves down and the lines go where it was;
		// after that they scroll up above it.
		if n := min(rows-h+1-top, len(ls)); n > 0 {
			fmt.Fprintf(&b, "\x1b[%d;1H\x1b[J", top)
			for i := 0; i < n; i++ {
				fmt.Fprintf(&b, "\x1b[%d;1H%s", top+i, ls[i])
			}
			top += n
			ls = ls[n:]
		}
		if top > 1 && len(ls) > 0 {
			fmt.Fprintf(&b, "\x1b[1;%dr\x1b[%d;1H", top-1, top-1)
			for _, l := range ls {
				b.WriteString("\r\n" + l)
			}
			b.WriteString("\x1b[r")
		}
		out(b.String())
	}
	history([]string{bold + "Stand-in agent ✻ 世界" + reset, dim + "tui-style: an inline viewport" + reset})
	draw()
	tick := time.NewTicker(100 * time.Millisecond)
	for {
		select {
		case <-tick.C:
			if idle < ticks {
				idle++
				frame++
				draw()
			}
		case <-sig:
			cols, rows = size()
			note(map[string]any{"size": []int{cols, rows}})
			fmt.Fprintf(os.Stdout, "\x1b[%d;1H\x1b[J", max(min(top, rows-h+1), 1))
			top = max(rows-h+1, 1)
			draw()
		case e, ok := <-ch:
			if !ok {
				return
			}
			note(map[string]any{e.kind: e.data})
			// Focus coming and going redraws a frame but doesn't start the spinner again:
			// a reattach is then quiet.
			if e.kind != "focus" {
				idle = 0
			}
			switch e.kind {
			case "focus":
				status = "focus: " + map[string]string{"I": "in", "O": "out"}[e.data]
			case "paste":
				input += fmt.Sprintf("[Pasted %d chars]", len([]rune(e.data)))
			case "key":
				switch e.data {
				case "\x03":
					fmt.Fprintf(os.Stdout, "\x1b[%d;1H\x1b[J", top)
					return
				case "\r":
					var ls []string
					for _, l := range answer(input, cols) {
						ls = append(ls, wrap(l, cols)...)
					}
					history(ls)
					input = ""
				case "\x7f":
					if r := []rune(input); len(r) > 0 {
						input = string(r[:len(r)-1])
					}
				default:
					if e.data[0] >= 0x20 && e.data[0] != 0x1b {
						input += e.data
					}
				}
			}
			draw()
		}
	}
}

// A line cut into rows of the terminal's width, as ratatui does before it inserts history
// (escape sequences take no columns).
func wrap(s string, cols int) []string {
	var out []string
	var row strings.Builder
	w := 0
	rs := []rune(s)
	for i := 0; i < len(rs); i++ {
		if rs[i] == 0x1b {
			j := i + 1
			for j < len(rs) && !(rs[j] >= 0x40 && rs[j] <= 0x7e && j > i+1) {
				j++
			}
			row.WriteString(string(rs[i : j+1]))
			i = j
			continue
		}
		cw := width(string(rs[i]))
		if w+cw > cols {
			out = append(out, row.String())
			row.Reset()
			w = 0
		}
		row.WriteRune(rs[i])
		w += cw
	}
	return append(out, row.String())
}

// Lines in a paste: terminals send its line breaks as \r, as typed.
func lineCount(s string) int {
	return len(strings.FieldsFunc(strings.ReplaceAll(s, "\r\n", "\n"), func(r rune) bool { return r == '\r' || r == '\n' }))
}

// Columns a string takes: two for the East Asian wide ranges the stand-ins print, one otherwise.
func width(s string) int {
	w := 0
	for _, r := range s {
		switch {
		case r >= 0x1100 && r <= 0x115f, r >= 0x2e80 && r <= 0xa4cf, r >= 0xac00 && r <= 0xd7a3,
			r >= 0xf900 && r <= 0xfaff, r >= 0xff00 && r <= 0xff60, r >= 0xffe0 && r <= 0xffe6:
			w += 2
		default:
			w++
		}
	}
	return w
}
