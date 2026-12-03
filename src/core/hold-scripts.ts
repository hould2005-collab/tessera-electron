// The sh scripts that check, write and run hold on a host (M7 step 5): POSIX sh, every value
// through `shq`. What they decide on is in hold.ts.

import { holdVersionLine, type HoldVersion } from './hold';
import { binFolder, preferredShell, terminalEnvironment } from './host-setup';
import type { HostSide } from './profile';
import { shq } from './shell';

export const holdPath = (h: HostSide): string => `${binFolder(h)}/hold`;
/** The sessions' sockets. They stay while sessions run, whether the app is connected or not. */
export const holdFolder = (h: HostSide): string => `${h.folder}/hold`;

/** Sets H to the binary. */
const binary = (h: HostSide): string => `H="$HOME/${holdPath(h)}"`;
/** Sets H to the binary and D to the sockets' folder. */
const places = (h: HostSide): string => `${binary(h)}; D="$HOME/${holdFolder(h)}"\n`;

/** Prints what the host's hold says of itself, or nothing when there is none. Never fails. */
export function holdVersionScript(h: HostSide): string {
  return `${binary(h)}\nif [ -x "$H" ]; then "$H" version 2>/dev/null; fi; true`;
}

/**
 * Writes the binary given on stdin to `bin/hold`: under a name of its own first, its size
 * checked (a transfer cut short), made executable and asked its version (the right system's,
 * and this build), then moved over the old one in one step. Servers already running keep the
 * binary they started from: the file they run is replaced, not written into.
 * The file under its own name is executable in a folder on the sessions' PATH, so it goes
 * however the script ends: dash runs no EXIT trap when a signal ends it, so those are trapped too.
 * Exit 5: couldn't write; 6: what arrived isn't this build's hold.
 */
export function installHoldScript(h: HostSide, size: number, version: HoldVersion): string {
  if (!Number.isSafeInteger(size) || size < 1) throw new Error(`hold's size is ${String(size)}`);
  return `B="$HOME/${binFolder(h)}"
mkdir -p "$B" || { echo "Couldn't create $B" >&2; exit 5; }
t="$B/hold.$$"
trap 'rm -f "$t"' EXIT
trap 'rm -f "$t"; exit 1' HUP INT TERM
cat > "$t" || { echo "Couldn't write $t" >&2; exit 5; }
got=$(wc -c < "$t" | tr -d ' ')
[ "$got" = ${shq(String(size))} ] || { echo "Received $got bytes of hold, not ${String(size)}." >&2; exit 6; }
chmod 755 "$t" || { echo "Couldn't make $t executable" >&2; exit 5; }
said=$("$t" version 2>&1) || { echo "hold doesn't run here: $said" >&2; exit 6; }
[ "$said" = ${shq(holdVersionLine(version))} ] || { echo "hold says $said, not build "${shq(version.build)}"." >&2; exit 6; }
mv -f "$t" "$B/hold" || { echo "Couldn't write $B/hold" >&2; exit 5; }
printf 'installed=%s\\n' "$B/hold"`;
}

/** One line of JSON per session. Ends with 0 when there are none, or no sockets' folder yet. */
export function holdList(h: HostSide): string {
  return `${places(h)}"$H" list -d "$D"`;
}

/** The size a session's first pane starts with: nothing shows it until a terminal attaches and gives its own. */
export const holdFirstSize = { cols: 80, rows: 24 } as const;

/**
 * Starts a session in `absolute`, running the shell zellij's sessions run (`preferredShell`:
 * zsh where the host has it, else the login shell), with the terminal's environment and
 * `tessera` on its PATH. hold refuses a name that already has a live session. Exit 3: no such
 * folder.
 */
export function holdNew(h: HostSide, name: string, absolute: string): string {
  return `${terminalEnvironment(h)}${preferredShell}cd -- ${shq(absolute)} || exit 3
${places(h)}{ mkdir -p "$D" && chmod 700 "$D"; } || { echo "Couldn't create $D" >&2; exit 5; }
"$H" new -d "$D" -n ${shq(name)} -x ${String(holdFirstSize.cols)} -y ${String(holdFirstSize.rows)} -c ${shq(absolute)} -- "\${SH:-\${SHELL:-/bin/sh}}" 2>&1`;
}

/** Ends a session and its programs. Exit 2: nothing answers to that name. */
export function holdKill(h: HostSide, name: string): string {
  return `${places(h)}"$H" kill -d "$D" -n ${shq(name)} 2>&1`;
}

/**
 * Relays frames between its stdin and stdout and the sessions (src/core/hold-link.ts), until
 * its stdin ends. `exec`, so ending the process ends the link, with no shell left between.
 */
export function holdLink(h: HostSide): string {
  return `${places(h)}exec "$H" link -d "$D"`;
}
