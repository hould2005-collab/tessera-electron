package main

import (
	"strconv"
	"strings"
)

// A parser follows the program's output just far enough to know two things:
// which modes a terminal that has read all of it would be in, and whether it
// would be in the middle of an escape sequence or a UTF-8 character. It keeps
// no screen. The states follow xterm.js's parser, since that is what reads
// the replay.
type parser struct {
	st     int
	utf    int    // continuation bytes a UTF-8 character still needs
	c2     bool   // the last byte was 0xC2, which starts a C1 control's two bytes
	osc    bool   // the string being read is an OSC, which BEL also ends
	str    []byte // an OSC's first bytes: enough for a colour query, or all of one told
	params []byte // a CSI's parameter and intermediate bytes
	inter  []byte // an escape sequence's intermediate bytes

	alt    bool
	modes  map[int]bool
	mouse  int // 9, 1000, 1002 or 1003: xterm.js keeps one protocol, the last set
	enc    int // 1005, 1006, 1015 or 1016: likewise one encoding
	keypad bool
	insert bool
	g      [4]string // G0 to G3 as designated ("(0": line drawing in G0); "" is ASCII
	gl     int       // which of them is in use: SO, SI, LS2, LS3
	// The kitty keyboard protocol's flags, for the main screen and the
	// alternate one: what is in effect, and the stack under it. The app's
	// terminal writes keys by them, so a replay that lost them would have
	// Shift+Return submit what it should only break.
	kitty  [2]int
	kstack [2][]int

	n     int64 // bytes read
	altAt int64 // n when the alternate screen was last switched on

	query func(q string) // a query the holder may answer itself: da1, dsr5, or an OSC's number
	// told hears each OSC of at most maxOSC bytes, whole, and whether BEL
	// ended it; bell hears the bell. Only the parser that reads all output
	// has them (attention.go).
	told func(osc string, bel bool)
	bell func()
}

const (
	stGround = iota
	stEsc
	stEscInter
	stCSI
	stStr
)

const maxQuery = 32

// maxOSC is the longest OSC told (zellij's limit for OSC 7501): a longer one
// is passed over.
const maxOSC = 4096

// maxKittyStack is how deep a screen's stack of keyboard flags goes; the
// oldest entry goes first, as in kitty.
const maxKittyStack = 16

func newParser() *parser {
	return &parser{modes: map[int]bool{7: true, 25: true}}
}

func (p *parser) ground() bool { return p.st == stGround && p.utf == 0 && !p.c2 }

func (p *parser) feed(data []byte) {
	for _, b := range data {
		p.step(b)
	}
}

// feedUntilGround reads data up to the first point where a fresh terminal
// could start, and returns how many bytes that took.
func (p *parser) feedUntilGround(data []byte) int {
	for i, b := range data {
		p.step(b)
		if p.ground() {
			return i + 1
		}
	}
	return len(data)
}

func (p *parser) step(b byte) {
	p.n++
	// xterm.js decodes UTF-8 first, so U+0080 to U+009F (0xC2, then the
	// code) are the C1 controls, in every state.
	if p.c2 && b >= 0x80 && b <= 0x9f {
		p.c2, p.utf = false, 0
		p.c1(b)
		return
	}
	p.c2 = b == 0xC2
	if (b == 0x0e || b == 0x0f) && p.st != stStr {
		p.gl = int(0x0f - b) // SO: G1. SI: G0.
	}
	cancel := b == 0x18 || b == 0x1a
	switch p.st {
	case stGround:
		if p.utf > 0 {
			if b&0xC0 == 0x80 {
				p.utf--
				return
			}
			p.utf = 0
		}
		if b == 0x1b {
			p.st = stEsc
		} else {
			p.rang(b)
			p.lead(b)
		}
	case stEsc:
		switch {
		case b == '[':
			p.st, p.params = stCSI, p.params[:0]
		case b == ']':
			p.st, p.osc, p.str = stStr, true, p.str[:0]
		case b == 'P' || b == '_' || b == '^' || b == 'X':
			p.st, p.osc = stStr, false
		case b >= 0x20 && b <= 0x2f:
			p.st, p.inter = stEscInter, append(p.inter[:0], b)
		case cancel:
			p.st = stGround
		case b >= 0x80: // a character ends the sequence, and its other bytes follow
			p.st = stGround
			p.lead(b)
		case b < 0x20: // ESC again, or a control that runs without ending the sequence
			p.rang(b)
		default:
			switch b {
			case '=':
				p.keypad = true
			case '>':
				p.keypad = false
			case 'n':
				p.gl = 2
			case 'o':
				p.gl = 3
			case 'c': // RIS
				p.alt, p.mouse, p.enc = false, 0, 0
				p.kitty, p.kstack = [2]int{}, [2][]int{}
				p.softReset()
			}
			p.st = stGround
		}
	case stEscInter:
		switch {
		case b == 0x1b:
			p.st = stEsc
		case b >= 0x20 && b <= 0x2f:
			p.inter = append(p.inter, b)
		case cancel || b >= 0x80:
			p.st = stGround
			p.lead(b)
		case b < 0x20:
			p.rang(b)
		case b >= 0x30 && b <= 0x7e:
			// ESC ( F and its like designate a character set: ( ) * + for
			// G0 to G3, and - . / for G1 to G3 again.
			if i := strings.IndexByte("()*+ -./", p.inter[0]); len(p.inter) == 1 && i >= 0 && i != 4 {
				if p.g[i%4] = string([]byte{p.inter[0], b}); i < 4 && b == 'B' {
					p.g[i%4] = "" // ASCII, as a fresh terminal has it
				}
			}
			p.st = stGround
		}
	case stCSI:
		switch {
		case b == 0x1b:
			p.st = stEsc
		case cancel || b >= 0x80:
			p.st = stGround
			p.lead(b)
		case b < 0x20:
			p.rang(b)
		case b <= 0x3f:
			if len(p.params) < 64 {
				p.params = append(p.params, b)
			}
		case b <= 0x7e:
			p.csi(b)
			p.st = stGround
		}
	case stStr:
		// ESC \ ends a string: the ESC ends it, and the \ is then a
		// one-byte escape sequence.
		switch {
		case b == 0x1b:
			p.oscEnd(false)
			p.st = stEsc
		case b == 0x07 && p.osc:
			p.oscEnd(true)
			p.st = stGround
		case cancel:
			p.st = stGround
		case p.osc && len(p.str) <= p.strLimit():
			p.str = append(p.str, b)
		}
	}
}

// rang tells the bell: a BEL that runs as a control, not one that ends a string.
func (p *parser) rang(b byte) {
	if b == 0x07 && p.bell != nil {
		p.bell()
	}
}

// strLimit is how much of an OSC is kept: past it, the OSC is passed over.
func (p *parser) strLimit() int {
	if p.told != nil {
		return maxOSC
	}
	return maxQuery
}

// lead notes how many more bytes the character that b starts has.
func (p *parser) lead(b byte) {
	switch {
	case b >= 0xC2 && b <= 0xDF:
		p.utf = 1
	case b >= 0xE0 && b <= 0xEF:
		p.utf = 2
	case b >= 0xF0 && b <= 0xF4:
		p.utf = 3
	}
}

// c1 is a C1 control, b being its code: 0x80 to 0x9f.
func (p *parser) c1(b byte) {
	if p.st == stStr && p.osc && b == 0x9c {
		// The 0xC2, unless the string was already past what is kept.
		if n := len(p.str); n > 0 && n <= p.strLimit() && p.str[n-1] == 0xC2 {
			p.str = p.str[:n-1]
		}
		p.oscEnd(false)
	}
	switch b {
	case 0x9b:
		p.st, p.params = stCSI, p.params[:0]
	case 0x9d:
		p.st, p.osc, p.str = stStr, true, p.str[:0]
	case 0x90, 0x98, 0x9e, 0x9f:
		p.st, p.osc = stStr, false
	default: // ST among them
		p.st = stGround
	}
}

// oscEnd tells the OSC, and looks for a colour query: OSC 10, 11 or 12 with
// "?". "10;?;?" asks for 10 and 11.
func (p *parser) oscEnd(bel bool) {
	if !p.osc {
		return
	}
	if p.told != nil && len(p.str) <= maxOSC {
		p.told(string(p.str), bel)
	}
	if p.query == nil || len(p.str) > maxQuery {
		return
	}
	f := strings.Split(string(p.str), ";")
	n, err := strconv.Atoi(f[0])
	for i, v := range f[1:] {
		if err == nil && v == "?" && n+i >= 10 && n+i <= 12 {
			p.query(strconv.Itoa(n + i))
		}
	}
}

func (p *parser) csi(final byte) {
	s := string(p.params)
	set := final == 'h' || final == 'l'
	switch {
	case set && strings.HasPrefix(s, "?"):
		for _, f := range strings.Split(s[1:], ";") {
			if n, err := strconv.Atoi(f); err == nil {
				p.setMode(n, final == 'h')
			}
		}
	case set:
		for _, f := range strings.Split(s, ";") {
			if f == "4" {
				p.insert = final == 'h'
			}
		}
	case final == 'p' && s == "!": // DECSTR
		p.softReset()
	case final == 'u' && s != "" && strings.IndexByte("><=", s[0]) >= 0:
		p.kittyKeys(s[0], s[1:])
	case final == 'c' && (s == "" || s == "0") && p.query != nil:
		p.query("da1")
	case final == 'n' && s == "5" && p.query != nil:
		p.query("dsr5")
	}
}

// kittyKeys follows the kitty keyboard protocol: CSI > flags u pushes the
// flags in effect and sets new ones, CSI < n u pops n (one when not said),
// CSI = flags ; mode u sets (1, or not said), adds (2) or takes away (3).
// Each screen has its own.
func (p *parser) kittyKeys(kind byte, params string) {
	num := func(i, or int) int {
		f := strings.Split(params, ";")
		if i < len(f) {
			if n, err := strconv.Atoi(f[i]); err == nil && n >= 0 && n < 1<<16 {
				return n
			}
		}
		return or
	}
	s := 0
	if p.alt {
		s = 1
	}
	switch kind {
	case '>':
		p.kstack[s] = append(p.kstack[s], p.kitty[s])
		if len(p.kstack[s]) > maxKittyStack {
			p.kstack[s] = p.kstack[s][1:]
		}
		p.kitty[s] = num(0, 0)
	case '<':
		for n := max(1, num(0, 1)); n > 0; n-- {
			p.kitty[s] = 0
			if l := len(p.kstack[s]); l > 0 {
				p.kitty[s], p.kstack[s] = p.kstack[s][l-1], p.kstack[s][:l-1]
			}
		}
	case '=':
		switch f := num(0, 0); num(1, 1) {
		case 2:
			p.kitty[s] |= f
		case 3:
			p.kitty[s] &^= f
		default:
			p.kitty[s] = f
		}
	}
}

// kittyPrefix puts one screen's flags and stack back, on the screen the
// terminal is on: the oldest set, each after it pushed.
func (p *parser) kittyPrefix(s int) string {
	all := append(append([]int{}, p.kstack[s]...), p.kitty[s])
	if len(all) == 1 && all[0] == 0 {
		return ""
	}
	out := ""
	if all[0] != 0 {
		out = "\x1b[=" + strconv.Itoa(all[0]) + ";1u"
	}
	for _, f := range all[1:] {
		out += "\x1b[>" + strconv.Itoa(f) + "u"
	}
	return out
}

// softReset is what xterm.js puts back on DECSTR. The alternate screen and
// the mouse stay as they are; RIS resets those too.
func (p *parser) softReset() {
	p.modes = map[int]bool{7: true, 25: true}
	p.keypad, p.insert = false, false
	p.g, p.gl = [4]string{}, 0
}

func (p *parser) setMode(n int, on bool) {
	switch n {
	case 47, 1047, 1049:
		if on && !p.alt {
			p.altAt = p.n
		}
		p.alt = on
	case 9, 1000, 1002, 1003:
		p.mouse = 0
		if on {
			p.mouse = n
		}
	case 1005, 1006, 1015, 1016:
		p.enc = 0
		if on {
			p.enc = n
		}
	case 66:
		p.keypad = on
	case 1, 7, 25, 1004, 2004:
		p.modes[n] = on
	}
}

// prefix is what puts a fresh terminal into these modes.
//
// Left out on purpose:
//   - 2026, synchronized output. A program switches it on and off around each
//     frame. Restored without the "off" that ends the frame, it would leave
//     the terminal holding its drawing back.
//   - the scroll region. Its rows belong to the size and the screen at the
//     time, which the replay doesn't have; a wrong region breaks ordinary
//     scrolling, and a full-screen program sets its own again when it draws.
//
// Not tracked at all: colours and attributes (SGR), the cursor's place and
// shape, what DECSC saved, tab stops, origin mode. Text after the trim point
// may be drawn with the wrong attributes until the program sets them again.
func (p *parser) prefix() []byte {
	var b strings.Builder
	set := func(n int) { b.WriteString("\x1b[?" + strconv.Itoa(n) + "h") }
	// The keyboard flags are each screen's own: the main screen's first,
	// while the terminal is still on it. The alternate screen keeps its own
	// while the program is off it, and finds them on its way back, so they
	// are put there too: in, and out again if the program is out.
	b.WriteString(p.kittyPrefix(0))
	if alt := p.kittyPrefix(1); p.alt {
		set(1049)
		b.WriteString(alt)
	} else if alt != "" {
		b.WriteString("\x1b[?1049h" + alt + "\x1b[?1049l")
	}
	for _, n := range []int{1, 1004, 2004} {
		if p.modes[n] {
			set(n)
		}
	}
	if p.mouse != 0 {
		set(p.mouse)
	}
	if p.enc != 0 {
		set(p.enc)
	}
	for _, n := range []int{7, 25} {
		if !p.modes[n] {
			b.WriteString("\x1b[?" + strconv.Itoa(n) + "l")
		}
	}
	if p.keypad {
		b.WriteString("\x1b=")
	}
	if p.insert {
		b.WriteString("\x1b[4h")
	}
	for _, g := range p.g {
		if g != "" {
			b.WriteString("\x1b" + g)
		}
	}
	b.WriteString([]string{"", "\x0e", "\x1bn", "\x1bo"}[p.gl])
	return []byte(b.String())
}
