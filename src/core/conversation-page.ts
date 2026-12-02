// The conversation's page (M5): its own view, page and preload, with no privileges. What main
// sends it (the tab shown, the conversation and then its changes) and what it may ask (send,
// interrupt, answer, follow a link): every message from it is checked here, since the page
// draws an agent's text.

import type { AgentKind, Ask, Conversation } from './conversation';
import type { ConversationPatch } from './conversation-patch';
import { agentTitles, askLine } from './conversation';
import { expand, normalize } from './session-name';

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
}

export type ToPage =
  /** Nothing to show: the view is hidden. */
  | { kind: 'none' }
  /** A prompt that didn't go: back in its composer, which says `why` when that is all there is to it. */
  | { kind: 'unsent'; tab: string; text: string; why: string | null }
  | { kind: 'show'; seq: number; head: ConversationHead; conversation: Conversation }
  /** What changed since `seq - 1`. */
  | { kind: 'patch'; seq: number; patch: ConversationPatch }
  | { kind: 'head'; head: ConversationHead };

export type FromPage =
  /** Loaded, or lost track: the whole conversation again. */
  | { kind: 'ready' }
  | { kind: 'send'; tab: string; text: string }
  | { kind: 'interrupt'; tab: string }
  | { kind: 'answer'; tab: string; key: string; approve: boolean }
  /** A link in the agent's text was clicked. */
  | { kind: 'link'; tab: string; href: string };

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

/** A message from the page, or null when it isn't one it may send. */
export function parseFromPage(x: unknown): FromPage | null {
  if (typeof x !== 'object' || x === null) return null;
  const m = x as Record<string, unknown>;
  switch (m.kind) {
    case 'ready': return { kind: 'ready' };
    case 'send': return str(m.tab) && str(m.text, maxPrompt) ? { kind: 'send', tab: m.tab, text: m.text } : null;
    case 'interrupt': return str(m.tab) ? { kind: 'interrupt', tab: m.tab } : null;
    case 'answer':
      return str(m.tab) && str(m.key) && typeof m.approve === 'boolean' ? { kind: 'answer', tab: m.tab, key: m.key, approve: m.approve } : null;
    case 'link': return str(m.tab) && str(m.href) ? { kind: 'link', tab: m.tab, href: m.href } : null;
    default: return null;
  }
}

export type LinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'file'; path: string; line: number | null };

/** A composer's text with a prompt that didn't go put back before it. */
export const withUnsent = (draft: string, unsent: string): string => (draft.trim() === '' ? unsent : `${unsent}\n\n${draft}`);

/**
 * Whether the composer sends now. While a turn runs, a prompt joins it with Codex; Antigravity
 * has no way to take one then, so Return and Send do nothing and the text stays, rather than
 * a prompt sent only to be refused.
 */
export const composerSends = (kind: AgentKind, working: boolean): boolean => !working || kind === 'codex';

/** What the empty composer says. */
export function composerHint(kind: AgentKind, working: boolean): string {
  const agent = agentTitles[kind];
  if (!working) return `Ask ${agent}`;
  return composerSends(kind, working) ? `Add to what ${agent} is doing` : `${agent} is working`;
}

/**
 * The line over text the composer is keeping: while it can't send, that and what to do; else
 * why a prompt just came back (`refused`), until the next one goes. Null when there is nothing to say.
 */
export function composerHeld(kind: AgentKind, working: boolean, text: string, refused: string | null): string | null {
  if (text.trim() === '') return null;
  return composerSends(kind, working) ? refused : `${agentTitles[kind]} is working. Stop it to send this.`;
}

/**
 * A prompt from the page that didn't go. When the agent was only busy (a turn began as the
 * prompt left, or a stopped one isn't over) nothing is wrong: the text goes back with why
 * over it, and no alert. Anything else is a problem, said as one.
 */
export function unsentPrompt(tab: string, text: string, problem: { message: string; busy: boolean }): { toPage: ToPage; alert: string | null } {
  return { toPage: { kind: 'unsent', tab, text, why: problem.busy ? problem.message : null }, alert: problem.busy ? null : problem.message };
}

/** A web address longer than this isn't followed: no address a person reads is. */
export const maxExternal = 2048;
/** The least time between two links followed. */
export const linkGap = 500;
/** How soon after a click or a key in the page a link may be followed: one the page follows for itself has none. */
export const linkAfterInput = 1000;

/**
 * A link may be followed `now`: the person clicked or typed in the page at `input`, and the
 * last link was followed at `last`.
 */
export const linkAllowed = (last: number | null, input: number | null, now: number): boolean =>
  input !== null && now >= input && now - input <= linkAfterInput && (last === null || now - last >= linkGap || now < last);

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
  let p: string;
  if (scheme === 'file') {
    const m = /^file:\/\/([^/?#]*)([^?#]*)(?:\?[^#]*)?(#.*)?$/i.exec(s);
    // Another machine's file names nothing on the tab's host.
    if (m === null || (m[1] !== '' && m[1]?.toLowerCase() !== 'localhost')) return null;
    p = decode(m[2] ?? '') + (m[3] ?? '');
  } else if (scheme === undefined) {
    p = decode(s);
  } else {
    return null;
  }
  // eslint-disable-next-line no-control-regex -- no file is named with these.
  if (p.startsWith('#') || /[\u0000-\u001f\u007f]/.test(p)) return null;
  const { path, line } = pathAndLine(p);
  const full = path.startsWith('/') ? normalize(path) : path === '~' || path.startsWith('~/') ? expand(path, home) : normalize(`${folder}/${path}`);
  return { kind: 'file', path: full, line };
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

/** A request the conversation's page may make: its own files (under `dir`), or, in `npm run dev`, its dev server's (`origin`). */
export function pageRequestAllowed(url: string, page: { dir: string } | { origin: string }): boolean {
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

/** How long to wait before loading the page again after it crashed, given when it crashed in the last few minutes (this one too). */
export function reloadDelay(crashes: readonly number[], now: number): number {
  const n = crashes.filter((t) => now - t < 5 * 60_000 && t <= now).length;
  return n <= 1 ? 0 : Math.min(60_000, 1000 * 2 ** (n - 2));
}
