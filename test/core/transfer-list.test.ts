import { describe, expect, test } from 'vitest';
import type { FocusedPane } from '../../src/core/transfer';
import * as T from '../../src/core/transfer-list';
import { haveSwiftc, swiftOracle } from '../support/swift-oracle';

describe('the transfers panel', () => {
  test('a small transfer just happens; one that takes a moment shows, then goes 6 s after it finishes', () => {
    const l = new T.TransferList();
    l.start('a', 'Sending “x” to server', 10, 0);
    expect(l.shown(399)).toEqual([]);
    expect(l.nextChange(0)).toBe(400);
    expect(l.shown(400).map((i) => i.title)).toEqual(['Sending “x” to server']);
    l.progress('a', 5);
    expect(l.shown(500)[0]?.done).toBe(5);
    l.finish('a', 'Pasted “x”', 'x', 1000, { reveal: '/Users/me/Downloads/x' });
    expect(l.shown(1000)[0]).toMatchObject({ state: 'finished', title: 'Pasted “x”', detail: 'x', reveal: '/Users/me/Downloads/x' });
    expect(l.nextChange(1000)).toBe(7000);
    expect(l.shown(6999)).toHaveLength(1);
    expect(l.shown(7000)).toEqual([]);
    expect(l.has('a')).toBe(false);
    expect(l.nextChange(7000)).toBeNull();
  });
  test('quietly: one nobody saw going goes without a word; one that was shown says it finished', () => {
    const l = new T.TransferList();
    l.start('a', 'a', null, 0);
    l.finish('a', 'done', '', 100, { quietly: true });
    expect(l.has('a')).toBe(false);
    l.start('b', 'b', null, 0);
    l.finish('b', 'done', '', 500, { quietly: true });
    expect(l.shown(500).map((i) => i.state)).toEqual(['finished']);
  });
  test('a failure shows at once and stays 15 s; dismissed, it goes now', () => {
    const l = new T.TransferList();
    l.start('a', 'a', null, 0);
    l.fail('a', 'Nothing was pasted: no space', 100);
    expect(l.shown(100)[0]).toMatchObject({ state: 'failed', detail: 'Nothing was pasted: no space' });
    expect(l.nextChange(100)).toBe(15_100);
    l.start('b', 'b', null, 0);
    expect(l.nextChange(100)).toBe(400);
    l.dismiss('a');
    expect(l.shown(15_000).map((i) => i.id)).toEqual(['b']);
    // A finish for one that went is ignored.
    l.finish('a', 'x', '', 1);
    l.fail('a', 'x', 1);
    l.progress('a', 1);
    expect(l.has('a')).toBe(false);
  });
});

describe('byte counts, as ByteCountFormatter writes them', () => {
  const cases: [number, string][] = [
    [0, 'Zero KB'], [1, '1 byte'], [2, '2 bytes'], [999, '999 bytes'], [1000, '1 KB'], [1499, '1 KB'], [1500, '2 KB'],
    [999_499, '999 KB'], [999_500, '1 MB'], [1_250_000, '1.3 MB'], [1_000_000, '1 MB'], [12_345_678_901, '12.35 GB'],
    [999_999_999, '1 GB'], [200_000_000, '200 MB'], [500_000_000, '500 MB'], [1_005_000_000, '1.01 GB'], [2_500_000_000_000, '2.5 TB'],
  ];
  test.each(cases)('%d', (n, s) => { expect(T.byteCount(n)).toBe(s); });
  test('progress', () => {
    expect(T.progressText(1500, null)).toBe('2 KB');
    expect(T.progressText(1500, 3_000_000)).toBe('2 KB of 3 MB');
  });
});

// Foundation's own answers, where swiftc is.
const formatter = `import Foundation
let ns = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [NSNumber]
let out = ns.map { ByteCountFormatter.string(fromByteCount: $0.int64Value, countStyle: .file) }
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
`;
describe.skipIf(!haveSwiftc)("Foundation's ByteCountFormatter", () => {
  test('agrees on edges and many sizes', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const edges = [0, 1, 2, 999, 1000, 1001, 1049, 1050, 1449, 1450, 1499, 1500, 9999, 99_949, 99_950, 999_499, 999_500, 999_999,
      1_000_000, 1_049_999, 1_050_000, 1_150_000, 1_250_000, 1_350_000, 9_950_000, 99_950_000, 999_949_999, 999_950_000, 999_999_999,
      1_000_000_000, 1_004_999_999, 1_005_000_000, 1_015_000_000, 1_234_567_890, 999_995_000_000, 1_000_000_000_000, 1_005_000_000_000,
      999_995_000_000_000, 1_000_000_000_000_000, 8_000_000_000_000_000];
    const sizes = [...edges, ...Array.from({ length: 400 }, () => Math.floor(10 ** (rand() * 15.5)))];
    expect(sizes.map(T.byteCount)).toEqual(swiftOracle('bytes', formatter, [], sizes) as string[]);
  }, 180_000);
});

describe('pasting files', () => {
  const pane = (kind: FocusedPane['kind'], cwd: string | null): FocusedPane => ({ id: 1, kind, cwd, command: null });
  test('where it goes', () => {
    expect(T.pastePlace('smart', pane('shell', '/w'))).toEqual({ kind: 'folder', path: '/w' });
    expect(T.pastePlace('smart', pane('agent', '/w'))).toEqual({ kind: 'temporary' });
    expect(T.pastePlace('smart', null)).toEqual({ kind: 'temporary' });
    expect(T.pastePlace('intoFolder', pane('agent', '/w'))).toEqual({ kind: 'folder', path: '/w' });
    expect(T.pastePlace('intoFolder', pane('shell', null))).toEqual({ problem: "Couldn't tell which folder this pane is in, so nothing was pasted." });
    expect(T.pastePlace('intoFolder', null)).toEqual({ problem: "Couldn't tell which folder this pane is in, so nothing was pasted." });
    expect(T.pastePlace('asPaths', pane('shell', '/w'))).toEqual({ kind: 'temporary' });
    expect(T.pasteNotConnected('server')).toBe("server isn't connected, so nothing was pasted.");
  });
  test("This Mac's own files typed as they are, only for a temporary place and only files", () => {
    expect(T.typesOwnPaths(true, { kind: 'temporary' }, true)).toBe(true);
    expect(T.typesOwnPaths(true, { kind: 'temporary' }, false)).toBe(false);
    expect(T.typesOwnPaths(true, { kind: 'folder', path: '/w' }, true)).toBe(false);
    expect(T.typesOwnPaths(false, { kind: 'temporary' }, true)).toBe(false);
  });
  test('what it says', () => {
    const home = '/home/me';
    const folder = { kind: 'folder', path: '/home/me/code' } as const;
    expect(T.pasteWhat(['a.png'])).toBe('“a.png”');
    expect(T.pasteWhat(['a', 'b'])).toBe('2 items');
    expect(T.pasteAsk('“a”', 500_000_000, 'server', folder, home)).toBeNull();
    expect(T.pasteAsk('“a”', 500_000_001, 'server', folder, home)).toEqual({ message: 'Paste “a” (500 MB) into server?', detail: 'They are copied into ~/code.' });
    expect(T.pasteAsk('2 items', 1_250_000_000, 'server', { kind: 'temporary' }, home)?.detail).toBe('They are copied to a temporary folder there.');
    expect(T.pasteTitle(true, '“a”', folder, home, 'This Mac')).toBe('Copying “a” into ~/code');
    expect(T.pasteTitle(true, '“a”', { kind: 'temporary' }, home, 'This Mac')).toBe('Copying “a” into a temporary folder');
    expect(T.pasteTitle(false, '“a”', folder, home, 'server')).toBe('Sending “a” to server');
    expect(T.pasted('2 items', folder, ['/home/me/code/a', '/home/me/code/sub/b 2.txt', '/elsewhere/c'], 'server', home)).toEqual({
      typed: ['a', 'sub/b 2.txt', '/elsewhere/c'], title: 'Pasted 2 items into ~/code', detail: 'a, sub/b 2.txt, /elsewhere/c', quietly: false,
    });
    expect(T.pasted('“a”', { kind: 'temporary' }, ['/home/me/.cache/tessera/paste/x/a'], 'server', home)).toEqual({
      typed: ['/home/me/.cache/tessera/paste/x/a'], title: 'Pasted “a”', detail: 'As paths to temporary copies on server', quietly: true,
    });
    expect(T.pasteFailed('No space left')).toBe('Nothing was pasted: No space left');
  });
});

describe("a host's files on this Mac", () => {
  test('names', () => {
    expect(['/a/b.txt', '/a/b/', '/', '', '/a/./b/..', 'rel/x'].map(T.displayName)).toEqual(['b.txt', 'b', 'Root', 'Root', 'a', 'x']);
  });
  test('too big to copy or open', () => {
    expect(T.offerDownload('big.iso', 4_700_000_000, 'copy')).toEqual({
      message: '“big.iso” is 4.7 GB', detail: 'Copies to the clipboard are limited to 200 MB. Download it to your Downloads folder instead?',
    });
    expect(T.offerDownload('big.iso', 4_700_000_000, 'open').detail).toBe('Files bigger than 200 MB are downloaded first. Download it to your Downloads folder instead?');
    expect(T.couldNotRead('x', 'server')).toBe("Couldn't read x on server.");
    expect(T.couldNotCopy('x')).toBe("Couldn't copy x.");
  });
  test('Copy “name” of a picture puts the picture too: under 50 MB, PNG data only of a PNG', () => {
    expect(T.copyPicture('/a/b.PNG', false, 1000)).toEqual({ png: true });
    expect(T.copyPicture('/a/b.jpg', false, 1000)).toEqual({ png: false });
    expect(T.copyPicture('/a/b.jpg', false, (50 << 20) - 1)).toEqual({ png: false });
    expect(T.copyPicture('/a/b.jpg', false, 50 << 20)).toBeNull();
    expect(T.copyPicture('/a/b.jpg', false, null)).toBeNull();
    expect(T.copyPicture('/a/b.png', true, 1000)).toBeNull();
    expect(T.copyPicture('/a/b.txt', false, 1000)).toBeNull();
    expect(T.copyPicture('/a/b.pdf', false, 1000)).toBeNull();
  });
  test('the cache and downloads', () => {
    expect(T.cacheKeyText('/a b', 12, '1700000000')).toBe('/a b\n12\n1700000000');
    expect(T.cacheHostFolder('A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF')).toBe('A0B1C2D3');
    expect(T.cacheTexts('x', 'server', 'copy')).toEqual({ title: 'Copying “x” from server', done: 'Copied “x”', detail: 'On the clipboard, ready to paste' });
    expect(T.cacheTexts('x', 'server', 'open')).toEqual({ title: 'Fetching “x” from server', done: 'Fetched “x”', detail: 'Opened on this Mac' });
    expect(T.downloadTitle('x', false, 'server')).toBe('Downloading “x” from server');
    expect(T.downloadTitle('x', true, 'This Mac')).toBe('Downloading “x”');
    expect(T.downloaded('x', 'x 2')).toEqual({ title: 'Downloaded “x”', detail: 'In Downloads as “x 2”' });
    expect(T.downloadPart('x.tar', 'ABCDEF12-…')).toBe('.x.tar.tessera-ABCDEF');
    expect([T.fetchFailed('e'), T.noRoomFor('x', 'e'), T.downloadFailed('e')]).toEqual(["Couldn't fetch it: e", "Couldn't make room for x: e", 'Download failed: e']);
  });
});
