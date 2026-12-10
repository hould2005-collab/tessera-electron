import { describe, expect, test } from 'vitest';
import type { AgentPane } from '../../src/core/agents';
import type { ListedSession } from '../../src/core/parsing';
import { defaultTemplate } from '../../src/core/setup-prompt';
import { nameForDisplayPath } from '../../src/core/session-name';
import * as R from '../../src/core/store-rules';

const H1 = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const H2 = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';

describe('the sidebar', () => {
  test('remembered folders merged with live sessions, "~" first, then absolute paths, as Finder sorts', () => {
    const items = R.sessionItems(
      [{ path: '~/v10', lastOpened: 5 }, { path: '/srv/a', lastOpened: null }, { path: '~/v9', lastOpened: null }, { path: '~', lastOpened: 1 }],
      [{ name: nameForDisplayPath('~/v10'), exited: false }, { name: nameForDisplayPath('~/new'), exited: true }, { name: 'scratch', exited: false }, { name: 'Alpha', exited: false }],
    );
    expect(items.map((i) => [i.displayPath ?? i.name, i.status, i.lastOpened])).toEqual([
      ['~', 'closed', 1], ['~/new', 'exited', null], ['~/v9', 'closed', null], ['~/v10', 'running', 5], ['/srv/a', 'closed', null],
      ['Alpha', 'running', null], ['scratch', 'running', null],
    ]);
  });
  test('path order', () => {
    expect(['/b', '~/B', '~', '~/a', '/A'].sort(R.pathOrder)).toEqual(['~', '~/a', '~/B', '/A', '/b']);
  });
  test('remembering and forgetting folders', () => {
    const list = [{ path: '~/a', lastOpened: null }];
    expect(R.remember(list, '~/a', false, 9)).toBeNull();
    expect(R.remember(list, '~/a', true, 9)).toEqual([{ path: '~/a', lastOpened: 9 }]);
    expect(R.remember(list, '~/b', false, 9)).toEqual([...list, { path: '~/b', lastOpened: null }]);
    expect(R.remember(list, '~/b', true, 9)).toEqual([...list, { path: '~/b', lastOpened: 9 }]);
    expect(R.forget([...list, { path: '~/b', lastOpened: 1 }], '~/a')).toEqual([{ path: '~/b', lastOpened: 1 }]);
  });
});

describe('getting around', () => {
  test('RecentSessions: "UUID\\tname", the first 20', () => {
    expect(R.parseRecent([`${H1.toLowerCase()}\t~∕x`, `${H2}\tname\twith tab`, 'nope\tx', 'no tab', 3, null]))
      .toEqual([{ host: H1, name: '~∕x' }, { host: H2, name: 'name\twith tab' }]);
    const many = Array.from({ length: 25 }, (_, i) => ({ host: H1, name: String(i) }));
    expect(R.recentLines(many)).toHaveLength(20);
    expect(R.recentLines(many)[0]).toBe(`${H1}\t0`);
  });
  test('at launch, the session last looked at once its host lists', () => {
    const last = { host: H1, name: 'x' };
    const base = { pending: true, selected: false, last, lastHostKnown: true, listed: H1, complete: true, exists: true };
    expect(R.restoreOnListed(base)).toEqual({ pending: false, select: last });
    expect(R.restoreOnListed({ ...base, exists: false })).toEqual({ pending: false, select: null });
    // Its host listed, but a holder there has still to: it may be that one's, so still waiting.
    expect(R.restoreOnListed({ ...base, complete: false })).toEqual({ pending: true, select: null });
    expect(R.restoreOnListed({ ...base, complete: false, exists: false })).toEqual({ pending: true, select: null });
    // Another host listed first: still waiting.
    expect(R.restoreOnListed({ ...base, listed: H2 })).toEqual({ pending: true, select: null });
    // Its host was removed: given up.
    expect(R.restoreOnListed({ ...base, lastHostKnown: false })).toEqual({ pending: false, select: null });
    // Something else chosen first, nothing recent, or already decided: nothing.
    expect(R.restoreOnListed({ ...base, selected: true })).toEqual({ pending: true, select: null });
    expect(R.restoreOnListed({ ...base, last: undefined })).toEqual({ pending: true, select: null });
    expect(R.restoreOnListed({ ...base, pending: false })).toEqual({ pending: false, select: null });
  });
  test('following a switch inside zellij', () => {
    expect(R.followSwitch(true, true)).toBe('show');
    expect(R.followSwitch(true, false)).toBe('keep');
    expect(R.followSwitch(false, false)).toBe('show');
  });
  test('neighbours round the ends, and ⌘N', () => {
    expect(R.neighbour(0, null, 1)).toBeNull();
    expect(R.neighbour(3, null, 1)).toBe(0);
    expect(R.neighbour(3, null, -1)).toBe(2);
    expect(R.neighbour(3, 2, 1)).toBe(0);
    expect(R.neighbour(3, 0, -1)).toBe(2);
    expect(R.neighbour(3, 1, 1)).toBe(2);
    expect([R.rowAt(3, 2), R.rowAt(3, 3), R.rowAt(3, -1)]).toEqual([2, null, null]);
  });
  test('refs', () => {
    expect(R.refKey({ host: H1, name: 'x' })).toBe(`${H1}\tx`);
    expect(R.sameRef({ host: H1, name: 'x' }, { host: H1, name: 'x' })).toBe(true);
    expect(R.sameRef({ host: H1, name: 'x' }, { host: H2, name: 'x' })).toBe(false);
    expect(R.sameRef(null, null)).toBe(true);
    expect(R.sameRef(null, { host: H1, name: 'x' })).toBe(false);
  });
});

describe('hosts in menus and the palette', () => {
  const hosts = [{ id: H1, name: 'Server' }, { id: H2, name: 'This Mac' }];
  test('the Host menu: the selected session\'s host, else the only one', () => {
    expect(R.menuHost(hosts, H2)?.name).toBe('This Mac');
    expect(R.menuHost(hosts, 'gone')).toBeNull();
    expect(R.menuHost(hosts, null)).toBeNull();
    expect(R.menuHost(hosts.slice(0, 1), null)?.name).toBe('Server');
  });
  test('"server:~/x" names a host, in any case; anything else is the fallback\'s', () => {
    const fallback = hosts[1] ?? null;
    expect(R.hostAndPath('server:~/x', hosts, fallback)).toEqual({ host: hosts[0], path: '~/x', prefix: 'server:' });
    expect(R.hostAndPath('nope:~/x', hosts, fallback)).toEqual({ host: fallback, path: 'nope:~/x', prefix: '' });
    expect(R.hostAndPath('~/x', hosts, null)).toEqual({ host: null, path: '~/x', prefix: '' });
    expect(R.hostAndPath('This Mac:', hosts, null)).toEqual({ host: hosts[1], path: '', prefix: 'This Mac:' });
  });
});

describe('opening a file', () => {
  const home = '/home/me';
  test('"~/x", "/x", or relative to the folder, with a line', () => {
    expect(R.fileToOpen('  ~/a/./b.md:12 ', home, null)).toEqual({ path: '/home/me/a/b.md', line: 12 });
    expect(R.fileToOpen('~', home, null)).toEqual({ path: '/home/me', line: null });
    expect(R.fileToOpen('/etc//hosts', home, '/w')).toEqual({ path: '/etc/hosts', line: null });
    expect(R.fileToOpen('src/../x.ts', home, '/w/p')).toEqual({ path: '/w/p/x.ts', line: null });
    expect(R.fileToOpen('x.ts', home, null)).toEqual({ path: '/home/me/x.ts', line: null });
    expect(R.fileToOpen('~x', home, '/w')).toEqual({ path: '/w/~x', line: null });
    expect(R.fileToOpen(' ', home, null)).toEqual({ problem: 'Which file?' });
    expect(R.fileToOpen(':3', home, null)).toEqual({ path: '/home/me/:3', line: null });
  });
  test("relative to the selected session's folder, on its own host only", () => {
    const ref = { host: H1, name: nameForDisplayPath('~/code') };
    expect(R.openFileBase(ref, H1, home)).toBe('/home/me/code');
    expect(R.openFileBase(ref, H2, home)).toBeNull();
    expect(R.openFileBase({ host: H1, name: 'scratch' }, H1, home)).toBeNull();
    expect(R.openFileBase(null, H1, home)).toBeNull();
    expect(R.notOnHost('/home/me/x', home, 'server')).toBe("~/x isn't on server.");
  });
});

describe('sessions', () => {
  test('only a closed session named after a folder is started', () => {
    const name = nameForDisplayPath('~/x');
    expect(R.startFolder('closed', name)).toBe('~/x');
    expect(R.startFolder('exited', name)).toBeNull();
    expect(R.startFolder('running', name)).toBeNull();
    expect(R.startFolder('closed', 'scratch')).toBeNull();
    expect(R.ending).toEqual({ quit: 'Quitting…', delete: 'Deleting…' });
  });
});

describe('agents', () => {
  test("going to an agent marks its tab before the selection changes; a refused session's tabs are left be", () => {
    expect(R.focusSteps(false)).toEqual(['willShow', 'open', 'markSeen', 'focus']);
    expect(R.focusSteps(true)).toEqual(['open', 'markSeen']);
    // An agent tab: shown, nothing asked of zellij, refused terminal or not.
    expect(R.focusSteps(false, true)).toEqual(['showTab', 'markSeen']);
    expect(R.focusSteps(true, true)).toEqual(['showTab', 'markSeen']);
  });
  test('a notification looks its agent up again', () => {
    const a = { paneID: 3 } as AgentPane;
    expect(R.agentToJump([a], 3)).toBe(a);
    expect(R.agentToJump([a], 4)).toBeNull();
    expect(R.agentToJump(undefined, 3)).toBeNull();
  });
  test('⌘T: the last agent if the host has it, else one it has', () => {
    expect(R.tabAgent('codex', null)).toBe('codex');
    expect(R.tabAgent('codex', { codex: { kind: 'onPath' }, claude: { kind: 'onPath' } })).toBe('codex');
    expect(R.tabAgent('codex', { codex: { kind: 'missing' }, claude: { kind: 'onPath' } })).toBe('claude');
    expect(R.tabAgent('codex', { codex: { kind: 'missing' }, claude: { kind: 'missing' }, agy: { kind: 'missing' } })).toBeNull();
    expect(R.noAgent('server')).toBe('No agent is installed on server. Host ▸ Install Agent installs one.');
    expect(R.noAgent(null)).toBe('No agent is installed on this host. Host ▸ Install Agent installs one.');
  });
  test("why an agent can't start", () => {
    expect(R.agentProblem('claude', 'server', { kind: 'missing' })).toBe("Claude Code isn't installed on server. Host ▸ Install Agent installs it.");
    expect(R.agentProblem('agy', 'server', { kind: 'offPath', path: '/opt/agy' })).toBe("Antigravity is installed on server, but its shell doesn't find it (not on PATH).");
    expect(R.agentProblem('gemini', 'server', { kind: 'missing' })).toBe("Gemini isn't installed on server. Host ▸ Install Agent installs it.");
    expect(R.agentProblem('claude', 'server', { kind: 'onPath' })).toBeNull();
    expect(R.agentProblem('claude', 'server', undefined)).toBeNull();
  });
});

describe('settings', () => {
  test("0.2's keys and what they read as", () => {
    expect(Object.keys(R.settingsDefaults)).toEqual(['SidebarHidden', 'SidebarWidth', 'TerminalFontDelta', 'HoverPreviewMode', 'LastAgent', 'RecentSessions']);
    expect(R.fontDeltas).toEqual({ min: -6, max: 27 });
    expect([R.clamp(-9, R.fontDeltas), R.clamp(3, R.fontDeltas), R.clamp(40, R.fontDeltas)]).toEqual([-6, 3, 27]);
    expect([R.clamp(100, R.sidebarWidths), R.clamp(999, R.sidebarWidths)]).toEqual([200, 420]);
  });
});

describe('the shell setup prompt', () => {
  test('the file Edit makes, and the template read back from it', () => {
    const file = R.setupPromptFile(defaultTemplate);
    expect(file.startsWith("<!-- Tessera's shell setup prompt")).toBe(true);
    expect(file).toContain('-->\n\n');
    expect(R.setupTemplate(file)).toBe(defaultTemplate.trim());
    expect(R.setupTemplate('mine {{HOST}}\n')).toBe('mine {{HOST}}\n');
    expect(R.setupTemplate('<!-- never closed\nmine')).toBe('<!-- never closed\nmine');
    expect(R.setupTemplate('<!-- note -->\n\n  mine\n\n')).toBe('mine');
  });
  test('what it says once copied', () => {
    expect(R.setupPromptCopied('This Mac', true, true)).toBe(
      "The shell setup prompt for this Mac is on the clipboard. Paste it into Claude Code, Codex or Antigravity running on this Mac (a This Mac session's Session ▸ New Agent Tab starts one).");
    expect(R.setupPromptCopied('server', false, false)).toBe(
      'The shell setup prompt for server is on the clipboard. Paste it into Claude Code, Codex or Antigravity running on this Mac, in any terminal here. It sets up server over ssh and changes nothing on this Mac.');
  });
});

describe("a host's pages loading again", () => {
  test('the sessions that no longer run lose their views first', () => {
    const status = (n: string): 'running' | 'exited' | 'closed' => (n === 'a' ? 'running' : n === 'b' ? 'exited' : 'closed');
    expect(R.endedViews(new Set(['a', 'b', 'c']), status)).toEqual(['b', 'c']);
    expect(R.endedViews([], status)).toEqual([]);
  });
});

describe('a zellij session that ends while its page is open', () => {
  const z = (name: string, exited = false): ListedSession => ({ name, holder: 'zellij', exited, created: '' });
  const h = (name: string): ListedSession => ({ name, holder: 'hold', exited: false, created: '' });
  test('one that ran on the last list and is listed as ended on this one loses its view', () => {
    expect(R.zellijEnded(['a', 'b'], [z('a'), z('b', true)])).toEqual({ ended: ['b'], running: ['a'] });
  });
  test("one not listed at all keeps it, and is still watched: a list zellij failed to make, or a session renamed in zellij", () => {
    expect(R.zellijEnded(['a', 'b'], [])).toEqual({ ended: [], running: ['a', 'b'] });
    expect(R.zellijEnded(['a'], [z('a2')])).toEqual({ ended: [], running: ['a2', 'a'] });
    // It ended while the list was bad: the next good list still drops its view.
    expect(R.zellijEnded(['a', 'b'], [z('a', true), z('b')])).toEqual({ ended: ['a'], running: ['b'] });
  });
  test('only a change counts: one listed as ended that Resume is opening keeps its page', () => {
    // Ended on both lists: it ran on neither, so its new page is left to attach.
    expect(R.zellijEnded([], [z('a', true)])).toEqual({ ended: [], running: [] });
    expect(R.zellijEnded(['b'], [z('a', true), z('b')])).toEqual({ ended: [], running: ['b'] });
  });
  test("hold's sessions are its own to end; one moved to hold is still running", () => {
    expect(R.zellijEnded(['a'], [h('a'), h('b')])).toEqual({ ended: [], running: [] });
  });
});
