// M5 step 0: the real codex app-server, in a CODEX_HOME of its own, against the stand-in model.
// Run through run.sh. node drive.mjs SCENARIO OUT.jsonl (env: CODEX_BIN, CODEX_HOME, WORK, THREAD)
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers';

const [scenario, out] = process.argv.slice(2);
writeFileSync(out, '');
const log = (dir, msg) => appendFileSync(out, `${JSON.stringify({ dir, at: Date.now(), msg })}\n`);

function start() {
  const p = spawn(process.env.CODEX_BIN, ['app-server'], { env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  p.stderr.on('data', (d) => appendFileSync(`${out}.stderr`, d));
  const waiting = new Map();
  const seen = [];
  const watchers = [];
  let next = 1;
  createInterface({ input: p.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { log('bad', line); return; }
    log('in', m);
    if (m.id !== undefined && m.method === undefined) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
    const w = watchers.find((x) => x.test(m));
    if (w) { watchers.splice(watchers.indexOf(w), 1); w.resolve(m); } else seen.push(m);
  });
  const exited = new Promise((r) => p.on('exit', (code, sig) => { log('exit', { code, sig }); r(); }));
  return {
    p, exited,
    send(m) { log('out', m); p.stdin.write(`${JSON.stringify(m)}\n`); },
    request(method, params) { const id = next++; const m = { id, method, params }; return new Promise((r) => { waiting.set(id, r); this.send(m); }); },
    notify(method, params) { this.send(params === undefined ? { method } : { method, params }); },
    respond(id, result) { this.send({ id, result }); },
    when(test, ms = 20000) {
      const hit = seen.find(test); if (hit) { seen.splice(seen.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((resolve, reject) => { const w = { test, resolve }; watchers.push(w); setTimeout(() => { const i = watchers.indexOf(w); if (i >= 0) { watchers.splice(i, 1); reject(new Error(`timed out waiting (${ms} ms)`)); } }, ms); });
    },
    async init() {
      const r = await this.request('initialize', { clientInfo: { name: 'tessera-step0', title: 'Tessera step 0', version: '0.0.0' }, capabilities: { experimentalApi: false, requestAttestation: false } });
      this.notify('initialized');
      return r;
    },
  };
}
const text = (t) => [{ type: 'text', text: t, text_elements: [] }];
const completed = (m) => m.method === 'turn/completed';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function main() {
  if (scenario === 'turns') {
    const c = start();
    await c.init();
    const t = await c.request('thread/start', { cwd: process.env.WORK, approvalPolicy: 'untrusted' });
    const threadId = t.result?.thread?.id;
    writeFileSync(`${out}.thread`, String(threadId));
    await c.request('turn/start', { threadId, input: text('hello') });
    await c.when(completed);
    await c.request('turn/start', { threadId, input: text('run: touch made-yes') });
    const ask1 = await c.when((m) => m.id !== undefined && m.method?.includes('requestApproval'));
    c.respond(ask1.id, { decision: 'accept' });
    await c.when(completed);
    await c.request('turn/start', { threadId, input: text('run: touch made-no') });
    const ask2 = await c.when((m) => m.id !== undefined && m.method?.includes('requestApproval'));
    c.respond(ask2.id, { decision: 'decline' });
    await c.when(completed);
    const slow = await c.request('turn/start', { threadId, input: text('slow') });
    await c.when((m) => m.method === 'item/agentMessage/delta');
    await c.when((m) => m.method === 'item/agentMessage/delta');
    await c.request('turn/interrupt', { threadId, turnId: slow.result?.turn?.id });
    await c.when(completed);
    await c.request('thread/list', {});
    await c.request('thread/read', { threadId, includeTurns: true });
    c.p.stdin.end();
    await Promise.race([c.exited, sleep(3000)]);
    c.p.kill();
  } else if (scenario === 'kill-mid-turn') {
    const threadId = process.env.THREAD;
    const c = start();
    await c.init();
    await c.request('thread/resume', { threadId, approvalPolicy: 'untrusted' });
    await c.request('turn/start', { threadId, input: text('slow') });
    await c.when((m) => m.method === 'item/agentMessage/delta');
    c.p.kill('SIGKILL');
    await c.exited;
    const d = start();
    await d.init();
    await d.request('thread/resume', { threadId, approvalPolicy: 'untrusted' });
    await d.request('turn/start', { threadId, input: text('run: touch made-after') });
    await d.when((m) => m.id !== undefined && m.method?.includes('requestApproval'));
    d.p.kill('SIGKILL');
    await d.exited;
    const e = start();
    await e.init();
    await e.request('thread/resume', { threadId, approvalPolicy: 'untrusted' });
    await sleep(1500);
    e.p.stdin.end();
    await Promise.race([e.exited, sleep(3000)]);
    e.p.kill();
  }
}
main().then(() => process.exit(0), (err) => { log('error', String(err?.stack ?? err)); console.error(err); process.exit(1); });
