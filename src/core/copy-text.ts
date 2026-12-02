// Copy as Plain Text: a file's text onto the clipboard, as the viewer shows it. Up to the
// viewer's own limit for text (0.2's FileViewer.textLimit), and only what is text.

import { isText } from './path-preview';

export const copyTextLimit = 8 << 20;

// Rounded up, so a file just over the limit doesn't read as at it.
const size = (n: number): string => (n >= 1 << 20 ? `${(Math.ceil((n / (1 << 20)) * 10) / 10).toFixed(1)} MB` : `${String(Math.ceil(n / 1024))} KB`);

/** Read, it was over the limit after all: it grew since its size was asked. */
export const copyTextGrew = (name: string): string =>
  `“${name}” is over ${String(copyTextLimit >> 20)} MB; Copy as Plain Text takes files up to ${String(copyTextLimit >> 20)} MB.`;

/** Before reading: why it can't be copied, or null. */
export function copyTextProblem(name: string, bytes: number, isDirectory: boolean): string | null {
  if (isDirectory) return `“${name}” is a folder.`;
  if (bytes > copyTextLimit) return `“${name}” is ${size(bytes)}; Copy as Plain Text takes files up to ${String(copyTextLimit >> 20)} MB.`;
  return null;
}

/**
 * The text to copy, or why not: bytes with a NUL aren't text. `decode` is UTF-8's decoder
 * (src/core has no TextDecoder); null when it can't decode them.
 */
export function copiedText(name: string, data: Uint8Array, decode: (b: Uint8Array) => string | null): { text: string } | { problem: string } {
  const text = isText(data) ? decode(data) : null;
  return text === null ? { problem: `“${name}” isn't text, so it can't be copied as text.` } : { text };
}
