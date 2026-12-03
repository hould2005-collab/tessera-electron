// The terminal views (0.2's TerminalPool): one WebContentsView per open session, in its host's
// partition, kept alive while you switch, so switching is instant and every open session stays
// connected. Whatever a page sends is tied to the view that sent it (`event.sender`) and that
// view's host, never to what the message says.

import { join } from 'node:path';
import { ipcMain, session, WebContentsView, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import type { Terminals } from '../app/platform';
import { pasteItems, pasteText } from '../app/pasteboard';
import type { Store } from '../app/store';
import type { Snapshot } from '../core/api';
import { isReady } from '../core/connection';
import { detailState } from '../core/detail';
import type { Layout, Rect } from '../core/layout';
import { previewRequest } from '../core/hover-preview';
import { modeScript } from '../core/path-preview';
import type { ScreenRow } from '../core/paths-on-screen';
import {
  cellFromLog, defaultTerminalValues, hostPartition, linkTarget, navigation, pageCalls, pathRequest, screenRows, sessionURL,
  terminalChannels as channel, terminalGrid, terminalMessage, usableTerminal, type PageHit, type TerminalValues,
} from '../core/terminal-page';
import type { PasteMode } from '../core/transfer-list';
import type { PasteItem } from '../host/transfers';
import type { MainPlatform } from './platform';
import type { AppWindow } from './window';
import { background } from './appearance';

/** A live resize that sends no `resized` (or a hold nobody let go of) ends after this. */
const holdSafetyMs = 1000;
/** The longest a quit waits for its terminal's page to be destroyed. */
const retireMs = 3000;

interface View {
  key: string;
  host: string;
  name: string;
  view: WebContentsView;
  wc: WebContents;
  /** The port its page was loaded from; 0 until it loads (or while it waits to load again). */
  port: number;
  /** The next main-frame load is the app's own, not the page reloading itself. */
  appLoad: boolean;
  /** Its page finished loading: it can be shown. */
  loaded: boolean;
  /** Its last load failed (no web server, no tunnel): Chromium's error page isn't shown. */
  failed: boolean;
  bounds: string;
}

const viewKey = (host: string, name: string): string => `${host}\n${name}`;
const sameRect = (r: Rect): string => `${String(r.x)},${String(r.y)},${String(r.width)},${String(r.height)}`;

export const terminalPreload = (): string => join(import.meta.dirname, '../preload/terminal.cjs');

export interface PoolDeps {
  platform(): MainPlatform;
  log(line: string): void;
  /** The pasteboard ⌘V reads: null is the Mac's own; tests name one of their own. */
  pasteboard: string | null;
}

export class TerminalPool implements Terminals {
  private readonly views = new Map<string, View>();
  private readonly byContents = new Map<number, View>();
  private readonly guarded = new Set<string>();
  private store: Store | null = null;
  private win: AppWindow | null = null;
  /** The terminal's place last time it had one: hidden views keep it, so they never shrink. */
  private rect: Rect | null = null;
  /** The view shown, by key. */
  private target: string | null = null;
  private values: TerminalValues = defaultTerminalValues;
  /** A character cell in pixels, as zellij's page last measured it (Turn On Sharing's size). */
  private cell = { width: 8, height: 17 };
  /** Who holds zellij's resizes back: a live resize of the window, a divider drag. */
  private readonly holds = new Set<'window' | 'page'>();
  private holdTimer: NodeJS.Timeout | null = null;
  /** The path menu (step 4): a right-click on a path in a terminal. */
  pathMenu: ((host: string, session: string, hit: PageHit, wc: WebContents) => void) | null = null;

  constructor(private readonly d: PoolDeps) {
    ipcMain.on(channel.values, (e) => {
      // sendSync waits for an answer, so everyone gets one; only the pool's views get the current values.
      e.returnValue = this.byContents.has(e.sender.id) ? this.values : defaultTerminalValues;
    });
    ipcMain.on(channel.message, (e, body: unknown) => { this.message(e, body); });
    ipcMain.handle(channel.paths, (e, body: unknown) => this.paths(e, body));
    ipcMain.handle(channel.preview, (e, body: unknown) => this.preview(e, body));
    ipcMain.on(channel.drop, (e, body: unknown) => { this.dropped(e, body); });
  }

  attach(store: Store, win: AppWindow): void {
    this.store = store;
    this.win = win;
    win.onHold((on) => { this.hold('page', on); });
    // The window's live resize: zellij gets the final size once, not every step (0.2's resize gate).
    win.win.on('will-resize', () => { this.hold('window', true); });
    win.win.on('resized', () => { this.hold('window', false); });
    win.onLayout((l, s) => { this.placed(l, s); });
  }

  // MARK: Placing and loading

  private placed(l: Layout, s: Snapshot | null): void {
    if (l.terminal !== null) this.rect = l.terminal;
    const d = s === null ? null : detailState(s);
    const want = d?.kind === 'terminal' && l.terminal !== null ? viewKey(d.host.id, d.name) : null;
    if (d?.kind === 'terminal') {
      // As 0.2's terminal appearing: a running session shown is opened (kept attached, its
      // folder remembered). After this snapshot's turn, since opening sends another.
      const ref = { host: d.host.id, name: d.name };
      if (d.host.sessions.find((r) => r.item.name === d.name)?.attached !== true) queueMicrotask(() => { this.store?.open(ref); });
      if (want !== null && !this.views.has(want)) this.make(d.host.id, d.name);
    }
    for (const v of this.views.values()) {
      this.fit(v);
      if (v.port === 0) this.load(v);
      v.view.setVisible(v.key === want && v.loaded);
    }
    const changed = want !== this.target;
    this.target = want;
    if (changed && want !== null) {
      const v = this.views.get(want);
      if (v?.loaded === true) this.win?.focusView(v.wc);
    }
  }

  private fit(v: View): void {
    if (this.rect === null) return;
    const b = sameRect(this.rect);
    if (b === v.bounds) return;
    v.bounds = b;
    v.view.setBounds(this.rect);
  }

  /**
   * Only at a real size, and only while the host is ready: zellij measures the page as it
   * joins, and at zero size it joins as 1×2, leaving every shell's prompt redrawn at that width.
   */
  private load(v: View): void {
    const h = this.store?.host(v.host);
    if (h === undefined || !isReady(h.state) || h.localPort === 0 || this.rect === null || !usableTerminal(this.rect)) return;
    v.port = h.localPort;
    v.appLoad = true;
    v.loaded = false;
    v.wc.loadURL(sessionURL(v.port, v.name)).catch((e: unknown) => { this.webLog(v, `load failed: ${String(e)}`); });
  }

  private make(host: string, name: string): View {
    const partition = hostPartition(host);
    this.guard(partition);
    const view = new WebContentsView({
      webPreferences: {
        partition, preload: terminalPreload(), sandbox: true, contextIsolation: true,
        // Hidden views keep receiving, so a session switched to is up to date at once.
        backgroundThrottling: false, spellcheck: false,
      },
    });
    view.setBackgroundColor(background());
    view.setVisible(false);
    const wc = view.webContents;
    const v: View = { key: viewKey(host, name), host, name, view, wc, port: 0, appLoad: false, loaded: false, failed: false, bounds: '' };
    this.views.set(v.key, v);
    this.byContents.set(wc.id, v);
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) v.failed = false; });
    // As 0.2: a view whose page didn't load stays hidden until its host connects again (`reload`).
    wc.on('did-fail-load', (_e, code, text, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      v.failed = true;
      this.webLog(v, `load failed: ${text} (${String(code)})`);
    });
    wc.on('did-finish-load', () => {
      if (this.byContents.get(wc.id) !== v || v.failed) return;
      v.loaded = true;
      if (this.target === v.key) { v.view.setVisible(true); this.win?.focusView(wc); }
      // A new client of the session's zellij, which starts in its dark theme: Day or Night.
      this.store?.terminalLoaded(v.host, v.name);
      // A page that loads during a hold starts held too.
      if (this.holds.size > 0) void wc.executeJavaScript(pageCalls.resizeHold(true)).catch(() => undefined);
    });
    // A crashed page loads again, through the same check as a reload of its own.
    wc.on('render-process-gone', (_e, details) => {
      if (this.byContents.get(wc.id) !== v || details.reason === 'clean-exit') return;
      this.webLog(v, `page gone (${details.reason}): loading it again`);
      wc.reload();
    });
    // Links and `window.open` go to the browser or the viewer, never a window of the app's.
    wc.setWindowOpenHandler(({ url }) => { this.openLink(v, url, 'new window'); return { action: 'deny' }; });
    // The web client's session picker navigates to another session: this view stays.
    wc.on('will-navigate', (e) => {
      const n = navigation(e.url, { port: v.port, name: v.name, appLoad: false });
      switch (n.kind) {
        case 'switch': e.preventDefault(); this.store?.terminalSwitched(v.host, v.name, n.to, false); break;
        case 'cancel': e.preventDefault(); break;
        case 'leave': e.preventDefault(); this.webLog(v, `not opened: ${e.url.slice(0, 200)}`); break;
        // Reloads are decided in `onBeforeRequest`, which can wait for the host's answer.
        case 'allow': case 'reload': break;
      }
    });
    this.win?.win.contentView.addChildView(view, 0);
    this.win?.addView(view);
    this.fit(v);
    this.load(v);
    return v;
  }

  /**
   * Every main-frame load of the host's partition passes here. The callback can wait, so a page
   * reloading itself after its connection dropped loads again only while its session runs:
   * zellij's web server would start an ended session again.
   */
  private guard(partition: string): void {
    if (this.guarded.has(partition)) return;
    this.guarded.add(partition);
    const s = session.fromPartition(partition);
    s.setPermissionRequestHandler((_wc, _p, callback) => { callback(false); });
    s.webRequest.onBeforeRequest({ urls: ['<all_urls>'], types: ['mainFrame'] }, (details, callback) => {
      const v = details.webContentsId === undefined ? undefined : this.byContents.get(details.webContentsId);
      // A view the pool has let go of: nothing it loads goes anywhere.
      if (v === undefined) { callback({ cancel: true }); return; }
      const n = navigation(details.url, { port: v.port, name: v.name, appLoad: v.appLoad });
      switch (n.kind) {
        case 'allow': v.appLoad = false; callback({}); return;
        case 'reload': void this.mayReload(v).then((ok) => { callback({ cancel: !ok }); }); return;
        case 'switch': callback({ cancel: true }); this.store?.terminalSwitched(v.host, v.name, n.to, false); return;
        case 'cancel': callback({ cancel: true }); return;
        case 'leave': callback({ cancel: true }); this.webLog(v, `not opened: ${details.url.slice(0, 200)}`); return;
      }
    });
  }

  private async mayReload(v: View): Promise<boolean> {
    const store = this.store;
    if (store === null) return false;
    const ok = await store.mayReload(v.host, v.name).catch(() => false);
    if (this.byContents.get(v.wc.id) !== v) return false;
    if (ok) { v.loaded = false; v.view.setVisible(false); return true; }
    this.webLog(v, 'session ended: page not reloaded');
    store.terminalEnded(v.host, v.name);
    return false;
  }

  /**
   * Lets a view go for good: unloaded (its connections closed), and nothing it does reaches the
   * app. Done once its page is destroyed, which `close` only starts; at most `retireMs`.
   */
  private retire(v: View): Promise<void> {
    if (this.views.get(v.key) === v) this.views.delete(v.key);
    this.byContents.delete(v.wc.id);
    if (this.target === v.key) this.target = null;
    this.win?.win.contentView.removeChildView(v.view);
    if (v.wc.isDestroyed()) return Promise.resolve();
    const gone = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, retireMs);
      v.wc.once('destroyed', () => { clearTimeout(timer); resolve(); });
    });
    v.wc.close();
    return gone;
  }

  // MARK: What the page sends

  private sender(e: IpcMainEvent | IpcMainInvokeEvent): View | undefined {
    // Only the main frame: zellij's page has no frames, and a frame isn't the page.
    if (e.senderFrame !== e.sender.mainFrame) return undefined;
    return this.byContents.get(e.sender.id);
  }

  private message(e: IpcMainEvent, body: unknown): void {
    const v = this.sender(e);
    const m = terminalMessage(body);
    if (v === undefined || m === null) return;
    const p = this.d.platform();
    switch (m.kind) {
      case 'copy': if (m.text !== '') p.writeClipboard(m.text); break;
      case 'open': this.openLink(v, m.link, 'link in the terminal'); break;
      case 'openPath': this.store?.viewer.open(v.host, m.hit.path, m.hit.line, v.name); break;
      case 'pathMenu': this.pathMenu?.(v.host, v.name, m.hit, v.wc); break;
      case 'refused': this.store?.terminalRefused(v.host, v.name); break;
      case 'switched': this.switched(v, m.to); break;
      case 'log': {
        this.webLog(v, `${m.level}: ${m.text}`);
        const c = cellFromLog(m.level, m.text);
        if (c !== null) this.cell = c;
        break;
      }
      case 'cell': this.cell = { width: m.width, height: m.height }; break;
    }
  }

  /** zellij moved this client to another session: the view now shows that one. */
  private switched(v: View, to: string): void {
    if (to === v.name) return;
    const from = v.name;
    const k = viewKey(v.host, to);
    const other = this.views.get(k);
    if (other !== undefined && other !== v) void this.retire(other);
    this.views.delete(v.key);
    if (this.target === v.key) this.target = k;
    v.key = k;
    v.name = to;
    this.views.set(k, v);
    this.store?.terminalSwitched(v.host, from, to, true);
  }

  private async paths(e: IpcMainInvokeEvent, body: unknown): Promise<unknown> {
    const v = this.sender(e);
    const req = pathRequest(body);
    const h = v === undefined ? undefined : this.store?.host(v.host);
    if (v === undefined || req === null || h === undefined) return [];
    return h.resolvePaths(v.name, [req]).catch(() => []);
  }

  /** A hover preview, from the view's own host. */
  private async preview(e: IpcMainInvokeEvent, body: unknown): Promise<unknown> {
    const v = this.sender(e);
    const req = previewRequest(body);
    if (v === undefined || req === null || this.store === null) return null;
    return this.store.preview(v.host, req.path, req.isDirectory, req.line).catch(() => null);
  }

  async screenRows(host: string, session: string): Promise<ScreenRow[]> {
    const v = this.views.get(viewKey(host, session));
    if (v?.loaded !== true) return [];
    return screenRows(await v.wc.executeJavaScript(pageCalls.screenPaths).catch(() => null));
  }

  /** A link from a terminal: web pages and mail to the browser, file links to the viewer. */
  private openLink(v: View, text: string, via: string): void {
    const t = linkTarget(text);
    if (t === null) { this.webLog(v, `link not opened (${via})`); return; }
    if (t.kind === 'file') { this.store?.viewer.open(v.host, t.path, null, v.name); return; }
    // Logged with where it came from, so an open nobody asked for can be traced.
    this.webLog(v, `link to the browser (${via}): ${t.url.slice(0, 200)}`);
    this.d.platform().openExternal(t.url);
  }

  private webLog(v: View, text: string): void {
    const line = `[${v.name}] ${text}`;
    if (this.store !== null) this.store.webLog(line); else this.d.log(line);
  }

  // MARK: Paste and drop

  /** ⌘V, ⌥⌘V and ⌥⇧⌘V: files or a picture go to the host as files; text pastes into the page. */
  async pasteFromClipboard(mode: PasteMode): Promise<void> {
    const v = this.shown();
    if (v === undefined) return;
    const items = await pasteItems(this.d.pasteboard, new Date());
    if (items !== null) { await this.pasteItems(v, items, mode); return; }
    if (this.d.pasteboard === null) { v.wc.paste(); return; }
    // A named pasteboard (tests): its text, never the Mac's clipboard.
    const text = await pasteText(this.d.pasteboard);
    if (text !== null && text !== '') await v.wc.executeJavaScript(pageCalls.paste(text)).catch(() => undefined);
  }

  /** Files dropped from Finder, from the preload's own world (`channel.drop`). */
  private dropped(e: IpcMainEvent, body: unknown): void {
    const v = this.sender(e);
    if (v === undefined || typeof body !== 'object' || body === null) return;
    const { paths } = body as Record<string, unknown>;
    if (!Array.isArray(paths)) return;
    const files = (paths as unknown[]).filter((p): p is string => typeof p === 'string' && p.startsWith('/')).slice(0, 1000);
    if (files.length === 0) return;
    v.wc.focus();
    void this.pasteItems(v, files.map((path) => ({ kind: 'file', path })), 'smart');
  }

  private async pasteItems(v: View, items: readonly PasteItem[], mode: PasteMode): Promise<void> {
    const raw: unknown = await v.wc.executeJavaScript(pageCalls.cursor).catch(() => null);
    const cursor = Array.isArray(raw) && typeof raw[0] === 'number' && typeof raw[1] === 'number' ? { x: raw[0], y: raw[1] } : null;
    await this.store?.paste({ host: v.host, session: v.name, items, mode, cursor });
  }

  // MARK: Others

  /** The terminal on screen. */
  private shown(): View | undefined {
    return this.target === null ? undefined : this.views.get(this.target);
  }

  /** Whether this is a terminal's page (the menu's paste goes to the pool for it). */
  isTerminal(wc: WebContents): boolean { return this.byContents.has(wc.id); }

  /** The columns and rows a session's terminal gets in this area (Turn On Sharing). */
  sharingGrid(area: Rect): { cols: number; rows: number } { return terminalGrid(area, this.cell); }

  private hold(who: 'window' | 'page', on: boolean): void {
    const before = this.holds.size > 0;
    if (on) this.holds.add(who); else this.holds.delete(who);
    if (who === 'window') {
      // Every step of a live resize starts it again.
      if (this.holdTimer !== null) clearTimeout(this.holdTimer);
      this.holdTimer = on ? setTimeout(() => { this.hold('window', false); }, holdSafetyMs) : null;
    }
    const now = this.holds.size > 0;
    if (now === before) return;
    for (const v of this.views.values()) {
      if (v.loaded) void v.wc.executeJavaScript(pageCalls.resizeHold(now)).catch(() => undefined);
    }
  }

  private run(script: string): void {
    for (const v of this.views.values()) {
      if (v.loaded) void v.wc.executeJavaScript(script).catch(() => undefined);
    }
  }

  // MARK: Terminals (the store's)

  drop(host: string, name: string): Promise<void> {
    const v = this.views.get(viewKey(host, name));
    return v === undefined ? Promise.resolve() : this.retire(v);
  }

  dropAll(host: string): void {
    for (const v of [...this.views.values()]) if (v.host === host) void this.retire(v);
  }

  reload(host: string): void {
    for (const v of this.views.values()) {
      // A view still waiting to load does so by itself.
      if (v.host !== host || v.port === 0) continue;
      v.port = 0;
      v.loaded = false;
      v.view.setVisible(false);
      this.load(v);
    }
  }

  look(l: TerminalValues): void {
    const before = this.values;
    this.values = l;
    if (l.fontDelta !== before.fontDelta) this.run(pageCalls.fontDelta(l.fontDelta));
    if (l.previewMode !== before.previewMode) this.run(modeScript(l.previewMode));
  }

  paste(host: string, name: string, text: string): void {
    const v = this.views.get(viewKey(host, name));
    if (v?.loaded === true) void v.wc.executeJavaScript(pageCalls.paste(text)).catch(() => undefined);
  }
}
