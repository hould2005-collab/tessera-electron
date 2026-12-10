// The viewer's model on a host that is a map of files: the tabs, what each shows, the check
// for changes, links, and what a tab's page may load.
import { describe, expect, test } from 'vitest';
import { Viewer, type ViewerHost } from '../../src/app/viewer';
import { fileLimit, textLimit, type Doc } from '../../src/core/viewer-doc';

const enc = (s: string) => new TextEncoder().encode(s);
type File = { data: Uint8Array; stamp: string; size?: number } | 'dir';

/** A host whose files are `files`; `reads` and `within` record what was asked of it. */
function fakeHost(id: string, name: string, files: Record<string, File>) {
  const reads: { path: string; limit: number }[] = [];
  const within: { path: string; root: string }[] = [];
  const host: ViewerHost = {
    id, name, home: '/home/me',
    fileInfo: (path) => {
      const f = files[path];
      return Promise.resolve(f === undefined ? null : f === 'dir' ? { isDirectory: true, size: 0, stamp: '' } : { isDirectory: false, size: f.size ?? f.data.length, stamp: f.stamp });
    },
    readFile: (path, limit) => {
      reads.push({ path, limit });
      const f = files[path];
      return Promise.resolve(f === undefined || f === 'dir' ? null : f.data.subarray(0, limit));
    },
    readFileWithin: (path, limit, root) => {
      within.push({ path, root });
      const f = files[path];
      return Promise.resolve(f === undefined || f === 'dir' || !path.startsWith(`${root}/`) ? null : f.data.subarray(0, limit));
    },
    listFolder: (path) => Promise.resolve(Object.keys(files).filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
      .map((p) => ({ name: p.slice(path.length + 1), isDirectory: files[p] === 'dir' }))),
  };
  return { host, files, reads, within };
}

const file = (text: string, stamp = '1'): File => ({ data: enc(text), stamp });

function setup(files: Record<string, File> = {}) {
  const a = fakeHost('A', 'server', {
    '/home/me/a.md': file('# A'), '/home/me/b.ts': file('let b = 1'), '/home/me/c.py': file('c = 1'),
    '/home/me/pic.png': { data: Uint8Array.of(137, 80, 78, 71, 0), stamp: '1' }, '/home/me/doc.pdf': { data: enc('%PDF-1.4'), stamp: '1' },
    '/home/me/site': 'dir', '/home/me/site/index.html': file('<p>hi'), '/home/me/site/a.css': file('p{}'), '/home/me/site/sub': 'dir',
    '/home/me/notes': file('plain'), '/home/me/blob.bin': { data: Uint8Array.of(1, 0, 2), stamp: '1' },
    ...files,
  });
  const b = fakeHost('B', 'other', { '/home/me/a.md': file('# B') });
  let changes = 0;
  let clock = 0;
  const v = new Viewer({ host: (id) => (id === 'A' ? a.host : id === 'B' ? b.host : undefined), changed: () => { changes += 1; }, watchMs: 0, now: () => clock });
  /** Opens a file of A and waits for it to be read. */
  const open = async (path: string, line: number | null = null): Promise<Doc> => {
    v.open('A', path, line, 's1');
    await settle();
    const d = v.current();
    if (d === null) throw new Error('nothing open');
    return d;
  };
  return { v, a, b, open, changes: () => changes, tick: (ms: number) => { clock += ms; } };
}

/** The reads `open` started have finished: the fake host answers within a few turns. */
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe('what a tab shows', () => {
  test('Markdown and code as text; a picture, an HTML page and a PDF by address; a folder; bytes', async () => {
    const { open } = setup();
    expect(await open('/home/me/a.md')).toMatchObject({ kind: { kind: 'markdown' }, content: { kind: 'text', text: '# A' }, stamp: '1', version: 1 });
    expect(await open('/home/me/b.ts', 3)).toMatchObject({ kind: { kind: 'code', lang: 'ts' }, content: { kind: 'text', text: 'let b = 1' }, line: 3 });
    expect((await open('/home/me/pic.png')).content).toEqual({ kind: 'url' });
    expect((await open('/home/me/site/index.html')).content).toEqual({ kind: 'url' });
    expect((await open('/home/me/doc.pdf')).content).toEqual({ kind: 'url' });
    expect(await open('/home/me/site')).toMatchObject({
      kind: { kind: 'directory' },
      content: { kind: 'folder', entries: [{ name: 'sub', isDirectory: true }, { name: 'a.css', isDirectory: false }, { name: 'index.html', isDirectory: false }] },
    });
    expect((await open('/home/me/blob.bin')).content).toEqual({ kind: 'binary', size: 3 });
  });
  test('an unknown extension that reads as text is shown as text', async () => {
    const { open } = setup({ '/home/me/x.weird': file('some text') });
    expect(await open('/home/me/x.weird')).toMatchObject({ kind: { kind: 'code', lang: 'text' }, content: { kind: 'text', text: 'some text' } });
  });
  test('text past 8 MB is cut, and says so; a PDF past 80 MB isn\'t shown', async () => {
    const { open, a } = setup({
      '/home/me/big.log': { data: enc('start'), stamp: '1', size: textLimit + 1 },
      '/home/me/big.pdf': { data: enc('%PDF'), stamp: '1', size: fileLimit + 1 },
    });
    expect((await open('/home/me/big.log')).content).toEqual({ kind: 'text', text: 'start\n\n… (only the first 8 MB are shown)' });
    expect(a.reads.at(-1)).toEqual({ path: '/home/me/big.log', limit: textLimit });
    expect((await open('/home/me/big.pdf')).content).toEqual({ kind: 'failed', message: "Couldn't read ~/big.pdf." });
  });
  test('a file that isn\'t there, and one that can\'t be read', async () => {
    const { open, a } = setup();
    expect((await open('/home/me/gone.md')).content).toEqual({ kind: 'failed', message: '~/gone.md is not on server any more.' });
    a.host.readFile = () => Promise.resolve(null);
    expect((await open('/home/me/a.md')).content).toEqual({ kind: 'failed', message: "Couldn't read ~/a.md." });
  });
  test('the rows: the name, ~ for home, and a folder known as one once read', async () => {
    const { v, open } = setup();
    await open('/home/me/site');
    expect(v.rows()).toEqual({
      tabs: [{ id: v.tabs.current, host: 'A', path: '/home/me/site', display: '~/site', name: 'site', line: null, kind: 'directory', preview: true }],
      current: v.tabs.current, shown: true, filling: false, width: 560,
    });
  });
  test('a host that isn\'t there opens nothing', () => {
    const { v } = setup();
    v.open('nowhere', '/a', null, null);
    expect(v.tabs.tabs).toEqual([]);
  });
});

describe('tabs', () => {
  test('the next file takes the preview tab\'s place; a kept tab stays', async () => {
    const { v, open } = setup();
    const first = await open('/home/me/a.md');
    const second = await open('/home/me/b.ts');
    expect(v.tabs.tabs.map((t) => t.path)).toEqual(['/home/me/b.ts']);
    expect(v.doc(first.id)).toBeNull();
    v.keep(second.id);
    await open('/home/me/c.py');
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['b.ts', false], ['c.py', true]]);
    // Its kept tab is shown again, and read again.
    const again = await open('/home/me/b.ts', 9);
    expect(again).toMatchObject({ id: second.id, line: 9, version: 2 });
    expect(v.tabs.tabs).toHaveLength(2);
  });
  test('close shows the next; the last one hides the viewer; a removed host\'s tabs go', async () => {
    const { v, open } = setup();
    const one = await open('/home/me/a.md');
    v.keep(one.id);
    const two = await open('/home/me/b.ts');
    v.fill();
    expect(v.rows()).toMatchObject({ shown: true, filling: true });
    v.close(two.id);
    expect(v.tabs.current).toBe(one.id);
    v.open('B', '/home/me/a.md', null, null);
    await settle();
    v.closeHost('A');
    expect(v.rows().tabs.map((t) => t.host)).toEqual(['B']);
    v.closeHost('B');
    expect(v.rows()).toMatchObject({ tabs: [], current: null, shown: false, filling: false });
  });
  test('the width never goes under the viewer\'s least', () => {
    const { v } = setup();
    v.setWidth(120);
    expect(v.tabs.width).toBe(300);
    v.setWidth(700.4);
    expect(v.tabs.width).toBe(700);
    v.setWidth(Number.NaN);
    expect(v.tabs.width).toBe(700);
  });
});

describe("stepping through the folder's files", () => {
  // /home/me's files in the viewer's order: a.md b.ts blob.bin c.py doc.pdf notes pic.png (site is a folder).
  const name = (v: Viewer) => v.rows().tabs.find((t) => t.id === v.tabs.current)?.name;
  test('next and previous in the order the viewer lists the folder, folders left out, stopping at either end', async () => {
    const { v, open } = setup();
    const first = await open('/home/me/a.md');
    expect(await v.step(1, false)).toEqual({ kind: 'moved' });
    expect(name(v)).toBe('b.ts');
    // The tab moved under a new id: the old one's page gets nothing more.
    expect(v.doc(first.id)).toBeNull();
    expect(v.tabs.tabs).toHaveLength(1);
    await settle();
    expect(v.current()).toMatchObject({ path: '/home/me/b.ts', kind: { kind: 'code', lang: 'ts' }, content: { kind: 'text', text: 'let b = 1' } });
    await v.step(1, false);
    expect(name(v)).toBe('blob.bin');
    await v.step(-1, false);
    await v.step(-1, false);
    expect(name(v)).toBe('a.md');
    expect(await v.step(-1, false)).toEqual({ kind: 'beep' });
    expect(name(v)).toBe('a.md');
    await open('/home/me/pic.png');
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    expect(await v.step(-1, false)).toEqual({ kind: 'moved' });
    expect(name(v)).toBe('notes');
  });
  test('a step never changes a kept tab: from one, the file shows in the preview tab; a file a kept tab shows is selected', async () => {
    const { v, open } = setup();
    const a = await open('/home/me/a.md', 3);
    v.keep(a.id);
    await open('/home/me/c.py');
    v.select(a.id);
    expect(await v.step(1, false)).toEqual({ kind: 'moved' });
    expect(v.rows().tabs.map((t) => [t.name, t.preview, t.line])).toEqual([['a.md', false, 3], ['b.ts', true, null]]);
    expect(name(v)).toBe('b.ts');
    // Back: a.md has the kept tab, which is selected; from it, b.ts again in the preview tab.
    await v.step(-1, false);
    expect(v.tabs.current).toBe(a.id);
    await v.step(1, false);
    await settle();
    await v.step(1, false);
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['a.md', false], ['blob.bin', true]]);
  });
  test("kept b, preview a: → selects b, → again shows c in the preview tab and b stays", async () => {
    const { v, open } = setup();
    const b = await open('/home/me/b.ts');
    v.keep(b.id);
    await open('/home/me/a.md');
    await v.step(1, false);
    expect(v.tabs.current).toBe(b.id);
    await v.step(1, false);
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['b.ts', false], ['blob.bin', true]]);
    expect(name(v)).toBe('blob.bin');
  });
  test("a held key's repeat waits until the last step's file has shown; a press doesn't", async () => {
    const { v, open } = setup();
    await open('/home/me/a.md');
    await v.step(1, false);
    expect(v.current()?.content.kind).toBe('loading');
    expect(await v.step(1, true)).toEqual({ kind: 'skip' });
    await settle();
    expect(await v.step(1, true)).toEqual({ kind: 'moved' });
    expect(name(v)).toBe('blob.bin');
    // Reached from the listing, it is a file while it loads.
    expect(await v.step(1, false)).toEqual({ kind: 'moved' });
    expect(name(v)).toBe('c.py');
  });
  test("a held key at either end, or with nothing to step, beeps once: its repeats do nothing", async () => {
    const { v, open } = setup();
    await open('/home/me/pic.png');
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    expect(await v.step(1, true)).toEqual({ kind: 'skip' });
    await open('/home/me/site');
    expect(await v.step(1, true)).toEqual({ kind: 'skip' });
    v.hide();
    expect(await v.step(1, true)).toEqual({ kind: 'skip' });
  });
  test("a path not yet known to be a file isn't stepped from: an extensionless one may be a folder", async () => {
    const { v } = setup();
    v.open('A', '/home/me/site', null, null);
    expect(v.rows().tabs[0]?.kind).not.toBe('directory');
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    expect(await v.siblings(v.tabs.current ?? '')).toEqual({ kind: 'gone' });
    expect(v.goTo(v.tabs.current ?? '', 'a.md')).toBe(false);
    await settle();
    expect(v.rows().tabs[0]?.kind).toBe('directory');
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    v.open('A', '/home/me/notes', null, null);
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    await settle();
    expect(await v.step(1, false)).toEqual({ kind: 'moved' });
    expect(name(v)).toBe('pic.png');
  });
  test('the folder is listed once for steps a few seconds apart; a listing that failed is tried again', async () => {
    const { v, a, open, tick } = setup();
    const list = a.host.listFolder.bind(a.host);
    let listed = 0;
    a.host.listFolder = (path) => { listed += 1; return list(path); };
    await open('/home/me/a.md');
    await v.step(1, false);
    tick(2999);
    await v.step(1, false);
    expect(listed).toBe(1);
    tick(1);
    await v.step(1, false);
    expect(listed).toBe(2);
    expect(name(v)).toBe('c.py');
    a.host.listFolder = () => { listed += 1; return Promise.resolve(null); };
    tick(5000);
    expect(await v.step(1, false)).toEqual({ kind: 'failed', message: "Couldn't list ~ on server." });
    expect(name(v)).toBe('c.py');
    // A held key's repeats don't list it again, nor say so again.
    expect([await v.step(1, true), await v.step(1, true)]).toEqual([{ kind: 'skip' }, { kind: 'skip' }]);
    expect(listed).toBe(3);
    a.host.listFolder = (path) => { listed += 1; return list(path); };
    expect(await v.step(1, false)).toEqual({ kind: 'moved' });
    expect(listed).toBe(4);
    expect(name(v)).toBe('doc.pdf');
  });
  test('steps pressed while a slow host lists the folder each go one on', async () => {
    const { v, a, open } = setup();
    const list = a.host.listFolder.bind(a.host);
    let release: () => void = () => undefined;
    a.host.listFolder = (path) => new Promise((r) => { release = () => { r(list(path)); }; });
    await open('/home/me/a.md');
    const one = v.step(1, false), two = v.step(1, false);
    release();
    expect([await one, await two]).toEqual([{ kind: 'moved' }, { kind: 'moved' }]);
    expect(name(v)).toBe('blob.bin');
  });
  test('with no file on screen a step beeps: a folder, the viewer hidden, nothing open', async () => {
    const { v, open } = setup();
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    await open('/home/me/site');
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
    await open('/home/me/a.md');
    v.hide();
    expect(await v.step(1, false)).toEqual({ kind: 'beep' });
  });
  test("repeats while a failing listing is under way say nothing", async () => {
    const { v, a, open } = setup();
    let fail: () => void = () => undefined;
    a.host.listFolder = () => new Promise((r) => { fail = () => { r(null); }; });
    await open('/home/me/a.md');
    const press = v.step(1, false), held = v.step(1, true);
    fail();
    expect([await press, await held]).toEqual([{ kind: 'failed', message: "Couldn't list ~ on server." }, { kind: 'skip' }]);
  });
  test("the name's menu: the folder's files and the tab's own; a pick moves the preview tab, only to a plain name beside it", async () => {
    const { v, open } = setup();
    const d = await open('/home/me/b.ts');
    expect(await v.siblings(d.id)).toEqual({ kind: 'listed', names: ['a.md', 'b.ts', 'blob.bin', 'c.py', 'doc.pdf', 'notes', 'pic.png'], name: 'b.ts' });
    expect(await v.siblings('nope')).toEqual({ kind: 'gone' });
    // Only a change is a pick done (it is counted then).
    expect([v.goTo(d.id, '../etc/passwd'), v.goTo(d.id, 'site/index.html'), v.goTo(d.id, 'b.ts'), v.goTo('nope', 'a.md')]).toEqual([false, false, false, false]);
    expect(name(v)).toBe('b.ts');
    expect(v.goTo(d.id, 'pic.png')).toBe(true);
    expect(name(v)).toBe('pic.png');
    await settle();
    expect(v.current()?.content).toEqual({ kind: 'url' });
    // From a kept tab, the pick shows in the preview tab.
    const kept = v.tabs.current ?? '';
    v.keep(kept);
    expect(v.goTo(kept, 'a.md')).toBe(true);
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['pic.png', false], ['a.md', true]]);
    // A folder's tab has no menu, and picks nothing.
    v.open('A', '/home/me/site', null, null);
    await settle();
    const site = v.tabs.current ?? '';
    expect(await v.siblings(site)).toEqual({ kind: 'gone' });
    expect(v.goTo(site, 'a.md')).toBe(false);
  });
});

describe('the check for changes', () => {
  test('a file is shown again only when its stamp changed', async () => {
    const { v, a, open, changes } = setup();
    const d = await open('/home/me/a.md');
    const before = changes();
    await v.check();
    expect(v.current()?.version).toBe(1);
    expect(changes()).toBe(before);
    a.files['/home/me/a.md'] = file('# A2', '2');
    await v.check();
    expect(v.doc(d.id)).toMatchObject({ content: { kind: 'text', text: '# A2' }, stamp: '2', version: 2 });
    expect(changes()).toBe(before + 1);
  });
  test('a folder is shown again when its list changed', async () => {
    const { v, a, open } = setup();
    await open('/home/me/site');
    await v.check();
    expect(v.current()?.version).toBe(1);
    a.files['/home/me/site/new.txt'] = file('x');
    await v.check();
    expect(v.current()).toMatchObject({ version: 2 });
    expect(v.current()?.content).toMatchObject({ entries: [{ name: 'sub' }, { name: 'a.css' }, { name: 'index.html' }, { name: 'new.txt' }] });
  });
  test("the check while a tab is first read leaves it alone: its page loads once", async () => {
    const { v } = setup();
    v.open('A', '/home/me/site', null, 's1');
    // The two-second look lands while the opening read is under way.
    const check = v.check();
    await settle();
    await check;
    expect(v.current()?.version).toBe(1);
    // A forced read still goes: Reload.
    await v.reload(v.current()?.id ?? '', true);
    expect(v.current()?.version).toBe(2);
  });
  test('a file that went is said once, and comes back when it does', async () => {
    const { v, a, open } = setup();
    await open('/home/me/a.md');
    const kept = a.files['/home/me/a.md'];
    delete a.files['/home/me/a.md'];
    await v.check();
    await v.check();
    expect(v.current()).toMatchObject({ content: { kind: 'failed' }, version: 2 });
    if (kept !== undefined) a.files['/home/me/a.md'] = kept;
    await v.check();
    expect(v.current()).toMatchObject({ content: { kind: 'text', text: '# A' }, version: 3 });
  });
  test('nothing is read while the viewer is hidden; Reload reads whatever the stamp', async () => {
    const { v, a, open } = setup();
    const d = await open('/home/me/a.md');
    v.hide();
    a.files['/home/me/a.md'] = file('# A2', '2');
    await v.check();
    expect(v.doc(d.id)?.version).toBe(1);
    await v.reload(d.id, true);
    expect(v.doc(d.id)).toMatchObject({ content: { kind: 'text', text: '# A2' }, version: 2 });
    await v.reload(d.id, true);
    expect(v.doc(d.id)?.version).toBe(3);
  });
  test('a read that ends after its tab went, or shows another folder, changes nothing', async () => {
    const { v, a, open } = setup();
    const d = await open('/home/me/site');
    const slow = v.reload(d.id, true);
    v.follow(d.id, '/home/me/site/sub', null, true);
    await slow;
    await settle();
    expect(v.current()).toMatchObject({ path: '/home/me/site/sub', content: { kind: 'folder', entries: [] } });
    const gone = v.reload(d.id, true);
    v.close(d.id);
    await gone;
    expect(v.doc(d.id)).toBeNull();
    expect(a.reads).toEqual([]);
  });
});

describe('links', () => {
  test('a folder\'s rows: a folder opens in place and the tab is kept; a file opens beside it', async () => {
    const { v, open } = setup();
    const d = await open('/home/me/site');
    v.follow(d.id, '/home/me/site/sub', null, true);
    await settle();
    expect(v.rows().tabs).toMatchObject([{ id: d.id, path: '/home/me/site/sub', kind: 'directory', preview: false }]);
    v.follow(d.id, '/home/me/site', null, true);
    await settle();
    v.follow(d.id, '/home/me/site/index.html', null, false);
    await settle();
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['site', false], ['index.html', true]]);
    expect(v.current()?.path).toBe('/home/me/site/index.html');
  });
  test('a folder opened fresh stays when one of its files is opened', async () => {
    const { v, open } = setup();
    const d = await open('/home/me/site');
    v.follow(d.id, '/home/me/site/a.css', null, false);
    await settle();
    expect(v.rows().tabs.map((t) => [t.name, t.preview])).toEqual([['site', false], ['a.css', true]]);
  });
  test('a link in a document opens what it names, on the document\'s host, with its line', async () => {
    const { v, open } = setup();
    const d = await open('/home/me/a.md');
    v.follow(d.id, '/home/me/b.ts', 4, false);
    await settle();
    expect(v.current()).toMatchObject({ host: 'A', path: '/home/me/b.ts', line: 4 });
    expect(v.tabs.tabs).toMatchObject([{ session: 's1' }]);
  });
});

describe('what a tab\'s page loads', () => {
  const url = (d: Doc, path: string, query = '') => `zmfile://${d.id}${path}${query}`;
  test('the app\'s page for the doc, with its policy and nonce', async () => {
    const { v, open } = setup();
    const d = await open('/home/me/a.md');
    const r = await v.serve(url(d, '/home/me/a.md', '?page=1'), 'abc123');
    expect(r).toMatchObject({ type: 'text/html; charset=utf-8', policy: expect.stringContaining("script-src 'nonce-abc123'") as string });
    expect(r?.body).toContain('<h1>A</h1>');
    expect(r?.body).toContain('<script nonce="abc123">');
  });
  test("a Markdown file is drawn by the drawer main gives, away from main; one it couldn't draw shows as its text", async () => {
    const asked: string[] = [];
    let answer: string | null = '<h1>From the worker</h1>';
    const a = fakeHost('A', 'server', { '/home/me/a.md': file('# A $x$'), '/home/me/b.ts': file('let b') });
    const v = new Viewer({ host: () => a.host, changed: () => undefined, watchMs: 0, drawMarkdown: (text) => { asked.push(text); return Promise.resolve(answer); } });
    v.open('A', '/home/me/a.md', null, 's1');
    await settle();
    const d = v.current();
    if (d === null) throw new Error('nothing open');
    expect((await v.serve(url(d, '/home/me/a.md', '?page=1'), 'n'))?.body).toContain('<h1>From the worker</h1>');
    answer = null;
    const undrawn = (await v.serve(url(d, '/home/me/a.md', '?page=1'), 'n'))?.body;
    expect(undrawn).toContain('class="banner"');
    expect(undrawn).toContain('renderCode("# A $x$", "text", null);');
    expect(asked).toEqual(['# A $x$', '# A $x$']);
    v.open('A', '/home/me/b.ts', null, 's1');
    await settle();
    const b = v.current();
    if (b === null) throw new Error('nothing open');
    await v.serve(url(b, '/home/me/b.ts', '?page=1'), 'n');
    expect(asked).toHaveLength(2);
    v.stop();
  });
  test('Markdown\'s pictures come from anywhere on its own host, sandboxed', async () => {
    const { v, a, b, open } = setup();
    const d = await open('/home/me/a.md');
    expect(await v.serve(url(d, '/home/me/pic.png'), 'n')).toEqual({ body: Uint8Array.of(137, 80, 78, 71, 0), type: 'image/png', policy: 'sandbox' });
    expect(a.reads.at(-1)).toEqual({ path: '/home/me/pic.png', limit: fileLimit });
    expect(b.reads).toEqual([]);
    expect(await v.serve(url(d, '/home/me/nothing.png'), 'n')).toBeNull();
    // A page there can't run as one through this tab.
    expect(await v.serve(url(d, '/home/me/site/index.html'), 'n')).toMatchObject({ type: 'text/html', policy: 'sandbox' });
  });
  test('an HTML page gets itself and its folder\'s files through the host\'s check, and nothing outside', async () => {
    const { v, a, open } = setup();
    const d = await open('/home/me/site/index.html');
    expect(await v.serve(url(d, '/home/me/site/index.html', '?v=1'), 'n')).toMatchObject({ type: 'text/html', policy: null });
    expect(await v.serve(url(d, '/home/me/site/a.css'), 'n')).toMatchObject({ type: 'text/css; charset=utf-8' });
    expect(await v.serve(url(d, '/home/me/a.md'), 'n')).toBeNull();
    expect(a.within).toEqual([
      { path: '/home/me/site/index.html', root: '/home/me/site' }, { path: '/home/me/site/a.css', root: '/home/me/site' }, { path: '/home/me/a.md', root: '/home/me/site' },
    ]);
    expect(a.reads).toEqual([]);
  });
  test("a page the app wrote (Open in Viewer) is served with the app's policy for it, and only itself", async () => {
    const { a } = setup({ '/c/previews/1/preview.html': file('<p>x</p>'), '/c/previews/1/a.png': { data: Uint8Array.of(137, 80, 78, 71), stamp: '1' } });
    const asked: string[] = [];
    const v = new Viewer({
      host: () => a.host, changed: () => undefined, watchMs: 0,
      ownPolicy: (host, path) => { asked.push(`${host} ${path}`); return path.endsWith('.html') ? 'own' : null; },
    });
    v.open('A', '/c/previews/1/preview.html', null, 's1');
    await settle();
    const d = v.current();
    if (d === null) throw new Error('nothing open');
    expect(await v.serve(url(d, '/c/previews/1/preview.html', '?v=1'), 'n')).toMatchObject({ type: 'text/html', policy: 'own' });
    expect(await v.serve(url(d, '/c/previews/1/a.png'), 'n')).toMatchObject({ policy: null });
    expect(asked).toEqual(['A /c/previews/1/preview.html']);
    v.stop();
  });
  test("a page is known for one written from a message by the address loaded, whatever became of its tab", async () => {
    const { a } = setup({ '/c/previews/1/preview.html': file('<p>x</p>'), '/w/b.md': file('# b') });
    const v = new Viewer({ host: () => a.host, changed: () => undefined, watchMs: 0, messagePage: (path) => path.startsWith('/c/previews/') });
    v.open('A', '/c/previews/1/preview.html', null, 's1');
    await settle();
    const d = v.current();
    if (d === null) throw new Error('nothing open');
    const page = url(d, '/c/previews/1/preview.html');
    // The page asked to follow a file: its tab shows that one now, and the page still runs.
    v.open('A', '/w/b.md', null, 's1');
    await settle();
    expect(v.current()?.path).toBe('/w/b.md');
    expect(v.showsMessagePage(page)).toBe(true);
    expect(v.showsMessagePage(url(d, '/w/b.md'))).toBe(false);
    expect(v.showsMessagePage('https://example.com/')).toBe(false);
    v.stop();
  });
  test('a tab in the background answers nothing, not even its own page', async () => {
    const { v, a, open } = setup();
    const md = await open('/home/me/a.md');
    v.keep(md.id);
    await open('/home/me/site/index.html');
    const before = a.reads.length;
    // An HTML page on screen that learned the Markdown tab's id gets nothing through it.
    expect(await v.serve(url(md, '/home/me/pic.png'), 'n')).toBeNull();
    expect(await v.serve(url(md, '/home/me/a.md', '?page=1'), 'n')).toBeNull();
    expect(a.reads.length).toBe(before);
    v.select(md.id);
    await settle();
    expect(await v.serve(url(md, '/home/me/pic.png'), 'n')).not.toBeNull();
  });
  test('a page that crashes is loaded again once; a second crash of the same load shows a note', async () => {
    const { v, open } = setup();
    const d = await open('/home/me/site/index.html');
    expect(v.crashed(d.id)).toBe('reload');
    expect(v.crashed(d.id)).toBe('stop');
    const after = v.current();
    expect(after?.content).toEqual({ kind: 'failed', message: 'Its page crashed.' });
    expect(after?.version).toBe(d.version + 1);
    // Try Again reads it once more, and it may crash once more before the note.
    await v.reload(d.id, true);
    expect(v.current()?.content).toEqual({ kind: 'url' });
    expect(v.crashed(d.id)).toBe('reload');
    expect(v.crashed('no such tab')).toBe('stop');
  });
  test('a tab that isn\'t open, another tab\'s host, and other addresses get nothing', async () => {
    const { v, b, open } = setup();
    const d = await open('/home/me/b.ts');
    expect(await v.serve('zmfile://3c1f7a52-9d0b-4e2a-8f61-2b7c9e0d4a13/home/me/a.md', 'n')).toBeNull();
    // The host's own id names nothing: 0.2 served whichever host a page named.
    expect(await v.serve('zmfile://b/home/me/a.md', 'n')).toBeNull();
    expect(await v.serve('zmfile://B/home/me/a.md', 'n')).toBeNull();
    expect(await v.serve(url(d, '/home/me/a.md'), 'n')).toBeNull();
    expect(await v.serve('https://example.com/', 'n')).toBeNull();
    expect(b.reads).toEqual([]);
    v.close(d.id);
    expect(await v.serve(url(d, '/home/me/b.ts', '?page=1'), 'n')).toBeNull();
  });
});
