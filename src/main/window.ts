// The window: its frame, its own page (the sidebar and the chrome), and where the views go.
// Views (terminals, the viewer, the overlays) are placed from `layout.ts` on every resize and
// every snapshot, so they always agree with what the page draws.

import { join } from 'node:path';
import { BrowserWindow, screen, type WebContents, type WebContentsView } from 'electron';
import type { Settings } from '../app/platform';
import type { Snapshot } from '../core/api';
import type { KeyFrom } from '../core/app-keys';
import type { PageKind } from '../core/app-page';
import { windowTitle } from '../core/detail';
import { layout, type Layout, type LayoutInput } from '../core/layout';
import { frameKey, openingFrame, smallestWindow } from '../core/window-frame';
import { background } from './appearance';


/** The app's own page, from Vite's server in `npm run dev`, else from the build. */
export function loadAppPage(wc: WebContents, page: PageKind): Promise<void> {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev !== undefined) return wc.loadURL(`${dev}#${page}`);
  return wc.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: page });
}

function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
}

/** The views in the window, beside the app's pages. */
export type ViewKind = 'terminal' | 'viewer' | 'conversation';

export const appPreload = (): string => join(import.meta.dirname, '../preload/app.cjs');

export class AppWindow {
  readonly win: BrowserWindow;
  /** The app's pages, by their webContents: only these may send intents. */
  readonly pages = new Map<WebContents, PageKind>();
  /** Set while quitting: the window then closes for real. */
  quitting = false;
  private snapshot: Snapshot | null = null;
  /** What should have focus when the window becomes key again (TESTING.md, M3 step 0). */
  private focusOwner: WebContents;
  /** The view (a terminal, the viewer) that last had focus: a click in the sidebar gives it back. */
  private lastView: WebContents | null = null;
  /** The views, so focus goes back only to one still on screen. */
  private readonly viewOf = new Map<WebContents, WebContentsView>();
  private readonly placers: ((l: Layout, s: Snapshot | null) => void)[] = [];
  /** The overlay while it is up: it keeps focus (`setModal`). */
  private modal: WebContents | null = null;
  /** The transfer panel's size for a snapshot (`Overlays`). */
  cornerSize: (s: Snapshot) => { width: number; height: number } | null = () => null;
  private readonly contentsHooks: ((wc: WebContents, kind: KeyFrom) => void)[] = [];
  /** What each view is, for the keys (`appKey`). */
  private readonly viewKind = new Map<WebContents, ViewKind>();
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly settings: Settings) {
    const primary = screen.getPrimaryDisplay();
    const frame = openingFrame({
      saved: settings.get(frameKey),
      screens: screen.getAllDisplays().map((d) => d.workArea), primary: primary.workArea,
    });
    this.win = new BrowserWindow({
      ...frame,
      minWidth: smallestWindow.width, minHeight: smallestWindow.height,
      title: 'Tessera', titleBarStyle: 'hidden', backgroundColor: background(), show: false,
      webPreferences: { preload: appPreload(), sandbox: true, contextIsolation: true },
    });
    const wc = this.win.webContents;
    this.focusOwner = wc;
    this.addPage(wc, 'window');
    this.win.on('close', (e) => {
      if (this.quitting) return;
      // ⌘W and the red button hide it: the terminals keep running and come back as they were.
      e.preventDefault();
      this.win.hide();
    });
    this.win.on('focus', () => { this.giveFocus(); });
    this.win.on('resize', () => { this.place(); this.saveFrame(); });
    this.win.on('move', () => { this.saveFrame(); });
    this.win.once('ready-to-show', () => { this.win.show(); });
    void loadAppPage(wc, 'window');
  }

  /** One of the app's own pages: no navigating away, no new windows, and focus followed. */
  addPage(wc: WebContents, page: PageKind): void {
    this.pages.set(wc, page);
    for (const f of this.contentsHooks) f(wc, page);
    // Only the page itself, as when Vite reloads it in `npm run dev`.
    wc.on('will-navigate', (e) => { if (!samePage(e.url, wc.getURL())) e.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.once('destroyed', () => { this.pages.delete(wc); });
    wc.on('focus', () => { this.focusOwner = wc; this.keepModal(wc); });
  }

  /** Day or Night behind the window's page and every view, for what shows before a page draws. */
  paint(colour: string): void {
    this.win.setBackgroundColor(colour);
    for (const v of this.viewOf.values()) v.setBackgroundColor(colour);
  }

  /** A view (a terminal, the viewer): focus it gets comes back to it when the window becomes key again. */
  addView(view: WebContentsView, kind: ViewKind): void {
    const wc = view.webContents;
    this.viewOf.set(wc, view);
    this.viewKind.set(wc, kind);
    for (const f of this.contentsHooks) f(wc, kind);
    wc.on('focus', () => { this.focusOwner = wc; this.lastView = wc; this.keepModal(wc); });
    wc.once('destroyed', () => { this.viewOf.delete(wc); this.viewKind.delete(wc); if (this.lastView === wc) this.lastView = null; });
  }

  /**
   * The last view focused, while it is on screen. Switched to a session that isn't running (or
   * not yet loaded), its terminal is hidden: keys must not go on reaching it there.
   */
  private shownLastView(): WebContents | null {
    const wc = this.lastView;
    return wc !== null && !wc.isDestroyed() && this.viewOf.get(wc)?.getVisible() === true ? wc : null;
  }

  /** The view (a terminal, the viewer) that last had focus, if any. */
  get lastFocusedView(): WebContents | null { return this.lastView !== null && !this.lastView.isDestroyed() ? this.lastView : null; }

  /** What has focus in the window (the app may be in the background). */
  get focused(): WebContents { return this.focusOwner.isDestroyed() ? this.win.webContents : this.focusOwner; }

  /** After a click in the sidebar: focus goes back to the view that had it. */
  restoreFocus(): void {
    const wc = this.shownLastView();
    if (this.modal === null && wc !== null && !wc.isFocused()) wc.focus();
  }

  /** A view wants focus (it loaded, or was switched to). While the overlay is up it gets it after. */
  focusView(wc: WebContents): void {
    if (this.modal !== null) { this.lastView = wc; return; }
    if (!wc.isFocused()) wc.focus();
  }

  /** The overlay came up (it takes focus) or went (the last view gets it back if it is on screen, else the window's page). */
  setModal(wc: WebContents | null): void {
    this.modal = wc;
    if (wc !== null) { wc.focus(); return; }
    (this.shownLastView() ?? this.win.webContents).focus();
  }

  /**
   * `wc` got the keys: while the overlay is up it gets them back. The window's page can be given
   * them as the window becomes key, just after the overlay came up, and what is typed next would
   * go there. Not at once: another focus inside this one's event would be lost.
   */
  private keepModal(wc: WebContents): void {
    const modal = this.modal;
    if (modal === null || wc === modal) return;
    setImmediate(() => {
      // A window no longer key gets it right when it is again (`giveFocus`); focusing now would bring it to the front.
      if (this.modal !== modal || modal.isDestroyed() || this.win.isDestroyed() || !this.win.isFocused()) return;
      if (!modal.isFocused()) modal.focus();
    });
  }

  /** The keys go back to a view that had them before something covered it, if it is still on screen; else to the window's page. */
  giveBack(wc: WebContents | null): void {
    if (this.modal !== null) return;
    const to = wc !== null && !wc.isDestroyed() && this.viewOf.get(wc)?.getVisible() === true ? wc : this.win.webContents;
    if (!to.isFocused()) to.focus();
  }

  private giveFocus(): void {
    let wc = this.modal ?? this.focusOwner;
    // A view hidden since (a session switched away from) gives way to the window's page.
    if (wc.isDestroyed() || this.viewOf.get(wc)?.getVisible() === false) wc = this.focusOwner = this.win.webContents;
    if (!wc.isFocused()) wc.focus();
  }

  private readonly holders: ((on: boolean) => void)[] = [];

  /** A divider is being dragged (`PageRequest` holdResizes). */
  holdResizes(on: boolean): void { for (const f of this.holders) f(on); }

  onHold(f: (on: boolean) => void): void { this.holders.push(f); }

  /** Called with the bounds of everything, and the snapshot, after each change; a view module places its views. */
  onLayout(f: (l: Layout, s: Snapshot | null) => void): void {
    this.placers.push(f);
    f(this.layout(), this.snapshot);
  }

  /** For every page and view of the window, those there now and those to come (keys). */
  eachContents(f: (wc: WebContents, kind: KeyFrom) => void): void {
    this.contentsHooks.push(f);
    for (const [wc, page] of this.pages) f(wc, page);
    for (const [wc, kind] of this.viewKind) f(wc, kind);
  }

  get current(): Snapshot | null { return this.snapshot; }

  update(s: Snapshot): void {
    this.snapshot = s;
    const title = windowTitle(s);
    if (this.win.getTitle() !== title) this.win.setTitle(title);
    this.place();
  }

  layoutInput(): LayoutInput {
    const [width = 0, height = 0] = this.win.getContentSize();
    const s = this.snapshot;
    return {
      width, height,
      sidebarHidden: s?.settings.sidebarHidden ?? false,
      sidebarWidth: s?.settings.sidebarWidth ?? 260,
      viewer: s === null || s.viewer.tabs.length === 0 ? null : { shown: s.viewer.shown, filling: s.viewer.filling, width: s.viewer.width },
      corner: s === null ? null : this.cornerSize(s),
    };
  }

  layout(): Layout { return layout(this.layoutInput()); }

  /** Places every view again: what they depend on changed outside a snapshot. */
  relayout(): void { this.place(); }

  private place(): void {
    if (this.win.isDestroyed()) return;
    const l = this.layout();
    for (const f of this.placers) f(l, this.snapshot);
  }

  show(): void {
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  private saveFrame(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.win.isDestroyed() || this.win.isFullScreen()) return;
      this.settings.set(frameKey, this.win.getNormalBounds());
    }, 300);
  }
}
