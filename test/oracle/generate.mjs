// Makes test/oracle/cases.json: generated inputs and what 0.2's ZMCore answers for them.
// Needs the Swift repository (TESSERA_SWIFT, default ~/WorkSpace/tessera) and swiftc.
//   node test/oracle/generate.mjs
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const swiftRepo = process.env.TESSERA_SWIFT ?? join(homedir(), 'WorkSpace', 'tessera');
const here = import.meta.dirname;

// A small seeded generator, so the cases are the same on every run.
let seed = 20261128;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const upTo = (n) => Math.floor(rand() * (n + 1));

const pool = ['a', 'b', 'c', 'Z', 'o', 'p', 's', '-', '_', '.', ' ', '/', '~', 'é', 'é', '中', '😀', '∕',
  '\n', '\r\n', '\t', ' ', ' ', "'", '"', '$', '%', '?', '#', ';', '`', '[', ']', '0', '9', '=', ':', '|', '·'];
const word = (n = 8) => Array.from({ length: upTo(n) }, () => pick(pool)).join('');
const names = ['cce_reverse', 'cv', 'code', 'Downloads', 'Documents', 'life-ops', 'macbook-battery-rule', 'zm-viewer-test',
  'zm-viewer-test2', '.config', '.cache', 'Café', 'Café notes', '中文', 'v10', 'v9', 'V2', 'a b', 'ZM-x'];
const homes = ['/home/platelet', '/Users/me', '/', '', '/Users/café', '/Users/café', ' /h/ '];
const segment = () => pick([...names, word(5), '', '.', '..']);
const path = () => pick(['~', '/', '', ' ']) + Array.from({ length: upTo(4) }, segment).join(pick(['/', '//', '/']));

const agentCount = 3;
const cases = [];
const add = (fn, ...args) => cases.push({ fn, args });
for (let i = 0; i < 60; i++) {
  add('shq', word());
  add('nameForDisplayPath', path());
  add('displayPathForName', pick([path(), word(), '~' + word()]).replaceAll('/', pick(['/', '∕'])));
  add('abbreviate', pick([path(), pick(homes) + '/' + segment()]), pick(homes));
  add('expand', pick([path(), word()]), pick(homes));
  add('normalize', pick([path(), word()]) + pick(['', '/', '//', ' ', '\n']));
  add('problemWithDisplayPath', pick([path(), word()]));
  add('urlPathComponent', word(10));
}
for (let i = 0; i < 40; i++) {
  const text = pick([...names, path(), word()]);
  const t = [...text];
  const sub = t.slice(upTo(t.length), upTo(t.length) + upTo(4)).join('');
  const initials = text.split(/[-_ ./]/).map((w) => [...w][0] ?? '').join('');
  for (const q of [sub, initials, word(3), text.toUpperCase(), '']) add('fuzzyScore', q, text);
  add('fuzzyTerms', `${sub} ${word(2)}`, pick(names), path());
  add('fuzzyTerms', pick([sub, initials]), text, pick(names));
  add('ghostText', sub, pick([text, null, text.toUpperCase()]));
  add('ghostText', text.slice(0, upTo(text.length)), text);
}
for (let i = 0; i < 40; i++) {
  const input = pick([':', '>', '?', '', ' ', '  :']) + word(6) + pick(['', ' ', '  ']) + word(6);
  add('parsePaletteInput', input);
}
for (let i = 0; i < 80; i++) {
  const list = names.filter(() => rand() < 0.6);
  const typed = pick(['', '~', '~/', '/', ' ~/ ', 'code/', '~/code/']) + pick([pick(names).slice(0, upTo(5)), word(3), '.c', '']);
  const leaf = typed.trim().includes('/') ? typed.trim().slice(typed.trim().lastIndexOf('/') + 1) : typed.trim();
  add('splitTyped', typed);
  add('listed', pick(['~/', '/', '~/code/', '/a/b/', '~/é/']));
  add('matches', list, leaf);
  add('tab', typed, list);
  add('target', typed, list, pick([null, 0, 1, 99]));
}
for (let i = 0; i < 30; i++) {
  add('sessions', Array.from({ length: upTo(4) }, () => `${pick([word(5), pick(names)])} [Created ${upTo(9)}h ago]${pick(['', ' (current)', ' (EXITED - attach to resurrect)'])}`).join(pick(['\n', '\r\n', ' '])) + pick(['', '\nNo active zellij sessions found.']));
  add('createdToken', pick(['token_1: ', 'x y: ', ': ', 'token_9:']) + pick(['3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b', 'abcdef', 'ABCDEF0123456789', 'g'.repeat(20)]) + pick(['', ' (read-only)', '\n']));
  add('portInStatus', pick(['checked: http://127.0.0.1:', 'https://h:', 'http://[::1]:', 'x ']) + pick(['8082', '1', '123456', '80', '']) + pick(['', '/', ' ok']));
  add('version', pick(['zellij 0.46.1', 'v1.2', '10.20.30-rc', '', 'zellij 0.43.0\n']));
  add('keyValues', Array.from({ length: upTo(4) }, () => `${pick(['home', 'ZE_x', ' k ', 'a1', '中', ''])}=${word(4)}`).join(pick(['\n', '\r\n'])));
}

for (let i = 0; i < 40; i++) {
  add('mayHoldSecrets', pick(['/u/', '~/', '', '/U/.SSH/', '/p/.aws/x/']) + pick(['.env', '.env.local', 'id_rsa', 'notes.md', 'server.PEM', 'Credentials.json',
    '.netrc', '.zshrc', 'keys.ts', 'a.kdbx', '.secret', word(4)]) + pick(['', '/', '//']));
  add('previewWindow', pick([null, 0, 1, 5, 6, 42, 1000]));
  add('linesScript', path() + word(3), upTo(50), 50 + upTo(50));
  add('previewLines', Array.from({ length: upTo(20) }, () => word(6) + pick(['', '\t', '\x1b[31m', '\x07', '\x1b[?25l', 'x'.repeat(upTo(300))])).join(pick(['\n', '\r\n'])) + pick(['', '\n']));
  add('previewEntries', Array.from({ length: upTo(8) }, () => [pick(names), rand() < 0.5]), upTo(6));
  add('modeScript', pick(['automatic', 'option', 'off']));
  add('sshCommand', pick(['server', 'me@host.lan', 'x y', "it's", '中文', 'h-1_2:22', '[::1]', '', '$x', 'a\tb']));
  add('fillSetupPrompt', pick([null, '{{HOST}} {{SSH}} {{CONFIG}} {{HOST}}', 'none']), pick(['server', 'This Mac', 'a$&b', "o'k"]),
    pick([null, 'server', 'me@h', 'x y']), pick(['', 'Linux x86_64']), pick(['', '/usr/bin/zsh']));
}

// Host setup and scripts: the scripts must be 0.2's, byte for byte.
const stamps = ['Tessera (development build)', 'Tessera 1.0.0 (build 7)', "Tessera 9.9 (it's $(odd) `here`)", ''];
const zellijs = ['/z', '/z z', "/h/it's/zellij", '/opt/homebrew/bin/zellij', 'zellij', '$Z'];
add('installZellij');
add('probe');
add('cliScript');
add('writeCLI');
add('terminalEnvironment');
add('tools');
for (let i = 0; i < agentCount; i++) add('installAgent', i);
for (let i = 0; i < 20; i++) {
  const stamp = pick(stamps);
  add('writeConfig', stamp);
  add('ensureWebServer', pick(zellijs), stamp);
  add('createSession', pick(zellijs), pick(['~∕a\'b', 'code', word(6)]), pick(['/h/a\'b', '/', path()]), stamp);
  add('freshToken', pick(zellijs), pick([null, '', 'token_3', "n'm", word(4)]));
  add('revokeToken', pick(zellijs), pick(['token_1', "n'm", word(4)]));
  add('listSessions', pick(zellijs));
  add('resolveFolder', path());
  add('shareSession', pick(zellijs), pick(["n'm $x", 'code', word(5)]));
  add('waitForClient', pick(zellijs), pick(["a'b", '~∕code', word(5)]));
  add('killSession', pick(zellijs), word(5));
  add('deleteSession', pick(zellijs), word(5));
  add('listFolders', path());
  add('socketPath', pick(homes), pick(['mac', '1a2b3c4d', word(4)]));
  add('prepareSocket', pick(['/h/a b/.config/zellij-manager/sockets/1a2b3c4d.sock', '/home/me/.config/zellij-manager/sockets/mac.sock',
    '/x.sock', 'rel/x.sock', '/a/b/', "/h/it's/s/x.sock"]));
  add('zellijTarget', pick(['Linux x86_64', 'Linux amd64', 'Linux aarch64', 'Linux arm64', 'Darwin arm64', 'Darwin x86_64',
    'FreeBSD amd64', 'Linux  x86_64', ' Linux x86_64 ', 'Linux x86_64 extra', 'Linux', '', 'linux x86_64', 'Darwin\tarm64']));
  add('installZellijFromInput', pick(['x86_64-unknown-linux-musl', 'aarch64-apple-darwin', "it's"]), pick(['0'.repeat(64), 'abc', "a'b"]));
  const outs = ['claude', 'codex', 'agy'].map((t) => `${pick(['', 'file_'])}${t}=${pick(['', '/h/.local/bin/' + t, t, 'alias x'])}`);
  add('parseTools', outs.join(pick(['\n', '\r\n'])) + pick(['', '\n', '\nzz=1']));
  const kinds = [{ kind: 'onPath' }, { kind: 'offPath', path: '/x' }, { kind: 'missing' }];
  const found = Object.fromEntries(['claude', 'codex', 'agy'].filter(() => rand() < 0.8).map((t) => [t, pick(kinds)]));
  add('agentForNewTab', pick(['claude', 'codex', 'agy', 'vim', '']), found);
}

// Agents: zellij's pane JSON, with odd values where Swift's casts decide.
const titles = ['✳ Claude Code', '⠐ Codex', '✳ Fix sidebar rows', 'me@host:~/code/claude-notes', 'zsh', 'agy', 'OpenAI Codex',
  'claude --resume', 'Tab #3', 'tessera', 'Café notes', '  ✳ code review  ', 'Gemini CLI', 'cursor-agent', 'claude-code-x',
  '中文 任务', '42 things', '', '⠐', 'ΑΣ', 'Codex · tessera'];
const tabNames = ['Tab #1', 'Tab #12', 'Tab #3\n', 'Tab #٣', 'work', 'claude', 'Codex', 'tessera', 'Fix it', ''];
const someOf = (xs) => xs.filter(() => rand() < 0.5);
const odd = (v) => pick([v, v, v, v, String(v), v + 0.5, true, null]);
const pane = () => {
  const p = {};
  const put = (k, v) => { if (rand() < 0.85) p[k] = v; };
  put('id', odd(upTo(9)));
  put('is_plugin', pick([false, false, true, 1, 0, 'true']));
  put('title', pick(titles));
  put('terminal_command', pick(['claude --resume', '/usr/bin/codex', 'vim x', '', '///', 'Codex', 'agy  run']));
  put('tab_id', odd(upTo(3)));
  put('tab_position', odd(upTo(3)));
  put('tab_name', pick(tabNames));
  put('is_focused', pick([true, false, 1, 2]));
  put('attention', pick([{}, 'x', {
    status: pick(['NeedsYou', 'needsyou', 'Done', 'failed', 'working', 'idle', '', 3]),
    seen: pick([true, false, 0]), text: pick(['', 'Allow Bash?', word(4)]), changed_ms: pick([0, 1795873700522, 1795873700522.5, -1, '5']),
    detail: pick([{}, { app: pick(['claude', 'Codex', 'antigravity', 'Some-Tool', '', 7]), body: pick(['', 'Running tests']), kind: pick(['Permission', 'question', null]) }]),
  }]));
  put('program_status', pick([[], [1, 2], Array.from({ length: upTo(3) }, () => ({
    app: pick(['claude', 'codex', 'gemini', 'MyAgent', '']), state: pick(['working', 'blocked', 'done', 'error', 'Weird']),
    msg: pick(['', 'Thinking', word(3)]), kind: pick(['auth', 'Question', 1]), updated_ms: pick([1, 2, 2, 5, '9', 3.5]),
  }))]));
  put('command_state', pick([{ cwd: { path: pick(['/Users/me/code/tessera', '/', '/tmp/x/', 'rel']) } }, { cwd: 'x' }, {}]));
  return p;
};
const sessionNames = ['~∕code∕tessera', 'work', '∕tmp∕x', '~', '~∕Café'];
for (let i = 0; i < 60; i++) {
  add('parsePanes', pick(sessionNames), JSON.stringify(Array.from({ length: upTo(5) }, pane)));
}
for (const j of ['', 'not json', '{}', '[1]', '[{"id":1}] x', '[]', ' [ ] ']) add('parsePanes', 'work', j);
for (let i = 0; i < 40; i++) {
  const t = pick([...titles, word(8)]);
  add('agentTitle', pick(['claude', 'agy', 'gemini', 'x', '', 'Claude']));
  add('agentIn', pick([t, word(6), 'Claude-Code', 'my codex run', 'antigravity-cli', 'codexx']));
  add('agentInCommand', pick([t, ' claude', 'CLAUDE', '/opt/x/Codex -h', '///', '', 'agy/']));
  add('agentInTitle', t);
  add('topicInTitle', t, pick(['claude', 'codex']), pick(tabNames), someOf(['tessera', 'Café notes', 'code', 'x']));
  add('tabLabel', pick([...tabNames, t]), pick(['claude', 'codex']));
  add('labeled', Array.from({ length: upTo(5) }, () => [pick(['claude', 'codex']), pick(tabNames), pick([null, null, 'Fix it', 'work'])]));
  add('listPanesScript', pick(zellijs), someOf(sessionNames));
  add('splitSessions', Array.from({ length: upTo(3) }, () => '\u001e' + pick(sessionNames) + pick(['\n', '\r\n', '']) + pick(['[]', '[{"id":1}]', ''])
    + pick(['', '\u001f\n[{"tab_id":1}]', '\u001f'])).join('') + pick(['', 'junk']));
  add('watchedTabs', pick(['', '3\n', 'warn: x\n']) + JSON.stringify(Array.from({ length: upTo(3) }, () => ({
    tab_id: odd(upTo(4)), other_focused_clients: pick([[], [1], ['a', 'b'], 'x', null]) }))) + pick(['', ' ', ' x']));
  add('newestShellPane', pick(['claude', 'codex', 'work']), pick(['', '12\n']) + JSON.stringify(Array.from({ length: upTo(5) }, () => ({
    id: odd(upTo(9)), is_plugin: pick([false, true, 1]), tab_name: pick(['claude', 'codex', 'work', 5]), tab_id: odd(upTo(3)) }))));
  add('focusScript', pick(zellijs), pick(sessionNames), upTo(9), upTo(30));
  add('markSeenScript', pick(zellijs), pick(sessionNames), upTo(30));
  add('newTabScript', pick(zellijs), pick(sessionNames), pick(['claude', "it's"]), pick([null, '/h/x y', "/h/a'b"]));
  add('typeScript', pick(zellijs), pick(sessionNames), upTo(30), pick(['claude\r', "it's\n$x", word(5)]));
}

// The tessera command.
const words = ['help', 'context', 'sessions', 'agents', 'go', 'open', 'new', 'tab', 'agent', 'send', 'read', 'wait', 'seen', 'quit',
  'delete', 'codex', 'Claude', 'claude-code', 'antigravity', 'agy', 'nope', 'HELP', 'Go'];
const flags = ['--json', '--waiting', '--go', '--in', '--in=x', '--prompt', '--prompt=hi there', '--lines', '5', '--lines=0',
  '--lines=x', '--timeout', '10', '--timeout=+7', '--timeout=99999999999999999999', '--no-enter', '--full', '--', '-h', '--help',
  '--bogus', '--go=1', '-', 'x', '~/code/x', 'server:~/y#3', '', 'two words'];
for (let i = 0; i < 150; i++) {
  add('parseCLI', [pick([...words, ...flags]), ...Array.from({ length: upTo(4) }, () => pick([...flags, ...words, word(4)]))]);
}
add('parseCLI', []);
const target = () => pick(['.', '#3', 'x', 'server:~/y#3', '~/code/x', '-', '--x']);
const templates = [
  () => ['agents', ...someOf(['--waiting', '--json'])], () => [pick(['context', 'sessions']), ...someOf(['--json'])],
  () => [pick(['go', 'open', 'quit', 'delete']), target()], () => ['new', pick(['~/x', './y', 'server:/z']), ...someOf(['--go'])],
  () => [pick(['tab', 'agent']), ...someOf([pick(['codex', 'claude', 'Antigravity', 'claude-code'])]), ...someOf(['--in', 'work']), ...someOf(['--prompt', 'fix it']), ...someOf(['--go'])],
  () => [pick(['codex', 'claude', 'agy']), ...someOf(['--prompt=hi', '--go', '--in=s'])],
  () => ['send', target(), ...someOf(['hello', 'world', '-']), ...someOf(['--no-enter'])],
  () => ['read', target(), ...someOf(['--lines', pick(['1', '20', '0', '+3']), '--full'])],
  () => ['wait', target(), ...someOf([pick(['--timeout=5', '--timeout', '60'])])],
  () => ['seen', ...someOf([target()])], () => ['help', ...someOf([pick(['send', 'codex', 'x'])])],
  () => [pick(['send', 'read', 'go']), '--', '--json', 'x'],
];
for (let i = 0; i < 150; i++) add('parseCLI', pick(templates)());
for (const c of [null, ...words, 'x', '-h']) add('helpText', c);
const hostList = [['This Mac', '/Users/me'], ['server', '/home/me'], ['GPU box', '/root'], ['Café', '/home/café']];
const sessionList = [[0, '~∕code∕tessera'], [0, '~∕code∕x'], [1, '~∕x'], [1, '~∕code∕tessera'], [0, '∕tmp∕x'], [2, 'work'],
  [0, '~∕code∕tessera-electron'], [3, '~∕Café'], [2, '~'], [1, '∕home∕me∕y']];
const inputs = ['', '.', '#3', '.#3', 'x', 'tessera', '~/code/x', '/Users/me/code/x', './sub', '../x', '..', 'server:~/x', 'server:',
  'thismac:.', 'gpubox:work', 'tes', 'zzz', '~/code/x#12', 'x#', 'x#a', ' x ', 'SERVER:tessera', '/home/me/x', 'This Mac:x',
  'café:~/Café', '~', 'te-el', '~/code/tessera#99999999999999999999', 'gpu box:~', './code/x', 'y'];
for (let i = 0; i < 150; i++) {
  const ss = sessionList.filter(() => rand() < 0.7);
  add('resolveTarget', pick(inputs), hostList, ss, [pick([null, 0, 1, 2]), pick([null, '', '~∕code∕x', 'work', '~∕x']),
    pick([null, '', '/Users/me/code', '/home/me', '/'])]);
}
for (let i = 0; i < 40; i++) {
  add('decodeForm', Array.from({ length: upTo(5) }, () => pick(['arg', 'via', 'cwd', 'a+b', '%E4%B8%AD', '%zz', '']) + pick(['=', '==', '']) +
    pick(['hello%20world', 'a+b%2Bc', '%E4%B8%AD%27', '', '%', '%C3', 'x=y', word(3)])).join(pick(['&', '&&'])));
  add('requestFromForm', Array.from({ length: upTo(6) }, () => [pick(['arg', 'via', 'session', 'pane', 'cwd', 'stdin', 'other']), word(3)]));
  const bodyText = pick(['arg=agents', '', 'x'.repeat(upTo(20)), '中文']);
  const bytes = [...Buffer.from(pick(['POST /run HTTP/1.1', 'GET / HTTP/1.0', 'hello', 'POST  /x  HTTP/1.1', 'POST /x HTTP/2', 'A B C D']) + '\r\n'
    + Array.from({ length: upTo(3) }, () => pick(['Host: tessera', 'Content-Length: ' + pick([String(Buffer.byteLength(bodyText)), '99999999999', '-1', ' 3', 'x', '+2', '0']),
      'X-Odd:  a b  ', 'NoColon', 'Content-Type: application/x-www-form-urlencoded'])).join('\r\n') + pick(['\r\n\r\n', '\r\n']) + bodyText)];
  add('parseHTTP', pick([bytes, bytes, bytes.slice(0, upTo(bytes.length)), [...bytes, 0xff, 0xc3], [0xff, 0xfe, 13, 10, 13, 10]]));
  const good = Buffer.from(bodyText);
  add('parseHTTP', [...Buffer.from(`POST /run HTTP/1.1\r\nHost: tessera\r\nContent-Length: ${String(good.length)}\r\n${pick(['', 'Expect:\r\n', 'X: \u00e9\r\n', 'Content-Length: 0\r\n'])}\r\n`), ...good, ...pick([[], [1, 2]])]);
  add('httpResponse', pick([200, 400, 404, 409, 504, 500]), pick(['', 'No such session.\n', '中文\n\n', 'a\r\n', word(5)]));
  add('reply', pick(['', 'x\n', 'x\n\n', 'x\r\n', 'x\n\r\n', '\n', word(4)]));
  add('handle', pick(['This Mac', 'GPU  box', ' Café ', 'a\tb', 'x\u00a0y', 'ΑΣ', 'İx', word(5)]));
  add('via', pick(['1A2B3C4D-0000-4000-8000-000000000000', '9f8e7d6c-1111-4222-8333-444455556666']));
  add('targetID', pick(['This Mac', 'server']), pick(['~∕code∕x', 'work', '∕tmp']), pick([null, 3]));
  add('splitHost', pick(inputs), hostList);
  add('absolutePath', pick(['~', '~/x', '/a/./b/../c', 'x', '../../..', './y', '', '~x', 'a//b']), pick(['/Users/me', '/']), pick([null, '/w/d', '/']));
  add('standardize', pick(['/a/./b/../c', '/../..', '', '//', 'a/b/', '/x/./', word(5) + '/..']));
  const sec = pick([0, 59, 60, 3599, 3600, 86399, 86400, 200000, -5]);
  add('ago', pick([null, 1795873700, 1795873700 - sec]), 1795873700);
  add('table', Array.from({ length: upTo(4) }, () => Array.from({ length: upTo(3) }, () => pick(['a', 'abc', '中文', 'a😀', 'e\u0301e', '', ' ', 'x \u000b', word(4)]))));
  add('iso', pick([null, 0, 0.4, 0.6, 0.9999, -0.5, 1795873700.5, 1795873700]));
  const arow = () => [pick(['mac:~/x#3', 'server:~/y#12']), pick(['claude', 'codex']), pick(['needs-you', 'done', 'idle']), rand() < 0.5,
    pick([null, '2026-11-28T13:48:20Z', '2026-11-28T13:40:00Z', '2026-11-28T21:40:00+08:00', 'garbage', '2026-11-28T13:48:20.5Z']),
    pick(['', 'Fix rows', 'work · 1']), pick(['', 'Allow Bash?', 'q"\\/\n\t\u0001\u007f\u2028é😀\r\b\f\u001b'])];
  add('agentsText', Array.from({ length: upTo(3) }, arow), 1795874000);
  add('agentsJSON', Array.from({ length: upTo(3) }, arow));
  const srow = () => [pick(['mac:~/x', 'server:work']), pick(['This Mac', 'server']), pick([null, '~/x']), pick(['running', 'exited', 'offline']),
    Array.from({ length: upTo(2) }, () => [upTo(9), pick(['claude', 'codex']), pick(['done', 'needs-you'])])];
  add('sessionsText', Array.from({ length: upTo(3) }, srow));
  add('sessionsJSON', Array.from({ length: upTo(3) }, srow));
  const ctx = [pick([null, 'This Mac']), pick([null, '~/x']), pick([null, '3']), pick([null, '/Users/me']), 'Tessera 1.0.0 (build 1)'];
  add('contextText', ctx);
  add('contextJSON', ctx);
  add('screen', Array.from({ length: upTo(8) }, () => pick(['', '  ', 'a  ', 'b\u000b', 'c\u0085', '\u2028', 'x y', '\r'])).join('\n') + pick(['', '\n', '\n\n']),
    pick([null, 1, 2, 5]));
  add('waitLine', 'mac:~/x#3', pick(['needsYou', 'done', 'failed', 'working', 'idle']), pick(['', 'done', ' Done ', 'needs you', 'needs-you', 'Allow Bash?', '\nx\n']));
  add('startLine', pick(['claude', 'codex', 'agy']), pick([null, '', 'fix it', "it's"]));
  const states = [null, 'needsYou', 'failed', 'done', 'working', 'idle'];
  const t0 = 1795873700;
  add('agentWait', t0, pick(states), Array.from({ length: 1 + upTo(4) }, (_, k) => [pick(states), pick([null, t0 - 10, t0, t0 + 3]), t0 + pick([1, 3, 4, 5, 14, 15, 20]) + k]));
  add('paneSend', pick(zellijs), pick(sessionNames), upTo(9), pick(['', "it's\nmulti $x `y`", 'x']), rand() < 0.5);
  add('paneRead', pick(zellijs), pick(sessionNames), upTo(9), rand() < 0.5);
  add('paneFocus', pick(zellijs), pick(sessionNames), upTo(9));
}

// Transfer: the shell channel, paste places, names, the focused pane, typed paths.
const utf8 = (t) => [...Buffer.from(t)];
add('channelLoop');
const tpaths = ['/a/b', '/a/b/', '/a//b/./c', '/a/b/..', '/', '', 'a/b', 'a', './a', '../a', '/x/../..', "/it's/x y", '/a/./', 'a/../b',
  '//a', 'a/', '/a/b/../../c', '/中文/é', '/é/x', '/a/.', '.', '..', '/..', 'x//', '/a b/c d/'];
const panePart = (id, x, o) => JSON.stringify({
  id: o.idText ? String(id) : id, is_plugin: o.plugin, is_focused: true, title: o.title, terminal_command: o.command,
  pane_content_x: x, pane_content_y: 1, pane_content_columns: o.cols, pane_content_rows: 20,
  tab_id: 0, tab_position: 0, tab_name: 't', ...(o.paneCwd === undefined ? {} : { pane_cwd: o.paneCwd }),
  command_state: o.state === null ? null : { phase: 'Running', running: o.running === null ? null : { command: { text: o.running, source: 'Process' } },
    cwd: o.cwdInfo === null ? null : { path: o.cwdInfo, ...(o.local === undefined ? {} : { is_local: o.local }) } },
});
for (let i = 0; i < 60; i++) {
  add('channelRequest', pick(['', 'true', "printf 'a\\000b'", 'echo 中文', word(8), 'x'.repeat(upTo(10))]));
  const bytes = [];
  if (rand() < 0.5) bytes.push(...utf8(pick(['motd\n', 'ZMREAD\n', 'ZMREADYZMREADY\n', 'Last login\r\n'])));
  if (rand() < 0.85) bytes.push(...utf8('ZMREADY\n'));
  for (let k = upTo(4); k > 0; k--) {
    const out = utf8(pick(['', 'abc', '中', 'x\ny\n', 'ZMR 0 0 0\n'])), err = utf8(pick(['', 'err!', '\n']));
    const st = pick(['0', '2', '-1', '+3', '127', '2147483648', 'x', '']);
    bytes.push(...utf8(pick([`ZMR ${st} ${String(out.length)} ${String(err.length)}\n`, `ZMR  0 ${String(out.length)}  ${String(err.length)}\n`,
      'junk line\n', `ZMR 0 ${String(out.length)}\n`, 'zmr 0 0 0\n', `ZMR 0 ${String(out.length)} ${String(err.length)} x\n`])), ...out, ...err);
    if (rand() < 0.2) bytes.push(0xff, 0xc3, 0x0a);
  }
  const chunks = [];
  for (let at = 0; at < bytes.length;) { const n = 1 + upTo(bytes.length - at); chunks.push(bytes.slice(at, at + n)); at += n; }
  add('channelParse', chunks.length > 0 ? chunks : [[]]);
  add('placeScript', pick([null, '/w', "/a b/it's", '~/x', '', '/中文']));
  add('catScript', pick(tpaths));
  add('sizeScript', pick(tpaths));
  add('tarScript', pick(tpaths));
  const nm = pick(['a.png', '.env', 'README', 'a.b.c', '.x.y', 'é.txt', 'é.txt', 'a.', '.', '..', 'tar.gz', 'my shot.png', 'x.中']);
  add('freeName', nm, ['a.png', 'a 2.png', 'a 3.png', '.env', '.env 2', 'README', 'a.b 2.c', 'a.b.c', 'é.txt', 'é 2.txt', 'é 3.txt',
    '.x 2.y', '.x.y', 'a 2.', '. 2', '.. 2', 'tar 2.gz', 'x 2.中', 'x.中', 'my shot.png', nm].filter(() => rand() < 0.6));
  add('focusedPaneScript', pick(zellijs), pick(sessionNames));
  add('placeFor', pick([null, 'shell', 'agent', 'program']), pick([null, '/w', '']));
  const escapable = ['/tmp/my shot (1).png', 'a&b', '~/x', 'x~', 'a\nb', 'a\r\nb', 'é', 'é x', "it's", '#tag', ' ́x', '\t', 'a\\b', '$HOME', '[a]{b}<c>|;`!*?"', word(6)];
  add('escapedPath', pick(escapable));
  add('typedPaths', Array.from({ length: upTo(3) }, () => pick(escapable)));

  const n = 1 + upTo(4);
  const panes = Array.from({ length: n }, (_, k) => panePart(k + 1, k * 40, {
    idText: rand() < 0.05, plugin: pick([false, false, true, 1, 0, undefined]), title: pick(['zsh', '✳ Fix rows', 'vim', 'codex']),
    command: pick([null, null, 'codex', 'claude --resume']), cols: pick([40, 40, 0]), paneCwd: pick([undefined, '/w', '/r', 3]),
    state: pick([{}, {}, null]), running: pick([null, 'claude', 'vim notes.md', '/usr/bin/zsh -l', 'codex --yolo', '   ', '', 'ssh other', '-zsh']),
    cwdInfo: pick([null, '/w', '/remote']), local: pick([undefined, true, false, 0]),
  }));
  const clientLines = Array.from({ length: upTo(3) }, () => `${String(upTo(9))}${pick(['  ', '\t', ' '])}${pick(['terminal_1', 'terminal_2', 'terminal_3', 'terminal_4', 'plugin_2', 'terminal_x', 'terminal_+4', 'terminal_'])}${pick(['  zsh', '', '  vim x'])}`);
  const clients = pick(['CLIENT_ID  ZELLIJ_PANE_ID RUNNING_COMMAND\n', '', 'CLIENT_ID ZELLIJ_PANE_ID\r\n']) + clientLines.join(pick(['\n', '\r\n'])) + pick(['\n', '']);
  const json = `[${panes.join(',')}]`;
  add('parseFocusedPane', clients + pick(['\u001e\n', '\u001e\n', '\u001e\n\u001e\n', '\u001e']) + pick([json, json, 'not json', '{}']),
    pick(['s', '~∕code∕x']), pick([null, null, [45, 5], [5, 5], [85, 5], [200, 5]]));
}

// Viewer: file kinds, paths in terminals, escaping, the file scripts, pane spots.
const vpaths = ['~/x/notes.md', 'a.PNG', '/srv/Makefile', 'a.tsx', 'blob.bin', 'LICENSE', 'x.tar.gz', '.zshrc', '.ENV', 'a.', '.a.b',
  'a.b c', 'README', 'Dockerfile', 'a.MD', 'x/y.pdf', 'p.jpeg/', '/', '', 'é.md', 'a.中', 'x.Html', 'notes.markdown', 'a.ipynb',
  'q.toString', 'a..b', 'ΣΑ.MD', 'x.\t', 'a.b/', 'x.constructor', 'x.__proto__', 'İ.MD', 'GNUmakefile', 'x.HEIC'];
const spotPart = () => JSON.stringify({
  is_plugin: pick([false, false, true, 1, undefined]), is_suppressed: pick([undefined, false, true]),
  pane_x: pick([0, 100, 50, '5', 1.5, undefined]), pane_y: pick([0, 1, undefined]), pane_columns: pick([100, 50, 0, undefined]),
  pane_rows: pick([40, 0, undefined]), is_focused: pick([undefined, true, false, 1]), is_floating: pick([undefined, true, false]),
  pane_cwd: pick([undefined, '/h/w', '/h/x', 'é', 'é']),
  command_state: pick([undefined, null, { cwd: { path: pick(['/h/a', '/h/b', '/far']), is_local: pick([undefined, true, false]) } }]),
});
for (let i = 0; i < 60; i++) {
  add('fileKind', pick([...vpaths, word(6) + pick(['.md', '.py', '', '.x'])]));
  add('pathToken', pick(['src/app.ts:42:7', 'README.md', 'a/b.swift#L12', '/etc/hosts:3', ':3', 'a:b:c', 'a:1:2:3', 'x:+5', 'x:-1', 'a#L',
    'a#Lx', 'a#L3:4', 'a:#L5', 'a::1', 'é:1', 'x:99999999999999999999', 'a#L1#L2', word(6) + pick([':1', '#L2', ''])]));
  add('escapeHTML', word(8) + pick(['<&>"', '']));
  add('escapeAttribute', word(8) + pick(['<&>"', '']));
  add('statScript', pick(tpaths));
  add('readScript', pick(tpaths), pick([0, 1, 4096]));
  add('readWithinScript', pick(tpaths), pick(['/r', '/r/']), 100);
  add('isWithin', pick(['/r/docs/a.css', '/r/../h/x', '/r/.env', '/r/a/.git/config', '/rx/a', '/r', '/r/', '/r//a', '/r/./a', 'r/a', '/r/a/..',
    '/r/a/../.b', '/r/中/a', '/r/a.b/c', '/r/é/x']), pick(['/r', '/r/', '/r/.', 'r', '/', '', '/r/é']));
  add('listScript', pick(tpaths));
  add('existScript', Array.from({ length: upTo(3) }, () => pick(tpaths)));
  add('editScript', pick(zellijs), pick(sessionNames), pick(tpaths), pick([null, 0, 42]));
  const spots = pick([`[${Array.from({ length: upTo(4) }, spotPart).join(',')}]`, 'nope', '{}', '[1]']);
  add('parsePaneSpots', spots);
  add('foldersAt', pick([0, 10, 99, 100, 150, 250]), pick([0, 1, 5, 40]), spots);
}

const work = mkdtempSync(join(tmpdir(), 'zm-oracle-'));
try {
  const core = join(swiftRepo, 'Sources', 'ZMCore');
  const sources = readdirSync(core).filter((f) => f.endsWith('.swift')).map((f) => join(core, f));
  const bin = join(work, 'oracle');
  execFileSync('swiftc', ['-O', '-module-name', 'Oracle', '-o', bin, ...sources, join(here, 'main.swift')], { stdio: 'inherit' });
  writeFileSync(join(work, 'cases.json'), JSON.stringify(cases));
  const results = JSON.parse(execFileSync(bin, [join(work, 'cases.json')], { maxBuffer: 64 << 20 }).toString());
  const commit = execFileSync('git', ['-C', swiftRepo, 'rev-parse', '--short', 'HEAD']).toString().trim();
  writeFileSync(join(here, 'cases.json'), JSON.stringify({ from: `tessera ${commit}`, cases: cases.map((c, i) => ({ ...c, want: results[i] })) }, null, 1) + '\n');
  console.log(`${cases.length} cases from tessera ${commit}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
