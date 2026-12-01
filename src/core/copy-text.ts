// Copy as Plain Text: a file's text, as it is on disk, onto the clipboard. Up to the viewer's
// own limit for text (0.2's FileViewer.textLimit), and only what is text.

import { isText } from './path-preview';

export const copyTextLimit = 8 << 20;

const size = (n: number): string => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${String(Math.ceil(n / 1024))} KB`);

/** Before reading: why it can't be copied, or null. */
export function copyTextProblem(name: string, bytes: number, isDirectory: boolean): string | null {
  if (isDirectory) return `“${name}” is a folder.`;
  if (bytes > copyTextLimit) return `“${name}” is ${size(bytes)}; Copy as Plain Text takes files up to ${String(copyTextLimit >> 20)} MB.`;
  return null;
}

/**
 * The text to copy, or why not: bytes with a NUL, or that aren't UTF-8, aren't copied as text.
 * `strict` decodes UTF-8 or answers null (TextDecoder's `fatal`, which src/core hasn't).
 */
export function copiedText(name: string, data: Uint8Array, strict: (b: Uint8Array) => string | null): { text: string } | { problem: string } {
  const text = isText(data) ? strict(data) : null;
  return text === null ? { problem: `“${name}” isn't text, so it can't be copied as text.` } : { text };
}
