// The environment the tests give the app and their own commands on this Mac: the app's
// (`localEnvironment`), with a PATH on which none of this Mac's coding agents is found. A real
// Codex typed into a test's shell starts a daemon of its own in the test's HOME, which outlives
// the test, and shows as an agent under the session; CI has no agent, so with this the tests
// run here as they do there. The cases that need one put the repository's fakes
// (test/support/fake-*.mjs) first on their HOME's PATH, from its rc file.

import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localEnvironment } from '../../src/core/environment';

/** The agents the app types, launches or recognises in a pane. */
export const agentCommands: readonly string[] = ['claude', 'codex', 'agy', 'gemini'];

/**
 * The folders the app looks in for an agent whatever the PATH says: those `localEnvironment`
 * adds to it, and the launch's (`agentFolders` in src/core/agent-launch.ts, which e2e can't
 * import: it brings in the host scripts). The test's own HOME is left out, as its agents are
 * the test's fakes.
 */
export function appFolders(home: string): string[] {
  const added = (localEnvironment({}, home).PATH ?? '').split(':');
  return [...new Set([...added, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/Applications/Codex.app/Contents/Resources'])]
    .filter((d) => d !== home && !d.startsWith(`${home}/`));
}

const standIn = (name: string) => `#!/bin/sh
echo "${name}: a stand-in. The tests keep this Mac's own off their PATH (test/support/environment.ts)." >&2
exit 127
`;

/**
 * `path` with no agent on it, made in the folder `into`:
 * - a folder that holds one is replaced by a copy without them: links to the rest;
 * - a folder of `own`, which the app looks in anyway, is kept as it is: a stand-in for each
 *   agent in it, which says so and exits 127, goes first on the PATH.
 * Made again in the same folder from the same PATH, it is the same.
 */
export function agentFreePath(path: string, into: string, own: readonly string[]): string {
  const agentsIn = (d: string) => agentCommands.filter((n) => existsSync(join(d, n)));
  const out: string[] = [];
  let copies = 0;
  for (const d of new Set(path.split(':').filter((p) => p !== ''))) {
    if (own.includes(d) || agentsIn(d).length === 0) { out.push(d); continue; }
    let entries: string[];
    try { entries = readdirSync(d); } catch { continue; }
    const copy = join(into, String(copies++));
    mkdirSync(copy, { recursive: true });
    for (const e of entries) {
      if (agentCommands.includes(e)) continue;
      try { symlinkSync(join(d, e), join(copy, e)); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
    }
    out.push(copy);
  }
  const covered = new Set(own.flatMap(agentsIn));
  if (covered.size > 0) {
    const standIns = join(into, 'stand-ins');
    mkdirSync(standIns, { recursive: true });
    for (const n of covered) writeFileSync(join(standIns, n), standIn(n), { mode: 0o755 });
    out.unshift(standIns);
  }
  return out.join(':');
}

/**
 * The app's environment for a test whose folders are under `root` and whose HOME is `home`
 * (and with `zellijSocketDir`, its zellij), the PATH made in `root/path`.
 */
export function testEnvironment(root: string, home: string, zellijSocketDir?: string): Record<string, string> {
  const env = localEnvironment(process.env, home, zellijSocketDir);
  return { ...env, PATH: agentFreePath(env.PATH ?? '', join(root, 'path'), appFolders(home)), HOME: home };
}
