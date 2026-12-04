package main

import (
	"fmt"
	"os"
	"strings"
)

// processOf reads a process's name and current folder from /proc.
func processOf(pid int) (name, folder string) {
	if b, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid)); err == nil {
		name = strings.TrimSuffix(string(b), "\n")
	}
	folder, _ = os.Readlink(fmt.Sprintf("/proc/%d/cwd", pid))
	if strings.HasSuffix(folder, " (deleted)") { // not a folder a new pane could start in
		folder = ""
	}
	return name, folder
}
