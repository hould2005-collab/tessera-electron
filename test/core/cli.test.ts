import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { AgentState } from '../../src/core/agents';
import * as C from '../../src/core/cli';
import { cliScript, socketFolder, socketPath, writeCLI, binFolder } from '../../src/core/host-setup';
import { hostSide, standardProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { shq } from '../../src/core/shell';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

const ok = (args: string[]) => { const r = C.parseCLI(args); return r.ok ? r.value : null; };
const message = (args: string[]) => { const r = C.parseCLI(args); return r.ok ? null : r.message; };
const inv = (command: C.CLICommand, json = false): C.CLIInvocation => ({ command, json });

describe('requests', () => {
  const pairs = C.decodeForm('arg=send&arg=hello%20world&arg=a+b%2Bc&arg=%E4%B8%AD%27&arg=&via=1a2b&cwd=%2Fh%2Fx');
  test('form keys', () => { expect(pairs.map((p) => p[0])).toEqual(['arg', 'arg', 'arg', 'arg', 'arg', 'via', 'cwd']); });
  test('form values', () => { expect(pairs.map((p) => p[1])).toEqual(['send', 'hello world', 'a b+c', "中'", '', '1a2b', '/h/x']); });
  const req = C.requestFromForm(pairs);
  test('request args in order', () => { expect(req.args).toEqual(['send', 'hello world', 'a b+c', "中'", '']); });
  test('request via and cwd', () => { expect([req.via, req.cwd]).toEqual(['1a2b', '/h/x']); });
  test('no stdin unless sent', () => { expect(req.stdin).toBeNull(); });
  test('bad escape kept as typed', () => { expect(C.decodeForm('arg=%zz').map((p) => p[1])).toEqual(['%zz']); });

  // Where it ran: zellij's names and hold's are both posted, and one is chosen (M7 step 7).
  const from = (form: string) => C.requestFromForm(C.decodeForm(form));
  const zellij = from('arg=context&session=z&pane=3&hold_session=&hold_pane=');
  const hold = from('arg=context&session=&pane=&hold_session=~%E2%88%95a&hold_pane=2');
  const both = from('arg=context&session=mine&pane=0&hold_session=~%E2%88%95a&hold_pane=2');
  test("hold's session and pane, when posted", () => {
    expect([zellij.session, zellij.pane, zellij.hold]).toEqual(['z', '3', { session: '', pane: '' }]);
    expect(hold.hold).toEqual({ session: '~∕a', pane: '2' });
    expect(from('arg=context&session=z&pane=3').hold).toBeUndefined();
  });
  // What runs on the caller's host: a name, and the holder it runs in. A closed row isn't there.
  test.each([
    ['a zellij pane', zellij, { z: 'zellij' }, { session: 'z', pane: '3' }],
    ["an older script's request, with no word of hold", from('arg=x&session=z&pane=3'), { z: 'zellij' }, { session: 'z', pane: '3' }],
    ['a hold pane', hold, { '~∕a': 'hold' }, { session: '~∕a', pane: '2' }],
    ['outside both', from('arg=x&hold_session=&hold_pane='), {}, { session: '', pane: '' }],
    ["the person's own zellij inside a hold pane: hold's is Tessera's", both, { '~∕a': 'hold' }, { session: '~∕a', pane: '2' }],
    ["both run, each in its own holder: hold's", both, { '~∕a': 'hold', mine: 'zellij' }, { session: '~∕a', pane: '2' }],
    ["hold's stale, its session ended (a closed row runs nowhere): zellij's", both, { mine: 'zellij' }, { session: 'mine', pane: '0' }],
    ["hold's stale, its name now a zellij session: zellij's", both, { '~∕a': 'zellij', mine: 'zellij' }, { session: 'mine', pane: '0' }],
    ["zellij's stale, its session ended: hold's", both, { '~∕a': 'hold' }, { session: '~∕a', pane: '2' }],
    ["zellij's stale, its name now a hold session: hold's", both, { '~∕a': 'hold', mine: 'hold' }, { session: '~∕a', pane: '2' }],
    ["each names a session of the other holder: hold's, so the answer names it", both, { '~∕a': 'zellij', mine: 'hold' }, { session: '~∕a', pane: '2' }],
    ["neither runs: hold's, so the answer names it", both, {}, { session: '~∕a', pane: '2' }],
    ["only zellij's posted, and it is a hold session now: still zellij's word", zellij, { z: 'hold' }, { session: 'z', pane: '3' }],
    ['a pane of hold with no number', from('arg=x&hold_session=h'), { h: 'hold' }, { session: 'h', pane: '' }],
  ] as const)('where it ran, %s', (_what, r, running, want) => {
    expect(C.ranIn(r, (n) => (running as Record<string, 'hold' | 'zellij' | undefined>)[n] ?? null)).toEqual(want);
  });

  const body = 'arg=agents';
  const raw = `POST /run HTTP/1.1\r\nHost: tessera\r\nContent-Length: ${String(body.length)}\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\n`;
  test('http: body still to come', () => { expect(C.parseHTTP(utf8Encode(raw)).kind).toBe('incomplete'); });
  test('http: header still to come', () => { expect(C.parseHTTP(utf8Encode('POST /run HTTP/1.1\r\nHost: x')).kind).toBe('incomplete'); });
  test('http: a complete request', () => {
    const r = C.parseHTTP(utf8Encode(raw + body));
    if (r.kind !== 'request') throw new Error(r.kind);
    expect([r.request.method, r.request.path, utf8Decode(r.request.body), r.request.headers['content-type']])
      .toEqual(['POST', '/run', body, 'application/x-www-form-urlencoded']);
  });
  test('http: junk is bad', () => { expect(C.parseHTTP(utf8Encode('hello\r\n\r\n')).kind).toBe('bad'); });
  test('http: too big is bad', () => { expect(C.parseHTTP(utf8Encode('POST / HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n')).kind).toBe('bad'); });
  test('http response, last line break left to the script', () => {
    expect(utf8Decode(C.httpResponse(C.replyNotFound('No such session.\n'))))
      .toBe('HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 16\r\nConnection: close\r\n\r\nNo such session.');
  });
  test('reply without trailing line breaks', () => { expect(C.replyOK('x\n\n').body).toBe('x'); });
});

describe('parsing the command line', () => {
  test.each<[string[], C.CLIInvocation, string]>([
    [[], inv({ kind: 'help', command: null }), 'no arguments: help'],
    [['--help'], inv({ kind: 'help', command: null }), '--help: help'],
    [['help', 'send'], inv({ kind: 'help', command: 'send' }), 'help for a command'],
    [['send', '-h'], inv({ kind: 'help', command: 'send' }), '-h after a command'],
    [['agents', '--waiting', '--json'], inv({ kind: 'agents', waiting: true }, true), 'agents flags'],
    [['agents'], inv({ kind: 'agents', waiting: false }), 'agents'],
    [['sessions', '--json'], inv({ kind: 'sessions' }, true), 'sessions --json'],
    [['context'], inv({ kind: 'context' }), 'context'],
    [['go', 'server:~/x#3'], inv({ kind: 'go', target: 'server:~/x#3' }), 'go'],
    [['new', '~/x', '--go'], inv({ kind: 'new', folder: '~/x', go: true, agent: null }), 'new --go'],
    // M5's conversations.
    [['new', '--agent', 'codex', '~/x'], inv({ kind: 'new', folder: '~/x', go: false, agent: 'codex' }), 'new --agent'],
    [['new', '--agent', 'agy', '~/x', '--go'], inv({ kind: 'new', folder: '~/x', go: true, agent: 'agy' }), 'new --agent agy'],
    [['new', '--agent', 'Antigravity', '~/x'], inv({ kind: 'new', folder: '~/x', go: false, agent: 'agy' }), 'new --agent by its title'],
    [['read', '~/x@codex-2', '--json'], inv({ kind: 'read', target: '~/x@codex-2', lines: null, full: false, ansi: false }, true), 'read --json'],
    [['approve', '~/x@codex-2', 'k1'], inv({ kind: 'answer', target: '~/x@codex-2', key: 'k1', approve: true }), 'approve'],
    [['deny', '@codex-1', 'k1'], inv({ kind: 'answer', target: '@codex-1', key: 'k1', approve: false }), 'deny'],
    [['interrupt', '@codex-1'], inv({ kind: 'interrupt', target: '@codex-1' }), 'interrupt'],
    [['tab'], inv({ kind: 'tab', agent: null, in: null, prompt: null, go: false }), "tab with ⌘T's agent"],
    [['tab', 'codex', '--in', 'server:x', '--prompt', 'fix it', '--go'], inv({ kind: 'tab', agent: 'codex', in: 'server:x', prompt: 'fix it', go: true }), 'tab with everything'],
    [['codex', '--prompt=fix it'], inv({ kind: 'tab', agent: 'codex', in: null, prompt: 'fix it', go: false }), 'agent name as command, --flag=value'],
    [['agent', 'antigravity'], inv({ kind: 'tab', agent: 'agy', in: null, prompt: null, go: false }), 'agent by title'],
    [['claude-code'], inv({ kind: 'tab', agent: 'claude', in: null, prompt: null, go: false }), 'agent by dashed title'],
    [['send', '#3', 'run', 'the tests'], inv({ kind: 'send', target: '#3', text: 'run the tests', enter: true, now: false }), 'send joins the text'],
    [['send', 'a@codex-1', '--now', 'faster'], inv({ kind: 'send', target: 'a@codex-1', text: 'faster', enter: true, now: true }), 'send --now'],
    [['send', '#3', '--no-enter', '--', '--force'], inv({ kind: 'send', target: '#3', text: '--force', enter: false, now: false }), '-- ends the options'],
    [['send', '#3', ''], inv({ kind: 'send', target: '#3', text: '', enter: true, now: false }), 'send nothing: just Return'],
    [['send', '#3', '-'], inv({ kind: 'send', target: '#3', text: '-', enter: true, now: false }), 'send - (stdin)'],
    [['read', '#3', '--lines', '20', '--full'], inv({ kind: 'read', target: '#3', lines: 20, full: true, ansi: false }), 'read flags'],
    [['wait', 'x'], inv({ kind: 'wait', target: 'x', timeout: 3600, until: { kind: 'agent' } }), "wait's default timeout"],
    [['wait', 'x', '--timeout', '30'], inv({ kind: 'wait', target: 'x', timeout: 30, until: { kind: 'agent' } }), 'wait --timeout'],
    [['seen'], inv({ kind: 'seen', target: null }), 'seen all'],
    [['SEEN', 'x'], inv({ kind: 'seen', target: 'x' }), 'commands in any case'],
    [['quit', 'x'], inv({ kind: 'quit', session: 'x' }), 'quit'],
    [['delete', 'x'], inv({ kind: 'delete', session: 'x' }), 'delete'],
    // 1.0's pane verbs.
    [['read', '#3', '--ansi', '--full'], inv({ kind: 'read', target: '#3', lines: null, full: true, ansi: true }), 'read --ansi'],
    [['wait', 'x', '--quiet', '5'], inv({ kind: 'wait', target: 'x', timeout: 3600, until: { kind: 'quiet', seconds: 5 } }), 'wait --quiet'],
    [['wait', 'x', '--match=$ ', '--timeout', '9'], inv({ kind: 'wait', target: 'x', timeout: 9, until: { kind: 'match', text: '$ ' } }), 'wait --match'],
    [['keys', '#3', 'Esc', 'ctrl c', 'Ctrl+Shift+a', 'Ctrl++', ':', 'enter'], inv({ kind: 'keys', target: '#3', keys: ['Esc', 'Ctrl c', 'Ctrl Shift a', 'Ctrl +', ':', 'Enter'] }), 'keys, in zellij\'s names'],
    [['type', '#3', 'ls', '-la'], inv({ kind: 'type', target: '#3', text: 'ls -la' }), 'type joins the text'],
    [['write', '#3', '-'], inv({ kind: 'write', target: '#3', data: '-' }), 'write - (stdin)'],
    [['watch', '#3'], inv({ kind: 'watch', target: '#3', ansi: false }), 'watch'],
  ])('%j: %s', (args, want, _why) => { expect(ok(args)).toEqual(want); });

  test.each<[string[], string, string]>([
    [['frobnicate'], 'tessera: no command “frobnicate”', 'unknown command'],
    [['agents', '--everything'], 'tessera agents: no option --everything.', 'unknown option'],
    [['read', '#3', '--lines', 'many'], 'whole number', '--lines needs a number'],
    [['read', '#3', '--lines'], '--lines needs a value', '--lines without its value'],
    [['agents', '--json=yes'], 'takes no value', 'a switch given a value'],
    [['send', '#3'], 'what text?', 'send without text'],
    [['go'], 'which one?', 'go without target'],
    [['tab', 'vim'], 'no agent “vim”', 'tab with an unknown agent'],
    [['codex', 'fix it'], '--prompt', 'a prompt without --prompt'],
    [['go', 'a', 'b'], 'one at a time', 'go with two targets'],
    [['help', 'nope'], 'no command “nope”', 'help for an unknown command'],
    [['keys', '#3', 'Hyper a'], '“Hyper a” isn\'t a key', 'keys: a modifier zellij lacks'],
    [['keys', '#3', 'F13'], '“F13” isn\'t a key', 'keys: a key zellij lacks'],
    [['keys', '#3', 'Ctrl'], '“Ctrl” isn\'t a key', 'keys: a modifier alone'],
    [['keys', '#3', 'Ctrl Ctrl c'], 'isn\'t a key', 'keys: a modifier twice'],
    [['keys', '#3'], 'which keys?', 'keys without keys'],
    [['wait', 'x', '--quiet', '2', '--match', 'y'], 'not both', 'wait: --quiet and --match'],
    [['wait', 'x', '--quiet', '0'], 'at least 1', 'wait: --quiet 0'],
    [['wait', 'x', '--match', ''], '--match needs some text', 'wait: --match with nothing'],
    [['write', '#3'], 'what?', 'write without data'],
    [['watch', 'a', 'b'], 'one pane at a time', 'watch two'],
    [['new', '--agent', 'claude', '~/x'], 'no conversations with “claude”: codex or agy.', 'new --agent with an agent Tessera can\'t draw'],
    [['approve', '@codex-1'], 'Its KEY is in read', 'approve without the key'],
    [['deny'], 'which conversation', 'deny without anything'],
    [['interrupt'], 'which conversation?', 'interrupt without a target'],
  ])('%j: %s', (args, want, _why) => { expect(message(args)).toContain(want); });

  test('help lists the pane verbs', () => {
    for (const v of ['keys TARGET KEY...', 'type TARGET TEXT', 'write TARGET DATA', 'watch TARGET']) expect(C.helpText()).toContain(v);
    expect(C.helpText('wait')).toContain('--match TEXT');
    expect(C.helpText('keys')).toContain('Shift+Enter is Enter there');
  });

  test('help lists the commands', () => { expect(C.helpText()).toContain('send TARGET TEXT'); });
  test('help lists the conversation verbs', () => {
    for (const v of ['approve ID KEY', 'deny ID KEY', 'interrupt ID']) expect(C.helpText()).toContain(v);
    expect(C.helpText('new')).toContain('--agent AGENT');
    expect(C.helpText('read')).toContain('--json');
  });
  test("a command's help", () => { expect(C.helpText('send').startsWith('Usage: tessera send TARGET TEXT [--no-enter]')).toBe(true); });
  test("an agent's help is tab's", () => { expect(C.helpText('codex').startsWith('Usage: tessera tab')).toBe(true); });
});

describe('targets', () => {
  const hosts: C.CLIHost[] = [{ name: 'This Mac', home: '/Users/me' }, { name: 'server', home: '/home/me' }];
  const sessions: C.CLISession[] = [
    { host: 0, name: nameForDisplayPath('~/code/tessera') }, { host: 0, name: nameForDisplayPath('~/proj') },
    { host: 1, name: nameForDisplayPath('~/proj') }, { host: 1, name: nameForDisplayPath('~/work/life-ops') },
    { host: 1, name: 'dev' }, { host: 1, name: nameForDisplayPath('/srv/data') }, { host: 1, name: nameForDisplayPath('~/c#/x') },
    { host: 1, name: nameForDisplayPath('~/w@codex-1') }, { host: 1, name: nameForDisplayPath('~/w') },
  ];
  const onServer = C.place(1, nameForDisplayPath('~/work/life-ops'), '/home/me/work/life-ops/src');
  const nowhere = C.place(null, '', '');
  const target = (t: string, here = onServer): string => {
    const r = C.resolveTarget(t, hosts, sessions, here);
    if (!r.ok) return `! ${r.message}`;
    const s = sessions[r.value.session];
    return s ? C.targetID(hosts[s.host] ?? { name: '', home: '' }, s.name, r.value.pane, r.value.tab) : '?';
  };
  test.each<[string, string, string]>([
    ['server:~/proj#3', 'server:~/proj#3', 'full pane id'],
    ['thismac:~/proj', 'thismac:~/proj', 'host handle, folder'],
    ['This Mac:~/proj', 'thismac:~/proj', 'host name as shown'],
    ['~/proj', 'server:~/proj', "same folder on two hosts: the caller's"],
    ['proj', 'server:~/proj', "last part, caller's host first"],
    ['#5', 'server:~/work/life-ops#5', 'a pane of this session'],
    ['.', 'server:~/work/life-ops', 'this session'],
    ['', 'server:~/work/life-ops', 'nothing: this session'],
    ['./', '! No session matches “./”. `tessera sessions` lists them.', 'this folder is a subfolder, not a session'],
    ['..', 'server:~/work/life-ops', 'the parent folder'],
    ['/home/me/proj', 'server:~/proj', "absolute path abbreviated with the host's home"],
    ['/srv/data#2', 'server:/srv/data#2', 'absolute folder outside home'],
    ['dev', 'server:dev', 'a session not named after a folder'],
    ['tess', 'thismac:~/code/tessera', 'a few letters'],
    ['lo', 'server:~/work/life-ops', 'letters at word starts'],
    ['TESSERA', 'thismac:~/code/tessera', 'last part in any case'],
    ['server:tessera', '! No session matches “server:tessera”. `tessera sessions` lists them.', 'host narrows the search'],
    ['~/c#/x', 'server:~/c#/x', "a # that isn't a pane id"],
    ['~/c#/x#4', 'server:~/c#/x#4', 'a # in the folder, then a pane'],
    ['thismac:', '! Which session on This Mac?', 'another host alone'],
    ['server:', 'server:~/work/life-ops', 'this host alone: this session'],
    ['zzzz', '! No session matches “zzzz”. `tessera sessions` lists them.', 'no match'],
    ['.#5', 'server:~/work/life-ops#5', 'a pane of this session, without a #-comment'],
    // M5's conversations: "@codex-N" after the session.
    ['server:~/proj@codex-2', 'server:~/proj@codex-2', "a conversation's full id"],
    ['proj@codex-1', 'server:~/proj@codex-1', 'a conversation of a session by its last part'],
    ['@codex-3', 'server:~/work/life-ops@codex-3', 'a conversation of this session'],
    ['~/c#/x@codex-1', 'server:~/c#/x@codex-1', 'a # in the folder, then a conversation'],
    ['~/proj#2@codex-1', '! “~/proj#2@codex-1” names a pane and an agent tab: one or the other.', 'a pane and a conversation'],
    ['~/proj@codex-0', '! No session matches “~/proj@codex-0”. `tessera sessions` lists them.', 'no conversation is numbered 0'],
  ])('%s', (t, want, _why) => { expect(target(t)).toBe(want); });
  test('a folder whose name ends in @codex-1 is named by the id `sessions` prints for it, not taken for a conversation', () => {
    const at = (t: string) => C.resolveTarget(t, hosts, sessions, onServer);
    expect(at('~/w@codex-1')).toEqual({ ok: true, value: { session: 7, pane: null, tab: null } });
    expect(at('server:/home/me/w@codex-1#2')).toEqual({ ok: true, value: { session: 7, pane: 2, tab: null } });
    expect(at('~/w@codex-2')).toEqual({ ok: true, value: { session: 8, pane: null, tab: { kind: 'codex', number: 2 } } });
  });
  test('same folder, caller on neither', () => {
    expect(target('~/proj', nowhere).startsWith('! “~/proj” could be any of: thismac:~/proj, server:~/proj')).toBe(true);
  });
  test('#5 outside a session', () => { expect(target('#5', nowhere)).toBe("! This terminal isn't in a session Tessera shows: name one."); });
  test("a colon that isn't a host", () => { expect(C.splitHost('odd:name', hosts).host).toBeNull(); });
  test('relative to the folder it ran in', () => { expect(C.absolutePath('x/../y', '/h', '/h/a')).toBe('/h/a/y'); });
  test('~ path', () => { expect(C.absolutePath('~/x/', '/h', '/h/a')).toBe('/h/x'); });
  test('relative to home without a folder', () => { expect(C.absolutePath('x', '/h', null)).toBe('/h/x'); });
  test('socket name for a host', () => { expect(C.via('1A2B3C4D-0000-0000-0000-000000000000')).toBe('1a2b3c4d'); });
});

describe('output', () => {
  const t0 = 1_000_000_000;
  test.each([[42, '42s'], [125, '2m'], [7300, '2h'], [200_000, '2d']])('%i s ago: %s', (s, want) => { expect(C.ago(t0, t0 + s * 1000)).toBe(want); });
  test('unknown', () => { expect(C.ago(null, t0)).toBe('-'); });
  test('table columns', () => { expect(C.table([['a', 'bbb', 'c'], ['dddd', 'e', '']])).toBe('a     bbb  c\ndddd  e'); });
  const rows: C.AgentRow[] = [{ id: 'server:~/x#3', agent: 'claude', state: 'needs-you', waiting: true, since: C.iso(t0), label: 'Fix rows', message: 'Allow Bash?' }];
  test('agents table', () => {
    expect(C.agentsText(rows, t0 + 90_000)).toBe('ID            AGENT   STATE      SINCE  ABOUT\nserver:~/x#3  claude  needs-you  1m     Fix rows · Allow Bash?');
  });
  test('no agents: nothing', () => { expect(C.agentsText([], t0)).toBe(''); });
  test('agents JSON, slashes as they are', () => { expect(C.prettyJSON(rows)).toContain('"id" : "server:~/x#3"'); });
  test('sessions table', () => {
    expect(C.sessionsText([{ id: 'server:~/x', host: 'server', folder: '~/x', status: 'running', agents: [{ pane: 3, agent: 'codex', state: 'working' }] }]))
      .toBe('ID          STATUS   AGENTS\nserver:~/x  running  codex#3 working');
  });
  test('screen without blank rows at the end', () => { expect(C.screen('one  \ntwo\n\n   \n\n', null)).toBe('one\ntwo'); });
  test('last lines of a screen', () => { expect(C.screen('a\nb\nc\n\n', 2)).toBe('b\nc'); });
  test('blank rows in the middle fold into one', () => {
    expect(C.screen('• pong\n\n\n\n\n› Ask\n\n  model', 4)).toBe('• pong\n\n› Ask\n\n  model'.split('\n').slice(-4).join('\n'));
  });
  test('one blank row where there were several', () => { expect(C.screen('• pong\n\n\n\n› Ask', null)).toBe('• pong\n\n› Ask'); });
  test('wait: a message that repeats the state', () => { expect(C.waitLine('x#3', 'done', 'done')).toBe('x#3 done'); });
  test('wait: what the agent asks', () => { expect(C.waitLine('x#3', 'needsYou', 'Allow Bash?')).toBe('x#3 needs-you: Allow Bash?'); });
  test('wait: needs you, said in words', () => { expect(C.waitLine('x#3', 'needsYou', 'needs you')).toBe('x#3 needs-you'); });
  test('an empty list in JSON', () => { expect(C.prettyJSON([])).toBe('[]'); });
  test('claude starts on a prompt', () => { expect(C.startLine('claude', "fix 'it'")).toBe(`claude ${shq("fix 'it'")}`); });
  test('Antigravity starts on a prompt', () => { expect(C.startLine('agy', 'go')).toBe("agy -i 'go'"); });
  test('no prompt', () => { expect(C.startLine('codex', null)).toBe('codex'); });
});

describe('wait: when it is over', () => {
  const t0 = 1_000_000_000;
  const waited = (initial: AgentState | null, steps: [AgentState | null, number | null, number][]) => {
    const w = new C.AgentWait(t0, initial);
    return steps.map(([s, changed, now]) => w.step(s, changed === null ? null : t0 + changed * 1000, t0 + now * 1000));
  };
  const st = (state: AgentState): C.WaitOutcome => ({ kind: 'state', state });
  test.each<[AgentState | null, [AgentState | null, number | null, number][], (C.WaitOutcome | null)[], string]>([
    ['idle', [['idle', -50, 1], ['working', 2, 3], ['working', 2, 5], ['idle', 6, 7]], [null, null, null, st('idle')], 'sent, worked, finished into idle'],
    ['idle', [['idle', -50, 1], ['done', 3, 4]], [null, st('done')], 'a finish between two polls'],
    ['idle', [['idle', 2, 3]], [st('idle')], 'worked and finished between two polls'],
    ['done', [['done', -50, 1], ['idle', 2, 3], ['working', 4, 5], ['done', 6, 7]], [null, null, null, st('done')], "an old done fading to idle isn't the finish"],
    ['needsYou', [['needsYou', -50, 1], ['needsYou', -50, 4]], [null, st('needsYou')], 'needing you from before counts after a moment'],
    ['needsYou', [['needsYou', -50, 1], ['working', 2, 3]], [null, null], 'answered: it works again'],
    ['working', [['needsYou', 5, 6]], [st('needsYou')], 'working, then needs you'],
    ['working', [['failed', null, 6]], [st('failed')], 'working, then failed'],
    ['idle', [['idle', -50, 1], ['idle', -50, 100]], [null, null], 'nothing happens: keeps waiting'],
    [null, [[null, null, 3], ['idle', null, 9], ['working', 10, 11], ['idle', 20, 21]], [null, null, null, st('idle')], 'a new tab shows up as an agent, then works'],
    [null, [[null, null, 3], [null, null, 16]], [null, { kind: 'notAgent' }], 'never an agent'],
    ['working', [[null, null, 3]], [{ kind: 'gone' }], 'the agent went away'],
  ])('%s: %s', (initial, steps, want, _why) => { expect(waited(initial, steps)).toEqual(want); });
});

// The tessera script, end to end: it runs against a socket that answers like the app, with the
// arguments it got back as the answer. Under /tmp: a socket path must fit in 104 bytes.
describe('the tessera script', () => {
  const side = hostSide(standardProfile('/h', '/tmp'), 'test');
  const dir = mkdtempSync('/tmp/zmc-');
  const home = join(dir, 'h');
  const sockets = join(home, socketFolder(side));
  const script = join(dir, 'tessera');
  const seen: C.CLIRequest[] = [];
  let server: Server;
  beforeAll(async () => {
    mkdirSync(sockets, { recursive: true });
    writeFileSync(script, cliScript(side));
    // A socket nobody listens on any more, as a dropped ssh connection leaves: skipped.
    spawnSync('python3', ['-c', 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])', join(sockets, '0000dead.sock')]);
    server = createServer((c) => {
      let data = new Uint8Array();
      c.on('data', (chunk: Buffer) => {
        const next = new Uint8Array(data.length + chunk.length);
        next.set(data); next.set(chunk, data.length);
        data = next;
        const parsed = C.parseHTTP(data);
        if (parsed.kind === 'incomplete') return;
        let reply = C.replyFailed('unparsed');
        if (parsed.kind === 'request') {
          const req = C.requestFromForm(C.decodeForm(utf8Decode(parsed.request.body)));
          seen.push(req);
          const status = C.swiftInt(req.args[0] ?? '') ?? 200;
          reply = C.reply(status, req.args.slice(1).join('|') + (req.stdin === null ? '' : `|stdin=${req.stdin}`));
        }
        c.end(C.httpResponse(reply));
      });
    });
    await new Promise<void>((r) => server.listen(socketPath(side, home, '1a2b3c4d'), r));
  });
  afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

  // Not spawnSync: the server answering it runs in this process.
  const inZellij = { ZELLIJ_SESSION_NAME: '~∕a b', ZELLIJ_PANE_ID: '7' };
  const run = (args: string[], stdin?: string, where: Record<string, string> = inZellij) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
    const p = spawn('/bin/sh', [script, ...args], { cwd: dir, env: { HOME: home, PATH: '/usr/bin:/bin', ...where } });
    let out = '';
    let err = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
    p.on('error', reject);
    p.on('close', (status) => { resolve({ status, out, err }); });
    p.stdin.end(stdin ?? '');
  });
  const odd = 'it\'s "odd" $HOME `x` \\ & = + % ä 中\nsecond line';
  test('200 exits 0, the arguments arrive as typed, the answer on stdout', async () => {
    const a = await run(['200', odd, '', '-x']);
    expect([a.status, a.out]).toEqual([0, `${odd}||-x\n`]);
    const last = seen.at(-1);
    expect([last?.via, last?.session, last?.pane]).toEqual(['1a2b3c4d', '~∕a b', '7']);
    expect(last?.cwd.endsWith(dir)).toBe(true);
  });
  test("in a hold pane it posts hold's session and pane; in neither, nothing; `watch` posts them too", async () => {
    await run(['200'], undefined, { TESSERA_SESSION: "~∕it's", TESSERA_PANE: '2' });
    expect([seen.at(-1)?.session, seen.at(-1)?.pane, seen.at(-1)?.hold]).toEqual(['', '', { session: "~∕it's", pane: '2' }]);
    expect(seen.at(-2)?.hold).toEqual({ session: '', pane: '' });
    await run(['200'], undefined, {});
    expect([seen.at(-1)?.session, seen.at(-1)?.pane, seen.at(-1)?.hold]).toEqual(['', '', { session: '', pane: '' }]);
    await run(['watch', 'x'], undefined, { TESSERA_SESSION: 'w', TESSERA_PANE: '5', ...inZellij });
    expect([seen.at(-1)?.session, seen.at(-1)?.pane, seen.at(-1)?.hold]).toEqual(['~∕a b', '7', { session: 'w', pane: '5' }]);
  });
  test('400 exits 2, on stderr', async () => { const b = await run(['400', 'usage']); expect([b.status, b.out, b.err]).toEqual([2, '', 'usage\n']); });
  test('504 exits 124', async () => { expect((await run(['504', 'still working'])).status).toBe(124); });
  test('other answers exit 1', async () => { const d = await run(['404', 'no such']); expect([d.status, d.err]).toEqual([1, 'no such\n']); });
  test('"-" sends stdin', async () => { expect((await run(['200', '-'], 'from\nstdin\n')).out).toBe('-|stdin=from\nstdin\n'); });
  test('an empty answer prints nothing', async () => { const f = await run(['200']); expect([f.status, f.out]).toEqual([0, '']); });
  test('no socket answers: exit 3, and it says so', async () => {
    await new Promise<void>((r) => server.close(() => { r(); }));
    rmSync(socketPath(side, home, '1a2b3c4d'), { force: true });
    const g = await run(['200']);
    expect(g.status).toBe(3);
    expect(g.err).toContain("can't reach Tessera");
  });
  test('written into the bin folder, runnable, as is', () => {
    const w = spawnSync('/bin/sh', ['-c', writeCLI(side)], { env: { HOME: home, PATH: '/usr/bin:/bin' } });
    expect(w.status).toBe(0);
    const file = join(home, binFolder(side), 'tessera');
    expect(statSync(file).mode & 0o777).toBe(0o755);
    expect(readFileSync(file, 'utf8')).toBe(`${cliScript(side)}\n`);
  });
});

describe('the pane scripts parse as sh and dash', () => {
  test.each([
    ['send', C.paneSend('/z z', "a'b", 3, "it's\nmulti $x `y`", true)],
    ['send-enter', C.paneSend('/z', 'a', 3, '', true)],
    ['read', C.paneRead('/z', "a'b", 3, true)],
    ['focus', C.paneFocus('/z', "a'b", 3)],
  ])('%s', async (_l, s) => { const { shSyntaxError } = await import('./sh-syntax'); expect(shSyntaxError(s)).toBeNull(); });
});

describe('stdin as bytes, for write', () => {
  test('percent-decoded byte for byte, whatever the bytes are', () => {
    expect(C.formBytes('arg=write&stdin=%FF%FEa%1B%5B1m+%E4%B8%AD', 'stdin')).toEqual(Uint8Array.from([0xff, 0xfe, 0x61, 0x1b, 0x5b, 0x31, 0x6d, 0x20, 0xe4, 0xb8, 0xad]));
    expect(C.formBytes('arg=x', 'stdin')).toBeNull();
    expect(C.formBytes('stdin=a&stdin=%00b', 'stdin')).toEqual(Uint8Array.from([0, 0x62]));
    // A % that isn't one is kept, as decodeForm keeps it.
    expect(C.formBytes('stdin=100%', 'stdin')).toEqual(Uint8Array.from([0x31, 0x30, 0x30, 0x25]));
  });
});

describe('a streamed answer', () => {
  test('starts with its own line, after a head with no length', () => {
    expect(utf8Decode(C.streamHead)).toBe('HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nZMSTREAM\n');
  });
  test('each line starts with "|", so a screen can never end it', () => {
    expect(C.streamLines('=== a\nZMEND 0 fake\n\n x')).toBe('|=== a\n|ZMEND 0 fake\n|\n| x\n');
    expect(C.streamLines('one\n')).toBe('|one\n');
  });
  test('its end says the exit status and one line for stderr', () => {
    expect(C.streamEnd(0, 'gpu:~/x#3 closed.')).toBe('ZMEND 0 gpu:~/x#3 closed.\n');
    expect(C.streamEnd(1, 'two\nlines')).toBe('ZMEND 1 two lines\n');
    expect(C.streamEnd(1, '')).toBe('ZMEND 1\n');
  });
  test('read --ansi asks dump-screen for its escape sequences', () => {
    expect(C.paneRead('/z', 's', 3, true, true)).toBe("'/z' --session 's' action dump-screen --pane-id terminal_3 --full --ansi");
    expect(C.paneRead('/z', 's', 3, false)).toBe("'/z' --session 's' action dump-screen --pane-id terminal_3");
  });
});
