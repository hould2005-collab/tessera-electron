// The unix sockets a profile uses, and how long each path may be. A path over its limit fails
// without saying why: ssh's master doesn't start, and zellij's `web --stop` prints that it
// stopped and leaves the server running (docs/TESTING.md). So every profile is checked here.

import { via } from './cli';
import type { Profile } from './profile';
import { utf8Encode } from './utf8';

/** macOS's sun_path is 104 bytes, its NUL included. Linux allows 107; hosts get the smaller. */
export const sunPathMax = 103;
/** OpenSSH's master binds at the control path plus "." and 16 random characters, then renames it. */
export const sshBindExtra = 17;
/** `zellij web --stop` does nothing once `web_server_bus`'s path is longer (measured, docs/TESTING.md). */
export const webServerBusMax = 98;

export interface SocketBudget {
  what: string;
  /** The path; for session sockets, the folder their names go in, with its slash. */
  path: string;
  /** The most bytes the path may have. */
  limit: number;
  /** The limit less the path's length. For session sockets: how long a name may be. */
  room: number;
}

const budget = (what: string, path: string, limit: number): SocketBudget =>
  ({ what, path, limit, room: limit - utf8Encode(path).length });

/** The ssh master's socket for a host. Its own folder per profile, so 0.2's master is never shared. */
export function controlPath(p: Profile, hostID: string): string {
  return `${p.folders.temp}/ssh/${via(hostID)}`;
}

/**
 * The socket on this Mac a host's `tessera` reaches, forwarded from the host. One per host, so
 * the app knows the caller by the socket, not by what it says. In a folder of its own: the
 * Mac's `tessera` looks only in `sockets/`, so it never posts through a host's.
 */
export function callerSocket(p: Profile, home: string, hostID: string): string {
  return `${home}/${p.hostFolder}/sockets/hosts/${via(hostID)}.sock`;
}

/** zellij's socket folder on this Mac: the profile's, or zellij's own (`$TMPDIR/zellij-<uid>`). */
export function zellijSocketFolder(p: Profile, tmp: string, uid: number): string {
  return p.zellijSocketDir ?? `${tmp.replace(/\/+$/, '')}/zellij-${String(uid)}`;
}

/** Every socket the profile uses on this Mac, for a host id as long as any (a UUID). */
export function macSocketBudgets(p: Profile, mac: { home: string; tmp: string; uid: number }): SocketBudget[] {
  const id = '00000000-0000-0000-0000-000000000000';
  const zellij = `${zellijSocketFolder(p, mac.tmp, mac.uid)}/contract_version_1`;
  return [
    budget('mac.sock', `${mac.home}/${p.hostFolder}/sockets/mac.sock`, sunPathMax),
    budget("a host's socket", callerSocket(p, mac.home, id), sunPathMax),
    budget('the ssh master', controlPath(p, id), sunPathMax - sshBindExtra),
    budget("zellij's web_server_bus", `${zellij}/web_server_bus`, webServerBusMax),
    budget("zellij's sessions", `${zellij}/`, sunPathMax),
  ];
}
