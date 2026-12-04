// hold's own Go tests (hold/hold_test.go) on Linux: a Linux test binary, with a `hold` built
// beside it, in each Docker host's image. There busybox's sh (Alpine) and dash (Debian) run on
// hold's PTYs, and /proc answers 'F' (hold/foreground_linux.go), which This Mac's `go test`
// never reaches. CI's Linux job has no other run of them.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ensureImage, image, leftoverContainers, type HostKind } from './docker';

const source = join(import.meta.dirname, '../../hold');
// Under the real path: Docker on this Mac shares /private, and /var is a link into it.
const built = mkdtempSync(join(realpathSync(tmpdir()), 'hold-go-'));

beforeAll(() => {
  const env = { ...process.env, GOOS: 'linux', GOARCH: process.arch === 'arm64' ? 'arm64' : 'amd64', CGO_ENABLED: '0', GOPROXY: 'off' };
  for (const args of [['test', '-c', '-o', join(built, 'hold.test'), '.'], ['build', '-o', join(built, 'hold'), '.']]) {
    execFileSync('go', args, { cwd: source, env, stdio: ['ignore', 'ignore', 'pipe'] });
  }
});
afterAll(() => { rmSync(built, { recursive: true, force: true }); });

describe.each<HostKind>(['alpine', 'debian'])("hold's Go tests on %s", (kind) => {
  beforeAll(async () => { await ensureImage(kind); });

  test('pass', () => {
    const name = `tessera-test-hold-go-${kind}-${String(process.pid)}`;
    try {
      // --init: as on a host, something other than the tests reaps the servers they leave.
      const r = spawnSync('docker', ['run', '--rm', '--init', '--name', name, '--label', 'tessera-test', '--entrypoint', '/t/hold.test',
        '-v', `${built}:/t:ro`, image(kind), '-test.count=1'], { encoding: 'utf8', timeout: 280_000 });
      expect({ status: r.status, said: r.status === 0 ? '' : `${r.stdout}${r.stderr}`.slice(-4000) }).toEqual({ status: 0, said: '' });
    } finally {
      // A run that timed out: its container, whether or not the signal reached it.
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
    }
  }, 300_000);
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
