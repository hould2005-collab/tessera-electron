// The Agent Client Protocol (version 1, as agentclientprotocol.com gives it) into the
// conversation model: `session/update`s, `session/request_permission`, and the turn a
// `session/prompt` is. agy speaks it (`agy acp`). Built against the protocol and a stand-in
// (test/support/fake-acp.mjs): a real agy is a check by hand.
//
// ACP has no turn ids and no item ids for messages, so the app makes them: a turn is a prompt
// until its answer, and a message is a run of chunks of one kind. What that takes to follow is
// kept per session in `AcpSession`, which each function here returns anew.
//
// Read defensively: a field that isn't what the protocol says is left out, never thrown on.

import { requestKey } from './codex-events';
import {
  agentTitles,
  makeItem,
  type Ask,
  type Conversation,
  type ConversationEvent,
  type FileChange,
  type Item,
  type ItemStatus,
  type Look,
  type PlanStep,
  type Waiting,
} from './conversation';
import { asInt, asObject, asObjects, asString, type JSONObject } from './json';

/** The protocol's major version, which `initialize` names. */
export const acpProtocolVersion = 1;

const agent = agentTitles.agy;

/**
 * What the app says it is, in `initialize`. It reads and writes no files for the agent and runs
 * no terminals for it: the agent works on its own host, where the app has no hands.
 */
export function acpInitialize(version: string): JSONObject {
  return {
    protocolVersion: acpProtocolVersion,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'tessera', title: 'Tessera', version },
  };
}

export type AcpHello = { ok: true; loadSession: boolean; version: string | null } | { ok: false; message: string };

/** `initialize`'s answer: whether it can load a session again, and its version when it gives one. */
export function acpHello(result: unknown): AcpHello {
  const r = asObject(result);
  const v = r?.protocolVersion;
  if (v !== acpProtocolVersion) {
    const said = typeof v === 'number' || typeof v === 'string' ? ` (${brief(String(v), 20)})` : '';
    return { ok: false, message: `${agent} speaks another version of its protocol${said} than this Tessera does.` };
  }
  const version = asString(asObject(r?.agentInfo)?.version);
  return { ok: true, loadSession: asObject(r?.agentCapabilities)?.loadSession === true, version: version === null || version === '' ? null : brief(version, 40) };
}

/** No MCP servers: the agent has its own configuration for those. */
export const acpNewSession = (cwd: string): JSONObject => ({ cwd, mcpServers: [] });

export type AcpNoLoad = { ok: false; message: string; ended: true } | { ok: false; message: string; ended?: undefined };

/**
 * `session/load` for a session from before. Without `loadSession` the conversation is over.
 * One whose load timed out on this connection (`abandoned`) isn't loaded on it again: its
 * replay may still be coming, and would mix with a second one's.
 */
export function acpLoad(loadSession: boolean, abandoned: boolean, sessionId: string, cwd: string): { ok: true; params: JSONObject } | AcpNoLoad {
  if (!loadSession) return { ok: false, message: acpEnded, ended: true };
  if (abandoned) return { ok: false, message: acpSlow };
  return { ok: true, params: { sessionId, cwd, mcpServers: [] } };
}

/**
 * A load that failed. One that timed out leaves the session abandoned for this connection
 * (`abandon`): the connection stays, for the other tabs it carries.
 */
export function acpLoadFailed(e: AcpError, timedOut: boolean, place: string): { message: string; abandon: boolean } {
  return timedOut ? { message: acpSlow, abandon: true } : { message: acpFailure('open the conversation again', e, place), abandon: false };
}

/** `session/new`'s id: one the app can keep, and not one it already has (two tabs would become one). */
export function acpNewId(result: unknown, taken: (id: string) => boolean): { ok: true; value: string } | { ok: false; message: string } {
  const id = asId(asObject(result)?.sessionId);
  if (id === null) return { ok: false, message: `${agent} started a conversation without an id the app can keep.` };
  if (taken(id)) return { ok: false, message: `${agent} gave a new conversation the id of one that is open.` };
  return { ok: true, value: id };
}
export const acpPromptParams = (sessionId: string, text: string): JSONObject => ({ sessionId, prompt: [{ type: 'text', text }] });

/** The answer to a permission that nobody will give: the turn was stopped, or it can't be shown. */
export const acpCancelled: JSONObject = { outcome: { outcome: 'cancelled' } };
const selected = (optionId: string): JSONObject => ({ outcome: { outcome: 'selected', optionId } });

/** What a tab says when its session can't be opened again. */
export const acpEnded = `${agent} can’t open this conversation again. Start a new one.`;
/** What a prompt gets while a turn runs: ACP has no way to add to a running turn. */
export const acpBusy = `${agent} is still working on the last prompt. Wait for it, or stop it first.`;

/** What a prompt gets after a stopped turn the agent never answered: its work may still be coming. */
export const acpHeld = `${agent} hasn’t stopped the last prompt yet. Wait, or close this conversation and start a new one.`;
/** What a tab says when its session didn't load in time on this connection. */
export const acpSlow = `${agent} didn’t open this conversation in time. It is tried again when ${agent} starts again.`;

/** JSON-RPC's codes the app answers with, and the one ACP gives a request that needs the person signed in. */
export const acpCodes = { methodNotFound: -32601, invalidParams: -32602, authRequired: -32000 } as const;

/** How long a stopped turn may wait for the agent to say it stopped, before the app takes it as stopped. */
export const acpStopMs = 30_000;
/** The most questions a session has waiting on the user at once; one past them is answered `cancelled`. */
export const maxWaiting = 20;

export interface AcpError { code: number; message: string }

/**
 * Why something failed, in the tab's words: that nobody is signed in, when that is the
 * agent's reason (for a new session, a load or a prompt alike), else `what` and its message.
 */
export function acpFailure(what: string | null, e: AcpError, place: string): string {
  if (e.code === acpCodes.authRequired) return `${agent} isn't signed in on ${place}. Run agy in a terminal there to sign in, then try again.`;
  const message = e.message.trim() === '' ? `${agent} reported an error.` : short(e.message);
  return what === null ? message : `${agent} couldn't ${what}: ${message}`;
}

const brief = (s: string, most = 300): string => (s.length > most ? `${s.slice(0, most - 1)}…` : s);

const short = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 2000 ? `${s.slice(0, 1999)}…` : s;
};

/** The most characters of an id the agent makes that the app keeps: a longer one is no id. */
const maxId = 200;
const asId = (v: unknown): string | null => { const s = asString(v); return s === null || s === '' || s.length > maxId ? null : s; };

// MARK: The session

type MessageKind = 'user' | 'agent' | 'reasoning';

/**
 * A tool call as the app has it so far, without its text and diffs: an update gives only what
 * changed, and those stay in the call's item, under the conversation's limits.
 */
interface AcpTool {
  title: string;
  kind: string;
  status: ItemStatus;
  /** What it runs, when its input says so. */
  command: string | null;
  cwd: string;
  input: string;
  places: string[];
  rawOutput: string;
  /** Its content had text: the item's output is that, not the raw output. */
  said: boolean;
}

const blankTool: AcpTool = { title: '', kind: 'other', status: 'running', command: null, cwd: '', input: '', places: [], rawOutput: '', said: false };

/** The most tool calls followed at once; the oldest is forgotten, and an update to it starts it anew. */
export const maxTools = 200;
/** The most files of one tool call, places it names, and paths a question lists. */
const maxFiles = 200;
const maxPlaces = 20;
const maxPaths = 50;

export interface AcpSession {
  /** The turn updates belong to: the prompt waiting for its answer, or the one being replayed. */
  turnId: string | null;
  /** The turn that ended last, for what the agent says of it afterwards (a tool call's end). */
  lastTurnId: string | null;
  /** The message being written: the next chunk of its kind joins it. */
  open: { kind: MessageKind; itemId: string; messageId: string | null } | null;
  /** Messages made, for their ids. */
  made: number;
  tools: ReadonlyMap<string, AcpTool>;
  /** While `session/load` replays the history: the turns made of it so far. */
  replayed: number | null;
  /** Stop was asked and the prompt isn't answered yet: what the agent asks meanwhile is cancelled. */
  cancelling: boolean;
  /** The permissions waiting on the user: each question's key, and its request's id. */
  asked: ReadonlyMap<string, string | number>;
  /**
   * A stopped turn the app gave up on, whose prompt the agent hasn't answered: it may still
   * be working on it, and ACP has nothing to tell its updates from a next turn's. Until that
   * answer comes no prompt is taken, updates are dropped and permissions cancelled.
   */
  held: string | null;
}

export const newAcpSession: AcpSession = { turnId: null, lastTurnId: null, open: null, made: 0, tools: new Map(), replayed: null, cancelling: false, asked: new Map(), held: null };

/** An answer to one of the agent's requests. */
export type AcpReply = { id: string | number; result: unknown } | { id: string | number; error: AcpError };

/** What a message changes: the session, the conversation's events, and the answers to send. */
export interface AcpStep { session: AcpSession; events: ConversationEvent[]; replies: AcpReply[] }

const same = (s: AcpSession): AcpStep => ({ session: s, events: [], replies: [] });

/** Everything the session waits on is answered `cancelled` and goes from the tab. */
function cancelAsked(s: AcpSession): AcpStep {
  const events: ConversationEvent[] = [];
  const replies: AcpReply[] = [];
  for (const [key, id] of s.asked) {
    replies.push({ id, result: acpCancelled });
    events.push({ kind: 'resolved', key });
  }
  return { session: s.asked.size === 0 ? s : { ...s, asked: new Map() }, events, replies };
}

/**
 * A prompt: its turn starts, with the prompt in it (the agent doesn't say it back). Refused
 * while a turn runs (`running` is the tab's, the session's own counts too): ACP has no way to
 * add to one, so the app queues it (src/core/prompt-queue.ts). Refused too while the session
 * is held for a stopped prompt's answer.
 */
export function acpSend(s: AcpSession, turnId: string, text: string, running: string | null): { ok: true; step: AcpStep } | { ok: false; message: string } {
  if (running !== null || s.turnId !== null) return { ok: false, message: acpBusy };
  if (s.held !== null) return { ok: false, message: acpHeld };
  return {
    ok: true,
    step: {
      session: { ...s, turnId, lastTurnId: null, open: null, tools: new Map(), cancelling: false },
      events: [{ kind: 'turnStarted', turnId }, { kind: 'item', turnId, item: makeItem(`${turnId}-prompt`, { kind: 'user', text }, 'done') }],
      replies: [],
    },
  };
}

export type AcpAnswer = { ok: true; result: unknown } | { ok: false; error: AcpError };

const stopNotes: Readonly<Record<string, string>> = {
  max_tokens: `${agent} stopped at its limit of tokens.`,
  max_turn_requests: `${agent} stopped at its limit of requests for one turn.`,
  refusal: `${agent} refused to go on.`,
};

function ended(s: AcpSession, turnId: string, events: ConversationEvent[]): AcpStep {
  // What still waits gets its answer: the agent may be holding a request open for it.
  const cancelled = cancelAsked(s);
  return { session: { ...cancelled.session, turnId: null, lastTurnId: turnId, open: null, cancelling: false }, events, replies: cancelled.replies };
}

/**
 * The prompt's answer, which ends its turn: stopped when the agent says it was cancelled, failed
 * on an error (`place` is where it runs, for where to sign in), else done (with why, when it
 * stopped short). Every permission still waiting is answered `cancelled`.
 */
export function acpTurnEnd(s: AcpSession, a: AcpAnswer, place: string): AcpStep {
  const turnId = s.turnId;
  if (turnId === null) return same(s);
  if (!a.ok) return ended(s, turnId, [{ kind: 'turnEnded', turnId, state: 'failed', error: acpFailure(null, a.error, place) }]);
  const reason = asString(asObject(a.result)?.stopReason) ?? '';
  if (reason === 'cancelled') return ended(s, turnId, [{ kind: 'turnEnded', turnId, state: 'interrupted', error: null }]);
  const note = stopNotes[reason];
  return ended(s, turnId, [...(note === undefined ? [] : [{ kind: 'note' as const, turnId, text: note, error: false }]), { kind: 'turnEnded', turnId, state: 'done', error: null }]);
}

/**
 * Stop: `cancel` says to send `session/cancel`, and every permission the session waits on is
 * answered `cancelled`, as the protocol asks. The turn ends when the agent answers its prompt
 * (`acpTurnEnd`), or, if it never does, after `acpStopMs` (`acpUnstopped`). Until then what it
 * asks is cancelled too.
 */
export function acpCancel(s: AcpSession, turnId: string): AcpStep & { cancel: boolean } {
  if (s.turnId !== turnId || s.replayed !== null) return { ...same(s), cancel: false };
  const cancelled = cancelAsked(s);
  return { ...cancelled, session: { ...cancelled.session, cancelling: true }, cancel: true };
}

/**
 * A stopped turn the agent hasn't answered in `acpStopMs`: shown as stopped, saying so. The
 * session stays held until the prompt's answer comes (`acpPromptAnswered`).
 */
export function acpUnstopped(s: AcpSession, turnId: string): AcpStep {
  if (s.turnId !== turnId || !s.cancelling) return same(s);
  const step = ended(s, turnId, [
    { kind: 'note', turnId, text: `${agent} didn’t say it stopped. It takes no prompt here until it does.`, error: false },
    { kind: 'turnEnded', turnId, state: 'interrupted', error: null },
  ]);
  return { ...step, session: { ...step.session, held: turnId } };
}

/**
 * The answer to the prompt that was turn `turnId`: the running turn's end, or, for a turn the
 * app gave up on, the session free again. Any other (a turn of a session since reset) is nothing.
 */
export function acpPromptAnswered(s: AcpSession, turnId: string, a: AcpAnswer, place: string): AcpStep {
  if (s.turnId === turnId) return acpTurnEnd(s, a, place);
  if (s.held === turnId) return { session: { ...s, held: null }, events: [], replies: [] };
  return same(s);
}

/** The tab closed: `cancel` says a turn runs and should be stopped; what waits is answered `cancelled`. */
export function acpForget(s: AcpSession): { replies: AcpReply[]; cancel: boolean } {
  return { replies: cancelAsked(s).replies, cancel: s.turnId !== null && s.replayed === null && !s.cancelling };
}

/** The user's answer to the question with `key`: the request to answer, once. Null when it doesn't wait. */
export function acpAnswer(s: AcpSession, key: string): { session: AcpSession; id: string | number } | null {
  const id = s.asked.get(key);
  if (id === undefined) return null;
  const asked = new Map(s.asked);
  asked.delete(key);
  return { session: { ...s, asked }, id };
}

/** `session/load` is about to replay the history: updates make turns of their own until `acpReplayEnd`. */
export const acpReplayStart = (): AcpSession => ({ ...newAcpSession, replayed: 0 });

/** The replay is over: its last turn ends, and the session waits for a prompt. */
export function acpReplayEnd(s: AcpSession): AcpStep {
  const events: ConversationEvent[] = s.turnId === null ? [] : [{ kind: 'turnEnded', turnId: s.turnId, state: 'done', error: null }];
  return { session: newAcpSession, events, replies: [] };
}

/** The session a notification or a request is for. */
export const acpSessionId = (params: unknown): string | null => asString(asObject(params)?.sessionId);

// MARK: Content

/** A content block as text: what isn't text is named, not shown. */
function blockText(v: unknown): string {
  const b = asObject(v);
  switch (b?.type) {
    case 'text': return asString(b.text) ?? '';
    case 'image': return '[image]';
    case 'audio': return '[audio]';
    case 'resource_link': return asString(b.uri) ?? asString(b.name) ?? '';
    case 'resource': {
      const r = asObject(b.resource);
      return asString(r?.text) ?? (asString(r?.uri) === null ? '' : `[${asString(r?.uri) ?? ''}]`);
    }
    default: return '';
  }
}

const lines = (text: string): string[] => {
  if (text === '') return [];
  const l = text.split('\n');
  if (l.at(-1) === '') l.pop();
  return l;
};

/**
 * A file's old and new text as one hunk of a unified diff: the lines that differ between the
 * first and the last that do, with three around them. Not the smallest diff, but one pass over
 * each text, whatever an agent sends.
 */
export function acpDiff(oldText: string, newText: string): string {
  if (oldText === newText) return '';
  const a = lines(oldText);
  const b = lines(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const from = Math.max(0, head - 3);
  const after = Math.min(tail, 3);
  const countA = a.length - tail + after - from;
  const countB = b.length - tail + after - from;
  const at = (count: number): string => `${String(count === 0 ? from : from + 1)},${String(count)}`;
  return [
    `@@ -${at(countA)} +${at(countB)} @@`,
    ...a.slice(from, head).map((l) => ` ${l}`),
    ...a.slice(head, a.length - tail).map((l) => `-${l}`),
    ...b.slice(head, b.length - tail).map((l) => `+${l}`),
    ...a.slice(a.length - tail, a.length - tail + after).map((l) => ` ${l}`),
  ].join('\n');
}

/** A tool call's content: its text, and the files it changes (so many, their paths held to a length). */
function toolContent(v: unknown): { text: string; changes: FileChange[] } {
  const texts: string[] = [];
  const changes: FileChange[] = [];
  for (const c of Array.isArray(v) ? v : []) {
    const o = asObject(c);
    switch (o?.type) {
      case 'content': texts.push(blockText(o.content)); break;
      case 'terminal': texts.push('[terminal]'); break;
      case 'diff': {
        const path = asString(o.path);
        const newText = asString(o.newText);
        if (path === null || newText === null || changes.length >= maxFiles) break;
        const oldText = asString(o.oldText);
        changes.push({ path: short(path), change: oldText === null ? 'add' : 'update', movedTo: null, diff: acpDiff(oldText ?? '', newText) });
        break;
      }
      default: break;
    }
  }
  return { text: texts.filter((t) => t !== '').join('\n'), changes };
}

const places = (v: unknown): string[] => (asObjects(v) ?? []).flatMap((l) => {
  const path = asString(l.path);
  const line = asInt(l.line);
  return path === null ? [] : [brief(line === null ? path : `${path}:${String(line)}`)];
}).slice(0, maxPlaces);

const toolStatus = (v: unknown): ItemStatus | null => {
  switch (v) {
    case 'pending': case 'in_progress': return 'running';
    case 'completed': return 'done';
    case 'failed': return 'failed';
    default: return null;
  }
};

/** What a tool's input says it runs: `command` as a string, or as words. */
function commandOf(input: JSONObject | null): string | null {
  const c = input?.command;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.length > 0 && c.every((x) => typeof x === 'string')) return c.join(' ');
  return null;
}

/** `u` (a tool call, or an update to one) onto what the app has of it: what `u` leaves out stays. */
function mergeTool(was: AcpTool, u: JSONObject): AcpTool {
  const t = { ...was };
  const title = asString(u.title);
  if (title !== null) t.title = brief(title);
  const kind = asString(u.kind);
  if (kind !== null) t.kind = brief(kind, 40);
  t.status = toolStatus(u.status) ?? t.status;
  if (u.rawInput !== undefined && u.rawInput !== null) {
    const input = asObject(u.rawInput);
    t.input = short(u.rawInput);
    const command = commandOf(input);
    t.command = command === null ? null : cap(command);
    t.cwd = short(asString(input?.cwd) ?? '');
  }
  if (Array.isArray(u.locations)) t.places = places(u.locations);
  if (u.rawOutput !== undefined && u.rawOutput !== null) t.rawOutput = short(u.rawOutput);
  return t;
}

/** A command is shown in full to be approved, so it is kept long; not without end. */
const cap = (s: string): string => (s.length > 100_000 ? `${s.slice(0, 99_999)}…` : s);

const toolDetail = (t: AcpTool): string => [t.places.join('\n'), t.input].filter((x) => x !== '').join('\n');

const lookFields = (t: AcpTool): { looks?: Look[] } => { const looks = toolLooks(t); return looks === null ? {} : { looks }; };

/** A string field of a tool's input, as it is kept (JSON): `query`, `url`. */
const inputField = (t: AcpTool, ...names: string[]): string | undefined =>
  names.map((n) => new RegExp(`"${n}":"((?:[^"\\\\]|\\\\.)*)"`).exec(t.input)?.[1]).find((v) => v !== undefined)?.replace(/\\(.)/g, '$1');

/**
 * A tool call that only looks, by its kind (the agent's word for it: one that changes a file
 * says so with its diffs, and is a file change): a file read, named by its place without a line,
 * else its title; a search by what its input looks for, else its title; a page fetched by its
 * address, which says where it went, else its title.
 */
function toolLooks(t: AcpTool): Look[] | null {
  const title = t.title.replace(/^(?:read|search(?:ed)?|fetch(?:ed)?)\s+/i, '');
  const name = t.kind === 'read' ? t.places[0]?.replace(/:\d+$/, '') ?? title
    : t.kind === 'search' ? inputField(t, 'query', 'pattern') ?? title
      : inputField(t, 'url') ?? title;
  switch (t.kind) {
    case 'read': case 'search': case 'fetch': return [{ kind: t.kind, name: brief(name, 500) }];
    default: return null;
  }
}

/**
 * An agent's tool call id as an item's: under a name of its own, so it can never be an id the
 * app makes (a prompt's, a message's, a plan's, a note's).
 */
export const acpToolItem = (toolCallId: string): string => `tool:${toolCallId}`;

function withTool(s: AcpSession, id: string, t: AcpTool): AcpSession {
  const tools = new Map(s.tools);
  tools.delete(id);
  tools.set(id, t);
  if (tools.size > maxTools) for (const k of tools.keys()) { tools.delete(k); break; }
  return { ...s, tools };
}

const itemIn = (c: Conversation | null, turnId: string, itemId: string): Item | undefined =>
  c?.turns.find((t) => t.id === turnId)?.items.find((i) => i.id === itemId);

/**
 * A tool call, or an update to one, as its item: a file change when it carries diffs, a command
 * when it runs one, else a tool. Text and diffs an update leaves out are the item's own, as the
 * conversation `c` has it.
 */
function tooled(s: AcpSession, turnId: string, id: string, u: JSONObject, fresh: boolean, c: Conversation | null): { session: AcpSession; item: Item; tool: AcpTool } {
  const tool = mergeTool(fresh ? blankTool : s.tools.get(id) ?? blankTool, u);
  const itemId = acpToolItem(id);
  const was = fresh ? undefined : itemIn(c, turnId, itemId);
  let text = '';
  let changes: FileChange[] = [];
  let cut = 0;
  if (Array.isArray(u.content)) {
    ({ text, changes } = toolContent(u.content));
    tool.said = text !== '';
  } else if (was !== undefined) {
    cut = was.cut;
    if (was.kind === 'fileChange') changes = was.changes;
    else if (tool.said && (was.kind === 'command' || was.kind === 'tool')) text = was.output;
  }
  // After its turn nothing is left running.
  const status = s.turnId === null && tool.status === 'running' ? 'done' : tool.status;
  const output = tool.said ? text : tool.rawOutput;
  const made = changes.length > 0 ? makeItem(itemId, { kind: 'fileChange', changes }, status)
    : tool.kind === 'execute' ? makeItem(itemId, { kind: 'command', command: tool.command ?? tool.title, cwd: tool.cwd, output, exitCode: null }, status)
      : makeItem(itemId, { kind: 'tool', name: tool.title !== '' ? tool.title : tool.kind, detail: toolDetail(tool), output, ...lookFields(tool) }, status);
  return { session: withTool(s, id, tool), item: { ...made, cut: made.cut + cut }, tool };
}

// MARK: Updates

const messageKinds: Readonly<Record<string, MessageKind>> = { user_message_chunk: 'user', agent_message_chunk: 'agent', agent_thought_chunk: 'reasoning' };

const planSteps = (v: unknown): PlanStep[] => (asObjects(v) ?? []).slice(0, maxFiles).flatMap((e): PlanStep[] => {
  const step = asString(e.content);
  if (step === null) return [];
  return [{ step: short(step), status: e.status === 'completed' ? 'completed' : e.status === 'in_progress' ? 'inProgress' : 'pending' }];
});

/** The message being written is over (something else came): it is done, not left as if still coming. */
function closeOpen(s: AcpSession, turnId: string, c: Conversation | null): { session: AcpSession; events: ConversationEvent[] } {
  if (s.open === null) return { session: s, events: [] };
  const found = itemIn(c, turnId, s.open.itemId);
  const events: ConversationEvent[] = found?.status === 'running' ? [{ kind: 'item', turnId, item: { ...found, status: 'done' } }] : [];
  return { session: { ...s, open: null }, events };
}

/** While replaying: the turn an update belongs to, a new one starting at each prompt. */
function replayTurn(s: AcpSession, kind: MessageKind | null, c: Conversation | null): { session: AcpSession; events: ConversationEvent[] } {
  if (s.replayed === null) return { session: s, events: [] };
  const prompt = kind === 'user' && s.open?.kind !== 'user';
  if (s.turnId !== null && !prompt) return { session: s, events: [] };
  const events: ConversationEvent[] = [];
  let session = s;
  if (s.turnId !== null) {
    const closed = closeOpen(s, s.turnId, c);
    session = closed.session;
    events.push(...closed.events, { kind: 'turnEnded', turnId: s.turnId, state: 'done', error: null });
  }
  const turnId = `r${String(s.replayed + 1)}`;
  events.push({ kind: 'turnStarted', turnId });
  return { session: { ...session, turnId, open: null, tools: new Map(), replayed: s.replayed + 1 }, events };
}

/**
 * A `session/update`'s params into events. `c` is the session's conversation as it stands
 * (the one the events are applied to), for the message a new kind of update closes and the
 * text a tool call's update leaves out.
 *
 * - The user's own words come only in a replay: live, the prompt is already in its turn, and
 *   one said back would show twice.
 * - Between turns, only a tool call's update is taken (one ending late), into the turn that
 *   ended last and never left running there; the rest is dropped, as is everything before the
 *   first turn.
 */
export function acpUpdate(s: AcpSession, params: unknown, c: Conversation | null): AcpStep {
  const u = asObject(asObject(params)?.update);
  const what = asString(u?.sessionUpdate);
  if (u === null || what === null) return same(s);
  const message = messageKinds[what] ?? null;
  if (message === null && what !== 'tool_call' && what !== 'tool_call_update' && what !== 'plan') return same(s);
  if (message === 'user' && s.replayed === null) return same(s);
  // A stopped prompt's work, still coming: it belongs to no turn the tab shows.
  if (s.held !== null) return same(s);
  const started = replayTurn(s, message, c);
  let session = started.session;
  const events = started.events;
  const turnId = session.turnId ?? session.lastTurnId;
  if (turnId === null) return same(s);
  if (session.turnId === null && what !== 'tool_call_update') return same(s);

  if (message !== null) {
    const text = blockText(u.content);
    if (text === '') return { session, events, replies: [] };
    const messageId = asId(u.messageId);
    const open = session.open;
    const joins = open !== null && open.kind === message && (messageId === null || open.messageId === null || open.messageId === messageId);
    if (!joins) {
      const closed = closeOpen(session, turnId, c);
      events.push(...closed.events);
      session = { ...closed.session, open: { kind: message, itemId: `${turnId}-m${String(session.made + 1)}`, messageId }, made: session.made + 1 };
    }
    events.push({ kind: 'delta', turnId, itemId: session.open?.itemId ?? '', to: 'text', text, make: { kind: message, text: '' } });
    return { session, events, replies: [] };
  }

  if (what === 'plan') {
    events.push({ kind: 'item', turnId, item: makeItem(`plan-${turnId}`, { kind: 'plan', text: '', steps: planSteps(u.entries) }, 'done') });
    return { session, events, replies: [] };
  }

  const id = asId(u.toolCallId);
  if (id === null) return { session, events, replies: [] };
  const closed = closeOpen(session, turnId, c);
  const r = tooled(closed.session, turnId, id, u, what === 'tool_call', c);
  return { session: r.session, events: [...events, ...closed.events, { kind: 'item', turnId, item: r.item }], replies: [] };
}

// MARK: Requests

function askOf(t: AcpTool, item: Item | null): Ask {
  if (item?.kind === 'fileChange') return { kind: 'fileChange', paths: item.changes.slice(0, maxPaths).map((f) => f.path), root: null, reason: t.title === '' ? null : t.title };
  if (t.kind === 'execute') {
    return { kind: 'command', command: t.command ?? t.title, cwd: t.cwd, reason: t.command !== null && t.title !== '' && t.title !== t.command ? t.title : null, network: null };
  }
  return { kind: 'tool', title: t.title !== '' ? t.title : 'Use a tool', detail: toolDetail(t) };
}

/**
 * `session/request_permission`: the tool call it is about, as an item (an agent may say it
 * only here), and the question. Approve is the agent's `allow_once` option and Deny its
 * `reject_once`; the "always" options are never used.
 * - With no `reject_once`, Deny answers `cancelled`, which every agent takes as not allowed.
 * - With no `allow_once`, it is denied at once, saying so: the app has no way to allow it that
 *   doesn't allow more than this once.
 * - It is answered `cancelled` at once when nobody can be asked: no turn runs (so too while the
 *   session is held for a stopped prompt), a history is loading, the turn is being stopped, or
 *   `maxWaiting` questions wait already.
 * - One it can't read (no id it can key, or one too long to keep; no params) gets an error.
 */
function permission(scope: string, id: string | number, params: unknown, s: AcpSession, c: Conversation | null): AcpStep {
  const key = requestKey(scope, id);
  const p = asObject(params);
  // A key is kept, shown and typed (`tessera approve`): not one of any length.
  if (key === null || key.length > 400 || p === null) return { ...same(s), replies: [{ id, error: { code: acpCodes.invalidParams, message: 'the request couldn’t be read' } }] };
  const turnId = s.turnId;
  if (turnId === null || s.replayed !== null || s.cancelling || s.asked.size >= maxWaiting) return { ...same(s), replies: [{ id, result: acpCancelled }] };
  const call = asObject(p.toolCall) ?? {};
  const toolCallId = asId(call.toolCallId);
  const closed = closeOpen(s, turnId, c);
  let session = closed.session;
  const events = closed.events;
  let tool = mergeTool(blankTool, call);
  let item: Item | null = null;
  if (toolCallId !== null) {
    const made = tooled(session, turnId, toolCallId, call, false, c);
    ({ session, tool, item } = made);
    events.push({ kind: 'item', turnId, item: made.item });
  }
  const option = (kind: string): string | null => asId((asObjects(p.options) ?? []).find((o) => o.kind === kind && asId(o.optionId) !== null)?.optionId);
  const allow = option('allow_once');
  const reject = option('reject_once');
  const deny = reject === null ? acpCancelled : selected(reject);
  if (allow === null) {
    events.push({ kind: 'note', turnId, text: `${agent} asked to be allowed something without offering “once”, and the app allows nothing for longer: it was denied.`, error: false });
    return { session, events, replies: [{ id, result: deny }] };
  }
  const waiting: Waiting = { key, turnId, itemId: toolCallId === null ? null : acpToolItem(toolCallId), ask: askOf(tool, item), approve: selected(allow), deny };
  events.push({ kind: 'asked', waiting });
  return { session: { ...session, asked: new Map(session.asked).set(key, id) }, events, replies: [] };
}

/** The note a tab shows for a request the app answered with an error. */
export function acpUnansweredNote(method: string): string {
  if (method.startsWith('fs/')) return `${agent} asked the app to read or write a file for it, which the app doesn’t do; it was told so.`;
  if (method.startsWith('terminal/')) return `${agent} asked the app to run a terminal for it, which the app doesn’t do; it was told so.`;
  return `${agent} asked for something the app doesn’t do (${brief(method, 80)}); it was declined.`;
}

/**
 * A request from the agent: what it is answered, at once (`replies`) or when the user says
 * (a permission, kept in the session's `asked`). `s` is the session it names, or null when the
 * client has none such: then a permission can't be asked of anybody. `gone` says the
 * connection did have it (its tab closed, or its load was abandoned): that one is `cancelled`,
 * as the agent may fairly still ask; one it never had is invalid params.
 * Everything but a permission (`fs/*`, `terminal/*`, whatever comes next) is a method the app
 * doesn't have, so no turn hangs on it; said in the tab when a turn runs.
 */
export function acpRequest(scope: string, id: string | number, method: string, params: unknown, s: AcpSession | null, c: Conversation | null, gone = false): { session: AcpSession | null; events: ConversationEvent[]; replies: AcpReply[] } {
  if (method === 'session/request_permission') {
    if (s === null && gone) return { session: null, events: [], replies: [{ id, result: acpCancelled }] };
    if (s === null) return { session: null, events: [], replies: [{ id, error: { code: acpCodes.invalidParams, message: 'no such session' } }] };
    return permission(scope, id, params, s, c);
  }
  const replies: AcpReply[] = [{ id, error: { code: acpCodes.methodNotFound, message: `${brief(method, 80)} isn't supported by this client` } }];
  // Not while a history replays, which isn't a turn of the app's.
  const said = s !== null && s.turnId !== null && s.replayed === null;
  return { session: s, events: said ? [{ kind: 'note', turnId: s.turnId, text: acpUnansweredNote(method), error: false }] : [], replies };
}
