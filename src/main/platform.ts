// The store's Electron pieces (src/app/platform.ts). In the test profile the clipboard,
// notifications, the badge, beeps, opening files and the Dock's downloads are recorded instead,
// and files copied go to a pasteboard of the test's own, so tests never touch the user's
// clipboard or Notification Center; Playwright reads them from `tesseraTest`.

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { app, BrowserWindow, clipboard, nativeImage, net, Notification, session, shell } from 'electron';
import { putItem } from '../app/pasteboard';
import { pictureWhat } from '../app/pictures';
import type { Platform, Settings, Terminals, Thumbnail } from '../app/platform';
import type { Picture } from '../core/hover-preview';
import { setAppearance } from './appearance';
import type { Notice } from '../core/attention';
import type { Intent } from '../core/api';
import type { Via } from '../core/usage';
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
  /** Downloads that would have bounced the Dock. */
  downloaded: string[];
}

export interface MainPlatformDeps {
  settings: Settings;
  terminals: Terminals;
  /** The window, once it is made. */
  window(): BrowserWindow | null;
  /** Brings the window back as the Dock does: out of the Dock if minimised, then in front. */
  showWindow(): void;
  /** A notification was clicked: the store goes to its agent. */
  dispatch(i: Intent, via: Via): void;
  log(line: string): void;
  record: boolean;
  /** The pasteboard Copy “name” writes: null is the Mac's own; tests name one of their own. */
  pasteboard: string | null;
  /** The profile's temp folder, where a preview's picture is drawn from. */
  temp: string;
}

export interface MainPlatform extends Platform {
  recorded: Recorded | null;
  /** A web page or mail link, to the person's browser. */
  openExternal(url: string): void;
  /** A notification was clicked: the window shows and goes to its agent. Tests call it as a click would. */
  notificationClicked(n: Notice): void;
}

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

/**
 * QuickLook's picture of the bytes, drawn from a copy in `folder`: any image format the Mac
 * reads, and a PDF's first page. 0.2 drew them with ImageIO and PDFKit at these sizes.
 */
async function thumbnail(folder: string, data: Uint8Array, picture: Picture, ext: string): Promise<Thumbnail | null> {
  const file = join(folder, `${randomUUID()}.${ext}`);
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(file, data);
    const box = picture === 'pdf' ? { width: 560, height: 720 } : { width: 720, height: 720 };
    const [image, what] = await Promise.all([nativeImage.createThumbnailFromPath(file, box), pictureWhat(picture, file)]);
    // Not read as a picture: QuickLook may still give the file's icon, which isn't a preview.
    if (what === null || image.isEmpty()) return null;
    // QuickLook draws at the screen's scale (1440 pixels on a Retina Mac); 0.2's limits are pixels.
    const drawn = nativeImage.createFromBuffer(image.toPNG());
    const { width, height } = drawn.getSize();
    const k = Math.min(1, box.width / width, box.height / height);
    const out = k < 1 ? drawn.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' }) : drawn;
    return { png: out.toPNG(), what };
  } catch {
    return null;
  } finally {
    await rm(file, { force: true });
  }
}

export function electronPlatform(d: MainPlatformDeps): MainPlatform {
  const recorded: Recorded | null = d.record
    ? { clipboard: [], external: [], posted: [], withdrawn: [], badges: [], beeps: 0, opened: [], revealed: [], downloaded: [] }
    : null;
  // Kept so a notification isn't collected while it is on screen, and its click still arrives.
  const shown = new Map<string, Notification>();

  const clicked = (n: Notice): void => {
    d.showWindow();
    d.dispatch({ kind: 'focusAgent', host: n.host, session: n.session, paneID: n.paneID }, 'notification');
  };

  const post = (n: Notice): void => {
    if (recorded !== null) { recorded.posted.push(n); return; }
    if (!Notification.isSupported()) return;
    const note = new Notification({ id: n.key, title: n.title, subtitle: n.subtitle, body: n.body, silent: !n.sound });
    note.on('click', () => {
      shown.delete(n.key);
      clicked(n);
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
    notificationClicked: clicked,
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
    beep: () => { if (recorded !== null) recorded.beeps += 1; else shell.beep(); },
    openPath: async (path) => {
      if (recorded !== null) { recorded.opened.push(path); return true; }
      return (await shell.openPath(path)) === '';
    },
    openWith: (path, appName) => {
      if (recorded !== null) { recorded.opened.push(`${appName}: ${path}`); return Promise.resolve(true); }
      return new Promise((resolve) => {
        execFile('/usr/bin/open', ['-a', appName, path], (e) => {
          if (e !== null) d.log(`couldn't open ${path} with ${appName}: ${e.message}`);
          resolve(e === null);
        });
      });
    },
    reveal: (path) => { if (recorded !== null) recorded.revealed.push(path); else shell.showItemInFolder(path); },
    downloadFinished: (path) => { if (recorded !== null) recorded.downloaded.push(path); else app.dock?.downloadFinished(path); },
    copyItem: (path, isDirectory, picture) => putItem(d.pasteboard, path, isDirectory, picture),
    thumbnail: (data, picture, ext) => thumbnail(join(d.temp, 'previews'), data, picture, ext),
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
    appearance: setAppearance,
  };
}
