// A conversation with a coding agent in a tab of its own (Codex through `codex app-server`, agy
// through ACP), as the app draws it and `tessera read` prints it: turns of items, and the
// questions waiting on the user. Each agent's adapter (codex-events.ts, acp-events.ts) turns
// its messages into the events here; nothing here knows either protocol.

export type AgentKind = 'codex' | 'agy';

export const agentTitles: Readonly<Record<AgentKind, string>> = { codex: 'Codex', agy: 'Antigravity' };
/** The agents a conversation can be with, in the order menus offer them. */
export const conversationAgents: readonly AgentKind[] = ['codex', 'agy'];

export interface FileChange { path: string; change: 'add' | 'delete' | 'update'; movedTo: string | null; diff: string }
export interface PlanStep { step: string; status: 'pending' | 'inProgress' | 'completed' }
/**
 * What a command or tool call only looks at (M6): a file read, a folder listed, a search, a
 * page fetched. Codex says it of a command (`commandActions`), ACP of a tool call (its kind).
 */
export interface Look { kind: 'read' | 'list' | 'search' | 'fetch'; name: string }

/**
 * A picture in a turn: one the person attached, one the agent looked at or made, or a tool's
 * (conversation-pictures.ts). A file is on the conversation's host. Data came with the item
 * (base64, `type` as the agent says it: what it is is read from its bytes); empty when it was
 * too large to keep, `bytes` saying how large. A web address is never loaded.
 */
export type Picture =
  | { kind: 'file'; path: string }
  | { kind: 'data'; type: string; data: string; bytes: number }
  | { kind: 'web'; url: string };

export type ItemBody =
  /** `pictures`: what the person attached. */
  | { kind: 'user'; text: string; pictures?: Picture[] }
  | { kind: 'agent'; text: string }
  | { kind: 'reasoning'; text: string }
  /** `looks`: all it does is look (`look-runs.ts`); none, or something more. */
  | { kind: 'command'; command: string; cwd: string; output: string; exitCode: number | null; looks?: Look[] }
  | { kind: 'fileChange'; changes: FileChange[] }
  /** `pictures`: an image it looked at, made, or gave (Codex's `imageView`, `imageGeneration`, a tool's image content). */
  | { kind: 'tool'; name: string; detail: string; output: string; looks?: Look[]; pictures?: Picture[] }
  | { kind: 'plan'; text: string; steps: PlanStep[] }
  /** All a turn changed, as Codex says it (`turn/diff/updated`): shown at the turn's end (turn-changes.ts), not in its place. */
  | { kind: 'turnDiff'; changes: FileChange[] }
  /** `app`: the app's own (a connection lost, a request it couldn't answer), not the agent's. */
  | { kind: 'note'; text: string; error: boolean; app?: boolean };

export type ItemStatus = 'running' | 'done' | 'failed' | 'declined';
/** `cut`: characters left out from the start of its text, output or diffs, for the limit. */
export type Item = ItemBody & { id: string; status: ItemStatus; cut: number };

/** `cutOff`: it was running when the connection to the agent went. */
export type TurnState = 'running' | 'done' | 'interrupted' | 'failed' | 'cutOff';
export interface Turn { id: string; state: TurnState; items: Item[]; error: string | null }

/** Where a command asks to connect, when that is what it asks. */
export interface NetworkAsk { host: string; protocol: string }

/** What the agent asks the user to allow. All of it is the agent's text. */
export type Ask =
  | { kind: 'command'; command: string; cwd: string; reason: string | null; network: NetworkAsk | null }
  /** `root`: a folder it asks to write anywhere in. */
  | { kind: 'fileChange'; paths: string[]; root: string | null; reason: string | null }
  /** `what`: each thing it asks for, such as "network access" or "write /p/out". */
  | { kind: 'permissions'; what: string[]; reason: string | null }
  | { kind: 'tool'; title: string; detail: string };

/**
 * A request waiting on the user. `key` names it among every request the app has had, so an
 * answer meant for one never reaches another. `approve` and `deny` are the answers to send
 * back, made by the adapter: allowing it once, and refusing it. Never "for the session".
 */
export interface Waiting { key: string; turnId: string; itemId: string | null; ask: Ask; approve: unknown; deny: unknown }

export interface Conversation {
  turns: Turn[];
  waiting: Waiting[];
  /** Items left out from the start, for the limits. */
  dropped: number;
  /** The last turn left out whole, for the limits: a resume doesn't bring it back. */
  droppedTurn: string | null;
  /** How many items the app has made (its notes), for their ids. */
  made: number;
}

export const emptyConversation: Conversation = { turns: [], waiting: [], dropped: 0, droppedTurn: null, made: 0 };

/** The most items a conversation keeps; the oldest go first. */
export const maxItems = 2000;
/** The most characters an item's text, output or diffs keep. Past it, the start goes, down to `keepText`. */
export const maxText = 4 * 1024 * 1024;
export const keepText = 3 * 1024 * 1024;
/** The most characters a conversation keeps in all; the oldest items go first. */
export const maxTotalText = 16 * 1024 * 1024;

export type ConversationEvent =
  /** The only event, with `note`, that makes a turn: the others are for turns already there. */
  | { kind: 'turnStarted'; turnId: string }
  | { kind: 'turnEnded'; turnId: string; state: 'done' | 'interrupted' | 'failed'; error: string | null }
  /** An item started or changed (completed): it replaces the one with its id, or is added. */
  | { kind: 'item'; turnId: string; item: Item }
  /** Text streamed onto an item's text (`output` for a command's or a tool's); `make` when it may not have started yet. */
  | { kind: 'delta'; turnId: string; itemId: string; to: 'text' | 'output'; text: string; make?: ItemBody }
  | { kind: 'asked'; waiting: Waiting }
  | { kind: 'resolved'; key: string }
  | { kind: 'note'; turnId: string | null; text: string; error: boolean }
  /** The agent's own record of the thread, after a reconnect or a restart (see `mergeTurns`). */
  | { kind: 'resumed'; turns: Turn[] }
  /** The agent's record as it replayed it (ACP), in place of what the app had (see `reloadTurns`). */
  | { kind: 'reloaded'; turns: Turn[] }
  /** The agent dropped this turn and those after it from its record (Codex's `thread/rollback`). */
  | { kind: 'rolledBack'; turnId: string }
  /** The connection to the agent went: what was running is cut off, and what waited is lost. */
  | { kind: 'dropped' };

/** `text` without its start when it is past `maxText`; never starting on half a character. */
function cap(text: string): { text: string; cut: number } {
  if (text.length <= maxText) return { text, cut: 0 };
  let from = text.length - keepText;
  const c = text.charCodeAt(from);
  if (c >= 0xdc00 && c <= 0xdfff) from += 1;
  return { text: text.slice(from), cut: from };
}

export function makeItem(id: string, body: ItemBody, status: ItemStatus = 'running'): Item {
  return capItem({ ...body, id, status, cut: 0 });
}

function capItem(item: Item): Item {
  switch (item.kind) {
    case 'command':
    case 'tool': {
      const c = cap(item.output);
      return c.cut === 0 ? item : { ...item, output: c.text, cut: item.cut + c.cut };
    }
    case 'fileChange':
    case 'turnDiff': {
      let cut = 0;
      const changes = item.changes.map((f) => {
        const c = cap(f.diff);
        cut += c.cut;
        return c.cut === 0 ? f : { ...f, diff: c.text };
      });
      return cut === 0 ? item : { ...item, changes, cut: item.cut + cut };
    }
    default: {
      const c = cap(item.text);
      return c.cut === 0 ? item : { ...item, text: c.text, cut: item.cut + c.cut };
    }
  }
}

const lookSize = (looks: readonly Look[] | undefined): number => (looks ?? []).reduce((n, l) => n + l.name.length, 0);
/** A picture's data counts as the text it is: it is kept, and sent to the page, as one. */
const pictureSize = (pictures: readonly Picture[] | undefined): number =>
  (pictures ?? []).reduce((n, p) => n + (p.kind === 'file' ? p.path.length : p.kind === 'web' ? p.url.length : p.data.length), 0);

/** The characters an item keeps, for `maxTotalText`. */
function size(i: Item): number {
  switch (i.kind) {
    case 'command': return i.command.length + i.cwd.length + i.output.length + lookSize(i.looks);
    case 'tool': return i.name.length + i.detail.length + i.output.length + lookSize(i.looks) + pictureSize(i.pictures);
    case 'user': return i.text.length + pictureSize(i.pictures);
    case 'fileChange': case 'turnDiff': return i.changes.reduce((n, f) => n + f.path.length + f.diff.length, 0);
    case 'plan': return i.text.length + i.steps.reduce((n, s) => n + s.step.length, 0);
    default: return i.text.length;
  }
}

/** A change to a turn that is there; an event for one that isn't is dropped. */
function inTurn(c: Conversation, turnId: string, change: (t: Turn) => Turn): Conversation {
  const i = c.turns.findIndex((t) => t.id === turnId);
  const found = c.turns[i];
  if (found === undefined) return c;
  const turns = c.turns.slice();
  turns[i] = change(found);
  return { ...c, turns };
}

function putItem(t: Turn, item: Item): Turn {
  const i = t.items.findIndex((x) => x.id === item.id);
  const items = t.items.slice();
  if (i === -1) items.push(item);
  else items[i] = item;
  return { ...t, items };
}

function appendTo(item: Item, to: 'text' | 'output', text: string): Item {
  if (to === 'output' && (item.kind === 'command' || item.kind === 'tool')) return capItem({ ...item, output: item.output + text });
  if (to === 'text' && 'text' in item) return capItem({ ...item, text: item.text + text });
  return item;
}

/**
 * Past `maxItems` or `maxTotalText`, the oldest items go, a turn going when its last item does;
 * the newest turn's newest item always stays.
 */
function trim(c: Conversation): Conversation {
  let count = 0;
  let total = 0;
  for (const t of c.turns) for (const i of t.items) { count += 1; total += size(i); }
  const over = () => count > maxItems || total > maxTotalText;
  if (!over()) return c;
  const turns = c.turns.slice();
  let { dropped, droppedTurn } = c;
  while (over()) {
    const first = turns[0];
    if (first === undefined) break;
    const keep = turns.length === 1 ? 1 : 0;
    let from = 0;
    while (over() && first.items.length - from > keep) {
      const i = first.items[from];
      if (i === undefined) break;
      count -= 1;
      total -= size(i);
      dropped += 1;
      from += 1;
    }
    if (from === first.items.length && keep === 0) {
      turns.shift();
      droppedTurn = first.id;
    } else {
      turns[0] = { ...first, items: first.items.slice(from) };
      if (keep === 1) break;
    }
  }
  return { ...c, turns, dropped, droppedTurn };
}

/** What still runs in a turn that ended: done with it when it ended done, else failed. */
function settle(items: readonly Item[], state: TurnState): Item[] {
  if (state === 'running') return items.slice();
  const to = state === 'done' ? 'done' : 'failed';
  return items.map((i) => (i.status === 'running' ? { ...i, status: to } : i));
}

const appNote = (i: Item): boolean => i.kind === 'note' && i.app === true;

function mergeTurn(s: Turn, r: Turn): Turn {
  const wasRunning = s.state === 'running' || s.state === 'cutOff';
  const state: TurnState = wasRunning && r.state === 'interrupted' ? 'cutOff' : r.state;
  // A turn the app has nothing of the agent's in: the record's items, then the app's notes.
  const items = s.items.every(appNote) ? [...r.items, ...s.items] : s.items;
  return { ...s, state, error: r.error ?? (state === 'failed' ? s.error : null), items: settle(items, state) };
}

/**
 * The agent's record merged with what the app saw. Turns are matched by id (an agent's item
 * ids may change between a live turn and its record, as Codex's do): a turn the app saw keeps
 * its items, which may be richer (Codex's record has no commands), and takes the record's
 * state; one the app saw running that the record calls interrupted was cut off.
 *
 * The record is taken from after `droppedTurn`, the last turn the app left out for the limits,
 * so those don't come back. Turns the app saw that the record doesn't have keep their place:
 * before the first turn both have, or after the turn they followed; after the record when
 * both have none.
 */
export function mergeTurns(seen: readonly Turn[], record: readonly Turn[], droppedTurn: string | null = null): Turn[] {
  const from = droppedTurn === null ? 0 : record.findIndex((r) => r.id === droppedTurn) + 1;
  const kept = record.slice(from);
  const recorded = new Set(kept.map((t) => t.id));
  const cutLeft = (t: Turn): Turn => (t.state === 'running' ? { ...t, state: 'cutOff', items: settle(t.items, 'cutOff') } : t);
  const first = seen.findIndex((t) => recorded.has(t.id));
  if (first === -1) return [...kept, ...seen.map(cutLeft)];
  const byId = new Map(seen.map((t) => [t.id, t]));
  const after = new Map<string, Turn[]>();
  let anchor = '';
  for (const t of seen.slice(first)) {
    if (recorded.has(t.id)) anchor = t.id;
    else after.set(anchor, [...(after.get(anchor) ?? []), cutLeft(t)]);
  }
  return [
    ...seen.slice(0, first).map(cutLeft),
    ...kept.flatMap((r) => {
      const s = byId.get(r.id);
      return [s === undefined ? r : mergeTurn(s, r), ...(after.get(r.id) ?? [])];
    }),
  ];
}

const promptOf = (t: Turn): string | null => {
  const u = t.items.find((i) => i.kind === 'user');
  return u?.kind === 'user' ? u.text : null;
};

/**
 * An agent's replayed record in place of what the app had. A replay has no turn ids to match by,
 * and says nothing of how a turn ended, so every turn in it reads as done. Only the app knows
 * how the last one ended, and what it said of it itself:
 * - the record's last turn takes the app's last turn's state, its error and the app's notes
 *   if it opens with the same prompt;
 * - when the record doesn't have that turn and it didn't end done (cut off, stopped, failed),
 *   it stays after the record as the app saw it;
 * - an empty record (an agent that replays nothing) takes nothing's place: what the app saw stays.
 */
export function reloadTurns(seen: readonly Turn[], record: readonly Turn[]): Turn[] {
  const last = seen.at(-1);
  if (last === undefined) return record.slice();
  // Nothing runs across a reload.
  const state = last.state === 'running' ? 'cutOff' : last.state;
  if (record.length === 0) return [...seen.slice(0, -1), state === last.state ? last : { ...last, state, items: settle(last.items, state) }];
  const r = record.at(-1);
  const prompt = promptOf(last);
  if (r !== undefined && prompt !== null && promptOf(r) === prompt) {
    return [...record.slice(0, -1), { ...r, state, error: last.error, items: [...settle(r.items, state), ...last.items.filter(appNote)] }];
  }
  if (state === 'done') return record.slice();
  // A replayed turn kept from the load before may share its id with one of this record's.
  const id = record.some((t) => t.id === last.id) ? `${last.id}+` : last.id;
  return [...record, { ...last, id, state, items: settle(last.items, state) }];
}

const lostText = 'What it asked for was lost with the connection: send the prompt again to have it asked again.';

/** One of the app's notes: its id from a count that never goes down. */
const noteItem = (c: Conversation, text: string, error: boolean): Item =>
  makeItem(`app-${String(c.made)}`, { kind: 'note', text, error, app: true }, 'done');

export function applyEvent(c: Conversation, e: ConversationEvent): Conversation {
  switch (e.kind) {
    case 'turnStarted': {
      if (c.turns.some((t) => t.id === e.turnId)) return inTurn(c, e.turnId, (t) => ({ ...t, state: 'running' }));
      return trim({ ...c, turns: [...c.turns, { id: e.turnId, state: 'running', items: [], error: null }] });
    }
    case 'turnEnded': {
      const next = inTurn(c, e.turnId, (t) => ({ ...t, state: e.state, error: e.error, items: settle(t.items, e.state) }));
      // Nothing waits on a turn that has ended.
      return { ...next, waiting: next.waiting.filter((w) => w.turnId !== e.turnId) };
    }
    case 'item':
      return trim(inTurn(c, e.turnId, (t) => putItem(t, capItem(e.item))));
    case 'delta':
      return trim(inTurn(c, e.turnId, (t) => {
        const found = t.items.find((i) => i.id === e.itemId);
        if (found !== undefined) return putItem(t, appendTo(found, e.to, e.text));
        if (e.make === undefined) return t;
        return putItem(t, appendTo(makeItem(e.itemId, e.make), e.to, e.text));
      }));
    case 'asked':
      return { ...c, waiting: [...c.waiting.filter((w) => w.key !== e.waiting.key), e.waiting] };
    case 'resolved':
      return { ...c, waiting: c.waiting.filter((w) => w.key !== e.key) };
    case 'note': {
      const turnId = e.turnId ?? c.turns.at(-1)?.id ?? 'notes';
      const known = c.turns.some((t) => t.id === turnId);
      // A note doesn't start a turn: one made for it is over already.
      const base = known ? c : { ...c, turns: [...c.turns, { id: turnId, state: 'done' as const, items: [], error: null }] };
      const item = noteItem(c, e.text, e.error);
      return trim({ ...inTurn(base, turnId, (t) => putItem(t, item)), made: c.made + 1 });
    }
    case 'resumed':
      return trim({ ...c, turns: mergeTurns(c.turns, e.turns, c.droppedTurn) });
    case 'rolledBack': {
      const at = c.turns.findIndex((t) => t.id === e.turnId);
      if (at === -1) return c;
      const gone = new Set(c.turns.slice(at).map((t) => t.id));
      return { ...c, turns: c.turns.slice(0, at), waiting: c.waiting.filter((w) => !gone.has(w.turnId)) };
    }
    case 'reloaded':
      // With nothing replayed the app's own turns stay, and so does the count of what they left out.
      if (e.turns.length === 0) return { ...c, turns: reloadTurns(c.turns, e.turns) };
      return trim({ ...c, turns: reloadTurns(c.turns, e.turns), dropped: 0, droppedTurn: null });
    case 'dropped': {
      let made = c.made;
      const lostIn = new Set(c.waiting.map((w) => w.turnId));
      const turns = c.turns.map((t) => {
        const lost = lostIn.has(t.id);
        if (t.state !== 'running' && !lost) return t;
        const state = t.state === 'running' ? 'cutOff' : t.state;
        const items = settle(t.items, state);
        if (!lost) return { ...t, state, items };
        const note = noteItem({ ...c, made }, lostText, true);
        made += 1;
        return { ...t, state, items: [...items, note] };
      });
      const next = { ...c, turns, waiting: [], made };
      // What waited on a turn the app no longer has is said in the last one.
      const orphans = c.waiting.some((w) => !c.turns.some((t) => t.id === w.turnId));
      return trim(orphans ? applyEvent(next, { kind: 'note', turnId: null, text: lostText, error: true }) : next);
    }
  }
}

export const applyEvents = (c: Conversation, events: readonly ConversationEvent[]): Conversation => events.reduce(applyEvent, c);

/** The running turn, if there is one. */
export const runningTurn = (c: Conversation): Turn | undefined => c.turns.findLast((t) => t.state === 'running');

/** How the tab stands, as an agent pane's state reads (agents.ts): most urgent first. */
export type TabState = 'needsYou' | 'failed' | 'done' | 'working' | 'idle';

export function tabState(c: Conversation): TabState {
  if (c.waiting.length > 0) return 'needsYou';
  if (runningTurn(c) !== undefined) return 'working';
  const last = c.turns.at(-1);
  if (last === undefined) return 'idle';
  if (last.state === 'failed' || last.state === 'cutOff') return 'failed';
  if (last.state === 'done') return 'done';
  return 'idle';
}

/** One line for the sidebar and notifications: what it asks, or what it last said. */
export function lastLine(c: Conversation): string {
  const w = c.waiting[0];
  if (w !== undefined) return askLine(w.ask);
  for (const t of c.turns.toReversed()) {
    if (t.state === 'cutOff') return 'Cut off: the connection went';
    if (t.state === 'failed' && t.error !== null) return firstLine(t.error);
    const said = t.items.findLast((i) => i.kind === 'agent' && i.text.trim() !== '');
    if (said?.kind === 'agent') return firstLine(said.text);
  }
  return '';
}

export function askLine(a: Ask): string {
  switch (a.kind) {
    case 'command':
      if (a.network !== null) return firstLine(`Allow ${a.command.trim() === '' ? '' : `${firstLine(a.command)} `}to reach ${a.network.host}?`);
      return `Run ${firstLine(a.command)}?`;
    case 'fileChange':
      if (a.paths.length === 1) return firstLine(`Change ${a.paths[0] ?? ''}?`);
      if (a.paths.length > 1) return `Change ${String(a.paths.length)} files?`;
      return a.root === null ? 'Change files?' : firstLine(`Write in ${a.root}?`);
    case 'permissions':
      return firstLine(`Allow ${a.what.length === 0 ? 'more access' : a.what.join(', ')}?`);
    case 'tool':
      return `${firstLine(a.title)}?`;
  }
}

function firstLine(s: string): string {
  const line = s.trim().split('\n')[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}
