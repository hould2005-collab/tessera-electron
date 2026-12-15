// Pictures in a conversation: what an item keeps of an image, which bytes are an image, what
// the page may ask to load and what main loads for it, and how a picture is named and opened.

import { describe, expect, test } from 'vitest';
import { codexItem } from '../../src/core/codex-events';
import { applyEvents, emptyConversation, makeItem, type Conversation, type Item, type Picture } from '../../src/core/conversation';
import { agentHTML, markdownPictures } from '../../src/core/conversation-markdown';
import { pageRequestAllowed, parseFromPage } from '../../src/core/conversation-page';
import { applyPatch, conversationPatch } from '../../src/core/conversation-patch';
import {
  dataPicture, keptData, maxPictures, parsePictureURL, pictureFile, pictureForViewer, pictureLimit, pictureName, picturePolicy, pictureSource, pictureType,
  pictureURL, pictureWhere, somePictures, urlPicture,
} from '../../src/core/conversation-pictures';
import { conversationMarkdown } from '../../src/core/conversation-text';
import { lookRuns } from '../../src/core/look-runs';

const bytes = (...b: (number | string)[]): Uint8Array =>
  Uint8Array.from(b.flatMap((x) => (typeof x === 'number' ? [x] : Array.from({ length: x.length }, (_, i) => x.charCodeAt(i)))));
const png = bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 'IHDR');
const conv = (items: Item[]): Conversation => ({ ...emptyConversation, turns: [{ id: 't1', state: 'done', items, error: null }] });

describe('an image as an item keeps it', () => {
  test('data: its type as said, without whitespace, and its size', () => {
    expect(dataPicture('image/png', 'iVBO\nRw0K\n')).toEqual({ kind: 'data', type: 'image/png', data: 'iVBORw0K', bytes: 6 });
    expect(dataPicture('image/png', 'AAA=')).toMatchObject({ bytes: 2 });
    expect(dataPicture('image/png', 'AA==')).toMatchObject({ bytes: 1 });
  });
  test('data too large to keep, or not base64, is only its size', () => {
    expect(dataPicture('image/png', 'A'.repeat(keptData + 4))).toEqual({ kind: 'data', type: 'image/png', data: '', bytes: (keptData + 4) * 3 / 4 });
    expect(dataPicture('image/png', 'not base64!')).toMatchObject({ data: '' });
    expect(keptData * 3 / 4).toBeLessThan(pictureLimit);
  });
  test("an address: base64 data as data, anything else never loaded, and not kept past what anyone reads", () => {
    expect(urlPicture('data:image/png;base64,iVBORw0K')).toEqual({ kind: 'data', type: 'image/png', data: 'iVBORw0K', bytes: 6 });
    expect(urlPicture('DATA:image/jpeg;name=a.jpg;base64,/9j/')).toMatchObject({ kind: 'data', type: 'image/jpeg', data: '/9j/' });
    expect(urlPicture('https://example.com/a.png')).toEqual({ kind: 'web', url: 'https://example.com/a.png' });
    const long = urlPicture(`https://example.com/${'a'.repeat(5000)}`);
    expect(long.kind === 'web' ? long.url.length : 0).toBe(2048);
  });
  test('an item keeps at most so many, and none is no field', () => {
    expect(somePictures([])).toEqual({});
    const many: Picture[] = Array.from({ length: 30 }, (_, i) => ({ kind: 'file', path: `/p/${String(i)}.png` }));
    expect(somePictures(many).pictures).toHaveLength(maxPictures);
  });
  test("a picture's data counts in the conversation's size: past it, the oldest items go", () => {
    const big = dataPicture('image/png', 'A'.repeat(keptData));
    const c = applyEvents(emptyConversation, Array.from({ length: 5 }, (_, n) => [
      { kind: 'turnStarted' as const, turnId: `t${String(n)}` },
      { kind: 'item' as const, turnId: `t${String(n)}`, item: makeItem(`u${String(n)}`, { kind: 'user', text: '', pictures: [big] }, 'done') },
    ]).flat());
    expect(c.dropped).toBeGreaterThan(0);
  });
});

describe("Codex's images", () => {
  test('a prompt: its files, its data, an address; its words without "[image]"', () => {
    expect(codexItem({ type: 'userMessage', id: 'u', content: [
      { type: 'text', text: 'look' }, { type: 'localImage', path: '/p/a.png' }, { type: 'image', url: 'data:image/png;base64,iVBORw0K' }, { type: 'image', url: 'https://e.com/b.png' },
    ] })).toMatchObject({ kind: 'user', text: 'look', pictures: [
      { kind: 'file', path: '/p/a.png' }, { kind: 'data', type: 'image/png', data: 'iVBORw0K', bytes: 6 }, { kind: 'web', url: 'https://e.com/b.png' },
    ] });
    expect(codexItem({ type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'a' }] })).not.toHaveProperty('pictures');
  });
  test('an image looked at, and one made: from its file, else from what it gave', () => {
    expect(codexItem({ type: 'imageView', id: 'v', path: '/p/shot.png' })).toMatchObject({ kind: 'tool', name: 'view image', detail: '/p/shot.png', pictures: [{ kind: 'file', path: '/p/shot.png' }] });
    expect(codexItem({ type: 'imageGeneration', id: 'g', status: 'completed', revisedPrompt: 'a cat', result: 'iVBORw0K', savedPath: '/p/cat.png' }))
      .toMatchObject({ kind: 'tool', name: 'image', detail: 'a cat', output: '/p/cat.png', pictures: [{ kind: 'file', path: '/p/cat.png' }] });
    expect(codexItem({ type: 'imageGeneration', id: 'g', status: 'completed', revisedPrompt: 'a cat', result: 'iVBORw0K' }))
      .toMatchObject({ pictures: [{ kind: 'data', type: 'image/png', data: 'iVBORw0K' }] });
    expect(codexItem({ type: 'imageGeneration', id: 'g', status: 'inProgress', revisedPrompt: null, result: '' })).not.toHaveProperty('pictures');
  });
  test("a tool's images, apart from the rest of what it gave", () => {
    expect(codexItem({ type: 'mcpToolCall', id: 'm', server: 'pw', tool: 'shot', status: 'completed', arguments: {}, error: null,
      result: { content: [{ type: 'text', text: 'done' }, { type: 'image', data: 'iVBORw0K', mimeType: 'image/png' }] } }))
      .toMatchObject({ output: '[{"type":"text","text":"done"}]', pictures: [{ kind: 'data', type: 'image/png', data: 'iVBORw0K' }] });
    expect(codexItem({ type: 'mcpToolCall', id: 'm', server: 'pw', tool: 'shot', status: 'completed', arguments: {}, error: null,
      result: { content: [{ type: 'image', data: 'iVBORw0K', mimeType: 'image/png' }] } })).toMatchObject({ output: '' });
    expect(codexItem({ type: 'dynamicToolCall', id: 'd', tool: 'see', status: 'completed', arguments: {}, contentItems: [{ type: 'inputImage', imageUrl: 'data:image/jpeg;base64,/9j/' }] }))
      .toMatchObject({ output: '', pictures: [{ kind: 'data', type: 'image/jpeg', data: '/9j/' }] });
    expect(codexItem({ type: 'dynamicToolCall', id: 'd', tool: 'see', status: 'completed', arguments: {}, contentItems: [{ type: 'inputText', text: 'x' }] }))
      .not.toHaveProperty('pictures');
  });
});

describe('a row of pictures in its turn', () => {
  test('a tool with pictures is never folded into a run of reads', () => {
    const read = (id: string, pictures?: Picture[]) => makeItem(id, { kind: 'tool', name: id, detail: '', output: '', looks: [{ kind: 'read', name: `/${id}` }], ...(pictures ? { pictures } : {}) }, 'done');
    const parts = lookRuns([read('a'), read('b', [{ kind: 'file', path: '/b.png' }]), read('c'), read('d')]);
    expect(parts.map((p) => (p.kind === 'item' ? p.item.id : p.items.map((i) => i.id).join('+')))).toEqual(['a', 'b', 'c+d']);
  });
  test('pictures changed: the item goes to the page whole', () => {
    const at = (pictures?: Picture[], text = 'a') => applyEvents(emptyConversation, [
      { kind: 'turnStarted', turnId: 't' }, { kind: 'item', turnId: 't', item: makeItem('u', { kind: 'user', text, ...(pictures ? { pictures } : {}) }, 'done') },
    ]);
    const before = at(undefined);
    const after = at([{ kind: 'file', path: '/a.png' }], 'ab');
    const patch = conversationPatch(before, after);
    expect(JSON.stringify(patch)).toContain('"kind":"whole"');
    expect(applyPatch(before, structuredClone(patch))).toEqual(after);
  });
  test('in Markdown: a line for each, a file by its path', () => {
    const c = conv([
      makeItem('u', { kind: 'user', text: 'look', pictures: [{ kind: 'file', path: '/p/a.png' }, dataPicture('image/png', 'iVBORw0K')] }, 'done'),
      makeItem('v', { kind: 'tool', name: 'view image', detail: '/p/b.png', output: '', pictures: [{ kind: 'web', url: 'https://e.com/c.png' }] }, 'done'),
    ]);
    const md = conversationMarkdown(c, 'codex');
    expect(md).toContain('*Image:* `/p/a.png`');
    expect(md).toContain('*Image:* `Image (PNG, 6 bytes)`');
    expect(md).toContain('*Image:* `https://e.com/c.png`');
  });
});

describe('which bytes are an image', () => {
  test('by their first bytes, whatever the name', () => {
    expect(pictureType(png)).toBe('image/png');
    expect(pictureType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect([pictureType(bytes('GIF87a')), pictureType(bytes('GIF89a'))]).toEqual(['image/gif', 'image/gif']);
    expect(pictureType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp');
    expect(pictureType(bytes(0, 0, 0, 0x1c, 'ftypavif'))).toBe('image/avif');
    expect(pictureType(bytes('BM', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0, 0, 0))).toBe('image/bmp');
    expect(pictureType(bytes(0, 0, 1, 0, 1, 0))).toBe('image/x-icon');
  });
  test('an SVG after a byte-order mark, a declaration, comments and a doctype', () => {
    expect(pictureType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml');
    expect(pictureType(bytes(0xef, 0xbb, 0xbf, '<?xml version="1.0"?>\n<!-- made -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg>'))).toBe('image/svg+xml');
  });
  test('anything else is not', () => {
    for (const b of [bytes(), bytes('hello'), bytes('%PDF-1.7'), bytes('<html><svg></svg></html>'), bytes('<svgx>'), bytes('BM is a word'), bytes(0, 0, 1, 0, 0, 0), bytes(0x89, 'PNX')]) {
      expect(pictureType(b)).toBeNull();
    }
  });
  test('a file is read only when named as an image', () => {
    expect(['/p/a.png', '/p/A.JPG', 'b.jpeg', 'c.gif', 'd.webp', 'e.svg', 'f.avif', 'g.bmp', 'h.ico'].map(pictureFile)).toEqual(Array<boolean>(9).fill(true));
    expect(['/p/a.txt', '/p/png', '/p/a.png/', '/etc/passwd', '/p/.png.txt', '/p/a.html'].map(pictureFile)).toEqual([false, false, true, false, false, false]);
  });
});

describe('what the page may load', () => {
  test("a picture's address names its place, never a path", () => {
    const n = { tab: 'h\n~/a b\n1', turn: 't&1', item: 'i=2', which: { n: 3 } };
    const src = { tab: 'h', turn: 't', item: 'i', which: { src: '../shots/a b#.png' } };
    for (const p of [n, src]) {
      const url = pictureURL(p);
      expect(url.startsWith('zmimage://picture/?tab=')).toBe(true);
      expect(parsePictureURL(url)).toEqual(p);
    }
    for (const url of [
      'zmimage://picture/?tab=a&turn=b&item=c', 'zmimage://picture/?tab=a&turn=b&item=c&n=1&src=x', 'zmimage://picture/?tab=a&turn=b&item=c&n=-1',
      'zmimage://picture/?tab=a&item=c&n=1', 'zmpreview://picture/?tab=a&turn=b&item=c&n=1', 'zmimage://picture/?tab=%&turn=b&item=c&n=1',
    ]) expect(parsePictureURL(url)).toBeNull();
  });
  test('only as an image', () => {
    const url = pictureURL({ tab: 'a', turn: 'b', item: 'c', which: { n: 0 } });
    const dir = { dir: '/App/out/renderer' };
    expect(['image', 'mainFrame', 'subFrame', 'script', 'xhr'].map((t) => pageRequestAllowed(url, dir, t))).toEqual([true, false, false, false, false]);
    expect(pageRequestAllowed('https://example.com/a.png', dir, 'image')).toBe(false);
  });
  test('served as an image, and as nothing that could run', () => {
    expect(picturePolicy).toBe('sandbox');
  });
  test('a click asks by place: the nth, or the image of the text at an address, never both', () => {
    expect(parseFromPage({ kind: 'picture', tab: 'a', turn: 'b', item: 'c', n: 2, src: null })).toEqual({ kind: 'picture', tab: 'a', turn: 'b', item: 'c', n: 2, src: null });
    expect(parseFromPage({ kind: 'picture', tab: 'a', turn: 'b', item: 'c', n: null, src: 'x.png' })).toEqual({ kind: 'picture', tab: 'a', turn: 'b', item: 'c', n: null, src: 'x.png' });
    for (const [n, src] of [[null, null], [1, 'x.png'], [-1, null], [1.5, null], ['1', null], [null, 3], [undefined, 'x.png']]) {
      expect(parseFromPage({ kind: 'picture', tab: 'a', turn: 'b', item: 'c', n, src })).toBeNull();
    }
  });
});

describe('what main loads for a picture', () => {
  const folder = '/home/me/p', home = '/home/me';
  const text = 'See ![a](shots/a.png), ![b](<my shot.png>), ![c](~/c.png), ![t](notes.txt), ![w](https://e.com/w.png) and `![x](x.png)`.';
  const c = conv([
    makeItem('u', { kind: 'user', text: '![u](u.png)', pictures: [{ kind: 'file', path: '/p/a.png' }, dataPicture('image/png', 'iVBORw0K'), { kind: 'web', url: 'https://e.com/a.png' }] }, 'done'),
    makeItem('v', { kind: 'tool', name: 'view image', detail: '', output: '', pictures: [{ kind: 'file', path: '/p/notes.txt' }, dataPicture('image/png', 'A'.repeat(keptData + 4))] }, 'done'),
    makeItem('a', { kind: 'agent', text }, 'done'),
  ]);
  const at = (item: string, which: { n: number } | { src: string }) => pictureSource(c, { turn: 't1', item, which }, folder, home);
  test("an item's own: a file named as an image, or data it kept", () => {
    expect(at('u', { n: 0 })).toEqual({ kind: 'file', path: '/p/a.png' });
    expect(at('u', { n: 1 })).toEqual({ kind: 'data', data: 'iVBORw0K' });
  });
  test('none for an address, data not kept, a file not named as an image, or a place not there', () => {
    expect([at('u', { n: 2 }), at('u', { n: 3 }), at('v', { n: 0 }), at('v', { n: 1 }), at('a', { n: 0 }), at('x', { n: 0 })]).toEqual([null, null, null, null, null, null]);
    expect(pictureSource(c, { turn: 'tx', item: 'u', which: { n: 0 } }, folder, home)).toBeNull();
  });
  test("an image of the agent's text: a file, in the tab's folder and nowhere else", () => {
    expect(markdownPictures(text)).toEqual(['shots/a.png', 'my%20shot.png', '~/c.png', 'notes.txt', 'https://e.com/w.png']);
    expect(at('a', { src: 'shots/a.png' })).toEqual({ kind: 'file', path: '/home/me/p/shots/a.png', within: folder });
    expect(at('a', { src: 'my%20shot.png' })).toEqual({ kind: 'file', path: '/home/me/p/my shot.png', within: folder });
    // Home, but outside the tab's folder: not read.
    expect(at('a', { src: '~/c.png' })).toBeNull();
    const outside = conv([makeItem('a', { kind: 'agent', text: '![x](/Users/me/Documents/x.png) ![y](../y.png) ![z](/net/host/z.png) ![p](/home/me/p2/p.png)' }, 'done')]);
    for (const src of ['/Users/me/Documents/x.png', '../y.png', '/net/host/z.png', '/home/me/p2/p.png']) {
      expect(pictureSource(outside, { turn: 't1', item: 'a', which: { src } }, folder, home), src).toBeNull();
    }
  });
  test('only one that is in its text: never a path of the page\'s own', () => {
    expect([at('a', { src: 'x.png' }), at('a', { src: '/etc/passwd' }), at('a', { src: 'notes.txt' }), at('a', { src: 'https://e.com/w.png' }), at('u', { src: 'u.png' })])
      .toEqual([null, null, null, null, null]);
  });
});

describe("the agent's images, drawn", () => {
  const picture = (src: string) => pictureURL({ tab: 'h', turn: 't', item: 'a', which: { src } });
  test("a file's, from the app's address for it, as it comes into view", () => {
    const html = agentHTML('![a shot](shots/a.png "t")', undefined, { picture });
    expect(html).toBe(`<p><img class="c-md-picture" src="${picture('shots/a.png').replaceAll('&', '&amp;')}" alt="a shot" title="shots/a.png" data-src="shots/a.png" loading="lazy"></p>\n`);
  });
  test("a web address's, or data's, is its words: never loaded", () => {
    const html = agentHTML('![w](https://e.com/w.png) ![d](data:image/png;base64,iVBORw0K) ![m](mailto:a@b.c)', undefined, { picture });
    expect(html).not.toContain('<img');
    expect(html).toContain('<span class="c-image" title="https://e.com/w.png">[image: w]</span>');
  });
  test('without the app\'s address, every image is its words', () => {
    expect(agentHTML('![a](a.png)')).toBe('<p><span class="c-image" title="a.png">[image: a]</span></p>\n');
  });
  test("an image's words can't end its attributes", () => {
    const html = agentHTML('![a" onerror="x](a.png)', undefined, { picture });
    expect(html).toContain('alt="a&quot; onerror=&quot;x"');
    expect(html).not.toContain('" onerror');
  });
});

describe('how a picture is named and opened', () => {
  test('a file by its name, an address as it is, data by what it is and its size', () => {
    expect(pictureName({ kind: 'file', path: '/p/shots/a.png' })).toBe('a.png');
    expect(pictureName({ kind: 'web', url: 'https://e.com/a.png' })).toBe('https://e.com/a.png');
    expect(pictureName({ kind: 'data', type: 'image/jpeg', data: 'x', bytes: 240_000 })).toBe('Image (JPEG, 240 KB)');
    expect(pictureName({ kind: 'data', type: 'image/svg+xml', data: 'x', bytes: 2 })).toBe('Image (SVG, 2 bytes)');
    expect(pictureName({ kind: 'data', type: '<b>not a type</b>', data: 'x', bytes: 1 })).toBe('Image (image, 1 byte)');
    expect(pictureName({ kind: 'data', type: 'image/png', data: '', bytes: 30_000_000 })).toBe('Image too large to keep (30 MB)');
    expect(pictureWhere({ kind: 'file', path: '/p/shots/a.png' })).toBe('/p/shots/a.png');
  });
  test('data in the viewer: a file of its type, an SVG in a page that draws it as an image', () => {
    expect(pictureForViewer('image/png', png)).toEqual({ name: 'image.png', body: png });
    expect(pictureForViewer('image/jpeg', png).name).toBe('image.jpg');
    const svg = pictureForViewer('image/svg+xml', bytes('<svg><script>alert(1)</script></svg>'));
    expect(svg.name).toBe('preview.html');
    expect(String(svg.body)).not.toContain('<script');
  });
});
