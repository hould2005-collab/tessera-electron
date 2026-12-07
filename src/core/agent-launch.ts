// Starting an agent tab's program on a host (or This Mac): `codex app-server` or `agy acp`,
// speaking JSON-RPC on stdio. One process a host carries every tab of that agent.
//
// The program is the one a pane's shell would run: the interactive shell is asked first (so a
// PATH set only in .zshrc, or an nvm node, counts), then the folders installers use, then
// nvm's newest node. Its folder goes first on PATH, since an npm-installed agent is a node
// script that needs its node beside it. A marker line goes out before the program starts, so nothing a login shell prints reaches
// the JSON stream (json-rpc.ts drops what comes before it).

import type { AgentKind } from './conversation';
import { agents, parseTools, preferredShell, terminalEnvironment, tools, type ToolState } from './host-setup';
import { conversationAgents } from './conversation';
import { keyValues } from './parsing';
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

/** The folders the launch looks in after the shell: only HOME's where `homeAgentsOnly`. */
export const agentPlaces = (h: HostSide): readonly string[] =>
  h.homeAgentsOnly === true ? agentFolders.filter((d) => d.startsWith('"$HOME/')) : agentFolders;

/**
 * sh: sets `c` to where the program named by `$n` is, in `places` or else under nvm's newest
 * node; empty when it is in neither. One text for the launch and for what the menus take as
 * installed (`agentTools`), so the two can't disagree on where an agent may be.
 */
const lookIn = (places: readonly string[]): string => `c=""
for d in ${places.join(' ')}; do
  if [ -f "$d/$n" ] && [ -x "$d/$n" ]; then c="$d/$n"; break; fi
done
if [ -z "$c" ]; then
  c=$(for f in "$HOME"/.nvm/versions/node/v*/bin/"$n"; do if [ -f "$f" ] && [ -x "$f" ]; then printf '%s\\n' "$f"; fi; done \\
    | sed -n 's|^.*/v\\([0-9]*\\)\\.\\([0-9]*\\)\\.\\([0-9]*\\)[^/]*/bin/[^/]*$|\\1 \\2 \\3 &|p' | sort -n -k1,1 -k2,2 -k3,3 | tail -n 1 | cut -d' ' -f4-)
fi
`;

/**
 * Which agents the host has: 0.2's `tools`, byte for byte (what a tab's shell finds, and its
 * installers' folders), then `found_NAME=PATH` for each from where the launch looks after the shell.
 */
export function agentTools(h: HostSide, o: Pick<LaunchOptions, 'places'> = {}): string {
  return `${tools(h)}
for n in ${agents.map((a) => a.command).join(' ')}; do
${lookIn(o.places ?? agentPlaces(h))}  printf 'found_%s=%s\\n' "$n" "$c"
done
`;
}

/** What `agentTools` printed: 0.2's finding, and whether the launch would find each conversation agent. */
export interface AgentTools {
  /** As 0.2 has it (`parseTools`): what New Agent Tab, Install Agent and their words go by. */
  tools: Record<string, ToolState>;
  /**
   * For each agent the app draws conversations with: whether `agentLaunch` would find its
   * program. Only what was reported: an agent not in it is unknown, not missing.
   */
  launches: Record<string, boolean>;
}

/**
 * - No output at all says nothing (the run was cut short): nothing is known of any agent.
 * - The launch takes the path the shell gives (not a function or an alias), else looks in its
 *   folders and under nvm: an agent is launchable by either. With no `found_` line for it and
 *   no path from the shell, it wasn't reported.
 */
export function parseAgentTools(output: string): AgentTools {
  if (output.trim() === '') return { tools: {}, launches: {} };
  const kv = keyValues(output);
  const launches: Record<string, boolean> = {};
  for (const a of conversationAgents) {
    const command = agentPrograms[a].command;
    const found = kv[`found_${command}`];
    if (kv[command]?.startsWith('/') === true) launches[command] = true;
    else if (found !== undefined) launches[command] = found !== '';
  }
  return { tools: parseTools(output), launches };
}

/**
 * Whether a new conversation with the agent is offered on a host: not where the last check
 * reported that the launch would find no program. Unknown (not checked, or cut short) offers it.
 */
export const conversationOffered = (kind: AgentKind, launches: Readonly<Record<string, boolean>> | undefined): boolean =>
  launches?.[agentPrograms[kind].command] !== false;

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
n=${cmd}
${lookIn(o.places ?? agentPlaces(h))}fi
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
