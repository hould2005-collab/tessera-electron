// hold on This Mac with the switch on (M7 step 5, commit 3), in the test profile's own HOME:
// its binary written on connect, a session started in it, listed again by a new Host (the app
// quit and came back), ended, and no second write by the same build. Nothing shows a hold
// session yet (commit 4), so what runs in it is read from `hold list`.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { holdVersionLine, parseHoldVersion } from '../../src/core/hold';
import { holdFolder, holdPath } from '../../src/core/hold-scripts';
import { nameForDisplayPath } from '../../src/core/session-name';
import { asInt, asObject, asObjects, asString, parseJSON } from '../../src/core/json';
import { builtHold, hostKit, isState, type Kit } from '../support/host-kit';
import { thisMac, type ThisMac } from './harness';

describe('hold on This Mac, switched on', () => {
  const { manifest } = builtHold();
  let mac: ThisMac, kit: Kit;
  const bin = () => join(mac.home, holdPath(mac.side)), sockets = () => join(mac.home, holdFolder(mac.side));
  const sh = (script: string) => {
    const r = spawnSync('/bin/sh', ['-c', script], { env: mac.env, encoding: 'utf8', timeout: 30_000 });
    return { ok: r.status === 0, out: r.stdout };
  };
  /** What hold itself lists, asked apart from the app. */
  const listed = () => sh(`"${bin()}" list -d "${sockets()}"`).out.split('\n').filter((l) => l !== '').map((l) => asObject(parseJSON(l)) ?? {});
  const alive = (pid: number) => spawnSync('kill', ['-0', String(pid)]).status === 0;
  const open = () => hostKit({ kind: 'local', profile: mac.profile, env: mac.env, hold: true, pollMs: 500 });
  /** Ready, and then hold's check done: it comes after, and holds nothing up. */
  const connect = async (k: Kit) => {
    k.host.connect();
    await k.until(() => isState(k.host, 'ready'), 60_000);
    await k.until(() => k.host.holdState?.state !== 'unknown', 60_000);
  };
  const name = nameForDisplayPath('~/hold proj');

  beforeAll(async () => {
    mac = await thisMac();
    kit = open();
  });
  afterAll(async () => {
    // Whatever a failed case left: hold's servers outlive the app by design.
    if (existsSync(bin())) for (const s of listed()) sh(`"${bin()}" kill -d "${sockets()}" -n '${(asString(s.name) ?? '').replaceAll("'", `'\\''`)}'`);
    await kit.host.stop();
    mac.stop();
  });

  test('connecting writes bin/hold in the config folder, and it says the build the app carries', async () => {
    expect(existsSync(bin())).toBe(false);
    await connect(kit);
    expect(kit.host.holdState).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 1 });
    expect(kit.host.fresh).toBe('hold');
    expect(statSync(bin()).mode & 0o777).toBe(0o755);
    expect(sh(`"${bin()}" version`).out.trim()).toBe(holdVersionLine(manifest));
    expect(readdirSync(join(bin(), '..')).sort()).toEqual(['hold', 'tessera']);
    expect(kit.rec.log).toContain(`This Mac: wrote hold ${manifest.build}`);
    // No step of the connect is hold's: the host was ready before it was asked.
    expect(kit.rec.states.filter((s) => s.kind === 'connecting' && /hold/i.test(s.step))).toEqual([]);
  });

  test("a session starts in hold, in its folder, running the sessions' shell", async () => {
    expect(sh('mkdir -p "$HOME/hold proj"').ok).toBe(true);
    expect(await kit.host.startSession('~/hold proj')).toBeNull();
    expect(kit.host.status(name)).toBe('running');
    expect(kit.host.live.find((s) => s.name === name)).toMatchObject({ holder: 'hold', exited: false });
    const [s] = listed();
    expect([asString(s?.name), asString(s?.build)]).toEqual([name, manifest.build]);
    const folder = sh('cd "$HOME/hold proj" && pwd -P').out.trim();
    expect(sh(`cd '${asString(s?.folder) ?? ''}' && pwd -P`).out.trim()).toBe(folder);
    const pane = asObjects(s?.panes)?.[0];
    expect(pane?.ended).toBe(false);
    expect(String((pane?.command as string[] | undefined)?.[0])).toMatch(/sh$/);
    // zellij doesn't have it.
    expect(mac.zellij('list-sessions', '--short', '--no-formatting').out).not.toContain(name);
  });

  test("what later steps bring says so, and nothing throws", async () => {
    const h = kit.host;
    expect(h.view(name)).toEqual({ kind: 'panes' });
    // Reading and watching a pane came with the app's headless terminals (hold-link.test.ts).
    expect((await h.screen(name, 1, { full: false, ansi: false })).ok).toBe(true);
    const w = h.watch(name, 1, false, () => undefined);
    expect(w.ok).toBe(true);
    if (w.ok) w.value.stop();
    expect(h.agents.get(name)).toBeUndefined();
    // Writing to a pane came with the link (hold-link.test.ts).
    expect(await h.send(name, 1, ':', true)).toBeNull();
    // Its terminals are the app's own connections (its channel, the pane's headless terminal), as
    // the poll last listed them: none until a poll after they opened.
    await expect.poll(() => h.clientCount(name), { timeout: 10_000 }).toBeGreaterThan(0);
    expect([await h.shareSession(name, 80, 24), await h.setTheme(name, false)]).toEqual([null, true]);
    // A session's tabs came with its channel (step 6, commit 3): no page shows it, so no tab is
    // shown and no pane has a place on one; its focus is its first pane, a shell.
    await kit.until(() => h.shownTabs(name) !== undefined, 10_000);
    expect([h.shownTabs(name), h.moveBusy(name), await h.paneSpots(name)]).toEqual([new Set(), false, []]);
    expect(await h.focusedPane(name, null)).toMatchObject({ id: 1, kind: 'shell' });
  });

  test('a name is one session: a second start is refused, and so is one zellij lists', async () => {
    expect(await kit.host.startSession('~/hold proj')).toBe('~/hold proj already has a session on This Mac.');
    expect(listed().length).toBe(1);
    // As 0.2 opening a folder would: zellij has the session, and the poll hasn't said so yet.
    const other = nameForDisplayPath('~/zellij proj');
    expect(sh(`mkdir -p "$HOME/zellij proj" && zellij attach --create-background '${other}'`).ok).toBe(true);
    expect(await kit.host.startSession('~/zellij proj')).toBe('~/zellij proj already has a session on This Mac.');
    expect(kit.host.live.find((s) => s.name === other)?.holder).toBe('zellij');
    expect(listed().length).toBe(1);
    // What the app asks about a session's terminals goes to its holder: zellij counts its own.
    expect(await kit.host.clientCount(other)).toBe(0);
    expect(await kit.host.killSession(other)).toBeNull();
    if (kit.host.status(other) === 'exited') expect(await kit.host.deleteSession(other)).toBeNull();
    expect(kit.host.status(other)).toBe('closed');
  });

  test('the app quit and came back: a new Host lists the session, and writes nothing', async () => {
    const pid = asInt(listed()[0]?.pid) ?? 0;
    const before = statSync(bin());
    await kit.host.stop();
    expect(alive(pid)).toBe(true);
    kit = open();
    await connect(kit);
    expect(kit.host.holdState).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 0 });
    expect(kit.rec.log.filter((l) => l.includes('hold'))).toEqual([`This Mac: hold ${manifest.build} is there`]);
    const after = statSync(bin());
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    expect(kit.host.live.find((s) => s.name === name)).toMatchObject({ holder: 'hold', exited: false });
    expect(asInt(listed()[0]?.pid)).toBe(pid);
  });

  test('the poll sees a session end by itself', async () => {
    expect(sh('mkdir -p "$HOME/gone"').ok).toBe(true);
    expect(await kit.host.startSession('~/gone')).toBeNull();
    const gone = nameForDisplayPath('~/gone');
    expect(sh(`"${bin()}" kill -d "${sockets()}" -n '${gone}'`).ok).toBe(true);
    await kit.until(() => kit.host.status(gone) === 'closed', 10_000);
    expect(kit.host.status(name)).toBe('running');
  });

  test('killed: its programs end, and nothing lists it', async () => {
    const s = listed()[0];
    const server = asInt(s?.pid) ?? 0, program = asInt(asObjects(s?.panes)?.[0]?.pid) ?? 0;
    expect([alive(server), alive(program)]).toEqual([true, true]);
    expect(await kit.host.killSession(name)).toBeNull();
    expect(kit.host.status(name)).toBe('closed');
    expect([alive(server), alive(program)]).toEqual([false, false]);
    expect(listed()).toEqual([]);
    // One that has gone is no problem to end again; delete is the same, with nothing to forget.
    expect(await kit.host.deleteSession(name)).toBeNull();
    // The folder is free for a new one.
    expect(await kit.host.startSession('~/hold proj')).toBeNull();
    expect(await kit.host.deleteSession(name)).toBeNull();
    expect(listed()).toEqual([]);
  });

  test('another build there is replaced on the next connect', async () => {
    writeFileSync(bin(), `#!/bin/sh\necho '${holdVersionLine({ build: 'older', protocol: manifest.protocol })}'\n`);
    await kit.host.stop();
    kit = open();
    await connect(kit);
    expect(kit.host.holdState).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 1 });
    expect(parseHoldVersion(sh(`"${bin()}" version`).out)?.build).toBe(manifest.build);
  });

  test("an app with no hold to give still connects: it is logged, and new sessions are zellij's", async () => {
    await kit.host.stop();
    const nowhere = join(mac.root, 'no-hold');
    kit = hostKit({ kind: 'local', profile: mac.profile, env: mac.env, hold: { binaries: nowhere } });
    await connect(kit);
    const problem = `The app has no hold to install (${nowhere}/manifest.json): scripts/hold.sh builds it.`;
    expect(kit.host.holdState).toEqual({ state: 'unusable', version: null, problem, writes: 0 });
    expect(kit.rec.log).toContain(`This Mac: no hold here: ${problem}`);
    expect(kit.host.fresh).toBe('zellij');
    expect(await kit.host.startSession('~/hold proj')).toBeNull();
    expect(kit.host.live.find((s) => s.name === name)?.holder).toBe('zellij');
    expect(listed()).toEqual([]);
  });
});
