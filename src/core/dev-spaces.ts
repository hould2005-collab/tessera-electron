// The dev profile's older data versions (`devDataVersion`, profile.ts). As it starts, the dev
// app takes its hosts from the newest older version's state.json and removes the older versions'
// folders on this Mac; as it connects to a host, it ends what they left running there (hold's
// sessions, zellij's sessions and web server) and removes their folders. A version whose app is
// running (its mac.sock answers) is left alone everywhere.
//
// Version 0 is the dev profile from before there were versions: its zellij had no home of its
// own, so it is ended with the host's zellij, and whatever of it zellij keeps in the user's own
// cache (sessions it ended, its login token) stays.

import { asInt, asObject, parseJSON } from './json';
import { devProfile, firstNamedDevVersion } from './profile';
import { shq } from './shell';
import type { SavedState } from './state-file';

/**
 * The data versions below `current` that kept folders of their own in Application Support
 * (those before `firstNamedDevVersion`), among the names there, oldest first.
 */
export function olderDevVersions(names: readonly string[], current: number): number[] {
  const found = new Set<number>();
  for (const name of names) {
    if (name === 'ZellijManager-dev') found.add(0);
    const m = /^ZellijManager-dev-([1-9][0-9]*)$/.exec(name);
    if (m !== null && Number(m[1]) < firstNamedDevVersion) found.add(Number(m[1]));
  }
  return [...found].filter((v) => v < current).sort((a, b) => a - b);
}

/**
 * A new version's state: the hosts of the newest older one, and nothing else of it. Each host's
 * login token was made by the older version's zellij, so the new one has none to revoke.
 */
export function seededState(older: SavedState): SavedState {
  return { hosts: older.hosts.map((h) => ({ ...h, tokenName: null })), folders: {} };
}

/** Where a version's things are on a host: its folder, and its zellij socket folder as an sh word. */
interface Place {
  folder: string;
  sockets: string;
}

/** `local`: This Mac, whose socket folders are in its temp folder; otherwise an ssh host's, in /tmp, per user. */
function place(version: number, local: { tmp: string } | null): Place {
  const p = devProfile('', local?.tmp ?? '/tmp', version);
  if (!/^[A-Za-z0-9._/-]+$/.test(p.hostFolder) || !/^[A-Za-z0-9._-]+$/.test(p.hostZellijSocketDir ?? '')) throw new Error(`dev version ${String(version)} needs quoting`);
  return { folder: p.hostFolder, sockets: local === null ? `"/tmp/${p.hostZellijSocketDir ?? ''}-$(id -u)"` : shq(p.zellijSocketDir ?? '') };
}

/**
 * Prints `older=N` for each older version that has a folder here and isn't in `keep`, then
 * `hold N` and each line of its `hold list`, from its own binary: it speaks that version's
 * protocol. A version is looked for under the name it had: 0.2's before
 * `firstNamedDevVersion`, Tessera's own from it on.
 */
export function olderSpacesScript(current: number, keep: readonly number[]): string {
  const old = place(0, null).folder, named = place(firstNamedDevVersion, null).folder.replace(/-[0-9]+$/, '');
  // The kept versions as a word with a space on each side, so `case` finds " N " in it.
  return `keep=' ${keep.map(String).join(' ')} '
for d in "$HOME/${old}" "$HOME/${old}"-* "$HOME/${named}"-*; do
  [ -d "$d" ] || continue
  b=\${d##*/}
  v=\${b##*-dev}
  v=\${v#-}
  case "$v" in '') v=0 ;; *[!0-9]*|0*) continue ;; esac
  case "$b" in
    ${named.slice(named.lastIndexOf('/') + 1)}-*) [ "$v" -ge ${String(firstNamedDevVersion)} ] || continue ;;
    *) [ "$v" -lt ${String(firstNamedDevVersion)} ] || continue ;;
  esac
  [ "$v" -lt ${String(current)} ] || continue
  case "$keep" in *" $v "*) continue ;; esac
  printf 'older=%s\\n' "$v"
  if [ -x "$d/bin/hold" ] && [ -d "$d/hold" ]; then "$d/bin/hold" list -d "$d/hold" 2>/dev/null | sed "s/^/hold $v /"; fi
done
true`;
}

export interface OlderSpace {
  version: number;
  /** Its hold servers' process ids: SIGTERM ends one and hangs up its programs. */
  holdServers: number[];
}

/** What `olderSpacesScript` printed. A server that didn't answer has no pid, and is left. */
export function parseOlderSpaces(output: string): OlderSpace[] {
  const spaces = new Map<number, number[]>();
  for (const line of output.split('\n')) {
    const older = /^older=([0-9]+)$/.exec(line);
    if (older !== null) { spaces.set(Number(older[1]), []); continue; }
    const held = /^hold ([0-9]+) (.*)$/.exec(line);
    const servers = held === null ? undefined : spaces.get(Number(held[1]));
    if (held === null || servers === undefined) continue;
    const pid = asInt(asObject(parseJSON(held[2] ?? ''))?.pid);
    if (pid !== null && pid > 1) servers.push(pid);
  }
  return [...spaces].map(([version, holdServers]) => ({ version, holdServers }));
}

/**
 * Ends what each older version left here and removes its folders: its hold servers; its zellij
 * sessions and web server, with its own `bin/zellij` (else `zellij`, the host's); then its
 * folder and its socket folder. The web server is waited for, so the new version's can take
 * the port. Prints `removed=N` for each.
 */
export function cleanSpacesScript(spaces: readonly OlderSpace[], zellij: string | null, local: { tmp: string } | null): string {
  const find = zellij === null || zellij === '' ? 'Z=$(command -v zellij 2>/dev/null)' : `Z=${shq(zellij)}`;
  const each = spaces.map((s) => {
    const p = place(s.version, local);
    return `${s.holdServers.length === 0 ? '' : `kill -TERM ${s.holdServers.map(String).join(' ')} 2>/dev/null\n`}d="$HOME/${p.folder}"; s=${p.sockets}
if [ -d "$s" ]; then
  z=$Z
  if [ -x "$d/bin/zellij" ]; then z="$d/bin/zellij"; fi
  if [ -n "$z" ]; then
    ZELLIJ_SOCKET_DIR=$s "$z" kill-all-sessions --yes >/dev/null 2>&1
    if [ -f "$d/config.kdl" ]; then
      ZELLIJ_SOCKET_DIR=$s "$z" --config "$d/config.kdl" web --stop >/dev/null 2>&1
      i=0
      while [ "$i" -lt 20 ] && ZELLIJ_SOCKET_DIR=$s "$z" --config "$d/config.kdl" web --status --timeout 1 2>&1 | grep -q 'Web server online'; do
        sleep 0.25
        i=$((i+1))
      done
    fi
  fi
  rm -rf "$s"
fi
rm -rf "$d"
printf 'removed=%s\\n' ${String(s.version)}
`;
  });
  return `${find}\n${each.join('')}true`;
}

/** The versions `cleanSpacesScript` said it removed. */
export const removedVersions = (output: string): number[] =>
  output.split('\n').map((l) => /^removed=([0-9]+)$/.exec(l)?.[1]).filter((v): v is string => v !== undefined).map(Number);
