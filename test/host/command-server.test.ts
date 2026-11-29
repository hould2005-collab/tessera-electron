// The command server with handlers of the test's own, driven by the real `tessera` script and
// by raw connections: what it answers, the cap per socket, a caller leaving, a socket closing.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { replyOK, replyTimedOut, type CLIReply } from '../../src/core/cli';
import { cliScript, socketFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { CommandServer, tooMany, type Asked } from '../../src/host/command-server';

const root = mkdtempSync('/tmp/zmT.');
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const side = hostSide(testProfile(root, 1), 'test');
const home = join(root, 'h');
const sockets = join(home, socketFolder(side));
const script = join(root, 'tessera');
writeFileSync(script, cliScript(side));

let n = 0;
/** A server on a socket of its own in `sockets/` (as a host's forwarded one is). */
async function server(handler: (a: Asked) => Promise<CLIReply>, o: { maxConcurrent?: number; readTimeoutMs?: number } = {}) {
  const name = `s${String(n++)}`;
  const s = new CommandServer(handler, o);
  const path = join(sockets, `${name}.sock`);
  expect(await s.listen(name, path)).toBeNull();
  return { s, name, path };
}

const run = (args: string[], env: Record<string, string> = {}) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
  const p = spawn('/bin/sh', [script, ...args], { cwd: root, env: { HOME: home, PATH: '/usr/bin:/bin', ...env } });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  p.on('error', reject);
  p.on('close', (status) => { resolve({ status, out, err }); });
  p.stdin.end();
});

/** Sends raw bytes and answers what came back. */
const raw = (path: string, bytes: string) => new Promise<string>((resolve) => {
  const c = connect(path);
  let got = '';
  c.setEncoding('utf8').on('data', (d: string) => { got += d; });
  c.on('close', () => { resolve(got); });
  c.on('error', () => undefined);
  c.write(bytes);
});

const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  expect(f()).toBe(true);
};

describe('the command server', () => {
  test('a request through the script: the socket it came in on, the fields, the answer', async () => {
    const seen: Asked[] = [];
    const { s, name } = await server((a) => { seen.push(a); return Promise.resolve(replyOK(`hi ${a.request.args.join(',')}`)); });
    const r = await run(['sessions', '--json'], { ZELLIJ_SESSION_NAME: 'x', ZELLIJ_PANE_ID: '4' });
    expect([r.status, r.out]).toEqual([0, 'hi sessions,--json\n']);
    expect(seen.map((a) => [a.socket, a.request.via, a.request.session, a.request.pane])).toEqual([[name, name, 'x', '4']]);
    await s.close(name);
  });

  test('its folder is 0700 and the socket 0600; a stale socket is taken over; closing removes it', async () => {
    const path = join(sockets, 'stale.sock');
    spawnSync('python3', ['-c', 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])', path]);
    const s = new CommandServer(() => Promise.resolve(replyOK()));
    expect(await s.listen('stale', path)).toBeNull();
    expect([statSync(sockets).mode & 0o777, statSync(path).mode & 0o777]).toEqual([0o700, 0o600]);
    expect(s.listening('stale')).toBe(true);
    await s.close('stale');
    expect(() => statSync(path)).toThrow();
  });

  test("what isn't an HTTP request gets a 400, and the script's exit codes follow the status", async () => {
    const { s, name, path } = await server(() => Promise.resolve(replyTimedOut('still working')));
    expect(await raw(path, 'hello\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 [^\r]*\r\n[\s\S]*Not an HTTP request\.$/);
    const r = await run(['wait', 'x']);
    expect([r.status, r.err]).toEqual([124, 'still working\n']);
    await s.close(name);
  });

  test('a request that never arrives whole is dropped after the read timeout', async () => {
    const { s, name, path } = await server(() => Promise.resolve(replyOK()), { readTimeoutMs: 200 });
    expect(await raw(path, 'POST /run HTTP/1.1\r\nContent-Length: 50\r\n\r\nargs=')).toBe('');
    await s.close(name);
  });

  test('more at once than the cap are turned away, and the rest still answer', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => { release = r; });
    let started = 0;
    const { s, name } = await server(async () => { started++; await held; return replyOK('done'); }, { maxConcurrent: 2 });
    const first = [run(['a']), run(['b'])];
    await until(() => started === 2);
    const third = await run(['c']);
    expect([third.status, third.err]).toEqual([1, `${tooMany}\n`]);
    release();
    expect((await Promise.all(first)).map((r) => [r.status, r.out])).toEqual([[0, 'done\n'], [0, 'done\n']]);
    await s.close(name);
  });

  test('a caller that leaves is noticed', async () => {
    const got: { a: Asked | null } = { a: null };
    const { s, name, path } = await server(async (a) => {
      got.a = a;
      while (!a.gone()) await new Promise((r) => setTimeout(r, 20));
      return replyOK('nobody hears this');
    });
    const c = connect(path);
    c.on('error', () => undefined);
    const body = 'arg=wait';
    c.write(`POST /run HTTP/1.1\r\nContent-Length: ${String(body.length)}\r\n\r\n${body}`);
    await until(() => got.a !== null);
    expect(got.a?.gone()).toBe(false);
    c.destroy();
    await until(() => got.a?.gone() === true);
    await s.close(name);
  });

  test('closing a socket tells requests under way, which still answer', async () => {
    let waiting = false;
    const { s, name } = await server(async (a) => {
      waiting = true;
      while (!a.closing()) await new Promise((r) => setTimeout(r, 20));
      return replyOK('closing');
    });
    const r = run(['wait', 'x']);
    await until(() => waiting);
    await s.close(name);
    expect(await r).toEqual({ status: 0, out: 'closing\n', err: '' });
  });

  test('a handler that fails answers 409, and the socket keeps working', async () => {
    const { s, name } = await server((a) => (a.request.args[0] === 'boom' ? Promise.reject(new Error('oops')) : Promise.resolve(replyOK('fine'))));
    expect(await run(['boom'])).toEqual({ status: 1, out: '', err: 'Tessera failed: oops\n' });
    expect((await run(['ok'])).out).toBe('fine\n');
    await s.close(name);
  });
});

describe('sockets', () => {
  test("the Mac's script never finds a host's socket: they are in a folder of their own", async () => {
    const s = new CommandServer((a) => Promise.resolve(replyOK(a.socket)));
    mkdirSync(join(sockets, 'hosts'), { recursive: true });
    expect(await s.listen('1a2b3c4d', join(sockets, 'hosts', '1a2b3c4d.sock'))).toBeNull();
    const r = await run(['x']);
    expect(r.status).toBe(3);
    await s.closeAll();
  });
});
