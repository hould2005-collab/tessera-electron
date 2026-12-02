// A hover preview fetched from a host that is a map of files: what is read for each kind, and
// what the page gets back.
import { describe, expect, test } from 'vitest';
import { hoverPreview, type PreviewHost } from '../../src/app/hover-preview';
import type { Platform, Thumbnail } from '../../src/app/platform';
import { sshImageLimit } from '../../src/core/path-preview';

const enc = (s: string) => new TextEncoder().encode(s);
type File = Uint8Array | 'dir';

function setup(files: Record<string, File>, isLocal = false) {
  const asked: string[] = [];
  const host: PreviewHost = {
    isLocal, home: '/home/me',
    fileInfo: (path) => {
      asked.push(`info ${path}`);
      const f = files[path];
      return Promise.resolve(f === undefined ? null : { isDirectory: f === 'dir', size: f === 'dir' ? 0 : f.length, stamp: '1' });
    },
    readFile: (path, limit) => {
      asked.push(`read ${path} ${String(limit)}`);
      const f = files[path];
      return Promise.resolve(f === undefined || f === 'dir' ? null : f.subarray(0, limit));
    },
    listFolder: (path) => {
      asked.push(`list ${path}`);
      if (files[path] !== 'dir') return Promise.resolve(null);
      return Promise.resolve(Object.keys(files).filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
        .map((p) => ({ name: p.slice(path.length + 1), isDirectory: files[p] === 'dir' })));
    },
    readLines: (path, [from, to]) => {
      asked.push(`lines ${path} ${String(from)}-${String(to)}`);
      const f = files[path];
      // As `linesScript` on a real host: one that isn't there reads as empty (BACKLOG.md).
      if (f === undefined) return Promise.resolve(new Uint8Array());
      if (f === 'dir') return Promise.resolve(null);
      const text = new TextDecoder().decode(f);
      if (text.includes('\0')) return Promise.resolve(f);
      return Promise.resolve(enc(text.split('\n').slice(from - 1, to).map((l) => `${l}\n`).join('').replace(/\n$/, text.endsWith('\n') ? '\n' : '')));
    },
  };
  const drawn: { picture: string; ext: string; bytes: number }[] = [];
  let answer: Thumbnail | null = { png: Uint8Array.of(1, 2, 3), what: { kind: 'image', width: 64, height: 48 } };
  const thumbnail: Platform['thumbnail'] = (data, picture, ext) => {
    drawn.push({ picture, ext, bytes: data.length });
    return Promise.resolve(answer);
  };
  return { host, asked, drawn, thumbnail, answerWith: (t: Thumbnail | null) => { answer = t; } };
}

describe('a hover preview', () => {
  test('text around the line named, with the path shown with ~', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `line ${String(i + 1)}`).join('\n');
    const t = setup({ '/home/me/a.ts': enc(lines) });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/a.ts', false, 42)).toEqual({
      kind: 'text', display: '~/a.ts', first: 38, mark: 42, lines: Array.from({ length: 14 }, (_, i) => `line ${String(38 + i)}`),
    });
    expect(t.asked).toEqual(['lines /home/me/a.ts 38-51']);
  });
  test("a binary file: a note with its size, asked only once it isn't text", async () => {
    const t = setup({ '/home/me/blob': Uint8Array.of(1, 0, 2, 3) });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/blob', false, null)).toEqual({ kind: 'note', display: '~/blob', text: 'Binary file, 4 bytes. Click to open it.' });
    expect(t.asked).toEqual(['lines /home/me/blob 1-14', 'info /home/me/blob']);
  });
  test('a folder', async () => {
    const t = setup({ '/home/me/p': 'dir', '/home/me/p/b.txt': enc('b'), '/home/me/p/src': 'dir' });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/p', true, null)).toEqual({
      kind: 'folder', display: '~/p', more: 0, entries: [{ name: 'src', dir: true }, { name: 'b.txt', dir: false }],
    });
  });
  test('a file that may hold secrets is never read', async () => {
    const t = setup({ '/home/me/.ssh/id_ed25519': enc('KEY') });
    const card = await hoverPreview(t.host, t.thumbnail, '/home/me/.ssh/id_ed25519', false, null);
    expect(card).toEqual({ kind: 'note', display: '~/.ssh/id_ed25519', text: 'Not previewed, as it may hold secrets. Click to open it.' });
    expect(t.asked).toEqual([]);
  });
  test('a picture: drawn on this Mac from its bytes, and captioned', async () => {
    const t = setup({ '/home/me/a.JPG': new Uint8Array(2048) });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/a.JPG', false, null)).toEqual({
      kind: 'image', display: '~/a.JPG', src: 'data:image/png;base64,AQID', caption: '64×48 · 2 KB',
    });
    expect(t.asked).toEqual(['info /home/me/a.JPG', `read /home/me/a.JPG ${String(sshImageLimit)}`]);
    expect(t.drawn).toEqual([{ picture: 'image', ext: 'jpg', bytes: 2048 }]);
  });
  test('a PDF says its pages', async () => {
    const t = setup({ '/home/me/d.pdf': enc('%PDF') });
    t.answerWith({ png: Uint8Array.of(1), what: { kind: 'pdf', pages: 3 } });
    const card = await hoverPreview(t.host, t.thumbnail, '/home/me/d.pdf', false, null);
    expect(card.kind === 'image' ? card.caption : null).toBe('PDF, 3 pages · 4 bytes');
  });
  test("a picture too big for ssh isn't fetched", async () => {
    const t = setup({ '/home/me/big.png': new Uint8Array(sshImageLimit + 1) });
    const card = await hoverPreview(t.host, t.thumbnail, '/home/me/big.png', false, null);
    expect(card).toEqual({ kind: 'note', display: '~/big.png', text: 'Image, 4.2 MB: too big to preview. Click to open it.' });
    expect(t.asked).toEqual(['info /home/me/big.png']);
  });
  test("a picture that can't be drawn, or read", async () => {
    const t = setup({ '/home/me/bad.png': enc('not a png') });
    t.answerWith(null);
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/bad.png', false, null)).toEqual({ kind: 'note', display: '~/bad.png', text: "Can't show this image (9 bytes)." });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/gone.png', false, null)).toEqual({ kind: 'note', display: '~/gone.png', text: "Can't read this file." });
  });
  test("a file that isn't there reads as empty, as in 0.2; lines that couldn't be read at all say so", async () => {
    const t = setup({ '/home/me/d': 'dir' });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/gone.ts', false, null)).toEqual({ kind: 'note', display: '~/gone.ts', text: 'Empty file' });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/gone.ts', false, 9)).toEqual({ kind: 'note', display: '~/gone.ts', text: 'The file has no line 9.' });
    expect(await hoverPreview(t.host, t.thumbnail, '/home/me/d', false, null)).toEqual({ kind: 'note', display: '~/d', text: "Can't read this file." });
  });
});
