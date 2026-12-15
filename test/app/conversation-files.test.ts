// A conversation's pictures, loaded through a host that is a map of files and kept by path and
// time; and the files Open in Viewer writes.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ConversationFiles, type PictureHost } from '../../src/app/conversation-files';
import { pictureLimit } from '../../src/core/conversation-pictures';

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const text = new TextEncoder().encode('not an image');

type File = { data: Uint8Array; stamp: string; size?: number } | 'dir';

function fakeHost(files: Record<string, File>, id = 'h', links: Record<string, string> = {}) {
  const reads: string[] = [];
  const host: PictureHost = {
    id,
    fileInfo: (path) => {
      const f = files[path];
      return Promise.resolve(f === undefined ? null : f === 'dir' ? { isDirectory: true, size: 0, stamp: '' } : { isDirectory: false, size: f.size ?? f.data.length, stamp: f.stamp });
    },
    readFile: async (path, limit) => {
      reads.push(path);
      await Promise.resolve();
      const f = files[path];
      return f === undefined || f === 'dir' ? null : f.data.subarray(0, limit);
    },
    readFileWithin: async (path, limit, root) => {
      const real = links[path] ?? path;
      if (!real.startsWith(`${root}/`)) return null;
      reads.push(`${path} within ${root}`);
      await Promise.resolve();
      const f = files[real];
      return f === undefined || f === 'dir' ? null : f.data.subarray(0, limit);
    },
  };
  return { host, reads, files };
}

const root = mkdtempSync(join(tmpdir(), 'tessera-previews-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe('pictures', () => {
  test("a file's, read once while it is the same; again once it changed", async () => {
    const h = fakeHost({ '/p/a.png': { data: png, stamp: '1' } });
    const f = new ConversationFiles(join(root, 'a'));
    expect(await f.picture(h.host, { kind: 'file', path: '/p/a.png' })).toEqual({ bytes: png, type: 'image/png' });
    await f.picture(h.host, { kind: 'file', path: '/p/a.png' });
    expect(h.reads).toEqual(['/p/a.png']);
    h.files['/p/a.png'] = { data: png, stamp: '2' };
    await f.picture(h.host, { kind: 'file', path: '/p/a.png' });
    expect(h.reads).toEqual(['/p/a.png', '/p/a.png']);
    // Another host's file of the same path is its own.
    const other = fakeHost({ '/p/a.png': { data: png, stamp: '2' } }, 'h2');
    await f.picture(other.host, { kind: 'file', path: '/p/a.png' });
    expect(other.reads).toEqual(['/p/a.png']);
  });
  test("an agent's Markdown image is read only in its folder once symlinks are followed", async () => {
    const h = fakeHost({ '/p/a.png': { data: png, stamp: '1' }, '/p/out.png': { data: png, stamp: '1' }, '/Volumes/share/x.png': { data: png, stamp: '1' } }, 'h', { '/p/out.png': '/Volumes/share/x.png' });
    const f = new ConversationFiles(join(root, 'w'));
    expect(await f.picture(h.host, { kind: 'file', path: '/p/a.png', within: '/p' })).toEqual({ bytes: png, type: 'image/png' });
    expect(await f.picture(h.host, { kind: 'file', path: '/p/out.png', within: '/p' })).toBeNull();
    expect(h.reads).toEqual(['/p/a.png within /p']);
  });
  test('one on screen twice at once is read once', async () => {
    const h = fakeHost({ '/p/a.png': { data: png, stamp: '1' } });
    const f = new ConversationFiles(join(root, 'b'));
    const both = await Promise.all([f.picture(h.host, { kind: 'file', path: '/p/a.png' }), f.picture(h.host, { kind: 'file', path: '/p/a.png' })]);
    expect(both.map((p) => p?.type)).toEqual(['image/png', 'image/png']);
    expect(h.reads).toEqual(['/p/a.png']);
  });
  test('nothing for a file gone, a folder, one too large (never read), or bytes that are no image', async () => {
    const h = fakeHost({ '/p/d.png': 'dir', '/p/big.png': { data: png, stamp: '1', size: pictureLimit + 1 }, '/p/t.png': { data: text, stamp: '1' } });
    const f = new ConversationFiles(join(root, 'c'));
    for (const path of ['/p/gone.png', '/p/d.png', '/p/big.png', '/p/t.png']) expect(await f.picture(h.host, { kind: 'file', path })).toBeNull();
    expect(h.reads).toEqual(['/p/t.png']);
  });
  test('data, by its bytes', async () => {
    const f = new ConversationFiles(join(root, 'd'));
    const h = fakeHost({});
    const got = await f.picture(h.host, { kind: 'data', data: Buffer.from(png).toString('base64') });
    expect([got?.type, Uint8Array.from(got?.bytes ?? [])]).toEqual(['image/png', png]);
    expect(await f.picture(h.host, { kind: 'data', data: Buffer.from(text).toString('base64') })).toBeNull();
  });
});

describe('files for the viewer', () => {
  test("each in a folder of its own; the last run's gone before the first is written", async () => {
    const folder = join(root, 'previews');
    mkdirSync(join(folder, 'old'), { recursive: true });
    writeFileSync(join(folder, 'old', 'preview.html'), 'old');
    const f = new ConversationFiles(folder);
    const [a, b] = await Promise.all([f.write('preview.html', '<p>a</p>'), f.write('image.png', png)]);
    expect(existsSync(join(folder, 'old'))).toBe(false);
    expect(readFileSync(a, 'utf8')).toBe('<p>a</p>');
    expect(Uint8Array.from(readFileSync(b))).toEqual(png);
    expect(dirname(a)).not.toBe(dirname(b));
    expect(dirname(dirname(a))).toBe(folder);
    expect(readdirSync(folder)).toHaveLength(2);
    // Later ones keep the earlier.
    await f.write('preview.html', 'c');
    expect(readdirSync(folder)).toHaveLength(3);
  });
});
