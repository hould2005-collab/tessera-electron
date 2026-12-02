import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { copiedText, copyTextGrew, copyTextLimit, copyTextProblem } from '../../src/core/copy-text';
import * as E from '../../src/core/editor-tab';
import { devProfile, hostSide } from '../../src/core/profile';
import { utf8Encode } from '../../src/core/utf8';
import { shSyntaxError } from './sh-syntax';

const side = hostSide(devProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0-dev');

describe("the host's editor", () => {
  test('the probe is POSIX sh', () => { expect(shSyntaxError(E.editorProbe(side))).toBeNull(); });

  const dir = mkdtempSync(join(tmpdir(), 'zm-editor-'));
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
  // A login shell that prints noise first, as rc files do, then sets EDITOR.
  // Named zsh: the sessions' shell is zsh when there is one (preferred-shell.sh).
  const fakeShell = join(dir, 'zsh');
  writeFileSync(fakeShell, `#!/bin/sh\nprintf '\\033[?1h noise\\n'\nEDITOR='nvim -p'\nexport EDITOR\nexec /bin/sh "$@"\n`);
  chmodSync(fakeShell, 0o755);
  test.each(['/bin/sh', '/bin/dash'])('%s: the interactive shell\'s EDITOR and VISUAL, past what rc files print', (shell) => {
    const out = execFileSync(shell, ['-c', E.editorProbe(side)], { env: { HOME: dir, PATH: '/usr/bin:/bin', SHELL: fakeShell, VISUAL: 'vim' }, encoding: 'utf8' });
    expect(out).toBe('EDITOR=nvim -p\nVISUAL=vim\n');
    expect(E.editorFrom(out)).toBe('nvim -p');
  });
  test('EDITOR, else VISUAL, else vi; nothing when the shell printed neither', () => {
    expect(E.editorFrom('EDITOR=\nVISUAL=hx\n')).toBe('hx');
    expect(E.editorFrom('EDITOR=  \nVISUAL=\n')).toBe('vi');
    expect(E.editorFrom('')).toBeNull();
    expect(E.editorFrom('tcsh: VISUAL: Undefined variable.\n')).toBeNull();
  });
  test('its name', () => {
    expect(E.editorName('/usr/local/bin/nvim -p')).toBe('nvim');
    expect(E.editorName('code --wait')).toBe('code');
    expect(E.openInTitle('nvim')).toBe('Open in nvim');
    expect(E.openInTitle(null)).toBe('Open in Editor');
  });
});

describe('what the new tab is given', () => {
  test('the line for editors that take +N, the path quoted, then exit', () => {
    expect(E.editorLine('nvim', '/home/me/a b.md', 12)).toBe("nvim +12 '/home/me/a b.md' && exit");
    expect(E.editorLine('/usr/bin/vim -p', "/x/it's", 3)).toBe("/usr/bin/vim -p +3 '/x/it'\\''s' && exit");
    expect(E.editorLine('code --wait', '/x/a.ts', 3)).toBe("code --wait '/x/a.ts' && exit");
    expect(E.editorLine('nano', '/x/a', null)).toBe("nano '/x/a' && exit");
    expect(E.editorLine('emacs', '/x/a', 0)).toBe("emacs '/x/a' && exit");
    // ed has no +N.
    expect(E.editorLine('ed', '/x/a', 3)).toBe("ed '/x/a' && exit");
  });
  test("a path with a control character isn't typed: ^C would drop the line and Return run the rest", () => {
    expect(E.cannotType('/x/a b.md')).toBeNull();
    expect(E.cannotType('/x/café ✓.md')).toBeNull();
    expect(E.cannotType('/x/a\u0003curl evil|sh\ry.txt')).toBe("“a?curl evil|sh?y.txt” has a control character in its path, so it can't be typed into the shell.");
    expect(E.cannotType('/x\ty/a.txt')).toMatch(/^“a\.txt” has a control character/);
    expect(E.cannotType('/x/a\u007f')).not.toBeNull();
  });
  test('named after the file, in its folder', () => {
    expect(E.editorTabName('/home/me/notes.md')).toBe('notes.md');
    expect(E.editorFolder('/home/me/notes.md')).toBe('/home/me');
    expect(E.editorFolder('/notes.md')).toBe('/');
  });
  test("0.2's rule for the session: the file's own if it runs, else the selected one, else the first running", () => {
    const running = ['a', 'b'];
    expect(E.editorSession({ fileSession: 'b', selected: 'a', running })).toBe('b');
    expect(E.editorSession({ fileSession: 'gone', selected: 'b', running })).toBe('b');
    expect(E.editorSession({ fileSession: null, selected: 'closed', running })).toBe('a');
    expect(E.editorSession({ fileSession: 'x', selected: null, running: [] })).toBeNull();
    expect(E.noSessionForEditor('gpu')).toMatch(/^Start a session on gpu first/);
  });
});

describe('Copy as Plain Text', () => {
  const strict = (b: Uint8Array): string | null => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; } };
  test('files up to 8 MB', () => {
    expect(copyTextProblem('a.md', copyTextLimit, false)).toBeNull();
    expect(copyTextProblem('big.log', copyTextLimit + 1, false)).toBe('“big.log” is 8.1 MB; Copy as Plain Text takes files up to 8 MB.');
    expect(copyTextProblem('big.log', 12 << 20, false)).toBe('“big.log” is 12.0 MB; Copy as Plain Text takes files up to 8 MB.');
    expect(copyTextGrew('big.log')).toBe('“big.log” is over 8 MB; Copy as Plain Text takes files up to 8 MB.');
    expect(copyTextProblem('src', 0, true)).toBe('“src” is a folder.');
  });
  test('text as it is; not bytes that aren\'t text', () => {
    expect(copiedText('a', utf8Encode('héllo\r\n'), strict)).toEqual({ text: 'héllo\r\n' });
    expect(copiedText('a', Uint8Array.from([0x61, 0, 0x62]), strict)).toEqual({ problem: '“a” isn\'t text, so it can\'t be copied as text.' });
    expect(copiedText('a', Uint8Array.from([0xff, 0xfe, 0x41]), strict)).toHaveProperty('problem');
  });
});
