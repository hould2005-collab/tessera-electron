#!/usr/bin/env node
// A stand-in for `agy acp`, speaking the Agent Client Protocol (version 1) on stdio as
// agentclientprotocol.com gives it. No real agy was at hand to record, so this follows the
// protocol's text, not an agent's habits. Run as `agy acp`: the tests put an `agy` script on
// PATH that runs it.
//
// What a turn does, from the prompt:
// - "run: COMMAND": a tool call that asks permission to run COMMAND, offering once and always
//   for both answers; allowed, "ran COMMAND" is its output and the agent says "Ran it.";
//   refused, the tool call fails and it says "Not run."
// - "edit: PATH": a tool call with a diff for PATH, asking permission the same way; then
//   "Edited." or "Not edited."
// - "slow": "Tick N. " every 200 ms, 50 times, until cancelled.
// - "read": asks the client to read a file (fs/read_text_file), which the app answers with an
//   error; then "No file."
// - "plan": a thought, a plan of two entries, then "Planned."
// - "late: COMMAND": says "Waiting. ", and once the turn is cancelled asks permission to run
//   COMMAND before it answers the prompt; "Ran late." is said if that was allowed.
// - "hold: COMMAND": asks permission to run COMMAND, and answers the prompt without waiting
//   for the answer.
// - "stuck": says "Stuck. " and never answers the prompt, cancelled or not.
// - "linger": says "Lingering. " and takes no notice of a cancel: 600 ms on it says "Late. ",
//   asks permission to run `rm late`, and answers the prompt once that is answered.
// - "fail": the prompt is answered with the error "Out of credits".
// - anything else: "Hello from the fake." in three chunks.
//
// Sessions are kept in FAKE_ACP_STATE (a JSON file) when it is set, as they are said, so a
// session outlives the process and `session/load` replays it: the user's and the agent's
// messages and the tool calls, and whatever a turn had said when the process died.
// FAKE_ACP_NO_LOAD=1 makes it an agent without `loadSession`. FAKE_ACP_OPTIONS names the
// permission options it offers (comma-separated kinds; all four by default). FAKE_ACP_LOG,
// when set, gets every message in and out. FAKE_ACP_SILENT names methods (comma-separated) it
// never answers, FAKE_ACP_REFUSE methods it answers with an error, and FAKE_ACP_EXIT_ON methods
// on which it exits, as a crash would. FAKE_ACP_PROTOCOL is the version it answers with, and
// FAKE_ACP_SIGNED_OUT names the methods it refuses as an agent nobody has signed in to.
// FAKE_ACP_SAME_ID=1 gives every new session one id. FAKE_ACP_FORGETS=1 loads a session
// without replaying anything. FAKE_ACP_ECHO=1 says the user's prompt back at the start of a turn.
//
// A prompt goes only to a session made or loaded by this process.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const version = process.env.FAKE_ACP_VERSION ?? '0.0.0-fake';
const statePath = process.env.FAKE_ACP_STATE;
const logPath = process.env.FAKE_ACP_LOG;
const canLoad = process.env.FAKE_ACP_NO_LOAD !== '1';
const offered = (process.env.FAKE_ACP_OPTIONS ?? 'allow_once,allow_always,reject_once,reject_always').split(',').filter((k) => k !== '');

/** sessionId -> { cwd, history: [{ kind: 'user' | 'agent', text } | { kind: 'tool', call }] } */
const sessions = statePath !== undefined && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
const save = () => { if (statePath !== undefined) writeFileSync(statePath, JSON.stringify(sessions)); };

let counter = 0;
const newId = (p) => `${p}-${process.pid}-${(counter += 1)}`;
const send = (m) => {
  const line = JSON.stringify({ jsonrpc: '2.0', ...m });
  if (logPath !== undefined) appendFileSync(logPath, `out ${line}\n`);
  process.stdout.write(`${line}\n`);
};
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const text = (t) => ({ type: 'text', text: t });
let nextRequest = 0;
const waitingAnswers = new Map();
function ask(method, params) {
  const id = nextRequest;
  nextRequest += 1;
  return new Promise((resolve) => { waitingAnswers.set(id, resolve); send({ id, method, params }); });
}

/** Sessions made or loaded by this process, each with its running turn: only these take prompts. */
const open = new Map();

async function agentSays(sessionId, turn, pieces, gap = 0) {
  const said = { kind: 'agent', text: '' };
  sessions[sessionId].history.push(said);
  for (const p of pieces) {
    if (turn.cancelled) return;
    if (gap > 0) await sleep(gap);
    if (turn.cancelled) return;
    said.text += p;
    save();
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text(p) });
  }
}

const options = () => offered.map((kind) => ({ optionId: `${kind}-id`, name: kind.replaceAll('_', ' '), kind }));

/** A tool call that asks first; true when it was allowed. */
async function askedTool(sessionId, turn, call, done) {
  const toolCallId = newId('call');
  const record = { kind: 'tool', call: { toolCallId, ...call, status: 'failed' } };
  sessions[sessionId].history.push(record);
  save();
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId, ...call, status: 'pending' });
  const answer = await ask('session/request_permission', { sessionId, toolCall: { toolCallId }, options: options() });
  const outcome = answer.result?.outcome;
  const allowed = outcome?.outcome === 'selected' && String(outcome.optionId).startsWith('allow_');
  if (turn.cancelled) return false;
  if (!allowed) {
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
    return false;
  }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
  record.call = { ...record.call, ...done, status: 'completed' };
  save();
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', ...done });
  return true;
}

async function runTurn(sessionId, turn, prompt) {
  const s = sessions[sessionId];
  s.history.push({ kind: 'user', text: prompt });
  save();
  if (process.env.FAKE_ACP_ECHO === '1') update(sessionId, { sessionUpdate: 'user_message_chunk', content: text(prompt) });
  if (prompt.startsWith('late: ')) {
    const command = prompt.slice('late: '.length);
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Waiting. ') });
    while (!turn.cancelled) await sleep(20);
    const toolCallId = newId('call');
    const answer = await ask('session/request_permission', { sessionId, toolCall: { toolCallId, title: command, kind: 'execute', rawInput: { command, cwd: s.cwd } }, options: options() });
    if (answer.result?.outcome?.outcome === 'selected') update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Ran late.') });
    return { result: { stopReason: 'cancelled' } };
  }
  if (prompt.startsWith('hold: ')) {
    const command = prompt.slice('hold: '.length);
    const toolCallId = newId('call');
    void ask('session/request_permission', { sessionId, toolCall: { toolCallId, title: command, kind: 'execute', rawInput: { command, cwd: s.cwd } }, options: options() });
    await sleep(150);
    return { result: { stopReason: 'end_turn' } };
  }
  if (prompt.trim() === 'linger') {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Lingering. ') });
    await sleep(600);
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Late. ') });
    await ask('session/request_permission', { sessionId, toolCall: { toolCallId: newId('call'), title: 'rm late', kind: 'execute', rawInput: { command: 'rm late', cwd: s.cwd } }, options: options() });
    return { result: { stopReason: 'cancelled' } };
  }
  if (prompt.trim() === 'stuck') {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Stuck. ') });
    return new Promise(() => undefined);
  }
  if (prompt.startsWith('run: ')) {
    const command = prompt.slice('run: '.length);
    const allowed = await askedTool(sessionId, turn, { title: command, kind: 'execute', rawInput: { command, cwd: s.cwd } },
      { content: [{ type: 'content', content: text(`ran ${command}\n`) }] });
    await agentSays(sessionId, turn, [allowed ? 'Ran it.' : 'Not run.']);
  } else if (prompt.startsWith('edit: ')) {
    const path = prompt.slice('edit: '.length);
    const allowed = await askedTool(sessionId, turn, {
      title: `Edit ${path}`, kind: 'edit', locations: [{ path, line: 2 }],
      content: [{ type: 'diff', path, oldText: 'one\ntwo\nthree\n', newText: 'one\n2\nthree\n' }],
    }, {});
    await agentSays(sessionId, turn, [allowed ? 'Edited.' : 'Not edited.']);
  } else if (prompt.trim() === 'slow') {
    await agentSays(sessionId, turn, Array.from({ length: 50 }, (_, n) => `Tick ${n + 1}. `), 200);
  } else if (prompt.trim() === 'read') {
    const answer = await ask('fs/read_text_file', { sessionId, path: `${s.cwd}/notes.md` });
    await agentSays(sessionId, turn, [answer.error !== undefined ? 'No file.' : 'Read it.']);
  } else if (prompt.trim() === 'plan') {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: text('Two steps.') });
    update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'Look', priority: 'high', status: 'completed' }, { content: 'Fix', priority: 'medium', status: 'in_progress' }] });
    await agentSays(sessionId, turn, ['Planned.']);
  } else if (prompt.trim() === 'fail') {
    return { error: { code: -32603, message: 'Out of credits' } };
  } else {
    await agentSays(sessionId, turn, ['Hello ', 'from the ', 'fake.']);
  }
  return { result: { stopReason: turn.cancelled ? 'cancelled' : 'end_turn' } };
}

function replay(sessionId) {
  for (const h of sessions[sessionId].history) {
    if (h.kind === 'tool') update(sessionId, { sessionUpdate: 'tool_call', ...h.call });
    else if (h.text !== '') update(sessionId, { sessionUpdate: h.kind === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: text(h.text) });
  }
}

function handle(m) {
  const { id, method, params } = m;
  if (method === undefined) {
    const resolve = waitingAnswers.get(id);
    if (resolve !== undefined) { waitingAnswers.delete(id); resolve(m); }
    return;
  }
  const named = (v) => (process.env[v] ?? '').split(',').includes(method);
  if (named('FAKE_ACP_SILENT')) return;
  if (named('FAKE_ACP_EXIT_ON')) { process.stderr.write(`fake agy: crashed on ${method}\n`); process.exit(3); }
  const reply = (result) => send({ id, result });
  const fail = (message, code = -32600) => send({ id, error: { code, message } });
  if (named('FAKE_ACP_REFUSE')) { fail(`${method} refused`); return; }
  if (named('FAKE_ACP_SIGNED_OUT')) { fail('Authentication required', -32000); return; }
  switch (method) {
    case 'initialize':
      reply({
        protocolVersion: Number(process.env.FAKE_ACP_PROTOCOL ?? 1),
        agentCapabilities: { loadSession: canLoad, promptCapabilities: { image: false, audio: false, embeddedContext: false }, mcpCapabilities: { http: false, sse: false } },
        agentInfo: { name: 'fake-agy', title: 'Fake agy', version }, authMethods: [],
      });
      return;
    case 'session/new': {
      const sessionId = process.env.FAKE_ACP_SAME_ID === '1' ? 'sess-same' : newId('sess');
      sessions[sessionId] = { cwd: params?.cwd ?? '/', history: [] };
      open.set(sessionId, null);
      save();
      reply({ sessionId });
      return;
    }
    case 'session/load': {
      if (!canLoad) { fail('session/load is not supported', -32601); return; }
      if (sessions[params?.sessionId] === undefined) { fail(`no session ${String(params?.sessionId)}`, -32002); return; }
      open.set(params.sessionId, null);
      if (process.env.FAKE_ACP_FORGETS !== '1') replay(params.sessionId);
      reply({});
      return;
    }
    case 'session/prompt': {
      if (!open.has(params?.sessionId)) { fail('session not found', -32002); return; }
      if (open.get(params.sessionId) !== null) { fail('a prompt is already running'); return; }
      const turn = { cancelled: false };
      open.set(params.sessionId, turn);
      const prompt = (params.prompt ?? []).map((b) => b.text ?? '').join('\n');
      void runTurn(params.sessionId, turn, prompt).then((answer) => {
        open.set(params.sessionId, null);
        send({ id, ...answer });
      });
      return;
    }
    case 'session/cancel': {
      const turn = open.get(params?.sessionId);
      if (turn !== null && turn !== undefined) turn.cancelled = true;
      return;
    }
    default:
      if (id !== undefined) fail(`unknown method ${method}`, -32601);
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (logPath !== undefined) appendFileSync(logPath, `in ${line}\n`);
  let m;
  try { m = JSON.parse(line); } catch { return; }
  handle(m);
});
process.stdin.on('end', () => { process.exit(0); });
