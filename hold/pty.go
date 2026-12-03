package main

import (
	"os"
	"syscall"
	"unsafe"
)

func ioctl[T any](f *os.File, req uintptr, arg *T) error {
	_, _, e := syscall.Syscall(syscall.SYS_IOCTL, f.Fd(), req, uintptr(unsafe.Pointer(arg)))
	if e != 0 {
		return e
	}
	return nil
}

func setSize(f *os.File, cols, rows int) error {
	ws := struct{ Row, Col, X, Y uint16 }{Row: uint16(rows), Col: uint16(cols)}
	return ioctl(f, syscall.TIOCSWINSZ, &ws)
}

// pending is how many bytes of the program's output the master still holds.
func pending(f *os.File) int {
	var n int32
	if ioctl(f, fionread, &n) != nil {
		return 0
	}
	return int(n)
}
