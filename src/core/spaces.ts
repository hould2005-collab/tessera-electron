// What the app does with each thing it finds that a build left outside itself
// (docs/ISOLATION.md): a data folder on this Mac, a hold server, a cache, and for the dev
// profile another version's folder on a host. One decision, `verdict`, for every profile.
//
// - Data has a version D and is imported one way: the build's folder is used, the newest older
//   one imported and kept for a rollback, those older than it removed, a newer one never touched.
// - hold's servers outlive the app. Those in the app's window of protocols are used; one
//   outside it is shown as started by an older or a newer Tessera, and can be ended, not opened.
// - The dev profile pays for no compatibility: its folder on hosts carries D too, and a new D
//   ends what the older ones left, their servers included, and removes it. It takes only the
//   hosts of the newest older version (`seededState`).
//
// The rest of this file is the dev profile's: finding and ending what its older versions left
// on a host. As the dev app starts it does so on this Mac (src/host/data-start.ts), and on each
// host as it connects. A version whose app is running (its mac.sock answers) is left alone
// everywhere.
//
// Version 0 is the dev profile from before there were versions: its zellij had no home of its
// own, so it is ended with the host's zellij, and whatever of it zellij keeps in the user's own
// cache (sessions it ended, its login token) stays.

import { asInt, asObject, parseJSON } from './json';
import type { DataStanding } from './data-folders';
import { serverStanding, type HoldWindow } from './hold-window';
import { devProfile, firstNamedDevVersion, type ProfileName } from './profile';
import { shq } from './shell';
import type { SavedState } from './state-file';

// MARK: The decision

export type Found =
  /** A data folder in the profile's support folder: `data-v<n>`, or one an import set aside. */
  | { kind: 'data'; version: number; replaced: boolean; running?: boolean }
  /** A hold server, by the protocol it says it speaks. */
  | { kind: 'server'; protocol: number }
  /** A cache whose form is numbered: `form` is what is there (null: none said), `wanted` the build's. */
  | { kind: 'cache'; form: number | null; wanted: number }
  /** The dev profile's folder of another data version on a host, This Mac included. */
  | { kind: 'hostFolder'; version: number; running?: boolean };

/**
 * - `use`: the build's own.
 * - `import`: the build's data is made from it now; asked again after, it is kept or removed.
 * - `keep`: left as it is, never written.
 * - `remove`: deleted (a cache: emptied).
 * - `older`, `newer`: a server shown as started by an older or a newer Tessera; it can be ended, not opened.
 * - `end`: what runs from it is ended and it is removed (dev only).
 */
export type Verdict = 'use' | 'import' | 'keep' | 'remove' | 'older' | 'newer' | 'end';

/** Where the build stands: its profile, its data version with what `dataStanding` found, and its window of hold's protocols. */
export interface Standing {
  profile: ProfileName;
  data: number;
  standing: DataStanding;
  window: HoldWindow;
}

export function verdict(found: Found, at: Standing): Verdict {
  switch (found.kind) {
    case 'data': {
      // A newer version's is a rolled-back build's future; one set aside at the build's version is the person's to look at.
      if (found.version > at.data) return 'keep';
      if (found.version === at.data) return found.replaced ? 'keep' : 'use';
      const { standing } = at;
      if (!found.replaced && standing.importDue && found.version === standing.source) return 'import';
      if (at.profile === 'dev') return found.running === true ? 'keep' : 'remove';
      if (found.replaced) return standing.newestOlder !== null && found.version < standing.newestOlder ? 'remove' : 'keep';
      // The newest older one is the build before's, whole for a rollback; and the one the build's was made from says when to import again.
      return found.version === standing.newestOlder || found.version === standing.source || found.version === standing.madeFrom ? 'keep' : 'remove';
    }
    case 'server': {
      const s = serverStanding(found.protocol, at.window);
      return s === 'spoken' ? 'use' : s;
    }
    case 'cache': return found.form === found.wanted ? 'use' : 'remove';
    // Only dev names a host's folder with its data version. Never a newer one's, nor one whose app is running.
    case 'hostFolder': return at.profile === 'dev' && found.version < at.data && found.running !== true ? 'end' : found.version === at.data ? 'use' : 'keep';
  }
}

// MARK: The dev profile's older versions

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
