// When an agent's program on a host (src/host/agent-link.ts) is started again after it went: at once
// while its tabs are open and its host is up, then after 1 s, doubling to 30 s while it keeps
// failing. Not on its own when the program isn't installed there, or the host is down: the
// person installs it, or the host comes back, and that starts it.

import { backoff } from './connection';
import { agentTitles, type AgentKind } from './conversation';

/** Why the last start failed, or the program went. */
export type LinkFailure = 'missing' | 'hostDown' | 'failed';

/** Milliseconds before the next start on its own, or null for none. `failures` counts the ones in a row. */
export function retryAfter(why: LinkFailure, failures: number): number | null {
  if (why === 'missing' || why === 'hostDown') return null;
  if (failures <= 1) return 0;
  return Math.min(backoff.most, backoff.first * 2 ** (failures - 2)) * 1000;
}

/** How a tab says where its agent stands, when that isn't simply on. */
export type LinkState =
  | { kind: 'off' }
  | { kind: 'starting' }
  | { kind: 'on'; version: string | null }
  /** `words`: the last lines it wrote on stderr as it went (`lastWords`), when it did. */
  | { kind: 'down'; message: string; retrying: boolean; words: string | null };

/** What a tab says of its agent's program, when that isn't simply running. */
export function linkNote(s: LinkState, title: string): string | null {
  switch (s.kind) {
    case 'off': case 'on': return null;
    case 'starting': return `Starting ${title}…`;
    case 'down': return s.message;
  }
}

/** The most lines, and characters, of what a program last wrote on stderr that a tab shows. */
const wordsLines = 8;
const wordsLength = 2000;

/** The last lines of `stderr` that say something, for a tab to show: no more than 8 lines or 2,000 characters. */
export function lastWords(stderr: string): string | null {
  const lines = stderr.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '').slice(-wordsLines);
  const text = lines.join('\n');
  if (text === '') return null;
  return text.length <= wordsLength ? text : `…${text.slice(text.length - wordsLength + 1)}`;
}

/**
 * Why a tab's agent won't go on by itself, where starting its program again may help: it isn't
 * installed (it may be now), agy is still at a stopped prompt (`AcpSession.held`), or a load
 * timed out (never tried twice on one program). Each is a tab's own; others are started again
 * on their own (`retryAfter`) or can't be helped (a conversation that is over).
 */
export type Stuck = 'missing' | 'held' | 'slow';

/** What a stuck tab says, over Start Again. */
export function stuckNote(s: Stuck, kind: AgentKind, link: LinkState): string {
  const agent = agentTitles[kind];
  switch (s) {
    case 'missing': return link.kind === 'down' ? link.message : `${agent} isn’t installed here.`;
    case 'held': return `${agent} hasn’t said it stopped the last prompt, so this conversation takes no prompt.`;
    case 'slow': return `${agent} didn’t open this conversation in time.`;
  }
}

/**
 * What Start Again asks first, when the program carries other tabs (`others`, `running` of
 * them working): starting it again reloads them and cuts off their turns. Null: nothing else is touched.
 */
export function startAgainAsk(kind: AgentKind, host: string, others: number, running: number): string | null {
  if (others <= 0) return null;
  const them = `${String(others)} other conversation${others === 1 ? '' : 's'}`;
  const cut = running <= 0 ? '' : running === 1 && others === 1 ? ', and cuts off its running turn'
    : `, and cuts off the turn${running === 1 ? '' : 's'} running in ${running === others ? 'them' : `${String(running)} of them`}`;
  return `Starting ${agentTitles[kind]} again on ${host} reloads its ${them}${cut}.`;
}

/**
 * What a stuck tab's note offers: why, and what Start Again asks first. Nothing to ask when the
 * program wasn't found: none runs, so nothing is reloaded or cut off that wasn't waiting for it.
 */
export function startAgainOffer(s: Stuck, kind: AgentKind, host: string, link: LinkState, sharing: { others: number; running: number }): { note: string; ask: string | null } {
  return { note: stuckNote(s, kind, link), ask: s === 'missing' ? null : startAgainAsk(kind, host, sharing.others, sharing.running) };
}

/**
 * A prompt sent through a link: its turn's id, or why not. `busy`: the agent can't take a
 * prompt now (a turn runs, or a stopped one isn't over), so nothing was sent; it waits in the
 * tab's queue (src/core/prompt-queue.ts). `unsure`: the agent didn't answer, or went, while it
 * had the prompt, so it may have taken it.
 */
export type SendOutcome = { ok: true; value: string } | { ok: false; message: string; busy?: boolean; unsure?: boolean };
