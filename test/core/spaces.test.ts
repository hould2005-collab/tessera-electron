import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { DataStanding } from '../../src/core/data-folders';
import { cleanSpacesScript, olderDevVersions, olderSpacesScript, parseOlderSpaces, removedVersions, seededState, verdict, type Found, type Standing } from '../../src/core/spaces';
import { devProfile } from '../../src/core/profile';
import { shSyntaxError } from './sh-syntax';

describe('what to do with each thing found', () => {
  const none: DataStanding = { newestOlder: null, source: null, importDue: false, madeFrom: null };
  const at = (profile: Standing['profile'], data: number, standing: Partial<DataStanding> = {}): Standing =>
    ({ profile, data, standing: { ...none, ...standing }, window: { from: 3, to: 4 } });
  const data = (version: number, o: { replaced?: boolean; running?: boolean } = {}): Found => ({ kind: 'data', version, replaced: o.replaced ?? false, running: o.running });

  describe.each(['standard', 'test'] as const)('%s: data', (profile) => {
    test("the build's own is used; a newer one is never touched", () => {
      expect([1, 2, 3].map((v) => verdict(data(v), at(profile, 1)))).toEqual(['use', 'keep', 'keep']);
    });
    test('the newest older one is imported when that is due, and kept for a rollback', () => {
      const due = at(profile, 3, { newestOlder: 2, source: 2, importDue: true });
      expect([1, 2, 3, 4].map((v) => verdict(data(v), due))).toEqual(['remove', 'import', 'use', 'keep']);
      const done = at(profile, 3, { newestOlder: 2, source: 2, madeFrom: 2 });
      expect([1, 2, 3, 4].map((v) => verdict(data(v), done))).toEqual(['remove', 'keep', 'use', 'keep']);
    });
    test('the one below it that was used last is the source, and is kept while the build\'s folder is made from it', () => {
      const due = at(profile, 3, { newestOlder: 2, source: 1, importDue: true, madeFrom: 2 });
      expect([1, 2, 3].map((v) => verdict(data(v), due))).toEqual(['import', 'keep', 'use']);
      const done = at(profile, 3, { newestOlder: 2, source: 2, madeFrom: 1 });
      expect([1, 2, 3].map((v) => verdict(data(v), done))).toEqual(['keep', 'keep', 'use']);
    });
    test('one an import set aside is never read: kept at the build\'s version and the one before, removed below', () => {
      const s = at(profile, 3, { newestOlder: 2, source: 2, importDue: true });
      expect([1, 2, 3, 4].map((v) => verdict(data(v, { replaced: true }), s))).toEqual(['remove', 'keep', 'keep', 'keep']);
    });
    test('running or not makes no difference: one app runs per profile', () => {
      expect(verdict(data(1, { running: true }), at(profile, 3, { newestOlder: 2, source: 2 }))).toBe('remove');
    });
  });

  describe('dev: data', () => {
    test('only the hosts of the newest older version are taken, and every older version goes', () => {
      const due = at('dev', 4, { newestOlder: 3, source: 3, importDue: true });
      expect([0, 2, 3, 4, 5].map((v) => verdict(data(v), due))).toEqual(['remove', 'remove', 'import', 'use', 'keep']);
      const done = at('dev', 4, { newestOlder: 3, source: 3 });
      expect([0, 2, 3, 4, 5].map((v) => verdict(data(v), done))).toEqual(['remove', 'remove', 'remove', 'use', 'keep']);
    });
    test('a version whose app is running is left alone', () => {
      expect(verdict(data(2, { running: true }), at('dev', 4, { newestOlder: 3, source: 3 }))).toBe('keep');
    });
  });

  test("a hold server: used in the app's window of protocols, shown as older or newer outside it, in every profile", () => {
    for (const profile of ['standard', 'dev', 'test'] as const) {
      expect([1, 2, 3, 4, 5].map((protocol) => verdict({ kind: 'server', protocol }, at(profile, 1)))).toEqual(['older', 'older', 'use', 'use', 'newer']);
    }
  });

  test("a cache is used in the build's form, and emptied in any other: never imported", () => {
    expect([2, 1, 3, null].map((form) => verdict({ kind: 'cache', form, wanted: 2 }, at('standard', 1)))).toEqual(['use', 'remove', 'remove', 'remove']);
  });

  test("a host folder of another data version: dev ends an older one's, unless its app runs; nobody else has one", () => {
    const folder = (version: number, running = false): Found => ({ kind: 'hostFolder', version, running });
    expect([0, 3, 4, 5].map((v) => verdict(folder(v), at('dev', 4)))).toEqual(['end', 'end', 'use', 'keep']);
    expect(verdict(folder(3, true), at('dev', 4))).toBe('keep');
    for (const profile of ['standard', 'test'] as const) expect([0, 1, 2].map((v) => verdict(folder(v), at(profile, 1)))).toEqual(['keep', 'use', 'keep']);
  });
});

describe('older dev data versions', () => {
  test('found by their folders in Application Support, oldest first', () => {
    const names = ['ZellijManager', 'ZellijManager-dev-3', 'ZellijManager-dev', 'ZellijManager-dev-1', 'ZellijManager-dev-01', 'ZellijManager-dev-x', 'ZellijManager-dev-4', 'ZellijManager-devx'];
    // 3 and 4 never had folders of their own there: from 3 on the data is in Tessera-dev.
    expect(olderDevVersions(names, 4)).toEqual([0, 1]);
    expect(olderDevVersions([...names, 'ZellijManager-dev-2'], 4)).toEqual([0, 1, 2]);
    expect(olderDevVersions(names, 1)).toEqual([0]);
    expect(olderDevVersions(['ZellijManager'], 1)).toEqual([]);
  });

  test('a new version takes the hosts of the newest older one, with no login token, and nothing else', () => {
    const host = { id: 'A1B2C3D4-0000-4000-8000-000000000001', name: 'server', kind: 'ssh' as const, target: 'server', tokenName: 'token_2', fullAccess: true };
    expect(seededState({ hosts: [host], folders: { [host.id]: [{ path: '~/x', lastOpened: null }] } }))
      .toEqual({ hosts: [{ ...host, tokenName: null }], folders: {} });
  });

  test('what a host has of them: each version, and its hold servers that answered', () => {
    const out = [
      'older=0',
      'hold 0 {"build":"b","name":"~/a","panes":[{"id":1,"pid":555}],"pid":4321,"socket":"s1"}',
      'hold 0 {"answering":false,"socket":"s2"}',
      'older=2',
      'hold 7 {"pid":99}',
      'hold 2 not json',
    ].join('\n');
    expect(parseOlderSpaces(out)).toEqual([{ version: 0, holdServers: [4321] }, { version: 2, holdServers: [] }]);
    expect(removedVersions('removed=0\nnoise\nremoved=2\n')).toEqual([0, 2]);
  });

  test.each([
    ['find', olderSpacesScript(3, [1])],
    ['clean on a host', cleanSpacesScript([{ version: 0, holdServers: [12, 13] }, { version: 2, holdServers: [] }], "/opt/z'z/zellij", null)],
    ['clean on this Mac', cleanSpacesScript([{ version: 1, holdServers: [] }], null, { tmp: '/var/folders/x/T/' })],
  ])('%s parses as sh and dash', (_label, script) => { expect(shSyntaxError(script)).toBeNull(); });
});

// The scripts run here, in a home of their own, with stand-ins for hold and zellij that note
// what they're asked.
describe('ending older versions on a host', () => {
  const home = mkdtempSync(join(tmpdir(), 'zm-home-'));
  const tmp = mkdtempSync('/tmp/zmS.');
  const sleepers: number[] = [];
  afterAll(() => {
    for (const pid of sleepers) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    rmSync(home, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  });
  const notes = join(home, 'notes');
  const sh = (script: string) => spawnSync('/bin/sh', ['-c', script], { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
  const folder = (v: number) => join(home, devProfile('', tmp, v).hostFolder);
  const sockets = (v: number) => devProfile('', tmp, v).zellijSocketDir ?? '';
  const stub = (file: string, body: string) => { writeFileSync(file, `#!/bin/sh\n${body}\n`); chmodSync(file, 0o755); };

  // Versions 0 to 3 left folders, 3 under Tessera's own name; 1's app is running; 4 is the one
  // connecting, 5 a newer one. A folder with a version under the other name is nobody's.
  const sleeper = spawn('/bin/sleep', ['600'], { detached: true, stdio: 'ignore' });
  sleepers.push(sleeper.pid ?? 0);
  const ended = new Promise<NodeJS.Signals | null>((resolve) => { sleeper.once('exit', (_code, signal) => { resolve(signal); }); });
  for (const v of [0, 1, 2, 3, 4, 5]) {
    mkdirSync(join(folder(v), 'bin'), { recursive: true });
    mkdirSync(sockets(v), { recursive: true });
    writeFileSync(join(folder(v), 'config.kdl'), '');
  }
  const strays = [join(home, '.config/zellij-manager-dev-3'), join(home, '.config/tessera-dev-2'), join(home, '.config/tessera-dev')];
  for (const f of strays) mkdirSync(f, { recursive: true });
  mkdirSync(join(folder(0), 'hold'));
  stub(join(folder(0), 'bin/hold'), `printf '%s\\n' '{"name":"a","pid":${String(sleeper.pid)}}' '{"answering":false,"socket":"x"}'`);
  // 0 had no zellij of its own: the host's is used for it.
  const hostZellij = join(home, 'host zellij');
  stub(hostZellij, `echo "host $ZELLIJ_SOCKET_DIR $*" >> "$HOME/notes"`);
  stub(join(folder(2), 'bin/zellij'), `echo "own $ZELLIJ_SOCKET_DIR $*" >> "$HOME/notes"`);

  test('found: the older ones not kept, with their hold servers', () => {
    const r = sh(olderSpacesScript(4, [1]));
    expect(r.status).toBe(0);
    expect(parseOlderSpaces(r.stdout)).toEqual([{ version: 0, holdServers: [sleeper.pid] }, { version: 2, holdServers: [] }, { version: 3, holdServers: [] }]);
  });

  test('ended and removed; the kept, current and newer ones untouched', () => {
    const spaces = parseOlderSpaces(sh(olderSpacesScript(4, [1])).stdout);
    const r = sh(cleanSpacesScript(spaces, hostZellij, { tmp }));
    expect(r.status).toBe(0);
    expect(removedVersions(r.stdout)).toEqual([0, 2, 3]);
    // As `verdict` has it.
    const none = { newestOlder: null, source: null, importDue: false, madeFrom: null };
    expect([0, 1, 2, 3, 4, 5].filter((v) => verdict({ kind: 'hostFolder', version: v, running: v === 1 }, { profile: 'dev', data: 4, standing: none, window: { from: 3, to: 3 } }) === 'end'))
      .toEqual(removedVersions(r.stdout));
    expect([0, 1, 2, 3, 4, 5].map((v) => existsSync(folder(v)))).toEqual([false, true, false, false, true, true]);
    expect([0, 1, 2, 3, 4, 5].map((v) => existsSync(sockets(v)))).toEqual([false, true, false, false, true, true]);
    expect(strays.map((f) => existsSync(f))).toEqual([true, true, true]);
    expect(readFileSync(notes, 'utf8').split('\n').filter((l) => l.includes('kill-all-sessions') || l.includes('--stop'))).toEqual([
      `host ${sockets(0)} kill-all-sessions --yes`, `host ${sockets(0)} --config ${folder(0)}/config.kdl web --stop`,
      `own ${sockets(2)} kill-all-sessions --yes`, `own ${sockets(2)} --config ${folder(2)}/config.kdl web --stop`,
      `host ${sockets(3)} kill-all-sessions --yes`, `host ${sockets(3)} --config ${folder(3)}/config.kdl web --stop`,
    ]);
  });

  test('the hold server was sent SIGTERM', async () => {
    expect(await Promise.race([ended, new Promise((r) => setTimeout(() => { r('still running'); }, 2000))])).toBe('SIGTERM');
  });

  test('nothing older left: nothing found, and the script still ends well', () => {
    const r = sh(olderSpacesScript(4, [1]));
    expect([r.status, parseOlderSpaces(r.stdout)]).toEqual([0, []]);
  });
});
