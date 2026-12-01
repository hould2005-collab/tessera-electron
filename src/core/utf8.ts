// UTF-8 for src/core, which has no TextEncoder or TextDecoder (they are DOM and Node globals).

/** `String(decoding: bytes, as: UTF8.self)`: each ill-formed piece becomes one U+FFFD. */
export function utf8Decode(b: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < b.length) {
    const c = b[i] ?? 0;
    if (c < 0x80) { out += String.fromCharCode(c); i++; continue; }
    let need: number, cp: number, lo = 0x80, hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) { need = 1; cp = c & 0x1f; }
    else if (c >= 0xe0 && c <= 0xef) { need = 2; cp = c & 0x0f; if (c === 0xe0) lo = 0xa0; if (c === 0xed) hi = 0x9f; }
    else if (c >= 0xf0 && c <= 0xf4) { need = 3; cp = c & 0x07; if (c === 0xf0) lo = 0x90; if (c === 0xf4) hi = 0x8f; }
    else { out += '�'; i++; continue; }
    let j = i + 1;
    let ok = true;
    for (let k = 0; k < need; k++, j++) {
      const d = b[j];
      if (d === undefined || d < lo || d > hi) { ok = false; break; }
      cp = (cp << 6) | (d & 0x3f);
      lo = 0x80; hi = 0xbf;
    }
    if (!ok) { out += '�'; i = j; continue; }
    out += String.fromCodePoint(cp);
    i = j;
  }
  return out;
}

/** `Data(s.utf8)`. A lone surrogate (which a Swift string can't hold) becomes U+FFFD. */
export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    let cp = ch.codePointAt(0) ?? 0xfffd;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return Uint8Array.from(out);
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** `Data.base64EncodedString()`: padded, no line breaks. */
export function base64Encode(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = ((b[i] ?? 0) << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    const left = b.length - i;
    out += (alphabet[(n >> 18) & 63] ?? '') + (alphabet[(n >> 12) & 63] ?? '')
      + (left > 1 ? alphabet[(n >> 6) & 63] ?? '' : '=') + (left > 2 ? alphabet[n & 63] ?? '' : '=');
  }
  return out;
}

/** `Data(base64Encoded:)`: padded, no line breaks or other characters; null when it isn't. */
export function base64Decode(s: string): Uint8Array | null {
  if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => alphabet.indexOf(s[i + k] ?? '='));
    if (v.slice(0, 2).some((x) => x < 0) || (v[2] === -1 && v[3] !== -1)) return null;
    const n = ((v[0] ?? 0) << 18) | ((v[1] ?? 0) << 12) | (Math.max(v[2] ?? 0, 0) << 6) | Math.max(v[3] ?? 0, 0);
    out.push((n >> 16) & 255);
    if ((v[2] ?? -1) >= 0) out.push((n >> 8) & 255);
    if ((v[3] ?? -1) >= 0) out.push(n & 255);
  }
  return Uint8Array.from(out);
}
