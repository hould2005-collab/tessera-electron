package main

import (
	"encoding/base64"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

// What each pane's program says of itself, for the app's agents (M7 step 7):
// its reports in OSC 7501, its title, its notifications and the bell, the
// program in front, and when the pane was last seen and when it ended. hold
// keeps them, says them in the pane's JSON and in 's' when they change, and
// decides nothing: what they mean is the app's (src/core/hold-agents.ts).
//
// OSC 7501 and the notifications are read as zellij 0.46.1 reads them, so a
// program says the same to either: a report zellij would refuse is passed over.

// facts are a pane's, guarded by the server's mutex. Times are ms since 1970.
type facts struct {
	Title   string   `json:"title,omitempty"`
	Reports []report `json:"reports"`
	Notice  *notice  `json:"notice,omitempty"`
	Bell    int64    `json:"bell,omitempty"`
	Front   string   `json:"front,omitempty"`
	Seen    int64    `json:"seen,omitempty"`
	Ended   int64    `json:"ended,omitempty"`
}

// A report is the last OSC 7501 of an id ("" for none).
type report struct {
	ID       string `json:"id,omitempty"`
	State    string `json:"state"`
	App      string `json:"app,omitempty"`
	Kind     string `json:"kind,omitempty"`
	Msg      string `json:"msg,omitempty"`
	Title    string `json:"title,omitempty"`
	Progress *int   `json:"progress,omitempty"`
	At       int64  `json:"at"`
	pgid     int    // the foreground group it came from
}

type notice struct {
	Title string `json:"title,omitempty"`
	Body  string `json:"body,omitempty"`
	At    int64  `json:"at"`
}

const (
	maxReports = 8
	maxTitle   = 256
	// tellEvery is how often a pane's facts go out at most: Claude Code turns
	// its title's glyph about ten times a second while it works.
	tellEvery = 200 * time.Millisecond
	// statusAnswer is zellij's answer to "OSC 7501 ; ?": the states and kinds it knows.
	statusAnswer = "?:states=idle,working,done,blocked,error:kinds=permission,question,auth"
)

func nowMs() int64 { return time.Now().UnixMilli() }

func newFacts() facts { return facts{Reports: []report{}} }

// told is an OSC the program wrote, whole. Call with s.mu held.
func (p *pane) told(osc string, bel bool) {
	num, body, _ := strings.Cut(osc, ";")
	hasBody := strings.Contains(osc, ";")
	f := &p.facts
	switch num {
	case "0", "2":
		if !hasBody {
			return
		}
		if t := cutText(clean(strings.TrimSpace(body)), maxTitle); t != f.Title {
			f.Title = t
			p.tell()
		}
	case "7501":
		m, ok := readStatus(body)
		switch {
		case !ok:
		case m.query && bel:
			p.answer("7501bel")
		case m.query:
			p.answer("7501")
		case f.apply(m, nowMs(), p.fpgid):
			p.tell()
		}
	case "9":
		// ConEmu's OSC 9 has commands 1 to 12 ("9;4;1;50" is progress), not notifications.
		params := strings.Split(body, ";")
		if n, err := strconv.Atoi(params[0]); hasBody && body != "" && !(len(params) > 1 && err == nil && n >= 1 && n <= 12) {
			p.noticed("", body)
		}
	case "777":
		params := strings.Split(body, ";")
		if params[0] == "notify" && len(params) > 1 {
			title, rest := params[1], ""
			if len(params) > 2 {
				rest = strings.Join(params[2:], ";")
			}
			if title != "" || rest != "" {
				p.noticed(title, rest)
			}
		}
	case "99":
		if hasBody && body != "" {
			p.kitty(body)
		}
	}
}

// kitty reads OSC 99 (kitty's notifications): metadata, ";", the payload. A
// notice may come in parts, each with "d=0" but the last; its title and body
// are kept until then.
func (p *pane) kitty(body string) {
	meta, payload, _ := strings.Cut(body, ";")
	m := map[string]string{}
	for _, kv := range strings.Split(meta, ":") {
		if k, v, ok := strings.Cut(kv, "="); ok {
			m[k] = v
		}
	}
	if m["e"] == "1" {
		if b, ok := decode64(payload); ok {
			payload = string(b)
		}
	}
	if p.kittyID != m["i"] {
		p.kittyID, p.kittyTitle, p.kittyBody = m["i"], "", ""
	}
	switch m["p"] {
	case "", "title":
		p.kittyTitle = cutText(p.kittyTitle+payload, maxOSC)
	case "body":
		p.kittyBody = cutText(p.kittyBody+payload, maxOSC)
	default: // closing one, asking what is supported, an icon, buttons: no notice
		return
	}
	if m["d"] == "0" {
		return
	}
	title, b := p.kittyTitle, p.kittyBody
	p.kittyID, p.kittyTitle, p.kittyBody = "", "", ""
	if title != "" || b != "" {
		p.noticed(title, b)
	}
}

func (p *pane) noticed(title, body string) {
	p.facts.Notice = &notice{Title: clean(title), Body: clean(body), At: nowMs()}
	p.tell()
}

// rang is the bell. Call with s.mu held.
func (p *pane) rang() {
	p.facts.Bell = nowMs()
	p.tell()
}

// front notes the program in front: its terminal's foreground group, read at
// each read of output, and its name when the group changes. A working or
// blocked report from another group goes: an agent killed before it said
// "clear" leaves no work behind. Call with s.mu held.
func (p *pane) front() {
	var pgid int32
	if ioctl(p.pty, syscall.TIOCGPGRP, &pgid) != nil || pgid <= 0 || int(pgid) == p.fpgid {
		return
	}
	p.fpgid = int(pgid)
	changed := p.facts.dropTransient(func(r report) bool { return r.pgid != p.fpgid })
	if name := nameOf(p.fpgid); name != p.facts.Front {
		p.facts.Front, changed = name, true
	}
	if changed {
		p.tell()
	}
}

// noteEnd notes the program's end: its work is over. Call with s.mu held.
func (p *pane) noteEnd() {
	p.facts.Ended = nowMs()
	p.facts.dropTransient(func(report) bool { return true })
	p.tell()
}

// seen notes that a driver says the pane has been seen. Call with s.mu held.
func (p *pane) markSeen() {
	p.facts.Seen = nowMs()
	p.tell()
}

// tell says the pane's facts to every client of the session: at once, or,
// within tellEvery of the last time, then, as they are by then. Call with
// s.mu held.
func (p *pane) tell() {
	if p.telling {
		return
	}
	p.telling = true
	time.AfterFunc(max(0, time.Until(p.toldAt.Add(tellEvery))), func() {
		s := p.s
		s.mu.Lock()
		defer s.mu.Unlock()
		p.telling, p.toldAt = false, time.Now()
		if s.panes[p.id] == p && !s.done {
			s.all(paneFrame('s', p.id, jsonOf(p.facts)))
		}
	})
}

// dropTransient takes away the working and blocked reports `which` says, and
// says whether it took any.
func (f *facts) dropTransient(which func(report) bool) bool {
	kept := []report{}
	for _, r := range f.Reports {
		if (r.State != "working" && r.State != "blocked") || !which(r) {
			kept = append(kept, r)
		}
	}
	changed := len(kept) != len(f.Reports)
	f.Reports = kept
	return changed
}

// apply takes a report or a "clear", and says whether the facts changed. A
// report the same as its id's last keeps that one's time, so a repeat isn't
// news. The oldest id goes when a ninth comes.
func (f *facts) apply(m status, now int64, pgid int) bool {
	if m.clear {
		kept := []report{}
		for _, r := range f.Reports {
			if m.r.ID != "" && r.ID != m.r.ID && !strings.HasPrefix(r.ID, m.r.ID+"/") {
				kept = append(kept, r)
			}
		}
		changed := len(kept) != len(f.Reports)
		f.Reports = kept
		return changed
	}
	r := m.r
	r.At, r.pgid = now, pgid
	for i, old := range f.Reports {
		if old.ID != r.ID {
			continue
		}
		same := old.State == r.State && old.App == r.App && old.Kind == r.Kind && old.Msg == r.Msg && old.Title == r.Title &&
			(old.Progress == nil) == (r.Progress == nil) && (old.Progress == nil || *old.Progress == *r.Progress)
		if same {
			f.Reports[i].pgid = pgid
			return false
		}
		f.Reports = append(f.Reports[:i:i], f.Reports[i+1:]...)
		break
	}
	if len(f.Reports) >= maxReports {
		f.Reports = f.Reports[1:]
	}
	f.Reports = append(f.Reports, r)
	return true
}

// A status is an OSC 7501's body read: a query, a "clear" (of an id and
// those under it, or of all), or a report.
type status struct {
	query bool
	clear bool
	r     report
}

var (
	reportStates = map[string]bool{"idle": true, "working": true, "done": true, "blocked": true, "error": true}
	blockedKinds = map[string]bool{"permission": true, "question": true, "auth": true}
)

func allBytes(s string, ok func(byte) bool) bool {
	for i := 0; i < len(s); i++ {
		if !ok(s[i]) {
			return false
		}
	}
	return true
}

func alnum(b byte) bool { return b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || b >= '0' && b <= '9' }

func valueByte(b byte) bool { return alnum(b) || strings.IndexByte("_.,+/=-", b) >= 0 }

func appByte(b byte) bool { return alnum(b) || strings.IndexByte("_.+-", b) >= 0 }

// validID is zellij's: up to 8 parts of 1 to 32 bytes, joined by "/", at most 128 in all.
func validID(id string) bool {
	parts := strings.Split(id, "/")
	if id == "" || len(id) > 128 || len(parts) > 8 {
		return false
	}
	for _, s := range parts {
		if s == "" || len(s) > 32 || !allBytes(s, appByte) {
			return false
		}
	}
	return true
}

// readStatus reads OSC 7501's body as zellij 0.46.1 does: pairs joined by
// ":", "state" among them; msg and title in base64. False for one it would
// pass over.
func readStatus(body string) (status, bool) {
	if strings.TrimSpace(body) == "?" {
		return status{query: true}, true
	}
	pairs := map[string]string{}
	for _, pair := range strings.Split(body, ":") {
		k, v, ok := strings.Cut(pair, "=")
		if !ok {
			continue
		}
		k, v = strings.TrimSpace(k), strings.TrimSpace(v)
		if k == "" || !allBytes(k, func(b byte) bool { return b >= 'a' && b <= 'z' }) {
			continue
		}
		if len(k) > 16 {
			return status{}, false
		}
		if allBytes(v, valueByte) {
			pairs[k] = v
		}
	}
	state, ok := pairs["state"]
	if !ok || (state != "clear" && !reportStates[state]) {
		return status{}, false
	}
	var r report
	if id, ok := pairs["id"]; ok {
		if !validID(id) {
			return status{}, false
		}
		r.ID = id
	}
	if app, ok := pairs["app"]; ok {
		if len(app) > 32 {
			return status{}, false
		}
		if allBytes(app, appByte) {
			r.App = app
		}
	}
	var titleOK, msgOK bool
	if r.Title, titleOK = text(pairs["title"], 256, 192); !titleOK {
		return status{}, false
	}
	if r.Msg, msgOK = text(pairs["msg"], 2732, 2048); !msgOK {
		return status{}, false
	}
	if state == "clear" {
		return status{clear: true, r: report{ID: r.ID}}, true
	}
	r.State = state
	if state == "blocked" && blockedKinds[pairs["kind"]] {
		r.Kind = pairs["kind"]
	}
	if v := pairs["progress"]; (state == "working" || state == "blocked") && v != "" && allBytes(v, func(b byte) bool { return b >= '0' && b <= '9' }) {
		if n, err := strconv.Atoi(v); err == nil && n <= 100 {
			r.Progress = &n
		}
	}
	return status{r: r}, true
}

// decode64 reads base64 with or without its padding.
func decode64(s string) ([]byte, bool) {
	b, err := base64.RawStdEncoding.DecodeString(strings.TrimRight(s, "="))
	return b, err == nil
}

// text is a report's msg or title: base64 of UTF-8 with no control
// characters, within the lengths zellij allows. "" for none.
func text(v string, encoded, decoded int) (string, bool) {
	if v == "" {
		return "", true
	}
	b, ok := decode64(v)
	if len(v) > encoded || !ok || len(b) > decoded || !utf8.Valid(b) {
		return "", false
	}
	for _, r := range string(b) {
		if r <= 0x1f || r == 0x7f || (r >= 0x80 && r <= 0x9f) {
			return "", false
		}
	}
	return string(b), true
}

// clean takes control characters out of what a program said.
func clean(s string) string {
	return strings.Map(func(r rune) rune {
		if r <= 0x1f || r == 0x7f || (r >= 0x80 && r <= 0x9f) {
			return -1
		}
		return r
	}, strings.ToValidUTF8(s, "�"))
}

// cutText keeps at most n bytes, at a character's start.
func cutText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}
