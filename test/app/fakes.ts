// Stand-ins for Electron's pieces (src/app/platform.ts) that record what the store asks of them.
import { isSettingsKey } from '../../src/core/settings-file';
import type { AgentLink } from '../../src/app/conversations';
import type { LinkState, Stuck } from '../../src/core/agent-link';
import type { Result } from '../../src/core/cli';
import { applyEvents, emptyConversation, type Conversation, type ConversationEvent, type Turn } from '../../src/core/conversation';
import type { Notice } from '../../src/core/attention';
import type { Picture } from '../../src/core/hover-preview';
import type { PreviewMode } from '../../src/core/path-preview';
import type { ScreenRow } from '../../src/core/paths-on-screen';
import type { WebCookie } from '../../src/core/web-sign-in';
import type { Platform, Thumbnail } from '../../src/app/platform';
import type { Fetch } from '../../src/host/web-sign-in';
import { freePort } from '../thismac/harness';

export interface Recorded {
  /** The appearances asked of Electron. */
  appearances: string[];
  posted: Notice[];
  withdrawn: string[];
  badges: number[];
  beeps: number;
  clipboard: string[];
  opened: string[];
  drops: string[];
  dropAll: string[];
  reloads: string[];
  looks: { fontDelta: number; previewMode: PreviewMode }[];
  pasted: { host: string; session: string; text: string }[];
  revealed: string[];
  /** Copy “name”: what went on the clipboard as a file. */
  items: { path: string; isDirectory: boolean; picture: { png: boolean } | null }[];
  downloaded: string[];
  thumbnails: { picture: Picture; ext: string; bytes: number }[];
  cookies: Map<string, WebCookie | null>;
}

export interface FakePlatform extends Platform {
  rec: Recorded;
  /** What a session's terminal shows, by `host\tsession`, for Open File. */
  screens: Map<string, ScreenRow[]>;
  /** The settings as they stand. */
  values: Map<string, unknown>;
  /** What `focus()` answers. */
  screen: { active: boolean; windowShown: boolean };
  /** The clock; `null` follows the real one. */
  clock: { at: number | null };
  /** What `thumbnail` answers. */
  picture: { answer: Thumbnail | null };
  /** What `openPath` answers: false when no app opens the file. */
  opens: { answer: boolean };
}

const noDownloads: Fetch = () => Promise.reject(new Error('no downloads in tests'));

export function fakePlatform(o: { settings?: Record<string, unknown>; fetch?: Fetch } = {}): FakePlatform {
  const rec: Recorded = {
    appearances: [], posted: [], withdrawn: [], badges: [], beeps: 0, clipboard: [], opened: [], drops: [], dropAll: [], reloads: [], looks: [], pasted: [], revealed: [], items: [], downloaded: [], thumbnails: [], cookies: new Map(),
  };
  const picture: { answer: Thumbnail | null } = { answer: { png: new Uint8Array([1, 2, 3]), what: { kind: 'image', width: 40, height: 30 } } };
  const values = new Map(Object.entries(o.settings ?? {}));
  const screen = { active: false, windowShown: true };
  const clock: { at: number | null } = { at: null };
  const screens = new Map<string, ScreenRow[]>();
  const opens = { answer: true };
  return {
    rec, values, screen, clock, screens, picture, opens,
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
    beep: () => { rec.beeps += 1; },
    openPath: (path) => { rec.opened.push(path); return Promise.resolve(opens.answer); },
    openWith: (path, app) => { rec.opened.push(`${app}: ${path}`); return Promise.resolve(true); },
    writeClipboard: (text) => { rec.clipboard.push(text); },
    reveal: (path) => { rec.revealed.push(path); },
    copyItem: (path, isDirectory, pic) => { rec.items.push({ path, isDirectory, picture: pic }); return Promise.resolve(true); },
    downloadFinished: (path) => { rec.downloaded.push(path); },
    thumbnail: (data, pic, ext) => { rec.thumbnails.push({ picture: pic, ext, bytes: data.length }); return Promise.resolve(picture.answer); },
    // As `FileSettings`: a key the table doesn't have isn't a setting.
    settings: {
      get: (k) => { if (!isSettingsKey(k)) throw new Error(`${k} isn't a setting`); return values.get(k); },
      set: (k, v) => { if (!isSettingsKey(k)) throw new Error(`${k} isn't a setting`); values.set(k, v); },
    },
    now: () => clock.at ?? Date.now(),
    fetch: o.fetch ?? ((url, init) => fetch(url, init)),
    downloads: noDownloads,
    freePort,
    focus: () => ({ ...screen }),
    appearance: (a) => { rec.appearances.push(a); },
  };
}

/** A stand-in for an agent's link on a host (HostAgentLink): conversations the test sets, calls recorded. */
export class FakeLink implements AgentLink {
  onChanged: (threadId: string) => void = () => undefined;
  onState: () => void = () => undefined;
  state: LinkState = { kind: 'on', version: '0.136.0-alpha.2' };
  readonly calls: string[] = [];
  readonly convs = new Map<string, Conversation>();
  /** What the next startThread gives. */
  next: Result<string> = { ok: true, value: 'thread-1' };
  answers = true;
  /** Threads whose history is in: started, or resumed (`resume`), as the real link has it. */
  readonly had = new Set<string>();

  conversation(threadId: string): Conversation | null { return this.convs.get(threadId) ?? null; }
  loaded(threadId: string): boolean { return this.had.has(threadId); }
  /** Threads that are over, with why. */
  readonly over = new Map<string, string>();
  overWhy(threadId: string): string | null { return this.over.get(threadId) ?? null; }
  startThread(cwd: string): Promise<Result<string>> {
    this.calls.push(`start ${cwd}`);
    if (this.next.ok) { this.convs.set(this.next.value, emptyConversation); this.had.add(this.next.value); }
    return Promise.resolve(this.next);
  }
  /** What the next branchThread gives. */
  nextBranch: Result<string> = { ok: true, value: 'branch-1' };
  branchThread(threadId: string, turnId: string): Promise<Result<string>> {
    this.calls.push(`branch ${threadId} ${turnId}`);
    if (this.nextBranch.ok) { this.convs.set(this.nextBranch.value, emptyConversation); this.had.add(this.nextBranch.value); }
    return Promise.resolve(this.nextBranch);
  }
  /** What the next dropLastTurn gives; the turn goes from the conversation when it is ok. */
  nextDrop: Result<{ only: boolean }> = { ok: true, value: { only: false } };
  dropLastTurn(threadId: string, turnId: string): Promise<Result<{ only: boolean }>> {
    this.calls.push(`drop ${threadId} ${turnId}`);
    if (this.nextDrop.ok) this.apply(threadId, { kind: 'rolledBack', turnId });
    return Promise.resolve(this.nextDrop);
  }
  openThread(threadId: string, cwd: string): Promise<Result<null>> { this.calls.push(`open ${threadId} ${cwd}`); return Promise.resolve({ ok: true, value: null }); }
  closeThread(threadId: string): void { this.calls.push(`close ${threadId}`); }
  send(threadId: string, text: string): Promise<Result<string>> { this.calls.push(`send ${threadId} ${text}`); return Promise.resolve({ ok: true, value: 'turn' }); }
  interrupt(threadId: string): Promise<Result<null>> { this.calls.push(`interrupt ${threadId}`); return Promise.resolve({ ok: true, value: null }); }
  answer(threadId: string, key: string, approve: boolean): boolean { this.calls.push(`answer ${threadId} ${key} ${String(approve)}`); return this.answers; }
  hostUp(): void { this.calls.push('hostUp'); }
  /** Threads stuck, with why (`Stuck`). */
  readonly stuckThreads = new Map<string, Stuck>();
  stuck(threadId: string): Stuck | null { return this.stuckThreads.get(threadId) ?? null; }
  restart(): void { this.calls.push('restart'); this.stuckThreads.clear(); }
  close(): void { this.calls.push('closeAll'); }

  /** The thread's conversation after `events`, told as the link tells it. */
  apply(threadId: string, ...events: ConversationEvent[]): void {
    this.convs.set(threadId, applyEvents(this.convs.get(threadId) ?? emptyConversation, events));
    this.onChanged(threadId);
  }

  /** Codex's record of a thread opened from before, come in: its history is in before it is told. */
  resume(threadId: string, turns: Turn[]): void {
    this.had.add(threadId);
    this.apply(threadId, { kind: 'resumed', turns });
  }
}
