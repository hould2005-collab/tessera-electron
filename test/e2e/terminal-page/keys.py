# Run in a pane by terminal-page.spec.ts: asks for the kitty keyboard protocol (as Claude Code
# does), then prints the bytes of the keys typed up to a plain Enter.
import os
import select
import sys
import termios
import time
import tty

fd = sys.stdin.fileno()
old = termios.tcgetattr(fd)
tty.setraw(fd)
os.write(1, b'\x1b[>1uREADY\r\n')
got = b''
end = time.time() + 5
while time.time() < end and b'\r' not in got.replace(b'\x1b[13;2u', b''):
    if select.select([fd], [], [], 0.1)[0]:
        got += os.read(fd, 100)
os.write(1, b'\x1b[<u')
termios.tcsetattr(fd, termios.TCSADRAIN, old)
print('GOT', repr(got))
