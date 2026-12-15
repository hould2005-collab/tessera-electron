// The files open in the viewer beside the terminal: 0.2's FileViewer, without its views. It
// holds the tabs (src/core/viewer-tabs.ts) and what each shows, reads files through their
// host, looks at the one on screen every two seconds, and answers what a tab's page asks for
// (`zmfile:`). What to show and what a page may load are decided in src/core/viewer-doc.ts.
// It steps through the shown file's folder, in the preview tab (src/core/viewer-folder.ts).

import { randomUUID } from 'node:crypto';
import type { ViewerRow } from '../core/api';
import { minViewer } from '../core/layout';
import { displayName } from '../core/menus';
import { abbreviate } from '../core/session-name';
import { deletingLastPathComponent, lastPathComponent } from '../core/ns-path';
import { fileKind, type FileInfo, type FileKind } from '../core/viewer';
import * as D from '../core/viewer-doc';
import * as F from '../core/viewer-folder';
import { viewerPolicy } from '../core/viewer-page';
import * as V from '../core/viewer-tabs';

/** What the viewer needs of a host (`Host`). */
export interface ViewerHost {
  readonly id: string;
  readonly name: string;
  readonly home: string;
  fileInfo(path: string): Promise<FileInfo | null>;
  readFile(path: string, limit: number): Promise<Uint8Array | null>;
  readFileWithin(path: string, limit: number, root: string): Promise<Uint8Array | null>;
  listFolder(path: string): Promise<D.FolderEntry[] | null>;
}

export interface ViewerDeps {
  host(id: string): ViewerHost | undefined;
  /** Something a snapshot shows changed, or a doc loaded again. */
  changed(): void;
  /** How often the doc on screen is looked at; 0 never (tests call `check`). */
  watchMs?: number;
  now?: () => number;
  /**
   * A Markdown file's HTML, drawn away from main (a worker: src/host/markdown-drawer.ts), or
   * null if it couldn't be. Without it, it is drawn here.
   */
  drawMarkdown?(text: string): Promise<string | null>;
  /** The policy for a file of the app's own (a conversation's preview), served in place of the viewer's rules; null for any other. */
  ownPolicy?(host: string, path: string): string | null;
  /**
   * Whether a path is a page the app wrote from an agent's message (Open in Viewer), by the
   * path alone: a page is known for one whatever became of its tab.
   */
  messagePage?(path: string): boolean;
}

/** A tab's folder, listed: its files in the viewer's order, and the tab's own file's name. */
export type Siblings =
  | { kind: 'listed'; names: string[]; name: string }
  | { kind: 'failed'; message: string }
  | { kind: 'gone' };

/** What a step did, for the store: a beep at either end or with no file on screen, a note when the folder can't be listed. */
export type Stepped = { kind: 'moved' | 'skip' | 'beep' } | { kind: 'failed'; message: string };

/** What a page's request gets: the app's page for the doc (with its policy), or a file's bytes. */
export interface Served { body: string | Uint8Array; type: string; policy: string | null }

interface State { kind: FileKind; content: D.DocContent; stamp: string; version: number }

const utf8 = new TextDecoder();
const strictUTF8 = new TextDecoder('utf-8', { fatal: true });
const strict = (b: Uint8Array): string | null => { try { return strictUTF8.decode(b); } catch { return null; } };

export class Viewer {
  private v: V.ViewerTabs = V.noTabs;
  /** What each tab shows, by its id. */
  private readonly states = new Map<string, State>();
  private timer: NodeJS.Timeout | null = null;
  /** The tab and load whose page last crashed. */
  private lastCrash: string | null = null;
  /** Folders listed for a step, by host and folder, kept for `listingKeptMs`. */
  private readonly listings = new Map<string, { at: number; files: Promise<string[] | null> }>();
  /** The folder whose last listing failed: a held key's repeats don't list it again. */
  private unlisted: string | null = null;
  /** Tabs reached from their folder's listing: files before their first read. */
  private readonly listed = new Set<string>();

  constructor(private readonly d: ViewerDeps) {}

  get tabs(): V.ViewerTabs { return this.v; }

  rows(): ViewerRow {
    const v = this.v;
    return {
      tabs: v.tabs.map((t) => ({
        id: t.id, host: t.host, path: t.path, display: this.display(t), name: displayName(t.path),
        line: t.line, kind: this.states.get(t.id)?.kind.kind ?? fileKind(t.path).kind, preview: t.preview,
      })),
      current: v.current, shown: v.shown, filling: v.filling, width: v.width,
    };
  }

  private display(t: V.ViewerTab): string { return abbreviate(t.path, this.d.host(t.host)?.home ?? ''); }

  /**
   * Whether the page at `current`, the address the view has loaded, is one the app wrote from an
   * agent's message. By the address, not the tab: a navigation the page asked for may have
   * replaced its tab already while the page still runs.
   */
  showsMessagePage(current: string): boolean {
    const r = D.parseFileURL(current);
    return r !== null && this.d.messagePage?.(r.path) === true;
  }

  doc(id: string): D.Doc | null {
    const t = this.v.tabs.find((x) => x.id === id);
    const s = this.states.get(id);
    return t === undefined || s === undefined ? null : { id, host: t.host, path: t.path, line: t.line, ...s };
  }

  /** The doc on screen. */
  current(): D.Doc | null { return this.v.current === null ? null : this.doc(this.v.current); }

  // MARK: Tabs

  private set(v: V.ViewerTabs): void {
    this.v = v;
    for (const id of this.states.keys()) if (!v.tabs.some((t) => t.id === id)) this.states.delete(id);
    for (const id of this.listed) if (!v.tabs.some((t) => t.id === id)) this.listed.delete(id);
    this.watch();
    this.d.changed();
  }

  /** Opens a file or folder of a host: in its kept tab, else in the preview tab. It is read again either way. */
  open(host: string, path: string, line: number | null, session: string | null): void {
    if (this.d.host(host) === undefined) return;
    const o = V.open(this.v, { host, path, line, session }, randomUUID());
    if (o.fresh) this.states.set(o.id, { kind: fileKind(path), content: { kind: 'loading' }, stamp: '', version: 0 });
    this.set(o.tabs);
    void this.reload(o.id, true);
  }

  select(id: string): void { this.set(V.select(this.v, id)); void this.reload(id); }
  close(id: string): void { this.set(V.close(this.v, id)); }
  keep(id: string): void { this.set(V.keep(this.v, id)); }
  closeAll(): void { this.set(V.closeAll(this.v)); }
  toggle(): void { this.set(V.toggle(this.v)); }
  hide(): void { this.set(V.hide(this.v)); }
  fill(): void { this.set(V.fill(this.v)); }
  unfill(): void { if (this.v.filling) this.set(V.unfill(this.v)); }
  /** The width asked for; the layout keeps the terminal its room. */
  setWidth(width: number): void { if (Number.isFinite(width)) this.set({ ...this.v, width: Math.max(minViewer, Math.round(width)) }); }

  /** A host was removed: its tabs go. */
  closeHost(host: string): void {
    let v = this.v;
    for (const t of this.v.tabs) if (t.host === host) v = V.close(v, t.id);
    if (v !== this.v) this.set(v);
  }

  // MARK: The files beside the one on screen

  private static folderKey = (host: string, folder: string): string => `${host}\n${folder}`;

  /** The files of a folder of a host, listed again only after a few seconds; a failed listing isn't kept. */
  private async listFiles(h: ViewerHost, folder: string): Promise<string[] | null> {
    const now = (this.d.now ?? Date.now)();
    for (const [k, l] of this.listings) if (now - l.at >= F.listingKeptMs || now < l.at) this.listings.delete(k);
    const key = Viewer.folderKey(h.id, folder);
    const kept = this.listings.get(key);
    if (kept !== undefined) return kept.files;
    const files = h.listFolder(folder).then((e) => (e === null ? null : F.folderFiles(e)), () => null);
    this.listings.set(key, { at: now, files });
    const got = await files;
    if (got === null && this.listings.get(key)?.files === files) this.listings.delete(key);
    if (got === null) this.unlisted = key; else if (this.unlisted === key) this.unlisted = null;
    return got;
  }

  /** Whether a tab shows a file; null while that isn't known (`tabFile`). */
  private isFile(id: string): boolean | null {
    const s = this.states.get(id);
    return s === undefined ? false : F.tabFile({ directory: s.kind.kind === 'directory', read: s.version > 0, listed: this.listed.has(id) });
  }

  /** The files of a tab's folder, for the name's menu and a step; `gone` for a tab that went, or that isn't known to be a file's. */
  async siblings(id: string): Promise<Siblings> {
    const t = this.v.tabs.find((x) => x.id === id);
    const h = t === undefined ? undefined : this.d.host(t.host);
    if (t === undefined || h === undefined || this.isFile(id) !== true) return { kind: 'gone' };
    const folder = deletingLastPathComponent(t.path);
    const names = await this.listFiles(h, folder);
    if (names === null) return { kind: 'failed', message: F.texts.cantList(abbreviate(folder, h.home), h.name) };
    return { kind: 'listed', names, name: lastPathComponent(t.path) };
  }

  /**
   * ⌥⌘→ ⌥⌘←: the tab on screen goes to the next or previous file in its folder, and stops at
   * either end. A held key's repeat that would do nothing does nothing: no beep, no listing,
   * no note; only the press beeps or says so.
   */
  async step(delta: 1 | -1, repeat: boolean): Promise<Stepped> {
    const t = V.currentTab(this.v);
    const now = F.stepNow({ shown: this.v.shown, file: t === null ? false : this.isFile(t.id), loading: t !== null && this.states.get(t.id)?.content.kind === 'loading', repeat });
    if (now !== 'go') return { kind: now };
    if (t === null) return { kind: 'skip' };
    if (repeat && this.unlisted === Viewer.folderKey(t.host, deletingLastPathComponent(t.path))) return { kind: 'skip' };
    const r = await this.siblings(t.id);
    if (r.kind === 'failed') return repeat ? { kind: 'skip' } : r;
    // Steps pressed while the folder was listed each go one on from where the last one left the
    // viewer; one whose tab went, showed another folder or was hidden meanwhile does nothing.
    const at = V.currentTab(this.v);
    if (r.kind === 'gone' || !this.v.shown || at?.host !== t.host || deletingLastPathComponent(at.path) !== deletingLastPathComponent(t.path)) return { kind: 'skip' };
    const to = F.stepFrom(r.names, lastPathComponent(at.path), delta);
    if (to.kind === 'end') return { kind: F.cantGo(repeat) };
    return this.goTo(at.id, to.name) ? { kind: 'moved' } : { kind: 'skip' };
  }

  /**
   * The name's menu: the file `name` of tab `id`'s folder is shown (`moveTo`: in the preview
   * tab, never a kept one). False when nothing changed: the file it shows, a tab that went, or
   * one not known to be a file's.
   */
  goTo(id: string, name: string): boolean {
    const t = this.v.tabs.find((x) => x.id === id);
    const path = t === undefined ? null : F.besidePath(t.path, name);
    if (t === undefined || path === null || this.isFile(id) !== true) return false;
    const o = V.moveTo(this.v, id, path, randomUUID());
    if (o.tabs === this.v) return false;
    if (o.fresh) {
      this.states.set(o.id, { kind: fileKind(path), content: { kind: 'loading' }, stamp: '', version: 0 });
      this.listed.add(o.id);
    }
    this.set(o.tabs);
    void this.reload(o.id, o.fresh);
    return true;
  }

  /** Another folder in the same tab, which is kept from then on. */
  private browse(id: string, path: string): void {
    const s = this.states.get(id);
    if (s === undefined) return;
    this.states.set(id, { kind: { kind: 'directory' }, content: { kind: 'loading' }, stamp: '', version: s.version + 1 });
    this.set(V.browse(this.v, id, path));
    void this.reload(id, true);
  }

  /**
   * A link in a tab's page (`isDirectory`: it ends in "/"). A folder's rows browse: a folder
   * opens in place, and a file opens beside the folder, which stays. Any other link opens what
   * it names as a file from the terminal would.
   */
  follow(id: string, path: string, line: number | null, isDirectory: boolean): void {
    const t = this.v.tabs.find((x) => x.id === id);
    if (t === undefined) return;
    if (this.states.get(id)?.kind.kind === 'directory') {
      if (isDirectory) { this.browse(id, path); return; }
      this.v = V.keep(this.v, id);
    }
    this.open(t.host, path, line, t.session);
  }

  // MARK: Loading

  private update(id: string, path: string, change: (s: State) => State): void {
    const s = this.states.get(id);
    // The tab went, or shows another folder since this read began.
    if (s === undefined || this.v.tabs.find((t) => t.id === id)?.path !== path) return;
    this.states.set(id, change(s));
    this.d.changed();
  }

  /** Tabs being read: a read that isn't forced leaves them alone. */
  private readonly reading = new Map<string, number>();

  /**
   * Reads a tab's file again. Unless `force`, only when it changed since it was read, and not
   * while it is being read: one begun as the tab opened would find it still loading, read it
   * again, and load its page twice.
   */
  async reload(id: string, force = false): Promise<void> {
    const n = this.reading.get(id) ?? 0;
    if (!force && n > 0) return;
    this.reading.set(id, n + 1);
    try {
      await this.read(id, force);
    } finally {
      const left = (this.reading.get(id) ?? 1) - 1;
      if (left > 0) this.reading.set(id, left); else this.reading.delete(id);
    }
  }

  private async read(id: string, force: boolean): Promise<void> {
    const t = this.v.tabs.find((x) => x.id === id);
    const before = this.states.get(id);
    const h = t === undefined ? undefined : this.d.host(t.host);
    if (t === undefined || before === undefined || h === undefined) return;
    const { path } = t;
    const display = this.display(t);
    const shown = (content: D.DocContent, kind = before.kind, stamp = ''): void => {
      this.update(id, path, (s) => ({ kind, content, stamp, version: s.version + 1 }));
    };
    const info = await h.fileInfo(path);
    if (info === null) {
      const content: D.DocContent = { kind: 'failed', message: D.texts.gone(display, h.name) };
      // Said once, not every two seconds.
      if (force || before.content.kind !== 'failed') shown(content);
      return;
    }
    if (info.isDirectory) {
      const entries = D.sortedEntries(await h.listFolder(path) ?? []);
      const same = before.content.kind === 'folder' && D.sameEntries(before.content.entries, entries);
      if (force || !same) shown({ kind: 'folder', entries }, { kind: 'directory' });
      return;
    }
    if (!force && info.stamp === before.stamp) return;
    // A folder that became a file is named again.
    let kind = before.kind.kind === 'directory' ? fileKind(path) : before.kind;
    let content: D.DocContent;
    const unreadable: D.DocContent = { kind: 'failed', message: D.texts.unreadable(display) };
    switch (kind.kind) {
      case 'image': case 'html':
        content = { kind: 'url' };
        break;
      case 'pdf':
        content = info.size <= D.fileLimit ? { kind: 'url' } : unreadable;
        break;
      case 'markdown': case 'code': {
        const data = await h.readFile(path, D.textLimit);
        content = data === null ? unreadable : { kind: 'text', text: utf8.decode(data) + (info.size > D.textLimit ? D.texts.truncated : '') };
        break;
      }
      case 'binary': case 'directory': {
        // An unknown extension: shown as text if it reads as text.
        const head = info.size <= D.textLimit ? await h.readFile(path, D.sniffBytes) : null;
        const all = head !== null && D.looksLikeText(head, strict) ? await h.readFile(path, D.textLimit) : null;
        if (all === null) { content = { kind: 'binary', size: info.size }; break; }
        kind = { kind: 'code', lang: 'text' };
        content = { kind: 'text', text: utf8.decode(all) };
        break;
      }
    }
    shown(content, kind, info.stamp);
  }

  /**
   * The page of a tab crashed. Loaded again once; a second crash of the same load shows a note
   * instead, so a page that always crashes doesn't load for ever.
   */
  crashed(id: string): 'reload' | 'stop' {
    const s = this.states.get(id);
    if (s === undefined) return 'stop';
    const at = `${id} ${String(s.version)}`;
    if (this.lastCrash !== at) { this.lastCrash = at; return 'reload'; }
    this.lastCrash = null;
    this.states.set(id, { ...s, content: { kind: 'failed', message: D.texts.crashed }, version: s.version + 1 });
    this.d.changed();
    return 'stop';
  }

  /** The doc on screen is looked at again; it is shown again if it changed. */
  async check(): Promise<void> {
    if (this.v.shown && this.v.current !== null) await this.reload(this.v.current);
  }

  private watch(): void {
    const every = this.d.watchMs ?? D.watchEveryMs;
    if (this.v.tabs.length === 0) {
      if (this.timer !== null) clearInterval(this.timer);
      this.timer = null;
    } else if (this.timer === null && every > 0) {
      this.timer = setInterval(() => { void this.check().catch(() => undefined); }, every);
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  // MARK: What a tab's page loads

  /**
   * Answers a `zmfile:` request: the address names a tab, and gets only what that tab's doc may
   * load, from that tab's host, while it is the tab on screen. `nonce` goes on the app's own
   * page. Null: refused, or not there.
   */
  async serve(url: string, nonce: string): Promise<Served | null> {
    const r = D.parseFileURL(url);
    const doc = r === null ? null : this.doc(r.tab);
    const h = doc === null ? undefined : this.d.host(doc.host);
    if (r === null || doc === null || h === undefined) return null;
    const a = D.access(doc, r, this.v.current);
    switch (a.kind) {
      case 'refuse': return null;
      case 'page': {
        const c = doc.content;
        const markdown = doc.kind.kind === 'markdown' && c.kind === 'text' && this.d.drawMarkdown !== undefined ? await this.d.drawMarkdown(c.text) : undefined;
        return { body: D.docPage(doc, displayName(doc.path), nonce, markdown), type: 'text/html; charset=utf-8', policy: viewerPolicy(nonce) };
      }
      case 'file': {
        const data = a.within === null ? await h.readFile(r.path, D.fileLimit) : await h.readFileWithin(r.path, D.fileLimit, a.within);
        const own = r.path === doc.path ? this.d.ownPolicy?.(doc.host, r.path) ?? null : null;
        return data === null ? null : { body: data, type: D.mimeType(r.path, data), policy: a.sandbox ? D.sandboxPolicy : own };
      }
    }
  }
}
