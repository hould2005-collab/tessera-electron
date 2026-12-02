import { PassThrough } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { JsonRpcConnection, rpcCodes, type JsonRpcOptions } from '../../src/host/json-rpc';

/** A connection over streams: `from` is what the other side writes, `sent` what it was sent. */
function pair(o: JsonRpcOptions = {}) {
  const from = new PassThrough();
  const to = new PassThrough();
  const sent: unknown[] = [];
  let rest = '';
  to.on('data', (b: Buffer) => {
    rest += b.toString('utf8');
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines) sent.push(JSON.parse(l));
  });
  const logged: string[] = [];
  const rpc = new JsonRpcConnection(from, to, { log: (l) => logged.push(l), ...o });
  const write = (m: unknown) => from.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`);
  return { rpc, from, sent, logged, write };
}

const tick = () => new Promise<void>((r) => { setImmediate(r); });

describe('JsonRpcConnection', () => {
  test('a request and its answer, an error answer, and a notification out', async () => {
    const { rpc, sent, write } = pair();
    const a = rpc.request('thread/start', { cwd: '/p' });
    const b = rpc.request('turn/start', {});
    rpc.notify('initialized');
    await tick();
    expect(sent).toEqual([
      { jsonrpc: '2.0', id: 1, method: 'thread/start', params: { cwd: '/p' } },
      { jsonrpc: '2.0', id: 2, method: 'turn/start', params: {} },
      { jsonrpc: '2.0', method: 'initialized' },
    ]);
    write({ id: 2, error: { code: -32600, message: 'no thread' } });
    write({ id: 1, result: { thread: { id: 't' } } });
    expect(await a).toEqual({ ok: true, result: { thread: { id: 't' } } });
    expect(await b).toEqual({ ok: false, error: { code: -32600, message: 'no thread', data: undefined } });
  });

  test("the other side's notifications and requests, with number and string ids; answered", async () => {
    const { rpc, sent, write } = pair();
    const got: unknown[] = [];
    rpc.onNotification = (method, params) => got.push(['n', method, params]);
    rpc.onRequest = (id, method) => {
      got.push(['r', id, method]);
      if (id === 0) rpc.respond(id, { decision: 'accept' });
      else rpc.respondError(id, rpcCodes.methodNotFound, 'not supported');
    };
    write({ method: 'turn/started', params: { turn: { id: 't' } } });
    write({ id: 0, method: 'item/commandExecution/requestApproval', params: {} });
    write({ id: 'x', method: 'item/tool/requestUserInput', params: {} });
    await tick();
    expect(got).toEqual([['n', 'turn/started', { turn: { id: 't' } }], ['r', 0, 'item/commandExecution/requestApproval'], ['r', 'x', 'item/tool/requestUserInput']]);
    expect(sent).toEqual([
      { jsonrpc: '2.0', id: 0, result: { decision: 'accept' } },
      { jsonrpc: '2.0', id: 'x', error: { code: -32601, message: 'not supported' } },
    ]);
  });

  test('a request whose id is no id is answered with an error, not taken for a notification and left waiting', async () => {
    const { rpc, sent, logged, write } = pair();
    const got: unknown[] = [];
    rpc.onNotification = (method) => got.push(['n', method]);
    rpc.onRequest = (id, method) => got.push(['r', id, method]);
    write({ id: 1.5, method: 'session/request_permission', params: {} });
    write({ id: [1], method: 'fs/read_text_file', params: {} });
    write({ id: {}, method: 'x' });
    // No id, or null: a notification, as ever.
    write({ id: null, method: 'session/update' });
    write({ method: 'session/update' });
    await tick();
    await tick();
    const error = { code: rpcCodes.invalidRequest, message: 'the id must be a string or a whole number' };
    expect(sent).toEqual([{ jsonrpc: '2.0', id: 1.5, error }, { jsonrpc: '2.0', id: null, error }, { jsonrpc: '2.0', id: null, error }]);
    expect(got).toEqual([['n', 'session/update'], ['n', 'session/update']]);
    expect(logged).toHaveLength(3);
  });

  test('a message split across reads, and several in one', async () => {
    const { rpc, from } = pair();
    const got: string[] = [];
    rpc.onNotification = (method) => got.push(method);
    const two = `${JSON.stringify({ method: 'a' })}\r\n${JSON.stringify({ method: 'b' })}\n`;
    from.write(two.slice(0, 5));
    from.write(two.slice(5, 20));
    from.write(two.slice(20));
    await tick();
    expect(got).toEqual(['a', 'b']);
  });

  test('before the marker, lines are logged and dropped; the marker says what started', async () => {
    const { rpc, write, logged } = pair({ marker: 'READY' });
    const got: string[] = [];
    rpc.onNotification = (method) => got.push(method);
    write('Last login: today');
    write({ method: 'too early' });
    write('READY /opt/bin/codex');
    write({ method: 'after' });
    expect(await rpc.ready).toBe(true);
    await tick();
    expect([rpc.readyText, got, logged]).toEqual(['/opt/bin/codex', ['after'], ['Last login: today', '{"method":"too early"}']]);
  });

  test('what is not a message is logged and passed over', async () => {
    const { rpc, write, logged } = pair();
    const got: string[] = [];
    rpc.onNotification = (method) => got.push(method);
    write('not json');
    write('[1,2]');
    write({ id: 99, result: {} });
    write({ id: 'nobody', result: {} });
    write({ method: 'still here' });
    await tick();
    expect(got).toEqual(['still here']);
    expect(logged).toEqual(['not JSON: not json', 'not a message: [1,2]', 'an answer to no request: {"id":99,"result":{}}', 'an answer to no request: {"id":"nobody","result":{}}']);
  });

  test('a line past the limit ends it, and what waits fails with why', async () => {
    const { rpc, from } = pair({ maxLine: 100 });
    let why = '';
    rpc.onClose = (w) => { why = w; };
    const waiting = rpc.request('thread/start', {});
    from.write('x'.repeat(60));
    from.write('x'.repeat(60));
    const a = await waiting;
    expect([a.ok, why, rpc.closed]).toEqual([false, 'a message was longer than 100 bytes', true]);
    expect(await rpc.request('again', {})).toEqual({ ok: false, error: { code: rpcCodes.connectionClosed, message: why } });
  });

  test('its output ending ends it; a request times out on its own', async () => {
    const { rpc, from } = pair({ marker: 'READY' });
    const late = rpc.request('slow', {}, 20);
    expect(await late).toEqual({ ok: false, error: { code: rpcCodes.timedOut, message: 'slow had no answer in 0 s' } });
    from.end();
    expect(await rpc.ready).toBe(false);
    expect(rpc.why).toBe('it closed its output');
  });

  test('a handler that closes it stops the rest of the read', async () => {
    const { rpc, from } = pair();
    const got: string[] = [];
    rpc.onNotification = (method) => { got.push(method); rpc.close('enough'); };
    from.write(`${JSON.stringify({ method: 'a' })}\n${JSON.stringify({ method: 'b' })}\n`);
    await tick();
    expect(got).toEqual(['a']);
  });
});
