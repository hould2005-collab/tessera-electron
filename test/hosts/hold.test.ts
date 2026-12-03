// hold on the Docker hosts with the switch on (M7 step 5, commit 3): the Linux binary sent over
// ssh and written under dash (Debian) and busybox (Alpine), a session that outlives the ssh
// connection that started it, and no second write by the same build. And its link (commit 4):
// one ssh session of the connection, a pane written and read through it, and started again
// when it is killed on the host.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as holdCore from '../../src/core/hold';
import * as holdScripts from '../../src/core/hold-scripts';
import { asInt, asObject, asObjects, asString, parseJSON } from '../../src/core/json';
import { hostSide, testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { shq } from '../../src/core/shell';
import { builtHold, hostKit, isState, terminal, type Kit } from '../support/host-kit';
import { leftoverContainers, startHost, type HostKind, type TestHost } from './docker';

const hold = { ...holdCore, ...holdScripts };

describe.each<HostKind>(['debian', 'alpine'])('hold on %s, switched on', (kind) => {
  const { manifest } = builtHold();
  let h: TestHost, k: Kit;
  const profile = () => testProfile(h.root, 8282);
  const side = () => hostSide(profile(), 'Tessera test');
  const bin = () => `"$HOME/${hold.holdPath(side())}"`, sockets = () => `"$HOME/${hold.holdFolder(side())}"`;
  const open = () => hostKit({ kind: 'ssh', target: h.alias, profile: profile(), env: h.env, isolated: h.isolated, hold: true });
  /** Ready, and then hold's check done: it comes after, and holds nothing up. */
  const connect = async (kit: Kit) => {
    kit.host.connect();
    await kit.until(() => isState(kit.host, 'ready'), 60_000);
    await kit.until(() => kit.host.holdState?.state !== 'unknown', 60_000);
  };
  /** What hold itself lists, asked in the container, apart from the app and its ssh. */
  const listed = () => h.exec(`${bin()} list -d ${sockets()}`).stdout.split('\n').filter((l) => l !== '').map((l) => asObject(parseJSON(l)) ?? {});
  const alive = (pid: number) => h.exec(`kill -0 ${String(pid)}`).status === 0;
  const name = nameForDisplayPath('~/hold proj');

  beforeAll(async () => {
    h = await startHost(kind);
    k = open();
  });
  afterAll(async () => { await k.host.stop(); h.stop(); });

  test('connecting sends the Linux binary, and it says the build the app carries', async () => {
    expect(h.exec(`test -e ${bin()}`).status).not.toBe(0);
    await connect(k);
    const target = hold.holdTarget(k.host.system);
    expect(target).toEqual({ ok: true, value: `linux-${process.arch === 'arm64' ? 'arm64' : 'amd64'}` });
    expect(k.host.holdState).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 1 });
    expect(h.exec(`${bin()} version`).stdout.trim()).toBe(hold.holdVersionLine(manifest));
    // The bytes that arrived are the ones built: the same size, executable, and nothing left beside it.
    const size = manifest.targets[target.ok ? target.value : '']?.size;
    expect(h.exec(`wc -c < ${bin()} | tr -d ' '; ls "$HOME/${side().folder}/bin"; test -x ${bin()} && echo runs`).stdout).toBe(`${String(size)}\nhold\ntessera\nruns\n`);
    expect(k.rec.log).toContain(`${h.alias}: wrote hold ${manifest.build}`);
  });

  test("its scripts ran under the host's own sh, and parse there", () => {
    const sh = h.exec('readlink -f /bin/sh').stdout.trim();
    expect(sh).toMatch(kind === 'debian' ? /dash$/ : /busybox$/);
    const scripts = [hold.holdVersionScript(side()), hold.installHoldScript(side(), 3, manifest), hold.holdList(side()),
      hold.holdNew(side(), "it's x", "/home/zm/it's x"), hold.holdKill(side(), "it's x"), hold.holdLink(side())];
    for (const s of scripts) expect(h.exec(`printf '%s\\n' ${shq(s)} | sh -n`)).toMatchObject({ status: 0, stderr: '' });
  });

  test('a session starts in hold, in its folder', async () => {
    expect(h.exec('mkdir -p "$HOME/hold proj"').status).toBe(0);
    expect(await k.host.startSession('~/hold proj')).toBeNull();
    expect(k.host.status(name)).toBe('running');
    expect(k.host.live.find((s) => s.name === name)).toMatchObject({ holder: 'hold', exited: false });
    const [s] = listed();
    expect([asString(s?.name), asString(s?.folder), asString(s?.build)]).toEqual([name, '/home/zm/hold proj', manifest.build]);
    expect(asObjects(s?.panes)?.[0]).toMatchObject({ ended: false, folder: '/home/zm/hold proj' });
    expect(await k.host.startSession('~/hold proj')).toBe(`~/hold proj already has a session on ${h.alias}.`);
    expect(await k.host.startSession('~/nowhere')).toBe(`The folder ~/nowhere no longer exists on ${h.alias}.`);
    expect(listed().length).toBe(1);
  });

  test('it outlives its ssh: the connection closed, it runs on; connected again, it is listed, and nothing is written', async () => {
    const s = listed()[0];
    const server = asInt(s?.pid) ?? 0, program = asInt(asObjects(s?.panes)?.[0]?.pid) ?? 0;
    const written = h.exec(`ls -li ${bin()}`).stdout;
    await k.host.stop();
    // No ssh of the test's is left for it to hang on.
    expect(h.exec('ps -o args= 2>/dev/null || ps').stdout).not.toContain('sshd: zm');
    expect([alive(server), alive(program)]).toEqual([true, true]);
    expect(listed().map((x) => asString(x.name))).toEqual([name]);

    k = open();
    await connect(k);
    expect(k.host.holdState).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 0 });
    expect(h.exec(`ls -li ${bin()}`).stdout).toBe(written);
    expect(k.host.live.find((x) => x.name === name)).toMatchObject({ holder: 'hold', exited: false });
    expect(asInt(listed()[0]?.pid)).toBe(server);
  });

  test('the link is one ssh session of the connection: a pane is written and read through it', async () => {
    await k.until(() => k.host.holdLinkUp, 20_000);
    expect(k.host.sessionsInUse('holder')).toBe(1);
    expect(h.exec('ps -o args= 2>/dev/null || ps').stdout.split('\n').filter((l) => l.includes('bin/hold" link') || l.includes('bin/hold link')).length).toBe(1);
    // With no terminal showing the pane, then through one.
    expect(await k.host.send(name, 1, 'echo sent$((40+2))', true)).toBeNull();
    const t = terminal(k, name);
    t.handle.ready(100, 30);
    await k.until(() => t.live, 20_000);
    expect(t.text).toContain('sent42');
    t.type('echo round$((6*7)); stty size\r');
    await k.until(() => t.text.includes('round42') && t.text.includes('30 100'), 20_000);
    expect(await k.host.keys(name, 1, ['e', 'c', 'h', 'o', 'Space', 'k', '$', '(', '(', '1', '+', '1', ')', ')', 'Enter'])).toBeNull();
    await k.until(() => t.text.includes('k2'), 20_000);
    t.handle.stop();
  });

  test('the link killed on the host: the app starts it again, and the pane is replayed', async () => {
    const t = terminal(k, name);
    t.handle.ready(80, 24);
    await k.until(() => t.live, 20_000);
    expect(h.exec("pkill -f 'bin/hol[d] link'").status).toBe(0);
    await k.until(() => t.waits === 1, 20_000);
    await k.until(() => t.live && k.host.holdLinkUp, 30_000);
    expect(t.text).toContain('round42');
    expect(k.host.sessionsInUse('holder')).toBe(1);
    t.type('echo after$((2+3))\r');
    await k.until(() => t.text.includes('after5'), 20_000);
    t.handle.stop();
    // The connection stood all the while.
    expect(isState(k.host, 'ready')).toBe(true);
  });

  test('killed over ssh: its programs end, and nothing lists it', async () => {
    const s = listed()[0];
    const server = asInt(s?.pid) ?? 0, program = asInt(asObjects(s?.panes)?.[0]?.pid) ?? 0;
    expect(await k.host.killSession(name)).toBeNull();
    expect(k.host.status(name)).toBe('closed');
    expect([alive(server), alive(program)]).toEqual([false, false]);
    expect(listed()).toEqual([]);
    expect(await k.host.deleteSession(name)).toBeNull();
  });
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
