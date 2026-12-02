// Copy as Plain Text from a host that is a map of files: what is asked of it, and the text or
// what is said instead.
import { describe, expect, test } from 'vitest';
import { plainText, type CopyTextHost } from '../../src/app/copy-text';
import { copyTextLimit } from '../../src/core/copy-text';

const enc = (s: string) => new TextEncoder().encode(s);

function setup(files: Record<string, Uint8Array | 'dir'>, sizes: Record<string, number> = {}) {
  const asked: string[] = [];
  const host: CopyTextHost = {
    name: 'gpu',
    fileInfo: (path) => {
      asked.push(`info ${path}`);
      const f = files[path];
      if (f === undefined) return Promise.resolve(null);
      return Promise.resolve({ isDirectory: f === 'dir', size: sizes[path] ?? (f === 'dir' ? 0 : f.length) });
    },
    readFile: (path, limit) => {
      asked.push(`read ${path} ${String(limit)}`);
      const f = files[path];
      return Promise.resolve(f === undefined || f === 'dir' ? null : f.subarray(0, limit));
    },
  };
  return { host, asked };
}

describe('Copy as Plain Text', () => {
  test("a text file's text, exactly", async () => {
    const t = setup({ '/u/a.md': enc('# Notes\n  café\n') });
    expect(await plainText(t.host, '/u/a.md')).toEqual({ text: '# Notes\n  café\n' });
    expect(t.asked).toEqual(['info /u/a.md', `read /u/a.md ${String(copyTextLimit + 1)}`]);
  });
  test('a file too big is never read', async () => {
    const t = setup({ '/u/big.log': enc('x') }, { '/u/big.log': copyTextLimit + 1 });
    expect(await plainText(t.host, '/u/big.log')).toEqual({ problem: '“big.log” is 8.1 MB; Copy as Plain Text takes files up to 8 MB.' });
    expect(t.asked).toEqual(['info /u/big.log']);
  });
  test('one that grew past the limit since it was asked about is refused, not cut short', async () => {
    const t = setup({ '/u/grew.log': new Uint8Array(copyTextLimit + 10).fill(0x61) }, { '/u/grew.log': 10 });
    expect(await plainText(t.host, '/u/grew.log')).toEqual({ problem: '“grew.log” is over 8 MB; Copy as Plain Text takes files up to 8 MB.' });
  });
  test("bytes that aren't text; bytes that aren't UTF-8 as the viewer shows them; no BOM; CRLF kept", async () => {
    const t = setup({
      '/u/a.bin': Uint8Array.of(65, 0, 66), '/u/latin1.txt': Uint8Array.of(0x63, 0x61, 0x66, 0xe9),
      '/u/bom.txt': Uint8Array.of(0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a),
    });
    expect(await plainText(t.host, '/u/a.bin')).toEqual({ problem: "“a.bin” isn't text, so it can't be copied as text." });
    expect(await plainText(t.host, '/u/latin1.txt')).toEqual({ text: 'caf\ufffd' });
    expect(await plainText(t.host, '/u/bom.txt')).toEqual({ text: 'a\r\n' });
  });
  test("a folder, a file that isn't there, or can't be read", async () => {
    const t = setup({ '/u/src': 'dir' });
    expect(await plainText(t.host, '/u/src')).toEqual({ problem: '“src” is a folder.' });
    expect(await plainText(t.host, '/u/gone.txt')).toEqual({ problem: "Couldn't read gone.txt on gpu." });
    t.host.fileInfo = () => Promise.resolve({ isDirectory: false, size: 3 });
    expect(await plainText(t.host, '/u/locked.txt')).toEqual({ problem: "Couldn't read locked.txt on gpu." });
  });
  test('an empty file copies as empty text', async () => {
    const t = setup({ '/u/empty': new Uint8Array() });
    expect(await plainText(t.host, '/u/empty')).toEqual({ text: '' });
  });
});
