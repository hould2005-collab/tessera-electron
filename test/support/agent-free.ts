// A test's PATH with no agent CLI on it (`codex`, `claude`, `agy`), as on CI. The tests take the
// developer's PATH, and a real agent found there would run in a test: Codex 0.173 started an
// app-server daemon that outlived the test, under the developer's account. A folder on the
// PATH that holds one is replaced by a copy of it made of links to everything else in it, so
// its other programs (zellij in ~/.local/bin) are still found, and the agents are missing.
// A test that wants an agent puts its own fake first, as the agent tabs' specs do in the test
// HOME's shell files. (A script in such a folder that finds its own files by `dirname "$0"`
// without resolving the link wouldn't find them; none the tests run does.)
// The app's own lookups outside the PATH (`/opt/homebrew/bin`, Codex.app's) are left out in the
// test profile (`HostSide.homeAgentsOnly`).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, statSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The agent CLIs the app starts by name. */
export const agentCommands: readonly string[] = ['codex', 'claude', 'agy'];

/** An agent's name, in any case: APFS finds `Claude` for `claude`. */
const isAgent = (name: string): boolean => agentCommands.includes(name.toLowerCase());

const holdsAgent = (dir: string): boolean => agentCommands.some((name) => {
  try {
    return statSync(join(dir, name)).isFile();
  } catch {
    return false;
  }
});

/**
 * `path` (a PATH) with each folder that holds an agent replaced by `<root>/path-<i>`: links to
 * the folder's entries but the agents. Folders without one are kept as they are.
 */
export function agentFreePath(path: string, root: string): string {
  return path.split(':').map((dir, i) => {
    if (dir === '' || !holdsAgent(dir)) return dir;
    const copy = join(root, `path-${String(i)}`);
    if (!existsSync(copy)) {
      // Made whole aside and then moved, so a copy cut short by a throw is never taken.
      mkdirSync(root, { recursive: true });
      const making = mkdtempSync(join(root, 'making-'));
      const from = resolve(dir);
      for (const name of readdirSync(from)) {
        if (!isAgent(name)) symlinkSync(join(from, name), join(making, name));
      }
      renameSync(making, copy);
    }
    return copy;
  }).join(':');
}

/** `env` with no agent CLI on its PATH. */
export function agentFree(env: Record<string, string>, root: string): Record<string, string> {
  return { ...env, PATH: agentFreePath(env.PATH ?? '', root) };
}
