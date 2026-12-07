// `tessera` on a hold session (M7 step 7, its second part), against a `hold link` in memory
// (test/support/sim-hold.ts): the store, the command server and the real script, run as a hold
// pane's program runs it, with `TESSERA_SESSION` and `TESSERA_PANE`. Where it ran, a target of
// "." and "#N", and each pane verb down to the frames hold is sent. The real hold is
// test/thismac/hold-tessera.test.ts.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { commandResult } from '../../src/core/command-result';
import { localEnvironment } from '../../src/core/environment';
import { holdVersionLine } from '../../src/core/hold';
import { holdProtocol } from '../../src/core/hold-frames';
import type { SessionHolder } from '../../src/core/holder';
import { binFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { shq } from '../../src/core/shell';
import { stateText } from '../../src/core/state-file';
import { HoldHolder } from '../../src/host/hold-holder';
import type { HolderHost } from '../../src/host/holder-host';
import { Host, type HostEvents } from '../../src/host/host';
import { fakePlatform } from '../app/fakes';
import { simHold } from '../support/sim-hold';

// Under /tmp: a socket path must fit in 104 bytes.
const root = mkdtempSync('/tmp/zmT.');
const MAC = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEE01';
const profile = testProfile(join(root, 'p'), 1);
const side = hostSide(profile, 'Tessera test');
const home = join(root, 'mac');
const binaries = join(root, 'hold');
const carried = { build: 'b2', protocol: holdProtocol };
mkdirSync(binaries);
writeFileSync(join(binaries, 'hold-darwin-arm64'), 'the bytes');
writeFileSync(join(binaries, 'manifest.json'), JSON.stringify({ ...carried, targets: { 'darwin-arm64': { file: 'hold-darwin-arm64', size: 9, sha256: 'x' } } }));

const sim = simHold();
const killed: string[] = [];
const proj = nameForDisplayPath('~/proj'), other = nameForDisplayPath('~/other');

/** This Mac with nothing to reach: every session is the stand-in hold's, through a real HoldHolder. */
class OnSim extends Host {
  holder: HoldHolder | null = null;
  override connect(): void { /* nothing to reach */ }
  override get state(): Host['state'] { return { kind: 'ready' }; }
  protected override of(): SessionHolder { if (this.holder === null) throw new Error('no holder'); return this.holder; }
}

function onSim(c: ConstructorParameters<typeof Host>[0], deps: ConstructorParameters<typeof Host>[1], events: HostEvents): Host {
  const h = new OnSim(c, deps, events);
  h.home = '/home/zm';
  const host: HolderHost = {
    name: c.name, isLocal: true, side, home: '/home/zm', state: { kind: 'ready' },
    run: (script) => {
      // `hold kill`: the session goes from the stand-in, and the script is kept to look at.
      if (script.includes('" kill ')) {
        killed.push(script);
        for (const name of sim.sessions.keys()) if (script.includes(shq(name))) sim.sessions.delete(name);
      }
      if (!script.includes('" list ')) return Promise.resolve(commandResult({ status: 0, overSSH: false, stdout: `${holdVersionLine(carried)}\n` }));
      const lines = [...sim.sessions].map(([name, panes]) => JSON.stringify({ name, socket: name, folder: '/p', created: 1, ...carried, clients: 0, panes: panes.map((p) => ({ id: p.id, ended: p.ended })) }));
      return Promise.resolve(commandResult({ status: 0, overSSH: false, stdout: lines.join('\n') }));
    },
    runDirect: () => Promise.resolve(commandResult({ status: 0, overSSH: false })),
    stream: () => ({ ok: false, message: 'none' }),
    duplex: (script, to) => sim.duplex(script, to),
    reconnect: () => undefined, now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    log: () => undefined,
    events: {
      listed: () => { h.live = [...holder.live]; events.listed(h); },
      agentsChanged: () => { const before = h.agents; h.agents = holder.agents; events.agentsChanged(h, before); },
      agentsPolled: () => { events.agentsPolled(h); },
    },
  };
  const holder = new HoldHolder(host, { binaries, system: () => 'Darwin arm64', pollMs: 15 });
  h.holder = holder;
  holder.ready(() => true);
  return h;
}

let store: Store;
const script = () => join(home, binFolder(side), 'tessera');
/** `tessera` as a program in a hold pane runs it; with no `pane`, as one outside any session does. */
const tessera = (args: string[], pane?: { session: string; pane: number }, stdin?: string) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
  const where = pane === undefined ? {} : { TESSERA_SESSION: pane.session, TESSERA_PANE: String(pane.pane) };
  const p = spawn('/bin/sh', [script(), ...args], { cwd: root, env: { HOME: home, PATH: '/usr/bin:/bin', ...where } });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  p.on('error', reject);
  p.on('close', (status) => { resolve({ status, out, err }); });
  p.stdin.end(stdin ?? '');
});
const until = async (f: () => boolean) => {
  for (let i = 0; i < 500 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

beforeAll(async () => {
  mkdirSync(profile.folders.support, { recursive: true });
  writeFileSync(join(profile.folders.support, 'state.json'), stateText({
    hosts: [{ id: MAC, name: 'This Mac', kind: 'local', target: null, tokenName: null, fullAccess: false }],
    folders: { [MAC]: [{ path: '~/proj', lastOpened: null }, { path: '~/other', lastOpened: null }] },
  }));
  sim.add(proj);
  sim.add(other);
  store = await Store.start({ profile, platform: fakePlatform(), env: localEnvironment(process.env, home), isolated: null, writtenBy: 'Tessera test', home, host: onSim });
  await until(() => store.hosts[0]?.status(proj) === 'running' && store.hosts[0].status(other) === 'running');
});
afterAll(async () => {
  (store.hosts[0] as OnSim).holder?.away();
  await store.shutdown();
  rmSync(root, { recursive: true, force: true });
});

const here = { session: proj, pane: 1 };

describe('where it ran', () => {
  test("context: the session and pane hold gave the pane's program; outside a pane, neither", async () => {
    expect(JSON.parse((await tessera(['context', '--json'], here)).out)).toMatchObject({ host: 'This Mac', session: 'thismac:~/proj', pane: 'thismac:~/proj#1' });
    // What isn't known is left out.
    expect(Object.keys(JSON.parse((await tessera(['context', '--json'])).out) as object).sort()).toEqual(['access', 'app', 'cwd', 'host']);
  });

  test('a session Tessera doesn\'t list is said by its name, and no other is taken for it', async () => {
    expect(Object.keys(JSON.parse((await tessera(['context', '--json'], { session: 'gone', pane: 3 })).out) as object).sort()).toEqual(['access', 'app', 'cwd', 'host']);
    expect(await tessera(['read', '.'], { session: 'gone', pane: 3 })).toMatchObject({ status: 1, err: "Tessera doesn't list this terminal's session (gone).\n" });
  });

  test('"#N" is a pane of the session it ran in; "." the session, whose pane has to be named while it has no agent', async () => {
    sim.output(proj, 1, 'first line\r\n');
    await until(() => sim.pane(proj, 1).standby.length + (sim.pane(proj, 1).driver === null ? 0 : 1) > 0);
    expect(await tessera(['read', '#1'], here)).toMatchObject({ status: 0, out: 'first line\n' });
    expect(await tessera(['read', '.'], here)).toMatchObject({ status: 1, err: 'thismac:~/proj has no agent: name a pane, as in thismac:~/proj#1.\n' });
    expect(await tessera(['read', '#1'])).toMatchObject({ status: 1, err: "This terminal isn't in a session Tessera shows: name one.\n" });
    // From another session's pane, by name.
    expect(await tessera(['read', '~/proj#1'], { session: other, pane: 1 })).toMatchObject({ status: 0, out: 'first line\n' });
  });
});

describe('the pane verbs, from the pane next to it', () => {
  const input = () => sim.pane(proj, 1).input;
  test('send pastes and presses Return; type, keys and write as they are', async () => {
    expect(await tessera(['send', '#1', 'echo hi'], here)).toMatchObject({ status: 0, err: '' });
    expect(input()).toBe('echo hi\r');
    expect((await tessera(['type', '#1', 'abc'], here)).status).toBe(0);
    expect((await tessera(['keys', '#1', 'Ctrl c', 'Up', 'Enter'], here)).status).toBe(0);
    expect((await tessera(['write', '#1', '-'], here, '\x1b[A\x00z')).status).toBe(0);
    expect(input()).toBe('echo hi\rabc\x03\x1b[A\r\x1b[A\x00z');
    expect(await tessera(['keys', '#1', 'Super a'], here)).toMatchObject({ status: 1, err: "“Super a” can't be written to a program in this kind of session.\n" });
    expect(await tessera(['send', '#7', 'x'], here)).toMatchObject({ status: 1, err: `${proj} has no pane 7.\n` });
  });

  test('wait --match and watch read the screen the app keeps for the pane', async () => {
    const waiting = tessera(['wait', '#1', '--match', 'built ok', '--timeout', '20'], here);
    sim.output(proj, 1, 'built ok\r\n');
    expect(await waiting).toMatchObject({ status: 0, out: expect.stringContaining('built ok') as unknown });
    // The pane ends: the watch does too, and says so.
    const watching = tessera(['watch', '#1'], here);
    sim.output(proj, 1, 'last words\r\n');
    await new Promise((r) => setTimeout(r, 300));
    sim.end(proj, 1, 0);
    sim.gone(proj, 1);
    const w = await watching;
    expect(w.out).toContain('last words');
    expect([w.status, w.err]).toEqual([0, 'thismac:~/proj ended.\n']);
  });
});

describe('agents and tabs', () => {
  test("an agent in the session: the session's name means its pane; wait and seen go by hold's facts", async () => {
    await until(() => (sim.pane(other, 1).standby.length + (sim.pane(other, 1).driver === null ? 0 : 1)) > 0);
    sim.facts(other, 1, { title: '', front: 'codex', reports: [{ id: '', state: 'working', app: 'codex', at: 1000 }] });
    await until(() => store.hosts[0]?.agents.get(other)?.[0]?.state === 'working');
    const at = { session: other, pane: 1 };
    expect((await tessera(['agents'], at)).out).toMatch(/^thismac:~\/other#1\s+codex\s+working/m);
    const waiting = tessera(['wait', '.', '--timeout', '20'], at);
    await new Promise((r) => setTimeout(r, 200));
    sim.facts(other, 1, { title: '', front: 'codex', reports: [{ id: '', state: 'done', app: 'codex', msg: 'All done', at: Date.now() }] });
    expect(await waiting).toMatchObject({ status: 0, out: 'thismac:~/other#1 done: All done\n' });
    const before = sim.pane(other, 1).looked;
    expect((await tessera(['seen', '#1'], at)).status).toBe(0);
    await until(() => sim.pane(other, 1).looked > before);
  });

  test('quit ".": the session it ran in is ended', async () => {
    expect(await tessera(['quit', '.'], { session: other, pane: 1 })).toMatchObject({ status: 0, err: '' });
    expect(killed.map((k) => k.includes(shq(other)))).toEqual([true]);
    expect(store.hosts[0]?.status(other)).toBe('closed');
  });
});
