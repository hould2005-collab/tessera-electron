import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { localEnvironment } from '../../src/core/environment';
import { run } from '../../src/host/process';

const env = localEnvironment(process.env, process.env.HOME ?? '/');
const sh = (script: string, o: Partial<Parameters<typeof run>[2]> = {}) => run('/bin/sh', ['-c', script], { env, ...o });
const running = (marker: string) => {
  try { return execFileSync('pgrep', ['-f', marker]).toString().trim() !== ''; } catch { return false; }
};

describe('running a program', () => {
  test('its output, status and stdin', async () => {
    const r = await sh('read x; echo "out $x"; echo err >&2; exit 3', { input: 'in\n' });
    expect([r.status, r.stdout, r.stderr, r.timedOut, r.couldNotStart]).toEqual([3, 'out in\n', 'err\n', false, false]);
    expect([...r.data]).toEqual([...Buffer.from('out in\n')]);
  });

  test('bytes that are not UTF-8 come back as they are', async () => {
    const r = await sh("printf '\\377\\000a'");
    expect([...r.data]).toEqual([255, 0, 97]);
  });

  test('a timeout ends it and what it started', async () => {
    const marker = `31.${String(process.pid)}`;
    const t = Date.now();
    const r = await sh(`sleep ${marker} & sleep ${marker}; wait`, { timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(r.status).toBeNull();
    expect(r.signal).toBe('SIGTERM');
    expect(Date.now() - t).toBeLessThan(3000);
    await new Promise((x) => setTimeout(x, 200));
    expect(running(marker)).toBe(false);
  });

  test("a daemon holding its pipes doesn't hold up the answer past 2 s", async () => {
    const marker = `5.${String(process.pid)}1`;
    const t = Date.now();
    const r = await sh(`(sleep ${marker} &); echo hi`);
    const took = Date.now() - t;
    expect(r.stdout).toBe('hi\n');
    expect(r.status).toBe(0);
    expect(took).toBeGreaterThanOrEqual(1900);
    expect(took).toBeLessThan(4500);
    execFileSync('pkill', ['-f', marker]);
  });

  test("a program that can't start", async () => {
    const r = await run('/no/such/program', [], { env });
    expect(r.couldNotStart).toBe(true);
    expect(r.status).toBeNull();
    expect(r.stderr).toContain('ENOENT');
  });

  test("input a program doesn't read", async () => {
    const r = await sh('exit 0', { input: new Uint8Array(4 << 20) });
    expect(r.status).toBe(0);
  });

  test("ssh's refused session is told apart from its other failures", async () => {
    // As ssh does: it exits 0, though nothing ran.
    const refused = await sh("echo 'mux_client_request_session: session request failed: Session open refused by peer' >&2; exit 0", { overSSH: true });
    expect([refused.sessionRefused, refused.status]).toEqual([true, null]);
    const other = await sh("echo 'Connection closed' >&2; exit 255", { overSSH: true });
    expect(other.sessionRefused).toBe(false);
    expect((await sh("echo 'Session open refused by peer' >&2; exit 255")).sessionRefused).toBe(false);
  });
});
