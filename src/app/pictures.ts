// What a picture in a hover preview is, through JXA (osascript), as 0.2 read it with ImageIO and
// PDFKit: an image's pixels, a PDF's pages. The picture itself is Electron's (QuickLook's)
// thumbnail, made in main.

import type { Picture, PictureWhat } from '../core/hover-preview';
import { jxa } from './jxa';

const whatScript = `ObjC.import('AppKit');
ObjC.import('PDFKit');
function run(argv) {
  const [kind, path] = argv;
  if (kind === 'pdf') {
    const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
    // A locked or empty one has no first page to show (0.2 needed page 0).
    return d.isNil() || d.isLocked || d.pageCount < 1 ? '' : JSON.stringify({ kind: 'pdf', pages: Number(d.pageCount) });
  }
  const rep = $.NSImageRep.imageRepWithContentsOfFile(path);
  return rep.isNil() ? '' : JSON.stringify({ kind: 'image', width: Number(rep.pixelsWide), height: Number(rep.pixelsHigh) });
}`;

/** An image's pixels or a PDF's pages; null when it can't be read as one. */
export async function pictureWhat(kind: Picture, path: string): Promise<PictureWhat | null> {
  const out = await jxa(whatScript, [kind, path]).catch(() => '');
  try {
    const v = JSON.parse(out) as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const o = v as Record<string, unknown>;
    if (kind === 'pdf' && o.kind === 'pdf' && typeof o.pages === 'number') return { kind: 'pdf', pages: o.pages };
    if (kind === 'image' && o.kind === 'image' && typeof o.width === 'number' && typeof o.height === 'number') return { kind: 'image', width: o.width, height: o.height };
    return null;
  } catch {
    return null;
  }
}
