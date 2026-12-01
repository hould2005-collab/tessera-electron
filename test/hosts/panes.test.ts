// The pane verbs suite (test/support/pane-suite.ts) on the Debian host, through its forwarded
// socket.
import { expect, test } from 'vitest';
import { via } from '../../src/core/cli';
import { binFolder, socketFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { paneSuite } from '../support/pane-suite';
import { leftoverContainers, startHost } from './docker';

const zellijHere = 'ZELLIJ_SOCKET_DIR=/tmp/zm-test-$(id -u); export ZELLIJ_SOCKET_DIR\n';

paneSuite('debian', async () => {
  const h = await startHost('debian');
  const profile = testProfile(h.root, 8282);
  const side = hostSide(profile, 'Tessera test');
  return {
    profile, env: h.env, isolated: h.isolated, home: h.root,
    entry: { name: 'debian', kind: 'ssh', target: h.alias },
    sh: (script) => {
      const r = h.exec(`${zellijHere}${script}`);
      return { ok: r.status === 0, out: r.stdout };
    },
    shAsync: async (script) => {
      const r = await h.execAsync(`${zellijHere}${script}`);
      return { status: r.status, out: r.stdout, err: r.stderr };
    },
    tessera: `"$HOME/${binFolder(side)}/tessera"`,
    reachable: async () => {
      // The forward is opened just after the host shows as ready.
      const sock = `$HOME/${socketFolder(side)}/${via('BEEFBEEF-1234-4567-89AB-CDEF01234567')}.sock`;
      for (let i = 0; i < 100; i++) {
        if ((await h.execAsync(`test -S "${sock}"`)).status === 0) return;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error("the host's socket never came");
    },
    stop: () => { h.stop(); return Promise.resolve(); },
  };
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
