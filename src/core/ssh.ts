// Every ssh Tessera runs is built here, so each gets the same options: the master, its `-O`
// controls, the shell channels, direct runs, transfers, watches, the hidden client, and the
// runs with no master (Add Host's check, installs).
//
// Agent and X11 forwarding are always off. With `ForwardAgent yes` in the user's ssh config, a
// program in a pane on a host could use this Mac's keys to reach other machines, which would
// undo `tessera`'s isolation (ARCHITECTURE.md).

import { version } from './parsing';
import { shq } from './shell';
import { lines } from './text';

export interface SSHSetup {
  /** The host as typed: an alias from ~/.ssh/config, or user@host. */
  target: string;
  /** The master's socket (`controlPath` in socket-paths.ts). */
  controlPath: string;
  /**
   * The test profile's own ssh files, so a test never reads the user's ~/.ssh (OpenSSH finds
   * it from the password database, not $HOME). null in the other profiles.
   */
  isolated: {
    config: string; knownHosts: string; identity: string;
    /**
     * An ssh agent of the test's own, used in place of none: the isolation test gives one to a
     * config that forwards it, to show the app's ForwardAgent=no is what stops it.
     */
    agent?: string;
  } | null;
}

export type SSHRun =
  /** The connection itself, carrying everything below. */
  | { kind: 'master' }
  | { kind: 'control'; op: 'check' | 'exit' }
  /** `-L 127.0.0.1:port:127.0.0.1:port`, or `-R remote.sock:local.sock`. */
  | { kind: 'forward'; op: 'forward' | 'cancel'; direction: 'L' | 'R'; spec: string }
  /** A script in an ssh session on the master: channels, direct runs, transfers, watches. */
  | { kind: 'script'; script: string }
  /** A zellij client in a pty of the host's: the hidden client. */
  | { kind: 'client'; command: string }
  /** A script over a connection of its own: Add Host's check, and installs, which outlive a reconnect. */
  | { kind: 'once'; script: string };

const common = [
  '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
  '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
];

function own(s: SSHSetup): string[] {
  const i = s.isolated;
  if (i === null) return [];
  return ['-F', i.config, '-o', `UserKnownHostsFile=${i.knownHosts}`, '-o', 'IdentitiesOnly=yes', '-i', i.identity, '-o', `IdentityAgent=${i.agent ?? 'none'}`];
}

/**
 * A run on the master never makes a connection of its own.
 * - ControlMaster=no: with `ControlMaster auto` in the user's config, a run that found no master
 *   would become one itself, and outlive the app's.
 * - ProxyCommand=/usr/bin/false: when the master is gone, or sshd refuses one more session on
 *   its connection (MaxSessions), ssh quietly opens a new connection and runs the command there
 *   (TESTING.md). That would log in again behind the user's back, and on a host that asks for
 *   more than a key it fails as if the host were down. With no way to connect, the run fails
 *   instead, and nothing ran.
 */
const onlyViaMaster = ['-o', 'ControlMaster=no', '-o', 'ProxyCommand=/usr/bin/false'];

/** The arguments for `/usr/bin/ssh`. */
export function sshArgs(s: SSHSetup, r: SSHRun): string[] {
  const base = [...own(s), ...common];
  if (r.kind === 'once') return [...base, '-T', s.target, `sh -c ${shq(r.script)}`];
  const viaMaster = [...base, '-S', s.controlPath];
  switch (r.kind) {
    case 'master':
      return [...viaMaster, '-N', '-M', '-o', 'ControlPersist=no', '-o', 'ExitOnForwardFailure=yes', s.target];
    case 'control':
      return [...viaMaster, '-O', r.op, s.target];
    case 'forward':
      return [...viaMaster, '-O', r.op, `-${r.direction}`, r.spec, s.target];
    case 'script':
      return [...viaMaster, ...onlyViaMaster, '-T', s.target, `sh -c ${shq(r.script)}`];
    case 'client':
      return [...viaMaster, ...onlyViaMaster, '-tt', s.target, r.command];
  }
}

/** What to tell the user when the master didn't come up, from its stderr. */
export function explainSSHFailure(log: string, target: string): string {
  const l = log.toLowerCase();
  const lastLine = lines(log).at(-1) ?? '';
  if (l.includes('host key verification failed') || l.includes('no matching host key')) {
    return `The host key of ${target} is not trusted yet. Run \`ssh ${target}\` once in a terminal to accept it.`;
  }
  if (l.includes('permission denied')) {
    return `${target} refused key-based login. This app signs in with your ssh keys or agent only.`;
  }
  if (l.includes('could not resolve hostname')) {
    return `Unknown host ${target}. Use an alias from ~/.ssh/config or user@host.`;
  }
  if (l.includes('timed out') || l.includes('no route') || l.includes('connection refused') || l.includes('network is unreachable')) {
    return `Cannot reach ${target}: ${lastLine}`;
  }
  return lastLine === '' ? `ssh could not connect to ${target}.` : `ssh: ${lastLine}`;
}

/**
 * Whether a tunnel's first request failed because the host refused the forward. ssh's
 * `-O forward` still exits 0 then (docs/TESTING.md, step 0); only the master's stderr says
 * so. `log` is what the master wrote since the forward was opened.
 */
export function forwardRefused(log: string): boolean {
  return /open failed: administratively prohibited/i.test(log);
}

export function forwardRefusedMessage(place: string): string {
  return `${place} doesn't allow ssh port forwarding, which Tessera needs for the terminal. `
    + 'On the host, set AllowTcpForwarding yes in /etc/ssh/sshd_config and restart sshd.';
}

/** Why the zellij a probe found can't be used, or null when it can. */
export function zellijProblem(kv: Readonly<Record<string, string>>, place: string): string | null {
  const z = kv.zellij;
  if (z === undefined || z === '') return `zellij isn't installed on ${place}.`;
  const v = version(kv.version ?? '');
  if (v === null || (v[0] === 0 && v[1] < 43)) {
    const found = v === null ? 'The zellij' : `zellij ${v.join('.')}`;
    return `${found} on ${place} is too old for the web client; it needs 0.43 or newer.`;
  }
  if (kv.web !== 'yes') return `The zellij on ${place} was built without web server support.`;
  return null;
}

/**
 * sshd allows 10 sessions per connection unless the host sets MaxSessions lower. Everything
 * that runs on the master takes one while it runs: the channels, direct runs, transfers, the
 * hidden client, watches, each agent's program (one a kind: `codex app-server`, `agy acp`),
 * and hold's link (one a host: `hold link`, which carries every hold session's panes). The app
 * keeps under the limit so a request waits for a free one rather than being refused.
 */
export const sessionLimits = { total: 10, channels: 3, watches: 3, agents: 2, holders: 1 } as const;

export type SessionUse = 'channel' | 'direct' | 'transfer' | 'client' | 'watch' | 'agent' | 'holder';

/** The sessions one master carries, counted as they open and close. */
export class SessionBudget {
  private readonly open = new Map<SessionUse, number>();
  constructor(private total: number = sessionLimits.total) {}

  get limit(): number { return this.total; }

  /**
   * sshd refused a session while `inUse` were open, the refused one among them: the host's
   * MaxSessions is lower than 10. From now on the rest wait for a free one instead.
   */
  refusedAt(inUse: number): void {
    this.total = Math.max(1, Math.min(this.total, inUse - 1));
  }

  inUse(use?: SessionUse): number {
    if (use) return this.open.get(use) ?? 0;
    let n = 0;
    for (const v of this.open.values()) n += v;
    return n;
  }

  /**
   * How many agents may hold a session: they and hold's link keep theirs for as long as they
   * run, so together they always leave one for the rest.
   */
  private agentRoom(): number {
    return Math.min(sessionLimits.agents, Math.max(0, this.total - 1 - this.inUse('holder')));
  }

  /**
   * Whether one more may open now. A watch, an agent or hold's link past its own limit is
   * refused for good ('limit'); anything else waits for a free session ('wait').
   */
  check(use: SessionUse): 'ok' | 'wait' | 'limit' {
    if (use === 'watch' && this.inUse('watch') >= sessionLimits.watches) return 'limit';
    // An agent keeps its session as long as its tabs are open, so it always leaves one for the rest.
    if (use === 'agent' && this.inUse('agent') >= this.agentRoom()) return 'limit';
    // The link is kept as long as the host is connected: one, and none on a host with a single
    // session. It comes before the agents: on a host with few, they give way to it (`agentsOver`).
    if (use === 'holder' && (this.inUse('holder') >= sessionLimits.holders || this.total < 2)) return 'limit';
    // Channels keep their sessions while idle, so on a host with few they leave one for the rest.
    if (use === 'channel' && this.inUse('channel') >= Math.min(sessionLimits.channels, Math.max(1, this.total - 1))) return 'limit';
    return this.inUse() < this.total ? 'ok' : 'wait';
  }

  /**
   * How many agents hold sessions past what is left for them, after a refusal lowered the total
   * or hold's link took one (they always leave one for the rest): the newest of them give way.
   */
  agentsOver(): number {
    return Math.max(0, this.inUse('agent') - this.agentRoom());
  }

  take(use: SessionUse): boolean {
    if (this.check(use) !== 'ok') return false;
    this.open.set(use, this.inUse(use) + 1);
    return true;
  }

  release(use: SessionUse): void {
    const n = this.inUse(use);
    if (n > 0) this.open.set(use, n - 1);
  }
}
