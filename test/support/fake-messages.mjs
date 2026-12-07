// A stand-in for the model behind Claude Code: Anthropic's Messages API on 127.0.0.1, so a real
// `claude` runs turns with no model called and no sign-in. Claude Code is pointed at it with
// `ANTHROPIC_BASE_URL=http://127.0.0.1:PORT` and an API key of no account. Only for
// `npm run check:agents` (test/agents), which runs the Claude Code installed on this Mac.
//
// What it answers, from the last thing the user said in a request that offers tools (Claude
// Code's own side requests, a title or a topic, get a short text):
// - "run: COMMAND": a Bash tool call for COMMAND; once its result comes back, "Ran it."
// - anything else: "Hello from the stand-in." in three deltas.
//
//   node test/support/fake-messages.mjs [PORT]   prints "listening PORT", logs requests to stderr
//
// With FAKE_MESSAGES_KEY set, each request's line says whether it came with that key ("key:
// ours") or not ("key: another"): the test's check that no key it didn't give reached Claude
// Code. The key itself is never logged.

import { createServer } from 'node:http';

let messages = 0;

/** The user's last words, or null when the last thing the user sent is a tool's result. */
function lastUserText(list) {
  const last = [...list].reverse().find((m) => m?.role === 'user');
  if (last === undefined) return '';
  if (typeof last.content === 'string') return last.content;
  const parts = Array.isArray(last.content) ? last.content : [];
  if (parts.some((p) => p?.type === 'tool_result')) return null;
  // Claude Code puts its own reminders before what was typed: the typed text is the last part.
  const texts = parts.filter((p) => p?.type === 'text' && !String(p.text).startsWith('<system-reminder>')).map((p) => String(p.text));
  return texts.at(-1) ?? '';
}

function blocks(body) {
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const said = lastUserText(Array.isArray(body.messages) ? body.messages : []);
  if (tools.length === 0) return [{ type: 'text', text: 'Stand-in' }];
  if (said === null) return [{ type: 'text', text: 'Ran it.' }];
  const run = /run: (.*)$/m.exec(said);
  if (run !== null && tools.some((t) => t.name === 'Bash')) {
    return [{ type: 'tool_use', id: `toolu_${String(messages)}`, name: 'Bash', input: { command: run[1], description: 'Run what was asked' } }];
  }
  return [{ type: 'text', text: 'Hello from the stand-in.' }];
}

const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

function answer(body, res) {
  messages += 1;
  const id = `msg_standin_${String(messages)}`;
  const content = blocks(body);
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  const message = { id, type: 'message', role: 'assistant', model: body.model ?? 'stand-in', content, stop_reason: stop, stop_sequence: null, usage };
  if (body.stream !== true) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const sse = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
  sse({ type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
  content.forEach((b, index) => {
    if (b.type === 'text') {
      sse({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      const pieces = b.text === 'Hello from the stand-in.' ? ['Hello ', 'from the ', 'stand-in.'] : [b.text];
      for (const text of pieces) sse({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
    } else {
      sse({ type: 'content_block_start', index, content_block: { ...b, input: {} } });
      sse({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    sse({ type: 'content_block_stop', index });
  });
  sse({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  sse({ type: 'message_stop' });
  res.end();
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    // The path only: a request's headers carry the key, which isn't logged.
    const key = process.env.FAKE_MESSAGES_KEY;
    const whose = key === undefined ? '' : ` key: ${req.headers['x-api-key'] === key ? 'ours' : 'another'}`;
    process.stderr.write(`${String(req.method)} ${String(req.url)}${whose}\n`);
    const path = (req.url ?? '').split('?')[0] ?? '';
    let body;
    try { body = raw === '' ? {} : JSON.parse(raw); } catch { res.writeHead(400).end(); return; }
    if (req.method === 'POST' && path.endsWith('/v1/messages/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}');
    } else if (req.method === 'POST' && path.endsWith('/v1/messages')) {
      process.stderr.write(`  tools: ${String((body.tools ?? []).length)} stream: ${String(body.stream === true)}\n`);
      answer(body, res);
    } else {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"not_found_error","message":"Not in the stand-in."}}');
    }
  });
});
server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', () => {
  const a = server.address();
  process.stdout.write(`listening ${typeof a === 'object' && a !== null ? String(a.port) : ''}\n`);
});
