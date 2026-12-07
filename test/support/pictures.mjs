// PNGs made here, for the fake Codex's pictures and the tests' own servers: each looks like
// something, in a colour of its own, so a screenshot shows which is which.

import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function chunk(type, data) {
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(8 + typed.length);
  out.writeUInt32BE(data.length, 0);
  typed.copy(out, 4);
  out.writeUInt32BE(crc32(typed), 4 + typed.length);
  return out;
}

/** A PNG of w×h, each pixel's [r, g, b] from `at(x, y)`. */
export function png(w, h, at) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8 bits a sample, RGB
  ihdr[9] = 2;
  const row = w * 3 + 1;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y).map(Math.round), y * row + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A screenshot: a window on a blue sky. */
export const shotPNG = () => png(240, 150, (x, y) => (x > 30 && x < 210 && y > 30 && y < 120 ? (y < 46 ? [70, 80, 100] : [245, 246, 250]) : [60 + y / 2, 120 + y / 3, 210]));
/** A picture made: an orange sun on a dark sky. */
export const madePNG = () => png(160, 160, (x, y) => ((x - 80) ** 2 + (y - 80) ** 2 < 55 ** 2 ? [240, 140, 40] : [30, 35, 60]));
/** An image attached as data: green squares. */
export const attachedPNG = () => png(96, 96, (x, y) => ((Math.floor(x / 16) + Math.floor(y / 16)) % 2 === 0 ? [60, 170, 90] : [235, 245, 235]));
/** A tool's screenshot: purple. */
export const screenshotPNG = () => png(240, 135, (x, y) => [120 + x / 4, 60 + y / 3, 190]);
