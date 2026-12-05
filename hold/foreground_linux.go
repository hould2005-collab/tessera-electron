package main

import (
	"fmt"
	"os"
	"strings"
)

// nameOf reads a process's name from /proc, which no other file system can
// hang, so it is read with the session's lock held.
func nameOf(pid int) (name string) {
	if b, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid)); err == nil {
		name = strings.TrimSuffix(string(b), "\n")
	}
	return name
}

// processOf reads a process's name and current folder from /proc.
func processOf(pid int) (name, folder string) {
	name = nameOf(pid)
	folder, _ = os.Readlink(fmt.Sprintf("/proc/%d/cwd", pid))
	if strings.HasSuffix(folder, " (deleted)") { // not a folder a new pane could start in
		folder = ""
	}
	return name, folder
}
