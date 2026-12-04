// Scroll mode's `e` and `c` (src/core/scrollback.ts): the last command's output from the
// shell's prompt marks, and the scrollback written on the host and opened in an editor.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PageKeys, type PageInput } from '../../src/core/page-keys';
import { close, zoomOn, type Layout } from '../../src/core/pane-layout';
import { pageSaid } from '../../src/core/pane-page';
import { editorCommand, isEditorPane, lastOutput, markKind, placeAt, rangeText, removeScrollbackScript, scrollbackFileScript, scrollbackPath, sessionShell, type Mark, type TextBuffer } from '../../src/core/scrollback';
import { shSyntaxError } from './sh-syntax';

const mark = (kind: Mark['kind'], line: number, col = 0): Mark => ({ kind, line, col });

describe("the last command's output", () => {
  test("OSC 133's marks, with or without their parameters; anything else isn't one", () => {
    expect(['A', 'B', 'C', 'D', 'D;0', 'A;aid=3;cl=m', 'P;k=i', 'AB', '', 'L'].map(markKind)).toEqual(['A', 'B', 'C', 'D', 'D', 'A', null, null, null, null]);
  });

  test('from its output (C) to its end (D) or the next prompt (A); one still running is passed over', () => {
    expect(lastOutput([mark('A', 0), mark('B', 0, 4), mark('C', 1), mark('D', 4), mark('A', 4)])).toEqual({ from: { line: 1, col: 0 }, to: { line: 4, col: 0 } });
    // A shell that writes no D: the next prompt ends it.
    expect(lastOutput([mark('A', 0), mark('C', 1), mark('A', 3), mark('B', 3, 4)])).toEqual({ from: { line: 1, col: 0 }, to: { line: 3, col: 0 } });
    // The last is still running: the one before.
    expect(lastOutput([mark('C', 1), mark('D', 2), mark('A', 2), mark('C', 3)])).toEqual({ from: { line: 1, col: 0 }, to: { line: 2, col: 0 } });
    // Prompts but no command's output marked (a shell that writes only A and B), or nothing.
    expect([lastOutput([mark('A', 0), mark('B', 0, 4), mark('A', 2)]), lastOutput([])]).toEqual([null, null]);
  });

  test('a mark kept as its line and how far into it: the same place when the lines flow again at another width', () => {
    // 30 characters into a line that starts on row 4: row 4 at 40 columns, row 5 at 20, row 7 at 10.
    expect([placeAt(4, 30, 40), placeAt(4, 30, 20), placeAt(4, 30, 10), placeAt(4, 0, 20)]).toEqual([
      { line: 4, col: 30 }, { line: 5, col: 10 }, { line: 7, col: 0 }, { line: 4, col: 0 },
    ]);
  });

  /** A buffer of rows, each `>` at its start meaning it goes on from the row above. */
  const buffer = (rows: string[], cols = 10): TextBuffer => ({
    getLine: (y) => {
      const r = rows[y];
      if (r === undefined) return undefined;
      const wrapped = r.startsWith('>'), text = (wrapped ? r.slice(1) : r).padEnd(cols, ' ');
      return { isWrapped: wrapped, translateToString: (_trim, start = 0, end = cols) => text.slice(start, end) };
    },
  });

  test("the text between: a row that goes on from the one above joined to it, each line's trailing spaces and the newlines at the end off", () => {
    const b = buffer(['zm$ ls', 'a.txt   b', 'long line ', '>goes on', '', 'zm$ ']);
    expect(rangeText(b, { line: 1, col: 0 }, { line: 5, col: 0 })).toBe('a.txt   b\nlong line goes on');
    // From the middle of a row, to the middle of another.
    expect(rangeText(b, { line: 0, col: 4 }, { line: 1, col: 5 })).toBe('ls\na.txt');
    // Nothing between, or marks the wrong way round.
    expect([rangeText(b, { line: 2, col: 3 }, { line: 2, col: 3 }), rangeText(b, { line: 3, col: 0 }, { line: 1, col: 0 })]).toEqual(['', '']);
  });
});

describe('scroll mode asks', () => {
  const k = new PageKeys();
  const ctx = { focus: { tab: 1, pane: 2 }, resizes: () => [] };
  const text = (t: string): PageInput => ({ kind: 'text', text: t });

  test.each([['e', 'edit'], ['c', 'copy']] as const)("'%s': back to the bottom, typing, and the pane's scrollback asked to %s", (key, ask) => {
    k.take({ kind: 'key', key: { key: ' ', code: 'Space', ctrl: true, shift: false, alt: false, meta: false } }, ctx);
    k.take(text('['), ctx);
    k.take({ kind: 'key', key: { key: 'PageUp', code: 'PageUp', ctrl: false, shift: false, alt: false, meta: false } }, ctx);
    expect([k.take(text(key), ctx), k.mode.kind]).toEqual([[{ do: 'scroll', to: 'bottom' }, { do: 'scrollback', ask }], 'typing']);
  });

  test('main checks what the page asks', () => {
    expect(pageSaid({ kind: 'scrollback', pane: 3, ask: 'edit', x: 1 })).toEqual({ kind: 'scrollback', pane: 3, ask: 'edit' });
    for (const b of [{ kind: 'scrollback', pane: 3, ask: 'rm' }, { kind: 'scrollback', pane: -1, ask: 'copy' }, { kind: 'scrollback', ask: 'copy' }]) expect(pageSaid(b)).toBeNull();
  });
});

describe('the scrollback in an editor', () => {
  test('the file is written readable by the person only, and its path said first', () => {
    expect(shSyntaxError(scrollbackFileScript())).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'tessera-sb-'));
    try {
      const out = execFileSync('/bin/sh', ['-c', scrollbackFileScript()], { input: 'line 1\nline 2\n', env: { PATH: '/usr/bin:/bin', TMPDIR: dir }, encoding: 'utf8' });
      const path = scrollbackPath(out);
      if (path === null) throw new Error(`no path in ${out}`);
      expect(path.startsWith(`${dir}/tessera-scrollback.`)).toBe(true);
      expect([readFileSync(path, 'utf8'), statSync(path).mode & 0o777]).toEqual(['line 1\nline 2\n', 0o600]);
      // Removed by a script of its own, the path quoted.
      execFileSync('/bin/sh', ['-c', removeScrollbackScript(path)]);
      expect(existsSync(path)).toBe(false);
    } finally { rmSync(dir, { recursive: true }); }
  });

  test('only a path of its own is taken from what the script said first', () => {
    expect([scrollbackPath('/tmp/tessera-scrollback.Ab12\n'), scrollbackPath('/tmp/tessera-scrollback.Ab12\nmore'), scrollbackPath('tmp/tessera-scrollback.x'), scrollbackPath('/tmp/other'), scrollbackPath('')])
      .toEqual(['/tmp/tessera-scrollback.Ab12', '/tmp/tessera-scrollback.Ab12', null, null, null]);
  });

  test("an sh around the session's shell, run as a login shell, interactive, when it is of sh's kind; sh alone otherwise; and the pane known as an editor's", () => {
    const zsh = editorCommand(['/bin/zsh'], '/t/tessera-scrollback.f');
    expect([zsh.slice(0, 2), zsh.slice(3, 6)]).toEqual([['/bin/sh', '-c'], ['tessera', '/t/tessera-scrollback.f', '/bin/zsh']]);
    expect([shSyntaxError(zsh[2] ?? ''), shSyntaxError(zsh[6] ?? '')]).toEqual([null, null]);
    expect([editorCommand(['/usr/bin/fish'], '/t/f')[5], editorCommand(['zsh'], '/t/f')[5], editorCommand([], '/t/f')[5]]).toEqual(['', '', '']);
    expect([isEditorPane(zsh), isEditorPane(['/bin/zsh']), isEditorPane(['/bin/sh', '-c', 'x', 'tessera', '/etc/passwd', '', 'y'])]).toEqual([true, false, false]);
  });

  test("a new pane runs the session's shell: its first pane's command, an editor's passed over; with only editors left, the shell one names", () => {
    const ed = (shell: string) => editorCommand([shell], '/t/tessera-scrollback.f');
    expect(sessionShell([{ id: 3, command: ['/bin/bash'] }, { id: 1, command: ed('/bin/zsh') }, { id: 2, command: ['/bin/zsh', '-l'] }])).toEqual(['/bin/zsh', '-l']);
    expect([sessionShell([{ id: 1, command: ed('/bin/zsh') }]), sessionShell([{ id: 1, command: ed('/usr/bin/fish') }]), sessionShell([])]).toEqual([['/bin/zsh'], ['/bin/sh'], null]);
  });

  /** The editor's pane run here, in a home of its own: what it printed, its status, and whether its file is left. */
  function runEditor(env: Record<string, string>, shell: string, profile = '') {
    const dir = mkdtempSync(join(tmpdir(), 'tessera-sb-'));
    try {
      const f = join(dir, 'tessera-scrollback.t');
      writeFileSync(f, 'the scrollback\n');
      writeFileSync(join(dir, '.bash_profile'), profile);
      const cmd = editorCommand([shell], f);
      const r = spawnSync(cmd[0] ?? '', cmd.slice(1), { env: { PATH: '/usr/bin:/bin', HOME: dir, ...env }, encoding: 'utf8', timeout: 20_000 });
      return { out: r.stdout, status: r.status, left: existsSync(f) };
    } finally { rmSync(dir, { recursive: true }); }
  }

  test("$VISUAL, else $EDITOR, else vi, as a command line, on the file; the file goes when it ends, and its status is the editor's", () => {
    expect(runEditor({ VISUAL: 'cat -n', EDITOR: 'false' }, '/usr/bin/fish')).toMatchObject({ out: expect.stringContaining('1\tthe scrollback') as unknown, status: 0, left: false });
    expect(runEditor({ EDITOR: 'false' }, '/usr/bin/fish')).toEqual({ out: '', status: 1, left: false });
  });

  test.skipIf(!existsSync('/bin/bash'))("the shell's profile names the editor; its rm, aliased or a function, or an exec of another program, still leaves no file", () => {
    expect(runEditor({}, '/bin/bash', 'export VISUAL="cat -n"\n')).toMatchObject({ out: expect.stringContaining('1\tthe scrollback') as unknown, status: 0, left: false });
    expect(runEditor({ VISUAL: 'cat' }, '/bin/bash', "alias rm='echo aliased'\nrm() { echo function; }\n").left).toBe(false);
    expect(runEditor({ VISUAL: 'cat' }, '/bin/bash', "exec /bin/sh -c 'exit 3'\n")).toMatchObject({ status: 3, left: false });
  });

  test("its pane, zoomed over the tab and focused; when it goes, the tab is as it was and the focus back on the pane it came from", () => {
    // Pane 1 split down for the editor, pane 3.
    const l: Layout = { tabs: [{ id: 1, name: '', root: { axis: 'column', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 3 } }] }, zoomed: null }, { id: 2, name: '', root: { pane: 2 }, zoomed: null }], focus: null };
    const z = zoomOn(l, 3);
    if (!z.ok) throw new Error(z.why);
    expect([z.layout.tabs[0]?.zoomed, z.focus]).toEqual([3, { tab: 1, pane: 3 }]);
    const c = close(z.layout, z.focus, 3);
    expect(c.ok && [c.layout.tabs[0], c.focus]).toEqual([{ id: 1, name: '', root: { pane: 1 }, zoomed: null }, { tab: 1, pane: 1 }]);
    expect(zoomOn(l, 9)).toEqual({ ok: false, why: 'gone' });
  });
});
