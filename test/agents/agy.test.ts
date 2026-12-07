// The Antigravity CLI installed on this Mac (`npm run check:agents`), where the everyday tests
// have test/support/fake-acp.mjs: `agy acp` started by the app's own launch script and driven by
// the app's own client, in a HOME of its own, so it isn't signed in. Without a sign-in agy
// starts no session, so its turns, tool calls, permissions and replays stay checks by hand
// (docs/TESTING.md); what can be checked is its hello, how it refuses when signed out, and what
// it leaves running.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agentLaunch } from '../../src/core/agent-launch';
import { holdAgentOf } from '../../src/core/hold-agents';
import { AcpClient } from '../../src/host/acp-client';
import { start } from '../../src/host/process';
import { thisMac, type ThisMac } from '../thismac/harness';
import { agentEnv, endAll, installed, leftAfter, named, pause, realBin, repository, until, writeZshrc } from './installed';
import { holdSession, tapped, type WireMessage } from './panes';

const agy = installed('agy');
const say = (what: string, lines: readonly string[]) => { console.log(`[agy ${agy.version ?? ''}] ${what}${lines.length === 0 ? ': none' : `:\n  ${lines.join('\n  ')}`}`); };

/** Each leaf's path and value ("agentCapabilities.loadSession = true"), arrays whole. */
function leaves(v: unknown, at = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0) {
    for (const [k, x] of Object.entries(v)) for (const [p, s] of leaves(x, at === '' ? k : `${at}.${k}`)) out.set(p, s);
  } else out.set(at, JSON.stringify(v));
  return out;
}

/** What the stand-in answers to the app's own `initialize`. */
async function fakeHello(hello: unknown): Promise<unknown> {
  const p = spawn(process.execPath, [join(repository, 'test/support/fake-acp.mjs'), 'acp'], { stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    const answer = new Promise<unknown>((ok) => {
      createInterface({ input: p.stdout }).on('line', (l) => { ok((JSON.parse(l) as { result?: unknown }).result); });
    });
    p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: hello })}\n`);
    return await answer;
  } finally {
    p.kill();
  }
}

describe.skipIf(agy.path === null)(named(agy, 'Antigravity (agy)'), () => {
  let mac: ThisMac;
  let env: Record<string, string>;
  let work: string;
  const wire: WireMessage[] = [];
  const clients: AcpClient[] = [];
  const signIn = "Antigravity isn't signed in on This Mac. Run agy in a terminal there to sign in, then try again.";

  beforeAll(async () => {
    mac = await thisMac();
    const bin = realBin(mac.home, agy);
    work = join(mac.home, 'work');
    mkdirSync(work);
    writeZshrc(mac.home, bin);
    env = agentEnv(mac.env, bin);
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await endAll(mac.root);
    mac.stop();
  });

  const connect = async () => {
    const r = await AcpClient.connect(tapped(start('/bin/sh', ['-c', agentLaunch(mac.side, 'agy')], env), wire),
      { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: (l) => { console.log(`[app] ${l}`); } });
    if (!r.ok) throw new Error(`${r.message}\n${r.lastWords ?? ''}`);
    clients.push(r.value);
    return r.value;
  };

  test("agy acp, started by the app's launch script: its hello, as the app reads it, beside the stand-in's", async () => {
    const client = await connect();
    expect(client.path).toBe(join(mac.home, 'agents-bin/agy'));
    const asked = wire.find((w) => !w.fromServer && w.msg.method === 'initialize');
    const said = wire.find((w) => w.fromServer && w.msg.id === asked?.msg.id);
    const result = said?.msg.result as { protocolVersion?: unknown; agentCapabilities?: { loadSession?: unknown }; agentInfo?: { version?: unknown } } | undefined;
    // What the app reads: the protocol, whether it can load a session again, its version.
    expect(result?.protocolVersion).toBe(1);
    expect(result?.agentCapabilities?.loadSession).toBe(true);
    expect(result?.agentInfo?.version).toBe(agy.version);
    expect(client.lost).toBeNull();
    const real = leaves(result), fake = leaves(await fakeHello(asked?.msg.params));
    say('in its hello, not in the stand-in\'s', [...real].filter(([p]) => !fake.has(p)).map(([p, v]) => `${p} = ${v.slice(0, 200)}`));
    say('in the stand-in\'s hello, not in its', [...fake].filter(([p]) => !real.has(p)).map(([p, v]) => `${p} = ${v}`));
    say('in both, but not the same', [...real].filter(([p, v]) => fake.has(p) && fake.get(p) !== v && !p.startsWith('agentInfo.')).map(([p, v]) => `${p}: ${v} (stand-in ${fake.get(p) ?? ''})`));
  });

  test('not signed in: a new conversation, and one opened again, say how to sign in, as the stand-in signed out does', async () => {
    const client = clients[0] ?? await connect();
    expect(await client.startThread(work)).toEqual({ ok: false, message: signIn });
    expect(await client.resumeThread('no-such-session', work)).toEqual({ ok: false, message: signIn });
    const refusals = wire.filter((w) => w.fromServer && 'error' in w.msg).map((w) => JSON.stringify(w.msg.error));
    say('its refusals', refusals);
    // The stand-in's, under FAKE_ACP_SIGNED_OUT: -32000, "Authentication required".
    expect(new Set(refusals)).toEqual(new Set(['{"code":-32000,"message":"Authentication required"}']));
  });

  test('nothing of agy is left running once the app has closed it', async () => {
    for (const c of clients.splice(0)) c.close();
    const left = await leftAfter(mac.root, 10_000);
    say('left running 10 s after the app closed it', left.map((l) => `${String(l.pid)} ${l.command}`));
    expect(left).toEqual([]);
  });

  test('agy in a hold pane, signed out: known as Antigravity; nothing left once its session ends', async () => {
    const h = holdSession(mac.root, env, work, 'agy', [join(mac.home, 'agents-bin/agy')]);
    await until('agy in front', () => { const p = h.pane(); return p.facts !== null && holdAgentOf(p.facts, p) === 'agy'; });
    // Time to draw its first screen and set a title, if it does.
    await pause(3000);
    const p = h.pane();
    say('the pane as hold keeps it', [JSON.stringify({ front: p.facts?.front, title: p.facts?.title, reports: p.facts?.reports, notice: p.facts?.notice })]);
    h.kill();
    const left = await leftAfter(mac.root, 10_000);
    say('left running once its hold session ended', left.map((l) => `${String(l.pid)} ${l.command}`));
    expect(left).toEqual([]);
  });
});
