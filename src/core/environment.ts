/**
 * The environment for commands run on this Mac.
 *
 * An app started from Finder gets a bare PATH, so the usual install places are added.
 * One started from a shell inside zellij (an agent running `npm run dev`) would pass that
 * session on: `zellij action` would then act on it and `zellij attach` would refuse to
 * nest. So zellij's, Electron's, Vite's and npm's variables are left out, and the profile
 * adds its own zellij socket folder.
 */
export function localEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  zellijSocketDir?: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || leftOut(k)) continue;
    out[k] = v;
  }
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', `${home}/.local/bin`, `${home}/.cargo/bin`,
    '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const current = (out.PATH ?? '').split(':').filter((p) => p !== '');
  out.PATH = [...current, ...extra.filter((p) => !current.includes(p))].join(':');
  if (!('LANG' in out)) out.LANG = 'en_US.UTF-8';
  if (zellijSocketDir !== undefined) out.ZELLIJ_SOCKET_DIR = zellijSocketDir;
  return out;
}

function leftOut(name: string): boolean {
  return /^(ZELLIJ|ELECTRON_|VITE_|npm_|TESSERA_)/.test(name) || name === 'INIT_CWD' || name === 'NODE_OPTIONS';
}
