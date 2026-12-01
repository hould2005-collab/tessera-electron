// A zellij of a test's own on This Mac: its own socket folder, web server and port, so it never
// sees or touches the user's sessions or their web server (Spike A). Stopping it revokes only
// its own login token and deletes only its own sessions, since zellij shares both across
// socket folders.
//
// The socket folder is short: `web --stop` silently does nothing once the folder's
// web_server_bus path is longer than 98 bytes (TESTING.md), so it's under /tmp, and the stop
// is checked.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { localEnvironment } from '../../src/core/environment';

export interface Throwaway {
  port: number;
  base: string;
  /** Its environment: ZELLIJ_SOCKET_DIR is its own folder. */
  env: NodeJS.ProcessEnv;
  /** A login token for its web server. */
  token: string;
  zellij(...args: string[]): { out: string; ok: boolean };
  /** Types `text` into a session's first pane, by id: with no client attached, keys sent to
   * "the focused pane" are dropped. */
  type(session: string, text: string, enter?: boolean): void;
  stop(): void;
}

export async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out: ${what}`);
}

/** The pid of our own web server if it still listens on `port` after a stop; it's killed. */
function stillServing(port: number, config: string): string | null {
  for (let i = 0; i < 15; i++) {
    const pid = spawnSync('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();
    if (!pid) return null;
    spawnSync('sleep', ['0.2']);
    if (i < 14) continue;
    // Only ours: its command line names our config file.
    if (spawnSync('ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }).stdout.includes(config)) process.kill(Number(pid));
    return pid;
  }
  return null;
}

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

/** Starts the web server and `sessions`, each with a shell ready for keys. `config` goes in
 * the config ahead of the throwaway's own lines (the app's config.kdl, say). */
export async function throwawayZellij(sessions: string[], { config: extra = '' } = {}): Promise<Throwaway> {
  const root = mkdtempSync('/tmp/zmE.');
  const config = join(root, 'c.kdl');
  const port = await freePort();
  // A terminal for the panes, as the app's session script exports one (Scripts.terminalEnvironment).
  const env = { ...localEnvironment(process.env, homedir(), join(root, 's')), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  const zellij = (...args: string[]) => {
    const r = spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { out: `${r.stdout}${r.stderr}`, ok: r.status === 0 };
  };
  // A session takes web_sharing from the config it starts with; without it, it refuses the client.
  writeFileSync(config, `${extra}\nweb_server_port ${String(port)}\nweb_sharing "on"\nshow_startup_tips false\nshow_release_notes false\n`);
  let tokenName = '';
  const stop = () => {
    if (tokenName) zellij('web', '--revoke-token', tokenName);
    for (const s of sessions) { zellij('kill-session', s); zellij('delete-session', '--force', s); }
    // Stops the web server in this socket folder only.
    zellij('web', '--stop');
    const left = stillServing(port, config);
    rmSync(root, { recursive: true, force: true });
    if (left) throw new Error(`web --stop left the throwaway web server on port ${String(port)} running (pid ${left}); it was killed`);
  };
  try {
    zellij('--config', config, 'web', '--daemonize');
    await until('web server', () => zellij('--config', config, 'web', '--status', '--timeout', '2').out.includes('online'));
    for (const s of sessions) zellij('--config', config, 'attach', '--create-background', s);
    await new Promise((r) => setTimeout(r, 1000));   // the sessions' shells, ready for keys
    const m = /^(token_\d+): (\S+)$/m.exec(zellij('web', '--create-token').out);
    if (!m?.[1] || !m[2]) throw new Error('no login token');
    tokenName = m[1];
    const token = m[2];
    const type = (session: string, text: string, enter = true) => {
      zellij('--session', session, 'action', 'write-chars', '--pane-id', 'terminal_0', text);
      if (enter) zellij('--session', session, 'action', 'write', '--pane-id', 'terminal_0', '13');
    };
    return { port, base: `http://127.0.0.1:${String(port)}`, env, token, zellij, type, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
