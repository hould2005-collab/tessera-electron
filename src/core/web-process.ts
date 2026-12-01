// The zellij web server a host's sessions are reached through, and the environment its zellij
// commands run with.
//
// zellij finds its sessions through variables: ZELLIJ_SOCKET_DIR, else XDG_RUNTIME_DIR or
// TMPDIR, and its data (login tokens) and cache under XDG_DATA_HOME and XDG_CACHE_HOME. The web
// server keeps the ones it was started with. A command over ssh can have others (a login
// shell that sets XDG_RUNTIME_DIR, a server someone started by hand), and then it lists other
// sessions than the web server shows, and its tokens don't sign in. So at connect the app
// reads the server's own values, and every zellij command for that connection runs with them.
import webProcessSh from '../../assets/host/web-process.sh?raw';
import type { CommandResult } from './command-result';
import { keyValues } from './parsing';
import type { Profile } from './profile';
import { shq } from './shell';
import { base64Decode, utf8Decode } from './utf8';

/** The variables that decide where zellij keeps its sockets and data. Nothing else is copied. */
export const webKeys = ['TMPDIR', 'XDG_RUNTIME_DIR', 'ZELLIJ_SOCKET_DIR', 'XDG_CACHE_HOME', 'XDG_DATA_HOME'] as const;

export interface WebProcess {
  pid: number;
  /** It runs with the app's config and the host's zellij version; otherwise it is replaced. */
  canReuse: boolean;
  /** The keys of `webKeys` it has. A key it hasn't is unset for its commands. */
  environment: Readonly<Partial<Record<(typeof webKeys)[number], string>>>;
}

/** The functions `ensureWebServer` uses to find the server's process and read it. */
export const webInspection = `web_keys=${shq(webKeys.join(' '))}\n${webProcessSh}`;

/**
 * What `ensureWebServer` printed: `web_pid`, `web_config` (yes or no) and `web_environment`, the
 * base64 of "environment" and then KEY=value lines. null when any of it is missing or odd: a
 * key outside `webKeys`, one twice, or no environment at all, which is not an empty one.
 */
export function parseWebProcess(output: string): WebProcess | null {
  const kv = keyValues(output);
  const pid = Number(kv.web_pid ?? '');
  if (!/^\d+$/.test(kv.web_pid ?? '') || !(pid > 0)) return null;
  if (kv.web_config !== 'yes' && kv.web_config !== 'no') return null;
  const bytes = base64Decode(kv.web_environment ?? '');
  if (bytes === null) return null;
  const lines = utf8Decode(bytes).split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== 'environment') return null;
  const environment: Partial<Record<(typeof webKeys)[number], string>> = {};
  for (const line of lines.slice(1)) {
    const eq = line.indexOf('=');
    const key = webKeys.find((k) => k === line.slice(0, eq));
    if (eq < 0 || key === undefined || key in environment) return null;
    environment[key] = line.slice(eq + 1);
  }
  return { pid, canReuse: kv.web_config === 'yes', environment };
}

/** Sets each of `webKeys` as the server has it, and unsets the ones it hasn't. */
export function webEnvironment(p: WebProcess): string {
  return webKeys.map((k) => {
    const v = p.environment[k];
    return v === undefined ? `unset ${k}` : `export ${k}=${shq(v)}`;
  }).join('\n') + '\n';
}

export const webChangedStatus = 125;
export const webChangedMessage = 'The zellij web server changed. Reconnecting.';

/** Ends a script with `webChangedStatus` when the server it was meant for has gone. */
export function webCheck(p: WebProcess): string {
  return `kill -0 ${String(p.pid)} 2>/dev/null || { echo ${shq(webChangedMessage)} >&2; exit ${String(webChangedStatus)}; }\n`;
}

/** What goes in front of a zellij command for this connection. */
export function webPrelude(p: WebProcess): string {
  return webCheck(p) + webEnvironment(p);
}

/** The command ended because the web server it was meant for has gone. */
export function webChanged(r: CommandResult): boolean {
  return r.status === webChangedStatus && r.stderr.includes(webChangedMessage);
}

/**
 * Whether the app may use, or stop, the server found on the profile's port. A profile with a
 * socket folder of its own (dev, test) keeps away from the user's sessions and web server
 * only while its zellij uses that folder, so a server in another one is refused, not
 * followed. The standard profile follows whatever server is there, as 0.2 does.
 */
export function webProblem(p: WebProcess, profile: Profile, local: boolean, port: number): string | null {
  const dir = p.environment.ZELLIJ_SOCKET_DIR;
  const ok = local
    ? profile.zellijSocketDir === null || dir === profile.zellijSocketDir
    : profile.hostZellijSocketDir === null || (dir !== undefined && new RegExp(`^/tmp/${escape(profile.hostZellijSocketDir)}-\\d+$`).test(dir));
  return ok ? null : `Port ${String(port)} has another zellij's web server (its sockets are in ${dir ?? "zellij's own folder"}).`;
}

function escape(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
