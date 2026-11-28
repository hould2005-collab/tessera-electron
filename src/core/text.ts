// What Swift's String does that JavaScript's doesn't, for code ported from 0.2. Swift compares
// strings by canonical equivalence and counts Characters (graphemes); JS compares code units.

const newline = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;

/** `text.split(whereSeparator: \.isNewline)`: lines, with empty ones left out. */
export function lines(text: string): string[] {
  return text.split(newline).filter((l) => l !== '');
}

/** Character.isNewline */
export function isNewline(c: string): boolean {
  return c === '\r\n' || /^[\n\v\f\r\u0085\u2028\u2029]$/.test(c);
}

/** trimmingCharacters(in: .whitespaces): Zs and tab. */
export function trimWhitespace(s: string): string {
  return s.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, '');
}

/** trimmingCharacters(in: .whitespacesAndNewlines) */
export function trimWhitespaceAndNewlines(s: string): string {
  return s.replace(/^[\p{Zs}\t\n\v\f\r\u0085\u2028\u2029]+|[\p{Zs}\t\n\v\f\r\u0085\u2028\u2029]+$/gu, '');
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** A string's Characters, as Swift counts them. */
export function graphemes(s: string): string[] {
  return Array.from(segmenter.segment(s), (x) => x.segment);
}

/** `a == b` in Swift: canonical equivalence. */
export function same(a: string, b: string): boolean {
  return a === b || a.normalize('NFC') === b.normalize('NFC');
}

/** `s.hasPrefix(p)` in Swift. */
export function hasPrefix(s: string, p: string): boolean {
  return s.startsWith(p) || s.normalize('NFC').startsWith(p.normalize('NFC'));
}

/** `s.hasSuffix(p)` in Swift. */
export function hasSuffix(s: string, p: string): boolean {
  return s.endsWith(p) || s.normalize('NFC').endsWith(p.normalize('NFC'));
}

/** `s.dropFirst(n)`: without the first n Characters. */
export function dropFirst(s: string, n: number): string {
  return n <= 0 ? s : graphemes(s).slice(n).join('');
}

/** `s.count` */
export function count(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}
