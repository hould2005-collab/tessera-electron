// Starting an agent tab's program on a host (or This Mac): `codex app-server` or `agy acp`,
// speaking JSON-RPC on stdio. One process a host carries every tab of that agent.
//
// The program is the one a pane's shell would run: the interactive shell is asked first (so a
// PATH set only in .zshrc, or an nvm node, counts), then the folders installers use, then
// nvm's newest node. Its folder goes first on PATH, since an npm-installed agent is a node
// script that needs its node beside it. A marker line goes out before the program starts, so nothing a login shell prints reaches
// the JSON stream (json-rpc.ts drops what comes before it).

import type { AgentKind } from './conversation';
import { preferredShell, terminalEnvironment } from './host-setup';
import type { HostSide } from './profile';

export const agentReady = 'TESSERA-AGENT-READY';
/** Printed, with exit 127, when the program isn't found. */
export const agentMissing = 'TESSERA-AGENT-MISSING';
export const agentMissingStatus = 127;

export const agentPrograms: Readonly<Record<AgentKind, { command: string; args: string; install: string }>> = {
  codex: { command: 'codex', args: 'app-server', install: 'Codex' },
  agy: { command: 'agy', args: 'acp', install: 'Antigravity' },
};

/** Where installers put agents, after what the shell finds; Codex.app's own last, on a Mac. */
export const agentFolders: readonly string[] = [
  '"$HOME/.local/bin"', '"$HOME/.npm-global/bin"', '"$HOME/.bun/bin"', '"$HOME/.volta/bin"',
  '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/Applications/Codex.app/Contents/Resources',
];

export interface LaunchOptions {
  /** The folders to look in after the shell, as sh words; tests give their own. */
  places?: readonly string[];
  /** How long the interactive shell may take to say where the program is, in seconds. */
  shellSeconds?: number;
}

/**
 * The interactive shell is asked in the background, its answer kept in a file, and ended, with
 * what its rc file runs (`pkill -P`, where there is one), if it hasn't answered in time: an rc
 * file that waits (on the network, on a prompt) or leaves something holding its output must
 * not keep a tab from starting, nor an ssh session.
 */
export function agentLaunch(h: HostSide, kind: AgentKind, o: LaunchOptions = {}): string {
  const p = agentPrograms[kind];
  const cmd = p.command;
  const tenths = String(Math.round((o.shellSeconds ?? 10) * 10));
  return `${terminalEnvironment(h)}${preferredShell}cd "$HOME" 2>/dev/null || true
# In a subshell of its own, whose stderr goes nowhere: the shell's notes on the jobs it ends.
# Ended itself (a tab closed while it asks), it ends the shell and what it runs, and the file.
c=$( (
  t=$(mktemp) || exit 0
  s=""
  zm_end() { if [ -n "$s" ]; then kill -STOP "$s"; pkill -9 -P "$s"; kill -9 "$s"; fi 2>/dev/null; }
  trap 'zm_end; rm -f "$t"; exit 1' HUP INT TERM
  "\${SH:-\${SHELL:-sh}}" -ic 'printf "\\n__ZM__%s\\n" "$(command -v ${cmd} 2>/dev/null)"' </dev/null >"$t" 2>/dev/null &
  s=$!
  ( trap - HUP INT TERM
    n=0
    while [ "$n" -lt ${tenths} ] && kill -0 "$s" 2>/dev/null; do
      if sleep 0.1 2>/dev/null; then n=$((n + 1)); else sleep 1; n=$((n + 10)); fi
    done
    if kill -0 "$s" 2>/dev/null; then zm_end; fi ) </dev/null >/dev/null 2>&1 &
  w=$!
  wait "$s"
  kill "$w"
  sed -n 's/^__ZM__//p' "$t" | tail -n 1
  rm -f "$t"
) 2>/dev/null)
case "$c" in /*) ;; *) c="" ;; esac
if [ -n "$c" ] && { [ ! -f "$c" ] || [ ! -x "$c" ]; }; then c=""; fi
if [ -z "$c" ]; then
  for d in ${(o.places ?? agentFolders).join(' ')}; do
    if [ -f "$d/${cmd}" ] && [ -x "$d/${cmd}" ]; then c="$d/${cmd}"; break; fi
  done
fi
if [ -z "$c" ]; then
  c=$(for f in "$HOME"/.nvm/versions/node/v*/bin/${cmd}; do if [ -f "$f" ] && [ -x "$f" ]; then printf '%s\\n' "$f"; fi; done \\
    | sed -n 's|^.*/v\\([0-9]*\\)\\.\\([0-9]*\\)\\.\\([0-9]*\\)[^/]*/bin/[^/]*$|\\1 \\2 \\3 &|p' | sort -n -k1,1 -k2,2 -k3,3 | tail -n 1 | cut -d' ' -f4-)
fi
if [ -z "$c" ]; then printf '%s\\n' ${agentMissing}; exit ${String(agentMissingStatus)}; fi
d=\${c%/*}
PATH="\${d:-/}:$PATH"; export PATH
printf '%s %s\\n' ${agentReady} "$c"
exec "$c" ${p.args}
`;
}

/** The message for a host where the agent isn't found. */
export function agentMissingMessage(kind: AgentKind, place: string): string {
  const p = agentPrograms[kind];
  return `${p.install} (${p.command}) isn't installed on ${place}. Install it from the Host menu, then try again.`;
}

/** The version in `initialize`'s user agent ("tessera/0.136.0-alpha.2 (Mac OS …)"), or null. */
export function codexVersionOf(userAgent: string): string | null {
  const m = /^[^/\s]+\/(\d+\.\d+\.\d+[^\s]*)/.exec(userAgent);
  return m?.[1] ?? null;
}
