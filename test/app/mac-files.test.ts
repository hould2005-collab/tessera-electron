// A host's files on this Mac (0.2's MacFiles), with the host's files in a temp folder and the
// cache and Downloads in another: what is fetched, where it lands, and what the panel says.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MacFiles, type MacFilesDeps, type MacFilesHost } from '../../src/app/mac-files';
import { copyLimit } from '../../src/core/transfer';

let root = '';
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'zm-macfiles-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function setup(o: { isLocal?: boolean; sizes?: Record<string, number>; fail?: string; cancel?: boolean; offer?: boolean } = {}) {
  const events: string[] = [];
  const fetched: string[] = [];
  const host: MacFilesHost = {
    id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'gpu', isLocal: o.isLocal ?? false,
    fileInfo: async (path) => {
      const s = await stat(path).catch(() => null);
      return s === null ? null : { isDirectory: s.isDirectory(), size: o.sizes?.[path] ?? s.size, stamp: String(Math.trunc(s.mtimeMs / 1000)) };
    },
    diskSize: (path) => Promise.resolve(o.sizes?.[path] ?? 10),
    fetchFile: async (path, isDirectory, destination, job, progress) => {
      fetched.push(path);
      if (o.cancel === true) { job.cancel(); return 'Cancelled'; }
      if (o.fail !== undefined) { await writeFile(destination, 'half'); return o.fail; }
      await cp(path, destination, { recursive: isDirectory, errorOnExist: true, force: false });
      progress(1);
      return null;
    },
  };
  let now = Date.parse('2026-12-02T10:00:00Z');
  const d: MacFilesDeps = {
    cacheRoot: join(root, 'caches/files'), downloads: join(root, 'Downloads'),
    openPath: (path) => { events.push(`open ${path}`); return Promise.resolve(true); },
    copyItem: (path, isDirectory, picture) => { events.push(`copy ${path}${isDirectory ? '/' : ''}${picture === null ? '' : ` picture png=${String(picture.png)}`}`); return Promise.resolve(true); },
    downloadFinished: (path) => { events.push(`bounce ${path}`); },
    say: (m) => { events.push(`say ${m}`); },
    offerDownload: (title, message) => { events.push(`ask ${title} | ${message}`); return Promise.resolve(o.offer ?? false); },
    begin: (title, total) => { events.push(`begin ${title} (${String(total)})`); return 't1'; },
    progress: () => undefined,
    finish: (_id, title, detail, f) => { events.push(`finish ${title}: ${detail}${f.quietly === true ? ' quietly' : ''}${f.reveal === undefined ? '' : ` reveal ${f.reveal}`}`); },
    fail: (_id, message, cancelled) => { events.push(`fail ${message}${cancelled ? ' cancelled' : ''}`); },
    now: () => now,
  };
  const files = new MacFiles(d);
  const hostFile = async (name: string, text = 'hello'): Promise<string> => {
    const p = join(root, 'host', name);
    await mkdir(join(p, '..'), { recursive: true });
    await writeFile(p, text);
    return p;
  };
  const later = (ms: number) => { now += ms; };
  return { files, host, events, fetched, hostFile, later, d };
}

/** Every file under a folder, relative to it. */
async function tree(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, rel: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(join(d, e.name), r); else out.push(r);
    }
  };
  await walk(dir, '');
  return out.sort();
}

describe("This Mac's files", () => {
  test('are copied, opened and shown as they are, with nothing fetched', async () => {
    const t = setup({ isLocal: true });
    const a = await t.hostFile('a.png');
    await t.files.copy(t.host, a, false);
    await t.files.open(t.host, a);
    expect(t.events).toEqual([`copy ${a} picture png=true`, `open ${a}`]);
    expect(t.fetched).toEqual([]);
  });
  test("a copy the clipboard didn't take says so", async () => {
    const t = setup({ isLocal: true });
    t.d.copyItem = () => Promise.resolve(false);
    await t.files.copy(t.host, '/x/b.txt', false);
    expect(t.events).toEqual(["say Couldn't copy b.txt."]);
  });
});

describe("an ssh host's files", () => {
  test('come to the cache, under a name of their own until whole, then to the clipboard', async () => {
    const t = setup();
    const a = await t.hostFile('a.txt');
    await t.files.copy(t.host, a, false);
    const cached = await tree(join(root, 'caches/files'));
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatch(/^A0B1C2D3\/[0-9a-f]{24}\/a\.txt$/);
    const at = join(root, 'caches/files', cached[0] ?? '');
    expect(await readFile(at, 'utf8')).toBe('hello');
    expect(t.events).toEqual(['begin Copying “a.txt” from gpu (5)', 'finish Copied “a.txt”: On the clipboard, ready to paste quietly', `copy ${at}`]);
  });
  test('a copy still in the cache is used again; a changed file is fetched again', async () => {
    const t = setup();
    const a = await t.hostFile('a.txt');
    await t.files.open(t.host, a);
    await t.files.open(t.host, a);
    expect(t.fetched).toEqual([a]);
    await writeFile(a, 'changed!');
    await t.files.open(t.host, a);
    expect(t.fetched).toEqual([a, a]);
    expect(t.events.filter((e) => e.startsWith('open'))).toHaveLength(3);
    expect(t.events[1]).toBe('finish Fetched “a.txt”: Opened on this Mac quietly');
  });
  test('asked again while it comes: one fetch, and both get it', async () => {
    const t = setup();
    const a = await t.hostFile('a.txt');
    await Promise.all([t.files.copy(t.host, a, false), t.files.open(t.host, a)]);
    expect(t.fetched).toEqual([a]);
    const at = join(root, 'caches/files', (await tree(join(root, 'caches/files')))[0] ?? '');
    expect(await readFile(at, 'utf8')).toBe('hello');
    expect(t.events.filter((e) => e.startsWith('copy') || e.startsWith('open')).sort()).toEqual([`copy ${at}`, `open ${at}`]);
  });
  test('folders are fetched each time', async () => {
    const t = setup();
    await t.hostFile('p/x.txt');
    const p = join(root, 'host/p');
    await t.files.copy(t.host, p, true);
    await t.files.copy(t.host, p, true);
    expect(t.fetched).toEqual([p, p]);
    expect(t.events.filter((e) => e.startsWith('copy')).map((e) => e.endsWith('/p/'))).toEqual([true, true]);
  });
  test('a fetch that fails leaves nothing in the cache, so the next try fetches again', async () => {
    const t = setup({ fail: 'Connection lost' });
    const a = await t.hostFile('a.txt');
    await t.files.copy(t.host, a, false);
    expect(t.events).toEqual(['begin Copying “a.txt” from gpu (5)', "fail Couldn't fetch it: Connection lost"]);
    expect(await tree(join(root, 'caches/files'))).toEqual([]);
  });
  test('a cancelled fetch just goes', async () => {
    const t = setup({ cancel: true });
    const a = await t.hostFile('a.txt');
    await t.files.open(t.host, a);
    expect(t.events.at(-1)).toBe("fail Couldn't fetch it: Cancelled cancelled");
    expect(t.events.some((e) => e.startsWith('open'))).toBe(false);
  });
  test("a file that can't be read says so", async () => {
    const t = setup();
    await t.files.copy(t.host, join(root, 'host/gone.txt'), false);
    expect(t.events).toEqual(["say Couldn't read gone.txt on gpu."]);
  });
  test('too big for the cache: a download is offered instead', async () => {
    const a = join(root, 'host/big.iso');
    const t = setup({ sizes: { [a]: copyLimit + 1 } });
    await t.hostFile('big.iso');
    await t.files.copy(t.host, a, false);
    expect(t.events).toEqual(['ask “big.iso” is 200 MB | Copies to the clipboard are limited to 200 MB. Download it to your Downloads folder instead?']);
    expect(t.fetched).toEqual([]);
  });
  test('…and taken: it downloads, and an open opens it once there', async () => {
    const a = join(root, 'host/big.iso');
    const t = setup({ sizes: { [a]: copyLimit + 1 }, offer: true });
    await t.hostFile('big.iso');
    await t.files.open(t.host, a);
    const dest = join(root, 'Downloads/big.iso');
    expect(t.events.slice(1)).toEqual([
      'begin Downloading “big.iso” from gpu (200000001)', `bounce ${dest}`,
      `finish Downloaded “big.iso”: In Downloads as “big.iso” reveal ${dest}`, `open ${dest}`,
    ]);
  });
  test('the cache keeps copies a week', async () => {
    const t = setup();
    const old = join(root, 'caches/files/A0B1C2D3/old');
    await mkdir(old, { recursive: true });
    await writeFile(join(old, 'x'), 'x');
    const week = new Date(Date.parse('2026-12-02T10:00:00Z') - 8 * 86_400_000);
    await utimes(old, week, week);
    const fresh = join(root, 'caches/files/A0B1C2D3/fresh');
    await mkdir(fresh, { recursive: true });
    await t.files.copy(t.host, await t.hostFile('a.txt'), false);
    await expect.poll(async () => (await readdir(join(root, 'caches/files/A0B1C2D3'))).includes('old')).toBe(false);
    expect((await readdir(join(root, 'caches/files/A0B1C2D3'))).includes('fresh')).toBe(true);
  });
});

describe('Download', () => {
  test('to Downloads under a free name, hidden until whole', async () => {
    const t = setup();
    const a = await t.hostFile('a.txt');
    await mkdir(join(root, 'Downloads'), { recursive: true });
    await writeFile(join(root, 'Downloads/a.txt'), 'there before');
    await t.files.download(t.host, a, false);
    expect(await tree(join(root, 'Downloads'))).toEqual(['a 2.txt', 'a.txt']);
    expect(await readFile(join(root, 'Downloads/a 2.txt'), 'utf8')).toBe('hello');
    expect(t.events.at(-1)).toBe(`finish Downloaded “a.txt”: In Downloads as “a 2.txt” reveal ${join(root, 'Downloads/a 2.txt')}`);
  });
  test('a failed download leaves nothing behind', async () => {
    const t = setup({ fail: 'No space' });
    await t.files.download(t.host, await t.hostFile('a.txt'), false);
    expect(await tree(join(root, 'Downloads'))).toEqual([]);
    expect(t.events.at(-1)).toBe('fail Download failed: No space');
  });
  test("This Mac's own: the title names no host", async () => {
    const t = setup({ isLocal: true });
    await t.files.download(t.host, await t.hostFile('a.txt'), false);
    expect(t.events[0]).toBe('begin Downloading “a.txt” (5)');
  });
});
