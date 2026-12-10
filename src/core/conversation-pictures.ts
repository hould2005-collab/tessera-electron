// Pictures in a conversation, drawn as thumbnails where they were attached, looked at or made
// (`Picture`, conversation.ts), and an agent's Markdown images of files: what each item holds,
// what may be loaded, and from where.
//
// The page names a picture by its place (the tab, turn and item, and which of the item's
// pictures, or which image of the agent's text by its address), never by a path: main finds
// it in its own copy of the conversation (`pictureSource`) and loads a file through the
// conversation's host, as the viewer reads files. Only image files are read (by their name),
// and only images are drawn (by their bytes, `pictureType`), up to `pictureLimit`. A web address
// is never loaded: that would tell its server the conversation is open, and could carry what
// the address holds away.

import { byteCount } from './byte-count';
import type { Conversation, Picture } from './conversation';
import { markdownPictures } from './conversation-markdown';
import { conversationLink, pictureScheme } from './conversation-page';
import { place, queryFields, snippetFile } from './conversation-preview';
import { lastPathComponent, pathExtension } from './ns-path';
import { lowercased } from './text';
import { utf8Decode } from './utf8';

/** The most bytes a picture is drawn from, a file's or data's. */
export const pictureLimit = 20 * 1024 * 1024;
/**
 * The most of a picture's data (base64) an item keeps, as the conversation keeps an item's text
 * (`maxText`): it counts in the conversation's 16 MB. Past it, the picture is named, with its size.
 */
export const keptData = 4 * 1024 * 1024;
/** The most pictures an item keeps. */
export const maxPictures = 20;
/** The longest web address kept to show: no address a person reads is longer. */
const maxAddress = 2048;

/** The bytes base64 of this length holds. */
const decodedBytes = (b64: string): number => {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
};

/** Data as an item keeps it: whitespace left out, and nothing past `keptData` or `pictureLimit`, only its size. */
export function dataPicture(type: string, base64: string): Picture {
  const data = /\s/.test(base64) ? base64.replace(/\s+/g, '') : base64;
  const bytes = decodedBytes(data);
  const kept = data.length <= keptData && bytes <= pictureLimit && /^[A-Za-z0-9+/]*={0,2}$/.test(data);
  return { kind: 'data', type: type.slice(0, 100), data: kept ? data : '', bytes };
}

/**
 * An image's address as an agent sends it (Codex's `image` input, a tool's `imageUrl`): base64
 * data as data, anything else an address never loaded.
 */
export function urlPicture(url: string): Picture {
  const m = /^data:([^;,]*)(?:;[^;,]*)*;base64,/i.exec(url);
  if (m !== null) return dataPicture(m[1] ?? '', url.slice(m[0].length));
  return { kind: 'web', url: url.length > maxAddress ? `${url.slice(0, maxAddress - 1)}…` : url };
}

/** An item's pictures, at most `maxPictures`: none is no field at all, as items had before. */
export const somePictures = (pictures: readonly Picture[]): { pictures?: Picture[] } =>
  (pictures.length === 0 ? {} : { pictures: pictures.slice(0, maxPictures) });

const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'svg']);

/** A file read as a picture is named as an image: its bytes are checked too, once read. */
export const pictureFile = (path: string): boolean => imageExtensions.has(lowercased(pathExtension(lastPathComponent(path))));

const startsWith = (b: Uint8Array, at: number, bytes: readonly number[]): boolean => bytes.every((x, i) => b[at + i] === x);
const ascii = (s: string): number[] => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));

/** An SVG's start: after a byte-order mark, an XML declaration, comments and a doctype, `<svg`. */
function svgStart(b: Uint8Array): boolean {
  let s = '';
  for (let i = 0; i < Math.min(b.length, 4096); i++) s += String.fromCharCode(b[i] ?? 0);
  s = s.replace(/^ï»¿/, '');
  for (;;) {
    const before = s;
    s = s.replace(/^\s+/, '').replace(/^<\?xml[^>]*\?>/, '').replace(/^<!--[^]*?-->/, '').replace(/^<!DOCTYPE[^>]*>/i, '');
    if (s === before) break;
  }
  return /^<svg[\s>/]/.test(s);
}

/** What an image is, read from its first bytes; null when they aren't an image the page draws. */
export function pictureType(b: Uint8Array): string | null {
  if (startsWith(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, 0, ascii('GIF87a')) || startsWith(b, 0, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(b, 0, ascii('RIFF')) && startsWith(b, 8, ascii('WEBP'))) return 'image/webp';
  if (startsWith(b, 4, ascii('ftypavif')) || startsWith(b, 4, ascii('ftypavis'))) return 'image/avif';
  // A BMP's header size, after its file header, is one of the known ones.
  if (startsWith(b, 0, ascii('BM')) && [12, 40, 52, 56, 64, 108, 124].includes((b[14] ?? 0) | ((b[15] ?? 0) << 8)) && b[16] === 0 && b[17] === 0) return 'image/bmp';
  if (startsWith(b, 0, [0, 0, 1, 0]) && (b[4] ?? 0) + ((b[5] ?? 0) << 8) > 0) return 'image/x-icon';
  return svgStart(b) ? 'image/svg+xml' : null;
}

export { pictureScheme };

/**
 * The policy a picture is served with, as the viewer serves one: an image draws as an image only
 * (an SVG's styles kept), and opened as a page some other way it could run nothing.
 */
export const picturePolicy = 'sandbox';

/** Which picture of an item: its own `n`th, or the image of the agent's text at this address. */
export type PictureWhich = { n: number } | { src: string };
export interface PicturePlace { tab: string; turn: string; item: string; which: PictureWhich }

const picturePrefix = `${pictureScheme}://picture/?`;

const enc = (fields: Record<string, string>): string => Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

/** Where the page loads a picture from: its place, never its path. */
export function pictureURL(p: PicturePlace): string {
  const fields: Record<string, string> = { tab: p.tab, turn: p.turn, item: p.item };
  if ('n' in p.which) fields.n = String(p.which.n); else fields.src = p.which.src;
  return picturePrefix + enc(fields);
}

export function parsePictureURL(url: string): PicturePlace | null {
  const f = queryFields(url, picturePrefix);
  const tab = f?.get('tab'), turn = f?.get('turn'), item = f?.get('item');
  if (f === null || tab === undefined || turn === undefined || item === undefined) return null;
  const n = place(f.get('n')), src = f.get('src');
  if ((n === null) === (src === undefined)) return null;
  return { tab, turn, item, which: n !== null ? { n } : { src: src ?? '' } };
}

/**
 * What main loads for a picture: a file of the tab's host, or data (base64). `within`: a file
 * read only if it is in that folder once symlinks are followed (an agent's Markdown image).
 */
export type PictureSource = { kind: 'file'; path: string; within?: string } | { kind: 'data'; data: string };

const inFolder = (path: string, folder: string): boolean => {
  const root = folder.replace(/\/+$/, '');
  return root !== '' && path.startsWith(`${root}/`) && !path.split('/').includes('..');
};

/**
 * The picture at a place in the conversation, for main to load; null when there is none there to
 * load: no such item or picture, an address in the agent's text that isn't one of its images
 * (the page asking for a path of its own), a web address, data too large to keep, a file not
 * named as an image. A file in the agent's text is taken in the tab's folder (`folder`, whole),
 * and only there.
 */
export function pictureSource(c: Conversation, p: Omit<PicturePlace, 'tab'>, folder: string, home: string): PictureSource | null {
  const item = c.turns.find((t) => t.id === p.turn)?.items.find((i) => i.id === p.item);
  if (item === undefined) return null;
  if ('src' in p.which) {
    if (item.kind !== 'agent' || !markdownPictures(item.text).includes(p.which.src)) return null;
    const to = conversationLink(p.which.src, folder, home);
    // Only a file in the tab's folder: a message, which anyone may have written, makes the app
    // read nothing else of the host (a folder macOS asks about, a network mount, a device).
    if (to?.kind !== 'file' || !inFolder(to.path, folder)) return null;
    // By its text it is in the folder; a symlink there may still lead out of it.
    return pictureFile(to.path) ? { kind: 'file', path: to.path, within: folder } : null;
  }
  const picture: Picture | undefined = item.kind === 'user' || item.kind === 'tool' ? item.pictures?.[p.which.n] : undefined;
  switch (picture?.kind) {
    case 'file': return pictureFile(picture.path) ? { kind: 'file', path: picture.path } : null;
    case 'data': return picture.data === '' ? null : { kind: 'data', data: picture.data };
    default: return null;
  }
}

const typeWord = (type: string): string => {
  const sub = lowercased(type).replace(/^image\//, '').replace(/^x-/, '').replace(/\+xml$/, '');
  return sub === 'jpeg' ? 'JPEG' : /^[a-z0-9.-]{1,10}$/.test(sub) ? sub.toUpperCase() : 'image';
};

/** A picture's name, as the page shows it while it loads, where it can't be, and on hover. */
export function pictureName(p: Picture): string {
  switch (p.kind) {
    case 'file': return lastPathComponent(p.path) || p.path;
    case 'web': return p.url;
    case 'data': {
      const size = byteCount(p.bytes);
      return p.data === '' ? `Image too large to keep (${size})` : `Image (${typeWord(p.type)}, ${size})`;
    }
  }
}

/** Where a picture is, for its tooltip: a file's path, a web address. */
export const pictureWhere = (p: Picture): string => (p.kind === 'file' ? p.path : p.kind === 'web' ? p.url : pictureName(p));

const extensions: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
};

/**
 * A picture that came as data, as the file the viewer opens it from (its type read from its
 * bytes): named for its type; an SVG in a page that draws it as an image (`snippetFile`), since
 * the viewer shows an .svg file's code.
 */
export function pictureForViewer(type: string, bytes: Uint8Array): { name: string; body: string | Uint8Array } {
  if (type === 'image/svg+xml') return snippetFile('svg', utf8Decode(bytes));
  return { name: `image.${extensions[type] ?? 'png'}`, body: bytes };
}
