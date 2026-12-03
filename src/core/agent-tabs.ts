// Agent tabs: a conversation with Codex (or agy) beside a session's panes, drawn by the app.
// What is kept of them in agent-tabs.json (not state.json, which 0.2 reads), their ids, the
// rules for when they go, and how each one joins the agents the person is told about.
//
// A tab is numbered within its session from 1, and a number is never used again there, so
// `server:~/x@codex-2` stays itself when `@codex-1` closes.

import type { AgentPane, AgentState } from './agents';
import { agentTitles, lastLine, type AgentKind, type Conversation } from './conversation';
import { asInt, asObject, asString } from './json';
import { queuedState } from './prompt-queue';
import { displayPathForName, expand } from './session-name';

export interface AgentTab {
  host: string;
  /** The session's name, as zellij has it. */
  session: string;
  kind: AgentKind;
  number: number;
  /** Codex's thread (agy's session) the tab shows. */
  threadId: string;
  /** What the tab is called: its first prompt, until then the agent's name. */
  title: string;
  /** Where the agent works: the session's folder, absolute. */
  folder: string;
}

/** A tab, as intents name it. */
export interface TabRef { host: string; session: string; number: number }

export interface AgentTabs {
  tabs: AgentTab[];
  /** The next number for each session that has had a tab, by `sessionKey`. */
  next: Record<string, number>;
}

export const noAgentTabs = (): AgentTabs => ({ tabs: [], next: {} });

const sessionKey = (host: string, session: string): string => `${host}\n${session}`;
export const tabKey = (t: TabRef): string => `${t.host}\n${t.session}\n${String(t.number)}`;
export const sameTab = (a: TabRef | null, b: TabRef | null): boolean =>
  a !== null && b !== null && a.host === b.host && a.session === b.session && a.number === b.number;

/** The version of agent-tabs.json this app writes, and the only one it reads. */
export const agentTabsVersion = 1;

/**
 * agent-tabs.json read; an entry that isn't a tab, or names one already read, is left out. null
 * when the file isn't one this app reads (another version, another shape): kept, not written over.
 */
export function parseAgentTabs(text: string): AgentTabs | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  const o = asObject(v);
  if (o?.version !== agentTabsVersion || !Array.isArray(o.tabs)) return null;
  const seen = new Set<string>();
  const tabs = o.tabs.flatMap((v): AgentTab[] => {
    const t = asObject(v);
    if (t === null) return [];
    const host = asString(t.host), session = asString(t.session), threadId = asString(t.threadId);
    const number = asInt(t.number);
    const kind = t.kind === 'codex' || t.kind === 'agy' ? t.kind : null;
    if (host === null || session === null || threadId === null || number === null || number < 1 || kind === null) return [];
    const k = tabKey({ host, session, number });
    if (seen.has(k)) return [];
    seen.add(k);
    return [{ host, session, kind, number, threadId, title: asString(t.title) ?? '', folder: asString(t.folder) ?? '' }];
  });
  const next: Record<string, number> = {};
  for (const [k, n] of Object.entries(asObject(o.next) ?? {})) {
    const i = asInt(n);
    if (i !== null && i >= 1) next[k] = i;
  }
  // A number in use is never given again, whatever the file says.
  for (const t of tabs) next[sessionKey(t.host, t.session)] = Math.max(next[sessionKey(t.host, t.session)] ?? 1, t.number + 1);
  return { tabs, next };
}

export function agentTabsText(a: AgentTabs): string {
  return `${JSON.stringify({ version: agentTabsVersion, tabs: a.tabs, next: a.next }, null, 2)}\n`;
}

/** The number a new tab in the session gets. */
export function nextNumber(a: AgentTabs, host: string, session: string): number {
  return a.next[sessionKey(host, session)] ?? 1;
}

/** `tab` added, its session's next number past it. */
export function withTab(a: AgentTabs, tab: AgentTab): AgentTabs {
  const k = sessionKey(tab.host, tab.session);
  return { tabs: [...a.tabs, tab], next: { ...a.next, [k]: Math.max(a.next[k] ?? 1, tab.number + 1) } };
}

export function withoutTab(a: AgentTabs, t: TabRef): AgentTabs {
  return { ...a, tabs: a.tabs.filter((x) => !sameTab(x, t)) };
}

/** A host removed takes its tabs, and its numbers. */
export function withoutHost(a: AgentTabs, host: string): AgentTabs {
  return {
    tabs: a.tabs.filter((t) => t.host !== host),
    next: Object.fromEntries(Object.entries(a.next).filter(([k]) => !k.startsWith(`${host}\n`))),
  };
}

/**
 * A session deleted in the app takes its tabs. Its numbers stay: a session made again with the
 * name doesn't give an old id to a new tab.
 */
export function withoutSession(a: AgentTabs, host: string, session: string): AgentTabs {
  return { ...a, tabs: a.tabs.filter((t) => t.host !== host || t.session !== session) };
}

/** At launch: tabs of hosts that are gone (removed under 0.2, after a rollback) go too, with their numbers. */
export function forHosts(a: AgentTabs, hosts: readonly string[]): AgentTabs {
  const keep = new Set(hosts);
  const kept = (k: string): boolean => keep.has(k.slice(0, k.indexOf('\n')));
  if (a.tabs.every((t) => keep.has(t.host)) && Object.keys(a.next).every(kept)) return a;
  return { tabs: a.tabs.filter((t) => keep.has(t.host)), next: Object.fromEntries(Object.entries(a.next).filter(([k]) => kept(k))) };
}

/**
 * The sessions of the host whose tabs have nowhere to show: not a row in the sidebar (neither
 * listed by the host nor a remembered folder). Their tabs go, as if the session were deleted.
 */
export function sessionsGone(a: AgentTabs, host: string, rows: ReadonlySet<string>): string[] {
  return [...new Set(a.tabs.filter((t) => t.host === host && !rows.has(t.session)).map((t) => t.session))];
}

/** A tab's id after the session's: `@codex-2`. */
export const tabSuffix = (kind: AgentKind, number: number): string => `@${kind}-${String(number)}`;

/**
 * An id split into the session's part and the tab's, from its last `@` followed by `codex-` or
 * `agy-` and a number; null when it names no tab (a folder may have `@` in it).
 */
export function splitTabId(id: string): { session: string; kind: AgentKind; number: number } | null {
  const m = /^(.*)@(codex|agy)-([1-9][0-9]{0,8})$/.exec(id);
  if (m === null) return null;
  const [, session = '', kind, n = ''] = m;
  return { session, kind: kind === 'agy' ? 'agy' : 'codex', number: Number(n) };
}

/**
 * Where a new tab's agent works: the session's folder, absolute on its host (its home for a
 * session not named after a folder). Null while the host's home isn't known.
 */
export function tabFolder(session: string, home: string): string | null {
  if (home === '') return null;
  return expand(displayPathForName(session) ?? '~', home);
}

/**
 * What the sidebar shows of a tab, apart from attention's state: it changes when this does.
 * `going`: a queued prompt is on its way; `stuck`: why Start Again is offered.
 */
export function tabSummary(tab: AgentTab, c: Conversation, going = false, stuck: string | null = null): string {
  const state = queuedState(c, going);
  // Not what it says while it works: that changes with every word.
  return JSON.stringify([tab.title, state, state === 'working' ? '' : lastLine(c), stuck]);
}

/** The most characters of a first prompt a title keeps. */
const titleLength = 60;

/** A tab's title from its first prompt: the first line that says something. */
export function titleFrom(prompt: string): string {
  const line = prompt.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  if (line.length <= titleLength) return line;
  // Not half a character.
  const cut = line.slice(0, titleLength - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

/** What a tab's line is called: "Codex conversation", so it isn't read as Codex's own pane. */
export const tabLineTitle = (kind: AgentKind): string => `${agentTitles[kind]} conversation`;

// MARK: Attention
//
// The agents the person is told about (attention.ts) are panes. A tab joins them as one with a
// pane id below zero, -number, so the badge, ⌘J, the notifications and "looked at" work for
// tabs as they do for panes; nothing about one is sent to zellij.

export const isTabPane = (paneID: number): boolean => paneID < 0;
export const tabNumberOf = (paneID: number): number => -paneID;

/** A host's agents with its tabs among them, by session. */
export function withTabPanes(agents: ReadonlyMap<string, readonly AgentPane[]>, tabs: readonly AgentPane[]): ReadonlyMap<string, readonly AgentPane[]> {
  if (tabs.length === 0) return agents;
  const m = new Map(agents);
  for (const t of tabs) m.set(t.session, [...(m.get(t.session) ?? []), t]);
  return m;
}

/** A tab is on screen with the app in front, its session selected, and the tab shown in it. */
export function tabOnScreen(o: { active: boolean; windowShown: boolean; selected: boolean; shownTab: number | null }, a: AgentPane): boolean {
  return o.active && o.windowShown && o.selected && o.shownTab === tabNumberOf(a.paneID);
}

/**
 * A tab as attention sees it: needing you while it asks, done after a turn, failed when cut
 * off; working while a prompt of its queue is on its way (`going`), so a turn with more queued
 * isn't finished news.
 */
export function tabPane(tab: AgentTab, c: Conversation, going = false): AgentPane {
  const state: AgentState = queuedState(c, going);
  return {
    session: tab.session, paneID: -tab.number, tabID: -tab.number, tabPosition: -1, tabName: tab.title,
    agent: tab.kind, state, message: lastLine(c), kind: state === 'needsYou' ? 'permission' : null,
    // Not zellij's: nothing has looked at it yet, and nothing at launch is news.
    seen: false, focused: false, cwd: tab.folder, changedAt: null, attentionNews: false,
    topic: null, label: tab.title,
  };
}
