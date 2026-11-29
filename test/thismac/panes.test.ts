// The pane verbs suite (test/support/pane-suite.ts) on This Mac, in the test's namespace.
import { spawn, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { binFolder, socketFolder } from '../../src/core/host-setup';
import { paneSuite } from '../support/pane-suite';
import { thisMac } from './harness';

paneSuite('This Mac', async () => {
  const mac = await thisMac();
  return {
    profile: mac.profile, env: mac.env, isolated: null, home: mac.home,
    entry: { name: 'This Mac', kind: 'local', target: null },
    sh: (script) => {
      const r = spawnSync('/bin/sh', ['-c', script], { env: mac.env, encoding: 'utf8', timeout: 30_000 });
      return { ok: r.status === 0, out: r.stdout };
    },
    shAsync: (script) => new Promise((resolve, reject) => {
      const p = spawn('/bin/sh', ['-c', script], { env: mac.env });
      let out = '', err = '';
      p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
      p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
      p.on('error', reject);
      p.on('close', (status) => { resolve({ status, out, err }); });
      p.stdin.end();
    }),
    tessera: `"$HOME/${binFolder(mac.side)}/tessera"`,
    reachable: () => { statSync(join(mac.home, socketFolder(mac.side), 'mac.sock')); return Promise.resolve(); },
    stop: () => { mac.stop(); return Promise.resolve(); },
  };
});
