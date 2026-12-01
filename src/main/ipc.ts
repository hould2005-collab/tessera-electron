// The app's pages and the store: snapshots out, intents and requests in. Only the app's own
// pages are answered (`AppWindow.pages`); a terminal or viewer page can't reach these channels.

import { ipcMain } from 'electron';
import type { Store } from '../app/store';
import type { Intent } from '../core/api';
import { appChannels, isMessage, type Hello, type PageRequest } from '../core/app-page';
import type { AppWindow } from './window';

export function connectPages(store: Store, w: AppWindow, log: (line: string) => void): void {
  let seq = 0;
  ipcMain.handle(appChannels.hello, (e): Hello => {
    const page = w.pages.get(e.sender);
    if (page === undefined) throw new Error('not an app page');
    return { page, seq, snapshot: store.snapshot() };
  });
  ipcMain.on(appChannels.intent, (e, i: unknown) => {
    if (!w.pages.has(e.sender) || !isMessage(i)) return;
    store.dispatch(i as Intent).catch((err: unknown) => { log(`intent ${i.kind} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`); });
  });
  ipcMain.on(appChannels.request, (e, r: unknown) => {
    if (!w.pages.has(e.sender) || !isMessage(r)) return;
    request(w, r as PageRequest);
  });
  w.update(store.snapshot());
  store.subscribe((s) => {
    seq += 1;
    w.update(s);
    for (const wc of w.pages.keys()) if (!wc.isDestroyed()) wc.send(appChannels.snapshot, s, seq);
  });
}

function request(w: AppWindow, r: PageRequest): void {
  switch (r.kind) {
    case 'restoreFocus': w.restoreFocus(); break;
    case 'holdResizes': w.holdResizes(r.on); break;
  }
}
