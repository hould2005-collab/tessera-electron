// A folder of stand-ins for the agent CLIs the app may start (`codex`, `claude`, `agy`), put
// first on a test's PATH. The tests take the developer's PATH, and a real agent found there
// would run in a test: Codex 0.173 starts an app-server daemon that outlives the test and
// uses the developer's account. A test that wants an agent puts its own fake before these,
// as the agent tabs' specs do in the test HOME's shell files.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The agent CLIs the app starts by name. */
export const agentCommands = ['codex', 'claude', 'agy'] as const;

/** Makes `<root>/no-agents` with a stand-in for each agent that only says it isn't one; returns the folder. */
export function agentFreeFolder(root: string): string {
  const dir = join(root, 'no-agents');
  mkdirSync(dir, { recursive: true });
  for (const name of agentCommands) {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name}: a test's stand-in; no agent runs in the tests" >&2\nexit 127\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

/** `env` with the stand-ins' folder first on its PATH. */
export function agentFree(env: Record<string, string>, root: string): Record<string, string> {
  return { ...env, PATH: `${agentFreeFolder(root)}:${env.PATH ?? ''}` };
}
