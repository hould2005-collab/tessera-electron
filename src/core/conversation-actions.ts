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
import { codeBlocks, codeFences } from './conversation-markdown';
import type { ComposerKey } from './conversation-page';
import { previewKind, previewLimit, type BlockPlace, type PreviewKind } from './conversation-preview';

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

/**
 * A block of HTML or SVG in the agent's message, by its place as Copy names it: what its preview
 * shows, from the conversation main has. Null for anything else (another kind of block, one
 * too long to preview, a message that isn't the agent's).
 */
export function previewSource(c: Conversation, turnId: string, itemId: string, block: number): { kind: PreviewKind; text: string } | null {
  const item = c.turns.find((t) => t.id === turnId)?.items.find((i) => i.id === itemId);
  if (item?.kind !== 'agent') return null;
  const f = codeFences(item.text)[block];
  const kind = f === undefined || f.content.length > previewLimit ? null : previewKind(f.info);
  return kind === null || f === undefined ? null : { kind, text: f.content };
}

/**
 * What a preview's frame is served: a block of HTML of the tab shown (`shown`, its key), from
 * the conversation main has; null for anything else. One page draws every host's agents in
 * turn, so a frame left from another tab gets nothing.
 */
export function servedPreview(c: Conversation | null, p: BlockPlace | null, shown: string | null): string | null {
  if (c === null || shown === null || p?.tab !== shown) return null;
  const s = previewSource(c, p.turn, p.item, p.block);
  return s?.kind === 'html' ? s.text : null;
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
  const edit = lastEdit(c);
  return { branch, edit: typeof edit === 'string' ? null : edit };
}

/** The last turn's prompt to edit, or why there is none (`rewindOffers`). */
function lastEdit(c: Conversation): NonNullable<RewindOffers['edit']> | string {
  const last = c.turns.at(-1);
  if (last === undefined) return rewindProblems.notLast;
  const prompts = last.items.flatMap((i) => (i.kind === 'user' ? [i] : []));
  const first = prompts[0];
  if (first === undefined || first.text.trim() === '') return rewindProblems.noPrompt;
  if (c.dropped > 0 && last === c.turns[0]) return rewindProblems.leftOut;
  if (first.cut > 0) return rewindProblems.cutShort;
  return { turn: last.id, text: first.text, refused: prompts.length === 1 ? null : rewindProblems.uneven };
}

/**
 * Why the last prompt, its edit open already, can't be sent now, or null when it can: the
 * reason Edit is refused, or isn't offered (a turn running, a prompt on its way, a prompt
 * added as the turn ran, the turn's start left out).
 */
export function editHeld(kind: AgentKind, c: Conversation, busy: boolean): string | null {
  const edit = lastEdit(c);
  return rewindRefused(kind, c, busy) ?? (typeof edit === 'string' ? edit : edit.refused);
}

/**
 * The first of the turns at the tab's end that the agent's record lacks, or null: a rollback
 * that went through though its answer was lost or late. Only where what is left ends as the
 * record does (or the record is empty): a record that went another way changes nothing. A
 * turn the app made for its notes, never in the record, isn't dropped for that.
 */
export function lateDropped(tab: readonly Turn[], record: readonly Turn[]): string | null {
  const ids = new Set(record.map((t) => t.id));
  let from = tab.length;
  while (from > 0 && !ids.has(tab[from - 1]?.id ?? '')) from -= 1;
  if ((from === 0 ? undefined : tab[from - 1]?.id) !== record.at(-1)?.id) return null;
  return tab.slice(from).find(agents)?.id ?? null;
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
  noPrompt: 'This turn has no prompt to edit.',
  leftOut: 'The start of this turn was left out, so its prompt can’t be edited.',
  cutShort: 'This prompt was cut short to fit, so it can’t be edited.',
  /** The drop failed and Codex's record couldn't be read: the turn stays until it is (`lateDropped`). */
  unsure: 'Couldn’t tell whether the turn was dropped.',
  /** `evenCut`: a turn it would drop had a prompt added as it ran, or has none. */
  uneven: 'Not yet past a turn with a prompt added as it ran: Codex may not go back as shown.',
  /** Codex's copy of the conversation didn't have the turns counted in it: no tab is made for it. */
  copyDiffers: (kind: AgentKind): string => `${agentTitles[kind]}’s copy of the conversation didn’t match it, so no branch was made. Try again.`,
};
