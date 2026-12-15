// A conversation as text: Markdown for `tessera read ID`, and JSON for `--json`. For another
// agent to read, so it says what happened plainly and leaves nothing out but the very long.
//
// In the Markdown only the app writes at the start of a line: who speaks, how a turn ended,
// what waits on the user. Everything the user or the agent wrote is quoted ("> " on every
// line) and anything that could hold Markdown of its own is fenced, so no text from a
// conversation can pass for the app's. The JSON is the exact record; the Markdown is for
// reading, and shortens long output.

import { agentTitles, type AgentKind, type Ask, type Conversation, type Item, type Picture, type Turn, type Waiting } from './conversation';
import { pictureName } from './conversation-pictures';
import { changesLine, turnChanges } from './turn-changes';

/** The most lines of a command's or a tool's output `read` prints; the start goes first. */
export const outputLines = 200;

/**
 * Every line break as `\n`: CommonMark ends a line at a lone CR too, and a reader may at the
 * Unicode separators, so the quoting has to see each of them.
 */
const breaks = /\r\n?|[\n\v\f\u0085\u2028\u2029]/g;
const lines = (text: string): string => text.replaceAll(breaks, '\n');

/** A fence longer than any run of backticks in `text`. */
function fence(raw: string, lang = ''): string {
  const text = lines(raw);
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${text.endsWith('\n') ? text : `${text}\n`}${f}`;
}

function tail(text: string): string {
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.length <= outputLines) return lines.join('\n');
  return `… ${String(lines.length - outputLines)} lines before\n${lines.slice(-outputLines).join('\n')}`;
}

/** One line of code, whatever backticks it holds. */
const code = (s: string): string => {
  const one = s.replaceAll(breaks, ' ');
  if (one.trim() === '') return '` `';
  const longest = Math.max(0, ...[...one.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return longest > 0 || one.startsWith(' ') || one.endsWith(' ') ? `${f} ${one} ${f}` : `${f}${one}${f}`;
};

const quote = (text: string): string => lines(text).split('\n').map((l) => (l === '' ? '>' : `> ${l}`)).join('\n');

const cutNote = (i: Item): string => (i.cut > 0 ? `\n\n*(${String(i.cut)} characters before this were left out.)*` : '');

function commandHead(command: string, how: string): string {
  return command.includes('\n') ? `Command (${how}):\n${fence(command, 'sh')}` : `${code(`$ ${command}`)} (${how})`;
}

/** Each picture on a line of its own: a file's path, an address, or what data it was. */
const picturesText = (pictures: readonly Picture[] | undefined): string =>
  (pictures ?? []).map((p) => `\n*Image:* ${code(p.kind === 'file' ? p.path : p.kind === 'web' ? p.url : pictureName(p))}`).join('');

function itemText(i: Item): string {
  switch (i.kind) {
    case 'user': {
      const pictures = picturesText(i.pictures);
      return i.text === '' && pictures !== '' ? pictures.slice(1) : i.text + cutNote(i) + (pictures === '' ? '' : `\n${pictures}`);
    }
    case 'agent':
      return i.text + cutNote(i);
    case 'reasoning':
      return i.text.trim() === '' ? '' : `*Thinking:*\n\n${i.text.trim()}${cutNote(i)}`;
    case 'command': {
      const how = i.status === 'running' ? 'running' : i.status === 'declined' ? 'declined' : i.exitCode === null ? i.status : `exit ${String(i.exitCode)}`;
      const head = commandHead(i.command, `${how}${i.cwd === '' ? '' : `, in ${i.cwd}`}`);
      return i.output.trim() === '' ? head : `${head}\n${fence(tail(i.output))}${cutNote(i)}`;
    }
    case 'fileChange': {
      const how = i.status === 'running' ? ' (being made)' : i.status === 'declined' ? ' (declined)' : i.status === 'failed' ? ' (failed)' : '';
      const lines = i.changes.map((c) => `- ${c.change === 'update' && c.movedTo !== null ? `moved ${code(c.path)} → ${code(c.movedTo)}` : `${c.change === 'add' ? 'added' : c.change === 'delete' ? 'deleted' : 'changed'} ${code(c.path)}`}`);
      const diffs = i.changes.filter((c) => c.diff.trim() !== '').map((c) => fence(c.diff, 'diff'));
      return [`Files${how}:`, ...lines, ...diffs].join('\n') + cutNote(i);
    }
    case 'tool': {
      const head = `Tool ${code(i.name)}${i.status === 'failed' ? ' (failed)' : ''}`;
      const detail = i.detail.trim() === '' ? '' : `\n${fence(i.detail)}`;
      const output = i.output.trim() === '' ? '' : `\nIt gave:\n${fence(tail(i.output))}`;
      return `${head}${detail}${output}${cutNote(i)}${picturesText(i.pictures)}`;
    }
    case 'plan': {
      const steps = i.steps.map((s) => `- [${s.status === 'completed' ? 'x' : ' '}] ${s.step}${s.status === 'inProgress' ? ' *(doing)*' : ''}`);
      return [i.text.trim(), ...steps].filter((s) => s !== '').join('\n') + cutNote(i);
    }
    case 'note':
      return i.error ? `**Error:** ${i.text}` : `*Note:* ${i.text}`;
    // Said once, at the turn's end (`turnChanges`).
    case 'turnDiff':
      return '';
  }
}

function turnEnd(t: Turn): string {
  switch (t.state) {
    case 'running': return '*(Working…)*';
    case 'interrupted': return '*(Interrupted.)*';
    case 'failed': return t.error === null ? '*(Failed.)*' : `*(Failed:)*\n\n${quote(t.error)}`;
    case 'cutOff': return '*(Cut off: the connection to the agent went.)*';
    case 'done': return '';
  }
}

/** What it asks, in full: the agent's text fenced or as code. */
function askText(a: Ask): string[] {
  const why = (reason: string | null) => (reason === null || reason.trim() === '' ? [] : [`It says why: ${code(reason)}`]);
  switch (a.kind) {
    case 'command': {
      const head = a.network === null
        ? 'Run this command?'
        : `Let this command reach ${code(a.network.host)}${a.network.protocol === '' ? '' : ` (${code(a.network.protocol)})`}?`;
      return [head, ...(a.command === '' ? [] : [fence(a.command, 'sh')]), ...(a.cwd === '' ? [] : [`In ${code(a.cwd)}.`]), ...why(a.reason)];
    }
    case 'fileChange':
      return [
        a.paths.length === 0 ? 'Change files?' : 'Change these files?',
        ...(a.paths.length === 0 ? [] : [a.paths.map((p) => `- ${code(p)}`).join('\n')]),
        // Approve answers `accept`, which allows this change only.
        ...(a.root === null ? [] : [`It also asks to write anywhere in ${code(a.root)} from now on; approving allows only this change.`]),
        ...why(a.reason),
      ];
    case 'permissions':
      return ['Allow this?', (a.what.length === 0 ? ['more access'] : a.what).map((w) => `- ${code(w)}`).join('\n'), ...why(a.reason)];
    case 'tool':
      return [`Allow ${code(a.title)}?`, ...(a.detail.trim() === '' ? [] : [fence(a.detail)])];
  }
}

function waitingText(w: Waiting, agent: string, id: string | null): string {
  const how = id === null ? [] : [`Answer with ${code(`tessera approve ${id} ${w.key}`)} or ${code(`tessera deny ${id} ${w.key}`)}.`];
  return [`**${agent} is waiting on you.**`, ...askText(w.ask), ...how].join('\n\n');
}

/**
 * The conversation as Markdown. `id` is the tab's, for the answer hint; `turns` keeps only the
 * last so many (none with 0, leaving what waits).
 */
export function conversationMarkdown(c: Conversation, agent: AgentKind, opts: { id?: string; turns?: number } = {}): string {
  const name = agentTitles[agent];
  const keep = opts.turns === undefined || !Number.isFinite(opts.turns) ? c.turns.length : Math.max(0, Math.floor(opts.turns));
  const turns = keep === 0 ? [] : c.turns.slice(-keep);
  const out: string[] = [];
  const left = c.dropped + c.turns.slice(0, c.turns.length - turns.length).reduce((n, t) => n + t.items.length, 0);
  if (left > 0) out.push(`*(${String(left)} earlier items not shown.)*`);
  for (const t of turns) {
    let side: 'you' | 'agent' | null = null;
    for (const i of t.items) {
      const text = itemText(i);
      if (text === '') continue;
      const now = i.kind === 'user' ? 'you' : 'agent';
      if (now !== side) out.push(now === 'you' ? '**You**' : `**${name}**`);
      side = now;
      out.push(quote(text));
    }
    const end = turnEnd(t);
    if (end !== '') out.push(end);
    const changed = turnChanges(t);
    if (changed !== null) out.push(`*(${changesLine(changed)}.)*`);
  }
  for (const w of c.waiting) out.push(waitingText(w, name, opts.id ?? null));
  return out.length === 0 ? '*(Nothing yet.)*\n' : `${out.join('\n\n')}\n`;
}

/** The conversation as JSON, without the answers the app keeps for each request. */
export function conversationJSON(c: Conversation): unknown {
  return {
    turns: c.turns,
    waiting: c.waiting.map((w) => ({ key: w.key, turnId: w.turnId, itemId: w.itemId, ask: w.ask })),
    dropped: c.dropped,
  };
}
