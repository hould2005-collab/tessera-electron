package main

import (
	"sort"
	"syscall"
)

// foreground is what a pane has in front: its terminal's foreground process
// group, and that group's leader's name and current folder.
type foreground struct {
	ID     uint32 `json:"id"`
	Pgid   int    `json:"pgid"`
	Name   string `json:"name"`
	Folder string `json:"folder"`
}

// foregroundAsk is one 'F': the groups, read under the lock, and who asked.
type foregroundAsk struct {
	c      *client
	groups []foreground
}

// askForegrounds answers 'F'. It is asked for and never kept: a program
// changes folder without a word to hold. Called with s.mu held, it reads only
// each terminal's group; the names and folders are read by one goroutine
// (answerForegrounds), since on macOS a folder's path may be asked of its
// file system, which may hang. Answers go in the order asked.
func (s *server) askForegrounds(c *client) {
	ask := foregroundAsk{c: c, groups: []foreground{}}
	for _, p := range s.panes {
		select {
		case <-p.dead: // its terminal may have no group left, and its pid may be another's
			continue
		default:
		}
		var pgid int32
		if ioctl(p.pty, syscall.TIOCGPGRP, &pgid) != nil || pgid <= 0 {
			pgid = int32(p.cmd.Process.Pid) // its own group: it was started in a session of its own
		}
		ask.groups = append(ask.groups, foreground{ID: p.id, Pgid: int(pgid)})
	}
	sort.Slice(ask.groups, func(i, j int) bool { return ask.groups[i].ID < ask.groups[j].ID })
	select {
	case s.foregrounds <- ask:
	default:
		c.send(frame('E', jsonOf(refusal{What: frameName('F'), Why: "busy"})))
	}
}

func (s *server) answerForegrounds() {
	for ask := range s.foregrounds {
		for i := range ask.groups {
			ask.groups[i].Name, ask.groups[i].Folder = processOf(ask.groups[i].Pgid)
		}
		ask.c.send(frame('F', jsonOf(ask.groups)))
	}
}
