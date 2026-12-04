// Scroll mode's editor pane (`editorCommand`, src/core/scrollback.ts) in a real terminal, as hold
// runs it: an interactive shell takes the terminal and puts the editor in a group of its own,
// and closing the pane signals only the pane's own process. Node has no pty, so python3's runs it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { editorCommand } from '../../src/core/scrollback';

// Runs argv in a pty of its own, as a session leader. 'return': types Return after a second and
// waits for it to end. 'close': as hold's hangup, SIGHUP to its group, SIGKILL after 2 s, then
// the terminal closed. Prints the status (or "killed") and whether it read the terminal.
const runner = `
import json, os, pty, select, signal, sys, time
argv, env, how = json.loads(sys.argv[1]), json.loads(sys.argv[2]), sys.argv[3]
pid, fd = pty.fork()
if pid == 0:
    os.execve(argv[0], argv, env)
out = b''
def drain(t):
    global out
    end = time.time() + t
    while time.time() < end:
        if select.select([fd], [], [], 0.05)[0]:
            try: out += os.read(fd, 4096)
            except OSError: return
drain(1.5)
if how == 'return':
    os.write(fd, b'\\n')
    drain(1.5)
    st = os.waitpid(pid, 0)[1]
    print(json.dumps({'status': os.waitstatus_to_exitcode(st), 'read': b'got' in out}))
else:
    os.killpg(pid, signal.SIGHUP)
    end = time.time() + 2
    done = 0
    while time.time() < end and done == 0:
        done = os.waitpid(pid, os.WNOHANG)[0]
        time.sleep(0.05)
    if done == 0:
        os.killpg(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    os.close(fd)
    time.sleep(0.3)
    print(json.dumps({'status': 'ended' if done else 'killed'}))
`;

const python = spawnSync('python3', ['-c', 'print(1)']).status === 0;
const shells = ['/bin/zsh', '/bin/bash', '/usr/bin/fish'].filter((s) => s === '/usr/bin/fish' || existsSync(s));

describe.skipIf(!python)("the editor's pane in a terminal", () => {
  const run = (shell: string, how: 'return' | 'close') => {
    const dir = mkdtempSync(join(tmpdir(), 'tessera-ed-'));
    try {
      const f = join(dir, 'tessera-scrollback.t');
      writeFileSync(f, 'x\n');
      // The editor reads a line, says so and ends with 3; or waits.
      const editor = join(dir, 'editor.sh');
      writeFileSync(editor, how === 'return' ? '#!/bin/sh\nread -r x && echo got\nexit 3\n' : '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
      const env = { PATH: '/usr/bin:/bin', HOME: dir, ZDOTDIR: dir, TERM: 'xterm', VISUAL: editor };
      const r = spawnSync('python3', ['-I', '-c', runner, JSON.stringify(editorCommand([shell], f)), JSON.stringify(env), how], { encoding: 'utf8', timeout: 20_000 });
      return { ...(JSON.parse(r.stdout || '{}') as object), left: existsSync(f) };
    } finally { rmSync(dir, { recursive: true }); }
  };

  test.each(shells)('%s: the editor has the terminal; its status is the pane\'s, and the file goes', (shell) => {
    expect(run(shell, 'return')).toEqual({ status: 3, read: true, left: false });
  });

  test.each(shells)('%s: the pane closed while the editor runs: it ends before hold kills it, and the file goes', (shell) => {
    expect(run(shell, 'close')).toEqual({ status: 'ended', left: false });
  });
});
