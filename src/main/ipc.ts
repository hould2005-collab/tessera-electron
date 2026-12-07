// The app's pages and the store: snapshots out, intents, queries and requests in. Only the app's own
// pages are answered (`AppWindow.pages`); a terminal or viewer page can't reach these channels.

import { ipcMain } from 'electron';
import type { Store } from '../app/store';
import type { Intent, Query } from '../core/api';
import { appChannels, isMessage, type Hello, type PageRequest } from '../core/app-page';
import { pageVia } from '../core/usage';
import type { Menus } from './menu';
import type { Overlays } from './overlays';
import type { TerminalPool } from './terminals';
import type { AppWindow } from './window';

export interface PagesDeps { menus: Menus; terminals: TerminalPool; overlays: Overlays; log: (line: string) => void }

export function connectPages(store: Store, w: AppWindow, d: PagesDeps): void {
  const { log } = d;
  let seq = 0;
  ipcMain.handle(appChannels.hello, (e): Hello => {
    const page = w.pages.get(e.sender);
    if (page === undefined) throw new Error('not an app page');
    return { page, seq, snapshot: store.snapshot() };
  });
  ipcMain.on(appChannels.intent, (e, i: unknown, counted: unknown) => {
    const page = w.pages.get(e.sender);
    if (page === undefined || !isMessage(i)) return;
    store.dispatch(i as Intent, pageVia(page, counted)).catch((err: unknown) => { log(`intent ${i.kind} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`); });
  });
  ipcMain.handle(appChannels.query, (e, q: unknown) => {
    if (!w.pages.has(e.sender) || !isMessage(q)) throw new Error('not an app page');
    return store.ask(q as Query);
  });
  ipcMain.on(appChannels.request, (e, r: unknown) => {
    if (!w.pages.has(e.sender) || !isMessage(r)) return;
    try { request(store, w, d, r as PageRequest); } catch (err) { log(`request ${r.kind} failed: ${String(err)}`); }
  });
  w.update(store.snapshot());
  d.menus.update(store.snapshot());
  store.subscribe((s) => {
    seq += 1;
    w.update(s);
    d.menus.update(s);
    for (const wc of w.pages.keys()) if (!wc.isDestroyed()) wc.send(appChannels.snapshot, s, seq);
  });
}

function request(store: Store, w: AppWindow, d: PagesDeps, r: PageRequest): void {
  switch (r.kind) {
    case 'restoreFocus': w.restoreFocus(); break;
    case 'holdResizes': w.holdResizes(r.on); break;
    case 'menu': d.menus.showContext(r.menu, r.at); break;
    case 'folderMenu': d.menus.showFolder(r.tab, r.at).catch((err: unknown) => { d.log(`folder menu: ${String(err)}`); }); break;
    case 'cornerSize':
      if (Number.isFinite(r.width) && Number.isFinite(r.height)) d.overlays.cornerMeasured(Math.ceil(r.width), Math.ceil(r.height));
      break;
    case 'turnOnSharing': {
      // The size the session's terminal will have, where the refused panel is now.
      const l = w.layout();
      const { cols, rows } = d.terminals.sharingGrid(l.terminal ?? l.detail);
      store.dispatch({ kind: 'turnOnSharing', ref: r.ref, cols, rows }, 'mouse').catch((err: unknown) => { d.log(`turn on sharing: ${String(err)}`); });
      break;
    }
  }
}
