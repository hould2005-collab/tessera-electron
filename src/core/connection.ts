// A host's connection, as a state machine the host's code reports to.
//
// Each connect flow gets a generation number. Only the newest flow may change the state: in
// 0.2 a flow that had been replaced (a reconnect started while it waited on ssh) could still
// fail the host, or make it ready with a dead tunnel.

export type HostState =
  | { kind: 'idle' }
  | { kind: 'connecting'; step: string }
  | { kind: 'ready' }
  | { kind: 'failed'; message: string };

export const isReady = (s: HostState): boolean => s.kind === 'ready';

/** Seconds before the next try after a failure: 1, doubling to 30, back to 1 once ready. */
export const backoff = { first: 1, most: 30 } as const;

export class Connection {
  private current: HostState = { kind: 'idle' };
  private generation = 0;
  private delay: number = backoff.first;

  get state(): HostState { return this.current; }

  /** Starts a flow. The flows before it can no longer change anything. */
  begin(step: string): number {
    this.generation += 1;
    this.current = { kind: 'connecting', step };
    return this.generation;
  }

  /** Whether `flow` is still the newest: a flow checks this after every wait, and stops if not. */
  live(flow: number): boolean { return flow === this.generation; }

  step(flow: number, step: string): boolean {
    if (!this.live(flow)) return false;
    this.current = { kind: 'connecting', step };
    return true;
  }

  ready(flow: number): boolean {
    if (!this.live(flow)) return false;
    this.current = { kind: 'ready' };
    this.delay = backoff.first;
    return true;
  }

  /**
   * The flow failed. Returns how many seconds to wait before `retry`, or null when the flow
   * was replaced (the state is the newer flow's).
   */
  fail(flow: number, message: string): number | null {
    if (!this.live(flow)) return null;
    this.current = { kind: 'failed', message };
    return this.nextDelay();
  }

  /**
   * The connection dropped under a ready host (the master exited): it shows as reconnecting
   * at once. Returns the flow the retry belongs to and its delay.
   */
  lost(step: string): { flow: number; delay: number } {
    const flow = this.begin(step);
    return { flow, delay: this.nextDelay() };
  }

  /**
   * A retry's time has come. It starts a new flow, unless something started one meanwhile
   * (the user, a wake): then it returns null and does nothing.
   */
  retry(after: number, step: string): number | null {
    return this.live(after) ? this.begin(step) : null;
  }

  /** Nothing more for this host (removed, or the app quits): every flow is now stale. */
  stop(): void {
    this.generation += 1;
    this.current = { kind: 'idle' };
  }

  private nextDelay(): number {
    const d = this.delay;
    this.delay = Math.min(this.delay * 2, backoff.most);
    return d;
  }
}

/**
 * What a host does when the Mac wakes or its network changes. 0.2 checked only ready ssh
 * hosts, so a host that had failed waited out its backoff, and This Mac wasn't checked.
 */
export function afterWake(s: HostState): 'check' | 'connect' | 'nothing' {
  switch (s.kind) {
    case 'ready': return 'check';
    case 'failed': return 'connect';
    case 'connecting': case 'idle': return 'nothing';
  }
}

/**
 * The session poll's health: every 4 s a list, every 4th poll also the web server. Two lists
 * missed in a row, or two web checks, reconnect. After a web check misses, the next poll checks
 * again rather than waiting three more.
 *
 * 0.2 kept one count for both, and every poll that didn't ask the web server counted as fine,
 * so a web server that stopped while zellij still listed its sessions was never noticed.
 */
export class PollHealth {
  static readonly everyMs = 4000;
  static readonly webEvery = 4;
  private listMisses = 0;
  private webMisses = 0;
  private tick = 0;

  /** Whether this poll also asks the web server. */
  next(): { checkWeb: boolean } {
    this.tick += 1;
    return { checkWeb: this.webMisses > 0 || this.tick % PollHealth.webEvery === 0 };
  }

  /** Records a poll: the list, and the web check when it asked (else null). True: reconnect. */
  record(listed: boolean, web: boolean | null): boolean {
    this.listMisses = listed ? 0 : this.listMisses + 1;
    if (web !== null) this.webMisses = web ? 0 : this.webMisses + 1;
    return this.listMisses >= 2 || this.webMisses >= 2;
  }
}
