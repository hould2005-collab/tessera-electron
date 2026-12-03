// The terminal's own moves on ⌘ keys (M7 step 1): zellij's tabs and panes, without unlocking
// zellij. ⌘ never reaches a program in a terminal, so zellij stays locked and nvim and the
// agents keep every Ctrl and Alt chord. Main catches the keys by their place on the keyboard
// (`terminalMoveKey` in app-keys.ts) and the app runs `zellij action` on the session, as it
// does to show an agent's tab.

import { shq } from './shell';
import { waitForClient } from './host-scripts';
import { displayPathForName } from './session-name';

export type PaneDirection = 'left' | 'right' | 'up' | 'down';

export type TerminalMove =
  | { kind: 'nextTab' }
  | { kind: 'previousTab' }
  /** The tab at this place, from 1, as zellij's tab bar shows them. */
  | { kind: 'tabAt'; place: number }
  /** A new tab with a shell, in the session's folder. */
  | { kind: 'newTab' }
  /** A new pane with a shell beside the focused one, in the session's folder. */
  | { kind: 'split'; direction: 'right' | 'down' }
  | { kind: 'focus'; direction: PaneDirection };

/** Moves that make something: a key held down doesn't make one per repeat. */
export const makesSomething = (m: TerminalMove): boolean => m.kind === 'newTab' || m.kind === 'split';

/** Moves that change the tab the terminal shows, which the agent poll has to be told of. */
export const changesTab = (m: TerminalMove): boolean => m.kind !== 'split' && m.kind !== 'focus';

export interface MoveFacts {
  status: 'running' | 'exited' | 'closed' | null;
  /** It turned the web client away: the terminal attached is someone else's (`focusSteps`). */
  refused: boolean;
  /** A palette, sheet or question is up, or the viewer fills the window: the terminal is hidden. */
  covered: boolean;
  conversationShown: boolean;
  /** The key is held down, and the session's last move hasn't finished. */
  repeat: boolean;
  busy: boolean;
}

/**
 * What the store does with a move on the selected session: a beep unless it is running, ours,
 * and in sight; nothing for a held key while the last move runs (its repeats would pile up,
 * and over ssh keep moving after the key is let go); with one of its conversations in front,
 * the terminal comes back first.
 */
export function moveSteps(f: MoveFacts): 'beep' | 'skip' | { showTerminal: boolean } {
  if (f.status !== 'running' || f.refused || f.covered) return 'beep';
  if (f.repeat && f.busy) return 'skip';
  return { showTerminal: f.conversationShown };
}

/** The script that makes the move in `session`; `folder` is where a new tab or pane starts. */
export function moveScript(z: string, session: string, m: TerminalMove, folder: string | null): string {
  const s = `${shq(z)} --session ${shq(session)} action`;
  // `--cwd=`: a folder starting with "-" isn't taken for an option.
  const cwd = folder === null ? '' : ` --cwd=${shq(folder)}`;
  let action: string;
  switch (m.kind) {
    case 'nextTab': action = 'go-to-next-tab'; break;
    case 'previousTab': action = 'go-to-previous-tab'; break;
    case 'tabAt': action = `go-to-tab ${String(Math.max(1, Math.floor(m.place)))}`; break;
    case 'newTab': action = `new-tab${cwd}`; break;
    case 'split': action = `new-pane --direction=${m.direction}${cwd}`; break;
    case 'focus': action = `move-focus ${m.direction}`; break;
  }
  // The session's own terminal has to be attached for a tab or a focus to be its.
  return `${waitForClient(z, session)}${s} ${action} 2>&1`;
}

/** What the alert says when zellij refused a move: the session as the sidebar names it. */
export const moveFailed = (session: string, why: string): string =>
  `Couldn't do that in ${displayPathForName(session) ?? session}: ${why}`;
