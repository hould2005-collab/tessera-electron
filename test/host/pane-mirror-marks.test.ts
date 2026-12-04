// The app's headless terminal for a hold pane (src/host/pane-mirror.ts) keeps the shell's
// prompt marks (OSC 133), for scroll mode's `c`: read here from a real @xterm/headless.
import { describe, expect, test } from 'vitest';
import { utf8Encode } from '../../src/core/utf8';
import { PaneMirror } from '../../src/host/pane-mirror';

function mirror(): { m: PaneMirror; write: (s: string) => Promise<void> } {
  const m = new PaneMirror({ answer: () => undefined, drawn: () => undefined, colours: () => ({ fg: '#ffffff', bg: '#000000', cursor: '#ffffff' }) });
  m.event({ kind: 'size', cols: 20, rows: 5 });
  const write = (s: string) => new Promise<void>((resolve) => {
    const off = m.onChange(() => { off(); resolve(); });
    m.event({ kind: 'output', bytes: utf8Encode(s) });
  });
  return { m, write };
}

const A = '\x1b]133;A\x07', B = '\x1b]133;B\x07', C = '\x1b]133;C\x07', D = (n: number) => `\x1b]133;D;${String(n)}\x07`;
/** A prompt, a command typed and run, its output, and the next prompt, as a marking shell writes them. */
const command = (line: string, output: string, status = 0) => `${A}$ ${B}${line}\r\n${C}${output}${D(status)}`;

describe("the last command's output, from the headless terminal", () => {
  test('the output between the marks, with a line longer than the terminal joined, and none of the prompt', async () => {
    const { m, write } = mirror();
    await write(command('ls', 'a.txt\r\nb.txt\r\n'));
    await write(command('cat long', `${'x'.repeat(30)}\r\n`));
    await write(`${A}$ ${B}`);
    // 20 columns: the line takes two rows.
    expect(m.screen({ full: true, ansi: false }).split('\n')).toContain('x'.repeat(20));
    expect(m.lastOutput()).toEqual({ text: 'x'.repeat(30) });
    m.dispose();
  });

  test('a command still running: the one before; no marks: null', async () => {
    const { m, write } = mirror();
    expect(m.lastOutput()).toEqual({ none: 'unmarked' });
    await write(command('echo hi', 'hi\r\n'));
    await write(`${A}$ ${B}sleep 9\r\n${C}zz`);
    expect(m.lastOutput()).toEqual({ text: 'hi' });
    m.dispose();
  });

  test('a full reset forgets them; output that scrolled far off takes its marks with it', async () => {
    const { m, write } = mirror();
    await write(command('echo hi', 'hi\r\n'));
    await write('\x1bc');
    // The shell has marked prompts here: what is missing is a command's.
    expect(m.lastOutput()).toEqual({ none: 'noneLeft' });
    await write(command('seq', Array.from({ length: 3 }, (_, i) => `${String(i)}\r\n`).join('')));
    expect(m.lastOutput()).toEqual({ text: '0\n1\n2' });
    m.dispose();
  });

  test('marks written while a full-screen program has the alternate screen are not kept', async () => {
    const { m, write } = mirror();
    await write(command('echo hi', 'hi\r\n'));
    await write(`\x1b[?1049h${command('inner', 'nope\r\n')}\x1b[?1049l`);
    expect(m.lastOutput()).toEqual({ text: 'hi' });
    m.dispose();
  });

  test('output with no newline at its end, then the terminal made narrower and wider: all of it, none of the prompt', async () => {
    const { m, write } = mirror();
    await write(command('printf', 'z'.repeat(15)));
    // Return at the prompt after it: xterm.js doesn't flow the cursor's own row again (the shell
    // draws its prompt again), so the line with the output isn't left as that row.
    await write(`${A}$ ${B}\r\n${A}$ ${B}`);
    expect(m.lastOutput()).toEqual({ text: 'z'.repeat(15) });
    m.event({ kind: 'size', cols: 10, rows: 5 });
    await write('');
    expect(m.lastOutput()).toEqual({ text: 'z'.repeat(15) });
    m.event({ kind: 'size', cols: 40, rows: 5 });
    await write('');
    expect(m.lastOutput()).toEqual({ text: 'z'.repeat(15) });
    m.dispose();
  });

  test("wide characters at a row's end: the cell left empty where one didn't fit isn't a space", async () => {
    const { m, write } = mirror();
    m.event({ kind: 'size', cols: 21, rows: 5 });
    await write(command('cat', `${'日'.repeat(15)}\r\n`));
    expect(m.lastOutput()).toEqual({ text: '日'.repeat(15) });
    m.dispose();
  });

  test("for an editor: the main screen's lines, a long one in one piece, not a full-screen program's screen", async () => {
    const { m, write } = mirror();
    await write(`one\r\n${'y'.repeat(30)}\r\n\x1b[?1049hvim's screen`);
    expect(m.scrollbackText()).toBe(`one\n${'y'.repeat(30)}`);
    m.dispose();
  });
});
