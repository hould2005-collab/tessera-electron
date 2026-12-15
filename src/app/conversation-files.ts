// What a conversation's page draws besides its text: its pictures, loaded through the
// conversation's host as the viewer reads files, and kept a while by path and time; and the
// files Open in Viewer writes on This Mac, for a block's preview or a picture that came as data.
// What may be loaded is decided in src/core/conversation-pictures.ts.

import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pictureLimit, pictureType, type PictureSource } from '../core/conversation-pictures';
import type { FileInfo } from '../core/viewer';

/** What loading a picture needs of its host (`Host`). */
export interface PictureHost {
  readonly id: string;
  fileInfo(path: string): Promise<FileInfo | null>;
  readFile(path: string, limit: number): Promise<Uint8Array | null>;
  /** Only a file in `root` once symlinks are followed, and not a hidden one. */
  readFileWithin(path: string, limit: number, root: string): Promise<Uint8Array | null>;
}

/** A picture to draw: an image's bytes, and what they are. */
export interface LoadedPicture { bytes: Uint8Array; type: string }

/** The most bytes of files' pictures kept, the one drawn longest ago going first. */
const keptBytes = 64 * 1024 * 1024;

/** An image, by its bytes, of at most `pictureLimit`; null for anything else. */
function checked(bytes: Uint8Array): LoadedPicture | null {
  const type = bytes.length <= pictureLimit ? pictureType(bytes) : null;
  return type === null ? null : { bytes, type };
}

export class ConversationFiles {
  /** Files' pictures by host and path, with the size and time they were read at. Map order is use order. */
  private readonly kept = new Map<string, { stamp: string; picture: LoadedPicture }>();
  private size = 0;
  /** Reads under way, by host, path and stamp: a picture on screen twice is read once. */
  private readonly reading = new Map<string, Promise<LoadedPicture | null>>();
  /** The last run's files, removed before this run's first is written. */
  private cleared: Promise<void> | null = null;

  /** `folder`: the profile's previews, in its caches. */
  constructor(readonly folder: string) {}

  /** A picture's bytes: data as it is; a file read through its host unless kept since at the same size and time. */
  async picture(h: PictureHost, s: PictureSource): Promise<LoadedPicture | null> {
    if (s.kind === 'data') return checked(Buffer.from(s.data, 'base64'));
    const info = await h.fileInfo(s.path);
    if (info === null || info.isDirectory || info.size > pictureLimit) return null;
    const key = `${h.id}\n${s.within ?? ''}\n${s.path}`;
    const kept = this.kept.get(key);
    if (kept?.stamp === info.stamp) {
      this.kept.delete(key);
      this.kept.set(key, kept);
      return kept.picture;
    }
    const at = `${key}\n${info.stamp}`;
    const read = () => (s.within === undefined ? h.readFile(s.path, pictureLimit) : h.readFileWithin(s.path, pictureLimit, s.within));
    const reading = this.reading.get(at) ?? read().then((b) => (b === null ? null : checked(b)));
    this.reading.set(at, reading);
    try {
      const picture = await reading;
      if (picture !== null) this.keep(key, info.stamp, picture);
      return picture;
    } finally {
      this.reading.delete(at);
    }
  }

  private keep(key: string, stamp: string, picture: LoadedPicture): void {
    const was = this.kept.get(key);
    if (was !== undefined) { this.size -= was.picture.bytes.length; this.kept.delete(key); }
    this.kept.set(key, { stamp, picture });
    this.size += picture.bytes.length;
    for (const [k, v] of this.kept) {
      if (this.size <= keptBytes) break;
      this.kept.delete(k);
      this.size -= v.picture.bytes.length;
    }
  }

  /**
   * A file for the viewer, in a folder of its own (an HTML page may load its folder's files, so
   * no other's): its path.
   */
  async write(name: string, body: string | Uint8Array): Promise<string> {
    this.cleared ??= rm(this.folder, { recursive: true, force: true }).catch(() => undefined);
    await this.cleared;
    const dir = join(this.folder, randomUUID());
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await writeFile(path, body);
    return path;
  }
}
