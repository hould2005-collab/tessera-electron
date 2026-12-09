import { describe, expect, test } from 'vitest';
import type { FileKind } from '../../src/core/viewer';
import * as D from '../../src/core/viewer-doc';

const TAB = '3c1f7a52-9d0b-4e2a-8f61-2b7c9e0d4a13';
const doc = (path: string, kind: FileKind, content: D.DocContent = { kind: 'url' }, version = 3): D.Doc =>
  ({ id: TAB, host: 'H', path, line: null, kind, content, stamp: '', version });
const req = (path: string, o: Partial<D.FileRequest> = {}): D.FileRequest => ({ tab: TAB, path, page: false, line: null, mac: false, ...o });
const strict = (b: Uint8Array): string | null => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; } };

describe('addresses', () => {
  test('a file of a tab: each part of the path escaped', () => {
    expect(D.fileURL(TAB, '/a b/c#1/é?.md')).toBe(`zmfile://${TAB}/a%20b/c%231/%C3%A9%3F.md`);
    expect(D.fileURL(TAB, '/a', 'v=2')).toBe(`zmfile://${TAB}/a?v=2`);
    expect(D.folderURL(TAB, '/a')).toBe(`zmfile://${TAB}/a/`);
    expect(D.folderURL(TAB, '/')).toBe(`zmfile://${TAB}/`);
  });
  test('read back', () => {
    expect(D.parseFileURL(D.fileURL(TAB, '/a b/c#1/é?.md', 'page=4'))).toEqual({ tab: TAB, path: '/a b/c#1/é?.md', page: true, line: null, mac: false });
    expect(D.parseFileURL(`zmfile://${TAB.toUpperCase()}/src/a.ts?v=1#L42`)).toEqual({ tab: TAB, path: '/src/a.ts', page: false, line: 42, mac: false });
    expect(D.parseFileURL(`zmfile://${TAB}/w/a.zip?mac=1`)?.mac).toBe(true);
    expect(D.parseFileURL(`zmfile://${TAB}/docs/`)?.path).toBe('/docs');
    expect(D.parseFileURL(`zmfile://${TAB}/`)?.path).toBe('/');
  });
  test.each(['https://x/a', `zmfile://${TAB}`, `zmfile://${TAB}/a/../b`, `zmfile://${TAB}/a/%2e%2e/b`, `zmfile://${TAB}/a%00`, `zmfile://${TAB}/%zz`])('%s is not one', (u) => {
    expect(D.parseFileURL(u)).toBeNull();
  });
  test('the view loads the file itself for an HTML page or a PDF, else the app\'s page', () => {
    expect(D.docURL(doc('/w/a.html', { kind: 'html' }))).toBe(`zmfile://${TAB}/w/a.html?v=3`);
    expect(D.docURL(doc('/w/a.pdf', { kind: 'pdf' }))).toBe(`zmfile://${TAB}/w/a.pdf?v=3`);
    expect(D.docURL(doc('/w/a.png', { kind: 'image' }))).toBe(`zmfile://${TAB}/w/a.png?page=3`);
    expect(D.docURL(doc('/w/a.md', { kind: 'markdown' }, { kind: 'text', text: '' }))).toBe(`zmfile://${TAB}/w/a.md?page=3`);
    // Not loaded yet, or it couldn't be read: the app's page says so.
    expect(D.docURL(doc('/w/a.html', { kind: 'html' }, { kind: 'loading' }, 0))).toBe(`zmfile://${TAB}/w/a.html?page=0`);
    expect(D.docURL(doc('/w/a.pdf', { kind: 'pdf' }, { kind: 'failed', message: 'x' }))).toBe(`zmfile://${TAB}/w/a.pdf?page=3`);
  });
});

describe('what a page may load', () => {
  test('another tab\'s address gets nothing', () => {
    expect(D.access(doc('/w/a.md', { kind: 'markdown' }), req('/w/a.md', { tab: 'other' }), TAB)).toEqual({ kind: 'refuse' });
  });
  test('a tab in the background answers nothing: its id may have left its page', () => {
    const md = doc('/w/a.md', { kind: 'markdown' }, { kind: 'text', text: '' });
    expect(D.access(md, req('/home/me/.ssh/id_ed25519'), 'another tab')).toEqual({ kind: 'refuse' });
    expect(D.access(md, req('/w/a.md', { page: true }), null)).toEqual({ kind: 'refuse' });
    expect(D.access(doc('/w/site/index.html', { kind: 'html' }), req('/w/site/a.css'), 'another tab')).toEqual({ kind: 'refuse' });
  });
  test('an HTML page: itself and what is in its folder, checked on the host', () => {
    const d = doc('/w/site/index.html', { kind: 'html' });
    expect(D.access(d, req('/w/site/index.html'), TAB)).toEqual({ kind: 'file', within: '/w/site', sandbox: false });
    expect(D.access(d, req('/w/site/css/a.css'), TAB)).toEqual({ kind: 'file', within: '/w/site', sandbox: false });
    // Outside it too: the host's check refuses, with symlinks followed.
    expect(D.access(d, req('/home/me/.ssh/id_ed25519'), TAB)).toEqual({ kind: 'file', within: '/w/site', sandbox: false });
    // Asking for the app's page of an HTML file that loaded gets the file, under the same rule.
    expect(D.access(d, req('/w/site/index.html', { page: true }), TAB)).toEqual({ kind: 'file', within: '/w/site', sandbox: false });
    expect(D.access(doc('/w/site/index.html', { kind: 'html' }, { kind: 'loading' }), req('/w/site/index.html', { page: true }), TAB)).toEqual({ kind: 'page' });
  });
  test('Markdown: its page, and pictures from anywhere on its host', () => {
    const d = doc('/w/a.md', { kind: 'markdown' }, { kind: 'text', text: '' });
    expect(D.access(d, req('/w/a.md', { page: true }), TAB)).toEqual({ kind: 'page' });
    // Sandboxed: a file there that is a page can't run as one.
    expect(D.access(d, req('/pics/x.png'), TAB)).toEqual({ kind: 'file', within: null, sandbox: true });
    expect(D.access(d, req('/pics/x.html', { page: true }), TAB)).toEqual({ kind: 'file', within: null, sandbox: true });
  });
  test('a picture or a PDF: only itself', () => {
    for (const kind of ['image', 'pdf'] as const) {
      const d = doc('/w/a', { kind });
      expect(D.access(d, req('/w/a'), TAB)).toEqual({ kind: 'file', within: null, sandbox: kind === 'image' });
      expect(D.access(d, req('/w/b'), TAB)).toEqual({ kind: 'refuse' });
    }
    expect(D.access(doc('/w/a.png', { kind: 'image' }), req('/w/a.png', { page: true }), TAB)).toEqual({ kind: 'page' });
  });
  test('code, a folder, a note: the page and nothing else', () => {
    for (const [kind, content] of [
      [{ kind: 'code', lang: 'ts' }, { kind: 'text', text: 'x' }], [{ kind: 'directory' }, { kind: 'folder', entries: [] }],
      [{ kind: 'binary' }, { kind: 'binary', size: 3 }], [{ kind: 'markdown' }, { kind: 'failed', message: 'x' }],
    ] as [FileKind, D.DocContent][]) {
      const d = doc('/w/a', kind, content);
      expect(D.access(d, req('/w/a', { page: true }), TAB)).toEqual({ kind: 'page' });
      if (kind.kind !== 'markdown') expect(D.access(d, req('/w/a'), TAB)).toEqual({ kind: 'refuse' });
    }
  });
  test('types by extension, else by what the file holds', () => {
    const text = new TextEncoder().encode('hello'), bytes = Uint8Array.of(1, 0, 2);
    expect(D.mimeType('/a/B.PNG', bytes)).toBe('image/png');
    expect(D.mimeType('/a/x.html', text)).toBe('text/html');
    expect(D.mimeType('/a/x.css', text)).toBe('text/css; charset=utf-8');
    expect(D.mimeType('/a/x.pdf', bytes)).toBe('application/pdf');
    expect(D.mimeType('/a/notes', text)).toBe('text/plain; charset=utf-8');
    expect(D.mimeType('/a/x.bin', bytes)).toBe('application/octet-stream');
    expect(D.mimeType('/a/constructor', bytes)).toBe('application/octet-stream');
  });
});

describe('what a doc shows', () => {
  test('folders first, then names as Finder orders them', () => {
    const e = (name: string, isDirectory = false) => ({ name, isDirectory });
    expect(D.sortedEntries([e('b.txt'), e('a10'), e('a9'), e('src', true), e('.git', true), e('A1')]).map((x) => x.name))
      .toEqual(['.git', 'src', 'A1', 'a9', 'a10', 'b.txt']);
    expect(D.sameEntries([e('a'), e('b', true)], [e('a'), e('b', true)])).toBe(true);
    expect(D.sameEntries([e('a'), e('b', true)], [e('a'), e('b')])).toBe(false);
    expect(D.sameEntries([e('a')], [])).toBe(false);
  });
  test('whether the start of a file is text', () => {
    expect(D.looksLikeText(new TextEncoder().encode('héllo\n'), strict)).toBe(true);
    expect(D.looksLikeText(Uint8Array.of(104, 0, 105), strict)).toBe(false);
    expect(D.looksLikeText(Uint8Array.of(0xff, 0xfe, 65), strict)).toBe(false);
    // 8192 bytes may end inside a character.
    const cut = new Uint8Array(8192).fill(97);
    cut[8191] = 0xe4;
    expect(D.looksLikeText(cut, strict)).toBe(true);
  });
  test('a folder\'s page: a row up, then a link for each entry, folders ending in "/"', () => {
    const d = doc('/w/my docs', { kind: 'directory' }, { kind: 'folder', entries: [{ name: 'sub', isDirectory: true }, { name: 'a&b <1>.md', isDirectory: false }] });
    const html = D.docPage(d, 'my docs', 'n0');
    expect(html).toContain(`<a class="row" href="zmfile://${TAB}/w/">`);
    expect(html).toContain(`href="zmfile://${TAB}/w/my%20docs/sub/"`);
    expect(html).toContain(`href="zmfile://${TAB}/w/my%20docs/a%26b%20%3C1%3E.md"`);
    expect(html).toContain('<span>a&amp;b &lt;1&gt;.md</span>');
    expect(html).not.toContain('Empty folder');
    const root = D.docPage(doc('/', { kind: 'directory' }, { kind: 'folder', entries: [] }), 'Root', 'n0');
    expect(root).toContain('Empty folder');
    expect(root).not.toContain('<span>..</span>');
  });
  test('the other pages', () => {
    expect(D.docPage(doc('/w/a.png', { kind: 'image' }), 'a.png', 'n0')).toContain(`src="zmfile://${TAB}/w/a.png?v=3"`);
    const binary = D.docPage(doc('/w/a.zip', { kind: 'binary' }, { kind: 'binary', size: 1_300_000 }), 'a.zip', 'n0');
    expect(binary).toContain('1.3 MB — not something the viewer shows.');
    expect(binary).toContain(`<a class="action" href="zmfile://${TAB}/w/a.zip?mac=1">Open on This Mac</a>`);
    const failed = D.docPage(doc('/w/a.md', { kind: 'markdown' }, { kind: 'failed', message: D.texts.gone('~/a.md', 'server') }), 'a.md', 'n0');
    expect(failed).toContain('<h1>Can\'t show a.md</h1><p>~/a.md is not on server any more.</p>');
    expect(failed).toContain(`<a class="action" href="zmfile://${TAB}/w/a.md">Try Again</a>`);
    expect(D.docPage({ ...doc('/w/a.ts', { kind: 'code', lang: 'ts' }, { kind: 'text', text: 'let x' }), line: 7 }, 'a.ts', 'n0')).toContain('renderCode("let x", "ts", 7);');
    expect(D.docPage(doc('/w/notes', { kind: 'binary' }, { kind: 'text', text: 'hi' }), 'notes', 'n0')).toContain('renderCode("hi", "text", null);');
    expect(D.docPage(doc('/w/a.md', { kind: 'markdown' }, { kind: 'text', text: '# T' }), 'a.md', 'n0')).toContain('<h1>T</h1>');
  });
  test("a Markdown file drawn elsewhere: its HTML on the page; one that couldn't be, its text, saying so", () => {
    const md = doc('/w/a.md', { kind: 'markdown' }, { kind: 'text', text: '# T $x$' });
    const drawn = D.docPage(md, 'a.md', 'n0', '<h1>Drawn</h1>');
    expect(drawn).toContain('<article class="markdown"><h1>Drawn</h1></article>');
    expect(drawn).toContain('highlightBlocks();');
    const undrawn = D.docPage(md, 'a.md', 'n0', null);
    expect(undrawn).toContain(`<div class="banner">${D.texts.undrawn}</div>`);
    expect(undrawn).toContain('renderCode("# T $x$", "text", null);');
    expect(undrawn).not.toContain('<article');
    // Code is never drawn elsewhere.
    expect(D.docPage(doc('/w/a.ts', { kind: 'code', lang: 'ts' }, { kind: 'text', text: 'let x' }), 'a.ts', 'n0', null)).toContain('renderCode("let x", "ts", null);');
  });
});

describe('links', () => {
  const current = `zmfile://${TAB}/w/a.md?page=2`;
  const go = (url: string, clicked = true, note: string | null = null) => D.navigation(url, { tab: TAB, current, clicked, note });
  test('the page loading itself again is its own to do', () => {
    expect(go(current, false)).toEqual({ kind: 'allow' });
  });
  test('a clicked link to a file or folder of the host is followed', () => {
    expect(go(`zmfile://${TAB}/w/b%20c.md`)).toEqual({ kind: 'follow', path: '/w/b c.md', line: null, isDirectory: false });
    expect(go(`zmfile://${TAB}/w/src/a.ts#L12`)).toEqual({ kind: 'follow', path: '/w/src/a.ts', line: 12, isDirectory: false });
    expect(go(`zmfile://${TAB}/w/src/`)).toEqual({ kind: 'follow', path: '/w/src', line: null, isDirectory: true });
    // Try Again: the doc's own address, without the page's number.
    expect(go(`zmfile://${TAB}/w/a.md`)).toEqual({ kind: 'follow', path: '/w/a.md', line: null, isDirectory: false });
  });
  test("the note's Open on This Mac: only from the note, for its own file, and only clicked", () => {
    expect(go(`zmfile://${TAB}/w/a.zip?mac=1`, true, '/w/a.zip')).toEqual({ kind: 'openOnMac', path: '/w/a.zip' });
    expect(go(`zmfile://${TAB}/w/run.command?mac=1`, true, '/w/a.zip')).toEqual({ kind: 'cancel' });
    expect(go(`zmfile://${TAB}/w/a.zip?mac=1`, false, '/w/a.zip')).toEqual({ kind: 'cancel' });
    expect(go(`zmfile://another-tab/w/a.zip?mac=1`, true, '/w/a.zip')).toEqual({ kind: 'cancel' });
    // A document asking for itself (an HTML page's script, a Markdown link): no note on screen.
    expect(go(`zmfile://${TAB}/w/a.md?mac=1`)).toEqual({ kind: 'cancel' });
  });
  test('web pages and mail go to the browser', () => {
    expect(go('https://example.com/x?y')).toEqual({ kind: 'external', url: 'https://example.com/x?y' });
    expect(go('mailto:a@example.com')).toEqual({ kind: 'external', url: 'mailto:a@example.com' });
  });
  test('nothing else goes anywhere', () => {
    for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'zmfile://another-tab/w/a.md', 'https://', 'about:blank']) expect(go(u)).toEqual({ kind: 'cancel' });
  });
  test('without a click, a page\'s script sends the view nowhere', () => {
    for (const u of [`zmfile://${TAB}/w/b.md`, 'https://example.com/', 'mailto:a@example.com']) expect(go(u, false)).toEqual({ kind: 'cancel' });
  });
  test("a page written from an agent's message opens nothing in the browser, clicked or not", () => {
    const fromMessage = (url: string) => D.navigation(url, { tab: TAB, current, clicked: true, note: null, fromMessage: true });
    for (const u of ['https://example.com/?secret', 'HTTP://example.com/', 'mailto:a@example.com']) expect(fromMessage(u)).toEqual({ kind: 'cancel' });
    expect(fromMessage(current)).toEqual({ kind: 'allow' });
    expect(fromMessage(`zmfile://${TAB}/w/b.md`)).toEqual({ kind: 'follow', path: '/w/b.md', line: null, isDirectory: false });
  });
});
