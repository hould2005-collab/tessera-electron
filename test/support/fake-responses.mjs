// A stand-in for the model behind Codex: a Responses endpoint on 127.0.0.1 that streams a reply
// as the real one would, so `codex app-server` runs real turns with no model called. Codex is
// pointed at it by a provider in its config.toml (`base_url = "http://127.0.0.1:PORT/v1"`).
//
// What it answers, from the last thing the user said:
// - "run: COMMAND": a shell call for COMMAND, in whichever shell tool Codex offered; once the
//   call's output comes back, "Ran it: " and the output.
// - "ask: COMMAND": the same, asking to run it outside the sandbox (`exec_command`'s
//   `require_escalated`), as a model does when a command needs it: Codex asks the user under
//   its default policy, which no longer takes `untrusted` from config.toml (0.173).
// - "slow": text in deltas a second apart, for interrupting and killing mid-turn.
// - anything else: "Hello from the stand-in." in three deltas.
//
//   node test/support/fake-responses.mjs [PORT]   prints "listening PORT", logs requests to stderr

import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

let responses = 0;

function lastUserText(input) {
  for (let i = input.length - 1; i >= 0; i -= 1) {
    const item = input[i];
    if (item?.type === 'function_call_output' || item?.type === 'custom_tool_call_output') return null;
    if (item?.type === 'message' && item.role === 'user') {
      const parts = Array.isArray(item.content) ? item.content : [];
      return parts.filter((p) => p.type === 'input_text').map((p) => p.text).join('\n');
    }
  }
  return '';
}

function lastToolOutput(input) {
  const item = [...input].reverse().find((i) => i?.type === 'function_call_output' || i?.type === 'custom_tool_call_output');
  if (item === undefined) return '';
  return typeof item.output === 'string' ? item.output : JSON.stringify(item.output);
}

/** The call for COMMAND in the shell tool Codex offered, by its name and parameters. */
function shellCall(tools, command, callId, escalate = false) {
  const names = tools.map((t) => t.name ?? t.function?.name).filter(Boolean);
  if (names.includes('shell_command')) {
    return { type: 'function_call', name: 'shell_command', call_id: callId, arguments: JSON.stringify({ command }) };
  }
  if (names.includes('exec_command')) {
    const asks = escalate ? { sandbox_permissions: 'require_escalated', justification: 'Run what was asked?' } : {};
    return { type: 'function_call', name: 'exec_command', call_id: callId, arguments: JSON.stringify({ cmd: command, ...asks }) };
  }
  return { type: 'function_call', name: 'shell', call_id: callId, arguments: JSON.stringify({ command: ['/bin/sh', '-c', command] }) };
}

const sse = (res, data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);

async function reply(body, res) {
  responses += 1;
  const id = `resp_${responses}`;
  const input = Array.isArray(body.input) ? body.input : [];
  const tools = Array.isArray(body.tools) ? body.tools : [];
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  sse(res, { type: 'response.created', response: { id } });
  const said = lastUserText(input);
  const text = async (pieces, gap) => {
    const itemId = `msg_${responses}`;
    sse(res, { type: 'response.output_item.added', output_index: 0, item: { type: 'message', role: 'assistant', id: itemId, content: [] } });
    for (const p of pieces) {
      if (gap > 0) await sleep(gap);
      if (res.destroyed) return;
      sse(res, { type: 'response.output_text.delta', item_id: itemId, output_index: 0, content_index: 0, delta: p });
    }
    sse(res, { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: itemId, content: [{ type: 'output_text', text: pieces.join('') }] } });
  };
  if (said === null) {
    await text([`Ran it: ${lastToolOutput(input).slice(0, 2000)}`], 0);
  } else if (said.startsWith('run: ') || said.startsWith('ask: ')) {
    const item = shellCall(tools, said.slice('run: '.length), `call_${responses}`, said.startsWith('ask: '));
    sse(res, { type: 'response.output_item.added', output_index: 0, item });
    sse(res, { type: 'response.output_item.done', output_index: 0, item });
  } else if (said.trim() === 'slow') {
    await text(['One. ', 'Two. ', 'Three. ', 'Four. ', 'Five. ', 'Six. ', 'Seven. ', 'Eight. '], 1000);
  } else {
    await text(['Hello ', 'from the ', 'stand-in.'], 0);
  }
  if (res.destroyed) return;
  sse(res, {
    type: 'response.completed',
    response: { id, usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } },
  });
  res.end();
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    process.stderr.write(`${req.method} ${req.url}\n`);
    if (req.method === 'POST' && req.url?.endsWith('/responses')) {
      let body;
      try { body = JSON.parse(raw); } catch { res.writeHead(400).end(); return; }
      process.stderr.write(`  tools: ${(body.tools ?? []).map((t) => t.name ?? t.type).join(' ')}\n`);
      reply(body, res).catch((e) => { process.stderr.write(`${String(e)}\n`); res.destroy(); });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":{"message":"not here"}}');
  });
});
server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', () => {
  const a = server.address();
  process.stdout.write(`listening ${typeof a === 'object' && a !== null ? a.port : ''}\n`);
});
