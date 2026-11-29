import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import * as pk from '../../src/core/pane-keys';
import * as pw from '../../src/core/pane-watch';
import { shSyntaxError } from './sh-syntax';

describe('keys', () => {
  test.each([
    ['Esc', 'Esc'], ['enter', 'Enter'], ['PAGEUP', 'PageUp'], ['f12', 'F12'], ['a', 'a'], ['é', 'é'], [':', ':'],
    ['ctrl c', 'Ctrl c'], ['Ctrl+c', 'Ctrl c'], ['alt shift B', 'Alt Shift B'], ['Ctrl+Shift+Up', 'Ctrl Shift Up'],
    ['Ctrl++', 'Ctrl +'], ['+', '+'], ['  Super   a ', 'Super a'], ['Ctrl Space', 'Ctrl Space'],
  ])('%j is %j', (text, want) => { expect(pk.zellijKey(text)).toEqual({ ok: true, value: want }); });

  // What zellij 0.46.1 rejects (checked with send-keys in a throwaway session).
  test.each(['Foo', 'Ctrl Shift', 'F13', 'Alt', 'Hyper a', 'Ctrl ab', 'Ctrl Ctrl c', '', 'a+b'])('%j is no key', (text) => {
    expect(pk.zellijKey(text).ok).toBe(false);
  });

  test('scripts name the pane, and quote every value', () => {
    expect(pk.keysScript('/z', 'my s', 3, ['Ctrl c', 'Enter'])).toBe("'/z' --session 'my s' action send-keys --pane-id terminal_3 'Ctrl c' 'Enter' 2>&1");
    expect(pk.typeScript('/z', 's', 0, "it's")).toBe("'/z' --session 's' action write-chars --pane-id terminal_0 'it'\\''s' 2>&1");
  });

  test('write: bytes as they are, in pieces', () => {
    expect(pk.writeScript('/z', 's', 1, Uint8Array.from([27, 91, 65, 0xff]))).toBe("'/z' --session 's' action write --pane-id terminal_1 27 91 65 255 2>&1 || exit 1");
    expect(pk.writeScript('/z', 's', 1, new Uint8Array())).toBe('true');
    const long = pk.writeScript('/z', 's', 1, new Uint8Array(pk.writeChunk * 2 + 1));
    expect(long.split('\n')).toHaveLength(3);
    expect(shSyntaxError(long)).toBeNull();
  });
});

describe('the watch loop', () => {
  test('its script is POSIX sh', () => { expect(shSyntaxError(pw.watchScript('/z', "it's", 2, true))).toBeNull(); });

  test('frames: whole screens, however the bytes come', () => {
    const f = new pw.ScreenFrames();
    const bytes = Buffer.from('ZMT\nZMS 6\nhé\nx\nZMT\nZMT\nZMS 2\nab\nZMT\n', 'utf8');
    const got: string[] = [];
    for (const b of bytes) got.push(...f.push(Uint8Array.of(b)));
    expect(got).toEqual(['hé\nx\n', 'ab']);
  });

  // The real loop, against a stand-in for zellij that dumps whatever `screen` holds.
  const dir = mkdtempSync('/tmp/zmW.');
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
  const fake = join(dir, 'zellij');
  writeFileSync(fake, `#!/bin/sh
d=${dir}
[ -e "$d/nosession" ] && { echo 'There is no active session!' >&2; exit 1; }
while [ $# -gt 1 ]; do [ "$1" = --path ] && out=$2; shift; done
# As zellij 0.46.1 does: no file at all for a pane that isn't there, an empty one for an empty screen.
[ -e "$d/gone" ] || cat "$d/screen" >"$out"
`);
  chmodSync(fake, 0o755);
  const set = (name: string, text = '') => { writeFileSync(join(dir, name), text); };
  // Each screen is waited for, not a fixed time: under load a round can take over a second.
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 150 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  };

  for (const shell of ['/bin/sh', '/bin/dash']) {
    test(`sends a screen when it changes, and stops when the pane goes (${shell})`, async () => {
      rmSync(join(dir, 'gone'), { force: true });
      set('screen', '$ ls\n\n\n');
      const p = spawn(shell, ['-c', pw.watchScript(fake, 's', 0, false)], { env: { PATH: '/usr/bin:/bin', TMPDIR: dir } });
      const frames = new pw.ScreenFrames();
      const screens: string[] = [];
      p.stdout.on('data', (b: Buffer) => { screens.push(...frames.push(b)); });
      const exited = new Promise<number | null>((r) => p.on('exit', r));
      await until(() => screens.length === 1);
      set('screen', '$ ls\na b\n\n');
      await until(() => screens.length === 2);
      set('gone');
      expect(await exited).toBe(pw.watchExit.paneGone);
      expect(screens).toEqual(['$ ls\n\n\n', '$ ls\na b\n\n']);
    }, 10_000);
  }

  test('an empty screen is a screen, not a closed pane', async () => {
    rmSync(join(dir, 'gone'), { force: true });
    set('screen', '');
    const p = spawn('/bin/sh', ['-c', pw.watchScript(fake, 's', 0, false)], { env: { PATH: '/usr/bin:/bin', TMPDIR: dir } });
    const frames = new pw.ScreenFrames();
    const screens: string[] = [];
    p.stdout.on('data', (b: Buffer) => { screens.push(...frames.push(b)); });
    const exited = new Promise<number | null>((r) => p.on('exit', r));
    await until(() => screens.length === 1);
    set('screen', 'x\n');
    await until(() => screens.length === 2);
    set('gone');
    expect(await exited).toBe(pw.watchExit.paneGone);
    expect(screens).toEqual(['', 'x\n']);
  }, 10_000);

  for (const shell of ['/bin/sh', '/bin/dash']) {
    test(`ends within a round once nobody reads it, on a still screen (${shell})`, async () => {
      rmSync(join(dir, 'gone'), { force: true });
      set('screen', 'still\n');
      const p = spawn(shell, ['-c', pw.watchScript(fake, 's', 0, false)], { env: { PATH: '/usr/bin:/bin', TMPDIR: dir } });
      const exited = new Promise<number | null>((r) => p.on('exit', r));
      await new Promise((r) => p.stdout.once('data', r));
      const loops = () => readdirSync(dir).filter((f) => f.startsWith('zm-watch.'));
      expect(loops()).toHaveLength(1);
      // As when ssh's session closes: the loop's stdout has no reader any more.
      p.stdout.destroy();
      const started = Date.now();
      expect(await exited).toBe(1);
      expect(Date.now() - started).toBeLessThan(1500);
      expect(loops()).toEqual([]);
    }, 10_000);
  }

  test('stops when the session goes, with what zellij said', async () => {
    set('nosession');
    const p = spawn('/bin/sh', ['-c', pw.watchScript(fake, 's', 0, false)], { env: { PATH: '/usr/bin:/bin', TMPDIR: dir } });
    let err = '';
    p.stderr.on('data', (b: Buffer) => { err += b.toString(); });
    expect(await new Promise((r) => p.on('exit', r))).toBe(pw.watchExit.sessionGone);
    expect(err).toContain('There is no active session!');
    rmSync(join(dir, 'nosession'));
  });

  test('what watch prints for a screen', () => {
    const at = new Date(2026, 10, 29, 9, 5, 7).getTime();
    expect(pw.watchedScreen('gpu:~/x#3', '$ ls  \na b\n\n\n', at)).toBe('=== gpu:~/x#3 09:05:07\n$ ls\na b\n');
  });
});

describe('waiting on the screen', () => {
  test('--match: a line already on screen counts, and later ones', () => {
    const w = new pw.ScreenWait({ kind: 'match', text: 'PASS' }, 0);
    expect(w.screen('running\n', 0)).toBeNull();
    expect(w.screen('running\n3 PASS, 0 FAIL\n', 500)).toBe('3 PASS, 0 FAIL');
    expect(new pw.ScreenWait({ kind: 'match', text: 'x' }, 0).screen('x\n', 0)).toBe('x');
  });
  test('--match is plain text, not a pattern', () => {
    const w = new pw.ScreenWait({ kind: 'match', text: 'a.*b' }, 0);
    expect(w.screen('axxb\n', 0)).toBeNull();
    expect(w.screen('a.*b\n', 1)).toBe('a.*b');
  });
  test('--quiet: no change for that long, counted from the last screen', () => {
    const w = new pw.ScreenWait({ kind: 'quiet', seconds: 2 }, 0);
    w.screen('a', 0);
    expect(w.quiet(1500)).toBe(false);
    w.screen('b', 1500);
    expect(w.quiet(3000)).toBe(false);
    expect(w.quiet(3500)).toBe(true);
    expect(w.screen('c', 3600)).toBeNull();
  });
});
