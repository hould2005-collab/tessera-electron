package main

import (
	"bytes"
	"syscall"
	"unsafe"
)

// proc_pidinfo, from <sys/proc_info.h>, which libproc wraps. Its structs'
// layouts are the same on arm64 and amd64.
const (
	procInfoCallPidinfo = 2
	procPidTBSDInfo     = 3    // struct proc_bsdinfo
	bsdInfoSize         = 136  // pbi_comm[16] at 48, pbi_name[32] at 64
	procPidVnodePath    = 9    // struct proc_vnodepathinfo
	vnodePathSize       = 2352 // the current folder's vnode_info_path first: its path[1024] at 152
)

func procInfo(pid, flavor int, buf []byte) bool {
	n, _, e := syscall.Syscall6(syscall.SYS_PROC_INFO, procInfoCallPidinfo, uintptr(pid), uintptr(flavor), 0,
		uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return e == 0 && int(n) == len(buf)
}

func cString(b []byte) string {
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return string(b)
}

// nameOf reads a process's name with proc_pidinfo. It asks no file system,
// so it is read with the session's lock held.
func nameOf(pid int) (name string) {
	var bsd [bsdInfoSize]byte
	if procInfo(pid, procPidTBSDInfo, bsd[:]) {
		if name = cString(bsd[64:96]); name == "" {
			name = cString(bsd[48:64])
		}
	}
	return name
}

// processOf reads a process's name and current folder with proc_pidinfo.
func processOf(pid int) (name, folder string) {
	name = nameOf(pid)
	var vp [vnodePathSize]byte
	if procInfo(pid, procPidVnodePath, vp[:]) {
		folder = cString(vp[152 : 152+1024])
	}
	return name, folder
}
