// Panes running a coding agent (Claude Code, Codex, Antigravity, …), as zellij reports them.
//
// zellij 0.46 tracks what every pane needs ("attention"): agents tell it with OSC 7501
// (working / blocked / done / error) without any setup, and desktop notifications
// (OSC 9/777/99) or a bell count as "needs you". `zellij action list-panes --json --all` returns
// that per pane, with the tab it is in.
import { waitForClient } from './host-scripts';
import { asBool, asInt, asNumber, asObject, asObjects, asString, parseJSON, type JSONObject } from './json';
import { displayPathForName } from './session-name';
import { shq } from './shell';
import { hasPrefix, indexOfCharacter, isLetter, isNumber, lowercased, same, splitWhere, trimWhitespace, graphemes } from './text';

export type AgentState = 'needsYou' | 'failed' | 'done' | 'working' | 'idle';

/** Most urgent first. */
export const stateRank: Readonly<Record<AgentState, number>> = { needsYou: 0, failed: 1, done: 2, working: 3, idle: 4 };

export interface AgentPane {
  session: string;
  paneID: number;
  tabID: number;
  tabPosition: number;
  tabName: string;
  /** Short program name: "claude", "codex", "agy", … */
  agent: string;
  state: AgentState;
  /** What the agent last said: "Allow Bash?", "Running tests", … */
  message: string;
  /** "permission", "question" or "auth" when it is blocked. */
  kind: string | null;
  /** zellij's own "the person has looked at this pane since it changed". */
  seen: boolean;
  /**
   * Its needs-you is one that being looked at answers (a notice or the bell, in a hold
   * session): marked seen when on screen or clicked, as a finish is. Absent for zellij's, whose
   * own terminal clears them, and whose mark-seen would also hide a blocked agent's.
   */
  seenAnswers?: boolean;
  focused: boolean;
  cwd: string | null;
  /** When zellij last saw its state change, in ms since 1970 (null when it doesn't say). */
  changedAt: number | null;
  /**
   * Whether zellij's attention itself still calls it news (needs you, done, failed). A "done"
   * read only from the agent's last report (`program_status`) stays so for good, even after
   * zellij counts it handled and goes back to idle.
   */
  attentionNews: boolean;
  /**
   * What the agent's own pane title says about its work: "Fix sidebar rows" from Claude Code's
   * "✳ Fix sidebar rows". null while the title only names the agent, a folder or the tab (an
   * agent that was just opened, with no prompt yet).
   */
  topic: string | null;
  /**
   * What the app shows after the agent's name: its topic, else its tab's name when that says
   * more than the agent's name, else nothing. Agents of a session that would still read the
   * same are numbered ("work · 1", "work · 2", or just "1", "2").
   */
  label: string;
}

export const paneKey = (p: Pick<AgentPane, 'session' | 'paneID'>): string => `${p.session}\n${String(p.paneID)}`;

/**
 * Program names (as agents report them in OSC 7501 `app=`, or as found in a pane title or
 * command) and how to show them.
 */
const known: readonly { match: string; name: string; title: string }[] = [
  { match: 'claude', name: 'claude', title: 'Claude' },
  { match: 'codex', name: 'codex', title: 'Codex' },
  { match: 'antigravity', name: 'agy', title: 'Antigravity' },
  { match: 'agy', name: 'agy', title: 'Antigravity' },
  { match: 'gemini', name: 'gemini', title: 'Gemini' },
  { match: 'opencode', name: 'opencode', title: 'OpenCode' },
  { match: 'copilot', name: 'copilot', title: 'Copilot' },
  { match: 'crush', name: 'crush', title: 'Crush' },
  { match: 'goose', name: 'goose', title: 'goose' },
  { match: 'qwen', name: 'qwen', title: 'Qwen Code' },
  { match: 'droid', name: 'droid', title: 'Droid' },
  { match: 'amp', name: 'amp', title: 'Amp' },
  { match: 'kiro', name: 'kiro', title: 'Kiro' },
  { match: 'cursor-agent', name: 'cursor-agent', title: 'Cursor' },
  { match: 'aider', name: 'aider', title: 'Aider' },
];

/** The agents the app offers to start in a new tab. */
export const launchable: readonly { command: string; title: string }[] = [
  { command: 'claude', title: 'Claude Code' }, { command: 'codex', title: 'Codex' }, { command: 'agy', title: 'Antigravity' },
];

/** "Claude", "Codex", "Antigravity", or the program name as given. */
export function agentTitle(agent: string): string {
  return known.find((k) => same(k.name, agent))?.title ?? agent;
}

const wordChar = (c: string): boolean => isLetter(c) || isNumber(c) || c === '-';

/** The agent a word names (an `app=` value, a command, a pane title), if any. */
export function agentIn(text: string): string | null {
  for (const w of splitWhere(lowercased(text), (c) => !wordChar(c))) {
    const k = known.find((k) => same(w, k.match) || hasPrefix(w, `${k.match}-`));
    if (k) return k.name;
  }
  return null;
}

/** A command pane's program: "claude --resume" or "/usr/bin/codex". */
export function agentInCommand(command: string): string | null {
  const first = splitWhere(command, (c) => c === ' ')[0];
  if (first === undefined) return null;
  const program = lowercased(splitWhere(first, (c) => c === '/').at(-1) ?? first);
  return known.find((k) => same(program, k.match))?.name ?? null;
}

/**
 * A title the agent set for its pane ("✳ Claude Code", "⠐ Codex"): its first word. Shell titles
 * ("me@host:~/code/claude-notes") never count.
 */
export function agentInTitle(title: string): string | null {
  if (title.includes('/') || title.includes('@')) return null;
  const cs = graphemes(lowercased(title));
  let i = 0;
  while (i < cs.length && !isLetter(cs[i] ?? '')) i++;
  let word = '';
  for (; i < cs.length; i++) {
    const c = cs[i] ?? '';
    if (!(isLetter(c) || c === '-')) break;
    word += c;
  }
  return known.find((k) => same(word, k.match))?.name ?? null;
}

const generic = new Set(['code', 'cli', 'openai', 'google', 'agent', 'ai']);

/**
 * What an agent's pane title says beyond the agent's name, or null. Agents put a status glyph
 * in front ("✳", "⠐"), which is dropped. null for a shell's title or a path, the agent's own
 * name ("Claude Code", "OpenAI Codex", "agy"), a command line that starts with it ("claude
 * --resume"), the tab's name, or one of `folders` (Codex shows its folder's name until it has
 * a task).
 */
export function topicInTitle(title: string, _agent: string, tabName: string, folders: readonly string[]): string | null {
  const raw = trimWhitespace(title);
  if (raw.includes('@') || raw.includes('/')) return null;
  const cs = graphemes(raw);
  let i = 0;
  while (i < cs.length && !(isLetter(cs[i] ?? '') || isNumber(cs[i] ?? ''))) i++;
  const text = trimWhitespace(cs.slice(i).join(''));
  if (text === '' || agentInCommand(text) !== null) return null;
  const lower = lowercased(text);
  if (same(lower, lowercased(tabName)) || folders.some((f) => same(lowercased(f), lower))) return null;
  const words = splitWhere(lower, (c) => !wordChar(c));
  const rest = words.filter((w) => !generic.has(w.normalize('NFC')) && agentIn(w) === null);
  return rest.length === 0 ? null : text;
}

// As 0.2's regular expression reads it: \d is any decimal digit.
const unnamedTab = /^Tab #\p{Nd}+$/u;

/**
 * A tab's name when it tells something, else "": not zellij's "Tab #3" for a tab nobody named
 * (its bar shows the pane's title instead), a shell's title, or the agent's own name (New Agent
 * Tab names the tab after the command).
 */
export function tabLabel(tabName: string, agent: string): string {
  if (unnamedTab.test(tabName)) return '';
  return topicInTitle(tabName, agent, '', []) ?? '';
}

/** Sets each pane's `label` (see `AgentPane.label`). `panes` are one session's, in order. */
export function labeled(panes: readonly AgentPane[]): AgentPane[] {
  const out = panes.map((p) => ({ ...p, label: p.topic ?? tabLabel(p.tabName, p.agent) }));
  const groups = Map.groupBy(out.keys(), (i) => `${out[i]?.agent ?? ''}\n${out[i]?.label ?? ''}`.normalize('NFC'));
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.forEach((i, n) => {
      const p = out[i];
      if (p) p.label = p.label === '' ? String(n + 1) : `${p.label} · ${String(n + 1)}`;
    });
  }
  return out;
}

/**
 * Script that prints, for each session, a line "\u1eNAME", the JSON of `list-panes --json
 * --all`, a line "\u1f" and the JSON of `list-tabs --json --state` (which tabs clients are
 * looking at). Nothing where those fail (zellij older than 0.46).
 */
export function listPanesScript(z: string, sessions: readonly string[]): string {
  let s = `Z=${shq(z)}\n`;
  for (const name of sessions) {
    s += `printf '\\036%s\\n' ${shq(name)}; "$Z" --session ${shq(name)} action list-panes --json --all 2>/dev/null\n`;
    s += `printf '\\037\\n'; "$Z" --session ${shq(name)} action list-tabs --json --state 2>/dev/null\n`;
  }
  return `${s}true\n`;
}

/** Splits `listPanesScript` output into its sessions' parts. */
export function splitSessions(output: string): { session: string; json: string; tabs: string }[] {
  const parts: { session: string; json: string; tabs: string }[] = [];
  for (const chunk of output.split('\u001e')) {
    if (chunk === '') continue;
    const nl = indexOfCharacter(chunk, '\n');
    if (nl < 0) continue;
    const body = chunk.slice(nl + 1);
    const us = body.indexOf('\u001f');
    parts.push(us < 0
      ? { session: chunk.slice(0, nl), json: body, tabs: '' }
      : { session: chunk.slice(0, nl), json: body.slice(0, us), tabs: body.slice(us + 1) });
  }
  return parts;
}

/** The JSON array from its first "[" on: anything printed before it (a tab id, a warning) is skipped. */
function arrayFrom(text: string): unknown {
  const start = text.indexOf('[');
  return start < 0 ? undefined : parseJSON(text.slice(start));
}

/**
 * The tabs some client is looking at, from `list-tabs --json --state` (their
 * `other_focused_clients`); null when that isn't the JSON (an older zellij).
 */
export function watchedTabs(json: string): Set<number> | null {
  const tabs = asObjects(arrayFrom(json));
  if (!tabs) return null;
  const out = new Set<number>();
  for (const t of tabs) {
    const id = asInt(t.tab_id), clients = t.other_focused_clients;
    if (id !== null && Array.isArray(clients) && clients.length > 0) out.add(id);
  }
  return out;
}

function lastPathComponent(path: string | null): string | null {
  return path === null ? null : (splitWhere(path, (c) => c === '/').at(-1) ?? null);
}

/** The agent panes in one session's `list-panes --json --all` output; null when it isn't that JSON. */
export function parsePanes(session: string, json: string): AgentPane[] | null {
  const panes = asObjects(parseJSON(json));
  if (!panes) return null;
  const found: AgentPane[] = [];
  for (const p of panes) {
    if (asBool(p.is_plugin) === true) continue;
    const id = asInt(p.id);
    if (id === null) continue;
    const attention = asObject(p.attention) ?? {};
    const detail = asObject(attention.detail) ?? {};
    const programs = asObjects(p.program_status) ?? [];
    // Swift's max(by:): the first of the latest.
    let latest: JSONObject | null = null;
    for (const q of programs) {
      if (latest === null || (asNumber(latest.updated_ms) ?? 0) < (asNumber(q.updated_ms) ?? 0)) latest = q;
    }

    // Which agent: what it says it is, else its command or pane title.
    const app = asString(latest?.app) ?? asString(detail.app);
    const command = asString(p.terminal_command);
    const title = asString(p.title) ?? '';
    const agent = (app === null ? null : agentIn(app) ?? (app === '' ? null : lowercased(app)))
      ?? (command === null ? null : agentInCommand(command)) ?? agentInTitle(title);
    if (agent === null) continue;

    const status = lowercased(asString(attention.status) ?? '');
    const reported: Record<string, AgentState> = { working: 'working', blocked: 'needsYou', done: 'done', error: 'failed' };
    const fromZellij: Record<string, AgentState> = { needsyou: 'needsYou', failed: 'failed', done: 'done', working: 'working' };
    const state = fromZellij[status] ?? reported[lowercased(asString(latest?.state) ?? '')] ?? 'idle';
    const body = asString(detail.body) ?? asString(latest?.msg) ?? '';
    const text = asString(attention.text) ?? '';
    const kindRaw = asString(detail.kind) ?? asString(latest?.kind);
    const cwd = asString(asObject(asObject(p.command_state)?.cwd)?.path);
    const tabName = asString(p.tab_name) ?? '';
    const folders = [lastPathComponent(cwd), lastPathComponent(displayPathForName(session))].filter((f) => f !== null);
    const changed = asNumber(attention.changed_ms);
    const topic = topicInTitle(title, agent, tabName, folders);
    found.push({
      session, paneID: id,
      tabID: asInt(p.tab_id) ?? 0, tabPosition: asInt(p.tab_position) ?? 0,
      tabName, agent, state,
      message: body === '' ? text : body,
      kind: kindRaw === null ? null : lowercased(kindRaw),
      seen: asBool(attention.seen) ?? false,
      focused: asBool(p.is_focused) ?? false,
      cwd,
      changedAt: changed !== null && changed > 0 ? changed : null,
      attentionNews: ['needsyou', 'done', 'failed'].includes(status),
      topic,
      label: topic ?? tabName,
    });
  }
  found.sort((a, b) => a.tabPosition - b.tabPosition || a.paneID - b.paneID);
  return labeled(found);
}

/** Shows a tab and a pane in it to the session's terminal, once one is attached, and clears its "new" state. */
export function focusScript(z: string, session: string, tabID: number, paneID: number): string {
  const s = `${shq(z)} --session ${shq(session)} action`;
  return `${waitForClient(z, session)}${s} go-to-tab-by-id ${String(tabID)} 2>&1
${s} focus-pane-id terminal_${String(paneID)} 2>&1
${s} mark-pane-seen --pane-id terminal_${String(paneID)} >/dev/null 2>&1
true`;
}

export function markSeenScript(z: string, session: string, paneID: number): string {
  return `${shq(z)} --session ${shq(session)} action mark-pane-seen --pane-id terminal_${String(paneID)} >/dev/null 2>&1; true`;
}

/**
 * Opens a new tab named after the agent in `folder` (if given) and prints the session's panes,
 * so the caller can find the new tab's shell and start the agent in it (a shell, so the agent
 * gets the user's PATH and comes back to a prompt when it exits).
 */
export function newTabScript(z: string, session: string, name: string, folder: string | null): string {
  const s = `${shq(z)} --session ${shq(session)} action`;
  // `--name=`: `--name -n.txt` is refused as a missing value.
  const cwd = folder === null ? '' : ` --cwd=${shq(folder)}`;
  // The panes before as well as after: the new tab is the one whose id wasn't there before. 0.2
  // took the newest tab of the name, which is an older one when the new tab isn't listed yet.
  // zellij 0.46 prints the new tab's id; only the pane lists may reach stdout.
  return `before=$(${s} list-panes --json --all 2>/dev/null)
out=$(${s} new-tab --name=${shq(name)}${cwd} 2>&1) || { printf '%s\\n' "$out" >&2; exit 3; }
sleep 0.4
printf '%s\\n${afterNewTab}\\n' "$before"
${s} list-panes --json --all 2>/dev/null`;
}

const afterNewTab = '__ZM__NEW_TAB__';

/** newTabScript's output: the panes before the tab was opened, and after. */
export function newTabOutput(out: string): { before: string; after: string } {
  const mark = `\n${afterNewTab}\n`;
  const at = out.indexOf(mark);
  return at < 0 ? { before: '', after: out } : { before: out.slice(0, at), after: out.slice(at + mark.length) };
}

/** The shell pane of the tab called `name` that is in `after` and wasn't in `before`. */
export function newShellPane(name: string, before: string, after: string): number | null {
  const old = new Set((asObjects(arrayFrom(before)) ?? []).map((p) => asInt(p.tab_id)));
  const candidates = (asObjects(arrayFrom(after)) ?? []).filter((p) => {
    const tab = asString(p.tab_name);
    const id = asInt(p.tab_id);
    return asBool(p.is_plugin) !== true && tab !== null && same(tab, name) && id !== null && !old.has(id);
  });
  const tabs = candidates.map((p) => asInt(p.tab_id) ?? -1);
  if (tabs.length === 0) return null;
  const newest = Math.max(...tabs);
  const ids = candidates.filter((p) => asInt(p.tab_id) === newest).map((p) => asInt(p.id)).filter((i) => i !== null);
  return ids.length === 0 ? null : Math.min(...ids);
}

/** The shell pane of the newest tab called `name`, from `list-panes --json --all`. */
export function newestShellPane(name: string, json: string): number | null {
  const panes = asObjects(arrayFrom(json));
  if (!panes) return null;
  const candidates = panes.filter((p) => {
    const tab = asString(p.tab_name);
    return asBool(p.is_plugin) !== true && tab !== null && same(tab, name);
  });
  const tabs = candidates.map((p) => asInt(p.tab_id)).filter((t) => t !== null);
  // Swift compares optionals: with no tab ids at all, every candidate is in "the newest tab".
  const newest = tabs.length === 0 ? null : Math.max(...tabs);
  const ids = candidates.filter((p) => asInt(p.tab_id) === newest).map((p) => asInt(p.id)).filter((i) => i !== null);
  return ids.length === 0 ? null : Math.min(...ids);
}

export function typeScript(z: string, session: string, paneID: number, text: string): string {
  return `${shq(z)} --session ${shq(session)} action write-chars --pane-id terminal_${String(paneID)} ${shq(text)} 2>&1`;
}
