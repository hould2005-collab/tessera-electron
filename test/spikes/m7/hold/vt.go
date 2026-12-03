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
	osc    bool   // the string being read is an OSC, which BEL also ends
	params []byte // a CSI's parameter and intermediate bytes

	alt    bool
	modes  map[int]bool
	mouse  int // 9, 1000, 1002 or 1003: xterm.js keeps one protocol, the last set
	enc    int // 1005, 1006, 1015 or 1016: likewise one encoding
	keypad bool

	n     int64 // bytes read
	altAt int64 // n when the alternate screen was last switched on

	query func(reply string) // a query the holder may answer itself
}

const (
	stGround = iota
	stEsc
	stEscInter
	stCSI
	stStr
)

func newParser() *parser {
	return &parser{modes: map[int]bool{7: true, 25: true}}
}

func (p *parser) ground() bool { return p.st == stGround && p.utf == 0 }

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
		switch {
		case b == 0x1b:
			p.st = stEsc
		case b >= 0xC2 && b <= 0xDF:
			p.utf = 1
		case b >= 0xE0 && b <= 0xEF:
			p.utf = 2
		case b >= 0xF0 && b <= 0xF4:
			p.utf = 3
		}
	case stEsc:
		switch {
		case b == '[':
			p.st, p.params = stCSI, p.params[:0]
		case b == ']':
			p.st, p.osc = stStr, true
		case b == 'P' || b == '_' || b == '^' || b == 'X':
			p.st, p.osc = stStr, false
		case b >= 0x20 && b <= 0x2f:
			p.st = stEscInter
		case cancel:
			p.st = stGround
		case b < 0x20: // ESC again, or a control that runs without ending the sequence
		default:
			switch b {
			case '=':
				p.keypad = true
			case '>':
				p.keypad = false
			case 'c': // RIS
				p.alt, p.mouse, p.enc, p.keypad = false, 0, 0, false
				p.modes = map[int]bool{7: true, 25: true}
			}
			p.st = stGround
		}
	case stEscInter:
		switch {
		case b == 0x1b:
			p.st = stEsc
		case cancel || (b >= 0x30 && b <= 0x7e):
			p.st = stGround
		}
	case stCSI:
		switch {
		case b == 0x1b:
			p.st = stEsc
		case cancel:
			p.st = stGround
		case b < 0x20:
		case b <= 0x3f:
			if len(p.params) < 64 {
				p.params = append(p.params, b)
			}
		case b <= 0x7e:
			p.csi(b)
			p.st = stGround
		}
	case stStr:
		// ESC \ ends a string: the ESC leaves it, and the \ is then a
		// one-byte escape sequence.
		switch {
		case b == 0x1b:
			p.st = stEsc
		case cancel || (b == 0x07 && p.osc):
			p.st = stGround
		}
	}
}

func (p *parser) csi(final byte) {
	s := string(p.params)
	switch {
	case (final == 'h' || final == 'l') && strings.HasPrefix(s, "?"):
		for _, f := range strings.Split(s[1:], ";") {
			if n, err := strconv.Atoi(f); err == nil {
				p.setMode(n, final == 'h')
			}
		}
	case final == 'c' && (s == "" || s == "0") && p.query != nil:
		p.query("\x1b[?62;22c") // DA1
	case final == 'n' && s == "5" && p.query != nil:
		p.query("\x1b[0n") // DSR 5: the terminal is fine
	}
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
// Not tracked at all: colours and attributes (SGR), character sets, the
// cursor's place and shape, tab stops, origin mode. Text after the trim point
// may be drawn with the wrong attributes until the program sets them again.
func (p *parser) prefix() []byte {
	var b strings.Builder
	set := func(n int) { b.WriteString("\x1b[?" + strconv.Itoa(n) + "h") }
	if p.alt {
		set(1049)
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
	return []byte(b.String())
}
