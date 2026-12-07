// What a person can do with a conversation besides prompting it: copy an agent's message, or a
// block of code in it; branch from a turn into a new conversation; edit the last prompt and
// send it in its place. The page offers them, main checks and does them.
//
// Branching and editing go back in the agent's record of the conversation: Codex can copy a
// thread (`thread/fork`) and drop its last turns (`thread/rollback`). Neither undoes what the
// agent changed in files, which the page says where the person chooses them. agy has no such
// way, so it offers neither.

import { titleFrom } from './agent-tabs';
import { agentTitles, applyEvent, emptyConversation, runningTurn, type AgentKind, type Conversation, type Turn } from './conversation';
import { codeBlocks } from './conversation-markdown';
import type { ComposerKey } from './conversation-page';

/** What the page says where the person branches: only the conversation goes back. */
export const branchNote = 'A new conversation with the turns up to here. Only the conversation goes back: files stay as they are now.';
/** What the page says where the person edits the last prompt. */
export const editNote = 'Replaces this prompt and drops its answer. Only the conversation goes back: files stay as they are now.';

/** In the box editing the last prompt: Return sends, ⇧Return is a new line, Esc leaves it as it was. */
export function editKey(k: ComposerKey): 'send' | 'cancel' | null {
  if (k.isComposing || k.metaKey || k.ctrlKey || k.altKey) return null;
  if (k.key === 'Escape' && !k.shiftKey) return 'cancel';
  return k.key === 'Enter' && !k.shiftKey ? 'send' : null;
}

/** The agent's message as its Markdown, or one block of code in it (`block`, from 0): what Copy copies. */
export function copiedText(c: Conversation, turnId: string, itemId: string, block: number | null): string | null {
  const item = c.turns.find((t) => t.id === turnId)?.items.find((i) => i.id === itemId);
  if (item?.kind !== 'agent') return null;
  return block === null ? item.text : codeBlocks(item.text)[block] ?? null;
}

/** Whether the agent can go back in its record of a conversation: Codex can; agy has no way yet. */
export const rewinds = (kind: AgentKind): boolean => kind === 'codex';

/**
 * Why the conversation can't be branched, or its last prompt edited, now: the agent can't, or
 * a turn runs or a prompt is on its way (`busy`). Null when it can.
 */
export function rewindRefused(kind: AgentKind, c: Conversation, busy: boolean): string | null {
  if (!rewinds(kind)) return rewindProblems.cannot(kind);
  return busy || runningTurn(c) !== undefined ? rewindProblems.busy(kind) : null;
}

/** A turn of the agent's, not one the app made for its own notes: Codex has it in its record. */
const agents = (t: Turn): boolean => t.items.some((i) => !(i.kind === 'note' && i.app === true));

/** The prompts a turn was sent: its first, and any added as it ran. */
const promptsOf = (t: Turn): string[] => t.items.flatMap((i) => (i.kind === 'user' ? [i.text] : []));

/**
 * Whether Codex can be asked to drop these turns: each holds one prompt. Codex may count
 * prompts, not turns, when it goes back: a prompt added to a running turn would be one more,
 * and a turn with none one less, so its record and what it remembers would part. Until that
 * is tried with a real Codex (docs/TESTING.md), such a cut isn't made.
 */
export const evenCut = (dropped: readonly Turn[]): boolean => dropped.every((t) => promptsOf(t).length === 1);

/** Branch on a turn: null when it may, else why not. Edit on the last prompt: its text, or why not. */
export interface RewindOffers {
  branch: ReadonlyMap<string, string | null>;
  edit: { turn: string; text: string; refused: string | null } | null;
}

/**
 * What the page offers: Branch on each turn of the agent's (a new conversation with it and the
 * turns before it), and Edit on the last turn's prompt, with the text to edit. Neither while a
 * turn runs or a prompt is on its way (`busy`), so the agent's record is the one counted in.
 * Each shown but refused (`evenCut`) where a turn it would drop holds more than one prompt,
 * or none. No Edit for a prompt cut short to fit, which isn't what was sent, nor where the
 * turn's first items were left out for the limits: what is left may be a prompt added later.
 */
export function rewindOffers(kind: AgentKind, c: Conversation, busy: boolean): RewindOffers {
  const branch = new Map<string, string | null>();
  if (rewindRefused(kind, c, busy) !== null) return { branch, edit: null };
  // From the last turn back: a turn is after the cut of each turn before it.
  let even = true;
  for (const t of c.turns.toReversed()) {
    if (!agents(t)) continue;
    branch.set(t.id, even ? null : rewindProblems.uneven);
    even &&= evenCut([t]);
  }
  const last = c.turns.at(-1);
  const prompts = last?.items.flatMap((i) => (i.kind === 'user' ? [i] : [])) ?? [];
  const first = prompts[0];
  const trimmed = c.dropped > 0 && last === c.turns[0];
  if (last === undefined || first === undefined || trimmed || first.cut > 0 || first.text.trim() === '') return { branch, edit: null };
  return { branch, edit: { turn: last.id, text: first.text, refused: prompts.length === 1 ? null : rewindProblems.uneven } };
}

/**
 * Whether Codex's copy of a thread has the turns of its record: as many, and the same ones.
 * Where the copy keeps the record's turn ids (its first turn's), by id; otherwise by their
 * prompts. A turn that came, or was edited, between the read and the copy fails it.
 */
export function sameTurns(record: readonly Turn[], copy: readonly Turn[]): boolean {
  if (record.length !== copy.length) return false;
  const keepsIds = copy[0]?.id === record[0]?.id;
  return copy.every((t, i) => {
    const r = record[i];
    return r !== undefined && (keepsIds ? t.id === r.id : promptsOf(t).join('\n') === promptsOf(r).join('\n'));
  });
}

/**
 * How many turns come after `turnId` in the agent's own record of the conversation, or null
 * when the record hasn't it: what a branch drops from its copy. Counted in the record, not in
 * what the app keeps, which may have left old turns out for its limits.
 */
export function turnsAfter(record: readonly Turn[], turnId: string): number | null {
  const i = record.findIndex((t) => t.id === turnId);
  return i === -1 ? null : record.length - 1 - i;
}

/**
 * A branch's conversation: the agent's record of the copy, its last turns dropped, with what
 * the app saw of those turns in the conversation it came from (commands, changes, its notes),
 * matched by turn id as a resume is. Only the record when the copy's turns have ids of their
 * own.
 */
export function branchConversation(from: Conversation, record: readonly Turn[]): Conversation {
  const ids = new Set(record.map((t) => t.id));
  const seen = from.turns.filter((t) => ids.has(t.id));
  return applyEvent({ ...emptyConversation, turns: seen, made: from.made }, { kind: 'resumed', turns: [...record] });
}

const branchMark = 'Branch · ';

/** A branch's title: the conversation's, marked once as a branch. */
export function branchTitle(title: string): string {
  if (title === '' || title.startsWith(branchMark)) return title;
  return titleFrom(`${branchMark}${title}`);
}

/** The title once the thread's only prompt is edited: named by the new one, a branch still marked as one. */
export const editedTitle = (title: string, text: string): string =>
  title.startsWith(branchMark) ? branchTitle(titleFrom(text)) : titleFrom(text);

/** Why a branch or an edit didn't happen, in the tab's words. */
export const rewindProblems = {
  cannot: (kind: AgentKind): string => `${agentTitles[kind]} can't branch a conversation or edit a prompt.`,
  busy: (kind: AgentKind): string => `Wait for ${agentTitles[kind]} to finish the turn first.`,
  noTurn: (kind: AgentKind): string => `${agentTitles[kind]} has no record of that turn.`,
  notLast: 'That prompt is no longer the last one.',
  /** `evenCut`: a turn it would drop had a prompt added as it ran, or has none. */
  uneven: 'Not yet past a turn with a prompt added as it ran: Codex may not go back as shown.',
  /** Codex's copy of the conversation didn't have the turns counted in it: no tab is made for it. */
  copyDiffers: (kind: AgentKind): string => `${agentTitles[kind]}’s copy of the conversation didn’t match it, so no branch was made. Try again.`,
};
