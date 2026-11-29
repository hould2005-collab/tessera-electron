// The store suite (test/support/store-suite.ts) on the Debian host.
import { expect, test } from 'vitest';
import { testProfile } from '../../src/core/profile';
import { storeSuite } from '../support/store-suite';
import { leftoverContainers, startHost } from './docker';

storeSuite('debian', async () => {
  const h = await startHost('debian');
  return {
    profile: testProfile(h.root, 8282), env: h.env, isolated: h.isolated, home: h.root,
    entry: { name: 'debian', kind: 'ssh', target: h.alias },
    sh: (script) => {
      const r = h.exec(`ZELLIJ_SOCKET_DIR=/tmp/zm-test-$(id -u); export ZELLIJ_SOCKET_DIR\n${script}`);
      return { ok: r.status === 0, out: r.stdout };
    },
    stop: () => { h.stop(); return Promise.resolve(); },
  };
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
