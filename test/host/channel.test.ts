import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { localEnvironment } from '../../src/core/environment';
import { channelLoop } from '../../src/core/transfer';
import { ShellChannel } from '../../src/host/channel';
import { start } from '../../src/host/process';

// The loop the app runs on hosts, here in a local sh: everything but ssh.
const tmp = mkdtempSync('/tmp/zmC.');
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
const env = { ...localEnvironment(process.env, process.env.HOME ?? '/'), TMPDIR: tmp };
const channel = (loop = channelLoop) => new ShellChannel(start('/bin/sh', ['-c', loop], env));
const answer = (o: Awaited<ReturnType<ShellChannel['run']>>) => (o.kind === 'answer' ? o.result : null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a shell channel', () => {
  test('answers in order, each with its own output and status', async () => {
    const c = channel();
    const [a, b, d] = await Promise.all([c.run('sleep 0.2; echo a; exit 4', 5000), c.run('echo b >&2', 5000), c.run("printf '\\377'", 5000)]);
    expect([answer(a)?.stdout, answer(a)?.status]).toEqual(['a\n', 4]);
    expect([answer(b)?.stderr, answer(b)?.status]).toEqual(['b\n', 0]);
    expect([...answer(d)?.data ?? []]).toEqual([255]);
    expect(c.pending).toBe(0);
    c.close();
  });

  test('closed, it is dead at once; it has ended once its process has', async () => {
    const c = channel(`trap '' TERM; ${channelLoop}; sleep 0.3`);
    expect(answer(await c.run('echo up', 5000))?.stdout).toBe('up\n');
    let ended = false;
    void c.ended.then(() => { ended = true; });
    c.close();
    expect([c.isDead, ended, c.hasEnded]).toEqual([true, false, false]);
    await c.ended;
    expect([ended, c.hasEnded]).toEqual([true, true]);
  });

  test("a script's own 255 is the script's, not ssh's", async () => {
    const c = channel();
    const r = answer(await c.run('exit 255', 5000));
    expect(r?.status).toBe(255);
    expect(r?.overSSH).toBe(false);
    c.close();
  });

  test('one request goes at a time: the next is sent once the answer is in', async () => {
    const c = channel();
    const first = c.run(`sleep 0.4; echo one >${tmp}/order`, 5000);
    await sleep(50);
    expect(c.pending).toBe(2 - 1);
    const second = c.run(`cat ${tmp}/order`, 5000);
    expect(c.pending).toBe(2);
    await first;
    expect(answer(await second)?.stdout).toBe('one\n');
    c.close();
  });

  test('past its time the channel ends: the request written may have run, the ones queued have not', async () => {
    const c = channel();
    const slow = c.run('sleep 5', 300);
    const queued = c.run('echo never', 5000);
    expect(await slow).toEqual({ kind: 'lost', mayHaveRun: true, timedOut: true });
    expect(await queued).toEqual({ kind: 'lost', mayHaveRun: false, timedOut: false });
    expect(c.isDead).toBe(true);
    expect(await c.run('echo', 5000)).toEqual({ kind: 'lost', mayHaveRun: false, timedOut: false });
  });

  test('a channel that dies mid-request', async () => {
    const c = channel();
    const r = c.run('kill -9 $PPID; sleep 1', 5000);
    expect(await r).toEqual({ kind: 'lost', mayHaveRun: true, timedOut: false });
  });

  test('a loop that never got ready ran nothing', async () => {
    const c = channel('exit 3');
    expect(await c.run('echo hi', 5000)).toEqual({ kind: 'lost', mayHaveRun: false, timedOut: false });
  });

  test("a login script's output before the loop is dropped", async () => {
    const c = channel(`echo motd; ${channelLoop}`);
    expect(answer(await c.run('echo hi', 5000))?.stdout).toBe('hi\n');
    c.close();
  });

  // (A loop killed with SIGKILL, as above, leaves its folder: nothing can run then.)
  test('its folder on the host goes when it closes', async () => {
    const folders = () => readdirSync(tmp).filter((f) => f.startsWith('zm-chan.'));
    const before = folders();
    const c = channel();
    await c.run('true', 5000);
    const mine = folders().filter((f) => !before.includes(f));
    expect(mine).toHaveLength(1);
    c.close();
    await sleep(300);
    expect(folders()).not.toContain(mine[0]);
  });
});
