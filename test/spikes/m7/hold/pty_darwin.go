package main

import (
	"bytes"
	"os"
	"syscall"
)

const (
	tiocptygrant = 0x20007454
	tiocptyunlk  = 0x20007452
	tiocptygname = 0x40807453
	fionread     = 0x4004667f
)

func openPTY() (master, slave *os.File, err error) {
	master, err = os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		return nil, nil, err
	}
	var name [128]byte
	if err = ioctl(master, tiocptygrant, &name); err == nil {
		if err = ioctl(master, tiocptyunlk, &name); err == nil {
			err = ioctl(master, tiocptygname, &name)
		}
	}
	if err == nil {
		path := string(name[:bytes.IndexByte(name[:], 0)])
		slave, err = os.OpenFile(path, os.O_RDWR|syscall.O_NOCTTY, 0)
	}
	if err != nil {
		master.Close()
		return nil, nil, err
	}
	return master, slave, nil
}
