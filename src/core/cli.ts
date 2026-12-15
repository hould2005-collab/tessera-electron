// The `tessera` command.
//
// Agents (and people) in a terminal drive the app with `tessera`: a small sh script the app
// writes to every host (`cliScript`) that posts its arguments to the app over a unix socket. On
// a host reached over ssh, that socket is forwarded to the app's own on this Mac. The app
// answers in plain text (or JSON) with an HTTP status the script turns into its exit status.
// This file holds what can be decided without the app: what is asked (`parseCLI`), which
// session or pane it names (`resolveTarget`), what is printed, and when `wait` is over.
import { splitTabId, tabSuffix } from './agent-tabs';
import { launchable, type AgentState } from './agents';
import { conversationAgents, type AgentKind } from './conversation';
import type { HolderKind } from './holder';
import { waitForClient } from './host-scripts';
import { fuzzyTerms } from './navigation';
import { zellijKey } from './pane-keys';
import { abbreviate, displayPathForName, expand, normalize } from './session-name';
import { shq } from './shell';
import { count, graphemes, hasPrefix, indexOfCharacter, lastIndexOfCharacter, lowercased, same, splitWhere, trimWhitespace, trimWhitespaceAndNewlines } from './text';
import { utf8Decode, utf8Encode } from './utf8';

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const problem = <T>(message: string): Result<T> => ({ ok: false, message });

// MARK: The request

/** One run of `tessera`, as its script posts it. */
export interface CLIRequest {
  args: string[];
  /** The socket it came through: "mac", or a host's `via`. */
  via: string;
  /** $ZELLIJ_SESSION_NAME and $ZELLIJ_PANE_ID where it ran ("" outside zellij). */
  session: string;
  pane: string;
  /** $TESSERA_SESSION and $TESSERA_PANE, which hold gives each pane's program ("" outside hold). */
  hold?: { session: string; pane: string };
  cwd: string;
  /** What it read from stdin, when an argument was "-". */
  stdin: string | null;
  /** The same as it came, byte for byte, for `write` (the server sets it: `formBytes`). */
  stdinBytes?: Uint8Array | null;
}

export function requestFromForm(form: readonly (readonly [string, string])[]): CLIRequest {
  const r: CLIRequest = { args: [], via: 'mac', session: '', pane: '', cwd: '', stdin: null };
  for (const [k, v] of form) {
    if (same(k, 'arg')) r.args.push(v);
    else if (same(k, 'via')) r.via = v;
    else if (same(k, 'session')) r.session = v;
    else if (same(k, 'pane')) r.pane = v;
    else if (same(k, 'hold_session')) r.hold = { session: v, pane: r.hold?.pane ?? '' };
    else if (same(k, 'hold_pane')) r.hold = { session: r.hold?.session ?? '', pane: v };
    else if (same(k, 'cwd')) r.cwd = v;
    else if (same(k, 'stdin')) r.stdin = v;
  }
  return r;
}

/**
 * The session and pane `tessera` ran in, of the two its script posts. A pair counts when its
 * session runs now in its own holder on the caller's host (`runs`: the holder a running session
 * of that name is in, null for none): a program keeps the names it was started with, so a pair
 * may name a session that has ended, or one the other holder has since. Both counting, hold's:
 * its names are Tessera's own, while zellij's may be those of a zellij the person started inside
 * a hold pane. Neither counting, hold's when posted, else zellij's, so the answer names it.
 */
export function ranIn(r: CLIRequest, runs: (session: string) => HolderKind | null): { session: string; pane: string } {
  const zellij = { session: r.session, pane: r.pane };
  const hold = r.hold !== undefined && r.hold.session !== '' ? r.hold : null;
  if (hold === null) return zellij;
  if (runs(hold.session) === 'hold') return hold;
  return r.session !== '' && runs(r.session) === 'zellij' ? zellij : hold;
}

/** application/x-www-form-urlencoded, as `curl --data-urlencode` sends it. */
export function decodeForm(body: string): [string, string][] {
  return splitWhere(body, (c) => c === '&').map((pair) => {
    const eq = indexOfCharacter(pair, '=');
    return eq < 0 ? [unescapeForm(pair), ''] : [unescapeForm(pair.slice(0, eq)), unescapeForm(pair.slice(eq + 1))];
  });
}

/**
 * The last value of `key` in a form, percent-decoded to bytes: curl sends a file's bytes as they
 * are, and text that isn't UTF-8 would not survive `decodeForm`. null when there is none.
 */
export function formBytes(body: string, key: string): Uint8Array | null {
  let raw: string | null = null;
  for (const pair of body.split('&')) {
    const eq = pair.indexOf('=');
    if (eq >= 0 && unescapeForm(pair.slice(0, eq)) === key) raw = pair.slice(eq + 1);
  }
  if (raw === null) return null;
  const out: number[] = [];
  const text = utf8Encode(raw.replaceAll('+', ' '));
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? 0;
    const hex = c === 37 && i + 2 < text.length ? String.fromCharCode(text[i + 1] ?? 0, text[i + 2] ?? 0) : '';
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) { out.push(parseInt(hex, 16)); i += 2; } else out.push(c);
  }
  return Uint8Array.from(out);
}

function unescapeForm(s: string): string {
  const spaced = s.replaceAll('+', ' ');
  try { return decodeURIComponent(spaced); } catch { return spaced; }
}

// MARK: Just enough HTTP/1.1 for one request per connection from curl

export interface HTTPRequest { method: string; path: string; headers: Record<string, string>; body: Uint8Array }
export type HTTPParsed = { kind: 'incomplete' } | { kind: 'bad'; message: string } | { kind: 'request'; request: HTTPRequest };

/** A body this big is not a command (stdin for `send` is the largest there is). */
export const bodyLimit = 8 << 20;

function find(data: Uint8Array, what: readonly number[]): number {
  outer: for (let i = 0; i + what.length <= data.length; i++) {
    for (let j = 0; j < what.length; j++) if (data[i + j] !== what[j]) continue outer;
    return i;
  }
  return -1;
}

/** `Int(s)` in Swift: optional sign, ASCII digits, and it must fit in 64 bits. */
export function swiftInt(s: string): number | null {
  if (!/^[+-]?[0-9]+$/.test(s)) return null;
  const n = BigInt(s);
  if (n > 9223372036854775807n || n < -9223372036854775808n) return null;
  return Number(n);
}

export function parseHTTP(data: Uint8Array): HTTPParsed {
  const end = find(data, [13, 10, 13, 10]);
  if (end < 0) return data.length > 64 << 10 ? { kind: 'bad', message: "The request's header is too long." } : { kind: 'incomplete' };
  const lines = utf8Decode(data.subarray(0, end)).split('\r\n');
  const first = splitWhere(lines.shift() ?? '', (c) => c === ' ');
  if (first.length !== 3 || !hasPrefix(first[2] ?? '', 'HTTP/1.')) return { kind: 'bad', message: 'Not an HTTP request.' };
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = indexOfCharacter(line, ':');
    if (colon < 0) continue;
    headers[lowercased(line.slice(0, colon))] = trimWhitespace(line.slice(colon + 1));
  }
  const length = swiftInt(headers['content-length'] ?? '0');
  if (length === null || length < 0) return { kind: 'bad', message: 'Bad Content-Length.' };
  if (length > bodyLimit) return { kind: 'bad', message: 'The request is too big.' };
  const start = end + 4;
  if (data.length - start < length) return { kind: 'incomplete' };
  return { kind: 'request', request: { method: first[0] ?? '', path: first[1] ?? '', headers, body: data.slice(start, start + length) } };
}

/**
 * The app's answer. The script prints the body (on stderr unless it is 200) and exits with 0
 * for 200, 2 for 400 (wrong usage), 124 for 504 (`wait` timed out), 1 otherwise.
 */
export interface CLIReply { status: number; body: string }

export function reply(status: number, body: string): CLIReply {
  // The script adds the last line break itself. (Swift's "\n" is not the end of "\r\n".)
  let b = body;
  while (b.endsWith('\n') && !b.endsWith('\r\n')) b = b.slice(0, -1);
  return { status, body: b };
}
export const replyOK = (body = ''): CLIReply => reply(200, body);
export const replyUsage = (message: string): CLIReply => reply(400, message);
export const replyNotFound = (message: string): CLIReply => reply(404, message);
export const replyFailed = (message: string): CLIReply => reply(409, message);
export const replyTimedOut = (message: string): CLIReply => reply(504, message);
/** A caller reaching past its host (src/core/scope.ts). The script exits 1, as for other failures. */
export const replyRefused = (message: string): CLIReply => reply(403, message);

const reasons: Readonly<Record<number, string>> = { 200: 'OK', 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 504: 'Gateway Timeout' };

export function httpResponse(r: CLIReply): Uint8Array {
  const body = utf8Encode(r.body);
  const head = utf8Encode(`HTTP/1.1 ${String(r.status)} ${reasons[r.status] ?? 'Error'}\r\nContent-Type: text/plain; charset=utf-8\r\n`
    + `Content-Length: ${String(body.length)}\r\nConnection: close\r\n\r\n`);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

/**
 * A streamed answer (`watch`), which the script prints as it comes. It is always 200: a
 * problem found first is answered as usual instead. Its body begins with "ZMSTREAM"; each
 * line of it starts with "|", so nothing on a screen can pass for the end; `streamTick` now and
 * then lets curl notice a pipe that closed; `streamEnd` says how it ended (the script's exit
 * status and a line for stderr). With no end (Tessera went away), the script exits 1.
 */
export const streamHead: Uint8Array = utf8Encode('HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nZMSTREAM\n');
export const streamTick = 'ZMTICK\n';
export const streamTickMs = 1000;

export function streamLines(text: string): string {
  const t = text.endsWith('\n') ? text.slice(0, -1) : text;
  return t.split('\n').map((l) => `|${l}\n`).join('');
}

export function streamEnd(status: number, message: string): string {
  return `ZMEND ${String(status)}${message === '' ? '' : ` ${message.split('\n').join(' ')}`}\n`;
}

// MARK: Commands

export type CLICommand =
  | { kind: 'help'; command: string | null }
  | { kind: 'context' }
  | { kind: 'sessions' }
  | { kind: 'agents'; waiting: boolean }
  | { kind: 'go'; target: string }
  | { kind: 'open'; target: string }
  /** `agent`: a conversation with it in the folder (M5), not a session. */
  | { kind: 'new'; folder: string; go: boolean; agent: AgentKind | null }
  /** `agent` null: the one ⌘T would start. `in` null: this terminal's session. */
  | { kind: 'tab'; agent: string | null; in: string | null; prompt: string | null; go: boolean }
  | { kind: 'send'; target: string; text: string; enter: boolean; now: boolean }
  | { kind: 'read'; target: string; lines: number | null; full: boolean; ansi: boolean }
  | { kind: 'wait'; target: string; timeout: number; until: WaitUntil }
  | { kind: 'keys'; target: string; keys: string[] }
  | { kind: 'type'; target: string; text: string }
  | { kind: 'write'; target: string; data: string }
  | { kind: 'watch'; target: string; ansi: boolean }
  | { kind: 'seen'; target: string | null }
  | { kind: 'quit'; session: string }
  | { kind: 'delete'; session: string }
  /** `approve` and `deny`: an agent tab's question, by its key (M5). */
  | { kind: 'answer'; target: string; key: string; approve: boolean }
  | { kind: 'interrupt'; target: string };

/** What `wait` waits for: the agent's state (0.2's), or the screen (any pane). */
export type WaitUntil = { kind: 'agent' } | { kind: 'quiet'; seconds: number } | { kind: 'match'; text: string };

export interface CLIInvocation { command: CLICommand; json: boolean }
const invocation = (command: CLICommand, json = false): CLIInvocation => ({ command, json });

interface Flag {
  name: string;
  /** What follows the flag ("N"), or null when it takes nothing. */
  value: string | null;
  summary: string;
}
interface Spec { name: string; aliases: string[]; args: string; summary: string; flags: Flag[]; detail: string | null }

const flag = (name: string, summary: string, value: string | null = null): Flag => ({ name, value, summary });
const jsonFlag = flag('json', 'Print JSON');
const spec = (name: string, args: string, summary: string, o: Partial<Spec> = {}): Spec =>
  ({ name, aliases: [], args, summary, flags: [], detail: null, ...o });

const specs: readonly Spec[] = [
  spec('context', '', 'Where this terminal is: host, session and pane', { flags: [jsonFlag] }),
  spec('sessions', '', 'Every session and folder, with its agents', { flags: [jsonFlag] }),
  spec('agents', '', 'Every agent and what it is doing', { flags: [flag('waiting', 'Only the agents waiting on you'), jsonFlag] }),
  spec('go', 'TARGET', 'Show a session, or a pane\'s tab, in Tessera'),
  spec('open', 'FILE[:LINE]', "Open a file in Tessera's viewer",
    { detail: "FILE is ~/x, /x, relative to this terminal's folder, or host:path for another host." }),
  spec('new', 'FOLDER', 'Start a session in a folder and print its id', {
    flags: [flag('go', 'Show it in Tessera too'), flag('agent', 'Start a conversation with codex or agy there instead, and print its id', 'AGENT')],
    detail: "FOLDER is ~/x, /x, relative to this terminal's folder, or host:path for another host. "
      + 'A conversation is drawn by Tessera, beside the session; its id ends in @codex-N or @agy-N.',
  }),
  spec('tab', '[AGENT]', 'Open a tab running an agent and print its pane id', {
    aliases: ['agent'],
    flags: [flag('in', "In that session, not this terminal's", 'SESSION'),
      flag('prompt', 'Start the agent on this prompt ("-": stdin)', 'TEXT'),
      flag('go', 'Show the tab in Tessera too')],
    detail: 'AGENT is claude, codex or agy (also commands of their own: `tessera codex`). '
      + 'Without it, the one ⌘T starts on that host.',
  }),
  spec('send', 'TARGET TEXT', 'Type text into a pane and press Return', {
    flags: [flag('no-enter', "Don't press Return"), flag('now', "A conversation's prompt: don't wait for the turn")],
    detail: 'TEXT "-" is read from stdin. The text is pasted, so line breaks don\'t send it early. '
      + 'To a conversation (an id ending in @codex-N or @agy-N), TEXT is a prompt; while a turn runs it waits in the '
      + "conversation's queue, and goes when the turns before it end. With --now, Codex takes it into the running turn "
      + "(or says why it can't), and Antigravity stops the turn and then sends it.",
  }),
  spec('keys', 'TARGET KEY...', 'Press keys in a pane', {
    detail: 'KEY is a character or a key\'s name, after any modifiers: Enter, Esc, Tab, Up, F5, a, "Ctrl c", '
      + '"Alt Shift b". A program that asked for the kitty keyboard protocol gets them as any other does, '
      + 'so Shift+Enter is Enter there.',
  }),
  spec('type', 'TARGET TEXT', 'Type text into a pane, without pressing Return', {
    detail: 'TEXT "-" is read from stdin. Unlike send, it isn\'t pasted: each character is typed.',
  }),
  spec('write', 'TARGET DATA', 'Write bytes to a pane as they are', {
    detail: 'DATA "-" is read from stdin byte for byte: escape sequences, control characters, text that isn\'t UTF-8.',
  }),
  spec('read', 'TARGET', 'Print what a pane shows, or a conversation', {
    flags: [flag('lines', 'Only the last N lines', 'N'), flag('full', 'With its scrollback'),
      flag('ansi', 'With its colours and styles, as escape sequences'), flag('json', 'A conversation as JSON')],
    detail: 'A conversation (an id ending in @codex-N or @agy-N) is printed as Markdown, with the KEY of each question '
      + 'waiting for approve or deny; --lines, --full and --ansi are for panes.',
  }),
  spec('watch', 'TARGET', "Print a pane's screen each time it changes", {
    flags: [flag('ansi', 'With its colours and styles, as escape sequences')],
    detail: 'Until the pane closes or you stop it. Each screen starts with a line: "=== ID HH:MM:SS". '
      + 'Into a program that stops reading (head, grep -m1), it ends at the next change; '
      + 'to wait for text, use wait --match.',
  }),
  spec('wait', 'TARGET', 'Wait until an agent finishes, fails or needs you, or for its screen', {
    flags: [flag('timeout', 'Give up after this long (default 3600)', 'SECONDS'),
      flag('quiet', "Until the screen hasn't changed for this long", 'SECONDS'),
      flag('match', 'Until a line on screen contains TEXT (already there counts)', 'TEXT')],
    detail: "Prints the agent's id and state; with --quiet, the pane's id; with --match, the line. "
      + 'With --quiet or --match, TARGET is any pane. Exit status 124 when it timed out. '
      + 'A conversation: until its turn ends, or it needs you.',
  }),
  spec('approve', 'ID KEY', "Approve once what a conversation's agent asks", {
    detail: 'KEY is the question\'s, from read, so an answer never reaches a question asked since. '
      + "From a host, only with Full Access for tessera.",
  }),
  spec('deny', 'ID KEY', "Deny what a conversation's agent asks", { detail: 'As approve.' }),
  spec('interrupt', 'ID', "Stop a conversation's turn"),
  spec('seen', '[TARGET]', 'Count finished and failed agents as looked at', { detail: 'Without TARGET, all of them.' }),
  spec('quit', 'SESSION', "End a session's programs; its folder stays"),
  spec('delete', 'SESSION', 'End a session and forget its folder'),
  spec('help', '[COMMAND]', "This list, or one command's options"),
];

function specFor(word: string): Spec | undefined {
  const w = lowercased(word);
  return specs.find((s) => same(s.name, w) || s.aliases.some((a) => same(a, w)));
}

/** The agent a word names: a command ("codex") or a title ("antigravity", "claude-code"). */
export function agentNamed(word: string): string | null {
  const w = lowercased(word);
  return launchable.find((a) => same(a.command, w) || same(lowercased(a.title), w)
    || same(lowercased(a.title).replaceAll(' ', '-'), w))?.command ?? null;
}

/** The agent of a conversation a word names (M5): only those Tessera can draw. */
export function conversationAgent(word: string): AgentKind | null {
  const a = agentNamed(word);
  return conversationAgents.find((k) => k === a) ?? null;
}

export function parseCLI(args: readonly string[]): Result<CLIInvocation> {
  const word = args[0];
  if (word === undefined || same(word, '-h') || same(word, '--help')) return ok(invocation({ kind: 'help', command: null }));
  let named: string | null = null;
  let sp = specFor(word);
  if (!sp) {
    const a = agentNamed(word);
    if (a === null) return problem(`tessera: no command “${word}”. \`tessera help\` lists them.`);
    sp = specFor('tab');
    named = a;
  }
  if (!sp) throw new Error('no tab spec');
  const s = sp;
  const name = s.name;
  const usage = <T>(message: string): Result<T> => problem(`tessera ${name}: ${message}\nUsage: ${usageLine(s)}`);

  const values = new Map<string, string>();
  const positional: string[] = [];
  const rest = args.slice(1);
  let flagsOver = false;
  while (rest.length > 0) {
    const a = rest.shift() ?? '';
    if (flagsOver || !hasPrefix(a, '--')) {
      if (!flagsOver && same(a, '-h')) return ok(invocation({ kind: 'help', command: name }));
      positional.push(a);
      continue;
    }
    if (same(a, '--')) { flagsOver = true; continue; }
    if (same(a, '--help')) return ok(invocation({ kind: 'help', command: name }));
    const body = graphemes(a).slice(2);
    const eq = body.indexOf('=');
    const flagName = (eq < 0 ? body : body.slice(0, eq)).join('');
    const inline = eq < 0 ? null : body.slice(eq + 1).join('');
    const f = s.flags.find((x) => same(x.name, flagName));
    if (!f) return usage(`no option --${flagName}.`);
    if (f.value !== null) {
      if (inline !== null) values.set(f.name, inline);
      else if (rest.length > 0) values.set(f.name, rest.shift() ?? '');
      else return usage(`--${flagName} needs a value.`);
    } else {
      if (inline !== null) return usage(`--${flagName} takes no value.`);
      values.set(f.name, '');
    }
  }
  const json = values.has('json');
  const number = (f: string, min: number): Result<number | null> => {
    const v = values.get(f);
    if (v === undefined) return ok(null);
    const n = swiftInt(v);
    if (n === null || n < min) return problem(`tessera ${name}: --${f} takes a whole number of at least ${String(min)}, not “${v}”.`);
    return ok(n);
  };
  const p = positional;
  const first = p[0] ?? '';

  switch (name) {
    case 'help': {
      if (p.length > 1) return usage('one command at most.');
      const w = p[0];
      if (w !== undefined && specFor(w) === undefined && agentNamed(w) === null) return usage(`no command “${w}”.`);
      return ok(invocation({ kind: 'help', command: w ?? null }));
    }
    case 'context': case 'sessions':
      if (p.length > 0) return usage('takes no arguments.');
      return ok(invocation(name === 'context' ? { kind: 'context' } : { kind: 'sessions' }, json));
    case 'agents':
      if (p.length > 0) return usage('takes no arguments.');
      return ok(invocation({ kind: 'agents', waiting: values.has('waiting') }, json));
    case 'go': case 'open': case 'quit': case 'delete': {
      if (p.length !== 1) return usage(p.length === 0 ? 'which one?' : 'one at a time.');
      const cmd: CLICommand = name === 'go' ? { kind: 'go', target: first } : name === 'open' ? { kind: 'open', target: first }
        : name === 'quit' ? { kind: 'quit', session: first } : { kind: 'delete', session: first };
      return ok(invocation(cmd));
    }
    case 'new': {
      if (p.length !== 1) return usage(p.length === 0 ? 'which folder?' : 'one folder at a time.');
      const word = values.get('agent');
      const agent = word === undefined ? null : conversationAgent(word);
      if (word !== undefined && agent === null) return usage(`no conversations with “${word}”: ${conversationAgents.join(' or ')}.`);
      return ok(invocation({ kind: 'new', folder: first, go: values.has('go'), agent }));
    }
    case 'tab': {
      let agent = named;
      if (named === null && p[0] !== undefined) {
        const a = agentNamed(p[0]);
        if (a === null) return usage(`no agent “${p[0]}”: ${launchable.map((x) => x.command).join(', ')}.`);
        agent = a;
      }
      if (p.length > (named === null ? 1 : 0)) return usage('too many arguments. The prompt goes after --prompt.');
      return ok(invocation({ kind: 'tab', agent, in: values.get('in') ?? null, prompt: values.get('prompt') ?? null, go: values.has('go') }));
    }
    case 'send':
      if (p.length < 2) return usage(p.length === 0 ? 'which pane, and what text?' : 'what text?');
      if (values.has('now') && values.has('no-enter')) return usage('--now or --no-enter, not both.');
      return ok(invocation({ kind: 'send', target: first, text: p.slice(1).join(' '), enter: !values.has('no-enter'), now: values.has('now') }));
    case 'read': {
      if (p.length !== 1) return usage(p.length === 0 ? 'which pane?' : 'one pane at a time.');
      const n = number('lines', 1);
      return n.ok ? ok(invocation({ kind: 'read', target: first, lines: n.value, full: values.has('full'), ansi: values.has('ansi') }, json)) : n;
    }
    case 'wait': {
      if (p.length !== 1) return usage(p.length === 0 ? 'which agent?' : 'one agent at a time.');
      const n = number('timeout', 1);
      if (!n.ok) return n;
      const q = number('quiet', 1);
      if (!q.ok) return q;
      const match = values.get('match');
      if (q.value !== null && match !== undefined) return usage('--quiet or --match, not both.');
      if (match === '') return usage('--match needs some text.');
      const until: WaitUntil = q.value !== null ? { kind: 'quiet', seconds: q.value }
        : match !== undefined ? { kind: 'match', text: match } : { kind: 'agent' };
      return ok(invocation({ kind: 'wait', target: first, timeout: n.value ?? 3600, until }));
    }
    case 'keys': {
      if (p.length < 2) return usage(p.length === 0 ? 'which pane, and which keys?' : 'which keys?');
      const keys: string[] = [];
      for (const k of p.slice(1)) {
        const z = zellijKey(k);
        if (!z.ok) return usage(z.message);
        keys.push(z.value);
      }
      return ok(invocation({ kind: 'keys', target: first, keys }));
    }
    case 'type': case 'write':
      if (p.length < 2) return usage(p.length === 0 ? 'which pane, and what?' : 'what?');
      return ok(invocation(name === 'type' ? { kind: 'type', target: first, text: p.slice(1).join(' ') }
        : { kind: 'write', target: first, data: p.slice(1).join(' ') }));
    case 'watch':
      if (p.length !== 1) return usage(p.length === 0 ? 'which pane?' : 'one pane at a time.');
      return ok(invocation({ kind: 'watch', target: first, ansi: values.has('ansi') }));
    case 'seen':
      if (p.length > 1) return usage('one at a time.');
      return ok(invocation({ kind: 'seen', target: p[0] ?? null }));
    case 'approve': case 'deny': {
      if (p.length !== 2) return usage(p.length === 0 ? 'which conversation, and which question?' : p.length === 1 ? "which question? Its KEY is in read's output." : 'one question at a time.');
      return ok(invocation({ kind: 'answer', target: first, key: p[1] ?? '', approve: name === 'approve' }));
    }
    case 'interrupt':
      if (p.length !== 1) return usage(p.length === 0 ? 'which conversation?' : 'one at a time.');
      return ok(invocation({ kind: 'interrupt', target: first }));
    default:
      return usage('not done yet.');
  }
}

function flagText(f: Flag): string {
  return `--${f.name}${f.value === null ? '' : ` ${f.value}`}`;
}

function usageLine(s: Spec): string {
  return ['tessera', s.name, ...(s.args === '' ? [] : [s.args]), ...s.flags.map((f) => `[${flagText(f)}]`)].join(' ');
}

export function helpText(command: string | null = null): string {
  const s = command === null ? undefined : specFor(command) ?? (agentNamed(command) !== null ? specFor('tab') : undefined);
  if (s) {
    let out = `Usage: ${usageLine(s)}\n\n${s.summary}.`;
    if (s.detail !== null) out += `\n${s.detail}`;
    if (s.flags.length > 0) out += `\n\nOptions:\n${table(s.flags.map((f) => [`  ${flagText(f)}`, f.summary]))}`;
    return out;
  }
  const rows = specs.map((x) => [`  ${[x.name, ...(x.args === '' ? [] : [x.args])].join(' ')}`, x.summary]);
  return `tessera drives Tessera, the app on the Mac that shows this terminal.

${table(rows)}

TARGET is a session or a pane. A session is named by its folder (~/code/x, x, ./sub),
with host: in front for another host (server:~/x). A pane adds #id: server:~/x#3. In a
session, "." is the session itself and ".#3" a pane in it. \`sessions\` and \`agents\`
print ids.

Exit status: 0 done, 1 failed, 2 wrong usage, 3 Tessera can't be reached, 124 timed out.`;
}

// MARK: Hosts, sessions and panes

const isWhitespaceCharacter = (c: string): boolean => /^\p{White_Space}/u.test(c);

/** A host's name as typed in a target: "This Mac" → "thismac". */
export function handle(hostName: string): string {
  return graphemes(lowercased(hostName)).filter((c) => !isWhitespaceCharacter(c)).join('');
}

/** The name of a host's socket (and what its script sends as `via`), from its id. */
export function via(hostID: string): string {
  return hostID.slice(0, 8).toLowerCase();
}

export interface CLIHost { name: string; home: string }
export interface CLISession {
  /** Index into the hosts. */
  host: number;
  /** zellij's name for it. */
  name: string;
}
/** Its folder ("~/x"), or its name when that isn't a folder's. */
export const shown = (s: CLISession): string => displayPathForName(s.name) ?? s.name;

/** Where `tessera` ran. Empty session and cwd count as none. */
export interface Place { host: number | null; session: string | null; cwd: string | null }
export function place(host: number | null, session: string | null, cwd: string | null): Place {
  return { host, session: session === '' ? null : session, cwd: cwd === '' ? null : cwd };
}

/** An agent tab (M5), by its agent and its number in the session. */
export interface TabName { kind: AgentKind; number: number }

export interface Target {
  /** Index into the sessions. */
  session: number;
  pane: number | null;
  /** An agent tab: "~/x@codex-2". Never with a pane. */
  tab: TabName | null;
}

/** "server:~/code/x#3", or an agent tab's "server:~/code/x@codex-2". */
export function targetID(host: CLIHost, session: string, pane: number | null = null, tab: TabName | null = null): string {
  const suffix = tab !== null ? tabSuffix(tab.kind, tab.number) : pane === null ? '' : `#${String(pane)}`;
  return `${handle(host.name)}:${displayPathForName(session) ?? session}${suffix}`;
}

/** Splits "host:rest" when `host` is one of `hosts` (in any case, spaces left out). */
export function splitHost(text: string, hosts: readonly CLIHost[]): { host: number | null; rest: string } {
  const colon = indexOfCharacter(text, ':');
  if (colon < 0) return { host: null, rest: text };
  const h = handle(text.slice(0, colon));
  const i = hosts.findIndex((x) => same(handle(x.name), h));
  return i < 0 ? { host: null, rest: text } : { host: i, rest: text.slice(colon + 1) };
}

/**
 * An absolute path for a folder or file typed where `tessera` ran: "~/x" and "/x" as they are,
 * anything else relative to `cwd` (or home when that isn't known).
 */
export function absolutePath(path: string, home: string, cwd: string | null): string {
  if (same(path, '~') || hasPrefix(path, '~/')) return expand(path, home);
  if (hasPrefix(path, '/')) return standardize(path);
  return standardize(`${cwd ?? home}/${path}`);
}

/** Resolves "." and ".." the way `cd` would without symlinks. */
export function standardize(path: string): string {
  const parts: string[] = [];
  for (const part of splitWhere(path, (c) => c === '/')) {
    if (same(part, '.')) continue;
    if (same(part, '..')) { parts.pop(); continue; }
    parts.push(part);
  }
  return `/${parts.join('/')}`;
}

/**
 * The session (and pane) a target names:
 *  - "", "." or "#3": where `tessera` ran;
 *  - its folder exactly ("~/x", "/home/me/x", "./sub"), or a name that isn't a folder;
 *  - else its folder's last part ("x");
 *  - else the best few-letter match, as in the palette.
 * Where several fit equally, one on the caller's host wins; past that it is ambiguous.
 * "…@codex-2" names one of the session's agent tabs (M5).
 */
export function resolveTarget(input: string, hosts: readonly CLIHost[], sessions: readonly CLISession[], here: Place): Result<Target> {
  const text = trimWhitespace(input);
  const t = splitTabId(text);
  if (t === null) return resolveIn(input, text, null, hosts, sessions, here, false) ?? noMatch(input);
  // A session whose own folder ends so ("~/a@codex-1") is named by the id `sessions` prints.
  const whole = resolveIn(input, text, null, hosts, sessions, here, true);
  if (whole?.ok === true) return whole;
  return resolveIn(input, t.session, { kind: t.kind, number: t.number }, hosts, sessions, here, false) ?? noMatch(input);
}

const noMatch = (input: string): Result<Target> => problem(`No session matches “${input}”. \`tessera sessions\` lists them.`);

/** `exactOnly`: a session by its whole name or path, else null. */
function resolveIn(input: string, from: string, tab: TabName | null, hosts: readonly CLIHost[], sessions: readonly CLISession[], here: Place,
  exactOnly: boolean): Result<Target> | null {
  let text = from;
  let pane: number | null = null;
  const hash = lastIndexOfCharacter(text, '#');
  if (hash >= 0) {
    const digits = text.slice(hash + 1);
    const n = /^[0-9]+$/.test(digits) ? swiftInt(digits) : null;
    if (n !== null) { pane = n; text = text.slice(0, hash); }
  }
  if (pane !== null && tab !== null) return problem(`“${input}” names a pane and an agent tab: one or the other.`);
  const split = splitHost(text, hosts);
  let scope = split.host;
  text = split.rest;
  const hostName = (i: number): string => hosts[i]?.name ?? '';

  if (text === '' || same(text, '.')) {
    if (text === '' && scope !== null && scope !== here.host) return problem(`Which session on ${hostName(scope)}?`);
    const h = here.host, name = here.session;
    if (h === null || name === null) return problem("This terminal isn't in a session Tessera shows: name one.");
    const i = sessions.findIndex((s) => s.host === h && same(s.name, name));
    if (i < 0) return problem(`Tessera doesn't list this terminal's session (${name}).`);
    return ok({ session: i, pane, tab });
  }
  if (same(text, '..') || hasPrefix(text, './') || hasPrefix(text, '../')) {
    const h = here.host, cwd = here.cwd;
    if (h === null || cwd === null || (scope !== null && scope !== h)) {
      return problem(`“${input}” is relative to this terminal's folder, which isn't known.`);
    }
    scope = h;
    const home = hosts[h]?.home ?? '';
    text = abbreviate(absolutePath(text, home, cwd), home);
  }

  const candidates = sessions.flatMap((s, i) => (scope === null || s.host === scope ? [i] : []));
  const pick = (hits: number[]): Result<Target> | null => {
    if (hits.length === 0) return null;
    if (hits.length === 1) return ok({ session: hits[0] ?? 0, pane, tab });
    const mine = hits.filter((i) => sessions[i]?.host === here.host);
    if (mine.length === 1) return ok({ session: mine[0] ?? 0, pane, tab });
    const ids = hits.slice(0, 6).map((i) => {
      const s = sessions[i];
      return s ? targetID(hosts[s.host] ?? { name: '', home: '' }, s.name) : '';
    });
    return problem(`“${input}” could be any of: ${ids.join(', ')}. Say which.`);
  };
  const typed = normalize(text);
  const exact = pick(candidates.filter((i) => {
    const s = sessions[i];
    if (!s) return false;
    const q = hasPrefix(typed, '/') ? abbreviate(typed, hosts[s.host]?.home ?? '') : typed;
    return same(shown(s), q) || same(s.name, q);
  }));
  if (exact || exactOnly) return exact;
  const last = (i: number): string => {
    const sh = sessions[i] ? shown(sessions[i]) : '';
    return splitWhere(sh, (c) => c === '/').at(-1) ?? sh;
  };
  const byLast = pick(candidates.filter((i) => same(lowercased(last(i)), lowercased(typed))));
  if (byLast) return byLast;
  const scored = candidates.flatMap((i) => {
    const s = sessions[i];
    const score = s ? fuzzyTerms(typed, last(i), shown(s)) : null;
    return score === null ? [] : [[i, score] as const];
  });
  if (scored.length > 0) {
    const best = Math.max(...scored.map(([, sc]) => sc));
    const r = pick(scored.filter(([, sc]) => sc === best).map(([i]) => i));
    if (r) return r;
  }
  return null;
}

// MARK: Output

const stateNames: Readonly<Record<AgentState, string>> = { needsYou: 'needs-you', failed: 'failed', done: 'done', working: 'working', idle: 'idle' };
export const stateName = (s: AgentState): string => stateNames[s];

/** "12s", "4m", "3h", "2d". Times are ms since 1970. */
export function ago(date: number | null, now: number): string {
  if (date === null) return '-';
  const s = Math.max(0, Math.trunc((now - date) / 1000));
  if (s < 60) return `${String(s)}s`;
  if (s < 3600) return `${String(Math.trunc(s / 60))}m`;
  if (s < 86400) return `${String(Math.trunc(s / 3600))}h`;
  return `${String(Math.trunc(s / 86400))}d`;
}

const trailingSpace = /\p{White_Space}+$/u;

/**
 * NSString's padding(toLength:withPad:startingAt:): by UTF-16 units, cutting a longer string
 * (a cut emoji shows as U+FFFD, as it does in 0.2).
 */
function padUTF16(s: string, n: number): string {
  if (s.length >= n) {
    const cut = s.slice(0, n);
    return /[\ud800-\udbff]$/.test(cut) ? `${cut.slice(0, -1)}�` : cut;
  }
  return s + ' '.repeat(n - s.length);
}

/** Columns two spaces apart; the last one isn't padded. */
export function table(rows: readonly (readonly string[])[]): string {
  const n = Math.max(0, ...rows.map((r) => r.length));
  const widths = new Array<number>(n).fill(0);
  for (const r of rows) r.forEach((c, i) => { if (i < r.length - 1) widths[i] = Math.max(widths[i] ?? 0, count(c)); });
  return rows.map((r) => r.map((c, i) => (i < r.length - 1 ? padUTF16(c, widths[i] ?? 0) : c)).join('  ').replace(trailingSpace, '')).join('\n');
}

/** JSONEncoder's string escapes. */
function jsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (c < 0x20) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else if (c >= 0xd800 && c <= 0xdfff) out += '�';
    else out += ch;
  }
  return `${out}"`;
}

/** JSONEncoder with .prettyPrinted, .sortedKeys and .withoutEscapingSlashes. null keys are left out. */
export function prettyJSON(value: unknown): string {
  const text = encode(value, '');
  return text === '[\n\n]' ? '[]' : text;
}

function encode(v: unknown, indent: string): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return jsonString(v);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const inner = `${indent}  `;
  if (Array.isArray(v)) {
    if (v.length === 0) return `[\n\n${indent}]`;
    return `[\n${v.map((x) => inner + encode(x, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return `{\n\n${indent}}`;
  return `{\n${entries.map(([k, x]) => `${inner}${jsonString(k)} : ${encode(x, inner)}`).join(',\n')}\n${indent}}`;
}

/** ISO8601DateFormatter's: seconds, UTC, no fraction. `date` is ms since 1970. */
export function iso(date: number | null): string | null {
  if (date === null) return null;
  return new Date(Math.round(date)).toISOString().replace(/\.\d+Z$/, 'Z');
}

/** What ISO8601DateFormatter reads back from `iso`; null for anything else. */
export function parseISO(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2})$/.exec(text);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, zone] = m.map(Number);
  const base = Date.UTC(y ?? 0, (mo ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0, s ?? 0);
  const z = m[7] ?? 'Z';
  if (z === 'Z' || zone === undefined) return base;
  const sign = z.startsWith('-') ? -1 : 1;
  const [zh, zm] = z.slice(1).split(':').map(Number);
  return base - sign * ((zh ?? 0) * 60 + (zm ?? 0)) * 60_000;
}

export interface AgentRow {
  id: string;
  agent: string;
  /** What the app shows: needs-you, failed, done, working or idle. */
  state: string;
  waiting: boolean;
  /** When it got to that state (ISO 8601), if known. */
  since: string | null;
  label: string;
  message: string;
}

export function agentsText(rows: readonly AgentRow[], now: number): string {
  if (rows.length === 0) return '';
  return table([['ID', 'AGENT', 'STATE', 'SINCE', 'ABOUT'], ...rows.map((r) => {
    const about = [r.label, r.message].filter((x) => x !== '').join(' · ');
    return [r.id, r.agent, r.state, ago(r.since === null ? null : parseISO(r.since), now), about];
  })]);
}

export interface SessionRow {
  id: string;
  host: string;
  /** The folder ("~/x"); null for a session not named after one. */
  folder: string | null;
  /** running, exited, closed, or offline (its host isn't connected). */
  status: string;
  agents: { pane: number; agent: string; state: string }[];
}

export function sessionsText(rows: readonly SessionRow[]): string {
  if (rows.length === 0) return '';
  return table([['ID', 'STATUS', 'AGENTS'], ...rows.map((r) =>
    [r.id, r.status, r.agents.map((a) => `${a.agent}#${String(a.pane)} ${a.state}`).join(', ')])]);
}

export interface Context {
  host: string | null; session: string | null; pane: string | null; cwd: string | null; app: string;
  /** Which hosts this `tessera` reaches (new in 1.0; 0.2 had no such line). */
  access?: 'all hosts' | 'this host';
}

export function contextText(c: Context): string {
  return table([
    ['host', c.host ?? '-'], ['session', c.session ?? '-'], ['pane', c.pane ?? '-'], ['cwd', c.cwd ?? '-'],
    ...(c.access === undefined ? [] : [['access', c.access]]), ['app', c.app],
  ]);
}

/**
 * What `dump-screen` printed, for reading: no spaces at the ends of rows, no blank rows at the
 * end, and one blank row where there were several (agents leave the middle of the screen empty,
 * which would fill `--lines`). The last `lines` lines when given.
 */
export function screen(dump: string, lines: number | null): string {
  let rows: string[] = [];
  for (const row of dump.split('\n')) {
    const r = row.replace(trailingSpace, '');
    if (r === '' && rows.at(-1) === '') continue;
    rows.push(r);
  }
  while (rows.at(-1) === '') rows.pop();
  if (lines !== null) rows = rows.slice(Math.max(0, rows.length - lines));
  return rows.join('\n');
}

/**
 * What `wait` prints when it is over: "server:~/x#3 needs-you: Allow Bash?". A message that
 * only repeats the state ("done") is left out.
 */
export function waitLine(id: string, state: AgentState, message: string): string {
  const name = stateName(state);
  const said = trimWhitespaceAndNewlines(message);
  const lower = lowercased(said);
  const sameAsState = said === '' || same(lower, name) || same(lower, name.replaceAll('-', ' '));
  return sameAsState ? `${id} ${name}` : `${id} ${name}: ${said}`;
}

/** What is typed in a new tab's shell to start an agent on a prompt. */
export function startLine(agent: string, prompt: string | null): string {
  if (prompt === null || prompt === '') return agent;
  // Antigravity's own prompt option; Claude Code and Codex take it as their argument.
  return same(agent, 'agy') ? `agy -i ${shq(prompt)}` : `${agent} ${shq(prompt)}`;
}

// MARK: Waiting

export type WaitOutcome =
  | { kind: 'state'; state: AgentState }
  /** The pane was an agent and isn't any more (closed, or the agent quit). */
  | { kind: 'gone' }
  /** The pane never showed up as an agent. */
  | { kind: 'notAgent' };

/**
 * When `tessera wait` is over. It begins when asked, often right after `send`: the agent may
 * not have started yet, and the state the app last saw (up to a poll old) may be from before.
 * Times are ms since 1970.
 */
export class AgentWait {
  /** A needs-you seen this long after the start is no longer the one from before. */
  static readonly graceMs = 4000;
  /** How long a pane may take to show up as an agent (sessions without agents are asked every 10 s). */
  static readonly appearLimitMs = 15_000;
  private sawWorking: boolean;
  private sawAgent: boolean;

  constructor(readonly start: number, private readonly initial: AgentState | null) {
    this.sawWorking = initial === 'working';
    this.sawAgent = initial !== null;
  }

  /** The agent's state now (null: not an agent now) and when zellij says it changed. */
  step(state: AgentState | null, changedAt: number | null, now: number): WaitOutcome | null {
    if (state === null) {
      if (this.sawAgent) return { kind: 'gone' };
      return now - this.start >= AgentWait.appearLimitMs ? { kind: 'notAgent' } : null;
    }
    this.sawAgent = true;
    const fresh = (changedAt ?? -Infinity) >= this.start;
    switch (state) {
      case 'working':
        this.sawWorking = true;
        return null;
      case 'needsYou':
        return this.sawWorking || fresh || now - this.start >= AgentWait.graceMs ? { kind: 'state', state } : null;
      case 'done': case 'failed':
        return this.sawWorking || fresh ? { kind: 'state', state } : null;
      case 'idle': {
        // A finish turned idle between two polls; not a "done" from before fading to idle.
        const finishedUnseen = fresh && this.initial !== 'done' && this.initial !== 'failed';
        return this.sawWorking || finishedUnseen ? { kind: 'state', state } : null;
      }
    }
  }
}

// MARK: Scripts for one pane of a session, by its id (zellij's terminal_N)

/** Pastes `text` (bracketed, so its line breaks don't submit it) and presses Return. */
export function paneSend(z: string, session: string, pane: number, text: string, enter: boolean): string {
  const s = `${shq(z)} --session ${shq(session)} action`;
  const lines: string[] = [];
  if (text !== '') lines.push(`${s} paste --pane-id terminal_${String(pane)} ${shq(text)} 2>&1 || exit 1`);
  if (enter) {
    // A Return right on the heels of a paste can be taken as part of it.
    if (text !== '') lines.push('sleep 0.2');
    lines.push(`${s} write --pane-id terminal_${String(pane)} 13 2>&1`);
  }
  return lines.length === 0 ? 'true' : lines.join('\n');
}

export function paneRead(z: string, session: string, pane: number, full: boolean, ansi = false): string {
  return `${shq(z)} --session ${shq(session)} action dump-screen --pane-id terminal_${String(pane)}${full ? ' --full' : ''}${ansi ? ' --ansi' : ''}`;
}

/** Shows a pane (and its tab) to the session's terminal, once one is attached. */
export function paneFocus(z: string, session: string, pane: number): string {
  return `${waitForClient(z, session)}${shq(z)} --session ${shq(session)} action focus-pane-id terminal_${String(pane)} 2>&1`;
}
