// A test's PATH with no agent CLI on it (`codex`, `claude`, `agy`), as on CI. The tests take the
// developer's PATH, and a real agent found there would run in a test: Codex 0.173 started an
// app-server daemon that outlived the test, under the developer's account. A folder on the
// PATH that holds one is replaced by a copy of it made of links to everything else in it, so
// its other programs (zellij in ~/.local/bin) are still found, and the agents are missing.
// A test that wants an agent puts its own fake first, as the agent tabs' specs do in the test
// HOME's shell files.

import { existsSync, mkdirSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

/** The agent CLIs the app starts by name. */
export const agentCommands: readonly string[] = ['codex', 'claude', 'agy'];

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
      mkdirSync(copy, { recursive: true });
      for (const name of readdirSync(dir)) {
        if (!agentCommands.includes(name)) symlinkSync(join(dir, name), join(copy, name));
      }
    }
    return copy;
  }).join(':');
}

/** `env` with no agent CLI on its PATH. */
export function agentFree(env: Record<string, string>, root: string): Record<string, string> {
  return { ...env, PATH: agentFreePath(env.PATH ?? '', root) };
}
