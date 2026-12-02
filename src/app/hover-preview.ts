// A hover preview of a path in a terminal (0.2's `HostRuntime.preview`): fetched from the
// terminal's own host, within path-preview.ts' limits. Pictures are made small on this Mac
// (`Platform.thumbnail`). What to fetch and the card are src/core/hover-preview.ts'.

import * as C from '../core/hover-preview';
import type { Entry } from '../core/path-preview';
import { base64Encode } from '../core/utf8';
import type { FileInfo } from '../core/viewer';
import type { Platform } from './platform';

/** What a preview needs of a host (`Host`). */
export interface PreviewHost {
  readonly isLocal: boolean;
  readonly home: string;
  fileInfo(path: string): Promise<FileInfo | null>;
  readFile(path: string, limit: number): Promise<Uint8Array | null>;
  listFolder(path: string): Promise<Entry[] | null>;
  /** Lines `range` of a text file, within path-preview.ts' limit; null when it couldn't be read. */
  readLines(path: string, range: [number, number]): Promise<Uint8Array | null>;
}

export async function hoverPreview(h: PreviewHost, thumbnail: Platform['thumbnail'], path: string, isDirectory: boolean, line: number | null): Promise<C.PreviewCard> {
  const display = C.shownPath(path, h.home);
  const note = (text: string): C.PreviewCard => ({ kind: 'note', display, text });
  const plan = C.previewPlan(path, isDirectory, h.isLocal, line);
  switch (plan.kind) {
    case 'note': return note(plan.text);
    case 'folder': return C.folderCard(display, await h.listFolder(path));
    case 'picture': {
      const info = await h.fileInfo(path);
      if (info === null) return note(C.previewTexts.unreadable);
      if (info.size > plan.limit) return note(C.previewTexts.tooBig(plan.picture, info.size));
      const data = await h.readFile(path, plan.limit);
      if (data === null) return note(C.previewTexts.unreadable);
      const pic = await thumbnail(data, plan.picture, C.pictureExtension(path, plan.picture)).catch(() => null);
      if (pic === null) return note(C.previewTexts.cantShow(plan.picture, info.size));
      return C.pictureCard(display, base64Encode(pic.png), C.pictureWhat(pic.what), info.size);
    }
    case 'lines': {
      const card = C.linesCard(display, await h.readLines(path, plan.range), plan);
      if (card !== 'binary') return card;
      return note(C.previewTexts.binary((await h.fileInfo(path))?.size ?? null));
    }
  }
}
