// The viewer's content: one view beside the terminal, in a partition of its own with no preload,
// since an HTML file runs its own scripts there. Everything it shows comes through `zmfile:`,
// which the store's viewer answers (src/app/viewer.ts): an address names a tab, so a page gets
// only what its own tab may load, from its own tab's host. Links go back to the viewer or to
// the browser, and only after a click or a key in the view (src/core/viewer-doc.ts).

import { randomBytes } from 'node:crypto';
import { protocol, session, WebContentsView, type WebContents } from 'electron';
import type { Store } from '../app/store';
import type { Snapshot } from '../core/api';
import type { Layout } from '../core/layout';
import { pictureScheme, webRTCPolicy } from '../core/conversation-page';
import { previewScheme } from '../core/conversation-preview';
import { linkIds } from '../core/usage';
import { docURL, navigation, zmfileScheme, type Doc } from '../core/viewer-doc';
import type { Menus } from './menu';
import type { AppWindow } from './window';
import { background } from './appearance';

export const viewerPartition = 'zm-viewer';
/** How long after a click or a key a navigation still counts as the person's. */
const clickMs = 1000;

/**
 * Before the app is ready: `zmfile:` addresses have a host (the tab) and can be fetched and
 * streamed. Electron takes the schemes once, so a conversation's are here too: a preview's
 * frame and a picture, read as addresses (src/main/conversation-view.ts).
 */
export function registerViewerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: zmfileScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    { scheme: previewScheme, privileges: { standard: true } },
    { scheme: pictureScheme, privileges: { standard: true } },
  ]);
}

export interface ViewerDeps {
  store: Store;
  window: AppWindow;
  menus: Menus;
  /** A web page or mail link, to the person's browser. */
  openExternal(url: string): void;
  log(line: string): void;
}

export class ViewerView {
  readonly view: WebContentsView;
  private readonly wc: WebContents;
  /** What the view shows, or is loading. */
  private loaded: { id: string; path: string; version: number; line: number | null } | null = null;
  private loads = 0;
  /** Where the page was scrolled, to go back to once it has loaded again. */
  private restore: { load: number; x: number; y: number } | null = null;
  private lastInput = 0;
  private filling = false;
  /** What had the keys before the viewer filled the window. */
  private before: WebContents | null = null;

  constructor(private readonly d: ViewerDeps) {
    const ses = session.fromPartition(viewerPartition);
    ses.setPermissionRequestHandler((_wc, _p, callback) => { callback(false); });
    ses.protocol.handle(zmfileScheme, (req) => this.respond(req.url));
    // `plugins`: Chromium's PDF viewer.
    this.view = new WebContentsView({ webPreferences: { partition: viewerPartition, sandbox: true, contextIsolation: true, plugins: true, spellcheck: false } });
    this.view.setBackgroundColor(background());
    this.view.setVisible(false);
    const wc = this.wc = this.view.webContents;
    // A preview opened here sends no UDP of WebRTC's, as in its frame (`webRTCPolicy`).
    wc.setWebRTCIPHandlingPolicy(webRTCPolicy);
    wc.on('input-event', (_e, input) => {
      if (input.type === 'mouseDown' || input.type === 'mouseUp' || input.type === 'rawKeyDown' || input.type === 'keyDown') this.lastInput = Date.now();
    });
    wc.on('will-navigate', (e) => { if (!this.go(e.url)) e.preventDefault(); });
    wc.setWindowOpenHandler(({ url }) => { this.go(url); return { action: 'deny' }; });
    wc.on('did-finish-load', () => {
      const r = this.restore;
      if (r?.load !== this.loads) return;
      this.restore = null;
      void wc.executeJavaScript(`window.scrollTo(${String(r.x)}, ${String(r.y)})`).catch(() => undefined);
    });
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      const was = this.loaded;
      this.loaded = null;
      const next = was === null ? 'stop' : d.store.viewer.crashed(was.id);
      d.log(`viewer page gone (${details.reason}): ${next === 'reload' ? 'loading it again' : 'not loaded again'}`);
      // A second crash shows the tab's note instead.
      this.sync(d.store.viewer.current());
    });
    wc.on('context-menu', (_e, p) => { this.linkMenu(p.linkURL); });
    // Under the overlays, as the terminals are.
    d.window.win.contentView.addChildView(this.view, 0);
    d.window.addView(this.view, 'viewer');
    d.window.onLayout((l, s) => { this.place(l, s); });
  }

  private async respond(url: string): Promise<Response> {
    const nonce = randomBytes(16).toString('hex');
    const r = await this.d.store.viewer.serve(url, nonce).catch((e: unknown) => { this.d.log(`viewer: ${String(e)}`); return null; });
    if (r === null) return new Response(null, { status: 404 });
    // nosniff: a file is only ever what its type says, never a page Chromium guessed.
    const headers = new Headers({ 'Content-Type': r.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (r.policy !== null) headers.set('Content-Security-Policy', r.policy);
    return new Response(typeof r.body === 'string' ? r.body : Buffer.from(r.body), { headers });
  }

  private place(l: Layout, s: Snapshot | null): void {
    const shown = l.viewerContent !== null && s?.viewer.shown === true;
    if (l.viewerContent !== null) this.view.setBounds(l.viewerContent);
    this.view.setVisible(shown);
    // Hidden, the page stays as it was; with no tab left (closed, or its host removed) it goes.
    const current = this.d.store.viewer.current();
    if (shown || current === null) this.sync(current);
    const filling = shown && s.viewer.filling;
    if (filling === this.filling) return;
    this.filling = filling;
    // The terminals are hidden while it fills the window: the keys come here, and go back after
    // to the view that had them (not the window's page, which a click on Fill Window focused).
    if (filling) {
      this.before = this.d.window.lastFocusedView;
      this.d.window.focusView(this.wc);
    } else {
      this.d.window.giveBack(this.before);
      this.before = null;
    }
  }

  /** Shows the doc on screen, when it is another one or was read again. */
  private sync(doc: Doc | null): void {
    const was = this.loaded;
    if (doc === null) {
      if (was === null) return;
      this.loaded = null;
      this.load('about:blank');
      return;
    }
    if (was?.id === doc.id && was.version === doc.version) return;
    // The same file read again keeps its place; a new line to show jumps there.
    const keep = was?.id === doc.id && was.path === doc.path && was.line === doc.line && doc.kind.kind !== 'pdf';
    this.loaded = { id: doc.id, path: doc.path, version: doc.version, line: doc.line };
    const url = docURL(doc);
    if (!keep) { this.load(url); return; }
    const n = ++this.loads;
    void this.wc.executeJavaScript('[window.scrollX, window.scrollY]').catch(() => null).then((xy: unknown) => {
      if (n !== this.loads) return;
      const [x, y] = Array.isArray(xy) ? xy as unknown[] : [];
      this.load(url);
      // The page's own numbers: used only as numbers.
      if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) this.restore = { load: this.loads, x, y };
    });
  }

  private load(url: string): void {
    this.loads += 1;
    this.restore = null;
    // The click that opened this page isn't a click in it.
    this.lastInput = 0;
    this.wc.loadURL(url).catch((e: unknown) => {
      // -3: another load took its place.
      if (!/ERR_ABORTED|\(-3\)/.test(String(e))) this.d.log(`viewer: ${url.slice(0, 200)} didn't load: ${String(e)}`);
    });
  }

  private clicked(): boolean { return Date.now() - this.lastInput < clickMs; }

  /** A navigation the page asks for: true when it is its own to make (loading itself again). */
  private go(url: string): boolean {
    const l = this.loaded;
    if (l === null) return false;
    const tab = l.id;
    const doc = this.d.store.viewer.doc(tab);
    const note = doc?.path === l.path && doc.content.kind === 'binary' ? l.path : null;
    const n = navigation(url, { tab, current: this.wc.getURL(), clicked: this.clicked(), note, fromMessage: this.d.store.viewer.showsMessagePage(this.wc.getURL()) });
    switch (n.kind) {
      case 'allow': return true;
      case 'follow':
        this.d.store.used(linkIds.viewerFollow, 'mouse');
        this.d.store.viewer.follow(tab, n.path, n.line, n.isDirectory);
        return false;
      case 'openOnMac': {
        const t = this.d.store.viewer.tabs.tabs.find((x) => x.id === tab);
        if (t !== undefined) void this.d.store.dispatch({ kind: 'file', action: 'openOnMac', file: { host: t.host, path: n.path, line: null, isDirectory: false, session: t.session } }, 'mouse');
        return false;
      }
      case 'external':
        this.d.store.used(linkIds.viewerLink, 'mouse');
        this.d.openExternal(n.url);
        return false;
      case 'cancel': return false;
    }
  }

  /** A right-click on a link to a file (a folder's row): the path's menu, for this tab's own host. */
  private linkMenu(link: string): void {
    const tab = this.d.store.viewer.tabs.tabs.find((t) => t.id === this.loaded?.id);
    // A page written from a message gets no menu for a path it names, as it goes nowhere.
    const n = tab === undefined ? null : navigation(link, { tab: tab.id, current: '', clicked: true, note: null, fromMessage: this.d.store.viewer.showsMessagePage(this.wc.getURL()) });
    if (tab === undefined || n?.kind !== 'follow') return;
    this.d.menus.showFile({ host: tab.host, path: n.path, line: n.line, isDirectory: n.isDirectory, session: tab.session });
  }
}
