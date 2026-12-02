// The Mac's pasteboard beyond plain text, through JXA (osascript), which Electron's clipboard
// can't do: the files Finder copied, a picture, and (for Copy “name”) files put there to paste
// in Finder. A pasteboard name of its own keeps tests off the person's clipboard.

import { pastedImageName, pasteSource } from '../core/transfer-list';
import type { PasteItem } from '../host/transfers';
import { jxa } from './jxa';

const readScript = `ObjC.import('AppKit');
function run(argv) {
  const name = argv[0] || '';
  const pb = name === '' ? $.NSPasteboard.generalPasteboard : $.NSPasteboard.pasteboardWithName(name);
  const urls = pb.readObjectsForClassesOptions($([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true }));
  const files = [];
  if (urls && !urls.isNil()) for (let i = 0; i < urls.count; i++) files.push(ObjC.unwrap(urls.objectAtIndex(i).path));
  if (files.length > 0) return JSON.stringify({ files });
  const types = ObjC.deepUnwrap(pb.types) || [];
  if (types.includes('public.utf8-plain-text')) return JSON.stringify({ text: true });
  for (const [t, ext] of [['public.png', 'png'], ['public.jpeg', 'jpg'], ['public.heic', 'heic'], ['com.compuserve.gif', 'gif']]) {
    if (!types.includes(t)) continue;
    const d = pb.dataForType(t);
    if (d && !d.isNil()) return JSON.stringify({ image: { ext, base64: ObjC.unwrap(d.base64EncodedStringWithOptions(0)) } });
  }
  if (types.includes('public.tiff')) {
    const rep = $.NSBitmapImageRep.imageRepWithData(pb.dataForType('public.tiff'));
    if (rep && !rep.isNil()) {
      const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
      return JSON.stringify({ image: { ext: 'png', base64: ObjC.unwrap(png.base64EncodedStringWithOptions(0)) } });
    }
  }
  return JSON.stringify({ none: true });
}`;

// 0.2's MacFiles.put: the file's URL and its name, and a picture's data (as PNG when it is
// one, and as TIFF) so apps that take pictures paste the picture.
const putItemScript = `ObjC.import('AppKit');
function run(argv) {
  const [name, path, dir, picture, png] = argv;
  const pb = name === '' ? $.NSPasteboard.generalPasteboard : $.NSPasteboard.pasteboardWithName(name);
  const url = $.NSURL.fileURLWithPathIsDirectory(path, dir === '1');
  const item = $.NSPasteboardItem.alloc.init;
  item.setStringForType(url.absoluteString, 'public.file-url');
  item.setStringForType(url.lastPathComponent, 'public.utf8-plain-text');
  if (picture === '1') {
    const data = $.NSData.dataWithContentsOfFile(path);
    if (!data.isNil()) {
      if (png === '1') item.setDataForType(data, 'public.png');
      const image = $.NSImage.alloc.initWithData(data);
      if (!image.isNil() && !image.TIFFRepresentation.isNil()) item.setDataForType(image.TIFFRepresentation, 'public.tiff');
    }
  }
  pb.clearContents;
  return pb.writeObjects($([item])) ? 'ok' : 'no';
}`;

const readTextScript = `ObjC.import('AppKit');
function run(argv) {
  const s = $.NSPasteboard.pasteboardWithName(argv[0]).stringForType('public.utf8-plain-text');
  return s && !s.isNil() ? ObjC.unwrap(s) : '';
}`;

/** What a terminal takes as files from the pasteboard, or null for a text paste. `pasteboard` null is the general one. */
export async function pasteItems(pasteboard: string | null, now: Date): Promise<PasteItem[] | null> {
  const s = pasteSource(await jxa(readScript, [pasteboard ?? '']).catch(() => ''));
  if (s === null) return null;
  if (s.kind === 'files') return s.paths.map((path) => ({ kind: 'file', path }));
  return [{ kind: 'data', data: Buffer.from(s.base64, 'base64'), name: pastedImageName(s.ext, now) }];
}

/** The text on a named pasteboard (tests paste from one: the Mac's own goes through the page's paste). */
export async function pasteText(pasteboard: string): Promise<string | null> {
  return jxa(readTextScript, [pasteboard]).catch(() => null);
}

/**
 * A file or folder of this Mac on the pasteboard, as Finder's Copy puts it: Finder pastes the
 * file, and apps that take pictures the picture (`picture`: put its data too, `png` as PNG).
 */
export async function putItem(pasteboard: string | null, path: string, isDirectory: boolean, picture: { png: boolean } | null): Promise<boolean> {
  const flag = (b: boolean): string => (b ? '1' : '0');
  const args = [pasteboard ?? '', path, flag(isDirectory), flag(picture !== null), flag(picture?.png ?? false)];
  // A picture near 50 MB is read and made TIFF in the script, which can take a while.
  return (await jxa(putItemScript, args, 60_000).catch(() => '')) === 'ok';
}
