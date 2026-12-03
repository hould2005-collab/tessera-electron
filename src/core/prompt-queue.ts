// A tab's queue (M6): prompts sent while its agent works wait here, shown above the composer,
// and go one at a time as turns end. The store keeps each tab's (src/app/conversations.ts);
// these are its decisions.

import { agentTitles, runningTurn, tabState, type AgentKind, type Conversation, type TabState } from './conversation';

export interface Queued { id: number; text: string }

/** What the page shows of a tab's queue. */
export interface QueueView {
  /** Each prompt's text, cut to `previewLength`: Edit takes the whole from main. */
  rows: Queued[];
  /** Why it doesn't go on its own, or that it goes after a stop; null while it goes when the turn ends. */
  note: string | null;
  /** The first is on its way (sent, or waiting for a stop): Send Now has nothing to do. */
  sending: boolean;
}

export const noQueue: QueueView = { rows: [], note: null, sending: false };

/** The most prompts a tab's queue holds: a script sending in a loop doesn't fill the app. */
export const maxQueued = 50;
/** The most characters of a queued prompt the page shows. */
export const previewLength = 1000;

export const queueFull = `The queue is full: ${String(maxQueued)} prompts are waiting.`;

/** Why a queue holds after a prompt the agent may have taken: it isn't sent again on its own. */
export const maybeTaken = (problem: string): string => `${problem} It may have gone anyway; Send Now sends it again.`;

/**
 * Whether a prompt waits in the queue rather than going now: a turn runs, or a prompt is on its
 * way (sent, its turn not yet seen). One sent while the queue is held goes now; the queue goes
 * on when its turn ends.
 */
export const promptWaits = (c: Conversation, going: boolean): boolean => going || runningTurn(c) !== undefined;

/**
 * What the queue does as the conversation changes. It waits on the running turn (`watch`).
 * When that turn ends done, the first prompt goes; stopped, failed, cut off or gone from the
 * record, the queue holds, for the person to send or clear. `afterStop` is a turn stopped so
 * the first could go (Send Now with an agent that can't take a prompt mid-turn): its stop
 * sends too. Nothing goes while a prompt is on its way (`going`): its turn is still to come.
 */
export function queueStep(c: Conversation, watch: string | null, afterStop: string | null, going: boolean): { send: boolean; watch: string | null } {
  const running = runningTurn(c);
  if (running !== undefined) return { send: false, watch: running.id };
  if (watch === null || going) return { send: false, watch };
  const t = c.turns.find((x) => x.id === watch);
  const ended = t?.state === 'done' || (t?.state === 'interrupted' && watch === afterStop);
  return { send: ended && c.waiting.length === 0, watch: null };
}

/**
 * How the tab stands with its queue: while a prompt is on its way it is working, so the gap
 * between one turn's end and the next one's start isn't finished news.
 */
export const queuedState = (c: Conversation, going: boolean): TabState => {
  const s = tabState(c);
  return going && s !== 'needsYou' ? 'working' : s;
};

/**
 * The line over a queue: why it doesn't go on its own, why the last of it to go didn't
 * (`problem`), or that it goes after a stop. Null while it simply goes when the turn is done.
 */
export function queueNote(c: Conversation, kind: AgentKind, q: { held: boolean; afterStop: boolean; problem: string | null }): string | null {
  if (q.afterStop) return `Sends once ${agentTitles[kind]} has stopped.`;
  if (q.problem !== null) return q.held ? `Held: ${q.problem}` : `Waits for this turn. ${q.problem}`;
  if (!q.held) return null;
  switch (c.turns.at(-1)?.state) {
    case 'interrupted': return 'Held, as the last turn was stopped.';
    case 'failed': return 'Held, as the last turn failed.';
    case 'cutOff': return 'Held, as the last turn was cut off.';
    default: return 'Held.';
  }
}

/** What Send Now says it does. */
export function sendNowTitle(kind: AgentKind, working: boolean): string {
  if (!working) return 'Send it now';
  return kind === 'codex' ? 'Add it to what Codex is doing' : `Stop ${agentTitles[kind]}, then send it`;
}

/** A queued prompt as its row shows it: no more than `previewLength` characters, not half of one. */
export function queuePreview(text: string): string {
  if (text.length <= previewLength) return text;
  const cut = text.slice(0, previewLength - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}
