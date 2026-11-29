// The sessions suite (test/support/sessions-suite.ts) on This Mac, in the test's namespace.
import { spawnSync } from 'node:child_process';
import { hostKit } from '../support/host-kit';
import { sessionsSuite } from '../support/sessions-suite';
import { thisMac } from './harness';

sessionsSuite('This Mac', async () => {
  const mac = await thisMac();
  const kit = hostKit({ kind: 'local', profile: mac.profile, env: mac.env });
  return {
    kit,
    sh: (script) => {
      const r = spawnSync('/bin/sh', ['-c', script], { env: mac.env, encoding: 'utf8', timeout: 30_000 });
      return { ok: r.status === 0, out: r.stdout };
    },
    stop: async () => { await kit.host.stop(); mac.stop(); },
  };
});
