// The sidebar (0.2's Sidebar.swift), built for reading at a glance:
// - One column on the left carries all state (an agent working, needing you, finished, failed;
//   a folder not running), so scanning it down answers "where is something happening".
// - A session reads as its folder's name, and under it what its agents are doing. The selected
//   session lists each agent; the others say it in one line.
// - Hosts are quiet section labels; their actions show on hover.
// - Agents waiting on you, across every host, sit on top while there are any; then Favourites.

import { useEffect, useState } from 'react';
import { stateRank, type AgentState } from '../core/agents';
import type { AgentRow, HostRow, SessionRow, Snapshot } from '../core/api';
import type { ContextMenu } from '../core/app-page';
import { elapsed, inboxHeadline, inboxPlace, leaf, parent, sharedLeaves, snapshotOrder, stateLabel, statusLabel, title } from '../core/sidebar';
import { refKey, sameRef } from '../core/store-rules';
import type { Page } from './bridge';
import { Close, Ellipsis, Lock, Plus, Server, Warning } from './icons';

/** The time, every 30 s: "4m" ago stays right. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); }, 30_000);
    return () => { clearInterval(t); };
  }, []);
  return now;
}

/** A menu below a button, in the window's coordinates (the page fills the window). */
function menuAt(page: Page, menu: ContextMenu, el: HTMLElement): void {
  const r = el.getBoundingClientRect();
  page.request({ kind: 'menu', menu, at: { x: r.left, y: r.bottom + 2 } });
}

/** A right-click: the menu at the pointer. */
const onMenu = (page: Page, menu: ContextMenu) => (e: React.MouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
  page.request({ kind: 'menu', menu });
};

/** A click in the sidebar acts, then gives focus back to the terminal. */
function act(page: Page, f: () => void): void {
  f();
  page.request({ kind: 'restoreFocus' });
}

export function SidebarBody({ s, page }: { s: Snapshot; page: Page }): React.JSX.Element {
  const now = useNow();
  if (s.hosts.length === 0) {
    return (
      <div className="sidebar-body empty">
        <Server className="quiet-icon" />
        <div className="empty-title">No hosts yet</div>
        <div className="empty-detail">Add this Mac, or an ssh host<br />that has zellij installed.</div>
        <button type="button" className="primary small" onClick={() => { page.send({ kind: 'sheet', sheet: 'addHost' }); }}>Add Host…</button>
      </div>
    );
  }
  const order = snapshotOrder(s);
  const hint = (r: SessionRow): number | null => {
    if (!s.hints) return null;
    const n = order.findIndex((x) => sameRef(x, r.ref));
    return n >= 0 && n < 9 ? n + 1 : null;
  };
  const favs = s.favourites.flatMap((f) => {
    const h = s.hosts.find((x) => x.id === f.host);
    const r = h?.sessions.find((x) => x.ref.name === f.name);
    return h === undefined || r === undefined ? [] : [{ h, r }];
  });
  return (
    <div className="sidebar-body">
      <Inbox s={s} page={page} now={now} />
      {favs.length > 0 && (
        <section className="section" aria-label="Favourites">
          <SectionLabel text="Favourites" />
          {favs.map(({ h, r }) => (
            <SessionBlock key={refKey(r.ref)} s={s} page={page} host={h} row={r} now={now} hint={hint(r)}
              showParent={false} hostName={h.name} />
          ))}
        </section>
      )}
      {s.hosts.map((h) => <HostSection key={h.id} s={s} page={page} host={h} now={now} hint={hint} />)}
    </div>
  );
}

function SectionLabel({ text, count }: { text: string; count?: number }): React.JSX.Element {
  return (
    <div className="section-label">
      <span>{text}</span>
      {count !== undefined && <span className="count">{count}</span>}
    </div>
  );
}

const stateClass = (st: AgentState): string => `state-${st}`;

/** The agent's state as a small symbol: a turning arc while it works. */
export function AgentGlyph({ state }: { state: AgentState }): React.JSX.Element {
  const c = `glyph ${stateClass(state)}`;
  switch (state) {
    case 'working':
      return <svg className={`${c} turning`} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M10.5 6A4.5 4.5 0 1 1 6 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
    case 'idle':
      return <svg className={c} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="2.25" fill="currentColor" opacity="0.8" /></svg>;
    default: {
      const mark = state === 'needsYou' ? <path d="M6 3.2v3.4M6 8.6v.01" /> : state === 'failed' ? <path d="m4.1 4.1 3.8 3.8M7.9 4.1 4.1 7.9" /> : <path d="m3.6 6.2 1.7 1.7 3.2-3.4" />;
      return (
        <svg className={c} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="5.5" fill="currentColor" />
          <g fill="none" stroke="var(--sidebar)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{mark}</g>
        </svg>
      );
    }
  }
}

function Elapsed({ since, now }: { since: number | null; now: number }): React.JSX.Element | null {
  return since === null ? null : <span className="elapsed">{elapsed(now - since)}</span>;
}

// MARK: Waiting on you

function Inbox({ s, page, now }: { s: Snapshot; page: Page; now: number }): React.JSX.Element | null {
  const rows = s.waiting.flatMap((w) => {
    const h = s.hosts.find((x) => x.id === w.host);
    const r = h?.sessions.find((x) => x.ref.name === w.session);
    const a = r?.agents.find((x) => x.paneID === w.paneID);
    return h === undefined || r === undefined || a === undefined ? [] : [{ h, r, a }];
  });
  if (rows.length === 0) return null;
  return (
    <section className="inbox" aria-label="Waiting on you">
      <div className="inbox-head">
        <SectionLabel text="Waiting on you" count={rows.length} />
        <span className="key-hint" title="⌘J goes to the next one; ⌥⌘J clears the finished ones">⌘J</span>
      </div>
      {rows.map(({ h, r, a }) => <InboxRow key={`${h.id}:${String(a.paneID)}:${r.ref.name}`} page={page} host={h} row={r} agent={a} now={now} />)}
    </section>
  );
}

function InboxRow({ page, host, row, agent: a, now }: { page: Page; host: HostRow; row: SessionRow; agent: AgentRow; now: number }): React.JSX.Element {
  const focus = () => { act(page, () => { page.send({ kind: 'focusAgent', host: host.id, session: row.ref.name, paneID: a.paneID }); }); };
  return (
    <div className={`inbox-row ${stateClass(a.state)}`} role="button" tabIndex={-1} aria-label={inboxHeadline(a.title, a.state)}
      onClick={focus} onContextMenu={onMenu(page, { kind: 'agent', host: host.id, session: row.ref.name, paneID: a.paneID, where: 'inbox' })}>
      <AgentGlyph state={a.state} />
      <div className="inbox-text">
        <div className="inbox-line">
          <span className="inbox-headline">{inboxHeadline(a.title, a.state)}</span>
          <span className="spacer" />
          {a.state !== 'needsYou' && (
            <button type="button" className="dismiss" title="Dismiss"
              onClick={(e) => { e.stopPropagation(); page.send({ kind: 'markSeen', host: host.id, session: row.ref.name, paneID: a.paneID }); }}>
              <Close />
            </button>
          )}
          <span className={a.state !== 'needsYou' ? 'elapsed-slot hides' : 'elapsed-slot'}><Elapsed since={a.since} now={now} /></span>
        </div>
        <div className="inbox-place">{inboxPlace(a.topic, row.ref.name, row.item.displayPath, host.name)}</div>
        {(a.state === 'needsYou' || a.state === 'failed') && a.message !== '' && <div className="inbox-message">{a.message}</div>}
      </div>
    </div>
  );
}

// MARK: Hosts and sessions

function HostSection({ s, page, host, now, hint }: {
  s: Snapshot; page: Page; host: HostRow; now: number; hint: (r: SessionRow) => number | null;
}): React.JSX.Element {
  const rows = host.sessions.filter((r) => !r.favourite);
  const shared = sharedLeaves(rows.map((r) => r.item));
  const ready = host.state.kind === 'ready';
  const newSession = () => { page.send({ kind: 'sheet', sheet: 'newSession', host: host.id }); };
  return (
    <section className="section host" aria-label={host.name}>
      <div className="host-head" onContextMenu={onMenu(page, { kind: 'host', host: host.id })}>
        <SectionLabel text={host.name} />
        <HostStatus host={host} />
        <span className="spacer" />
        <span className="host-actions">
          <button type="button" className="icon-button" disabled={!ready} title={`New session on ${host.name} (⌘N)`} onClick={newSession}><Plus size={12} /></button>
          <button type="button" className="icon-button" title="Host actions" aria-label={`${host.name} actions`}
            onClick={(e) => { menuAt(page, { kind: 'host', host: host.id }, e.currentTarget); }}><Ellipsis size={13} /></button>
        </span>
      </div>
      {rows.map((r) => (
        <SessionBlock key={r.ref.name} s={s} page={page} host={host} row={r} now={now} hint={hint(r)}
          showParent={shared.has(leaf(title(r.item)))} hostName={null} />
      ))}
      {rows.length === 0 && ready && (
        <button type="button" className="start-link" onClick={newSession}>Start a session…</button>
      )}
    </section>
  );
}

function HostStatus({ host }: { host: HostRow }): React.JSX.Element | null {
  if (host.installing !== null) return <span className="mini-spinner" title={`Installing ${host.installing}…`} />;
  switch (host.state.kind) {
    case 'connecting': return <span className="mini-spinner" title={`${host.state.step}…`} />;
    case 'failed': return <span className="host-warning" title={host.state.message}><Warning size={10} /></span>;
    default: return null;
  }
}

/** The most urgent of a session's agents, the first of equals. */
export function topAgent(agents: readonly AgentRow[]): AgentRow | null {
  let top: AgentRow | null = null;
  for (const a of agents) if (top === null || stateRank[a.state] < stateRank[top.state]) top = a;
  return top;
}

function SessionBlock({ s, page, host, row, now, hint, showParent, hostName }: {
  s: Snapshot; page: Page; host: HostRow; row: SessionRow; now: number; hint: number | null; showParent: boolean;
  /** In Favourites: the host's name beside it. */
  hostName: string | null;
}): React.JSX.Element {
  const { item } = row;
  const selected = sameRef(s.selection, row.ref);
  const agents = item.status === 'running' ? row.agents : [];
  const top = topAgent(agents);
  const t = title(item);
  const help = [`${t} — ${host.name}`, statusLabel[item.status],
    ...agents.map((a) => `${a.title}${a.label === '' ? '' : ` · ${a.label}`}: ${stateLabel[a.state]}`)].join('\n');
  return (
    <div className={`session${selected ? ' selected' : ''}`} role="button" tabIndex={-1} aria-label={leaf(t)} aria-current={selected}
      title={help} onClick={() => { act(page, () => { page.send({ kind: 'select', ref: row.ref }); }); }}
      onContextMenu={onMenu(page, { kind: 'session', ref: row.ref })}>
      <div className="name-line">
        <span className="state-column">
          {!selected && top !== null && top.state !== 'idle' ? <AgentGlyph state={top.state} />
            : item.status !== 'running' ? <span className={`session-mark ${item.status}`} /> : null}
        </span>
        <span className={`session-name${item.status === 'running' ? '' : ' off'}`}>{leaf(t)}</span>
        {showParent && parent(t) !== null && <span className="session-parent">{`  ${parent(t) ?? ''}`}</span>}
        {hostName !== null && <span className="session-parent">{`  ${hostName}`}</span>}
        <span className="spacer" />
        {hint !== null && <span className="number-hint">{`⌘${String(hint)}`}</span>}
        {row.refused && <span className="lock" title="Web sharing is off for this session, so it can't be shown here"><Lock /></span>}
        {item.status === 'exited' && <span className="ended">ended</span>}
        {item.status === 'running' && (
          <button type="button" className="icon-button row-plus" title="New agent tab in this folder" aria-label="New agent tab"
            onClick={(e) => { e.stopPropagation(); menuAt(page, { kind: 'agentTab', ref: row.ref }, e.currentTarget); }}><Plus size={11} /></button>
        )}
      </div>
      {selected
        ? agents.map((a) => <AgentLine key={a.paneID} page={page} host={host} row={row} agent={a} now={now} />)
        : top !== null && (
          <div className="summary-line">
            <span className="state-column" />
            <span className={`summary ${stateClass(top.state)}`}>
              <b>{top.title}</b>{top.label === '' ? '' : ` · ${top.label}`}
            </span>
            {agents.length > 1 && <span className="others">{` +${String(agents.length - 1)}`}</span>}
            <span className="spacer" />
            {top.state !== 'idle' && <Elapsed since={top.since} now={now} />}
          </div>
        )}
    </div>
  );
}

/** One agent of the selected session. The one whose tab is on screen reads brighter. */
function AgentLine({ page, host, row, agent: a, now }: { page: Page; host: HostRow; row: SessionRow; agent: AgentRow; now: number }): React.JSX.Element {
  const help = [a.topic, a.message === '' ? null : a.message, `tab “${a.tabName}”`].filter((x): x is string => x !== null).join('\n');
  return (
    <div className={`agent-line${a.shown ? ' shown' : ''}`} role="button" tabIndex={-1} aria-label={`${a.title}${a.label === '' ? '' : ` · ${a.label}`}`} title={help}
      onClick={(e) => { e.stopPropagation(); act(page, () => { page.send({ kind: 'focusAgent', host: host.id, session: row.ref.name, paneID: a.paneID }); }); }}
      onContextMenu={onMenu(page, { kind: 'agent', host: host.id, session: row.ref.name, paneID: a.paneID, where: 'line' })}>
      <span className="state-column"><AgentGlyph state={a.state} /></span>
      <span className="agent-title">{a.title}</span>
      {a.label !== '' && <span className="agent-label">{` · ${a.label}`}</span>}
      <span className="spacer" />
      {a.state !== 'idle' && (
        <>
          <span className={`agent-state ${stateClass(a.state)}`}>{stateLabel[a.state]}</span>
          <Elapsed since={a.since} now={now} />
        </>
      )}
    </div>
  );
}
