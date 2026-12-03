package main

import (
	"bufio"
	"encoding/binary"
	"io"
	"net"
	"os"
	"sync"
	"time"
)

// cmdLink relays frames between its stdin and stdout and the sessions'
// sockets, so that the app needs one process per host (one ssh session), not
// one per session. It reads no session's frames beyond their length: the app
// answers the servers' pings, not the link, so a link whose app has gone
// silent doesn't keep the app looking attached.
//
// On stdin and stdout every frame has a channel before it, a big-endian
// uint32. The client picks a channel's number when it attaches a session to
// it; from then on the channel's frames are that session's, both ways,
// starting with the client's hello.
//
// Channel 0 is the link's own. Its frames' payloads start with the channel
// they are about, a uint32:
//
//	client → link
//	  '+'  attach: then the session's name
//	  '-'  detach
//	link → client
//	  'V'  once, first: JSON {build, protocol}, with no channel before it in the payload
//	  '+'  attached: the session's server is connected
//	  '-'  the channel is free; then why: "detached", as asked; "not attached", it
//	       wasn't; "no session", nothing answers to that name; "ended", the server
//	       closed the connection (the session ended, or it dropped this client)
//	  'E'  refused; then why
//
// The link ends when its stdin does, or its stdout.
func cmdLink(o *options) int {
	if err := os.MkdirAll(o.dir, 0o700); err != nil {
		return fail(err)
	}
	if err := os.Chdir(o.dir); err != nil {
		return fail(err)
	}
	var mu sync.Mutex // guards conns and the order of what goes out
	conns := map[uint32]net.Conn{}
	out := func(ch uint32, f []byte) {
		if _, err := os.Stdout.Write(append(u32(ch), f...)); err != nil {
			os.Exit(1)
		}
	}
	say := func(t byte, ch uint32, why string) { out(0, frame(t, append(u32(ch), why...))) }
	relay := func(ch uint32, conn net.Conn) {
		for {
			t, p, err := readFrame(conn, 64<<20)
			mu.Lock()
			if conns[ch] != conn { // detached meanwhile, and said so
				mu.Unlock()
				return
			}
			if err != nil {
				delete(conns, ch)
				conn.Close()
				say('-', ch, "ended")
				mu.Unlock()
				return
			}
			out(ch, frame(t, p))
			mu.Unlock()
		}
	}

	out(0, frame('V', jsonOf(map[string]any{"build": build, "protocol": protocol})))
	in := bufio.NewReader(os.Stdin)
	for {
		var head [4]byte
		if _, err := io.ReadFull(in, head[:]); err != nil {
			return 0
		}
		t, p, err := readFrame(in, maxClientFrame)
		if err != nil {
			return 0
		}
		ch := binary.BigEndian.Uint32(head[:])
		mu.Lock()
		if ch != 0 {
			conn := conns[ch]
			mu.Unlock()
			if conn != nil {
				// A server's reader never waits on a program, so this doesn't either.
				conn.Write(frame(t, p))
			}
			continue
		}
		if len(p) >= 4 {
			about := binary.BigEndian.Uint32(p)
			conn := conns[about]
			switch {
			case t == '-' && conn != nil:
				delete(conns, about)
				conn.Close()
				say('-', about, "detached")
			case t == '-':
				say('-', about, "not attached")
			case t != '+':
			case about == 0 || conn != nil:
				say('E', about, "the channel is in use")
			default:
				// Dialled without the lock, which the relays need. Only
				// this loop adds channels, so the channel is still free after.
				mu.Unlock()
				conn, err := net.DialTimeout("unix", sockName(string(p[4:])), 2*time.Second)
				mu.Lock()
				if err != nil {
					say('-', about, "no session")
				} else {
					conns[about] = conn
					say('+', about, "")
					go relay(about, conn)
				}
			}
		}
		mu.Unlock()
	}
}
