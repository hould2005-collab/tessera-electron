// The Mac's pasteboard beyond plain text, through JXA (osascript), which Electron's clipboard
// can't do: the files Finder copied, a picture, and (for Copy “name”) files put there to paste
// in Finder. A pasteboard name of its own keeps tests off the person's clipboard.

import { execFile } from 'node:child_process';
import { pastedImageName, pasteSource } from '../core/transfer-list';
import type { PasteItem } from '../host/transfers';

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

const writeFilesScript = `ObjC.import('AppKit');
function run(argv) {
  const name = argv[0] || '';
  const pb = name === '' ? $.NSPasteboard.generalPasteboard : $.NSPasteboard.pasteboardWithName(name);
  pb.clearContents;
  return pb.writeObjects($(argv.slice(1).map((p) => $.NSURL.fileURLWithPath(p)))) ? 'ok' : 'no';
}`;

const readTextScript = `ObjC.import('AppKit');
function run(argv) {
  const s = $.NSPasteboard.pasteboardWithName(argv[0]).stringForType('public.utf8-plain-text');
  return s && !s.isNil() ? ObjC.unwrap(s) : '';
}`;

/** What the script returned; osascript adds a line break, which goes. */
function jxa(script: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: 10_000, maxBuffer: 256 << 20 }, (e, out) => {
      if (e !== null) reject(new Error(e.message)); else resolve(out.endsWith('\n') ? out.slice(0, -1) : out);
    });
  });
}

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

/** Files on the pasteboard, as Finder's Copy puts them there: they paste as files in Finder and as a picture in apps. */
export async function writeFiles(pasteboard: string | null, paths: readonly string[]): Promise<boolean> {
  return (await jxa(writeFilesScript, [pasteboard ?? '', ...paths]).catch(() => '')) === 'ok';
}
