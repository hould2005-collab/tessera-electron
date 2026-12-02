import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import * as A from '../../src/core/agents';
import { shSyntaxError } from './sh-syntax';

// Shape as printed by zellij 0.46.1.
const panesJSON = String.raw`[
 {"id": 0, "is_plugin": true, "title": "tab-bar", "tab_id": 0, "tab_position": 0, "tab_name": "Tab #1",
  "attention": {"status": "Idle", "detail": {}, "seen": false}, "program_status": []},
 {"id": 0, "is_plugin": false, "is_focused": true, "title": "me@host:~/code/claude-notes", "terminal_command": null,
  "tab_id": 0, "tab_position": 0, "tab_name": "Tab #1",
  "attention": {"status": "Idle", "text": "", "detail": {}, "seen": false},
  "command_state": {"cwd": {"path": "/home/me/code"}}, "program_status": []},
 {"id": 2, "is_plugin": false, "is_focused": false, "title": "Pane #1", "terminal_command": null,
  "tab_id": 1, "tab_position": 1, "tab_name": "agent",
  "attention": {"status": "NeedsYou", "source": "ProgramStatus", "text": "needs approval: Allow Bash?",
                "detail": {"kind": "Permission", "app": "claude", "body": "Allow Bash?"}, "seen": false},
  "program_status": [{"state": "Blocked", "kind": "Permission", "app": "claude", "msg": "Allow Bash?", "updated_ms": 5}]},
 {"id": 3, "is_plugin": false, "title": "⠐ Codex", "terminal_command": null,
  "tab_id": 2, "tab_position": 2, "tab_name": "review",
  "attention": {"status": "Idle", "text": "", "detail": {}, "seen": true}, "program_status": []},
 {"id": 4, "is_plugin": false, "title": "Pane #4", "terminal_command": "/usr/local/bin/agy --resume",
  "tab_id": 2, "tab_position": 2, "tab_name": "review",
  "attention": {"status": "Done", "text": "done: Turn complete", "detail": {"app": null, "body": "Turn complete"}, "seen": false},
  "program_status": [{"state": "Done", "app": null, "msg": "Turn complete", "updated_ms": 9}]}
]`;

describe('agent panes from list-panes --json --all', () => {
  const agents = A.parsePanes('~∕code', panesJSON) ?? [];
  test("agents found, shell with claude in its folder ignored", () => { expect(agents.map((a) => a.agent)).toEqual(['claude', 'codex', 'agy']); });
  test('agent states', () => { expect(agents.map((a) => a.state)).toEqual(['needsYou', 'idle', 'done']); });
  test('agent message', () => { expect(agents[0]?.message).toBe('Allow Bash?'); });
  test('blocked kind', () => { expect(agents[0]?.kind).toBe('permission'); });
  test('agent tab and pane', () => { expect(agents[0] && [agents[0].tabID, agents[0].tabPosition, agents[0].paneID]).toEqual([1, 1, 2]); });
  test('agent title', () => { expect(A.agentTitle(agents[0]?.agent ?? '')).toBe('Claude'); });
  test("zellij's own attention calls it news", () => { expect(agents.map((a) => a.attentionNews)).toEqual([true, false, true]); });
  test("done from the agent's report only", () => {
    const h = A.parsePanes('s', '[{"id": 0, "title": "agy", "tab_id": 0, "tab_name": "t", "attention": {"status": "Idle", "seen": false, "changed_ms": 1795709457285}, "program_status": [{"state": "Done", "app": "antigravity", "updated_ms": 1}]}]')?.[0];
    expect(h && [h.state === 'done', h.attentionNews, h.changedAt !== null]).toEqual([true, false, true]);
  });
  test('not JSON', () => { expect(A.parsePanes('x', 'No session named x found')).toBeNull(); });
});

describe('agent labels', () => {
  const topic = (title: string, agent: string, tab = 'codex') => A.topicInTitle(title, agent, tab, ['zm-viewer-test']);
  test.each([
    ['✳ Fix sidebar rows', 'claude', 'codex', 'Fix sidebar rows', 'agent title with a task is its topic'],
    ['⠐ Fix claude config', 'claude', 'codex', 'Fix claude config', 'a topic may name the agent'],
    ['✳ Claude Code', 'claude', 'codex', null, "agent's own name is no topic"],
    ['OpenAI Codex', 'codex', 'codex', null, "agent's long name is no topic"],
    ['zm-viewer-test', 'codex', 'codex', null, 'folder name (fresh Codex) is no topic'],
    ['agy', 'agy', 'codex', null, 'command name (fresh Antigravity) is no topic'],
    ['claude --resume', 'claude', 'codex', null, 'command line is no topic'],
    ['me@mac:~/code', 'claude', 'codex', null, 'shell title is no topic'],
    ['tests', 'claude', 'tests', null, 'tab name is no topic'],
  ])('%s (%s): %s', (title, agent, tab, want, _why) => { expect(topic(title, agent, tab)).toBe(want); });

  const pane = (id: number, agent: string, tabName: string, topic: string | null = null): A.AgentPane => ({
    session: 's', paneID: id, tabID: 0, tabPosition: 0, tabName, agent, state: 'idle', message: '', kind: null,
    seen: true, focused: false, cwd: null, changedAt: null, attentionNews: false, topic, label: topic ?? tabName,
  });
  const labels = (ps: A.AgentPane[]) => A.labeled(ps).map((p) => p.label);
  test('tabs named after the agent: just numbers, none for a single one', () => {
    expect(labels([pane(1, 'codex', 'codex'), pane(2, 'agy', 'agy'), pane(3, 'codex', 'codex')])).toEqual(['1', '', '2']);
  });
  test("zellij's default tab name and shell titles say nothing; a chosen name does", () => {
    expect(labels([pane(1, 'codex', 'Tab #2'), pane(2, 'claude', 'me@mac:~/code'), pane(3, 'agy', 'review')])).toEqual(['', '', 'review']);
  });
  test('same agent, same tab name: numbered', () => {
    expect(labels([pane(1, 'codex', 'review'), pane(2, 'codex', 'review')])).toEqual(['review · 1', 'review · 2']);
  });
  test('one tab, several agents: topics tell them apart', () => {
    expect(labels([pane(1, 'claude', 'work', 'Fix rows'), pane(2, 'claude', 'work', 'Write tests'), pane(3, 'claude', 'work')]))
      .toEqual(['Fix rows', 'Write tests', 'work']);
  });
  test('no tab name and no topic: just a number', () => {
    expect(labels([pane(1, 'claude', ''), pane(2, 'claude', '')])).toEqual(['1', '2']);
  });
  test('split per session', () => {
    expect(A.splitSessions('\u001e~∕a\n[1]\n\u001f\n[2]\n\u001eb c\n\n').map((p) => `${p.session}=${p.json.trim()}|${p.tabs.trim()}`))
      .toEqual(['~∕a=[1]|[2]', 'b c=|']);
  });
  test('tabs a client shows', () => {
    expect([...(A.watchedTabs('[{"tab_id":0,"other_focused_clients":[]},{"tab_id":3,"other_focused_clients":[2]}]') ?? [])]).toEqual([3]);
  });
  test('no tab list', () => { expect(A.watchedTabs('There is no session')).toBeNull(); });
  test("new tab's shell pane", () => { expect(A.newestShellPane('review', panesJSON)).toBe(3); });
  test("new tab's shell pane after new-tab's id", () => { expect(A.newestShellPane('review', `1\n${panesJSON}`)).toBe(3); });
  test("the new tab's shell pane is in a tab that wasn't there before, not merely the newest of the name", () => {
    const pane = (id: number, tab: number, name: string, plugin = false) => ({ id, is_plugin: plugin, tab_id: tab, tab_name: name });
    const before = JSON.stringify([pane(0, 0, 'Tab #1'), pane(1, 3, 'a.txt')]);
    // Not listed yet: none, rather than the older a.txt.
    expect(A.newShellPane('a.txt', before, before)).toBeNull();
    expect(A.newShellPane('a.txt', before, JSON.stringify([pane(0, 0, 'Tab #1'), pane(1, 3, 'a.txt'), pane(7, 5, 'a.txt', true), pane(6, 5, 'a.txt')]))).toBe(6);
    // With no list from before, the newest of the name, as 0.2 took.
    expect(A.newShellPane('a.txt', '', before)).toBe(1);
  });
  test("newTabScript's output, divided", () => {
    expect(A.newTabOutput('[1]\n__ZM__NEW_TAB__\n[2]\n')).toEqual({ before: '[1]', after: '[2]\n' });
    expect(A.newTabOutput('\n__ZM__NEW_TAB__\n[2]')).toEqual({ before: '', after: '[2]' });
    expect(A.newTabOutput('[2]')).toEqual({ before: '', after: '[2]' });
  });
  test('a tab name or folder that starts with - is given as a value', () => {
    expect(A.newTabScript('z', 's', '-n.txt', '-x')).toContain("new-tab --name='-n.txt' --cwd='-x' 2>&1");
  });
  test('title with spinner', () => { expect(A.agentInTitle('✳ Claude Code')).toBe('claude'); });
  test('folder-like title', () => { expect(A.agentInTitle('claude-notes')).toBeNull(); });
});

// Switching to an agent's tab waits for the session's terminal: zellij drops a switch made while
// no client is attached. A fake zellij logs each action; its list-clients shows a client from
// the `join`th call on (0: it can't list them).
describe("going to an agent's tab", () => {
  const dir = mkdtempSync(join(tmpdir(), 'zm-focus-'));
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
  const fake = join(dir, 'zellij');
  writeFileSync(fake, `#!/bin/sh
echo "$4" >> "$(dirname "$0")/log"
[ "$4" = list-clients ] || exit 0
join=$(cat "$(dirname "$0")/join")
[ "$join" = 0 ] && exit 1
echo 'CLIENT_ID  ZELLIJ_PANE_ID RUNNING_COMMAND'
[ "$(grep -c '^list-clients$' "$(dirname "$0")/log")" -ge "$join" ] && echo '7          terminal_3     N/A'
exit 0
`);
  chmodSync(fake, 0o755);
  const actions = (script: string, join: number): string[] => {
    rmSync(`${dir}/log`, { force: true });
    writeFileSync(`${dir}/join`, String(join));
    spawnSync('/bin/sh', ['-c', script]);
    return readFileSync(`${dir}/log`, 'utf8').split('\n').filter(Boolean);
  };
  const script = A.focusScript(fake, "~∕a'b", 2, 3);
  test('switched at once when a terminal is attached', () => {
    expect(actions(script, 1)).toEqual(['list-clients', 'go-to-tab-by-id', 'focus-pane-id', 'mark-pane-seen']);
  });
  test('switched once the terminal joins', () => {
    expect(actions(script, 3)).toEqual(['list-clients', 'list-clients', 'list-clients', 'go-to-tab-by-id', 'focus-pane-id', 'mark-pane-seen']);
  });
  test("no wait when the clients can't be listed", () => {
    expect(actions(script, 0)).toEqual(['list-clients', 'go-to-tab-by-id', 'focus-pane-id', 'mark-pane-seen']);
  });
});

describe('the agent scripts parse as sh and dash', () => {
  test.each([
    ['new-tab', A.newTabScript('/z z', "n'm", 'codex', '/h/a b')],
    ['new-tab here', A.newTabScript('/z', 'a', 'claude', null)],
    ['panes', A.listPanesScript('/z', ["~∕a'b", 'c'])],
    ['focus', A.focusScript('/z', "a'b", 2, 3)],
    ['seen', A.markSeenScript('/z', "a'b", 3)],
    ['type', A.typeScript('/z', 'a', 3, 'claude\r')],
  ])('%s', (_label, s) => { expect(shSyntaxError(s)).toBeNull(); });
});
