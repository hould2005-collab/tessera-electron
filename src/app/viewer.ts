// The files open in the viewer beside the terminal: 0.2's FileViewer, without its views. It
// holds the tabs (src/core/viewer-tabs.ts) and what each shows, reads files through their
// host, looks at the one on screen every two seconds, and answers what a tab's page asks for
// (`zmfile:`). What to show and what a page may load are decided in src/core/viewer-doc.ts.

import { randomUUID } from 'node:crypto';
import type { ViewerRow } from '../core/api';
import { minViewer } from '../core/layout';
import { displayName } from '../core/menus';
import { abbreviate } from '../core/session-name';
import { fileKind, type FileInfo, type FileKind } from '../core/viewer';
import * as D from '../core/viewer-doc';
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
}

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
      case 'page':
        return { body: D.docPage(doc, displayName(doc.path), nonce), type: 'text/html; charset=utf-8', policy: viewerPolicy(nonce) };
      case 'file': {
        const data = a.within === null ? await h.readFile(r.path, D.fileLimit) : await h.readFileWithin(r.path, D.fileLimit, a.within);
        return data === null ? null : { body: data, type: D.mimeType(r.path, data), policy: a.sandbox ? D.sandboxPolicy : null };
      }
    }
  }
}
