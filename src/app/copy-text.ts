// Copy as Plain Text, from the file's own host: its size is asked first, so a big file is never
// fetched, then its bytes, which must be text.

import { copiedText, copyTextGrew, copyTextLimit, copyTextProblem } from '../core/copy-text';
import { lastPathComponent } from '../core/ns-path';
import { couldNotRead } from '../core/transfer-list';

export interface CopyTextHost {
  name: string;
  fileInfo(path: string): Promise<{ isDirectory: boolean; size: number } | null>;
  readFile(path: string, limit: number): Promise<Uint8Array | null>;
}

// As the viewer decodes text: a byte that isn't UTF-8 becomes U+FFFD, and a BOM is left out,
// as it has no place on the clipboard.
const utf8 = new TextDecoder();

/** The file's text, or what to say instead. */
export async function plainText(h: CopyTextHost, path: string): Promise<{ text: string } | { problem: string }> {
  const name = lastPathComponent(path) || path;
  const info = await h.fileInfo(path);
  if (info === null) return { problem: couldNotRead(name, h.name) };
  const before = copyTextProblem(name, info.size, info.isDirectory);
  if (before !== null) return { problem: before };
  // One byte over the limit: a file that grew since is refused, not cut short.
  const data = await h.readFile(path, copyTextLimit + 1);
  if (data === null) return { problem: couldNotRead(name, h.name) };
  if (data.length > copyTextLimit) return { problem: copyTextGrew(name) };
  return copiedText(name, data, (b) => utf8.decode(b));
}
