// The sh scripts the app runs on a host, locally or over ssh. Every value that comes from the
// user or the host goes through `shq`.
import probeSh from '../../assets/host/probe.sh?raw';
import { preferredShell, terminalEnvironment, writeCLI, writeConfig } from './host-setup';
import type { HostSide, Profile } from './profile';
import { shq } from './shell';
import { webChangedMessage, webEnvironment, webInspection, type WebProcess } from './web-process';

/**
 * Finds zellij and reports home, system, version, web support and zsh as key=value lines. Of
 * the zellij builds in PATH and the usual install folders, the newest wins (so one the app
 * installed in ~/.local/bin beats an older system one); an interactive login shell is asked
 * only when there is none (so a PATH set only in .zshrc is still found).
 */
export const probe: string = preferredShell + probeSh;

/**
 * Makes sure zellij's web server runs with the app's config, then says which process it is and
 * prints its status (with its URL): `web_pid`, `web_config` (yes when it has the app's config
 * and the host's zellij version) and `web_environment` (`parseWebProcess`). Writes the config
 * first.
 *
 * It starts the server only when none answers on the port, with `previous`'s environment when
 * there was one, so a server that went away comes back where its sessions are. With
 * `replacing`, a server without the app's config, or from another zellij version (after an
 * update), is stopped first, in its own environment, and only if it is still `previous`'s
 * process. Sessions keep running; only web clients reconnect.
 *
 * `web --stop` stops every web server in $ZELLIJ_SOCKET_DIR, whatever its port (Spike A). A
 * profile with a socket folder of its own refuses a server outside it (`webProblem`) before
 * it would replace one.
 */
export function ensureWebServer(h: HostSide, z: string, previous: WebProcess | null = null, replacing = false): string {
  const stop = replacing && previous !== null ? `${webEnvironment(previous)}if online; then
  [ "$(web_pid "$port")" = ${String(previous.pid)} ] || web_error ${shq(webChangedMessage)}
  "$Z" web --stop >/dev/null 2>&1
  wait_for_web offline
  if online; then web_error 'Could not stop the old zellij web server.'; fi
fi
` : '';
  return `${terminalEnvironment(h)}${preferredShell}${writeConfig(h)}${writeCLI(h)}${webInspection}Z=${shq(z)}
status() { "$Z" --config "$C" web --status --timeout "$1" 2>&1; }
online() { case "$s" in *'Web server online with version:'*) return 0 ;; *) return 1 ;; esac; }
status_port() { printf '%s\\n' "$s" | sed -n 's/^Web server online.*Checked: [^ ]*:\\([0-9][0-9]*\\)\\/\\{0,1\\}[[:space:]]*$/\\1/p'; }
web_error() { printf '%s\\n' "$1" >&2; exit 1; }
wait_for_web() {
  i=0
  while [ "$i" -lt 20 ]; do
    s=$(status 1)
    if online; then [ "$1" != online ] || return 0; else [ "$1" != offline ] || return 0; fi
    sleep 0.25
    i=$((i+1))
  done
}
s=$(status 3)
port=$(status_port)
${stop}if ! online; then
${previous === null ? '' : webEnvironment(previous)}  "$Z" --config "$C" web --daemonize </dev/null >/dev/null 2>&1
  wait_for_web online
fi
online || web_error "\${s:-The zellij web server did not start.}"
port=$(status_port)
case "$port" in ''|*[!0-9]*) web_error 'Could not read the zellij web server port.' ;; esac
pid=$(web_pid "$port")
case "$pid" in ''|*[!0-9]*) web_error 'Could not tell which process the zellij web server is.' ;; esac
args=$(web_args "$pid")
case " $args " in *" web "*) ;; *) web_error 'Could not tell which process the zellij web server is.' ;; esac
environment=$(web_environment "$pid" "$args" | base64 | tr -d '\\n')
[ -n "$environment" ] || web_error "Could not read the zellij web server's environment."
want=$("$Z" --version 2>/dev/null | sed -n 's/^zellij //p')
config=no
case " $args " in
  *" --config $C web "*) case "$s" in "Web server online with version: $want."*) config=yes ;; esac ;;
esac
printf 'web_pid=%s\\nweb_config=%s\\nweb_environment=%s\\n%s\\n' "$pid" "$config" "$environment" "$s"`;
}

/**
 * Goes in front of every script the app runs on an ssh host, for a profile whose zellij has a
 * socket folder of its own there (dev, test): then the user's sessions and web server on that
 * host are never seen, and `ensureWebServer`'s `web --stop`, which stops every web server in
 * the socket folder, can't stop theirs. It is in /tmp, as zellij's own is, and short:
 * `web --stop` does nothing once web_server_bus's path is past 98 bytes.
 */
export function hostZellijEnvironment(p: Profile): string {
  if (p.hostZellijSocketDir === null) return '';
  if (!/^[A-Za-z0-9._-]+$/.test(p.hostZellijSocketDir)) throw new Error(`socket folder ${p.hostZellijSocketDir} needs quoting`);
  return `ZELLIJ_SOCKET_DIR=/tmp/${p.hostZellijSocketDir}-$(id -u); export ZELLIJ_SOCKET_DIR
mkdir -m 700 "$ZELLIJ_SOCKET_DIR" 2>/dev/null || true
`;
}

/** Revokes the previous login token this app made (if any) and prints the new one as "NAME: TOKEN". */
export function freshToken(z: string, old: string | null): string {
  let script = `Z=${shq(z)}\n`;
  if (old !== null && old !== '') script += `"$Z" web --revoke-token ${shq(old)} >/dev/null 2>&1\n`;
  return `${script}"$Z" web --create-token 2>&1\n`;
}

export function revokeToken(z: string, name: string): string {
  return `${shq(z)} web --revoke-token ${shq(name)} >/dev/null 2>&1; true`;
}

export function listSessions(z: string): string {
  return `${shq(z)} list-sessions --no-formatting 2>&1; true`;
}

/** Prints the canonical absolute path of a folder, or nothing if it is not a folder. */
export function resolveFolder(absolute: string): string {
  return `cd -- ${shq(absolute)} 2>/dev/null && pwd`;
}

/**
 * Starts a detached session in `folder` that the web client may attach to, with the app's
 * config (written first), so its panes run zsh where there is one.
 *
 * zellij 0.46 ignores `options --web-sharing on` when it creates a session in the background;
 * a session's sharing comes from the config file it starts with, and the standard config has
 * `web_sharing "on"`. Exit 3: no such folder.
 */
export function createSession(h: HostSide, z: string, name: string, absolute: string): string {
  return `${terminalEnvironment(h)}${preferredShell}cd -- ${shq(absolute)} || exit 3
${writeConfig(h)}${shq(z)} --config "$C" attach --create-background ${shq(name)} options --default-cwd ${shq(absolute)} 2>&1`;
}

/**
 * Turns web sharing on for a running session that has a client attached. zellij lets only a
 * plugin do that, and its share plugin does it on Space: so the plugin is opened floating,
 * gets a Space in its own pane (never any other pane), and is closed again.
 * Exit 7: the plugin didn't open; 8: the key couldn't be sent to it.
 */
export function shareSession(z: string, name: string): string {
  return `Z=${shq(z)}; N=${shq(name)}
id=$("$Z" --session "$N" action launch-plugin --floating zellij:share 2>&1 | tail -n 1)
case "$id" in plugin_*) ;; *) echo "zellij's share plugin didn't open: $id" >&2; exit 7 ;; esac
# It reads the session's sharing state when it loads; a key before that is ignored.
sleep 1.5
if ! "$Z" --session "$N" action write --pane-id "$id" 32; then
  "$Z" --session "$N" action close-pane --pane-id "$id" 2>/dev/null
  echo "couldn't reach zellij's share plugin" >&2; exit 8
fi
sleep 0.5
"$Z" --session "$N" action close-pane --pane-id "$id"
echo "$id"`;
}

/**
 * Waits up to 10 seconds for a terminal to be attached to the session. zellij switches tabs
 * and panes for one client (the last that typed, else the first attached) and drops the
 * switch when none is attached: the app's terminal may still be connecting (a session just
 * opened, or after the app or the host restarted), and once it joins, it shows the tab the
 * session showed last. Doesn't wait when the clients can't be listed.
 */
export function waitForClient(z: string, session: string): string {
  return `i=0
while [ $i -lt 40 ]; do
  c=$(${shq(z)} --session ${shq(session)} action list-clients 2>/dev/null) || break
  # A header line, then one line per client.
  [ -n "$(printf '%s\\n' "$c" | sed -n 2p)" ] && break
  sleep 0.25; i=$((i+1))
done
`;
}

/**
 * Switches a session's zellij to config.kdl's theme_dark or theme_light (Day and Night). The
 * theme is the session's, so a client that attaches later draws it too.
 */
export function themeScript(z: string, session: string, dark: boolean): string {
  return `${shq(z)} --session ${shq(session)} action set-${dark ? 'dark' : 'light'}-theme 2>&1`;
}

export function killSession(z: string, name: string): string {
  return `${shq(z)} kill-session ${shq(name)} 2>&1`;
}

export function deleteSession(z: string, name: string): string {
  return `${shq(z)} delete-session --force ${shq(name)} 2>&1`;
}

/** Folder names under a directory, for path completion. */
export function listFolders(absolute: string): string {
  return `cd -- ${shq(absolute)} 2>/dev/null && for d in * .[!.]*; do [ -d "$d" ] && printf '%s\\n' "$d"; done; true`;
}
