// The data folder made ready at start (src/host/data-start.ts), in folders of the test's own:
// the import from an older version, again after a rollback, the clean-up; and the dev profile's
// hosts taken from its older versions, under 0.2's names and Tessera's.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { DataStamp } from '../../src/app/data-stamp';
import type { DataStep } from '../../src/core/data-folders';
import { devProfile, testProfile, type Profile } from '../../src/core/profile';
import { parseState, stateText } from '../../src/core/state-file';
import { startData, startVersionedData } from '../../src/host/data-start';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const root = (): string => { const r = mkdtempSync(join(tmpdir(), 'zm-data-')); roots.push(r); return r; };

const put = (folder: string, files: Record<string, string>) => {
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
};
const files = (folder: string): Record<string, string> =>
  Object.fromEntries(readdirSync(folder).sort().map((name) => [name, readFileSync(join(folder, name), 'utf8')]));

describe('a profile whose data is imported', () => {
  // A build at data version 3, whose steps mark what they made.
  const steps: Record<number, DataStep> = {
    1: (t) => ({ ...t, 'state.json': `${t['state.json'] ?? ''} >2` }),
    2: (t) => ({ ...t, 'state.json': `${t['state.json'] ?? ''} >3` }),
  };
  const place = (version = 3) => {
    const r = root();
    const profile: Profile = { ...testProfile(r, 9000), dataVersion: version, dataFolder: join(r, `support/data-v${String(version)}`) };
    const log: string[] = [];
    let at = Date.UTC(2026, 11, 8, 10, 0, 0);
    const start = () => { startVersionedData({ profile, log: (l) => { log.push(l); }, now: () => (at += 1000), steps }); };
    const v = (n: number | string) => join(r, 'support', typeof n === 'number' ? `data-v${String(n)}` : n);
    return { r, profile, log, start, v, names: () => readdirSync(join(r, 'support')).sort() };
  };

  test('a first run: nothing is made, nothing removed', () => {
    const p = place();
    p.start();
    expect([existsSync(join(p.r, 'support')), p.log]).toEqual([false, []]);
  });

  test("no folder yet: made from the newest older one, which isn't written; older ones are removed, a newer one untouched", () => {
    const p = place();
    put(p.v(1), { 'state.json': 'one', 'stamp.json': '{"count":2}\n' });
    put(p.v(2), { 'state.json': 'two', 'settings.json': '{}', 'Setup Prompt.md': 'mine', 'stamp.json': '{"count":7}\n', 'imported.json': '{"from":1,"count":2}\n', 'state 2026 unreadable.json': 'x' });
    put(p.v(4), { 'state.json': 'four' });
    const two = files(p.v(2));
    p.start();
    expect(files(p.v(3))).toEqual({ 'Setup Prompt.md': 'mine', 'imported.json': '{"from":2,"count":7}\n', 'settings.json': '{}', 'state.json': 'two >3' });
    expect(files(p.v(2))).toEqual(two);
    expect(p.names()).toEqual(['data-v2', 'data-v3', 'data-v4']);
    expect(files(p.v(4))).toEqual({ 'state.json': 'four' });
    expect(p.log).toEqual(['Data version 3: imported from version 2.', 'Data version 3: removed “data-v1”, which no build reads any more.']);
    // Started again: nothing more.
    p.start();
    expect([p.names(), p.log.length]).toEqual([['data-v2', 'data-v3', 'data-v4'], 2]);
  });

  test('after a rollback the older folder was used: imported again, and what it replaces is kept aside, unread', () => {
    const p = place();
    put(p.v(2), { 'state.json': 'two', 'stamp.json': '{"count":7}\n' });
    p.start();
    // The build at 3 is used, then the one at 2 again, which saves.
    const used = new DataStamp(p.v(3), () => undefined);
    used.saving();
    writeFileSync(join(p.v(3), 'state.json'), 'three, changed');
    new DataStamp(p.v(2), () => undefined).saving();
    writeFileSync(join(p.v(2), 'state.json'), 'two, used again');
    p.start();
    expect(files(p.v(3))).toEqual({ 'imported.json': '{"from":2,"count":8}\n', 'state.json': 'two, used again >3' });
    expect(p.names()).toEqual(['data-v2', 'data-v3', 'data-v3 2026-12-08T10-00-01Z replaced']);
    expect(files(p.v('data-v3 2026-12-08T10-00-01Z replaced'))).toMatchObject({ 'state.json': 'three, changed', 'stamp.json': '{"count":1}\n' });
    expect(p.log.at(-1)).toBe('Data version 3: imported from version 2, used since; what was here is kept as “data-v3 2026-12-08T10-00-01Z replaced”.');
    // The older build ran but saved nothing: the count is the same, and nothing is imported.
    p.start();
    expect(p.names()).toHaveLength(3);
  });

  test("an import that can't be made leaves every older folder, and the build starts with none", () => {
    const p = place(5);
    put(p.v(3), { 'state.json': 'three' });
    put(p.v(2), { 'state.json': 'two' });
    p.start();
    // No step from 3: nothing is removed in a run whose import failed, 2 included.
    expect(p.names()).toEqual(['data-v2', 'data-v3', 'data-v5']);
    expect(files(p.v(5))).toEqual({ 'imported.json': '{"from":3,"count":-1}\n' });
    expect(p.log).toEqual([
      'Data version 5: no import from data version 3 to 4; nothing was imported.',
      'Data version 5: no older data folder is removed until the import is made.',
    ]);
  });
  test('an import that failed is owed: a later run, after a save, imports and removes nothing it still needs', () => {
    const p = place();
    put(p.v(2), { 'state.json': 'two', 'stamp.json': '{"count":4}\n' });
    put(p.v(1), { 'state.json': 'one' });
    // The step from 2 throws, as a bug in it would.
    const failing = { ...p.profile };
    startVersionedData({ profile: failing, log: (l) => { p.log.push(l); }, now: () => 0, steps: { 2: () => { throw new Error('step 2 broke'); } } });
    expect(p.names()).toEqual(['data-v1', 'data-v2', 'data-v3']);
    // The build started with none, and saved.
    new DataStamp(p.v(3), () => undefined).saving();
    writeFileSync(join(p.v(3), 'state.json'), 'three, from nothing');
    // The next run, with the step that works: imported; what was saved is kept aside; 1 goes.
    p.start();
    expect(files(p.v(3))).toEqual({ 'imported.json': '{"from":2,"count":4}\n', 'state.json': 'two >3' });
    expect(p.names()).toEqual(['data-v2', 'data-v3', 'data-v3 2026-12-08T10-00-01Z replaced']);
    expect(files(p.v('data-v3 2026-12-08T10-00-01Z replaced'))).toMatchObject({ 'state.json': 'three, from nothing' });
  });

  test('a part left by an import the app quit in is removed', () => {
    const p = place();
    put(`${p.v(3)}.part`, { 'state.json': 'half' });
    put(p.v(3), { 'state.json': 'three' });
    p.start();
    expect(p.names()).toEqual(['data-v3']);
  });
});

describe("the stamp: this run's first save raises the count, once", () => {
  test('counted from none, and from what was there', () => {
    const folder = join(root(), 'data-v1');
    const a = new DataStamp(folder, () => undefined);
    expect(existsSync(folder)).toBe(false);
    a.saving();
    a.saving();
    expect(files(folder)).toEqual({ 'stamp.json': '{"count":1}\n' });
    new DataStamp(folder, () => undefined).saving();
    expect(files(folder)).toEqual({ 'stamp.json': '{"count":2}\n' });
  });
  test("a folder that can't be written is said, and the save goes on", () => {
    const r = root();
    writeFileSync(join(r, 'file'), '');
    const log: string[] = [];
    new DataStamp(join(r, 'file/data-v1'), (l) => { log.push(l); }).saving();
    expect(log[0]).toMatch(/^couldn't stamp /);
  });
});

describe('the dev profile', () => {
  const host = { id: 'A1B2C3D4-0000-4000-8000-000000000001', name: 'server', kind: 'ssh' as const, target: 'server', tokenName: 'token_2', fullAccess: true };
  const state = (name: string) => stateText({ hosts: [{ ...host, name }], folders: { [host.id]: [{ path: '~/x', lastOpened: null }] } });
  const place = () => {
    const r = root();
    const home = join(r, 'home'), tmp = join(r, 'tmp');
    mkdirSync(home, { recursive: true });
    mkdirSync(tmp);
    const log: string[] = [];
    const at = (v: number) => devProfile(home, tmp, v);
    const start = (v: number) => startData({ profile: at(v), home, tmp, env: { HOME: home, PATH: '/usr/bin:/bin' }, log: (l) => { log.push(l); }, now: () => 0 });
    return { home, tmp, log, at, start };
  };

  test("the hosts of the newest older version are taken, from a folder under 0.2's name too, and the older versions' data removed", async () => {
    const p = place();
    put(p.at(1).dataFolder, { 'state.json': state('from 1') });
    put(p.at(2).dataFolder, { 'state.json': state('from 2'), 'settings.json': '{}' });
    for (const f of Object.values(p.at(2).folders)) mkdirSync(f, { recursive: true });
    expect(await p.start(3)).toEqual({ current: 3, keep: [], tmp: p.tmp });
    expect(parseState(readFileSync(join(p.at(3).dataFolder, 'state.json'), 'utf8'))).toEqual({ hosts: [{ ...host, name: 'from 2', tokenName: null }], folders: {} });
    expect(readdirSync(p.at(3).dataFolder)).toEqual(['state.json']);
    expect([1, 2].flatMap((v) => Object.values(p.at(v).folders)).filter((f) => existsSync(f))).toEqual([]);
    expect(p.log).toEqual(['Dev data version 3: took the hosts of version 2.']);
  });

  test("from Tessera's own names on, a version's data is a folder in the one support folder, which stays", async () => {
    const p = place();
    put(p.at(3).dataFolder, { 'state.json': 'not a state' });
    put(p.at(4).dataFolder, { 'state.json': state('from 4') });
    put(p.at(6).dataFolder, { 'state.json': state('from 6') });
    put(p.at(2).dataFolder, { 'state.json': state('from 2') });
    put(p.at(5).folders.logs, { 'web.log': 'kept' });
    await p.start(5);
    expect(parseState(readFileSync(join(p.at(5).dataFolder, 'state.json'), 'utf8'))?.hosts[0]?.name).toBe('from 4');
    // 3 and 4 go, and 2 with its folders; the support folder, the logs and a newer version stay.
    expect(readdirSync(p.at(5).folders.support).sort()).toEqual(['data-v5', 'data-v6']);
    expect([existsSync(p.at(2).folders.support), files(p.at(5).folders.logs)]).toEqual([false, { 'web.log': 'kept' }]);
  });

  test('a version with a state of its own takes nothing, and one with no readable older state starts with none', async () => {
    const p = place();
    put(p.at(4).dataFolder, { 'state.json': state('mine') });
    put(p.at(3).dataFolder, { 'state.json': state('from 3') });
    await p.start(4);
    expect(parseState(readFileSync(join(p.at(4).dataFolder, 'state.json'), 'utf8'))?.hosts[0]?.name).toBe('mine');
    const q = place();
    put(q.at(3).dataFolder, { 'state.json': '{' });
    await q.start(4);
    expect([existsSync(q.at(4).dataFolder), existsSync(q.at(3).dataFolder), q.log]).toEqual([false, false, []]);
  });
});
