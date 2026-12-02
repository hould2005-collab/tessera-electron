// A host's files on this Mac (0.2's MacFiles): Open on This Mac, Copy “name” (a file Finder
// pastes), and Download. A file of an ssh host comes over first: into the cache for opening and
// copying (up to 200 MB, kept a week), or into Downloads. The words and limits are
// src/core/transfer-list.ts' and transfer.ts'.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { copyLimit, freeName } from '../core/transfer';
import * as T from '../core/transfer-list';
import type { FileInfo } from '../core/viewer';
import { TransferJob, type Progress } from '../host/transfers';

/** What MacFiles needs of a host (`Host`). */
export interface MacFilesHost {
  readonly id: string;
  readonly name: string;
  readonly isLocal: boolean;
  fileInfo(path: string): Promise<FileInfo | null>;
  diskSize(path: string): Promise<number | null>;
  fetchFile(path: string, isDirectory: boolean, destination: string, job: TransferJob, progress: Progress): Promise<string | null>;
}

export interface MacFilesDeps {
  /** The profile's caches folder's `files`. */
  cacheRoot: string;
  downloads: string;
  openPath(path: string): Promise<boolean>;
  /** A file or folder of this Mac on the clipboard, as Finder's Copy puts it (`Platform.copyItem`). */
  copyItem(path: string, isDirectory: boolean, picture: { png: boolean } | null): Promise<boolean>;
  /** Bounces Downloads in the Dock, as a browser's download does. */
  downloadFinished(path: string): void;
  say(message: string): void;
  /** Too big: download instead? */
  offerDownload(title: string, message: string): Promise<boolean>;
  begin(title: string, total: number | null, job: TransferJob): string;
  progress(id: string, done: number): void;
  finish(id: string, title: string, detail: string, o: { reveal?: string; quietly?: boolean }): void;
  fail(id: string, message: string, cancelled: boolean): void;
  now(): number;
}

interface Size { bytes: number; stamp: string }

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Gone, or left: a file that can't be removed is no reason to fail. */
const remove = (p: string): Promise<void> => rm(p, { recursive: true, force: true }).catch(() => undefined);

export class MacFiles {
  private pruning: Promise<void> | null = null;
  /** Files coming to the cache, by their folder there: a second ask for one waits for it. */
  private readonly fetching = new Map<string, Promise<string | null>>();

  constructor(private readonly d: MacFilesDeps) {}

  async copy(h: MacFilesHost, path: string, isDirectory: boolean): Promise<void> {
    if (h.isLocal) { await this.put(path, isDirectory); return; }
    const size = await this.fetchable(h, path, isDirectory, 'copy');
    if (size === null) return;
    const at = await this.cached(h, path, isDirectory, size, 'copy');
    if (at !== null) await this.put(at, isDirectory);
  }

  /** Opens a file with its Mac app; an ssh host's through the cache. */
  async open(h: MacFilesHost, path: string): Promise<void> {
    if (h.isLocal) { await this.d.openPath(path); return; }
    const size = await this.fetchable(h, path, false, 'open');
    if (size === null) return;
    const at = await this.cached(h, path, false, size, 'open');
    if (at !== null) await this.d.openPath(at);
  }

  async download(h: MacFilesHost, path: string, isDirectory: boolean, openWhenDone = false): Promise<void> {
    const name = T.displayName(path);
    const dir = this.d.downloads;
    const taken = (n: string): boolean => existsSync(join(dir, n));
    try { await mkdir(dir, { recursive: true }); } catch (e) { this.d.say(T.downloadFailed(why(e))); return; }
    const finalName = freeName(name, taken);
    // Written beside its final name, hidden, so Finder never shows half a file under it.
    const part = join(dir, T.downloadPart(finalName, randomUUID()));
    const total = (await this.size(h, path, isDirectory))?.bytes ?? null;
    const job = new TransferJob();
    const id = this.d.begin(T.downloadTitle(name, h.isLocal, h.name), total, job);
    const error = await h.fetchFile(path, isDirectory, part, job, (n) => { this.d.progress(id, n); });
    if (error !== null) {
      await remove(part);
      this.d.fail(id, T.downloadFailed(error), job.cancelled);
      return;
    }
    // Another download may have taken the name meanwhile.
    const free = freeName(finalName, taken);
    const dest = join(dir, free);
    try {
      await rename(part, dest);
    } catch (e) {
      await remove(part);
      this.d.fail(id, T.downloadFailed(why(e)), false);
      return;
    }
    this.d.downloadFinished(dest);
    const t = T.downloaded(name, free);
    this.d.finish(id, t.title, t.detail, { reveal: dest });
    if (openWhenDone) await this.d.openPath(dest);
  }

  private async put(path: string, isDirectory: boolean): Promise<void> {
    const size = isDirectory ? null : (await stat(path).catch(() => null))?.size ?? null;
    if (!(await this.d.copyItem(path, isDirectory, T.copyPicture(path, isDirectory, size)))) this.d.say(T.couldNotCopy(T.displayName(path)));
  }

  /** Its size, when it may come to the cache: too big offers a download instead (and answers null). */
  private async fetchable(h: MacFilesHost, path: string, isDirectory: boolean, purpose: 'copy' | 'open'): Promise<Size | null> {
    const name = T.displayName(path);
    const size = await this.size(h, path, isDirectory);
    if (size === null) { this.d.say(T.couldNotRead(name, h.name)); return null; }
    if (size.bytes <= copyLimit) return size;
    const o = T.offerDownload(name, size.bytes, purpose);
    if (await this.d.offerDownload(o.message, o.detail)) await this.download(h, path, isDirectory, purpose === 'open');
    return null;
  }

  private async size(h: MacFilesHost, path: string, isDirectory: boolean): Promise<Size | null> {
    if (isDirectory) {
      const bytes = await h.diskSize(path);
      return bytes === null ? null : { bytes, stamp: '' };
    }
    const info = await h.fileInfo(path);
    return info === null ? null : { bytes: info.size, stamp: info.stamp };
  }

  /** The host's file in the cache: fetched now unless an unchanged copy is there. Folders are fetched each time. */
  private async cached(h: MacFilesHost, path: string, isDirectory: boolean, size: Size, purpose: 'copy' | 'open'): Promise<string | null> {
    // Old copies go first, so none is taken away while it is being used.
    await (this.pruning ??= this.prune());
    const key = isDirectory
      ? randomUUID().toUpperCase()
      : createHash('sha256').update(T.cacheKeyText(path, size.bytes, size.stamp)).digest('hex').slice(0, 24);
    const dir = join(this.d.cacheRoot, T.cacheHostFolder(h.id), key);
    const at = join(dir, T.displayName(path));
    // Asked again while it comes (Copy, then Open): one fetch, which would otherwise clear the
    // other's folder.
    const coming = this.fetching.get(dir);
    if (coming !== undefined) return coming;
    if (!isDirectory && existsSync(at)) {
      const now = new Date(this.d.now());
      await utimes(dir, now, now).catch(() => undefined);
      return at;
    }
    const f = this.fetch(h, path, isDirectory, size, purpose, dir, at).finally(() => { this.fetching.delete(dir); });
    this.fetching.set(dir, f);
    return f;
  }

  private async fetch(h: MacFilesHost, path: string, isDirectory: boolean, size: Size, purpose: 'copy' | 'open', dir: string, at: string): Promise<string | null> {
    const name = T.displayName(path);
    await remove(dir);
    try { await mkdir(dir, { recursive: true }); } catch (e) { this.d.say(T.noRoomFor(name, why(e))); return null; }
    const t = T.cacheTexts(name, h.name, purpose);
    const job = new TransferJob();
    const id = this.d.begin(t.title, size.bytes, job);
    // Fetched under another name and renamed once whole: a fetch cut short (the app quit) must
    // not be taken for the file next time. 0.2 fetched to the name itself.
    const part = join(dir, T.downloadPart(name, randomUUID()));
    const error = await h.fetchFile(path, isDirectory, part, job, (n) => { this.d.progress(id, n); });
    const moved = error ?? await rename(part, at).then(() => null, (e: unknown) => why(e));
    if (moved !== null) {
      await remove(dir);
      this.d.fail(id, T.fetchFailed(moved), job.cancelled);
      return null;
    }
    this.d.finish(id, t.done, t.detail, { quietly: true });
    return at;
  }

  /** Copies left from earlier days go, once a run. */
  private async prune(): Promise<void> {
    const old = this.d.now() - T.cacheKeepMs;
    for (const host of await readdir(this.d.cacheRoot).catch(() => [])) {
      const hostDir = join(this.d.cacheRoot, host);
      for (const entry of await readdir(hostDir).catch(() => [])) {
        const p = join(hostDir, entry);
        const s = await stat(p).catch(() => null);
        if (s !== null && s.mtimeMs < old) await remove(p);
      }
    }
  }
}
