// Codex's app-server protocol (v2, as `codex app-server generate-ts` gives it for 0.136.0-alpha.2)
// into the conversation model: its notifications and requests, and a thread's turns as
// `thread/resume` returns them. What was seen of the real one is in docs/TESTING.md ("Checks
// before M5") and test/fixtures/codex/.
//
// Read defensively: a field that isn't what the protocol says is left out, never thrown on.

import { dataPicture, somePictures, urlPicture } from './conversation-pictures';
import { asInt, asObject, asObjects, asString, type JSONObject } from './json';
import { splitDiff } from './turn-changes';
import {
  makeItem,
  type Ask,
  type NetworkAsk,
  type Conversation,
  type ConversationEvent,
  type FileChange,
  type Item,
  type ItemBody,
  type ItemStatus,
  type Look,
  type Picture,
  type PlanStep,
  type Turn,
  type TurnState,
  type Waiting,
} from './conversation';

/** The version the protocol was read from, and the fixtures recorded with. */
export const codexProtocolVersion = '0.136.0-alpha.2';

/** What the app says it is, in `initialize`. */
export function codexInitialize(version: string): JSONObject {
  return {
    clientInfo: { name: 'tessera', title: 'Tessera', version },
    // No experimental methods, and no attestation requests (the app couldn't answer one).
    capabilities: { experimentalApi: false, requestAttestation: false },
  };
}

/** A prompt as `turn/start` and `turn/steer` take it. */
export const codexInput = (text: string): JSONObject[] => [{ type: 'text', text, text_elements: [] }];

const itemStatus = (s: unknown): ItemStatus => {
  switch (s) {
    case 'inProgress': return 'running';
    case 'failed': return 'failed';
    case 'declined': return 'declined';
    default: return 'done';
  }
};

const turnState = (s: unknown): TurnState => {
  switch (s) {
    case 'inProgress': return 'running';
    case 'interrupted': return 'interrupted';
    case 'failed': return 'failed';
    default: return 'done';
  }
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const short = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 2000 ? `${s.slice(0, 1999)}…` : s;
};

/** A prompt's words; its images are its pictures (`userPictures`). */
function userText(content: unknown): string {
  return (asObjects(content) ?? []).map((p) => {
    switch (p.type) {
      case 'text': return asString(p.text) ?? '';
      case 'skill': case 'mention': return `@${asString(p.name) ?? ''}`;
      default: return '';
    }
  }).filter((s) => s !== '').join('\n');
}

/** The images a prompt holds: a file on the host (`localImage`), or an address (`image`), data or not. */
function userPictures(content: unknown): Picture[] {
  return (asObjects(content) ?? []).flatMap((p): Picture[] => {
    const path = asString(p.path), url = asString(p.url);
    if (p.type === 'localImage' && path !== null) return [{ kind: 'file', path }];
    return p.type === 'image' && url !== null ? [urlPicture(url)] : [];
  });
}

/**
 * A tool's result without its images, as its output, and its images as pictures: an MCP tool's
 * `{ type: 'image', data, mimeType }`, a dynamic tool's `{ type: 'inputImage', imageUrl }`.
 */
function toolContent(content: unknown): { output: string; pictures: Picture[] } {
  const items = Array.isArray(content) ? content : null;
  if (items === null) return { output: short(content ?? ''), pictures: [] };
  const pictures: Picture[] = [];
  const rest = items.filter((x) => {
    const o = asObject(x);
    const data = asString(o?.data), url = asString(o?.imageUrl);
    if (o?.type === 'image' && data !== null) { pictures.push(dataPicture(asString(o.mimeType) ?? '', data)); return false; }
    if (o?.type === 'inputImage' && url !== null) { pictures.push(urlPicture(url)); return false; }
    return true;
  });
  // Only images: nothing else to show as its output.
  return { output: pictures.length > 0 && rest.length === 0 ? '' : short(pictures.length > 0 ? rest : content), pictures };
}

function fileChanges(v: unknown): FileChange[] {
  return (asObjects(v) ?? []).flatMap((c): FileChange[] => {
    const path = asString(c.path);
    if (path === null) return [];
    const kind = asObject(c.kind);
    const type = asString(kind?.type);
    const change = type === 'add' || type === 'delete' ? type : 'update';
    return [{ path, change, movedTo: asString(kind?.move_path), diff: asString(c.diff) ?? '' }];
  });
}

/** The most of a look's name kept: it is shown in a line. */
function lookName(s: string): string {
  if (s.length <= 500) return s;
  const c = s.charCodeAt(498);
  return `${s.slice(0, c >= 0xd800 && c <= 0xdbff ? 498 : 499)}…`;
}
/** The most looks of a command kept: each is a name in a line. */
const mostLooks = 50;

/**
 * A command's `commandActions` when all it does is look: read files, list folders, search.
 * Nothing when one of them is anything else (`unknown`) or there are none.
 */
function commandLooks(v: unknown): Look[] | null {
  const actions = asObjects(v) ?? [];
  const looks = actions.flatMap((a): Look[] => {
    const command = asString(a.command) ?? '';
    switch (a.type) {
      // No query or path is no name: the command isn't one, and is in the run when opened.
      case 'read': return [{ kind: 'read', name: lookName(asString(a.path) ?? asString(a.name) ?? command) }];
      case 'listFiles': return [{ kind: 'list', name: lookName(asString(a.path) ?? '') }];
      case 'search': return [{ kind: 'search', name: lookName(asString(a.query) ?? '') }];
      default: return [];
    }
  });
  return looks.length > 0 && looks.length === actions.length && Array.isArray(v) && v.length === actions.length ? looks.slice(0, mostLooks) : null;
}

function planSteps(v: unknown): PlanStep[] {
  return (asObjects(v) ?? []).flatMap((s): PlanStep[] => {
    const step = asString(s.step);
    if (step === null) return [];
    const status = s.status === 'completed' || s.status === 'inProgress' ? s.status : 'pending';
    return [{ step, status }];
  });
}

/** One of Codex's thread items, or null for one the app doesn't show. */
export function codexItem(v: unknown): Item | null {
  const i = asObject(v);
  const id = asString(i?.id);
  if (i === null || id === null) return null;
  const status = itemStatus(i.status);
  switch (i.type) {
    case 'userMessage':
      return makeItem(id, { kind: 'user', text: userText(i.content), ...somePictures(userPictures(i.content)) }, 'done');
    case 'agentMessage':
      return makeItem(id, { kind: 'agent', text: asString(i.text) ?? '' }, 'done');
    case 'reasoning': {
      const summary = strings(i.summary).join('\n\n');
      return makeItem(id, { kind: 'reasoning', text: summary !== '' ? summary : strings(i.content).join('\n\n') }, 'done');
    }
    case 'plan':
      return makeItem(id, { kind: 'plan', text: asString(i.text) ?? '', steps: [] }, 'done');
    case 'commandExecution': {
      const looks = commandLooks(i.commandActions);
      return makeItem(id, {
        kind: 'command', command: asString(i.command) ?? '', cwd: asString(i.cwd) ?? '',
        output: asString(i.aggregatedOutput) ?? '', exitCode: asInt(i.exitCode), ...(looks === null ? {} : { looks }),
      }, status);
    }
    case 'fileChange':
      return makeItem(id, { kind: 'fileChange', changes: fileChanges(i.changes) }, status);
    case 'mcpToolCall': {
      const result = asObject(i.result);
      const error = asObject(i.error);
      const got = error !== null ? { output: short(error.message ?? error), pictures: [] } : toolContent(result?.content ?? '');
      return makeItem(id, {
        kind: 'tool', name: `${asString(i.server) ?? 'mcp'}: ${asString(i.tool) ?? ''}`, detail: short(i.arguments),
        output: got.output, ...somePictures(got.pictures),
      }, status);
    }
    case 'dynamicToolCall': {
      const got = toolContent(i.contentItems);
      return makeItem(id, { kind: 'tool', name: asString(i.tool) ?? 'tool', detail: short(i.arguments), output: got.output, ...somePictures(got.pictures) }, status);
    }
    case 'collabAgentToolCall':
      return makeItem(id, { kind: 'tool', name: `agent: ${asString(i.tool) ?? ''}`, detail: short(i.prompt), output: '' }, status);
    case 'webSearch':
      return makeItem(id, { kind: 'tool', name: 'web search', detail: asString(i.query) ?? '', output: '' }, 'done');
    case 'imageView': {
      const path = asString(i.path);
      return makeItem(id, { kind: 'tool', name: 'view image', detail: path ?? '', output: '', ...somePictures(path === null ? [] : [{ kind: 'file', path }]) }, 'done');
    }
    case 'imageGeneration': {
      // Drawn from the file it was saved to, else from the image it gave.
      const saved = asString(i.savedPath), result = asString(i.result);
      const pictures: Picture[] = saved !== null ? [{ kind: 'file', path: saved }] : result !== null && result !== '' ? [dataPicture('image/png', result)] : [];
      return makeItem(id, { kind: 'tool', name: 'image', detail: asString(i.revisedPrompt) ?? '', output: saved ?? '', ...somePictures(pictures) }, status);
    }
    case 'contextCompaction':
      return makeItem(id, { kind: 'note', text: 'The conversation was compacted.', error: false }, 'done');
    case 'enteredReviewMode':
    case 'exitedReviewMode':
      return makeItem(id, { kind: 'note', text: i.type === 'enteredReviewMode' ? 'Review started.' : 'Review ended.', error: false }, 'done');
    default:
      return null;
  }
}

/** A thread's turns, as `thread/resume`, `thread/read` and `thread/start` return them. */
export function codexTurns(v: unknown): Turn[] {
  return (asObjects(v) ?? []).flatMap((t): Turn[] => {
    const id = asString(t.id);
    if (id === null) return [];
    const items = (Array.isArray(t.items) ? t.items : []).flatMap((i) => codexItem(i) ?? []);
    return [{ id, state: turnState(t.status), items, error: asString(asObject(t.error)?.message) }];
  });
}

export interface CodexNotification { threadId: string | null; events: ConversationEvent[] }

/**
 * A notification, for the thread it names; no events for what isn't a conversation's. `scope`
 * is the connection's, as for `requestKey`.
 */
export function codexNotification(scope: string, method: string, params: unknown): CodexNotification {
  const p = asObject(params) ?? {};
  const threadId = asString(p.threadId);
  const turnId = asString(p.turnId);
  const at = (events: ConversationEvent[]): CodexNotification => ({ threadId, events });
  switch (method) {
    case 'turn/started': {
      const id = asString(asObject(p.turn)?.id);
      return at(id === null ? [] : [{ kind: 'turnStarted', turnId: id }]);
    }
    case 'turn/completed': {
      const turn = asObject(p.turn);
      const id = asString(turn?.id);
      if (id === null) return at([]);
      const state = turnState(turn?.status);
      return at([{ kind: 'turnEnded', turnId: id, state: state === 'running' || state === 'cutOff' ? 'done' : state, error: asString(asObject(turn?.error)?.message) }]);
    }
    case 'item/started':
    case 'item/completed': {
      const item = codexItem(p.item);
      if (item === null || turnId === null) return at([]);
      // Messages carry no status of their own: one only started is still being written.
      const started = method === 'item/started' && item.kind !== 'user' && item.status === 'done' ? { ...item, status: 'running' as const } : item;
      return at([{ kind: 'item', turnId, item: started }]);
    }
    case 'item/agentMessage/delta':
      return delta(p, threadId, 'text', { kind: 'agent', text: '' });
    case 'item/reasoning/summaryTextDelta':
      return delta(p, threadId, 'text', { kind: 'reasoning', text: '' });
    case 'item/reasoning/summaryPartAdded':
      // A part after the first starts a paragraph.
      return (asInt(p.summaryIndex) ?? 0) > 0 ? delta({ ...p, delta: '\n\n' }, threadId, 'text', { kind: 'reasoning', text: '' }) : at([]);
    case 'item/plan/delta':
      return delta(p, threadId, 'text', { kind: 'plan', text: '', steps: [] });
    case 'item/commandExecution/outputDelta':
      return delta(p, threadId, 'output');
    case 'item/fileChange/patchUpdated': {
      const itemId = asString(p.itemId);
      if (turnId === null || itemId === null) return at([]);
      return at([{ kind: 'item', turnId, item: makeItem(itemId, { kind: 'fileChange', changes: fileChanges(p.changes) }, 'running') }]);
    }
    case 'turn/diff/updated': {
      // All the turn has changed so far, in place of what it said before: shown at its end.
      const diff = asString(p.diff);
      if (turnId === null || diff === null) return at([]);
      return at([{ kind: 'item', turnId, item: makeItem(`diff-${turnId}`, { kind: 'turnDiff', changes: splitDiff(diff) }, 'done') }]);
    }
    case 'turn/plan/updated': {
      if (turnId === null) return at([]);
      const item = makeItem(`plan-${turnId}`, { kind: 'plan', text: asString(p.explanation) ?? '', steps: planSteps(p.plan) }, 'done');
      return at([{ kind: 'item', turnId, item }]);
    }
    case 'error': {
      // One it won't try again ends the turn, which carries the message.
      if (p.willRetry !== true) return at([]);
      const message = asString(asObject(p.error)?.message) ?? 'Codex reported an error.';
      return at([{ kind: 'note', turnId, text: `${message} (trying again)`, error: false }]);
    }
    case 'serverRequest/resolved': {
      const key = requestKey(scope, p.requestId);
      return at(key === null ? [] : [{ kind: 'resolved', key }]);
    }
    case 'thread/status/changed':
      return at(asObject(p.status)?.type === 'systemError' ? [{ kind: 'note', turnId: null, text: 'Codex hit an error in this thread.', error: true }] : []);
    default:
      return at([]);
  }
}

function delta(p: JSONObject, threadId: string | null, to: 'text' | 'output', make?: ItemBody): CodexNotification {
  const turnId = asString(p.turnId);
  const itemId = asString(p.itemId);
  const text = asString(p.delta);
  if (turnId === null || itemId === null || text === null) return { threadId, events: [] };
  return { threadId, events: [make === undefined ? { kind: 'delta', turnId, itemId, to, text } : { kind: 'delta', turnId, itemId, to, text, make }] };
}

/**
 * A request's key: its JSON-RPC id (a number or a string) in `scope`, which is the
 * connection's own. app-server numbers its requests from 0 each time it starts, so an answer
 * meant for one connection's request must never match another's.
 */
export function requestKey(scope: string, id: unknown): string | null {
  // A string id is written out in hex when it isn't plain, since the key is typed in a shell.
  if (typeof id === 'string') {
    return /^[A-Za-z0-9._]+$/.test(id) ? `${scope}-s${id}` : `${scope}-x${Array.from({ length: id.length }, (_, i) => id.charCodeAt(i).toString(16)).join('.')}`;
  }
  return typeof id === 'number' && Number.isSafeInteger(id) ? `${scope}-n${String(id)}` : null;
}

const specialPath = (v: JSONObject | null): string => {
  switch (v?.kind) {
    case 'root': return '/';
    case 'minimal': return 'the system files every command needs';
    case 'project_roots': {
      const sub = asString(v.subpath);
      return sub === null || sub === '' ? 'the project' : `${sub} in the project`;
    }
    case 'tmpdir': return '$TMPDIR';
    case 'slash_tmp': return '/tmp';
    default: return [asString(v?.path), asString(v?.subpath)].filter((x) => x !== null && x !== '').join('/') || 'a path';
  }
};

const fsPath = (v: unknown): string => {
  const p = asObject(v);
  switch (p?.type) {
    case 'path': return asString(p.path) ?? 'a path';
    case 'glob_pattern': return asString(p.pattern) ?? 'a pattern';
    case 'special': return specialPath(asObject(p.value));
    default: return 'a path';
  }
};

/** Each thing a permissions request asks for, plainly: what the user is asked to allow. */
function describePermissions(p: JSONObject): string[] {
  const what: string[] = [];
  if (asObject(p.network)?.enabled === true) what.push('network access');
  const fs = asObject(p.fileSystem);
  if (fs !== null) {
    // Everything that is granted is shown: what isn't as expected, as it came.
    const each = (v: unknown, show: (x: unknown) => string) => { if (Array.isArray(v)) for (const x of v) what.push(show(x)); };
    each(fs.read, (x) => `read ${typeof x === 'string' ? x : short(x)}`);
    each(fs.write, (x) => `write ${typeof x === 'string' ? x : short(x)}`);
    each(fs.entries, (x) => {
      const e = asObject(x);
      if (e === null) return short(x);
      const access = e.access === 'deny' ? 'no access to' : e.access === 'write' || e.access === 'read' ? e.access : `${short(e.access)} access to`;
      return `${access} ${fsPath(e.path)}`;
    });
    const depth = asInt(fs.globScanMaxDepth);
    if (depth !== null) what.push(`patterns matched ${String(depth)} folders deep`);
  }
  return what;
}

const networkAsk = (v: unknown): NetworkAsk | null => {
  const n = asObject(v);
  const host = asString(n?.host);
  return host === null ? null : { host, protocol: asString(n?.protocol) ?? '' };
};

/**
 * A request from app-server that waits on the user, or null for one the app answers with an
 * error (Codex's tool calls, MCP elicitations, questions, sign-in, the v1 approvals), so no turn
 * hangs on it. `c` is the thread's conversation, for the paths of a file change it asks about;
 * `scope` is the connection's, as for `requestKey`.
 */
export function codexRequest(scope: string, id: unknown, method: string, params: unknown, c: Conversation | null): { threadId: string; waiting: Waiting } | null {
  const key = requestKey(scope, id);
  const p = asObject(params);
  const threadId = asString(p?.threadId);
  const turnId = asString(p?.turnId);
  if (key === null || p === null || threadId === null || turnId === null) return null;
  const itemId = asString(p.itemId);
  const reason = asString(p.reason);
  const make = (ask: Ask, approve: unknown, deny: unknown) => ({ threadId, waiting: { key, turnId, itemId, ask, approve, deny } });
  switch (method) {
    case 'item/commandExecution/requestApproval': {
      const item = itemOf(c, turnId, itemId);
      const command = asString(p.command) ?? (item?.kind === 'command' ? item.command : '');
      const cwd = asString(p.cwd) ?? (item?.kind === 'command' ? item.cwd : '');
      return make({ kind: 'command', command, cwd, reason, network: networkAsk(p.networkApprovalContext) }, { decision: 'accept' }, { decision: 'decline' });
    }
    case 'item/fileChange/requestApproval': {
      const item = itemOf(c, turnId, itemId);
      const paths = item?.kind === 'fileChange' ? item.changes.map((f) => f.path) : [];
      return make({ kind: 'fileChange', paths, root: asString(p.grantRoot), reason }, { decision: 'accept' }, { decision: 'decline' });
    }
    case 'item/permissions/requestApproval': {
      const asked = asObject(p.permissions) ?? {};
      // What it asked for, and only the kinds a grant has: for this turn, never the session.
      const granted: JSONObject = {};
      const network = asObject(asked.network);
      const fileSystem = asObject(asked.fileSystem);
      if (network !== null) granted.network = network;
      if (fileSystem !== null) granted.fileSystem = fileSystem;
      return make({ kind: 'permissions', what: describePermissions(asked), reason }, { permissions: granted, scope: 'turn' }, { permissions: {}, scope: 'turn' });
    }
    default:
      return null;
  }
}

function itemOf(c: Conversation | null, turnId: string, itemId: string | null): Item | undefined {
  if (c === null || itemId === null) return undefined;
  return c.turns.find((t) => t.id === turnId)?.items.find((i) => i.id === itemId);
}

/** The note a tab shows for a request the app answered with an error. */
export function unansweredNote(method: string): string {
  switch (method) {
    case 'item/tool/requestUserInput': return 'Codex asked a question the app can’t show yet; it was told no answer is coming.';
    case 'mcpServer/elicitation/request': return 'An MCP server asked for input the app can’t show yet; it was declined.';
    default: return `Codex asked for something the app doesn’t do (${method}); it was declined.`;
  }
}
