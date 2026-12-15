// The store with the fakes and a host it can't reach (ssh to a closed port on 127.0.0.1): its
// state.json, settings, sidebar, getting around and intents. Connected hosts are in
// test/support/store-suite.ts.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { Store, type StoreOptions } from '../../src/app/store';
import { Host, type HostEvents } from '../../src/host/host';
import type { ListedSession } from '../../src/core/parsing';
import { localEnvironment } from '../../src/core/environment';
import type { HostConfig } from '../../src/core/host-config';
import { testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { parseState, stateText } from '../../src/core/state-file';
import * as Sh from '../../src/core/sheets';
import { dropIntents } from '../../src/core/sidebar';
import { agentTabsText, type AgentTab } from '../../src/core/agent-tabs';
import type { Waiting } from '../../src/core/conversation';
import { FakeLink, fakePlatform, type FakePlatform } from './fakes';

// Under /tmp: the store's sockets go in its folder, and a socket path must fit in 104 bytes.
const root = mkdtempSync('/tmp/zmS.');
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const ssh = join(root, 'ssh');
mkdirSync(ssh);
writeFileSync(join(ssh, 'config'), 'Host nowhere\n  HostName 127.0.0.1\n  Port 1\n  ConnectTimeout 2\n');
writeFileSync(join(ssh, 'known_hosts'), '');
writeFileSync(join(ssh, 'id'), '');
const isolated = { config: join(ssh, 'config'), knownHosts: join(ssh, 'known_hosts'), identity: join(ssh, 'id') };

const H1 = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const H2 = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';
const entry = (id: string, name: string): HostConfig => ({ id, name, kind: 'ssh', target: 'nowhere', tokenName: null, fullAccess: false });

let n = 0;
const open: Store[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((s) => s.shutdown())); });

/** A store in a folder of its own; `state` is written first. */
async function store(o: { state?: string; settings?: Record<string, unknown>; dir?: string; platform?: FakePlatform; tabs?: AgentTab[]; host?: StoreOptions['host']; saving?: () => void } = {}) {
  const dir = o.dir ?? join(root, `p${String(n++)}`);
  const profile = testProfile(dir, 1);
  mkdirSync(profile.dataFolder, { recursive: true });
  if (o.state !== undefined) writeFileSync(join(profile.dataFolder, 'state.json'), o.state);
  if (o.tabs !== undefined) writeFileSync(join(profile.dataFolder, 'agent-tabs.json'), agentTabsText({ tabs: o.tabs, next: {} }));
  const p = o.platform ?? fakePlatform({ settings: o.settings });
  // Agent tabs' links are stand-ins, one a host, kept here by host id.
  const links = new Map<string, FakeLink>();
  const byKind = new Map<string, FakeLink>();
  const agentLink = (h: { id: string }, kind: string) => { const l = new FakeLink(); links.set(h.id, l); byKind.set(`${h.id} ${kind}`, l); return l; };
  const s = await Store.start({ profile, platform: p, env: localEnvironment(process.env, process.env.HOME ?? '/'), isolated, writtenBy: 'Tessera test', home: join(dir, 'home'), timing: { wakeMs: 0, networkMs: 0 }, agentLink, host: o.host, saving: o.saving });
  open.push(s);
  const state = () => readFileSync(join(profile.dataFolder, 'state.json'), 'utf8');
  return { s, p, dir, profile, state, links, byKind };
}

const twoHosts = stateText({
  hosts: [entry(H1, 'gpu'), entry(H2, 'lab')],
  folders: { [H1]: [{ path: '~/b', lastOpened: null }, { path: '~/a', lastOpened: 1000 }], [H2]: [{ path: '/srv/x', lastOpened: null }] },
});

describe('state.json', () => {
  test("none at first; a host added is written, in the profile's data folder, and the folder is told of the write first", async () => {
    let told = 0;
    const { s, state, profile } = await store({ saving: () => { told += existsSync(join(profile.dataFolder, 'state.json')) ? 100 : 1; } });
    expect(s.snapshot().hosts).toEqual([]);
    expect(told).toBe(0);
    const h = s.addHost(entry(H1, 'gpu'));
    await s.flushed();
    expect(told).toBe(1);
    s.remember('~/x', h.id, false);
    await s.flushed();
    expect(state()).toBe(stateText({ hosts: [entry(H1, 'gpu')], folders: { [H1]: [{ path: '~/x', lastOpened: null }] } }));
    expect(profile.dataFolder).toBe(join(profile.folders.support, 'data-v1'));
  });
  test("one it can't read is kept aside, and it starts with none", async () => {
    const { s, profile } = await store({ state: '{"hosts": "not a list"}' });
    expect(s.snapshot().hosts).toEqual([]);
    expect(s.snapshot().alert).toMatch(/^Tessera couldn't read its list of hosts, so it starts with none\. The file is kept as “state .* unreadable\.json”\.$/);
    const aside = readdirSync(profile.dataFolder).filter((f) => f.endsWith('unreadable.json'));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(profile.dataFolder, aside[0] ?? ''), 'utf8')).toBe('{"hosts": "not a list"}');
  });
  test('full access, the order of hosts, and a removed host are saved', async () => {
    const { s, p, state } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'setFullAccess', host: H2, on: true });
    await s.dispatch({ kind: 'moveHost', from: 1, to: 0 });
    await s.flushed();
    expect(parseState(state())?.hosts.map((h) => [h.name, h.fullAccess])).toEqual([['lab', true], ['gpu', false]]);
    await s.dispatch({ kind: 'select', ref: { host: H1, name: nameForDisplayPath('~/a') } });
    await s.dispatch({ kind: 'removeHost', host: H1 });
    await s.flushed();
    expect(parseState(state())).toEqual({ hosts: [{ ...entry(H2, 'lab'), fullAccess: true }], folders: { [H2]: [{ path: '/srv/x', lastOpened: null }] } });
    expect(s.snapshot().selection).toBeNull();
    expect(p.rec.dropAll).toEqual([H1]);
  });
});

describe('the sidebar and getting around', () => {
  test("remembered folders show as closed rows while the host can't be reached", async () => {
    const { s } = await store({ state: twoHosts });
    const snap = s.snapshot();
    expect(snap.hosts.map((h) => [h.name, h.state.kind === 'ready'])).toEqual([['gpu', false], ['lab', false]]);
    expect(snap.hosts.map((h) => h.sessions.map((r) => [r.item.displayPath, r.item.status]))).toEqual([
      [['~/a', 'closed'], ['~/b', 'closed']], [['/srv/x', 'closed']],
    ]);
  });
  test('neighbours, ⌘N, back and forward, ⌃⇥, and RecentSessions', async () => {
    const { s, p } = await store({ state: twoHosts });
    const a = { host: H1, name: nameForDisplayPath('~/a') }, b = { host: H1, name: nameForDisplayPath('~/b') }, x = { host: H2, name: nameForDisplayPath('/srv/x') };
    await s.dispatch({ kind: 'neighbour', delta: 1 });
    expect(s.selected).toEqual(a);
    await s.dispatch({ kind: 'neighbour', delta: -1 });
    expect(s.selected).toEqual(x);
    await s.dispatch({ kind: 'selectIndex', index: 1 });
    expect(s.selected).toEqual(b);
    await s.dispatch({ kind: 'selectIndex', index: 3 });
    expect(s.selected).toEqual(b);
    await s.dispatch({ kind: 'back' });
    expect(s.selected).toEqual(x);
    await s.dispatch({ kind: 'forward' });
    expect(s.selected).toEqual(b);
    await s.dispatch({ kind: 'lastSession' });
    expect(s.selected).toEqual(x);
    expect(p.values.get('RecentSessions')).toEqual([`${H2}\t${x.name}`, `${H1}\t${b.name}`, `${H1}\t${a.name}`]);
    await s.dispatch({ kind: 'forward' });
    expect(p.rec.beeps).toBe(1);
  });
  test('forgetting a folder takes its row and the selection', async () => {
    const { s, state } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'select', ref: { host: H1, name: nameForDisplayPath('~/b') } });
    await s.dispatch({ kind: 'forget', host: H1, path: '~/b' });
    await s.flushed();
    expect(s.selected).toBeNull();
    expect(parseState(state())?.folders[H1]).toEqual([{ path: '~/a', lastOpened: 1000 }]);
  });
  test('favourites: first, across hosts, kept in the settings; ⌘1 follows', async () => {
    const { s, p } = await store({ state: twoHosts });
    const a = { host: H1, name: nameForDisplayPath('~/a') }, b = { host: H1, name: nameForDisplayPath('~/b') }, x = { host: H2, name: nameForDisplayPath('/srv/x') };
    await s.dispatch({ kind: 'favourite', ref: x, on: true });
    await s.dispatch({ kind: 'favourite', ref: b, on: true, at: 0 });
    expect(s.snapshot().favourites).toEqual([b, x]);
    expect(s.allRefs()).toEqual([b, x, a]);
    expect(p.values.get('FavoriteSessions')).toEqual([`${H1}\t${b.name}`, `${H2}\t${x.name}`]);
    expect(s.snapshot().hosts[0]?.sessions.map((r) => [r.item.displayPath, r.favourite])).toEqual([['~/a', false], ['~/b', true]]);
    await s.dispatch({ kind: 'selectIndex', index: 0 });
    expect(s.selected).toEqual(b);
    await s.dispatch({ kind: 'moveFavourite', from: 1, to: 0 });
    expect(s.snapshot().favourites).toEqual([x, b]);
    // One whose row is gone for now keeps its place when the others move.
    p.values.set('FavoriteSessions', [`${H2}\t${x.name}`, `${H1}\tgone`, `${H1}\t${b.name}`]);
    const again = (await store({ state: twoHosts, platform: p })).s;
    await again.dispatch({ kind: 'moveFavourite', from: 1, to: 0 });
    expect(p.values.get('FavoriteSessions')).toEqual([`${H1}\t${b.name}`, `${H1}\tgone`, `${H2}\t${x.name}`]);
    await s.dispatch({ kind: 'favourite', ref: x, on: false });
    expect(s.snapshot().favourites).toEqual([b]);
    // One that isn't a row isn't added.
    await s.dispatch({ kind: 'favourite', ref: { host: H1, name: 'nope' }, on: true });
    expect(s.snapshot().favourites).toEqual([b]);
  });
  test("a favourite dropped in its host's list: the sidebar's intents, sent in turn, put it there", async () => {
    const { s } = await store({ state: twoHosts });
    const a = { host: H1, name: nameForDisplayPath('~/a') }, b = { host: H1, name: nameForDisplayPath('~/b') };
    await s.dispatch({ kind: 'favourite', ref: a, on: true });
    // Dropped below ~/b, the one row the host shows.
    for (const i of dropIntents({ kind: 'session', ref: a }, { kind: 'host', host: H1, index: 1 }, s.snapshot())) await s.dispatch(i);
    expect(s.snapshot().favourites).toEqual([]);
    expect(s.snapshot().hosts[0]?.sessions.map((r) => r.ref)).toEqual([b, a]);
  });
  test('a dragged order, kept in the settings; a forgotten folder or a removed host leaves both lists', async () => {
    const { s, p } = await store({ state: twoHosts });
    const a = { host: H1, name: nameForDisplayPath('~/a') }, b = { host: H1, name: nameForDisplayPath('~/b') }, x = { host: H2, name: nameForDisplayPath('/srv/x') };
    await s.dispatch({ kind: 'moveSession', host: H1, from: 0, to: 1 });
    expect(s.allRefs()).toEqual([b, a, x]);
    expect(p.values.get('SessionOrder')).toEqual([`${H1}\t${b.name}`, `${H1}\t${a.name}`]);
    await s.dispatch({ kind: 'favourite', ref: a, on: true });
    await s.dispatch({ kind: 'favourite', ref: x, on: true });
    await s.dispatch({ kind: 'forget', host: H1, path: '~/a' });
    expect(p.values.get('SessionOrder')).toEqual([`${H1}\t${b.name}`]);
    expect(p.values.get('FavoriteSessions')).toEqual([`${H2}\t${x.name}`]);
    await s.dispatch({ kind: 'removeHost', host: H2 });
    expect(p.values.get('FavoriteSessions')).toEqual([]);
  });
  test('read back from the settings at launch', async () => {
    const b = nameForDisplayPath('~/b');
    const { s } = await store({ state: twoHosts, settings: { FavoriteSessions: [`${H2}\t${nameForDisplayPath('/srv/x')}`], SessionOrder: [`${H1}\t${b}`], RecentSessions: [] } });
    expect(s.snapshot().hosts[0]?.sessions.map((r) => r.item.displayPath)).toEqual(['~/b', '~/a']);
    expect(s.allRefs().map((r) => r.name)).toEqual([nameForDisplayPath('/srv/x'), b, nameForDisplayPath('~/a')]);
  });
  test('overlays and questions', async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'palette', seed: ':' });
    await s.dispatch({ kind: 'palette', seed: ':' });
    expect(s.snapshot().overlay).toEqual({ kind: 'palette', seed: ':', nonce: 2 });
    await s.dispatch({ kind: 'sheet', sheet: 'newSession', host: null });
    expect(s.snapshot().overlay).toEqual({ kind: 'newSession', host: H1 });
    await s.dispatch({ kind: 'closeOverlay' });
    expect(s.snapshot().overlay).toBeNull();
    await s.dispatch({ kind: 'askFullAccess', host: H2 });
    expect(s.snapshot().confirm).toEqual({ kind: 'fullAccess', host: H2 });
    await s.dispatch({ kind: 'confirm', yes: false });
    expect(s.snapshot().hosts[1]?.fullAccess).toBe(false);
    await s.dispatch({ kind: 'askFullAccess', host: H2 });
    await s.dispatch({ kind: 'confirm', yes: true });
    expect(s.snapshot().hosts[1]?.fullAccess).toBe(true);
    await s.dispatch({ kind: 'askRemoveHost', host: H2 });
    await s.dispatch({ kind: 'confirm', yes: true });
    expect(s.snapshot().hosts.map((h) => h.name)).toEqual(['gpu']);
    await s.dispatch({ kind: 'copySessionPath', ref: { host: H1, name: nameForDisplayPath('~/a') } });
    // The host's home isn't known until it connects: "~" stays.
    expect(p.rec.clipboard).toEqual(['~/a']);
    await s.dispatch({ kind: 'copySessionPath', ref: { host: H1, name: 'scratch' } });
    expect(s.snapshot().alert).toBe('This session has no folder.');
  });
  test("a host that isn't connected: new sessions and agents say why", async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'newSession', host: 'gone', folder: '~/x' });
    expect(s.snapshot().alert).toBe('Unknown host.');
    await s.dispatch({ kind: 'dismissAlert' });
    expect(s.snapshot().alert).toBeNull();
    // Nothing selected: ⌘T beeps.
    await s.dispatch({ kind: 'newTabWithLastAgent' });
    expect(p.rec.beeps).toBe(1);
    expect(s.snapshot().tabAgent).toBe('claude');
  });
});

describe("the overlay's questions (a host that isn't connected)", () => {
  const a = { host: H1, name: nameForDisplayPath('~/a') };
  test('a palette command: its problem, or done, and the palette goes; one that brings up a sheet leaves it', async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'palette', seed: ':' });
    expect(await s.ask({ kind: 'run', command: 'quit', argument: '' })).toBe('No running session chosen.');
    expect(await s.ask({ kind: 'run', command: 'edit', argument: '' })).toBe('Which file?');
    expect(await s.ask({ kind: 'run', command: 'edit', argument: 'x' })).toBe(Sh.openFileNote(null, null));
    expect(s.snapshot().overlay?.kind).toBe('palette');
    expect(await s.ask({ kind: 'run', command: 'sidebar', argument: '' })).toBeNull();
    expect(s.snapshot().settings.sidebarHidden).toBe(true);
    expect(s.snapshot().overlay).toBeNull();
    await s.dispatch({ kind: 'palette', seed: ':' });
    expect(await s.ask({ kind: 'run', command: 'new', argument: '' })).toBeNull();
    expect(s.snapshot().overlay).toEqual({ kind: 'newSession', host: H1 });
    // Asked again with no palette up, it closes nothing.
    expect(await s.ask({ kind: 'run', command: 'sidebar', argument: '' })).toBeNull();
    expect(s.snapshot().overlay).toEqual({ kind: 'newSession', host: H1 });
    // A move neither: no session runs, so it is refused, and the sheet stays.
    expect(await s.ask({ kind: 'run', command: 'next-tab', argument: '' })).toBe('No running session chosen.');
    expect(s.snapshot().overlay).toEqual({ kind: 'newSession', host: H1 });
  });
  test("New Session and Open File keep their sheet up with the host's problem; nothing to list or see", async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'select', ref: a });
    expect(await s.ask({ kind: 'folders', host: H1, parent: '~/' })).toEqual([]);
    expect(await s.ask({ kind: 'screenPaths' })).toEqual([]);
    await s.dispatch({ kind: 'sheet', sheet: 'newSession', host: null });
    expect(await s.ask({ kind: 'newSession', host: H1, folder: '~/a' })).toMatch(/gpu/);
    expect(s.snapshot().overlay?.kind).toBe('newSession');
    expect(await s.ask({ kind: 'newSession', host: 'gone', folder: '~/a' })).toBe('Unknown host.');
    await s.dispatch({ kind: 'sheet', sheet: 'openFile' });
    expect(await s.ask({ kind: 'openFile', input: 'notes.md' })).toMatch(/gpu/);
    expect(s.snapshot().overlay?.kind).toBe('openFile');
  });
  test("Add Host's check: what it refuses before trying, and an ssh host it can't reach", async () => {
    const { s } = await store({ state: twoHosts });
    const check = (target: string) => s.ask({ kind: 'checkHost', kindOf: 'ssh', target, name: '', install: false, anyway: false });
    expect((await check('nowhere')).problem).toBe('nowhere is already added.');
    expect((await check('-oProxyCommand=x')).problem).toBe('Enter just the destination, such as server or user@host.');
    // This Mac twice is refused the same way (test/core/sheets.test.ts); a store here mustn't connect to this Mac.

    const { s: fresh } = await store({ state: stateText({ hosts: [], folders: {} }) });
    const r = await fresh.ask({ kind: 'checkHost', kindOf: 'ssh', target: 'nowhere', name: '', install: false, anyway: false });
    expect(r.added).toBe(false);
    expect(r.passed).toEqual([]);
    expect(r.problem).toMatch(/nowhere/);
    expect(fresh.snapshot().hosts).toEqual([]);
  });
  test('Show in Finder: a finished download that has a file', async () => {
    const { s, p } = await store();
    p.clock.at = 0;
    const id = s.beginTransfer('Downloading “x”', 10, null);
    s.finishTransfer(id, 'Downloaded “x”', 'In Downloads as “x”', { reveal: '/Users/me/Downloads/x' });
    p.clock.at = 500;
    await s.dispatch({ kind: 'revealTransfer', id });
    await s.dispatch({ kind: 'revealTransfer', id: 'gone' });
    expect(p.rec.revealed).toEqual(['/Users/me/Downloads/x']);
  });
});

describe('what the person does, counted (usage.json)', () => {
  test('an intent with how it was done counts; the store\'s own and `tessera`\'s give none; a palette command counts once, as the palette\'s', async () => {
    const { s, profile } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'sidebar', hidden: true }, 'menu');
    await s.dispatch({ kind: 'sidebar', hidden: false });
    await s.dispatch({ kind: 'palette', seed: ':' }, 'key');
    // The intent it runs isn't counted again; a refused one not at all.
    expect(await s.ask({ kind: 'run', command: 'sidebar', argument: '' })).toBeNull();
    expect(await s.ask({ kind: 'run', command: 'quit', argument: '' })).toBe('No running session chosen.');
    await s.dispatch({ kind: 'sidebar', width: 300 }, 'mouse');
    s.used('pane.scroll', 'key');
    s.used(null, 'key');
    const counts = { 'palette.commands': { key: 1 }, 'pane.scroll': { key: 1 }, 'sidebar.hide': { menu: 1, palette: 1 } };
    expect(s.usage.counts).toEqual(counts);
    await s.shutdown();
    expect(JSON.parse(readFileSync(join(profile.dataFolder, 'usage.json'), 'utf8'))).toEqual({ version: 1, counts });
  });
});

describe('settings', () => {
  test("0.2's keys, read and kept in range", async () => {
    const { s, p } = await store({ settings: { TerminalFontDelta: 99, HoverPreviewMode: 'sometimes', SidebarHidden: true, SidebarWidth: 300, LastAgent: 'codex' } });
    expect(s.snapshot().settings).toEqual({ sidebarHidden: true, sidebarWidth: 300, fontDelta: 27, previewMode: 'automatic', appearance: 'system' });
    expect(s.snapshot().tabAgent).toBe('codex');
    expect(p.rec.looks).toEqual([{ fontDelta: 27, previewMode: 'automatic' }]);
    await s.dispatch({ kind: 'fontStep', by: 1 });
    expect(p.rec.looks).toHaveLength(1);
    await s.dispatch({ kind: 'fontReset' });
    await s.dispatch({ kind: 'previewMode', mode: 'option' });
    await s.dispatch({ kind: 'sidebar', width: 999, hidden: false });
    expect(p.rec.looks.slice(1)).toEqual([{ fontDelta: 0, previewMode: 'automatic' }, { fontDelta: 0, previewMode: 'option' }]);
    expect(Object.fromEntries(p.values)).toMatchObject({ TerminalFontDelta: 0, HoverPreviewMode: 'option', SidebarWidth: 420, SidebarHidden: false });
  });
  test('Day and Night: read back, given to Electron at the start and on each change, and kept', async () => {
    const { s, p } = await store({ settings: { Appearance: 'day' } });
    expect([s.snapshot().settings.appearance, p.rec.appearances]).toEqual(['day', ['day']]);
    await s.dispatch({ kind: 'appearance', value: 'day' });
    await s.dispatch({ kind: 'appearance', value: 'night' });
    await s.dispatch({ kind: 'appearance', value: 'system' });
    expect([s.snapshot().settings.appearance, p.rec.appearances, p.values.get('Appearance')]).toEqual(['system', ['day', 'night', 'system'], 'system']);
    const { s: other, p: q } = await store({ settings: { Appearance: 'dusk' } });
    expect([other.snapshot().settings.appearance, q.rec.appearances]).toEqual(['system', ['system']]);
  });
});

describe('the shell setup prompt', () => {
  test('copied for a host, from the built-in text or the user\'s file without its note', async () => {
    const { s, p, profile } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'copySetupPrompt', host: H1 });
    expect(p.rec.clipboard[0]).toContain('gpu');
    expect(s.snapshot().alert).toBe('The shell setup prompt for gpu is on the clipboard. Paste it into Claude Code, Codex or Antigravity running on this Mac, in any terminal here. It sets up gpu over ssh and changes nothing on this Mac.');
    await s.dispatch({ kind: 'editSetupPrompt' });
    const file = join(profile.dataFolder, 'Setup Prompt.md');
    expect(p.rec.opened).toEqual([file]);
    expect(readFileSync(file, 'utf8')).toMatch(/^<!-- Tessera's shell setup prompt/);
    writeFileSync(file, '<!-- mine -->\nSet up {{HOST}} please.\n');
    await s.dispatch({ kind: 'editSetupPrompt' });
    expect(readFileSync(file, 'utf8')).toBe('<!-- mine -->\nSet up {{HOST}} please.\n');
    await s.dispatch({ kind: 'copySetupPrompt', host: H2 });
    expect(p.rec.clipboard[1]).toBe('Set up lab please.');
  });
  test('opened in TextEdit when no app opens it, as in 0.2', async () => {
    const { s, p, profile } = await store({ state: twoHosts });
    p.opens.answer = false;
    await s.dispatch({ kind: 'editSetupPrompt' });
    const file = join(profile.dataFolder, 'Setup Prompt.md');
    expect(p.rec.opened).toEqual([file, `TextEdit: ${file}`]);
  });
});

describe('questions', () => {
  /** A paste's or a download's question, as the store asks it. */
  const asked = (s: Store) => (s as unknown as { question(kind: 'paste', title: string, message: string): Promise<boolean> }).question('paste', 'Paste 3 files?', 'Into ~/a');
  test("a question from the menu bar over a paste's counts as No for the paste", async () => {
    const { s } = await store({ state: twoHosts });
    for (const i of [{ kind: 'askFullAccess', host: H2 }, { kind: 'askRemoveHost', host: H2 }] as const) {
      const paste = asked(s);
      expect(s.snapshot().confirm?.kind).toBe('paste');
      await s.dispatch(i);
      expect(await paste).toBe(false);
      expect(s.snapshot().confirm).toEqual({ kind: i.kind === 'askFullAccess' ? 'fullAccess' : 'removeHost', host: H2 });
      await s.dispatch({ kind: 'confirm', yes: false });
    }
  });
  test('a host removed takes its questions with it', async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'askInstall', host: H2, agent: 'codex' });
    await s.dispatch({ kind: 'askFullAccess', host: H2 });
    await s.dispatch({ kind: 'removeHost', host: H2 });
    expect([s.snapshot().confirm, s.snapshot().confirmInstall]).toEqual([null, null]);
    await s.dispatch({ kind: 'askFullAccess', host: H1 });
    await s.dispatch({ kind: 'removeHost', host: H2 });
    expect(s.snapshot().confirm).toEqual({ kind: 'fullAccess', host: H1 });
  });
});

describe('transfers', () => {
  test('shown once they take a moment, then gone', async () => {
    const { s, p } = await store();
    p.clock.at = 0;
    const id = s.beginTransfer('Sending “x” to gpu', 100, null);
    expect(s.snapshot().transfers).toEqual([]);
    p.clock.at = 500;
    expect(s.snapshot().transfers.map((t) => t.title)).toEqual(['Sending “x” to gpu']);
    s.transferProgress(id, 50);
    s.finishTransfer(id, 'Pasted “x”', 'x');
    expect(s.snapshot().transfers[0]?.state).toBe('finished');
    p.clock.at = 6500;
    expect(s.snapshot().transfers).toEqual([]);
    const quiet = s.beginTransfer('q', null, null);
    s.finishTransfer(quiet, 'done', '', { quietly: true });
    const cancelled = s.beginTransfer('c', null, null);
    s.failTransfer(cancelled, 'Cancelled', true);
    p.clock.at = 7000;
    expect(s.snapshot().transfers).toEqual([]);
  });
});

describe('the terminals', () => {
  const ref = { host: H1, name: nameForDisplayPath('~/a') };
  test("Quit and Delete end the session only once its terminal's page is gone, or the page would start it again", async () => {
    const { s, p } = await store({ state: twoHosts });
    const h = s.host(H1);
    if (h === undefined) throw new Error('no host');
    const ended: string[] = [];
    h.killSession = (name) => { ended.push(`kill ${name}`); return Promise.resolve(null); };
    h.deleteSession = (name) => { ended.push(`delete ${name}`); return Promise.resolve(null); };
    for (const kind of ['quit', 'delete'] as const) {
      let gone = (): void => undefined;
      p.terminals.drop = (host, session) => { p.rec.drops.push(`${host}\t${session}`); return new Promise((r) => { gone = r; }); };
      const done = s.dispatch({ kind, ref });
      await new Promise((r) => setTimeout(r, 10));
      expect(s.snapshot().hosts[0]?.sessions.find((r) => r.item.name === ref.name)?.ending).toBeTruthy();
      expect(ended).toEqual(kind === 'quit' ? [] : [`kill ${ref.name}`]);
      gone();
      await done;
    }
    expect(ended).toEqual([`kill ${ref.name}`, `delete ${ref.name}`]);
    expect(p.rec.drops).toEqual([`${H1}\t${ref.name}`, `${H1}\t${ref.name}`]);
  });
  test("a paste into a host that isn't connected says so, and pastes nothing", async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.paste({ host: H1, session: ref.name, items: [{ kind: 'file', path: '/tmp/x' }], mode: 'smart', cursor: null });
    expect(s.snapshot().alert).toBe("gpu isn't connected, so nothing was pasted.");
    expect(p.rec.pasted).toEqual([]);
  });
  test('a refused session: Copy gives the attach command, Open in Terminal a .command file running it, Try Again the web client', async () => {
    const { s, p } = await store({ state: twoHosts });
    const command = s.host(H1)?.attachCommand(ref.name) ?? '';
    expect(command).toContain('attach');
    s.open(ref);
    s.terminalRefused(H1, ref.name);
    const row = () => s.snapshot().hosts[0]?.sessions.find((r) => r.item.name === ref.name);
    expect(row()?.refused).toBe(true);
    expect(p.rec.drops).toEqual([`${H1}\t${ref.name}`]);
    await s.dispatch({ kind: 'copyAttachCommand', ref });
    expect(p.rec.clipboard).toEqual([command]);
    await s.dispatch({ kind: 'openInTerminal', ref });
    expect(p.rec.opened).toHaveLength(1);
    expect(p.rec.opened[0]).toMatch(/\.command$/);
    expect(readFileSync(p.rec.opened[0] ?? '', 'utf8')).toContain(command);
    await s.dispatch({ kind: 'tryAgain', ref });
    expect(row()?.refused).toBe(false);
    expect(row()?.attached).toBe(true);
  });
});

describe('the viewer', () => {
  const f = (path: string) => ({ host: H1, path, line: null, isDirectory: false, session: null });
  test('a file opens in the preview tab; the tab and the viewer follow their intents', async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'file', action: 'view', file: f('/srv/a.md') });
    await s.dispatch({ kind: 'file', action: 'view', file: { ...f('/srv/b.ts'), line: 4 } });
    const v = () => s.snapshot().viewer;
    expect(v()).toMatchObject({ tabs: [{ path: '/srv/b.ts', name: 'b.ts', line: 4, kind: 'code', preview: true }], shown: true, filling: false, width: 560 });
    const b = v().current ?? '';
    await s.dispatch({ kind: 'viewerTab', id: b, action: 'keep' });
    await s.dispatch({ kind: 'file', action: 'view', file: f('/srv/a.md') });
    expect(v().tabs.map((t) => [t.name, t.preview])).toEqual([['b.ts', false], ['a.md', true]]);
    await s.dispatch({ kind: 'viewerTab', id: b, action: 'select' });
    expect(v().current).toBe(b);
    await s.dispatch({ kind: 'viewer', action: 'fill' });
    expect(v().filling).toBe(true);
    await s.dispatch({ kind: 'viewer', action: 'unfill' });
    await s.dispatch({ kind: 'viewerWidth', width: 100 });
    expect(v()).toMatchObject({ filling: false, width: 300 });
    await s.dispatch({ kind: 'viewer', action: 'toggle' });
    expect(v().shown).toBe(false);
    await s.dispatch({ kind: 'viewer', action: 'toggle' });
    await s.dispatch({ kind: 'viewerTab', id: b, action: 'close' });
    expect(v().tabs.map((t) => t.name)).toEqual(['a.md']);
    await s.dispatch({ kind: 'viewer', action: 'closeAll' });
    expect(v()).toMatchObject({ tabs: [], current: null, shown: false });
  });
  test('Copy Path; a file of a host that isn\'t there does nothing', async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'file', action: 'copyPath', file: f('/srv/a b.md') });
    await s.dispatch({ kind: 'file', action: 'view', file: { ...f('/srv/a.md'), host: 'nowhere' } });
    expect(p.rec.clipboard).toEqual(['/srv/a b.md']);
    expect(s.snapshot().viewer.tabs).toEqual([]);
  });
  test("the Mac's side: Show in Finder only for This Mac's files, Open on This Mac only for files", async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'file', action: 'reveal', file: f('/srv/a.md') });
    await s.dispatch({ kind: 'file', action: 'openOnMac', file: { ...f('/srv/p'), isDirectory: true } });
    await new Promise((r) => setTimeout(r, 10));
    expect([p.rec.revealed, p.rec.opened, p.rec.items]).toEqual([[], [], []]);
  });
  test("a hover preview needs its host connected", async () => {
    const { s, p } = await store({ state: twoHosts });
    expect(await s.preview(H1, '/srv/a.md', false, null)).toBeNull();
    expect(await s.preview('nowhere', '/srv/a.md', false, null)).toBeNull();
    expect(p.rec.thumbnails).toEqual([]);
  });
  test("⌥⌘→ with no file shown beeps; a folder that can't be listed says so, and nothing moves, nor is counted", async () => {
    const { s, p } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'viewerStep', delta: 1 }, 'key');
    // Held: one beep a press.
    await s.dispatch({ kind: 'viewerStep', delta: 1, repeat: true });
    expect(p.rec.beeps).toBe(1);
    expect(await s.ask({ kind: 'run', command: 'next-file', argument: '' })).toBe('No file is shown in the viewer.');
    // gpu isn't connected: its folders can't be listed.
    await s.dispatch({ kind: 'file', action: 'view', file: f('/srv/a.md') });
    // Read (it isn't there): only then known to be no folder, so a step lists its folder.
    for (let i = 0; i < 100 && s.viewer.current()?.content.kind === 'loading'; i++) await new Promise((r) => setTimeout(r, 10));
    await s.dispatch({ kind: 'viewerStep', delta: 1 }, 'menu');
    expect(s.snapshot().alert).toBe("Couldn't list /srv on gpu.");
    await s.dispatch({ kind: 'dismissAlert' });
    await s.dispatch({ kind: 'viewerStep', delta: 1, repeat: true });
    expect(s.snapshot().alert).toBeNull();
    expect(await s.ask({ kind: 'run', command: 'previous-file', argument: '' })).toBeNull();
    await s.dispatch({ kind: 'viewerSibling', id: s.snapshot().viewer.current ?? '', name: 'a.md' }, 'context');
    expect(s.usage.counts).toEqual({});
    expect(s.snapshot().alert).toBe("Couldn't list /srv on gpu.");
    expect(s.snapshot().viewer.tabs.map((t) => t.path)).toEqual(['/srv/a.md']);
    await s.dispatch({ kind: 'dismissAlert' });
    expect(await s.viewerFolder(s.snapshot().viewer.current ?? '')).toBeNull();
    expect(s.snapshot().alert).toBe("Couldn't list /srv on gpu.");
    expect(p.rec.beeps).toBe(1);
  });
  test('a removed host\'s tabs go with it', async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'file', action: 'view', file: f('/srv/a.md') });
    await s.dispatch({ kind: 'removeHost', host: H1 });
    expect(s.snapshot().viewer.tabs).toEqual([]);
  });
});

describe("a host with two holders: what the store does at a host's first list waits for every holder's", () => {
  /** A host that connects to nothing: the test sets its list and says when it is complete. */
  class StandIn extends Host {
    complete = false;
    override get listComplete(): boolean { return this.complete; }
    override connect(): void { /* nothing to reach */ }
  }
  const one = stateText({ hosts: [entry(H1, 'gpu')], folders: {} });
  const zellij: ListedSession = { name: 'other', holder: 'zellij', exited: false, created: '1s ago' };
  const held: ListedSession = { name: 'scratch', holder: 'hold', exited: false, created: '1s ago' };
  async function standIn(o: { tabs?: AgentTab[] } = {}) {
    let made: { host: StandIn; events: HostEvents } | undefined;
    const r = await store({
      state: one, settings: { RecentSessions: [`${H1}\tscratch`] }, tabs: o.tabs,
      host: (c, deps, events) => { made = { host: new StandIn(c, deps, events), events }; return made.host; },
    });
    if (made === undefined) throw new Error('no host made');
    const { host, events } = made;
    const lists = (live: ListedSession[], complete: boolean) => { host.live = live; host.complete = complete; events.listed(host); };
    return { ...r, lists };
  }

  test('the session last looked at is hold\'s: zellij\'s list alone decides nothing, and the whole list shows it again', async () => {
    const { s, lists } = await standIn();
    lists([zellij], false);
    lists([zellij], false);
    expect(s.selected).toBeNull();
    lists([zellij, held], true);
    expect(s.selected).toEqual({ host: H1, name: 'scratch' });
  });

  test('the whole list without it decides too: it is not shown when it turns up later', async () => {
    const { s, lists } = await standIn();
    lists([zellij], true);
    lists([zellij, held], true);
    expect(s.selected).toBeNull();
  });

  test('one holder: its first list is the whole list, as before', async () => {
    const { s, lists } = await standIn();
    lists([{ ...held, holder: 'zellij' }], true);
    expect(s.selected).toEqual({ host: H1, name: 'scratch' });
  });

  test("an agent tab of a hold session stays while only zellij has listed, and goes when the whole list hasn't its session", async () => {
    const tab: AgentTab = { host: H1, session: 'scratch', kind: 'codex', number: 1, threadId: 't1', title: 'Fix it', folder: '/home/a' };
    const { s, lists, profile } = await standIn({ tabs: [tab] });
    const saved = async () => {
      await s.conversations.flushed();
      return (JSON.parse(readFileSync(join(profile.dataFolder, 'agent-tabs.json'), 'utf8')) as { tabs: unknown[] }).tabs.length;
    };
    lists([zellij], false);
    expect(await saved()).toBe(1);
    lists([zellij, held], true);
    expect(await saved()).toBe(1);
    lists([zellij], true);
    expect(await saved()).toBe(0);
  });
});

describe('agent tabs (M5)', () => {
  const A = nameForDisplayPath('~/a'), B = nameForDisplayPath('~/b');
  const tab = (o: Partial<AgentTab> = {}): AgentTab => ({ host: H1, session: A, kind: 'codex', number: 1, threadId: 't1', title: 'Fix it', folder: '/home/a', ...o });
  const ref = { host: H1, session: A, number: 1 };
  const row = (s: Store, host = H1, name = A) => s.snapshot().hosts.find((h) => h.id === host)?.sessions.find((x) => x.ref.name === name);
  const asking: Waiting = { key: 'k1', turnId: 'u1', itemId: null, ask: { kind: 'command', command: 'ls', cwd: '/', reason: null, network: null }, approve: 'accept', deny: 'decline' };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  test('a tab from before: shown under its session and opened on its host; a gone host’s dropped', async () => {
    const { s, links, profile } = await store({ state: twoHosts, tabs: [tab(), tab({ host: 'gone', threadId: 't9' })] });
    expect(row(s)?.agentTabs).toEqual([{ number: 1, kind: 'codex', title: 'Fix it', state: 'idle', waiting: false, message: '', link: null, words: null, startAgain: null }]);
    expect(row(s)?.shownTab).toBeNull();
    expect(links.get(H1)?.calls).toEqual(['open t1 /home/a']);
    await s.conversations.flushed();
    expect(JSON.parse(readFileSync(join(profile.dataFolder, 'agent-tabs.json'), 'utf8'))).toMatchObject({ tabs: [{ threadId: 't1' }] });
    // Its program's state shows on the row.
    const l = links.get(H1);
    if (l === undefined) throw new Error('no link');
    l.state = { kind: 'down', message: "Codex (codex) isn't installed on gpu.", retrying: false, words: null };
    l.onState();
    expect(row(s)?.agentTabs[0]?.link).toBe("Codex (codex) isn't installed on gpu.");
  });

  test('a stuck tab: why, Start Again and its ask on the row, the program’s last words as host text; Start Again asked of its link', async () => {
    const { s, links } = await store({ state: twoHosts, tabs: [tab(), tab({ number: 2, threadId: 't2' })] });
    const l = links.get(H1);
    if (l === undefined) throw new Error('no link');
    l.state = { kind: 'down', message: "Codex (codex) isn't installed on gpu.", retrying: false, words: null };
    l.stuckThreads.set('t1', 'missing');
    l.onState();
    // Not found: nothing runs, so nothing to ask.
    expect(row(s)?.agentTabs[0]).toMatchObject({ words: null, startAgain: { note: "Codex (codex) isn't installed on gpu.", ask: null } });
    l.state = { kind: 'on', version: null };
    l.stuckThreads.set('t1', 'held');
    l.apply('t2', { kind: 'turnStarted', turnId: 'u2' });
    expect(row(s)?.agentTabs.map((t) => t.startAgain)).toEqual([
      { note: 'Codex hasn’t said it stopped the last prompt, so this conversation takes no prompt.', ask: 'Starting Codex again on gpu reloads its 1 other conversation, and cuts off its running turn.' },
      null,
    ]);
    l.state = { kind: 'down', message: 'Codex stopped: codex exited with 1', retrying: true, words: 'panic\u202e at\nmain' };
    l.onState();
    expect(row(s)?.agentTabs[0]?.words).toBe('panic⟨U+202E⟩ at\nmain');
    await s.dispatch({ kind: 'agentStartAgain', tab: ref });
    expect([l.calls.at(-1), s.snapshot().alert]).toEqual(['restart', null]);
    // Not stuck any more: nothing.
    await s.dispatch({ kind: 'agentStartAgain', tab: ref });
    expect(l.calls.filter((c) => c === 'restart')).toHaveLength(1);
  });

  test('a tab asking: the badge, the waiting list and a notification; looked at, done is no news', async () => {
    const { s, p, links } = await store({ state: twoHosts, tabs: [tab()] });
    const l = links.get(H1);
    if (l === undefined) throw new Error('no link');
    l.resume('t1', []);
    l.apply('t1', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'asked', waiting: asking });
    await flush();
    expect(s.snapshot().waiting).toEqual([{ host: H1, session: A, paneID: -1 }]);
    expect(s.snapshot().badge).toBe(1);
    expect(p.rec.posted.at(-1)).toMatchObject({ host: H1, session: A, paneID: -1, title: 'Codex needs you' });
    expect(row(s)?.agentTabs[0]).toMatchObject({ state: 'needsYou', waiting: true });

    // Shown, with the app in front: its notification goes; it still needs an answer.
    Object.assign(p.screen, { active: true, windowShown: true });
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: 1 });
    expect([s.snapshot().selection, row(s)?.shownTab]).toEqual([{ host: H1, name: A }, 1]);
    expect(p.rec.withdrawn).toContain(p.rec.posted.at(-1)?.key);
    await s.dispatch({ kind: 'agentAnswer', tab: ref, key: 'k1', approve: true });
    expect(l.calls.at(-1)).toBe('answer t1 k1 true');
    const posted = p.rec.posted.length;
    l.apply('t1', { kind: 'resolved', key: 'k1' }, { kind: 'turnEnded', turnId: 'u1', state: 'done', error: null });
    await flush();
    expect([p.rec.posted.length, s.snapshot().badge]).toEqual([posted, 0]);

    // Back to the terminal: the next finish is news, and ⌘J's jump shows the tab again.
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: null });
    l.apply('t1', { kind: 'turnStarted', turnId: 'u2' });
    l.apply('t1', { kind: 'turnEnded', turnId: 'u2', state: 'done', error: null });
    await flush();
    expect(p.rec.posted.at(-1)).toMatchObject({ paneID: -1, title: 'Codex finished' });
    expect(s.snapshot().badge).toBe(1);
    await s.dispatch({ kind: 'focusAgent', host: H1, session: A, paneID: -1 });
    expect([row(s)?.shownTab, s.snapshot().badge]).toEqual([1, 0]);
    // Dismissed from the list, as a pane's finish is.
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: null });
    l.apply('t1', { kind: 'turnStarted', turnId: 'u3' }, { kind: 'turnEnded', turnId: 'u3', state: 'failed', error: 'Out of credits' });
    await flush();
    expect([p.rec.posted.at(-1)?.title, s.snapshot().badge]).toEqual(['Codex failed', 1]);
    await s.dispatch({ kind: 'markSeen', host: H1, session: A, paneID: -1 });
    expect(s.snapshot().badge).toBe(0);
  });

  test("a tab is one of its session's agents, a pane id below zero; one still loading is shown when gone to", async () => {
    const { s } = await store({ state: twoHosts, tabs: [tab(), tab({ number: 2, threadId: 't2', title: '' })] });
    const lines = () => row(s)?.agents.filter((a) => a.paneID < 0).map((a) => [a.paneID, a.title, a.label, a.tabName, a.shown]);
    expect(lines()).toEqual([[-1, 'Codex conversation', 'Fix it', '', false], [-2, 'Codex conversation', '', '', false]]);
    // Its history isn't in yet, so attention hasn't heard of it; it is shown all the same.
    await s.dispatch({ kind: 'focusAgent', host: H1, session: A, paneID: -2 });
    expect([s.snapshot().selection, row(s)?.shownTab]).toEqual([{ host: H1, name: A }, 2]);
    expect(lines()?.map((x) => x[4])).toEqual([false, true]);
    // One closed since (a notification racing the close): the session, as it was.
    await s.dispatch({ kind: 'focusAgent', host: H1, session: A, paneID: -5 });
    expect(row(s)?.shownTab).toBe(2);
  });

  test("⌘] ⌘[ go through the session's lines in turn, round from the end; with none to go to, a beep", async () => {
    const { s, p } = await store({ state: twoHosts, tabs: [tab(), tab({ number: 2, threadId: 't2' })] });
    await s.dispatch({ kind: 'agentStep', delta: 1 });
    expect(p.rec.beeps).toBe(1);
    await s.dispatch({ kind: 'select', ref: { host: H1, name: A } });
    const shown = async (delta: 1 | -1) => { await s.dispatch({ kind: 'agentStep', delta }); return row(s)?.shownTab; };
    expect(await shown(1)).toBe(1);
    expect(await shown(1)).toBe(2);
    expect(await shown(1)).toBe(1);
    expect(await shown(-1)).toBe(2);
    // From the terminal (no line on screen), going back: the last.
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: null });
    expect(await shown(-1)).toBe(2);
    expect(p.rec.beeps).toBe(1);
  });

  test("the session menu's Open brings the terminal back; a shown tab that has gone isn't shown", async () => {
    const { s } = await store({ state: twoHosts, tabs: [tab(), tab({ number: 2, threadId: 't2' })] });
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: 1 });
    await s.dispatch({ kind: 'open', ref: { host: H1, name: A } });
    expect(row(s)?.shownTab).toBeNull();
    // Dropped without the store hearing (a session listed again by its name has none of its old tabs).
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: 2 });
    s.conversations.close({ ...ref, number: 2 });
    expect([row(s)?.shownTab, row(s)?.agents.some((a) => a.shown)]).toEqual([null, false]);
  });

  test('the first prompt names a tab; closing it lets its thread go and keeps its number used', async () => {
    const { s, links } = await store({ state: twoHosts, tabs: [tab({ title: '' })] });
    await s.dispatch({ kind: 'agentSend', tab: ref, text: 'Fix the sidebar rows' });
    expect(row(s)?.agentTabs[0]?.title).toBe('Fix the sidebar rows');
    await s.dispatch({ kind: 'showAgentTab', ref: { host: H1, name: A }, number: 1 });
    await s.dispatch({ kind: 'closeAgentTab', tab: ref });
    expect(links.get(H1)?.calls).toEqual(['open t1 /home/a', 'send t1 Fix the sidebar rows', 'close t1']);
    expect([row(s)?.agentTabs, row(s)?.shownTab]).toEqual([[], null]);
    await s.dispatch({ kind: 'agentAnswer', tab: ref, key: 'k', approve: false });
    expect(s.snapshot().alert).toBe('That tab is closed.');
  });

  test("a prompt that didn't go: said, and its problem returned for the page to put it back", async () => {
    const { s } = await store({ state: twoHosts, tabs: [tab()] });
    expect(await s.sendPrompt(ref, 'Fix it')).toBeNull();
    expect(await s.sendPrompt({ ...ref, number: 9 }, 'Fix it')).toBe('That tab is closed.');
    expect(s.snapshot().alert).toBe('That tab is closed.');
  });

  test('a prompt from the page the agent was too busy for waits in the queue, and nothing alerts; a real problem alerts and goes back; Edit gives the text back', async () => {
    const { s, links } = await store({ state: twoHosts, tabs: [tab()] });
    const l = links.get(H1);
    if (l === undefined) throw new Error('no link');
    l.send = () => Promise.resolve({ ok: false, message: 'Antigravity is still working.', busy: true });
    expect(await s.pagePrompt(ref, 'key', 'Fix it')).toBeNull();
    expect(s.snapshot().alert).toBeNull();
    const q = s.queueOf(ref);
    expect([q.rows.map((r) => r.text), q.note]).toEqual([['Fix it'], 'Held: Antigravity is still working.']);
    l.send = () => Promise.resolve({ ok: false, message: 'Codex stopped.' });
    expect(await s.pagePrompt(ref, 'key', 'Other')).toEqual({ kind: 'unsent', tab: 'key', text: 'Other' });
    expect(s.snapshot().alert).toBe('Codex stopped.');
    expect(await s.pageQueued(ref, 'key', q.rows[0]?.id ?? 0, 'edit', 'mouse')).toEqual({ kind: 'unsent', tab: 'key', text: 'Fix it' });
    expect(s.queueOf(ref).rows).toEqual([]);
    // Gone already: nothing comes back, and it isn't counted.
    expect(await s.pageQueued(ref, 'key', q.rows[0]?.id ?? 0, 'edit', 'mouse')).toBeNull();
    expect(await s.pageQueued(ref, 'key', q.rows[0]?.id ?? 0, 'now', 'mouse')).toBeNull();
    expect(s.usage.counts).toEqual({ 'agentQueue.edit': { mouse: 1 } });
  });

  test("a forgotten folder takes its tabs; a removed host ends its link", async () => {
    const { s, links } = await store({ state: twoHosts, tabs: [tab({ session: B, threadId: 't2' }), tab({ host: H2, session: nameForDisplayPath('/srv/x'), threadId: 't3' })] });
    await s.dispatch({ kind: 'forget', host: H1, path: '~/b' });
    expect(s.conversations.tabs.map((t) => t.threadId)).toEqual(['t3']);
    expect(links.get(H1)?.calls).toContain('close t2');
    await s.dispatch({ kind: 'removeHost', host: H2 });
    expect(s.conversations.tabs).toEqual([]);
    expect(links.get(H2)?.calls.at(-1)).toBe('closeAll');
  });

  test("a tab from before: what Codex's record brings is no news; what it does after is", async () => {
    const { s, p, links } = await store({ state: twoHosts, tabs: [tab()] });
    const l = links.get(H1);
    if (l === undefined) throw new Error('no link');
    l.resume('t1', [{ id: 'u0', state: 'failed', items: [], error: 'Out of credits' }]);
    await flush();
    expect([p.rec.posted, s.snapshot().badge]).toEqual([[], 0]);
    l.apply('t1', { kind: 'turnStarted', turnId: 'u1' });
    l.apply('t1', { kind: 'turnEnded', turnId: 'u1', state: 'failed', error: 'Out of credits' });
    await flush();
    expect([p.rec.posted.at(-1)?.title, s.snapshot().badge]).toEqual(['Codex failed', 1]);
  });

  test('a tab of a session with no row has nowhere to show: attention leaves it out', async () => {
    const { s, p, links } = await store({ state: twoHosts, tabs: [tab({ session: 'scratch' })] });
    links.get(H1)?.resume('t1', []);
    links.get(H1)?.apply('t1', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'asked', waiting: asking });
    await flush();
    expect([p.rec.posted, s.snapshot().badge, s.snapshot().waiting]).toEqual([[], 0, []]);
  });

  test('a new tab is shown when it starts, unless the person went elsewhere meanwhile; never for a session with no row', async () => {
    const { s, links } = await store({ state: twoHosts, tabs: [tab()] });
    const h = s.host(H1);
    const l = links.get(H1);
    if (h === undefined || l === undefined) throw new Error('no host');
    h.home = '/home/me';
    const starts: ((r: { ok: true; value: string }) => void)[] = [];
    l.startThread = (cwd) => { l.calls.push(`start ${cwd}`); return new Promise((r) => { starts.push(r); }); };
    await s.dispatch({ kind: 'select', ref: { host: H1, name: A } });
    const one = s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'codex' });
    await flush();
    starts.shift()?.({ ok: true, value: 't2' });
    await one;
    expect([s.snapshot().selection, row(s)?.shownTab, l.calls.at(-1)]).toEqual([{ host: H1, name: A }, 2, 'start /home/me/a']);
    // Gone elsewhere while the next started: it waits in its session, not in front.
    const two = s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'codex' });
    await flush();
    await s.dispatch({ kind: 'select', ref: { host: H1, name: B } });
    starts.shift()?.({ ok: true, value: 't3' });
    await two;
    expect([s.snapshot().selection, row(s)?.shownTab]).toEqual([{ host: H1, name: B }, 3]);
    await s.dispatch({ kind: 'newConversation', ref: { host: H1, name: 'nosuch' }, agent: 'codex' });
    expect(s.snapshot().alert).toBe('There’s no session nosuch any more.');
  });

  test("a new tab on a host that isn't connected says why, for either agent", async () => {
    const { s } = await store({ state: twoHosts });
    await s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'codex' });
    expect(s.snapshot().alert).toBe('gpu is not connected.');
    await s.dispatch({ kind: 'dismissAlert' });
    await s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'agy' });
    expect(s.snapshot().alert).toBe('gpu is not connected.');
  });

  test("an agy conversation: agy's own link on the host, numbered with the session's other tabs, shown and kept; no agy says so", async () => {
    const { s, byKind, profile } = await store({ state: twoHosts, tabs: [tab()] });
    const h = s.host(H1);
    if (h === undefined) throw new Error('no host');
    h.home = '/home/me';
    await s.dispatch({ kind: 'select', ref: { host: H1, name: A } });
    await s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'agy' });
    expect(s.snapshot().alert).toBeNull();
    const agy = byKind.get(`${H1} agy`);
    expect([agy?.calls, byKind.get(`${H1} codex`)?.calls.filter((c) => c.startsWith('start'))]).toEqual([['start /home/me/a'], []]);
    expect([row(s)?.agentTabs.map((t) => [t.number, t.kind]), row(s)?.shownTab]).toEqual([[[1, 'codex'], [2, 'agy']], 2]);
    await s.conversations.flushed();
    const kept = JSON.parse(readFileSync(join(profile.dataFolder, 'agent-tabs.json'), 'utf8')) as { tabs: { kind: string; number: number; threadId: string }[] };
    expect(kept.tabs.at(-1)).toMatchObject({ kind: 'agy', number: 2, threadId: 'thread-1', folder: '/home/me/a' });
    // agy not there: what its link says is what the person is told, and no tab is made.
    if (agy !== undefined) agy.next = { ok: false, message: "Antigravity (agy) isn't installed on gpu. Install it from the Host menu, then try again." };
    await s.dispatch({ kind: 'newConversation', ref: { host: H1, name: A }, agent: 'agy' });
    expect([s.snapshot().alert, row(s)?.agentTabs.length]).toEqual(["Antigravity (agy) isn't installed on gpu. Install it from the Host menu, then try again.", 2]);
  });
});
