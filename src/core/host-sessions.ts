// Decisions about a host's sessions and the agents in them: which sessions the agent poll
// asks, whether it runs at all, counting a session's clients, and the commands that attach a
// zellij client (the hidden one, and the one "Open in Terminal" types).

import { version } from './parsing';
import { shq } from './shell';
import { lines } from './text';

/** The agent poll: every 2 s for sessions with an agent, every 10 s for the others. */
export const agentPoll = { everyMs: 2000, othersEvery: 5 } as const;

/**
 * Whether this zellij can be asked for agents (`list-panes --json`, zellij 0.46). 0.2 asked
 * anyway and stopped for good after three answers it couldn't read, which an empty or slow
 * answer from a 0.46 could cause too. Now an older zellij is never asked, and a newer one
 * always is.
 */
export function agentPollSupported(zellijVersion: string): boolean {
  const v = version(zellijVersion);
  return v !== null && (v[0] > 0 || v[1] >= 46);
}

/** The running sessions this poll asks. */
export function agentsDue(tick: number, running: readonly string[], hasAgents: (session: string) => boolean): string[] {
  return running.filter((s) => tick % agentPoll.othersEvery === 0 || hasAgents(s));
}

/** How many clients `action list-clients` lists: a header line, then one line each. */
export function clientCount(output: string): number {
  return Math.max(0, lines(output).filter((l) => l !== '').length - 1);
}

/**
 * The command an ssh host runs for the hidden client. ssh hands it to the user's login shell,
 * which may be fish, so a socket folder of the profile's own goes through `sh -c`. Without one
 * it is 0.2's.
 */
export function hiddenClientCommand(z: string, session: string, prelude: string): string {
  const attach = zellijAttach(z, session);
  return prelude === '' ? attach : `exec sh -c ${shq(prelude + attach)}`;
}

/** `zellij attach`, in place of the shell running it. */
export function zellijAttach(z: string, session: string): string {
  return `exec ${shq(z)} attach ${shq(session)}`;
}

export interface AttachPlace {
  local: boolean;
  /** The zellij the app found there ('' when it found none). */
  zellijPath: string;
  target: string;
  /** This Mac's ZELLIJ_SOCKET_DIR for the profile (null: zellij's own). */
  socketDir: string | null;
  /** `hostZellijEnvironment` for an ssh host ('' for zellij's own). */
  prelude: string;
  /**
   * The web server's environment (`webEnvironment`) once connected: then it decides where
   * zellij looks, and the attach goes through `sh -c` with it. '' before.
   */
  environment?: string;
}

/**
 * What to type in a terminal on this Mac to attach to a session. A zellij in the usual places on
 * this Mac is called by name.
 */
export function attachCommand(p: AttachPlace, session: string): string {
  const dir = p.zellijPath.slice(0, Math.max(0, p.zellijPath.lastIndexOf('/')));
  const byName = p.zellijPath === '' || (p.local && ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].includes(dir));
  const attach = `${byName ? 'zellij' : shq(p.zellijPath)} attach ${shq(session)}`;
  if (p.environment !== undefined && p.environment !== '') {
    const inner = `sh -c ${shq(`${p.environment}exec ${attach}`)}`;
    return p.local ? inner : `ssh -t ${shq(p.target)} ${shq(inner)}`;
  }
  if (p.local) return p.socketDir === null ? attach : `ZELLIJ_SOCKET_DIR=${shq(p.socketDir)} ${attach}`;
  const remote = p.prelude === '' ? attach : `sh -c ${shq(`${p.prelude}exec ${attach}`)}`;
  return `ssh -t ${shq(p.target)} ${shq(remote)}`;
}

export const attachProblems = {
  prepare: (e: string): string => `Couldn't prepare a terminal window: ${e}`,
  noApp: 'No app on this Mac opens .command files.',
} as const;

/**
 * The `.command` file "Open in Terminal" opens: a note on which keys share the session, then
 * the attach. It removes itself as it starts.
 */
export function attachScript(shownName: string, hostName: string, command: string): string {
  return `#!/bin/sh
rm -f "$0"
printf '\\n  Attaching to %s on %s.\\n\\n' ${shq(shownName)} ${shq(hostName)}
printf '  To show it in Tessera: press Ctrl o, then s, then Space.\\n'
printf '  Ctrl o, then d detaches again and leaves it running.\\n\\n'
printf '  Press Return to attach. '
read _
exec ${command}
`;
}
