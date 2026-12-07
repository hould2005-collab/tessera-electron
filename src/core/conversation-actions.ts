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

/**
 * What the page offers: Branch on each turn of the agent's (a new conversation with it and the
 * turns before it), and Edit on the last turn's prompt, with the text to edit. Neither while a
 * turn runs or a prompt is on its way (`busy`), so the agent's record is the one counted in. Not
 * a prompt cut short to fit, which isn't what was sent; prompts added to the turn as it ran
 * come with it.
 */
export function rewindOffers(kind: AgentKind, c: Conversation, busy: boolean): { branch: ReadonlySet<string>; edit: { turn: string; text: string } | null } {
  if (rewindRefused(kind, c, busy) !== null) return { branch: new Set(), edit: null };
  const branch = new Set(c.turns.filter(agents).map((t) => t.id));
  const last = c.turns.at(-1);
  const prompts = last?.items.flatMap((i) => (i.kind === 'user' ? [i] : [])) ?? [];
  const text = prompts.map((p) => p.text).join('\n\n');
  const edit = last === undefined || prompts.length === 0 || prompts.some((p) => p.cut > 0) || text.trim() === '' ? null : { turn: last.id, text };
  return { branch, edit };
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

/** Why a branch or an edit didn't happen, in the tab's words. */
export const rewindProblems = {
  cannot: (kind: AgentKind): string => `${agentTitles[kind]} can't branch a conversation or edit a prompt.`,
  busy: (kind: AgentKind): string => `Wait for ${agentTitles[kind]} to finish the turn first.`,
  noTurn: (kind: AgentKind): string => `${agentTitles[kind]} has no record of that turn.`,
  notLast: 'That prompt is no longer the last one.',
  /** Codex's copy of the conversation didn't have the turns counted in it: no tab is made for it. */
  copyDiffers: (kind: AgentKind): string => `${agentTitles[kind]}’s copy of the conversation didn’t match it, so no branch was made. Try again.`,
};
