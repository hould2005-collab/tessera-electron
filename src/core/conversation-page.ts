// The conversation's page (M5): its own view, page and preload, with no privileges. What main
// sends it (the tab shown, the conversation and then its changes, its queue) and what it may
// ask (send, interrupt, answer, act on a queued prompt, start a stuck agent again, follow a
// link, copy a message or its code, branch from a turn, edit the last prompt, open a preview
// or a picture in the viewer, step the viewer with ⌥⌘→ ⌥⌘←; and, to be counted, what it did by
// itself): every message from it is checked here, since the page draws an agent's text.

import type { AgentKind, Ask, Conversation } from './conversation';
import type { ConversationPatch } from './conversation-patch';
import type { QueueView } from './prompt-queue';
import { agentTitles, askLine } from './conversation';
import { previewScheme } from './conversation-preview';
import { expand, normalize } from './session-name';

/** The scheme of the app's own addresses for a conversation's pictures (conversation-pictures.ts). */
export const pictureScheme = 'zmimage';

export const conversationChannels = { toPage: 'conversation:show', fromPage: 'conversation:ask' } as const;

/** The tab the page shows, apart from its conversation. */
export interface ConversationHead {
  /** The tab's key (`tabKey`): every message from the page names it. */
  tab: string;
  kind: AgentKind;
  /** Its first prompt; empty before one. */
  title: string;
  host: string;
  /** The folder it works in, as the sidebar shows it ("~/code/api"). */
  folder: string;
  /** Its agent's program, when that isn't simply running: starting, or why it stopped. */
  link: string | null;
  /** What the program last wrote on stderr as it went, as host text. */
  words: string | null;
  /** Start Again offered: what the tab says, and what to ask first (other tabs share the program). */
  startAgain: { note: string; ask: string | null } | null;
}

export type ToPage =
  /** Nothing to show: the view is hidden. */
  | { kind: 'none' }
  /** A prompt that didn't go, or one taken out of the queue to edit: back in its composer. */
  | { kind: 'unsent'; tab: string; text: string }
  /** The tab's queue (src/core/prompt-queue.ts), sent after `show` and when it changes. */
  | { kind: 'queue'; tab: string; queue: QueueView }
  | { kind: 'show'; seq: number; head: ConversationHead; conversation: Conversation }
  /** What changed since `seq - 1`. */
  | { kind: 'patch'; seq: number; patch: ConversationPatch }
  | { kind: 'head'; head: ConversationHead };

export type FromPage =
  /** Loaded, or lost track: the whole conversation again. */
  | { kind: 'ready' }
  | { kind: 'send'; tab: string; text: string }
  /** `via`, here and in `answer`: a key or a button, for the counts (`src/core/usage.ts`). */
  | { kind: 'interrupt'; tab: string; via?: 'key' | 'mouse' }
  | { kind: 'answer'; tab: string; key: string; approve: boolean; via?: 'key' | 'mouse' }
  /** Edit (back into the composer), Remove or Send Now on a queued prompt, by its id. */
  | { kind: 'queued'; tab: string; id: number; act: QueueAct }
  /** Start Again on a stuck tab (main does nothing for one that isn't). */
  | { kind: 'startAgain'; tab: string }
  /** A link in the agent's text was clicked. */
  | { kind: 'link'; tab: string; href: string }
  /**
   * Copy an agent's message (`block` null), or a block of code in it by its place from 0: main
   * copies it from the conversation it has, so the page can only copy what the agent said.
   */
  | { kind: 'copy'; tab: string; turn: string; item: string; block: number | null }
  /** A new conversation from this turn and those before it (conversation-actions.ts). */
  | { kind: 'branch'; tab: string; turn: string }
  /** The last turn's prompt, edited: sent in its place, the turn dropped. */
  | { kind: 'edit'; tab: string; turn: string; text: string }
  /** Open in Viewer on a block's preview, by its place (as Copy names a block): main writes it to a file and opens it. */
  | { kind: 'preview'; tab: string; turn: string; item: string; block: number }
  /** A picture clicked, by its place: its own `n`th of the item, or the agent's image at `src` (conversation-pictures.ts). */
  | { kind: 'picture'; tab: string; turn: string; item: string; n: number | null; src: string | null }
  /** Something the page did by itself (find, the jump, a turn key): only counted (`src/core/usage.ts`). */
  | { kind: 'used'; tab: string; id: ConversationUse; via: 'key' | 'mouse' }
  /**
   * ⌥⌘→ ⌥⌘← out of the composer: the viewer's next or previous file. Main leaves the keys to
   * the page, which knows where its focus is, and takes the ask only for the key it saw go
   * there (`fileStepTake`).
   */
  | { kind: 'fileStep'; tab: string; delta: 1 | -1 };

/**
 * What the page does by itself, which main hears of only to count it: ⌘F, a match gone to (⌘G,
 * ⇧⌘G, Return in the field, its arrows), Jump to the End, ⌥⌘↑ and ⌥⌘↓, a block's Preview and Code.
 */
export const conversationUses = [
  'conversation.find', 'conversation.findMatch.next', 'conversation.findMatch.previous', 'conversation.jumpToEnd',
  'conversation.turn.previous', 'conversation.turn.next', 'conversation.showPreview', 'conversation.showCode',
] as const;
export type ConversationUse = (typeof conversationUses)[number];
const isConversationUse = (v: unknown): v is ConversationUse => conversationUses.some((u) => u === v);

export type QueueAct = 'edit' | 'remove' | 'now';
const queueActs: ReadonlySet<unknown> = new Set<QueueAct>(['edit', 'remove', 'now']);

/** `window.conversation`, from the page's preload, or the demo's stand-in. */
export interface ConversationBridge {
  /** Calls `f` with each message from main; returns what stops it. */
  onShow(f: (m: ToPage) => void): () => void;
  ask(m: FromPage): void;
}

/** The longest prompt the page may send. */
export const maxPrompt = 1024 * 1024;
const maxField = 64 * 1024;

const str = (x: unknown, max = maxField): x is string => typeof x === 'string' && x.length <= max;
const whole = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
/** `{ via }` when the page said one it may. */
const how = (v: unknown): { via?: 'key' | 'mouse' } => (v === 'key' || v === 'mouse' ? { via: v } : {});

/** A message from the page, or null when it isn't one it may send. */
export function parseFromPage(x: unknown): FromPage | null {
  if (typeof x !== 'object' || x === null) return null;
  const m = x as Record<string, unknown>;
  switch (m.kind) {
    case 'ready': return { kind: 'ready' };
    case 'send': return str(m.tab) && str(m.text, maxPrompt) ? { kind: 'send', tab: m.tab, text: m.text } : null;
    case 'interrupt': return str(m.tab) ? { kind: 'interrupt', tab: m.tab, ...how(m.via) } : null;
    case 'startAgain': return str(m.tab) ? { kind: 'startAgain', tab: m.tab } : null;
    case 'answer':
      return str(m.tab) && str(m.key) && typeof m.approve === 'boolean' ? { kind: 'answer', tab: m.tab, key: m.key, approve: m.approve, ...how(m.via) } : null;
    case 'queued':
      return str(m.tab) && typeof m.id === 'number' && Number.isSafeInteger(m.id) && m.id > 0 && queueActs.has(m.act)
        ? { kind: 'queued', tab: m.tab, id: m.id, act: m.act as QueueAct } : null;
    case 'link': return str(m.tab) && str(m.href) ? { kind: 'link', tab: m.tab, href: m.href } : null;
    case 'copy': {
      const block = m.block === null ? null : typeof m.block === 'number' && Number.isSafeInteger(m.block) && m.block >= 0 ? m.block : undefined;
      return str(m.tab) && str(m.turn) && str(m.item) && block !== undefined ? { kind: 'copy', tab: m.tab, turn: m.turn, item: m.item, block } : null;
    }
    case 'branch': return str(m.tab) && str(m.turn) ? { kind: 'branch', tab: m.tab, turn: m.turn } : null;
    case 'edit': return str(m.tab) && str(m.turn) && str(m.text, maxPrompt) ? { kind: 'edit', tab: m.tab, turn: m.turn, text: m.text } : null;
    case 'preview': return str(m.tab) && str(m.turn) && str(m.item) && whole(m.block) ? { kind: 'preview', tab: m.tab, turn: m.turn, item: m.item, block: m.block } : null;
    case 'picture': {
      const n = m.n === null ? null : whole(m.n) ? m.n : undefined;
      const src = m.src === null ? null : str(m.src) ? m.src : undefined;
      if (!str(m.tab) || !str(m.turn) || !str(m.item) || n === undefined || src === undefined || (n === null) === (src === null)) return null;
      return { kind: 'picture', tab: m.tab, turn: m.turn, item: m.item, n, src };
    }
    case 'used': return str(m.tab) && isConversationUse(m.id) && (m.via === 'key' || m.via === 'mouse') ? { kind: 'used', tab: m.tab, id: m.id, via: m.via } : null;
    case 'fileStep': return str(m.tab) && (m.delta === 1 || m.delta === -1) ? { kind: 'fileStep', tab: m.tab, delta: m.delta } : null;
    default: return null;
  }
}

export type LinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'file'; path: string; line: number | null };

/** A composer's text with a prompt that didn't go put back before it. */
export const withUnsent = (draft: string, unsent: string): string => (draft.trim() === '' ? unsent : `${unsent}\n\n${draft}`);

/** What the empty composer says: while a turn runs (or a queued prompt is on its way), a prompt waits in the queue. */
export function composerHint(kind: AgentKind, queues: boolean): string {
  return queues ? `Queue a prompt for ${agentTitles[kind]}` : `Ask ${agentTitles[kind]}`;
}

/** A key as the composer gets it. */
export interface ComposerKey { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean; repeat: boolean }

/**
 * ⌘Return answers the question shown with Approve Once: only from an empty composer, so a
 * prompt being written is never taken for a yes (nor sent); only once the bar's buttons are
 * armed, so a key meant for the last question doesn't answer this one unread; and never as a
 * key held down, which would answer each question as it comes. Deny stays a click.
 */
export function approvesOnce(k: ComposerKey, composer: string, armed: boolean): boolean {
  return armed && composer === '' && k.key === 'Enter' && k.metaKey && !k.ctrlKey && !k.altKey && !k.shiftKey && !k.isComposing && !k.repeat;
}

/** A web address longer than this isn't followed: no address a person reads is. */
export const maxExternal = 2048;
/** The least time between two links followed. */
export const linkGap = 500;
/** How soon after a click or a key in the page a link may be followed: one the page follows for itself has none. */
export const linkAfterInput = 1000;

/**
 * `now` is just after the person clicked or typed in the page, at `input`: a link followed or
 * a copy asked then is theirs, not the page's own (a page doesn't fill the clipboard by itself).
 */
export const afterInput = (input: number | null, now: number): boolean => input !== null && now >= input && now - input <= linkAfterInput;

/** How the person allowed one Copy, Branch or Edit: a click, or Return or Space. */
export type GestureVia = 'key' | 'mouse';
/** A gesture seen in the page, not yet taken by a Copy, Branch or Edit. */
export interface Gesture { at: number; via: GestureVia }
/**
 * What main feeds the gesture rule: the page's mouse input (`input-event`), its keys
 * (`before-input-event`), and an ask that needs a gesture, at `now`.
 */
export type GestureEvent =
  | { kind: 'mouse'; type: string }
  | { kind: 'key'; type: string; key: string; meta: boolean; control: boolean; alt: boolean; isAutoRepeat: boolean }
  | { kind: 'ask'; covered: boolean };

/**
 * Copy, Branch and Edit only from the person, one for each gesture: a click's release (a
 * click fires after it), Return pressed or Space let go (as a button fires on them, so a
 * Space held on one counts once), each within `linkAfterInput` before the ask, while the view
 * isn't covered. Main can't see where the focus is, so a Return or a Space typed in the
 * composer allows one too. An ask takes the gesture, allowed or not. Returns the gesture now
 * waiting, and how the ask was allowed (null: it wasn't, or this was no ask).
 */
export function gestureStep(g: Gesture | null, e: GestureEvent, now: number): { gesture: Gesture | null; allowed: GestureVia | null } {
  switch (e.kind) {
    case 'mouse': return { gesture: e.type === 'mouseUp' ? { at: now, via: 'mouse' } : g, allowed: null };
    case 'key': {
      const plain = !e.meta && !e.control && !e.alt;
      const fires = (e.type === 'keyDown' && e.key === 'Enter' && !e.isAutoRepeat) || (e.type === 'keyUp' && e.key === ' ');
      return { gesture: plain && fires ? { at: now, via: 'key' } : g, allowed: null };
    }
    case 'ask': return { gesture: null, allowed: g !== null && !e.covered && afterInput(g.at, now) ? g.via : null };
  }
}

/**
 * A link may be followed `now`: the person clicked or typed in the page at `input`, and the
 * last link was followed at `last`.
 */
export const linkAllowed = (last: number | null, input: number | null, now: number): boolean =>
  afterInput(input, now) && (last === null || now - last >= linkGap || now < last);

/** ⌥⌘→ or ⌥⌘← as main saw it go to the page (`before-input-event`): which way, when, and whether a held key's repeat. */
export interface FileStepKey { at: number; delta: 1 | -1; repeat: boolean }

/**
 * The page's ask for the viewer's next or previous file, against the last ⌥⌘→ or ⌥⌘← main saw
 * reach the page: the same way, within `linkAfterInput`, while the view isn't covered. An ask
 * takes the key, allowed or not, so one key steps once. Returns whether the key was a held
 * key's repeat (counted once, as main's keys are), or null when the ask isn't allowed: a page
 * asking by itself steps nothing.
 */
export function fileStepTake(k: FileStepKey | null, delta: 1 | -1, covered: boolean, now: number): { repeat: boolean } | null {
  return k !== null && k.delta === delta && !covered && afterInput(k.at, now) ? { repeat: k.repeat } : null;
}

/**
 * Whether main acts on a message from the page: only for the tab it shows. One page draws
 * every host's agents in turn, so text from one host's agent mustn't reach another's tab.
 */
export const askAllowed = (m: FromPage, shown: string | null): boolean => m.kind === 'ready' || m.tab === shown;

/** Schemes that are never a file's name: "http:80" is no file. */
const schemes = new Set(['http', 'https', 'mailto', 'file', 'tel', 'sms', 'javascript', 'vbscript', 'data', 'blob', 'about', 'ftp', 'ws', 'wss']);
/** ":12", ":12:3", ":12-20": a line, or lines, of a file. */
const lineSuffix = /^\d+(?::\d+)?(?:-\d+(?::\d+)?)?$/;

/** A link's scheme, lowercased; none for "x.ts:12", "x.ts:12:3" or "x.ts:12-20", which are a file and its line. */
export function linkScheme(href: string): string | undefined {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):([^]*)$/.exec(href.trim());
  if (m === null) return undefined;
  const scheme = (m[1] ?? '').toLowerCase();
  return !schemes.has(scheme) && lineSuffix.test(m[2] ?? '') ? undefined : scheme;
}

/** "src/x.ts:12", "x.ts:12-20", "x.ts#L12" or "x.ts#L12-L20": the path and the (first) line. Another "#…" is left out. */
function pathAndLine(s: string): { path: string; line: number | null } {
  const m = /^(.+?)(?::(\d+)(?::\d+)?(?:-\d+(?::\d+)?)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/.exec(s);
  const line = Number.parseInt(m?.[2] ?? m?.[3] ?? '', 10);
  if (m?.[1] !== undefined && Number.isSafeInteger(line) && line >= 1) return { path: m[1], line };
  const hash = s.indexOf('#');
  return { path: hash > 0 ? s.slice(0, hash) : s, line: null };
}

const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * A file's path as a link the page asks main to follow (`conversationLink`): each part
 * escaped, so a name with "%", "#", ":" or a scheme's look reads as the file it is. A folder
 * named "~" in the tab's folder isn't taken for home.
 */
export const fileHref = (path: string): string =>
  `${path === '~' || path.startsWith('~/') ? './' : ''}${path.split('/').map((p) => encodeURIComponent(p)).join('/')}`;

/**
 * Where a link in the agent's text goes: a web page or mail to the browser; a file to the
 * viewer, on the tab's host, a relative path taken in the tab's folder (`folder`, full).
 * Null for anything else.
 */
export function conversationLink(href: string, folder: string, home: string): LinkTarget | null {
  const s = href.trim();
  if (s === '') return null;
  const scheme = linkScheme(s);
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
    // A whole address, with nothing in it a browser would read another way (a backslash is a
    // slash to it), or that would read one way and go another.
    // eslint-disable-next-line no-control-regex -- refusing these is the point.
    if (s.length > maxExternal || /[\s\\\u0000-\u001f\u007f]/.test(s) || hidden().test(s)) return null;
    // A host, and no "name@" before it: "https://github.com@evil.example" goes to evil.example.
    if (scheme !== 'mailto' && !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(s)) return null;
    return { kind: 'external', url: s };
  }
  let raw: string;
  if (scheme === 'file') {
    const m = /^file:\/\/([^/?#]*)([^?#]*)(?:\?[^#]*)?(#.*)?$/i.exec(s);
    // Another machine's file names nothing on the tab's host.
    if (m === null || (m[1] !== '' && m[1]?.toLowerCase() !== 'localhost')) return null;
    raw = (m[2] ?? '') + (m[3] ?? '');
  } else if (scheme === undefined) {
    raw = s;
  } else {
    return null;
  }
  if (raw.startsWith('#')) return null;
  // The line is read before the path is decoded: "%23" and "%3A12" are a name's own "#" and ":12".
  const at = pathAndLine(raw);
  const path = decode(at.path);
  // eslint-disable-next-line no-control-regex -- no file is named with these.
  if (path === '' || /[\u0000-\u001f\u007f]/.test(path)) return null;
  const full = path.startsWith('/') ? normalize(path) : path === '~' || path.startsWith('~/') ? expand(path, home) : normalize(`${folder}/${path}`);
  return { kind: 'file', path: full, line: at.line };
}

/**
 * Characters that change how text reads without being seen: controls, bidi marks and
 * overrides, zero widths, spaces other than the plain one, blanks that look like nothing
 * (Hangul fillers, the Braille blank, Khmer's and Mongolian's, musical formatting, shorthand
 * format controls, the object mark), line and paragraph separators, variation selectors, tags,
 * and halves of a character on their own.
 */
const hiddenSource =
  // eslint-disable-next-line no-control-regex, no-misleading-character-class -- finding these is the point.
  /[\u0000-\u0008\u000b-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffc\u{d800}-\u{dfff}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u.source;
// eslint-disable-next-line no-misleading-character-class -- the class above.
const hidden = (): RegExp => new RegExp(hiddenSource, 'u');

/** Each hidden character shown as ⟨U+XXXX⟩. A line break and a tab stay as they are. */
export function visibleControls(s: string): string {
  // eslint-disable-next-line no-misleading-character-class -- the class above.
  return s.replace(new RegExp(hiddenSource, 'gu'),
    (c) => `\u27e8U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}\u27e9`);
}

/** Runs of blank lines or of spaces long enough to push text out of sight, said instead: ⟨9 blank lines⟩, ⟨40 spaces⟩. */
export function visibleBlanks(s: string): string {
  return s
    .replace(/\n(?:[ \t]*\n){3,}/g, (run) => `\n\u27e8${String(count(run, '\n') - 1)} blank lines\u27e9\n`)
    .replace(/[ \t]{8,}/g, (run) => `\u27e8${String(run.length)} ${/^ +$/.test(run) ? 'spaces' : 'spaces and tabs'}\u27e9`);
}

const count = (s: string, c: string): number => s.split(c).length - 1;

/** The approval bar's text for a question: all of it the agent's, shown as plain text. */
export interface AskView {
  /** One line: "Run npm test?" */
  title: string;
  /** What it would run or change, in full: shown as code, before the buttons. */
  body: string | null;
  /** How long the body is, when that is more than its first line: "12 lines, 840 characters". */
  extent: string | null;
  rows: { label: string; value: string }[];
}

export function askView(a: Ask, host: string): AskView {
  const rows: { label: string; value: string }[] = [];
  const row = (label: string, value: string | null): void => { if (value !== null && value !== '') rows.push({ label, value: visibleControls(value) }); };
  let body: string | null = null;
  switch (a.kind) {
    case 'command':
      body = a.command === '' ? null : a.command;
      row('Folder', a.cwd);
      if (a.network !== null) row('Connects to', `${a.network.host} (${a.network.protocol})`);
      row('Reason', a.reason);
      break;
    case 'fileChange':
      body = a.paths.length === 0 ? null : a.paths.join('\n');
      row('Anywhere in', a.root);
      row('Reason', a.reason);
      break;
    case 'permissions':
      body = a.what.length === 0 ? null : a.what.join('\n');
      row('Reason', a.reason);
      break;
    case 'tool':
      body = a.detail === '' ? null : a.detail;
      break;
  }
  row('Host', host);
  const lines = body === null ? 0 : count(body, '\n') + 1;
  const extent = body === null || (lines === 1 && body.length <= 200) ? null
    : `${lines === 1 ? '1 line' : `${lines.toLocaleString('en-US')} lines`}, ${body.length.toLocaleString('en-US')} characters`;
  return { title: visibleControls(askLine(a)), body: body === null ? null : visibleBlanks(visibleControls(body)), extent, rows };
}

/**
 * A request the conversation's page may make, of Electron's resource type `type`: its own files
 * (under `dir`), or, in `npm run dev`, its dev server's (`origin`); a preview's frame, its own
 * block from main; a picture, from the app's own address for it. A frame never loads anything
 * else, so a preview that navigates itself goes nowhere.
 */
export function pageRequestAllowed(url: string, page: { dir: string } | { origin: string }, type = 'mainFrame'): boolean {
  if (url.startsWith(`${previewScheme}:`)) return type === 'subFrame';
  if (url.startsWith(`${pictureScheme}:`)) return type === 'image';
  if (type === 'subFrame') return false;
  if ('origin' in page) {
    const o = /^http(s?):\/\/(.+)$/.exec(page.origin);
    // Vite's reload channel is a web socket to the same server.
    return url.startsWith(`${page.origin}/`) || (o !== null && url.startsWith(`ws${o[1] ?? ''}://${o[2] ?? ''}/`));
  }
  const m = /^file:\/\/(?:localhost)?(\/[^?#]*)/i.exec(url);
  const path = decode(m?.[1] ?? '');
  // Chromium resolves ".." before it asks; one still there is refused rather than worked out.
  if (m === null || path.split('/').includes('..')) return false;
  return normalize(path).startsWith(`${normalize(page.dir)}/`);
}

/**
 * WebRTC is the one way out of a preview that no policy closes: a page may reach a STUN server
 * over UDP or a TURN server over TCP, and say what it likes in doing so. So the page's view sends
 * no UDP but through a proxy (`webRTCPolicy`), and its partition's proxy goes nowhere
 * (`pageProxy`): a TURN server over TCP is then asked of a proxy that can't be found. `<-loopback>`
 * takes this Mac's own addresses through it too, which Chromium would leave out; the page's own
 * files, its schemes and, in `npm run dev`, its dev server don't go through it.
 */
export const webRTCPolicy = 'disable_non_proxied_udp';

export function pageProxy(page: { dir: string } | { origin: string }): { mode: 'fixed_servers'; proxyRules: string; proxyBypassRules: string } {
  const dev = 'origin' in page ? /^https?:\/\/([^/]+)/.exec(page.origin)?.[1] : undefined;
  return { mode: 'fixed_servers', proxyRules: 'http://nowhere.invalid:1', proxyBypassRules: dev === undefined ? '<-loopback>' : `<-loopback>;${dev}` };
}

/** How long to wait before loading the page again after it crashed, given when it crashed in the last few minutes (this one too). */
export function reloadDelay(crashes: readonly number[], now: number): number {
  const n = crashes.filter((t) => now - t < 5 * 60_000 && t <= now).length;
  return n <= 1 ? 0 : Math.min(60_000, 1000 * 2 ** (n - 2));
}
