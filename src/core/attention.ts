// What the person should know about the agents across all hosts: who needs them, and who
// finished or failed since they last looked. 0.2's Attention, without AppKit: it is told what is
// on screen and the time, and answers with the notifications to post and withdraw and the panes
// zellij should mark seen. The app posts them and keeps the Dock badge at `badge`.
//
// "Looked at" means the agent's tab was on screen in Tessera (the app in front, its session
// selected, the tab shown by Tessera's terminal) or the person clicked or dismissed it. Nothing
// is news while it happens on screen.

import { agentTitle, paneKey, stateRank, type AgentPane, type AgentState } from './agents';
import { displayPathForName } from './session-name';
import { tabShown } from './tabs';

/** A host's agents, by session. */
export interface HostAgents {
  id: string;
  name: string;
  agents: ReadonlyMap<string, readonly AgentPane[]>;
}

/** A macOS notification about one agent. Its key is also its id, so a newer one replaces it. */
export interface Notice {
  key: string;
  host: string;
  session: string;
  paneID: number;
  title: string;
  subtitle: string;
  body: string;
  sound: boolean;
}

export interface AttentionOut {
  post: Notice[];
  /** Notice keys to take back from Notification Center. */
  withdraw: string[];
  /** Panes their holder should mark seen, so its own marks (and the next launch) agree. */
  markSeen: { host: string; session: string; paneID: number }[];
}

const none = (): AttentionOut => ({ post: [], withdraw: [], markSeen: [] });

/** Whether the person is looking at the agent's tab right now. */
export type OnScreen = (host: string, a: AgentPane) => boolean;

/**
 * On screen: the app in front with a window shown, the agent's session selected, and its tab
 * the one Tessera's terminal shows (an older zellij doesn't say which: the focused pane will do).
 */
export function onScreen(o: { active: boolean; windowShown: boolean; selected: boolean; tabs: ReadonlySet<number> | undefined }, a: AgentPane): boolean {
  return o.active && o.windowShown && o.selected && tabShown(o.tabs, a);
}

export const attentionKey = (host: string, a: Pick<AgentPane, 'session' | 'paneID'>): string => `${host}\n${paneKey(a)}`;

const all = (h: HostAgents) => [...h.agents.values()].flat();

export class Attention {
  /** Agents that finished or failed and haven't been looked at since. */
  private unseen = new Set<string>();
  /** When the app first saw each agent in its state (when zellij doesn't say). */
  private firstSeen = new Map<string, number>();
  /** Agents zellij was asked to mark seen, so it isn't asked on every poll. */
  private askedSeen = new Set<string>();

  /** The state the app shows: working and needs-you as zellij says; finished and failed only until looked at. */
  shownState(host: string, a: AgentPane): AgentState {
    const unseen = this.unseen.has(attentionKey(host, a));
    switch (a.state) {
      case 'needsYou': case 'working': return a.state;
      case 'failed': case 'done': return unseen ? a.state : 'idle';
      case 'idle': return unseen ? 'done' : 'idle';
    }
  }

  /** Needing you counts until answered; finished and failed until looked at. */
  isWaiting(host: string, a: AgentPane): boolean {
    const s = this.shownState(host, a);
    return s === 'needsYou' || s === 'failed' || s === 'done';
  }

  /** Since when the agent has been in the state shown (ms), when known. */
  since(host: string, a: AgentPane): number | null {
    return a.changedAt ?? this.firstSeen.get(attentionKey(host, a)) ?? null;
  }

  /** The number on the Dock: agents waiting on the person. */
  badge(hosts: readonly HostAgents[]): number {
    return hosts.reduce((n, h) => n + all(h).filter((a) => this.isWaiting(h.id, a)).length, 0);
  }

  /**
   * A host's agents after a poll, against `before`. Then clears what is on screen across
   * `hosts`, as every poll does.
   */
  update(h: HostAgents, before: ReadonlyMap<string, readonly AgentPane[]>, hosts: readonly HostAgents[], seen: OnScreen, now: number): AttentionOut {
    const out = none();
    const old = new Map<string, AgentPane>();
    for (const a of [...before.values()].flat()) if (!old.has(attentionKey(h.id, a))) old.set(attentionKey(h.id, a), a);
    const present = new Set<string>();
    for (const a of all(h)) {
      const k = attentionKey(h.id, a);
      present.add(k);
      const was = old.get(k);
      if (was?.state !== a.state) { this.firstSeen.set(k, now); this.askedSeen.delete(k); }
      if (a.state === 'working' || a.state === 'needsYou') this.unseen.delete(k);
      // Looked at somewhere else (another terminal attached to the session).
      if (a.seen && was?.seen === false && (a.state === 'done' || a.state === 'failed')) this.unseen.delete(k);
      const watching = seen(h.id, a);
      if (was === undefined) {
        // There at launch, or a pane that just appeared: no news, but a finish zellij itself
        // still calls unseen shows. (Not one read only from the agent's last report: zellij may
        // have counted it handled long ago.)
        if ((a.state === 'done' || a.state === 'failed') && a.attentionNews && !a.seen && !watching) this.unseen.add(k);
        continue;
      }
      if (was.state === a.state || watching) continue;
      // A bell or a notice looked at uncovers what was under it, looked at already: no news.
      if (was.seenAnswers === true && !a.attentionNews) continue;
      switch (a.state) {
        case 'needsYou':
          out.post.push(notice(h, a, `${agentTitle(a.agent)} needs you`, a.message === '' ? defaultAsk(a.kind) : a.message));
          break;
        case 'failed':
          this.unseen.add(k);
          out.post.push(notice(h, a, `${agentTitle(a.agent)} failed`, a.message));
          break;
        case 'done': case 'idle':
          // zellij turns "done" into idle by itself; only a finish of real work is news.
          if (was.state === 'working' || (was.state === 'needsYou' && a.state === 'done')) {
            this.unseen.add(k);
            out.post.push(notice(h, a, `${agentTitle(a.agent)} finished`, a.message));
          }
          break;
        case 'working':
          break;
      }
    }
    // Panes of this host that are gone.
    const mine = `${h.id}\n`;
    const keep = (k: string) => !k.startsWith(mine) || present.has(k);
    this.unseen = new Set([...this.unseen].filter(keep));
    this.firstSeen = new Map([...this.firstSeen].filter(([k]) => keep(k)));
    this.askedSeen = new Set([...this.askedSeen].filter(keep));
    return merge(out, this.sweep(hosts, seen));
  }

  /** Clears what the person is looking at now: after every poll, a new selection, the app coming to the front. */
  sweep(hosts: readonly HostAgents[], seen: OnScreen): AttentionOut {
    const out = none();
    for (const h of hosts) for (const a of all(h)) if (seen(h.id, a)) this.clear(h.id, a, out);
    return out;
  }

  /** The person clicked or dismissed the agent. */
  markSeen(host: string, a: AgentPane): AttentionOut {
    const out = none();
    this.clear(host, a, out);
    return out;
  }

  /** ⌥⌘J: every finish and failure counts as seen. */
  markAllSeen(hosts: readonly HostAgents[]): AttentionOut {
    const out = none();
    for (const h of hosts) for (const a of all(h)) if (this.unseen.has(attentionKey(h.id, a))) this.clear(h.id, a, out);
    return out;
  }

  private clear(host: string, a: AgentPane, out: AttentionOut): void {
    const k = attentionKey(host, a);
    if (this.unseen.delete(k) || a.state === 'needsYou') out.withdraw.push(k);
    const answered = a.state === 'needsYou' && a.seenAnswers === true;
    if ((a.state === 'done' || a.state === 'failed' || answered) && !a.seen && !this.askedSeen.has(k)) {
      this.askedSeen.add(k);
      out.markSeen.push({ host, session: a.session, paneID: a.paneID });
    }
  }
}

function notice(h: HostAgents, a: AgentPane, title: string, body: string): Notice {
  const place = displayPathForName(a.session) ?? a.session;
  return {
    key: attentionKey(h.id, a), host: h.id, session: a.session, paneID: a.paneID, title, body,
    subtitle: `${[place, ...(a.label === '' ? [] : [a.label])].join(' · ')} — ${h.name}`,
    sound: a.state === 'needsYou',
  };
}

export function defaultAsk(kind: string | null): string {
  switch (kind) {
    case 'permission': return 'Waiting for your approval.';
    case 'question': return 'Waiting for your answer.';
    case 'auth': return 'Waiting for you to sign in.';
    default: return 'Waiting for your input.';
  }
}

export function merge(a: AttentionOut, b: AttentionOut): AttentionOut {
  return { post: [...a.post, ...b.post], withdraw: [...a.withdraw, ...b.withdraw], markSeen: [...a.markSeen, ...b.markSeen] };
}

/** The agents waiting on the person, most urgent first, in sidebar order within that. */
export function waitingOrder<T>(rows: readonly T[], shown: (t: T) => AgentState, waiting: (t: T) => boolean): T[] {
  return rows.map((t, i) => ({ t, i })).filter(({ t }) => waiting(t))
    .sort((x, y) => stateRank[shown(x.t)] - stateRank[shown(y.t)] || x.i - y.i).map(({ t }) => t);
}

/** ⌘J: the most urgent waiting agent; again, the next one. -1 when none waits. */
export function nextJump(keys: readonly string[], last: string | null): number {
  if (keys.length === 0) return -1;
  const i = last === null ? -1 : keys.indexOf(last);
  return i < 0 ? 0 : (i + 1) % keys.length;
}
