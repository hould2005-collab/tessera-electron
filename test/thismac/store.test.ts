// The store suite (test/support/store-suite.ts) on This Mac, in the test's namespace.
import { spawnSync } from 'node:child_process';
import { storeSuite } from '../support/store-suite';
import { thisMac } from './harness';

storeSuite('This Mac', async () => {
  const mac = await thisMac();
  return {
    profile: mac.profile, env: mac.env, isolated: null, home: mac.home,
    entry: { name: 'This Mac', kind: 'local', target: null },
    sh: (script) => {
      const r = spawnSync('/bin/sh', ['-c', script], { env: mac.env, encoding: 'utf8', timeout: 30_000 });
      return { ok: r.status === 0, out: r.stdout };
    },
    stop: () => { mac.stop(); return Promise.resolve(); },
  };
});
