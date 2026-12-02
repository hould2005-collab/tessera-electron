// The menu bar and the context menus, built from `src/core/menus.ts`: main only turns the data
// into Electron menus and does what a click asks (an intent, or one of its own actions). In the
// test profile context menus aren't shown but kept, and a test clicks their items by id.

import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import type { Store } from '../app/store';
import type { FileRef, Snapshot } from '../core/api';
import type { ContextMenu } from '../core/app-page';
import { allItems, contextMenu, menuBar, pathMenu, type MainAction, type MenuEntry, type MenuItem, type TopMenu } from '../core/menus';
import type { PageHit } from '../core/terminal-page';
import type { TerminalPool } from './terminals';
import type { AppWindow } from './window';

export interface MenusDeps {
  store: Store;
  window: AppWindow;
  terminals: TerminalPool;
  /** The test profile: context menus are kept for the test, not shown. */
  record: boolean;
  log(line: string): void;
}

export class Menus {
  private shownBar = '';
  private bar: TopMenu[] = [];
  /** The last context menu (the test profile's, which isn't shown). */
  lastContext: MenuEntry[] | null = null;

  constructor(private readonly d: MenusDeps) {
    d.terminals.pathMenu = (host, session, hit) => { this.showPath(host, session, hit); };
  }

  /** The menu bar for this snapshot; built again only when what it shows changed. */
  update(s: Snapshot): void {
    const bar = menuBar(s);
    const key = JSON.stringify(bar);
    if (key === this.shownBar) return;
    this.shownBar = key;
    this.bar = bar;
    Menu.setApplicationMenu(Menu.buildFromTemplate(bar.map((m) => ({ id: m.id, label: m.title, submenu: this.template(m.items) }))));
  }

  /** A menu a page asked for, at a point of the window's page or at the pointer. */
  showContext(m: ContextMenu, at: { x: number; y: number } | undefined): void {
    const s = this.d.window.current;
    if (s !== null) this.popup(contextMenu(s, m), at);
  }

  /** A right-click on a path in a terminal: the terminal's own host and session, never a page's word for them. */
  private showPath(host: string, session: string, hit: PageHit): void {
    const s = this.d.window.current;
    if (s !== null) this.popup(pathMenu(s, { host, path: hit.path, line: hit.line, isDirectory: hit.dir, session }));
  }

  /** A right-click on a file's link in the viewer: the document's own host, never one its page names. */
  showFile(f: FileRef): void {
    const s = this.d.window.current;
    if (s !== null) this.popup(pathMenu(s, f));
  }

  private popup(entries: MenuEntry[], at?: { x: number; y: number }): void {
    if (entries.length === 0) return;
    if (this.d.record) { this.lastContext = entries; return; }
    const win = this.d.window.win;
    Menu.buildFromTemplate(this.template(entries)).popup({ window: win, ...(at === undefined ? {} : { x: Math.round(at.x), y: Math.round(at.y) }) });
  }

  /** Clicks an item by id, as a person would: the last context menu's, else the menu bar's (tests). */
  click(id: string): boolean {
    const it = allItems(this.lastContext ?? []).find((x) => x.id === id);
    if (it !== undefined) {
      this.lastContext = null;
      if (!it.enabled) return false;
      this.run(it);
      return true;
    }
    const item = allItems(this.bar.flatMap((m) => m.items)).find((x) => x.id === id);
    // Electron's own items (roles) aren't the app's to click.
    if (item?.enabled !== true || item.role !== undefined) return false;
    this.run(item);
    return true;
  }

  private template(entries: readonly MenuEntry[]): MenuItemConstructorOptions[] {
    return entries.map((e): MenuItemConstructorOptions => {
      if (e === 'separator') return { type: 'separator' };
      const o: MenuItemConstructorOptions = { id: e.id, label: e.title, enabled: e.enabled };
      if (e.accelerator !== undefined) {
        o.accelerator = e.accelerator;
        // ⌃⇥ is caught before the menu (keys.ts): shown, not registered.
        if (e.shownOnly === true) o.registerAccelerator = false;
      }
      if (e.type !== undefined) { o.type = e.type; o.checked = e.checked ?? false; }
      if (e.role !== undefined) {
        o.role = e.role;
        return o;
      }
      if (e.submenu !== undefined) { o.submenu = this.template(e.submenu); return o; }
      o.click = (mi) => {
        // Electron ticks a checkbox as it is clicked. The menu is built again only when the app's
        // state changes, which an item that asks first (Full Access) doesn't do until answered.
        if (e.type === 'checkbox') mi.checked = e.checked ?? false;
        this.run(e);
      };
      return o;
    });
  }

  private run(it: MenuItem): void {
    if (it.intent !== undefined) {
      this.d.store.dispatch(it.intent).catch((err: unknown) => { this.d.log(`menu ${it.id}: ${String(err)}`); });
    } else if (it.main !== undefined) {
      this.main(it.main);
    }
  }

  private main(a: MainAction): void {
    switch (a) {
      case 'about': app.showAboutPanel(); break;
      case 'closeWindow': this.d.window.win.close(); break;
      case 'paste': this.paste('smart'); break;
      case 'pasteIntoFolder': this.paste('intoFolder'); break;
      case 'pasteAsPaths': this.paste('asPaths'); break;
    }
  }

  /** ⌘V into a terminal checks the pasteboard for files first; anywhere else it is a paste. */
  private paste(mode: 'smart' | 'intoFolder' | 'asPaths'): void {
    const wc = this.d.window.focused;
    if (this.d.terminals.isTerminal(wc)) {
      this.d.terminals.pasteFromClipboard(mode).catch((err: unknown) => { this.d.log(`paste: ${String(err)}`); });
    } else {
      wc.paste();
    }
  }
}
