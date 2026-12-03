// Which tabs of a session its clients show, and so which agents count as looked at.
//
// The agent poll asks zellij every 2 s. When the app switches a session's terminal to a tab
// itself (⌘J, a notification), the poll can answer with the tab from before the switch, and
// the agent on that old tab would count as looked at: 0.2 found this by hand ("⌘J cleared
// two"). So the app's own switch counts at once (`willShow`), and a poll that began before it,
// or while one is under way, isn't taken for that session.

import { watchedTabs } from './agents';

export class ShownTabs {
  private readonly shown = new Map<string, ReadonlySet<number>>();
  /** When the app last switched a session's terminal itself. */
  private readonly switchedAt = new Map<string, number>();
  /** Switches under way: they wait for the session's terminal to join. */
  private readonly switching = new Map<string, number>();

  /** The tabs a session's clients show, or undefined when zellij didn't say (an older zellij). */
  tabs(session: string): ReadonlySet<number> | undefined { return this.shown.get(session); }

  /** The app is about to show `tab`: it counts as the one shown now, before zellij has switched. */
  willShow(session: string, tab: number, now: number): void {
    this.switchedAt.set(session, now);
    this.shown.set(session, new Set([tab]));
  }

  /**
   * The app is about to show a tab it can't name (a move by key, M7): none counts as shown
   * until a poll asked after the switch says which.
   */
  willShowUnknown(session: string, now: number): void {
    this.switchedAt.set(session, now);
    this.shown.set(session, new Set());
  }

  switchBegan(session: string): void {
    this.switching.set(session, (this.switching.get(session) ?? 0) + 1);
  }

  /** A switch is over. Polls asked before zellij switched may still answer with the old tab. */
  switchEnded(session: string, now: number): void {
    const left = (this.switching.get(session) ?? 1) - 1;
    if (left > 0) this.switching.set(session, left);
    else this.switching.delete(session);
    if (this.switchedAt.has(session)) this.switchedAt.set(session, now);
  }

  /**
   * A poll's answer: for each session asked, `list-tabs`' JSON. `asked` is when the poll began,
   * `running` the sessions running now (the others are forgotten). Returns whether anything
   * shown changed.
   */
  polled(asked: number, running: readonly string[], answers: readonly { session: string; tabs: string }[]): boolean {
    let changed = false;
    for (const s of [...this.shown.keys()]) {
      if (!running.includes(s)) { this.shown.delete(s); changed = true; }
    }
    for (const a of answers) {
      if (this.switching.has(a.session)) continue;
      const at = this.switchedAt.get(a.session);
      if (at !== undefined && at > asked) continue;
      const next = watchedTabs(a.tabs);
      const old = this.shown.get(a.session);
      if (next === null) {
        if (old !== undefined) { this.shown.delete(a.session); changed = true; }
      } else if (old === undefined || !sameSet(old, next)) {
        this.shown.set(a.session, next);
        changed = true;
      }
    }
    return changed;
  }
}

function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/**
 * Whether an agent's tab is shown: by the clients' tabs when zellij said, else by its own focus;
 * never while one of the session's agent tabs (M5) is in front of its terminal.
 */
export function tabShown(tabs: ReadonlySet<number> | undefined, agent: { tabID: number; focused: boolean }, conversationShown = false): boolean {
  if (conversationShown) return false;
  return tabs === undefined ? agent.focused : tabs.has(agent.tabID);
}
