// The files suite (test/support/files-suite.ts) on the Docker hosts.
import { expect, test } from 'vitest';
import { testProfile } from '../../src/core/profile';
import { filesSuite } from '../support/files-suite';
import { hostKit } from '../support/host-kit';
import { leftoverContainers, startHost, type HostKind } from './docker';

for (const kind of ['debian', 'alpine'] as HostKind[]) {
  filesSuite(kind, async () => {
    const h = await startHost(kind);
    const kit = hostKit({ kind: 'ssh', target: h.alias, profile: testProfile(h.root, 8282), env: h.env, isolated: h.isolated });
    return {
      kit,
      sh: (script) => {
        const r = h.exec(`ZELLIJ_SOCKET_DIR=/tmp/zm-test-$(id -u); export ZELLIJ_SOCKET_DIR\n${script}`);
        return { ok: r.status === 0, out: r.stdout };
      },
      stop: async () => { await kit.host.stop(); h.stop(); },
    };
  }, { overSSH: true });
}

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
