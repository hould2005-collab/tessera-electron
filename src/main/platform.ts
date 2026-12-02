// The store's Electron pieces (src/app/platform.ts). In the test profile the clipboard,
// notifications, the badge, beeps and opening files are recorded instead, so tests never touch
// the user's clipboard or Notification Center; Playwright reads them from `tesseraTest`.

import { createServer, type AddressInfo } from 'node:net';
import { app, BrowserWindow, clipboard, net, Notification, session, shell } from 'electron';
import type { Platform, Settings, Terminals } from '../app/platform';
import type { Notice } from '../core/attention';
import type { Intent } from '../core/api';
import { hostPartition } from '../core/terminal-page';

export interface Recorded {
  clipboard: string[];
  /** Links that would have gone to the browser. */
  external: string[];
  posted: Notice[];
  withdrawn: string[];
  badges: number[];
  beeps: number;
  opened: string[];
  /** Files that would have been shown in Finder. */
  revealed: string[];
  viewer: { host: string; path: string; line: number | null; session: string | null }[];
}

export interface MainPlatformDeps {
  settings: Settings;
  terminals: Terminals;
  /** The window, once it is made. */
  window(): BrowserWindow | null;
  /** The viewer (M3 step 6). */
  openInViewer(host: string, path: string, line: number | null, session: string | null): void;
  /** A notification was clicked: the store goes to its agent. */
  dispatch(i: Intent): void;
  log(line: string): void;
  record: boolean;
}

export interface MainPlatform extends Platform {
  recorded: Recorded | null;
  /** A web page or mail link, to the person's browser. */
  openExternal(url: string): void;
}

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

export function electronPlatform(d: MainPlatformDeps): MainPlatform {
  const recorded: Recorded | null = d.record
    ? { clipboard: [], external: [], posted: [], withdrawn: [], badges: [], beeps: 0, opened: [], revealed: [], viewer: [] }
    : null;
  // Kept so a notification isn't collected while it is on screen, and its click still arrives.
  const shown = new Map<string, Notification>();

  const post = (n: Notice): void => {
    if (recorded !== null) { recorded.posted.push(n); return; }
    if (!Notification.isSupported()) return;
    const note = new Notification({ id: n.key, title: n.title, subtitle: n.subtitle, body: n.body, silent: !n.sound });
    note.on('click', () => {
      shown.delete(n.key);
      const w = d.window();
      if (w !== null) { w.show(); w.focus(); }
      d.dispatch({ kind: 'focusAgent', host: n.host, session: n.session, paneID: n.paneID });
    });
    note.on('close', () => { if (shown.get(n.key) === note) shown.delete(n.key); });
    // An unsigned build isn't allowed to post (TESTING.md, step 0): the badge, Waiting on you
    // and ⌘J still show it.
    note.on('failed', (_e, error) => { d.log(`notification failed: ${error}`); });
    shown.set(n.key, note);
    note.show();
  };

  return {
    recorded,
    openExternal: (url) => {
      if (recorded !== null) { recorded.external.push(url); return; }
      shell.openExternal(url).catch((e: unknown) => { d.log(`couldn't open ${url}: ${String(e)}`); });
    },
    cookies: (host) => {
      const jar = session.fromPartition(hostPartition(host)).cookies;
      return {
        replace: async (c) => {
          for (const old of await jar.get({ url: c.url })) await jar.remove(c.url, old.name);
          await jar.set({
            url: c.url, name: c.name, value: c.value, path: c.path, httpOnly: c.httpOnly, sameSite: c.sameSite,
            ...(c.expirationDate === null ? {} : { expirationDate: c.expirationDate }),
          });
        },
        clear: () => session.fromPartition(hostPartition(host)).clearStorageData({ storages: ['cookies'] }),
      };
    },
    terminals: d.terminals,
    notifications: {
      post,
      withdraw: (keys) => {
        if (recorded !== null) { recorded.withdrawn.push(...keys); return; }
        for (const k of keys) shown.delete(k);
        if (keys.length > 0) Notification.remove([...keys]);
      },
      badge: (n) => {
        if (recorded !== null) { if (recorded.badges.at(-1) !== n) recorded.badges.push(n); return; }
        app.dock?.setBadge(n > 0 ? String(n) : '');
      },
    },
    openInViewer: (host, path, line, s) => {
      recorded?.viewer.push({ host, path, line, session: s });
      d.openInViewer(host, path, line, s);
    },
    beep: () => { if (recorded !== null) recorded.beeps += 1; else shell.beep(); },
    openPath: async (path) => {
      if (recorded !== null) { recorded.opened.push(path); return true; }
      return (await shell.openPath(path)) === '';
    },
    reveal: (path) => { if (recorded !== null) recorded.revealed.push(path); else shell.showItemInFolder(path); },
    writeClipboard: (text) => {
      if (recorded !== null) { recorded.clipboard.push(text); return; }
      clipboard.writeText(text).catch((e: unknown) => { d.log(`couldn't write the clipboard: ${String(e)}`); });
    },
    settings: d.settings,
    now: () => Date.now(),
    // Node's fetch for the hosts' web servers on 127.0.0.1: no proxy, and the login's Set-Cookie headers.
    fetch: (url, init) => fetch(url, init),
    downloads: (url, init) => net.fetch(url, init),
    freePort,
    focus: () => {
      const w = d.window();
      return { active: BrowserWindow.getFocusedWindow() !== null, windowShown: w !== null && w.isVisible() && !w.isMinimized() };
    },
  };
}
