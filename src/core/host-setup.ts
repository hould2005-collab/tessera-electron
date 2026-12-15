// What every host gets from the app, so they all behave the same:
//  - one zellij config, written by the app to <host folder>/config.kdl on every connect and
//    used for its web server and every session it starts;
//  - zsh in those sessions whenever the host has it;
//  - installers the user runs by hand: zellij itself (needed to connect), and the agents.
// The fixed texts are files in assets/host. For the standard profile every script is 0.2's,
// byte for byte (test/oracle).
import configKdl from '../../assets/host/config.kdl?raw';
import loginProxySh from '../../assets/host/login-proxy.sh?raw';
import preferredShellSh from '../../assets/host/preferred-shell.sh?raw';
import tesseraSh from '../../assets/host/tessera.sh?raw';
import type { HostSide } from './profile';
import { keyValues } from './parsing';
import { shq } from './shell';
import { graphemes } from './text';

/** The zellij the app installs, and that its web client shims were checked against. */
export const zellijVersion = '0.46.1';

/** The same on every host. A `default_shell` line is added where zsh exists. */
export const standardConfig: string = configKdl;

const switchedThemes = `// Night and Day: the app switches each session it shows between these (View ▸ Appearance).
// Until it does, zellij draws the dark one.
theme_dark "dracula-velvet"
theme_light "alucard-velvet"
`;

/**
 * For a zellij older than the one the app installs: Night only, with 0.2's line. zellij took
 * theme_dark and theme_light from 0.44.2, and the switching was checked on 0.46.1 only; the
 * app connects to 0.43 and up.
 */
export const nightOnlyConfig: string = standardConfig.replace(switchedThemes, `// Night only: this host's zellij is older than the one that switches to Day.
theme "dracula-velvet"
`);

export const configFile = (h: HostSide): string => `${h.folder}/config.kdl`;
export const binFolder = (h: HostSide): string => `${h.folder}/bin`;
/**
 * Where `tessera` finds the app: "mac.sock" on this Mac (the app's own), and on a host over ssh
 * one per host entry ("<via>.sock"), forwarded to it. A home folder shared by several hosts
 * (NFS) has one for each; only the one on the same machine answers.
 */
export const socketFolder = (h: HostSide): string => `${h.folder}/sockets`;

export function socketPath(h: HostSide, home: string, via: string): string {
  return `${home}/${socketFolder(h)}/${via}.sock`;
}

/** The config a profile writes: the standard one (or Night only), plus its own web port where it has one. */
export function configText(h: HostSide): string {
  const config = h.nightOnly === true ? nightOnlyConfig : standardConfig;
  if (h.webPort === null) return config;
  return `${config}\n\n// This build's own web server, apart from the released app's.\nweb_server_port ${String(h.webPort)}`;
}

/**
 * Sets SH to the shell sessions run: the login shell if it is zsh, else any zsh on the host,
 * else nothing (zellij then starts $SHELL). SHELL is exported to match, so programs in the
 * panes (and installers picking a profile) see zsh too.
 */
export const preferredShell: string = preferredShellSh;

// zellij in a home of its own (`zellijHome`) starts its panes in bin/shell, which gives them
// the real HOME back. config.kdl's `env` can't: zellij applies it to its own server as well,
// which then keeps its sessions in the real HOME's cache.
const paneShellCheck = `case "$HOME" in *[\\"\\\\]*) echo "config.kdl can't hold a home folder with a quote or a backslash in its path." >&2; exit 5 ;; esac
`;
const paneShellLine = (h: HostSide): string =>
  `  printf '\\n// zellij has a home of its own (bin/zellij); its panes start in bin/shell, which gives them yours.\\ndefault_shell "%s"\\n' "$HOME/${paneShell(h)}"
`;

/**
 * Writes the config (needs SH from `preferredShell`) and sets C to its path. The file is
 * replaced only when it differs: sessions reload their config when it changes.
 */
export function writeConfig(h: HostSide): string {
  return `C="$HOME/${configFile(h)}"
mkdir -p "$HOME/${h.folder}" || { echo "Couldn't create ~/${h.folder}" >&2; exit 5; }
${h.zellijHome === true ? paneShellCheck : ''}{
cat <<'ZM_CONFIG_END'
${configText(h)}
ZM_CONFIG_END
  printf '\\n// Written by %s.\\n' ${shq(h.writtenBy)}
${h.zellijHome === true ? paneShellLine(h) : `  if [ -n "$SH" ]; then printf '\\n// This host has zsh, so panes start in it.\\ndefault_shell "%s"\\n' "$SH"; fi
`}} > "$C.$$" || { echo "Couldn't write $C" >&2; exit 5; }
if cmp -s "$C.$$" "$C" 2>/dev/null; then rm -f "$C.$$"; else mv -f "$C.$$" "$C" || exit 5; fi
`;
}

/** zellij's own home, for a profile with `zellijHome`. */
export const zellijHomeFolder = (h: HostSide): string => `${h.folder}/zellij`;
/** What runs zellij in its own home, for a profile with `zellijHome`. */
export const zellijWrapper = (h: HostSide): string => `${binFolder(h)}/zellij`;
/** The shell zellij starts in its panes, for a profile with `zellijHome`. */
export const paneShell = (h: HostSide): string => `${binFolder(h)}/shell`;

/**
 * `bin/zellij`: the zellij at `real`, in its own home in `home`'s host folder. XDG_CACHE_HOME
 * and XDG_DATA_HOME go too: on Linux they come before HOME for where zellij keeps sessions and
 * tokens.
 */
export function zellijWrapperText(h: HostSide, home: string, real: string): string {
  return `#!/bin/sh
# zellij with a home of its own, for this build of Tessera: its sessions, the ones that ended
# and its login tokens are kept there, never with yours. Tessera writes this file each time it
# connects.
HOME=${shq(`${home}/${zellijHomeFolder(h)}`)}; export HOME
unset XDG_CACHE_HOME XDG_DATA_HOME
exec ${shq(real)} "$@"
`;
}

/**
 * `bin/shell`: the shell of that zellij's panes, with the real HOME. SHELL is what
 * `preferredShell` set where zellij was started; zellij leaves it as it is.
 */
export function paneShellText(home: string): string {
  return `#!/bin/sh
# The shell of this build of Tessera's zellij panes: zellij has a home of its own (bin/zellij),
# and its panes get yours back. Tessera writes this file each time it connects.
HOME=${shq(home)}; export HOME
case "\${SHELL:-}" in ''|*/shell) SHELL=/bin/sh; export SHELL ;; esac
exec "$SHELL" "$@"
`;
}

/** Writes `bin/zellij` and `bin/shell` (`zellijWrapperText`, `paneShellText`), and zellij's home. */
export function writeZellijHome(h: HostSide, home: string, real: string): string {
  const write = (file: string, text: string) => `W="$HOME/${file}"
cat > "$W.$$" <<'ZM_ZELLIJ_END' || { echo "Couldn't write $W" >&2; exit 5; }
${text}ZM_ZELLIJ_END
chmod 755 "$W.$$" || exit 5
if cmp -s "$W.$$" "$W" 2>/dev/null; then rm -f "$W.$$"; else mv -f "$W.$$" "$W" || exit 5; fi
`;
  return `mkdir -p "$HOME/${binFolder(h)}" "$HOME/${zellijHomeFolder(h)}" && chmod 700 "$HOME/${zellijHomeFolder(h)}" || { echo "Couldn't create ~/${zellijHomeFolder(h)}" >&2; exit 5; }
${write(zellijWrapper(h), zellijWrapperText(h, home, real))}${write(paneShell(h), paneShellText(home))}`;
}

/**
 * Readies a host's sockets folder for ssh's forward: sshd won't bind over a stale socket that
 * a dropped connection left behind.
 */
export function prepareSocket(path: string): string {
  const dir = deletingLastPathComponent(path);
  return `mkdir -p ${shq(dir)} && chmod 700 ${shq(dir)} && rm -f ${shq(path)}`;
}

/** NSString's deletingLastPathComponent, for the paths `socketPath` makes. */
function deletingLastPathComponent(path: string): string {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const i = p.lastIndexOf('/');
  if (i < 0) return '';
  return i === 0 ? '/' : p.slice(0, i);
}

/**
 * The `tessera` script. It posts its arguments, where it runs ($ZELLIJ_SESSION_NAME and
 * $ZELLIJ_PANE_ID in a zellij pane, $TESSERA_SESSION and $TESSERA_PANE in a hold pane, $PWD)
 * and which socket it used to the app, and prints the answer. Sockets
 * that refuse (left from an old connection, or another machine's) are skipped.
 */
export function cliScript(h: HostSide): string {
  return tesseraSh.replace('{{FOLDER}}', () => h.folder);
}

/**
 * Writes the `tessera` script into <host folder>/bin, only when it changed. Never fails the
 * script it is part of: the host works without it.
 */
export function writeCLI(h: HostSide): string {
  return `B="$HOME/${binFolder(h)}"
if mkdir -p "$B" 2>/dev/null; then
  cat > "$B/tessera.$$" <<'ZM_CLI_END'
${cliScript(h)}
ZM_CLI_END
  chmod 755 "$B/tessera.$$" 2>/dev/null
  if cmp -s "$B/tessera.$$" "$B/tessera" 2>/dev/null; then rm -f "$B/tessera.$$"; else mv -f "$B/tessera.$$" "$B/tessera"; fi
fi
`;
}

/**
 * Downloads go through the proxy the user's own shell sets up, if it sets one (the app's
 * commands don't read .zshrc).
 */
export const loginProxy: string = loginProxySh;

/**
 * Exports a terminal environment for what zellij starts: the app runs scripts from a GUI
 * process (or a non-interactive ssh), which has no TERM. Without it panes inherit none and zsh
 * treats the terminal as dumb: no colours or cursor moves, so autosuggestions print as plain
 * text and every key seems to appear twice. The web client is xterm.js. The folder with the
 * `tessera` command goes first on PATH, so agents in the panes find it.
 */
export function terminalEnvironment(h: HostSide): string {
  return `export TERM=xterm-256color COLORTERM=truecolor
case "\${LC_ALL:-\${LC_CTYPE:-\${LANG:-}}}" in *[Uu][Tt][Ff]-8*|*[Uu][Tt][Ff]8*) ;; *) export LANG=C.UTF-8 ;; esac
case ":$PATH:" in *":$HOME/${binFolder(h)}:"*) ;; *) export PATH="$HOME/${binFolder(h)}:$PATH" ;; esac
`;
}

// MARK: Installing zellij
//
// Installing puts zellij's own release build (with the web server) in ~/.local/bin/zellij,
// after checking it against the release's SHA-256. No sudo, and nothing else on the host
// changes. The scripts print `installed=PATH` at the end.
// Exit 9: no build for this system; 7: the host couldn't download it; 6: the check failed;
// 5: couldn't write.

/** The release build for a `uname -sm`, or null when zellij has none. */
export function zellijTarget(system: string): string | null {
  // Swift's split(separator: " ") leaves out empty pieces.
  const parts: string[] = [];
  let cur = '';
  for (const g of graphemes(system)) {
    if (g === ' ') { if (cur !== '') parts.push(cur); cur = ''; } else cur += g;
  }
  if (cur !== '') parts.push(cur);
  if (parts.length !== 2) return null;
  const [os, arch] = parts.map((p) => p.normalize('NFC'));
  if (os === 'Darwin' && arch === 'arm64') return 'aarch64-apple-darwin';
  if (os === 'Darwin' && arch === 'x86_64') return 'x86_64-apple-darwin';
  if (os === 'Linux' && (arch === 'x86_64' || arch === 'amd64')) return 'x86_64-unknown-linux-musl';
  if (os === 'Linux' && (arch === 'aarch64' || arch === 'arm64')) return 'aarch64-unknown-linux-musl';
  return null;
}

/** Where the release files are, on GitHub. */
export const releaseBase = `https://github.com/zellij-org/zellij/releases/download/v${zellijVersion}`;

/**
 * Exit status of `installZellij` when the host couldn't get the release itself (no internet,
 * no curl or wget): the app then brings it over from the Mac.
 */
export const cantDownloadStatus = 7;

/**
 * Sets `t` to this host's release build (exit 9 when there is none), and defines `sum256`,
 * which prints a file's SHA-256 or nothing when the host has no tool for it.
 */
const zellijBuild = `v=${zellijVersion}
case "$(uname -s) $(uname -m)" in
  "Darwin arm64") t=aarch64-apple-darwin ;;
  "Darwin x86_64") t=x86_64-apple-darwin ;;
  "Linux x86_64"|"Linux amd64") t=x86_64-unknown-linux-musl ;;
  "Linux aarch64"|"Linux arm64") t=aarch64-unknown-linux-musl ;;
  *) echo "zellij has no ready-made build for $(uname -sm)." >&2; exit 9 ;;
esac
sum256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 "$1" 2>/dev/null | sed 's/^.*= //'; fi
}
tmp=$(mktemp -d 2>/dev/null || mktemp -d -t zm) || { echo "Couldn't make a temporary folder." >&2; exit 5; }
trap 'rm -rf "$tmp"' EXIT
`;

/**
 * Unpacks "$tmp/z.tgz", checks the binary against `$want` and puts it in ~/.local/bin.
 * `$checked` names who else checked it, for when this host can't.
 */
const zellijUnpackAndInstall = `tar -xzf "$tmp/z.tgz" -C "$tmp" 2>/dev/null || { echo "The download isn't a zellij archive." >&2; exit $bad; }
[ -f "$tmp/zellij" ] || { echo "The archive has no zellij in it." >&2; exit $bad; }
got=$(sum256 "$tmp/zellij")
if [ -z "$got" ]; then
  [ -n "$checked" ] || { echo "This host has no SHA-256 tool to check the download with." >&2; exit $bad; }
  echo "No SHA-256 tool on this host; $checked checked it"
elif [ -z "$want" ] || [ "$got" != "$want" ]; then
  echo "zellij doesn't match the release's checksum (got \${got:-nothing}, expected \${want:-nothing})." >&2; exit 6
else
  echo "Checksum matches the release"
fi
dir="$HOME/.local/bin"
mkdir -p "$dir" || { echo "Couldn't create $dir" >&2; exit 5; }
cp "$tmp/zellij" "$dir/zellij.zm-new" && chmod 755 "$dir/zellij.zm-new" && mv -f "$dir/zellij.zm-new" "$dir/zellij" \\
  || { rm -f "$dir/zellij.zm-new"; echo "Couldn't write $dir/zellij" >&2; exit 5; }
"$dir/zellij" --version || exit 6
printf 'installed=%s\\n' "$dir/zellij"`;

/**
 * The host downloads the release from GitHub itself. Exits with `cantDownloadStatus` when it
 * can't (or can't check it): the app then sends it from the Mac instead.
 */
export const installZellij = `${preferredShell}${loginProxy}${zellijBuild}base="${releaseBase}"
bad=${String(cantDownloadStatus)} checked=
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 1 --connect-timeout 10 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -T 15 -t 2 -O "$2" "$1"
  else echo "Neither curl nor wget is installed on this host." >&2; return 1; fi
}
echo "Downloading zellij $v for $t"
fetch "$base/zellij-$t.tar.gz" "$tmp/z.tgz" || { echo "This host couldn't download $base/zellij-$t.tar.gz" >&2; exit $bad; }
fetch "$base/zellij-$t.sha256sum" "$tmp/sum" || { echo "This host couldn't download the release's checksum." >&2; exit $bad; }
want=$(awk '{print $1; exit}' "$tmp/sum")
${zellijUnpackAndInstall}`;

/**
 * Installs the release archive the app sends on stdin (downloaded and checked on the Mac), for
 * hosts without internet. `target` and `sha256` are what the Mac checked.
 */
export function installZellijFromInput(target: string, sha256: string): string {
  return `${zellijBuild}bad=6 checked="the Mac"
[ "$t" = ${shq(target)} ] || { echo "This host needs the $t build, not ${target}." >&2; exit 9; }
cat > "$tmp/z.tgz" || { echo "Couldn't save the archive here." >&2; exit 5; }
echo "Received $(wc -c < "$tmp/z.tgz" | tr -d ' ') bytes from the Mac"
want=${shq(sha256)}
${zellijUnpackAndInstall}`;
}

// MARK: Agents

export interface Agent {
  /** What is typed to start it (and the file the installer creates). */
  command: string;
  title: string;
  /** The vendor's own install script, and what runs it. */
  installer: string;
  runner: string;
}

/**
 * Each vendor's documented one-line install for macOS and Linux; all install into the user's
 * home folder (~/.local/bin), with no sudo.
 */
export const agents: readonly Agent[] = [
  { command: 'claude', title: 'Claude Code', installer: 'https://claude.ai/install.sh', runner: 'bash' },
  { command: 'codex', title: 'Codex', installer: 'https://chatgpt.com/codex/install.sh', runner: 'sh' },
  { command: 'agy', title: 'Antigravity', installer: 'https://antigravity.google/cli/install.sh', runner: 'bash' },
];

/**
 * Runs an agent's install script: the same as `curl -fsSL URL | bash`, except that a failed
 * download is reported instead of running nothing. Questions installers ask (Codex: "Start
 * Codex now?") get no answer, which they take as no.
 */
export function installAgent(h: HostSide, a: Agent): string {
  return `${terminalEnvironment(h)}${preferredShell}${loginProxy}command -v curl >/dev/null 2>&1 || { echo "curl is needed to install ${a.title}, and this host has none." >&2; exit 9; }
command -v ${a.runner} >/dev/null 2>&1 || { echo "${a.runner} is needed to install ${a.title}, and this host has none." >&2; exit 9; }
cd "$HOME" || exit 5
tmp=$(mktemp -d 2>/dev/null || mktemp -d -t zm) || exit 5
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 2 --connect-timeout 20 -o "$tmp/install.sh" ${shq(a.installer)} \\
  || { echo "Couldn't download ${a.installer}" >&2; exit 6; }
${a.runner} "$tmp/install.sh" </dev/null 2>&1`;
}

/**
 * Which agents a new tab's shell would find: `NAME=how` lines from an interactive run of the
 * sessions' shell (a function or alias counts), and `file_NAME=PATH` where the installers put
 * them (found there but not by the shell: not on its PATH).
 */
export function tools(h: HostSide): string {
  const names = agents.map((a) => a.command).join(' ');
  const system = h.homeAgentsOnly === true ? '' : ' \\\n           /opt/homebrew/bin /usr/local/bin /usr/bin';
  return `${terminalEnvironment(h)}${preferredShell}for t in ${names}; do
  f=""
  for d in "$HOME/.local/bin" "$HOME/.claude/local" "$HOME/.npm-global/bin" "$HOME/.bun/bin"${system}; do
    if [ -x "$d/$t" ]; then f="$d/$t"; break; fi
  done
  printf 'file_%s=%s\\n' "$t" "$f"
done
"\${SH:-\${SHELL:-sh}}" -ic 'for t in ${names}; do printf "\\n__ZM__%s=%s\\n" "$t" "$(command -v "$t" 2>/dev/null)"; done' \\
  </dev/null 2>/dev/null | sed -n 's/^__ZM__//p'`;
}

/** What `tools` found for one agent. */
export type ToolState = { kind: 'onPath' } | { kind: 'offPath'; path: string } | { kind: 'missing' };

export function parseTools(output: string): Record<string, ToolState> {
  const kv = keyValues(output);
  const out: Record<string, ToolState> = {};
  for (const a of agents) {
    const how = kv[a.command], f = kv[`file_${a.command}`];
    if (how !== undefined && how !== '') out[a.command] = { kind: 'onPath' };
    else if (f !== undefined && f !== '') out[a.command] = { kind: 'offPath', path: f };
    else out[a.command] = { kind: 'missing' };
  }
  return out;
}

/**
 * The agent ⌘T starts on a host: the one last started, when the host's shell finds it (or the
 * host hasn't been checked yet); else the first agent it does find. null when none.
 */
export function agentForNewTab(last: string, found: Readonly<Record<string, ToolState>>): string | null {
  if (Object.keys(found).length === 0 || found[last]?.kind === 'onPath') return last;
  return agents.find((a) => found[a.command]?.kind === 'onPath')?.command ?? null;
}
