// The command server with handlers of the test's own, driven by the real `tessera` script and
// by raw connections: what it answers, the cap per socket, a caller leaving, a socket closing,
// and streamed answers (`watch`) under sh and dash.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { replyNotFound, replyOK, replyTimedOut, replyUsage } from '../../src/core/cli';
import { cliScript, socketFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { CommandServer, tooMany, type Answer, type Asked, type CLIStream } from '../../src/host/command-server';

const root = mkdtempSync('/tmp/zmT.');
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const side = hostSide(testProfile(root, 1), 'test');
const home = join(root, 'h');
const sockets = join(home, socketFolder(side));
const script = join(root, 'tessera');
writeFileSync(script, cliScript(side));

let n = 0;
const open: CommandServer[] = [];
// A test that fails mustn't leave a socket the next one's script would find first.
afterEach(async () => { await Promise.all(open.splice(0).map((s) => s.closeAll())); });
/** A server on a socket of its own in `sockets/` (as a host's forwarded one is). */
async function server(handler: (a: Asked) => Promise<Answer>, o: { maxConcurrent?: number; readTimeoutMs?: number } = {}) {
  const name = `s${String(n++)}`;
  const s = new CommandServer(handler, o);
  open.push(s);
  const path = join(sockets, `${name}.sock`);
  expect(await s.listen(name, path)).toBeNull();
  return { s, name, path };
}

interface Ran { status: number | null; out: string; err: string }
const shell = (sh: string, args: string[], o: { env?: Record<string, string>; input?: Uint8Array; started?: (pid: number) => void } = {}) => new Promise<Ran>((resolve, reject) => {
  const p = spawn(sh, args, { cwd: root, env: { HOME: home, PATH: '/usr/bin:/bin', ...o.env }, detached: true });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  p.on('error', reject);
  p.on('close', (status) => { resolve({ status, out, err }); });
  if (p.pid !== undefined) o.started?.(p.pid);
  p.stdin.end(o.input);
});
const run = (args: string[], env: Record<string, string> = {}) => shell('/bin/sh', [script, ...args], { env });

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

/** A streamed answer that sends `screens`, then waits for `until` before it ends as `end`. */
const streamed = (screens: string[], end: { status: number; message: string }, until: () => boolean = () => true): CLIStream => ({
  async stream(out) {
    for (const x of screens) await out.write(x);
    while (!until()) await new Promise((r) => setTimeout(r, 20));
    return end;
  },
});

describe.each(['/bin/sh', '/bin/dash'])('a streamed answer, under %s', (sh) => {
  test('a problem found first is a normal answer, with its exit code', async () => {
    const answers = [replyNotFound('No such pane.'), replyUsage('which pane?'), replyTimedOut('slow'), replyOK('')];
    const { s, name } = await server(() => Promise.resolve(answers.shift() ?? replyOK()));
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await shell(sh, [script, 'watch', 'x']));
    expect(got).toEqual([
      { status: 1, out: '', err: 'No such pane.\n' },
      { status: 2, out: '', err: 'which pane?\n' },
      { status: 124, out: '', err: 'slow\n' },
      { status: 0, out: '', err: '' },
    ]);
    await s.close(name);
  });

  test("printed as it comes, lines that look like the script's own included, then its end", async () => {
    const screens = ['=== a#3 10:00:00\nline one\n', '\n  indented \\n kept\nZMEND 0 on screen\nZMRC 7\nZMTICK\n'];
    const { s, name } = await server(() => Promise.resolve(streamed(screens, { status: 0, message: 'a#3 closed.' })));
    expect(await shell(sh, [script, 'watch', 'x'])).toEqual({
      status: 0,
      out: '=== a#3 10:00:00\nline one\n\n  indented \\n kept\nZMEND 0 on screen\nZMRC 7\nZMTICK\n',
      err: 'a#3 closed.\n',
    });
    await s.close(name);
  });

  test('Tessera quitting midway ends it with exit 1', async () => {
    let started = false;
    const { s, name } = await server((a) => {
      started = true;
      return Promise.resolve(streamed(['first\n'], { status: 1, message: 'Tessera is quitting.' }, () => a.closing()));
    });
    const r = shell(sh, [script, 'watch', 'x']);
    await until(() => started);
    await new Promise((x) => setTimeout(x, 300));
    await s.close(name);
    expect(await r).toEqual({ status: 1, out: 'first\n', err: 'Tessera is quitting.\n' });
  });

  test('a stream that breaks off is a lost connection, exit 1', async () => {
    const { s, name } = await server(() => Promise.resolve({
      async stream(out) { await out.write('one\n'); throw new Error('gone wrong'); },
    }));
    // A handler that fails midway still ends the stream, saying why.
    expect(await shell(sh, [script, 'watch', 'x'])).toEqual({ status: 1, out: 'one\n', err: 'Tessera failed: gone wrong\n' });
    await s.close(name);
    // A connection cut with no end line.
    const path = join(sockets, `cut${String(n++)}.sock`);
    const cut = createServer((c) => {
      c.once('data', () => { c.write('HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nZMSTREAM\n|one\n'); setTimeout(() => { c.destroy(); }, 100); });
    });
    await new Promise<void>((r) => cut.listen(path, r));
    expect(await shell(sh, [script, 'watch', 'x'])).toEqual({ status: 1, out: 'one\n', err: 'tessera: lost the connection to Tessera.\n' });
    await new Promise<void>((r) => { cut.close(() => { r(); }); });
  });

  test('Ctrl-C: the server sees the caller go, and the stream stops', async () => {
    const seen: { a: Asked | null; ended: boolean } = { a: null, ended: false };
    const { s, name } = await server((a) => {
      seen.a = a;
      return Promise.resolve({
        async stream(out) {
          await out.write('first\n');
          while (!a.gone()) await new Promise((r) => setTimeout(r, 20));
          seen.ended = true;
          return { status: 0, message: 'nobody reads this' };
        },
      });
    });
    let pid = 0;
    const r = shell(sh, [script, 'watch', 'x'], { started: (p) => { pid = p; } });
    await until(() => seen.a !== null);
    await new Promise((x) => setTimeout(x, 300));
    process.kill(-pid, 'SIGINT');
    const got = await r;
    expect(got.out).toBe('first\n');
    await until(() => seen.ended);
    await s.close(name);
  });

  test('`| head -1` ends at the next screen, and the ticks then let curl notice', async () => {
    // Only a write to stdout can find its reader gone, and a tick can't be printed: so the
    // script notices at the next screen after `head` exits, and curl at the tick after that.
    const seen = { ended: false };
    const { s, name } = await server((a) => Promise.resolve({
      async stream(out) {
        await out.write('first\n');
        await new Promise((r) => setTimeout(r, 500));
        await out.write('second\n');
        while (!a.gone()) await new Promise((r) => setTimeout(r, 20));
        seen.ended = true;
        return { status: 0, message: '' };
      },
    }));
    const started = Date.now();
    const r = await shell(sh, ['-c', `${sh} '${script}' watch x | head -1`]);
    expect([r.status, r.out]).toEqual([0, 'first\n']);
    await until(() => seen.ended);
    expect(Date.now() - started).toBeLessThan(4000);
    await s.close(name);
  });

  test('stdin arrives byte for byte, whatever the bytes are', async () => {
    const got: (Uint8Array | null | undefined)[] = [];
    const { s, name } = await server((a) => { got.push(a.request.stdinBytes); return Promise.resolve(replyOK()); });
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0x1b, 0x5b, 0x41, 0x0a, 0x25, 0x2b, 0x26, 0x3d, 0xe4, 0xb8]);
    expect((await shell(sh, [script, 'write', 'x', '-'], { input: bytes })).status).toBe(0);
    expect((await shell(sh, [script, 'sessions'])).status).toBe(0);
    expect(got).toEqual([bytes, null]);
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
