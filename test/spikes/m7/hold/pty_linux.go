package main

import (
	"fmt"
	"os"
	"syscall"
)

// The same on arm64 and amd64.
const (
	tiocsptlck = 0x40045431
	tiocgptn   = 0x80045430
	fionread   = 0x541B
)

func openPTY() (master, slave *os.File, err error) {
	master, err = os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		return nil, nil, err
	}
	var unlock int32
	var n uint32
	if err = ioctl(master, tiocsptlck, &unlock); err == nil {
		err = ioctl(master, tiocgptn, &n)
	}
	if err == nil {
		slave, err = os.OpenFile(fmt.Sprintf("/dev/pts/%d", n), os.O_RDWR|syscall.O_NOCTTY, 0)
	}
	if err != nil {
		master.Close()
		return nil, nil, err
	}
	return master, slave, nil
}
