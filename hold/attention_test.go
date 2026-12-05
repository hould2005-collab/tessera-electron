package main

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// factsUntil reads a pane's 's' frames until want takes one, and returns it.
func (c *tclient) factsUntil(id uint32, what string, want func(f facts) bool) facts {
	c.t.Helper()
	var last facts
	deadline := time.After(10 * time.Second)
	for {
		select {
		case fr, ok := <-c.frames:
			if !ok {
				c.t.Fatalf("closed before %s; last %+v", what, last)
			}
			if fr.t != 's' || fr.id != id {
				continue
			}
			last = facts{}
			if err := json.Unmarshal(fr.p, &last); err != nil {
				c.t.Fatalf("'s': %v: %s", err, fr.p)
			}
			if want(last) {
				return last
			}
		case <-deadline:
			c.t.Fatalf("no %s in 10 s; last %+v", what, last)
		}
	}
}

func b64(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }

// say has the pane's shell print a string with printf, escapes and all.
func (c *tclient) say(id uint32, s string) {
	c.sendPane('i', id, []byte("printf '"+s+"'\n"))
}

func reportOf(f facts, id string) *report {
	for i := range f.Reports {
		if f.Reports[i].ID == id {
			return &f.Reports[i]
		}
	}
	return nil
}

func TestStatusReports(t *testing.T) {
	for _, c := range []struct {
		body string
		want string // the report as read, or "" for none
	}{
		{"state=working:app=codex", "working codex"},
		{" state = working : app=a : app = b ", "working b"},
		{"state=blocked:app=codex:kind=permission:progress=40:msg=" + b64("Allow Bash?"), "blocked codex permission Allow Bash? 40"},
		{"state=blocked:kind=unknown", "blocked"},
		{"state=working:kind=auth:progress=101", "working"},
		{"state=done:nonsense:=x:APP=y:app=ok:bad=a b", "done ok"},
		{"state=idle:app=a,b", "idle"},
		{"state=idle:future=1", "idle"},
		{"state=error:id=build/test", "error build/test"},
		{"state=done:title=" + strings.TrimRight(b64("Plan"), "="), "done title Plan"},
		{"app=x", ""},
		{"state=sleeping", ""},
		{"state=working;app=claude", ""}, // ";" is no separator: the state is "working;app"
		{"state=idle:app=" + strings.Repeat("a", 33), ""},
		{"state=idle:id=a//b", ""},
		{"state=idle:id=1/2/3/4/5/6/7/8/9", ""},
		{"state=idle:msg=" + b64("a\nb"), ""},
		{"state=idle:msg=!!", "idle"}, // a value of other characters is no value
		{"state=idle:msg=a", ""},
		{"state=idle:msg=" + b64(strings.Repeat("m", 2049)), ""},
		{"state=idle:waytoolongakeyname=1", ""},
	} {
		m, ok := readStatus(c.body)
		got := ""
		if ok {
			r := m.r
			got = strings.Join(strings.Fields(strings.Join([]string{r.State, r.App, r.Kind, r.ID, r.Msg}, " ")), " ")
			if r.Title != "" {
				got += " title " + r.Title
			}
			if r.Progress != nil {
				got += " " + itoa(*r.Progress)
			}
		}
		if got != c.want {
			t.Errorf("%q read as %q, want %q", c.body, got, c.want)
		}
	}
	if m, ok := readStatus(" ? "); !ok || !m.query {
		t.Errorf("the query")
	}
	if m, ok := readStatus("state=clear:id=build"); !ok || !m.clear || m.r.ID != "build" {
		t.Errorf("a clear: %+v", m)
	}

	// Kept by id; a clear takes its id and those under it; a repeat keeps its time; a ninth id
	// takes the oldest's place.
	f := newFacts()
	set := func(body string, at int64) bool {
		m, _ := readStatus(body)
		return f.apply(m, at, 7)
	}
	set("state=working", 1)
	set("state=error:id=build", 2)
	set("state=blocked:id=build/test", 3)
	if set("state=working", 4) || f.Reports[0].At != 1 {
		t.Errorf("a repeat changed the facts: %+v", f.Reports)
	}
	if !set("state=clear:id=build", 5) || len(f.Reports) != 1 || f.Reports[0].ID != "" {
		t.Errorf("after a clear of build: %+v", f.Reports)
	}
	for i := 0; i < 9; i++ {
		set("state=idle:id=n"+itoa(i), int64(10+i))
	}
	if len(f.Reports) != maxReports || reportOf(f, "") != nil || reportOf(f, "n0") != nil || reportOf(f, "n1") == nil || reportOf(f, "n8") == nil {
		t.Errorf("after nine ids: %+v", f.Reports)
	}
	if !set("state=clear", 30) || len(f.Reports) != 0 {
		t.Errorf("a clear of all: %+v", f.Reports)
	}
}

func itoa(n int) string { return string(jsonOf(n)) }

func TestAttention(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	c, o := attach(t, name, true), attach(t, name, false)
	c.replay(1, at80x24)
	if a, _ := c.state["panes"].([]any)[0].(map[string]any)["attention"].(map[string]any); a == nil || len(a["reports"].([]any)) != 0 {
		t.Fatalf("a new pane's facts: %v", c.state)
	}

	// The title and a report, to every client of the session.
	c.say(1, `\033]0;\342\234\263 Fix the sidebar\007\033]7501;state=working:app=codex\033\\`)
	for _, cl := range []*tclient{c, o} {
		f := cl.factsUntil(1, "the report", func(f facts) bool { return len(f.Reports) == 1 })
		if r := f.Reports[0]; f.Title != "✳ Fix the sidebar" || r.State != "working" || r.App != "codex" || r.At == 0 {
			t.Errorf("said %+v", f)
		}
	}
	// A notice: OSC 9, but not ConEmu's progress; OSC 777; OSC 99 in two parts, its body in base64.
	c.say(1, `\033]9;4;1;50\007\033]9;Done here\033\\`)
	if f := c.factsUntil(1, "OSC 9", func(f facts) bool { return f.Notice != nil }); f.Notice.Body != "Done here" || f.Notice.Title != "" {
		t.Errorf("OSC 9: %+v", f.Notice)
	}
	c.say(1, `\033]777;notify;Codex;Needs; you\007`)
	if f := c.factsUntil(1, "OSC 777", func(f facts) bool { return f.Notice.Title == "Codex" }); f.Notice.Body != "Needs; you" {
		t.Errorf("OSC 777: %+v", f.Notice)
	}
	c.say(1, `\033]99;i=1:d=0;Hello\033\\\033]99;i=1:p=body:e=1;`+b64("World")+`\033\\`)
	if f := c.factsUntil(1, "OSC 99", func(f facts) bool { return f.Notice.Title == "Hello" }); f.Notice.Body != "World" {
		t.Errorf("OSC 99: %+v", f.Notice)
	}
	// The bell, but not the BEL that ends a string.
	c.say(1, `\033]0;still\007`)
	f := c.factsUntil(1, "the title", func(f facts) bool { return f.Title == "still" })
	if f.Bell != 0 {
		t.Errorf("a string's BEL rang: %+v", f)
	}
	c.say(1, `\007`)
	f = c.factsUntil(1, "the bell", func(f facts) bool { return f.Bell != 0 })
	// Seen, by a driver only.
	o.sendPane('m', 1, nil)
	if r := o.refused('e', 1); r["what"] != "looked" || r["why"] != "observer" {
		t.Errorf("an observer's 'm': %v", r)
	}
	c.sendPane('m', 1, nil)
	if g := c.factsUntil(1, "seen", func(f facts) bool { return f.Seen != 0 }); g.Seen < f.Bell {
		t.Errorf("seen at %d, before the bell at %d", g.Seen, f.Bell)
	}
	// An OSC past 4 KB is passed over, and so is a report zellij wouldn't take.
	// Made by the shell's builtins: a terminal's line holds 1 KB on macOS, and a program the
	// shell runs would take the terminal from the report's group.
	c.sendPane('i', 1, []byte(`x=x; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do x=$x$x; done; printf '\033]0;%s\007\033]7501;state=sleeping\007\033]2;after\007' "$x"`+"\n"))
	if f := c.factsUntil(1, "the title after", func(f facts) bool { return f.Title == "after" }); f.Reports[0].State != "working" {
		t.Errorf("after the long title: %+v", f)
	}
	// Changes within 200 ms go together, as they are by then.
	c.say(1, `\033]0;one\007\033]0;two\007\033]0;three\007`)
	if f := c.factsUntil(1, "three", func(f facts) bool { return f.Title != "after" }); f.Title != "three" {
		t.Errorf("the titles one by one: %q", f.Title)
	}
	// In the list, as in 'S'.
	if a := paneOf(t, name, 1)["attention"].(map[string]any); a["title"] != "three" || a["seen"] == nil {
		t.Errorf("listed: %v", a)
	}
}

// A working report goes when its program no longer has the terminal, or ends.
func TestAttentionFront(t *testing.T) {
	name := start(t, []string{"-e", "PS1=$ "}, "/bin/sh")
	c := attach(t, name, true)
	c.replay(1, at80x24)
	c.sendPane('i', 1, []byte(`set -m; sh -c "printf '\033]7501;state=working:app=a\033\\\\'; exec sleep 30"`+"\n"))
	f := c.factsUntil(1, "working", func(f facts) bool { return len(f.Reports) == 1 })
	if f.Front == "" {
		t.Errorf("nothing in front: %+v", f)
	}
	c.sendPane('i', 1, []byte{3})
	if f := c.factsUntil(1, "the shell back", func(f facts) bool { return len(f.Reports) == 0 }); f.Front == "" {
		t.Errorf("after: %+v", f)
	}
	// A report that isn't work stays.
	c.sendPane('i', 1, []byte(`sh -c "printf '\033]7501;state=done:app=a\033\\\\'"`+"\n"))
	c.factsUntil(1, "done", func(f facts) bool { return len(f.Reports) == 1 })
	c.sendPane('i', 1, []byte("echo more\n"))
	c.until(1, "more")

	c.send('N', []byte(`{"cmd":["/bin/sh","-c","printf '\\033]7501;state=blocked:kind=question\\033\\\\'; sleep 0.5; exit 3"],"cols":80,"rows":24}`))
	id := c.next("n", 2).id
	c.factsUntil(id, "blocked", func(f facts) bool { return len(f.Reports) == 1 })
	c.next("x", id)
	if f := c.factsUntil(id, "the end", func(f facts) bool { return f.Ended != 0 }); len(f.Reports) != 0 {
		t.Errorf("after the end: %+v", f)
	}
}

// hold answers "OSC 7501 ; ?" while no terminal drives the pane, with the terminator it was asked with.
func TestStatusQuery(t *testing.T) {
	st := len("\x1b]7501;" + statusAnswer + "\x1b\\")
	ask := `r=$(dd bs=1 count=$c 2>/dev/null); echo "GOT$n:${r#?}"`
	name := start(t, nil, "/bin/sh", "-c", `stty -echo -icanon min 1 time 0
n=1; c=`+itoa(st)+`; printf '\033]7501;?\033\\'; `+ask+`
n=2; c=`+itoa(st-1)+`; printf '\033]7501;?\007'; `+ask+`
read line; n=3; c=1; printf '\033]7501;?\007'; `+ask+`; exec sleep 60`)
	// Attached only once hold has answered both: a driver that came first would be asked.
	for i := 0; paneOf(t, name, 1)["answered"] != 2.0; i++ {
		if i == 100 {
			t.Fatalf("not answered: %v", paneOf(t, name, 1))
		}
		time.Sleep(50 * time.Millisecond)
	}
	c := attach(t, name, true)
	got := c.watch(1, at80x24, "GOT2:]7501;"+statusAnswer+"\x07")
	if !strings.Contains(got, "GOT1:]7501;"+statusAnswer+"\x1b\\") {
		t.Errorf("answered %q", got)
	}
	// With a driver, its terminal answers, not hold.
	c.sendPane('i', 1, []byte("\n"))
	c.until(1, "\x1b]7501;?\x07")
	time.Sleep(100 * time.Millisecond)
	c.sendPane('i', 1, []byte("z"))
	c.until(1, "GOT3:")
	if a := paneOf(t, name, 1)["answered"]; a != 2.0 {
		t.Errorf("hold answered %v times", a)
	}
}
