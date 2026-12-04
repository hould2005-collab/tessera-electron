// A hover preview's decisions (0.2's HostRuntime.preview): what to fetch, and the card drawn
// from what came back.
import { describe, expect, test } from 'vitest';
import * as C from '../../src/core/hover-preview';
import { imageLimit, pdfLimit, sshImageLimit, sshPDFLimit } from '../../src/core/path-preview';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('what to fetch', () => {
  test('a folder: its entries, even one that may hold secrets', () => {
    expect(C.previewPlan('/u/.ssh', true, true, null)).toEqual({ kind: 'folder' });
  });
  test('a file that may hold secrets: a note, and nothing read', () => {
    expect(C.previewPlan('/u/.ssh/config', false, true, null)).toEqual({ kind: 'note', text: C.previewTexts.secret });
    expect(C.previewPlan('/u/app/.env', false, false, 3)).toEqual({ kind: 'note', text: C.previewTexts.secret });
  });
  test("pictures, within this Mac's limits or the smaller ssh ones", () => {
    expect(C.previewPlan('/u/a.PNG', false, true, null)).toEqual({ kind: 'picture', picture: 'image', limit: imageLimit });
    expect(C.previewPlan('/u/a.heic', false, false, null)).toEqual({ kind: 'picture', picture: 'image', limit: sshImageLimit });
    expect(C.previewPlan('/u/a.pdf', false, true, 4)).toEqual({ kind: 'picture', picture: 'pdf', limit: pdfLimit });
    expect(C.previewPlan('/u/a.pdf', false, false, null)).toEqual({ kind: 'picture', picture: 'pdf', limit: sshPDFLimit });
  });
  test('text: from the top, or around the line named; a line of 0 names none', () => {
    expect(C.previewPlan('/u/a.ts', false, true, null)).toEqual({ kind: 'lines', range: [1, 14], mark: null });
    expect(C.previewPlan('/u/a.ts', false, true, 0)).toEqual({ kind: 'lines', range: [1, 14], mark: null });
    expect(C.previewPlan('/u/a.ts', false, true, 42)).toEqual({ kind: 'lines', range: [38, 51], mark: 42 });
  });
});

describe('the card', () => {
  test('the path is shown with ~', () => { expect(C.shownPath('/home/me/src/a.ts', '/home/me')).toBe('~/src/a.ts'); });
  test('a folder: folders first, hidden ones last, and how many more', () => {
    const list = [{ name: '.git', isDirectory: true }, { name: 'b.txt', isDirectory: false }, { name: 'src', isDirectory: true }];
    expect(C.folderCard('~/p', list)).toEqual({
      kind: 'folder', display: '~/p', more: 0,
      entries: [{ name: 'src', dir: true }, { name: 'b.txt', dir: false }, { name: '.git', dir: true }],
    });
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `f${String(i).padStart(2, '0')}`, isDirectory: false }));
    const card = C.folderCard('~/p', many);
    expect(card.kind === 'folder' ? [card.entries.length, card.more] : null).toEqual([14, 6]);
  });
  test("a folder that can't be read, or is empty", () => {
    expect(C.folderCard('~/p', null)).toEqual({ kind: 'note', display: '~/p', text: "Can't read this folder." });
    expect(C.folderCard('~/p', [])).toEqual({ kind: 'note', display: '~/p', text: 'Empty folder' });
  });
  test("a picture's caption: its pixels or pages, and its size", () => {
    expect(C.pictureCard('~/a.png', 'AAAA', C.pictureWhat({ kind: 'image', width: 1200, height: 800 }), 2_100_000))
      .toEqual({ kind: 'image', display: '~/a.png', src: 'data:image/png;base64,AAAA', caption: '1200×800 · 2.1 MB' });
    expect(C.pictureWhat({ kind: 'pdf', pages: 1 })).toBe('PDF, 1 page');
    expect(C.pictureWhat({ kind: 'pdf', pages: 3 })).toBe('PDF, 3 pages');
    expect(C.pictureWhat({ kind: 'image', width: 0, height: 0 })).toBe('Image');
    expect(C.pictureWhat(null)).toBe('Image');
  });
  test("a picture's notes", () => {
    expect(C.previewTexts.tooBig('pdf', 30_000_000)).toBe('PDF, 30 MB: too big to preview. Click to open it.');
    expect(C.previewTexts.tooBig('image', 5_000_000)).toBe('Image, 5 MB: too big to preview. Click to open it.');
    expect(C.previewTexts.cantShow('image', 1200)).toBe("Can't show this image (1 KB).");
    expect(C.previewTexts.cantShow('pdf', 1200)).toBe("Can't show this pdf (1 KB).");
  });
  test('lines: numbered from where they start, the line named marked', () => {
    const plan = { range: [38, 51] as [number, number], mark: 42 };
    expect(C.linesCard('~/a.ts', bytes('a\nb\n'), plan)).toEqual({ kind: 'text', display: '~/a.ts', first: 38, mark: 42, lines: ['a', 'b'] });
    expect(C.linesCard('~/a.ts', bytes('a'), { range: [1, 14], mark: null })).toEqual({ kind: 'text', display: '~/a.ts', first: 1, lines: ['a'] });
  });
  test("lines that aren't there, can't be read, or aren't text", () => {
    expect(C.linesCard('~/a', bytes(''), { range: [1, 14], mark: null })).toEqual({ kind: 'note', display: '~/a', text: 'Empty file' });
    expect(C.linesCard('~/a', bytes(''), { range: [96, 109], mark: 100 })).toEqual({ kind: 'note', display: '~/a', text: 'The file has no line 100.' });
    expect(C.linesCard('~/a', null, { range: [1, 14], mark: null })).toEqual({ kind: 'note', display: '~/a', text: "Can't read this file." });
    expect(C.linesCard('~/a', new Uint8Array([65, 0, 66]), { range: [1, 14], mark: null })).toBe('binary');
    expect(C.previewTexts.binary(2048)).toBe('Binary file, 2 KB. Click to open it.');
    expect(C.previewTexts.binary(null)).toBe('Binary file. Click to open it.');
  });
});

test("the picture's copy on this Mac is named so QuickLook knows it, and nothing else", () => {
  expect(C.pictureExtension('/u/a.JPEG', 'image')).toBe('jpeg');
  expect(C.pictureExtension('/u/a.pdf', 'pdf')).toBe('pdf');
  expect(C.pictureExtension('/u/a.p/g', 'image')).toBe('png');
  expect(C.pictureExtension('/u/a.../x', 'image')).toBe('png');
});

test("what a terminal's page asks, checked", () => {
  expect(C.previewRequest({ path: '/u/a.ts', dir: false, line: 42 })).toEqual({ path: '/u/a.ts', isDirectory: false, line: 42 });
  expect(C.previewRequest({ path: '/u/src', dir: true, line: 0 })).toEqual({ path: '/u/src', isDirectory: true, line: null });
  expect(C.previewRequest({ path: '/u/a.ts', dir: false })).toEqual({ path: '/u/a.ts', isDirectory: false, line: null });
  expect(C.previewRequest({ path: '/u/a.ts', dir: false, line: 1.5 })).toEqual({ path: '/u/a.ts', isDirectory: false, line: null });
  for (const bad of [null, 'x', { path: 'rel', dir: false }, { path: '/a', dir: 'no' }, { path: '/a\0b', dir: false }, { dir: false }]) {
    expect(C.previewRequest(bad)).toBeNull();
  }
});

describe('a card as the app\'s own page gets it', () => {
  test('each kind drawn as it comes; anything else, or a picture not from main\'s PNG, is nothing', () => {
    const cards = [
      { kind: 'note', display: 'a', text: 'Empty file' },
      { kind: 'folder', display: 'd', entries: [{ name: 'x', dir: true }], more: 0 },
      { kind: 'image', display: 'p.png', src: 'data:image/png;base64,AAAA', caption: 'Image · 1 KB' },
      { kind: 'text', display: 'f.md', first: 1, lines: ['one'] },
      { kind: 'text', display: 'f.md', first: 1, mark: 1, lines: ['one'] },
    ];
    for (const c of cards) expect(C.previewCardOf(c)).toEqual(c);
    expect([
      null, 'x', { kind: 'note', text: 'no display' }, { kind: 'video', display: 'v' },
      { kind: 'image', display: 'p', src: 'https://example.test/p.png', caption: '' },
      { kind: 'image', display: 'p', src: 'data:image/svg+xml;base64,AAAA', caption: '' },
      { kind: 'text', display: 'f', first: 1, lines: [1] },
      { kind: 'folder', display: 'd', entries: [{ name: 'x' }], more: 0 },
    ].map((x) => C.previewCardOf(x))).toEqual(new Array(8).fill(null));
  });
});
