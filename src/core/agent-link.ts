// When an agent's program on a host (src/host/agent-link.ts) is started again after it went: at once
// while its tabs are open and its host is up, then after 1 s, doubling to 30 s while it keeps
// failing. Not on its own when the program isn't installed there, or the host is down: the
// person installs it, or the host comes back, and that starts it.

import { backoff } from './connection';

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
  | { kind: 'down'; message: string; retrying: boolean };

/** What a tab says of its agent's program, when that isn't simply running. */
export function linkNote(s: LinkState, title: string): string | null {
  switch (s.kind) {
    case 'off': case 'on': return null;
    case 'starting': return `Starting ${title}…`;
    case 'down': return s.message;
  }
}

/**
 * A prompt sent through a link: its turn's id, or why not. `busy`: the agent can't take a
 * prompt now (a turn runs, or a stopped one isn't over), so nothing was sent; it waits in the
 * tab's queue (src/core/prompt-queue.ts). `unsure`: the agent didn't answer, or went, while it
 * had the prompt, so it may have taken it.
 */
export type SendOutcome = { ok: true; value: string } | { ok: false; message: string; busy?: boolean; unsure?: boolean };
