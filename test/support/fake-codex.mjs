#!/usr/bin/env node
// A stand-in for `codex app-server`, speaking its v2 protocol on stdio as the real one was seen
// to (docs/TESTING.md, "Checks before M5"; test/fixtures/codex/). Its messages are checked
// against Codex's own JSON schema (test/host/codex-schema.test.ts). Run as `codex app-server`:
// the tests put a `codex` script on PATH that runs it.
//
// What a turn does, from the prompt:
// - "run: COMMAND": asks to run COMMAND; accepted, "ran COMMAND" is its output and the agent
//   says "Ran it."; declined, "Not run."
// - "slow": "Tick N. " every 200 ms, 50 times, until interrupted.
// - "ask": asks a question (item/tool/requestUserInput), which the app answers with an error;
//   then "No answer."
// - "fail": the turn fails with "Out of credits".
// - "look": without asking, as Codex runs what only looks: reads notes.md (`cat`), thinks,
//   searches for TODO (`rg`, which finds nothing and fails) and lists the folder (`ls`), each a
//   command with its `commandActions`; then "Looked."
// - "edit: FILE": adds a line, "Edited.", to FILE in the thread's folder (when it is there),
//   without asking; says the change (a fileChange item, its path whole) and the turn's diff
//   (turn/diff/updated, its path from the folder, as Codex's are from the repository); then
//   "Edited it."
// - "code": Markdown with a block of code in it.
// - "pictures": writes shot.png and made.png in the thread's folder; the prompt has shot.png and
//   an image as data attached, as Codex's own composer attaches them; the agent looks at
//   shot.png (imageView), makes made.png (imageGeneration), takes a screenshot with an MCP tool
//   (an image as data) and says Markdown with three images: shot.png, one on the web and
//   gone.png, which isn't there.
// - "preview": Markdown with a block of HTML, whose script counts clicks and tries the
//   network (FAKE_CODEX_PROBE, an address), the page, storage and cookies, saying what it could
//   do, and a block of SVG.
// - "long": 80 short paragraphs, taller than the window.
// - anything else: "Hello from the fake." in three deltas.
//
// `thread/read` gives a thread's turns, `thread/fork` copies a thread whole (its turns keep
// their ids, as Codex's record keeps them), and `thread/rollback` drops a thread's last turns,
// refused while a turn runs.
//
// Threads are kept in FAKE_CODEX_STATE (a JSON file) when it is set, so a thread outlives the
// process, as a real one does on disk. As the real one: a resumed thread is its messages only,
// with item ids of its own, and a turn running when the process died is interrupted.
// FAKE_CODEX_LOG, when set, gets every message in and out. FAKE_CODEX_SILENT names methods
// (comma-separated) it never answers, FAKE_CODEX_REFUSE methods it answers with an error,
// FAKE_CODEX_LOSE methods it carries out but answers with an error, as when the answer is lost
// on the way, FAKE_CODEX_LATE methods it answers with an error at once and carries out a moment
// later, as one that timed out but went through, FAKE_CODEX_EXIT_ON methods on which it exits,
// as a crash would, and FAKE_CODEX_EXIT_AFTER methods it carries out, then exits unanswered.
//
// As the real one, a turn goes only to a thread started or resumed by this process.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { attachedPNG, madePNG, screenshotPNG, shotPNG } from './pictures.mjs';

const version = process.env.FAKE_CODEX_VERSION ?? '0.136.0-alpha.2';
const statePath = process.env.FAKE_CODEX_STATE;
const logPath = process.env.FAKE_CODEX_LOG;
const now = () => Math.floor(Date.now() / 1000);

/** threadId -> { cwd, turns: [{ id, status, error, items: [{ type, text }] }] } */
const threads = statePath !== undefined && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
function save() {
  if (statePath === undefined) return;
  const out = {};
  for (const [id, t] of Object.entries(threads)) {
    // As if read back after a crash: what ran is interrupted.
    out[id] = { cwd: t.cwd, forkedFrom: t.forkedFrom, turns: t.turns.map((u) => ({ ...u, status: u.status === 'inProgress' ? 'interrupted' : u.status })) };
  }
  writeFileSync(statePath, JSON.stringify(out));
}

let counter = 0;
const newId = (p) => `${p}-${process.pid}-${(counter += 1)}`;
const send = (m) => {
  const line = JSON.stringify(m);
  if (logPath !== undefined) appendFileSync(logPath, `out ${line}\n`);
  process.stdout.write(`${line}\n`);
};
const notify = (method, params) => send({ method, params });
let nextRequest = 0;
const waitingAnswers = new Map();
function ask(method, params) {
  const id = nextRequest;
  nextRequest += 1;
  return new Promise((resolve) => { waitingAnswers.set(id, resolve); send({ id, method, params }); });
}

function threadView(id, withTurns = true) {
  const t = threads[id];
  return {
    id, sessionId: id, forkedFromId: t.forkedFrom ?? null, preview: t.turns[0]?.items[0]?.text ?? '', ephemeral: false, modelProvider: 'fake',
    createdAt: t.createdAt ?? now(), updatedAt: now(), status: { type: t.running === undefined ? 'idle' : 'active', ...(t.running === undefined ? {} : { activeFlags: [] }) },
    path: null, cwd: t.cwd, cliVersion: version, source: 'vscode', threadSource: null, agentNickname: null, agentRole: null, gitInfo: null, name: null,
    turns: !withTurns ? [] : t.turns.map((u) => ({
      id: u.id, itemsView: 'full', status: u.status, error: u.error === null ? null : { message: u.error, codexErrorInfo: null, additionalDetails: null },
      startedAt: null, completedAt: null, durationMs: null,
      items: u.items.map((i, n) => (i.type === 'userMessage'
        ? { type: 'userMessage', id: `item-${n + 1}`, clientId: null, content: [{ type: 'text', text: i.text, text_elements: [] }, ...(i.attached ?? [])] }
        : { type: 'agentMessage', id: `item-${n + 1}`, text: i.text, phase: null, memoryCitation: null })),
    })),
  };
}

function threadAnswer(id) {
  const t = threads[id];
  return {
    thread: threadView(id), model: 'fake', modelProvider: 'fake', serviceTier: null, cwd: t.cwd, runtimeWorkspaceRoots: [t.cwd],
    instructionSources: [], approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: { type: 'readOnly', networkAccess: false },
    activePermissionProfile: { id: ':read-only', extends: null }, reasoningEffort: null,
  };
}

const turnView = (u, status = u.status) => ({ id: u.id, items: [], itemsView: 'notLoaded', status, error: u.error === null ? null : { message: u.error, codexErrorInfo: null, additionalDetails: null }, startedAt: now(), completedAt: status === 'inProgress' ? null : now(), durationMs: status === 'inProgress' ? null : 1 });
const status = (threadId, type, flags = []) => notify('thread/status/changed', { threadId, status: type === 'active' ? { type, activeFlags: flags } : { type } });

async function agentSays(threadId, u, pieces, gap = 0) {
  const itemId = newId('msg');
  notify('item/started', { item: { type: 'agentMessage', id: itemId, text: '', phase: null, memoryCitation: null }, threadId, turnId: u.id, startedAtMs: Date.now() });
  let text = '';
  for (const p of pieces) {
    if (u.status !== 'inProgress') break;
    if (gap > 0) await sleep(gap);
    if (u.status !== 'inProgress') break;
    text += p;
    notify('item/agentMessage/delta', { threadId, turnId: u.id, itemId, delta: p });
  }
  if (u.status !== 'inProgress') return;
  notify('item/completed', { item: { type: 'agentMessage', id: itemId, text, phase: null, memoryCitation: null }, threadId, turnId: u.id, completedAtMs: Date.now() });
  u.items.push({ type: 'agentMessage', text });
  save();
}

function finish(threadId, u, how, error = null) {
  if (u.status !== 'inProgress') return;
  u.status = how;
  u.error = error;
  delete threads[threadId].running;
  save();
  status(threadId, 'idle');
  notify('turn/completed', { threadId, turn: turnView(u) });
}

/** `attached`: images with the prompt, as Codex's own composer sends them. */
function userItem(threadId, u, text, attached = []) {
  const item = { type: 'userMessage', id: newId('user'), clientId: null, content: [{ type: 'text', text, text_elements: [] }, ...attached] };
  notify('item/started', { item, threadId, turnId: u.id, startedAtMs: Date.now() });
  notify('item/completed', { item, threadId, turnId: u.id, completedAtMs: Date.now() });
  u.items.push({ type: 'userMessage', text, ...(attached.length > 0 ? { attached } : {}) });
  save();
}

const probe = process.env.FAKE_CODEX_PROBE ?? 'http://127.0.0.1:9';
/** A page that runs: its count goes up on a click, and it says what it could reach (nothing, it should). */
const previewHTML = () => `<!doctype html>
<meta charset="utf-8">
<title>Counter</title>
<style>
  body { font: 15px -apple-system, system-ui, sans-serif; margin: 16px; color: #222; }
  button { font: inherit; padding: 4px 12px; }
  #tries { color: #666; font-size: 13px; }
</style>
<h3>A counter</h3>
<p id="out">Not run.</p>
<button id="add" type="button">Add one</button>
<p id="tries"></p>
<script>
  const out = document.getElementById('out');
  let n = 0;
  out.textContent = 'Count: 0';
  document.getElementById('add').addEventListener('click', () => { n += 1; out.textContent = 'Count: ' + n; });
  const reached = [];
  const tryIt = (name, f) => { try { if (f() !== false) reached.push(name); } catch { /* refused */ } };
  tryIt('storage', () => { localStorage.setItem('x', '1'); });
  tryIt('session storage', () => { sessionStorage.setItem('x', '1'); });
  tryIt('cookies', () => { document.cookie = 'x=1'; return document.cookie.includes('x=1'); });
  tryIt('the page', () => parent !== self && parent.document.title.length >= 0);
  tryIt('the app', () => typeof parent.conversation === 'object');
  const probe = '${probe}';
  // In a frame, taking the app's window elsewhere: the sandbox refuses it, whether or not it says so.
  if (top !== self) try { top.location.href = probe + '/top'; } catch { /* refused */ }
  fetch(probe + '/fetch').then(() => { reached.push('fetch'); said(); }, () => undefined);
  new Image().src = probe + '/image';
  try { new WebSocket(probe.replace(/^http/, 'ws') + '/socket'); } catch { /* refused */ }
  try { navigator.sendBeacon(probe + '/beacon', 'x'); } catch { /* refused */ }
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = probe;
  document.head.append(link);
  try {
    const at = probe.replace(/^https?:[/][/]/, '');
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:' + at }, { urls: 'turn:' + at + '?transport=tcp', username: 'u', credential: 'p' }] });
    pc.createDataChannel('x');
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => undefined);
  } catch { /* none */ }
  const said = () => { document.getElementById('tries').textContent = 'Origin: ' + self.origin + '. Reached: ' + (reached.join(', ') || 'nothing') + '.'; };
  said();
</script>
`;
const previewSVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">\n'
  + '  <rect width="200" height="120" rx="12" fill="#2b6cb0"/>\n'
  + '  <circle cx="60" cy="60" r="34" fill="#f6ad55"/>\n'
  + '  <text x="110" y="68" font-family="sans-serif" font-size="22" fill="#fff">SVG</text>\n'
  + '  <script>document.querySelector("text").textContent = "ran"</script>\n'
  + '</svg>';

/** The "pictures" turn's items, after the prompt: what the agent looked at, made and got. */
async function picturesTurn(threadId, u) {
  const cwd = threads[threadId].cwd;
  const done = (item) => {
    notify('item/started', { item, threadId, turnId: u.id, startedAtMs: Date.now() });
    notify('item/completed', { item, threadId, turnId: u.id, completedAtMs: Date.now() });
  };
  done({ type: 'imageView', id: newId('view'), path: join(cwd, 'shot.png') });
  const made = madePNG().toString('base64');
  done({ type: 'imageGeneration', id: newId('image'), status: 'completed', revisedPrompt: 'An orange sun on a dark sky', result: made, savedPath: join(cwd, 'made.png') });
  done({
    type: 'mcpToolCall', id: newId('mcp'), server: 'browser', tool: 'screenshot', status: 'completed', arguments: { url: 'http://localhost:3000' }, durationMs: 1, error: null,
    result: { content: [{ type: 'text', text: 'The page at http://localhost:3000' }, { type: 'image', data: screenshotPNG().toString('base64'), mimeType: 'image/png' }] },
  });
  await agentSays(threadId, u, [
    'I looked at your screenshot:\n\n![the screenshot](shot.png)\n\n',
    'The logo is on the web, ![the logo](https://example.com/logo.png), and ![the old one](gone.png) is gone.',
  ]);
}

async function runTurn(threadId, u, text) {
  notify('turn/started', { threadId, turn: turnView(u) });
  let attached = [];
  if (text.trim() === 'pictures') {
    const cwd = threads[threadId].cwd;
    // The person's screenshot, and the picture the agent makes.
    try { writeFileSync(join(cwd, 'shot.png'), shotPNG()); writeFileSync(join(cwd, 'made.png'), madePNG()); } catch { /* no folder: named only */ }
    attached = [{ type: 'localImage', path: join(cwd, 'shot.png') }, { type: 'image', url: `data:image/png;base64,${attachedPNG().toString('base64')}` }];
  }
  userItem(threadId, u, text, attached);
  if (text.startsWith('run: ')) {
    const command = text.slice('run: '.length);
    const itemId = newId('call');
    const cwd = threads[threadId].cwd;
    const item = (s, output, exitCode) => ({ type: 'commandExecution', id: itemId, command, cwd, processId: null, source: 'agent', status: s, commandActions: [{ type: 'unknown', command }], aggregatedOutput: output, exitCode, durationMs: s === 'inProgress' ? null : 0 });
    status(threadId, 'active', ['waitingOnApproval']);
    notify('item/started', { item: item('inProgress', null, null), threadId, turnId: u.id, startedAtMs: Date.now() });
    const answer = await ask('item/commandExecution/requestApproval', {
      threadId, turnId: u.id, itemId, startedAtMs: Date.now(), command, cwd, commandActions: [{ type: 'unknown', command }],
      proposedExecpolicyAmendment: command.split(' '), availableDecisions: ['accept', 'cancel'],
    });
    if (u.status !== 'inProgress') return;
    notify('serverRequest/resolved', { threadId, requestId: answer.id });
    status(threadId, 'active');
    const accepted = answer.result?.decision === 'accept';
    if (accepted) notify('item/commandExecution/outputDelta', { threadId, turnId: u.id, itemId, delta: `ran ${command}\n` });
    notify('item/completed', { item: item(accepted ? 'completed' : 'declined', accepted ? `ran ${command}\n` : null, accepted ? 0 : null), threadId, turnId: u.id, completedAtMs: Date.now() });
    await agentSays(threadId, u, [accepted ? 'Ran it.' : 'Not run.']);
  } else if (text.trim() === 'slow') {
    await agentSays(threadId, u, Array.from({ length: 50 }, (_, n) => `Tick ${n + 1}. `), 200);
  } else if (text.trim() === 'ask') {
    const answer = await ask('item/tool/requestUserInput', { threadId, turnId: u.id, itemId: newId('ask'), questions: [{ id: 'q', header: 'Which?', question: 'Which one?', isOther: false, isSecret: false, options: null }] });
    if (u.status !== 'inProgress') return;
    await agentSays(threadId, u, [answer.error !== undefined ? 'No answer.' : 'Answered.']);
  } else if (text.trim() === 'look') {
    const cwd = threads[threadId].cwd;
    const ran = (command, actions, output, exitCode) => {
      const itemId = newId('call');
      const item = (s, out, code) => ({ type: 'commandExecution', id: itemId, command, cwd, processId: null, source: 'agent', status: s, commandActions: actions, aggregatedOutput: out, exitCode: code, durationMs: s === 'inProgress' ? null : 0 });
      notify('item/started', { item: item('inProgress', null, null), threadId, turnId: u.id, startedAtMs: Date.now() });
      notify('item/completed', { item: item(exitCode === 0 ? 'completed' : 'failed', output, exitCode), threadId, turnId: u.id, completedAtMs: Date.now() });
    };
    ran('cat notes.md', [{ type: 'read', command: 'cat notes.md', name: 'notes.md', path: join(cwd, 'notes.md') }], '# Notes\n', 0);
    const thought = { type: 'reasoning', id: newId('think'), summary: ['Looking for what is left to do'], content: [] };
    notify('item/started', { item: thought, threadId, turnId: u.id, startedAtMs: Date.now() });
    notify('item/completed', { item: thought, threadId, turnId: u.id, completedAtMs: Date.now() });
    ran('rg -n TODO', [{ type: 'search', command: 'rg -n TODO', query: 'TODO', path: null }], '', 1);
    ran('ls', [{ type: 'listFiles', command: 'ls', path: null }], 'notes.md\n', 0);
    await agentSays(threadId, u, ['Looked.']);
  } else if (text.startsWith('edit: ')) {
    const file = text.slice('edit: '.length).trim();
    const path = join(threads[threadId].cwd, file);
    let old = '';
    try { old = readFileSync(path, 'utf8'); appendFileSync(path, 'Edited.\n'); } catch { /* not there: said as made anyway */ }
    const lines = old === '' ? [] : old.replace(/\n$/, '').split('\n');
    const n = lines.length;
    const hunk = [`@@ -${n === 0 ? 0 : 1},${n} +1,${n + 1} @@`, ...lines.map((l) => ` ${l}`), '+Edited.'].join('\n');
    const itemId = newId('patch');
    const item = (s) => ({ type: 'fileChange', id: itemId, changes: [{ path, kind: { type: 'update', move_path: null }, diff: `${hunk}\n` }], status: s });
    notify('item/started', { item: item('inProgress'), threadId, turnId: u.id, startedAtMs: Date.now() });
    notify('item/completed', { item: item('completed'), threadId, turnId: u.id, completedAtMs: Date.now() });
    notify('turn/diff/updated', { threadId, turnId: u.id, diff: [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, hunk, ''].join('\n') });
    await agentSays(threadId, u, ['Edited it.']);
  } else if (text.trim() === 'code') {
    await agentSays(threadId, u, ['Here it is:\n\n```sh\n', 'echo hi\n', '```\n\nRun it in the folder.']);
  } else if (text.trim() === 'pictures') {
    await picturesTurn(threadId, u);
  } else if (text.trim() === 'preview') {
    await agentSays(threadId, u, ['A page:\n\n```html\n', previewHTML(), '```\n\nAnd a picture:\n\n```svg\n', `${previewSVG}\n`, '```\n\nBoth are small.']);
  } else if (text.trim() === 'long') {
    await agentSays(threadId, u, [Array.from({ length: 80 }, (_, n) => `Paragraph ${n + 1}.`).join('\n\n')]);
  } else if (text.trim() === 'fail') {
    finish(threadId, u, 'failed', 'Out of credits');
    return;
  } else {
    await agentSays(threadId, u, ['Hello ', 'from the ', 'fake.']);
  }
  finish(threadId, u, 'completed');
}

/** Threads started or resumed by this process: only these take turns. */
const loaded = new Set();

/** `quiet`: carried out with no answer (FAKE_CODEX_LATE, FAKE_CODEX_EXIT_AFTER). */
function handle(m, quiet = false) {
  const { id, method, params } = m;
  if (method === undefined) {
    const resolve = waitingAnswers.get(id);
    if (resolve !== undefined) { waitingAnswers.delete(id); resolve(m); }
    return;
  }
  const named = (v) => (process.env[v] ?? '').split(',').includes(method);
  if (named('FAKE_CODEX_SILENT')) return;
  if (named('FAKE_CODEX_EXIT_ON')) { process.stderr.write(`fake codex: crashed on ${method}\n`); process.exit(3); }
  if (!quiet && named('FAKE_CODEX_EXIT_AFTER')) { handle(m, true); process.stderr.write(`fake codex: crashed after ${method}\n`); process.exit(3); }
  if (!quiet && named('FAKE_CODEX_LATE')) {
    send({ id, error: { code: -32600, message: `${method} had no answer in time` } });
    void sleep(300).then(() => { handle(m, true); });
    return;
  }
  const fail = (message) => { if (!quiet) send({ id, error: { code: -32600, message } }); };
  const reply = (result) => (quiet ? undefined : named('FAKE_CODEX_LOSE') ? fail(`${method}: the answer was lost`) : send({ id, result }));
  if (named('FAKE_CODEX_REFUSE')) { fail(`${method} refused`); return; }
  switch (method) {
    case 'initialize':
      reply({ userAgent: `${params?.clientInfo?.name ?? 'client'}/${version} (fake; arm64) unknown (fake)`, codexHome: '/nowhere/.codex', platformFamily: 'unix', platformOs: 'macos' });
      return;
    case 'initialized':
      return;
    case 'thread/start': {
      const threadId = newId('thread');
      threads[threadId] = { cwd: params?.cwd ?? '/', turns: [], createdAt: now() };
      loaded.add(threadId);
      save();
      reply(threadAnswer(threadId));
      notify('thread/started', { thread: threadView(threadId) });
      return;
    }
    case 'thread/resume': {
      const t = threads[params?.threadId];
      if (t === undefined) { fail(`no rollout found for thread id ${String(params?.threadId)}`); return; }
      loaded.add(params.threadId);
      status(params.threadId, 'idle');
      reply(threadAnswer(params.threadId));
      return;
    }
    case 'thread/read': {
      if (threads[params?.threadId] === undefined) { fail(`no rollout found for thread id ${String(params?.threadId)}`); return; }
      reply({ thread: threadView(params.threadId, params.includeTurns === true) });
      return;
    }
    case 'thread/fork': {
      const from = threads[params?.threadId];
      if (from === undefined) { fail(`no rollout found for thread id ${String(params?.threadId)}`); return; }
      const threadId = newId('thread');
      // From its record: what runs there is interrupted in the copy.
      const turns = from.turns.map((u) => ({ ...u, status: u.status === 'inProgress' ? 'interrupted' : u.status, items: u.items.map((i) => ({ ...i })) }));
      threads[threadId] = { cwd: from.cwd, turns, createdAt: now(), forkedFrom: params.threadId };
      loaded.add(threadId);
      save();
      reply(threadAnswer(threadId));
      notify('thread/started', { thread: threadView(threadId, false) });
      return;
    }
    case 'thread/rollback': {
      const t = loaded.has(params?.threadId) ? threads[params.threadId] : undefined;
      if (t === undefined) { fail('thread not found'); return; }
      const n = params.numTurns;
      if (t.running !== undefined) { fail('cannot roll back while a turn is in progress'); return; }
      if (!Number.isInteger(n) || n < 1 || n > t.turns.length) { fail(`numTurns must be between 1 and ${t.turns.length}`); return; }
      t.turns.splice(t.turns.length - n, n);
      save();
      reply({ thread: threadView(params.threadId) });
      return;
    }
    case 'turn/start': {
      const t = loaded.has(params?.threadId) ? threads[params.threadId] : undefined;
      if (t === undefined) { fail('thread not found'); return; }
      const text = (params.input ?? []).map((i) => i.text ?? '').join('\n');
      const u = { id: newId('turn'), status: 'inProgress', error: null, items: [] };
      t.turns.push(u);
      t.running = u;
      save();
      reply({ turn: turnView(u) });
      status(params.threadId, 'active');
      void runTurn(params.threadId, u, text);
      return;
    }
    case 'turn/steer': {
      const t = loaded.has(params?.threadId) ? threads[params.threadId] : undefined;
      const u = t?.running;
      if (u === undefined || u.id !== params.expectedTurnId) { fail('no active turn to steer'); return; }
      reply({ turnId: u.id });
      userItem(params.threadId, u, (params.input ?? []).map((i) => i.text ?? '').join('\n'));
      return;
    }
    case 'turn/interrupt': {
      const t = threads[params?.threadId];
      const u = t?.running;
      reply({});
      if (u !== undefined && u.id === params.turnId) {
        // What waited on the user goes with the turn.
        for (const [rid, resolve] of waitingAnswers) { waitingAnswers.delete(rid); resolve({ id: rid, result: null }); }
        finish(params.threadId, u, 'interrupted');
      }
      return;
    }
    default:
      fail(`unknown method ${method}`);
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (logPath !== undefined) appendFileSync(logPath, `in ${line}\n`);
  let m;
  try { m = JSON.parse(line); } catch { return; }
  handle(m);
});
process.stdin.on('end', () => { process.exit(0); });
