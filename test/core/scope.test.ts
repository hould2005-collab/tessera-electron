import { describe, expect, test } from 'vitest';
import { parseCLI, place, type CLICommand, type CLIHost, type CLISession } from '../../src/core/cli';
import * as sc from '../../src/core/scope';

// This Mac (0), and two ssh hosts with the same folders.
const hosts: CLIHost[] = [{ name: 'This Mac', home: '/Users/me' }, { name: 'gpu', home: '/home/me' }, { name: 'Lab Box', home: '/home/me' }];
const sessions: CLISession[] = [
  { host: 0, name: '~/code/app' }, { host: 1, name: '~/code/app' }, { host: 2, name: '~/code/app' },
  { host: 1, name: '~/code/train' }, { host: 2, name: '~/notes' },
];
const entries: sc.ScopeHost[] = [
  { id: '0000AAAA-0000-0000-0000-000000000000', local: true, fullAccess: false },
  { id: '1111BBBB-0000-0000-0000-000000000000', local: false, fullAccess: false },
  { id: '2222CCCC-0000-0000-0000-000000000000', local: false, fullAccess: true },
];
const mac: sc.Caller = { host: 0, full: true };
const gpu: sc.Caller = { host: 1, full: false };
const lab: sc.Caller = { host: 2, full: true };
const here = (h: number) => place(h, null, null);
const on = (c: sc.Caller, t: string) => {
  const r = sc.resolveFor(c, t, hosts, sessions, here(c.host ?? -1));
  return r.ok ? r.value.session : r.message;
};
const no = 'Not allowed from gpu. Give it full access in Tessera to reach other hosts.';

describe('who is asking', () => {
  test("by the socket: mac.sock is This Mac's, with every host", () => {
    expect(sc.callerFor('mac', entries)).toEqual({ host: 0, full: true });
    expect(sc.callerFor('mac', entries.slice(1))).toEqual({ host: null, full: true });
  });
  test("a host's socket: its own host, and the access the user gave it", () => {
    expect(sc.callerFor('1111bbbb', entries)).toEqual({ host: 1, full: false });
    expect(sc.callerFor('2222cccc', entries)).toEqual({ host: 2, full: true });
  });
  test("a removed host's socket, or This Mac's id as a host socket, is no one's", () => {
    expect(sc.callerFor('9999dddd', entries)).toBeNull();
    expect(sc.callerFor('0000aaaa', entries)).toBeNull();
  });
  test('two hosts whose ids start alike: the socket could be either, so it is no one\'s', () => {
    const twin = { id: '1111BBBB-9999-0000-0000-000000000000', local: false, fullAccess: true };
    expect(sc.callerFor('1111bbbb', [...entries, twin])).toBeNull();
  });
  test('who may reach which host', () => {
    expect([0, 1, 2].map((i) => sc.mayReach(gpu, i))).toEqual([false, true, false]);
    expect([0, 1, 2].map((i) => sc.mayReach(lab, i))).toEqual([true, true, true]);
    expect(sc.mayReach({ host: null, full: false }, 0)).toBe(false);
  });
});

describe('a host without full access', () => {
  test('sees only itself', () => {
    expect(sc.visibleHosts(gpu, 3)).toEqual([1]);
    expect(sc.visibleHosts(mac, 3)).toEqual([0, 1, 2]);
    expect(sc.visibleHosts(lab, 3)).toEqual([0, 1, 2]);
  });
  test("a name every host has means its own; This Mac's would be ambiguous", () => {
    expect(on(gpu, 'app')).toBe(1);
    expect(on(gpu, '~/code/app')).toBe(1);
    expect(on(mac, 'app')).toBe(0);
  });
  test("an absolute path matches only its own host's", () => {
    expect(on(gpu, '/home/me/code/app')).toBe(1);
  });
  test("another host's session is not found, and its name isn't shown", () => {
    const m = on(gpu, 'notes');
    expect(m).toBe('No session matches “notes”. `tessera sessions` lists them.');
  });
  test('its own host: in front is fine', () => {
    expect(on(gpu, 'gpu:app')).toBe(1);
    expect(on(gpu, 'GPU:~/code/train#3')).toBe(3);
  });
  test('any other host: in front is refused with the same words, whether or not it exists', () => {
    for (const t of ['thismac:app', 'Lab Box:notes', 'lab box:~/notes#2', 'nosuch:app', 'nosuch:']) expect(on(gpu, t)).toBe(no);
  });
  test('the same targets, with full access', () => {
    expect(on(lab, 'gpu:train')).toBe(3);
    expect(on(mac, 'labbox:notes')).toBe(4);
    expect(on(lab, 'app')).toBe(2);
  });
  test("a caller whose host is gone can't resolve anything", () => {
    expect(sc.resolveFor({ host: null, full: false }, 'app', hosts, sessions, here(-1))).toEqual({ ok: false, message: sc.removedHost });
  });
});

describe('host words', () => {
  test.each([
    ['gpu:~/x', { word: 'gpu', rest: '~/x' }],
    ['Lab Box:notes', { word: 'Lab Box', rest: 'notes' }],
    ['~/a:b', null], ['/x:y', null], ['./a:b', null], [':x', null], ['x', null],
    ['notes.md:12', null], ['src/x.ts:3:4', null], ['README:12', null], ['a/b:c', null],
  ])('%j', (t, want) => { expect(sc.hostWord(t)).toEqual(want); });
});

describe('files and folders (open, new)', () => {
  test("a host's own, relative to its folder, never another's", () => {
    expect(sc.pathFor(gpu, 'x.md', hosts, 0)).toEqual({ ok: true, value: { host: 1, path: 'x.md', relative: true } });
    expect(sc.pathFor(gpu, 'gpu:~/x.md', hosts, 0)).toEqual({ ok: true, value: { host: 1, path: '~/x.md', relative: true } });
    expect(sc.pathFor(gpu, 'notes.md:12', hosts, 0)).toEqual({ ok: true, value: { host: 1, path: 'notes.md:12', relative: true } });
    expect(sc.pathFor(gpu, 'thismac:/etc/hosts', hosts, 0)).toEqual({ ok: false, message: no });
    expect(sc.pathFor(gpu, 'elsewhere:/etc/hosts', hosts, 0)).toEqual({ ok: false, message: no });
  });
  test("with full access, as 0.2: a host: names one, else the caller's, else the first connected", () => {
    expect(sc.pathFor(mac, 'gpu:~/x', hosts, 0)).toEqual({ ok: true, value: { host: 1, path: '~/x', relative: false } });
    expect(sc.pathFor(mac, 'x', hosts, 2)).toEqual({ ok: true, value: { host: 0, path: 'x', relative: true } });
    expect(sc.pathFor({ host: null, full: true }, 'x', hosts, 2)).toEqual({ ok: true, value: { host: 2, path: 'x', relative: false } });
    expect(sc.pathFor(mac, 'elsewhere:x', hosts, 0)).toEqual({ ok: true, value: { host: 0, path: 'elsewhere:x', relative: true } });
  });
});

describe('every command is checked', () => {
  const cmd = (...args: string[]): CLICommand => {
    const r = parseCLI(args);
    if (!r.ok) throw new Error(r.message);
    return r.value.command;
  };
  test.each([
    ['go', 'thismac:app'], ['send', 'thismac:app#1', 'hi'], ['read', 'thismac:app#1'], ['wait', 'thismac:app#1'],
    ['keys', 'thismac:app#1', 'Enter'], ['type', 'thismac:app#1', 'x'], ['write', 'thismac:app#1', '-'], ['watch', 'thismac:app#1'],
    ['seen', 'thismac:app'], ['quit', 'thismac:app'], ['delete', 'thismac:app'], ['tab', '--in', 'thismac:app'],
    ['open', 'thismac:/etc/hosts'], ['new', 'thismac:~/x'],
    ['new', '--agent', 'codex', 'thismac:~/x'], ['read', 'thismac:app@codex-1'], ['send', 'thismac:app@codex-1', 'hi'],
    ['interrupt', 'thismac:app@codex-1'], ['go', 'thismac:app@codex-1'],
  ])('%s', (...args) => {
    expect(sc.checkScope(gpu, cmd(...args), hosts)).toBe(no);
    expect(sc.checkScope(lab, cmd(...args), hosts)).toBeNull();
  });
  test("approve and deny: This Mac's tessera, or a host's with full access; never one without, even on its own host", () => {
    for (const verb of ['approve', 'deny']) {
      expect(sc.checkScope(gpu, cmd(verb, 'app@codex-1', 'k1'), hosts)).toBe(sc.answerNeedsFull);
      expect(sc.checkScope(lab, cmd(verb, 'notes@codex-1', 'k1'), hosts)).toBeNull();
      expect(sc.checkScope(mac, cmd(verb, 'gpu:~/code/app@codex-1', 'k1'), hosts)).toBeNull();
    }
  });
  test('a conversation is found as its session is, within what the caller may name', () => {
    expect(on(gpu, 'app@codex-2')).toBe(1);
    expect(sc.resolveFor(gpu, 'app@codex-2', hosts, sessions, here(1))).toMatchObject({ ok: true, value: { tab: { kind: 'codex', number: 2 }, pane: null } });
    expect(on(gpu, 'notes@codex-1')).toContain('No session matches');
  });
  test('the listings cover every host the caller may see', () => {
    for (const c of [cmd('sessions'), cmd('agents', '--waiting'), cmd('seen')]) expect(sc.namedBy(c).everyHost).toBe(true);
    expect(sc.namedBy(cmd('context'))).toEqual({ targets: [], paths: [], everyHost: false });
  });
});
