// What the conversation's page is sent as the conversation changes: the whole of it once, then
// only what changed, so a streamed reply doesn't send the conversation again for every word.
// The conversation is never changed in place (conversation.ts), so whatever is the same object
// as before is unchanged, and a text that grew is sent as what was added.

import type { Conversation, Item, ItemStatus, Look, Picture, Turn, TurnState, Waiting } from './conversation';

export type ItemPatch =
  | { kind: 'whole'; item: Item }
  /** Text (`text`, or a command's or a tool's `output`) added at the end, and the status now. */
  | { kind: 'append'; id: string; to: 'text' | 'output'; text: string; status: ItemStatus };

export interface TurnPatch {
  id: string;
  state: TurnState;
  error: string | null;
  /** Its items' ids, in order. */
  ids: string[];
  /** The items that are new or changed; the others are as they were. */
  items: ItemPatch[];
}

export interface ConversationPatch {
  /** The turns in order: an id for one as it was, else what changed in it. */
  turns: (string | TurnPatch)[];
  waiting: Waiting[];
  dropped: number;
  droppedTurn: string | null;
  made: number;
}

/** What `after` added to `before`: the end of a text that only grew, else null. */
function grown(before: string, after: string): string | null {
  return after.length >= before.length && after.startsWith(before) ? after.slice(before.length) : null;
}

/** Two items' looks the same, kind and name, in order. */
function sameLooks(a: readonly Look[] | undefined, b: readonly Look[] | undefined): boolean {
  if (a === b) return true;
  if (a?.length !== b?.length) return false;
  return (a ?? []).every((l, n) => l.kind === b?.[n]?.kind && l.name === b[n].name);
}

/** Two items' pictures the same, in order. */
function samePictures(a: readonly Picture[] | undefined, b: readonly Picture[] | undefined): boolean {
  if (a === b) return true;
  if (a?.length !== b?.length) return false;
  return (a ?? []).every((p, n) => JSON.stringify(p) === JSON.stringify(b?.[n]));
}

function itemPatch(was: Item | undefined, now: Item): ItemPatch | null {
  if (was === now) return null;
  const whole: ItemPatch = { kind: 'whole', item: now };
  if (was?.kind !== now.kind || was.cut !== now.cut) return whole;
  let added: { to: 'text' | 'output'; text: string | null };
  switch (now.kind) {
    // Its pictures changed: the page gets it whole.
    case 'user':
      added = { to: 'text', text: was.kind === 'user' && samePictures(was.pictures, now.pictures) ? grown(was.text, now.text) : null };
      break;
    case 'agent': case 'reasoning':
      added = { to: 'text', text: was.kind === now.kind ? grown(was.text, now.text) : null };
      break;
    case 'note':
      added = { to: 'text', text: was.kind === 'note' && was.error === now.error && was.app === now.app ? grown(was.text, now.text) : null };
      break;
    // Its looks changed (an agent's tool call taking another kind): the page gets it whole.
    case 'command':
      added = { to: 'output', text: was.kind === 'command' && was.command === now.command && was.cwd === now.cwd && was.exitCode === now.exitCode && sameLooks(was.looks, now.looks) ? grown(was.output, now.output) : null };
      break;
    case 'tool':
      added = { to: 'output', text: was.kind === 'tool' && was.name === now.name && was.detail === now.detail && sameLooks(was.looks, now.looks) && samePictures(was.pictures, now.pictures) ? grown(was.output, now.output) : null };
      break;
    default:
      return whole;
  }
  return added.text === null ? whole : { kind: 'append', id: now.id, to: added.to, text: added.text, status: now.status };
}

function turnPatch(was: Turn | undefined, now: Turn): TurnPatch {
  const before = new Map((was?.items ?? []).map((i) => [i.id, i]));
  const items: ItemPatch[] = [];
  for (const i of now.items) {
    const p = itemPatch(before.get(i.id), i);
    if (p !== null) items.push(p);
  }
  return { id: now.id, state: now.state, error: now.error, ids: now.items.map((i) => i.id), items };
}

/** What changed from `before` (what the page has) to `after`. */
export function conversationPatch(before: Conversation, after: Conversation): ConversationPatch {
  const turns = new Map(before.turns.map((t) => [t.id, t]));
  return {
    turns: after.turns.map((t) => (turns.get(t.id) === t ? t.id : turnPatch(turns.get(t.id), t))),
    waiting: after.waiting, dropped: after.dropped, droppedTurn: after.droppedTurn, made: after.made,
  };
}

function applyItem(was: Item | undefined, p: ItemPatch): Item | null {
  if (p.kind === 'whole') return p.item;
  if (was === undefined) return null;
  if (p.to === 'output' && (was.kind === 'command' || was.kind === 'tool')) return { ...was, output: was.output + p.text, status: p.status };
  if (p.to === 'text' && 'text' in was) return { ...was, text: was.text + p.text, status: p.status };
  return null;
}

function applyTurn(was: Turn | undefined, p: TurnPatch): Turn | null {
  const before = new Map((was?.items ?? []).map((i) => [i.id, i]));
  const changed = new Map<string, Item>();
  for (const ip of p.items) {
    const id = ip.kind === 'whole' ? ip.item.id : ip.id;
    const item = applyItem(before.get(id), ip);
    if (item === null) return null;
    changed.set(id, item);
  }
  const items: Item[] = [];
  for (const id of p.ids) {
    const item = changed.get(id) ?? before.get(id);
    if (item === undefined) return null;
    items.push(item);
  }
  return { id: p.id, state: p.state, error: p.error, items };
}

/**
 * The page's side: `c` with the patch applied, keeping every turn and item that didn't change
 * as the same object (so only what changed is drawn again). Null when the patch isn't for
 * `c` (it names something `c` hasn't got): the page then asks for the whole conversation.
 */
export function applyPatch(c: Conversation, p: ConversationPatch): Conversation | null {
  const turns = new Map(c.turns.map((t) => [t.id, t]));
  const next: Turn[] = [];
  for (const tp of p.turns) {
    const t = typeof tp === 'string' ? turns.get(tp) : applyTurn(turns.get(tp.id), tp);
    if (t === undefined || t === null) return null;
    next.push(t);
  }
  return { turns: next, waiting: p.waiting, dropped: p.dropped, droppedTurn: p.droppedTurn, made: p.made };
}
