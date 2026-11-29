# Run in a pane by key-input.spec.ts. Asks for a terminal mode (the kitty keyboard protocol,
# application cursor keys, bracketed paste, or none), prints READY and the
# name of its file, and reads what the keys send until "%%" (not "~~": a bracketed paste ends
# in "~"). Writes what it read to the file named, each byte as a char (latin-1), and prints
# DONE.
import json
import os
import select
import sys
import termios
import time
import tty

out, mode = sys.argv[1], sys.argv[2]
on = {'legacy': b'', 'kitty': b'\x1b[>1u', 'app': b'\x1b[?1h', 'paste': b'\x1b[?2004h'}
off = {'kitty': b'\x1b[<u', 'app': b'\x1b[?1l', 'paste': b'\x1b[?2004l'}
fd = sys.stdin.fileno()
old = termios.tcgetattr(fd)
tty.setraw(fd)
os.write(1, on[mode] + b'READY ' + os.path.basename(out).encode() + b'\r\n')
got = b''
end = time.time() + 30
while time.time() < end and not got.endswith(b"%%"):
    if select.select([fd], [], [], 0.05)[0]:
        got += os.read(fd, 200)
os.write(1, off.get(mode, b''))
termios.tcsetattr(fd, termios.TCSADRAIN, old)
# Whole or not at all: the test reads it as soon as it's there.
with open(out + '.part', 'w') as f:
    json.dump(got.decode('latin-1'), f)
os.replace(out + '.part', out)
print('DONE')
