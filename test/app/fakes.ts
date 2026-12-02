// Stand-ins for Electron's pieces (src/app/platform.ts) that record what the store asks of them.
import type { Notice } from '../../src/core/attention';
import type { PreviewMode } from '../../src/core/path-preview';
import type { ScreenRow } from '../../src/core/paths-on-screen';
import type { WebCookie } from '../../src/core/web-sign-in';
import type { Platform } from '../../src/app/platform';
import type { Fetch } from '../../src/host/web-sign-in';
import { freePort } from '../thismac/harness';

export interface Recorded {
  posted: Notice[];
  withdrawn: string[];
  badges: number[];
  beeps: number;
  clipboard: string[];
  opened: string[];
  viewer: { host: string; path: string; line: number | null }[];
  drops: string[];
  dropAll: string[];
  reloads: string[];
  looks: { fontDelta: number; previewMode: PreviewMode }[];
  pasted: { host: string; session: string; text: string }[];
  revealed: string[];
  cookies: Map<string, WebCookie | null>;
}

export interface FakePlatform extends Platform {
  rec: Recorded;
  /** What a session's terminal shows, by `host\tsession`, for Open File. */
  screens: Map<string, ScreenRow[]>;
  /** The settings as they stand: 0.2's UserDefaults. */
  values: Map<string, unknown>;
  /** What `focus()` answers. */
  screen: { active: boolean; windowShown: boolean };
  /** The clock; `null` follows the real one. */
  clock: { at: number | null };
}

const noDownloads: Fetch = () => Promise.reject(new Error('no downloads in tests'));

export function fakePlatform(o: { settings?: Record<string, unknown>; fetch?: Fetch } = {}): FakePlatform {
  const rec: Recorded = {
    posted: [], withdrawn: [], badges: [], beeps: 0, clipboard: [], opened: [], viewer: [], drops: [], dropAll: [], reloads: [], looks: [], pasted: [], revealed: [], cookies: new Map(),
  };
  const values = new Map(Object.entries(o.settings ?? {}));
  const screen = { active: false, windowShown: true };
  const clock: { at: number | null } = { at: null };
  const screens = new Map<string, ScreenRow[]>();
  return {
    rec, values, screen, clock, screens,
    cookies: (host) => ({
      replace: (c) => { rec.cookies.set(host, c); return Promise.resolve(); },
      clear: () => { rec.cookies.set(host, null); return Promise.resolve(); },
    }),
    terminals: {
      drop: (host, session) => { rec.drops.push(`${host}\t${session}`); return Promise.resolve(); },
      dropAll: (host) => { rec.dropAll.push(host); },
      reload: (host) => { rec.reloads.push(host); },
      look: (l) => { rec.looks.push(l); },
      paste: (host, session, text) => { rec.pasted.push({ host, session, text }); },
      screenRows: (host, session) => Promise.resolve(screens.get(`${host}\t${session}`) ?? []),
    },
    notifications: {
      post: (n) => { rec.posted.push(n); },
      withdraw: (keys) => { rec.withdrawn.push(...keys); },
      badge: (n) => { if (rec.badges.at(-1) !== n) rec.badges.push(n); },
    },
    openInViewer: (host, path, line) => { rec.viewer.push({ host, path, line }); },
    beep: () => { rec.beeps += 1; },
    openPath: (path) => { rec.opened.push(path); return Promise.resolve(true); },
    writeClipboard: (text) => { rec.clipboard.push(text); },
    reveal: (path) => { rec.revealed.push(path); },
    settings: { get: (k) => values.get(k), set: (k, v) => { values.set(k, v); } },
    now: () => clock.at ?? Date.now(),
    fetch: o.fetch ?? ((url, init) => fetch(url, init)),
    downloads: noDownloads,
    freePort,
    focus: () => ({ ...screen }),
  };
}
