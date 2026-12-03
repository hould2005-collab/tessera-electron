// What the store needs from Electron, as interfaces, so a test runs the whole app minus its
// windows (test/app/fakes.ts). M3's main process implements them.

import type { Appearance } from '../core/appearance';
import type { Notice } from '../core/attention';
import type { Picture, PictureWhat } from '../core/hover-preview';
import type { ScreenRow } from '../core/paths-on-screen';
import type { PreviewMode } from '../core/path-preview';
import type { CookieJar } from '../host/host';
import type { Fetch } from '../host/web-sign-in';

/** 0.2's UserDefaults: `systemPreferences` in the packaged standard build, a file elsewhere. */
export interface Settings {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** The terminal views (one per open session). */
export interface Terminals {
  /**
   * Its view goes: the session ended, was quit, or turned the web client away. Done once the
   * page is gone: one still open connects again when its session ends, and zellij's web server
   * starts a session a page connects to.
   */
  drop(host: string, session: string): Promise<void>;
  dropAll(host: string): void;
  /** A host's pages load again: a new tunnel port or cookie. */
  reload(host: string): void;
  /** View ▸ font size and hover previews, for the open pages and the next ones. */
  look(l: { fontDelta: number; previewMode: PreviewMode }): void;
  /** Text into a session's terminal as a paste (bracketed when the program asked). */
  paste(host: string, session: string, text: string): void;
  /** The words on screen that could be files, by row (Open File's list); none when it isn't loaded. */
  screenRows(host: string, session: string): Promise<ScreenRow[]>;
}

export interface Notifications {
  post(n: Notice): void;
  withdraw(keys: readonly string[]): void;
  /** The Dock's number; 0 clears it. */
  badge(n: number): void;
}

/** A picture made small for a hover preview (PNG), and what it is. */
export interface Thumbnail { png: Uint8Array; what: PictureWhat }

export interface Platform {
  /** The cookie jar of a host's partition. */
  cookies(host: string): CookieJar;
  terminals: Terminals;
  notifications: Notifications;
  beep(): void;
  /** Opens a file of this Mac with its app (Edit Shell Setup Prompt). */
  openPath(path: string): Promise<boolean>;
  /** Opens a file of this Mac with the app named (`open -a`): TextEdit, when no app opens it. */
  openWith(path: string, app: string): Promise<boolean>;
  writeClipboard(text: string): void;
  /**
   * A file or folder of this Mac on the clipboard, as Finder's Copy puts it (Copy “name”);
   * `picture`: its picture too.
   */
  copyItem(path: string, isDirectory: boolean, picture: { png: boolean } | null): Promise<boolean>;
  /** Shows a file of this Mac in Finder (a finished download, Show in Finder). */
  reveal(path: string): void;
  /** Bounces Downloads in the Dock, as a browser's download does. */
  downloadFinished(path: string): void;
  /** A picture of these bytes (`ext` says what they are), small; null when it can't be drawn. */
  thumbnail(data: Uint8Array, picture: Picture, ext: string): Promise<Thumbnail | null>;
  settings: Settings;
  now(): number;
  /** To hosts' web servers on 127.0.0.1. */
  fetch: Fetch;
  /** To GitHub, for the relay: Electron's `net.fetch`, so the system proxy holds. */
  downloads: Fetch;
  freePort(): Promise<number>;
  /** Whether the app is in front, and a window of it is shown (not hidden or minimised). */
  focus(): { active: boolean; windowShown: boolean };
  /** Day, Night or macOS's for every page (Electron's `nativeTheme`); main says the result back (`Store.hueChanged`). */
  appearance(a: Appearance): void;
}
