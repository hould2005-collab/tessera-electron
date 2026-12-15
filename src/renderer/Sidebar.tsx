// The sidebar (0.2's Sidebar.swift), built for reading at a glance:
// - One column on the left carries all state (an agent working, needing you, finished, failed;
//   a folder not running), so scanning it down answers "where is something happening".
// - A session reads as its folder's name, and under it what its agents are doing. The selected
//   session lists each agent; the others say it in one line.
// - Hosts are quiet section labels; their actions show on hover.
// - Agents waiting on you, across every host, sit on top while there are any; then Favourites.
// - Sessions are dragged within Favourites, into it, or within their host; hosts by their
//   headers. What a drop does is `dropIntents`'s; a line shows where it would land.

import { useEffect, useState } from 'react';
import { stateRank, type AgentState } from '../core/agents';
import type { AgentRow, HostRow, SessionRow, Snapshot } from '../core/api';
import type { ContextMenu } from '../core/app-page';
import { isTabPane } from '../core/agent-tabs';
import { dropIntents, elapsed, inboxHeadline, inboxPlace, insertionIndex, leaf, lineHelp, lineLabel, lineName, parent, sessionAgents, sessionClick, sharedLeaves, snapshotOrder, startedByHelp, startedByTag, stateLabel, statusLabel, title, type DropPlace, type Dragged } from '../core/sidebar';
import { refKey, sameRef } from '../core/store-rules';
import type { Page } from './bridge';
import { Chat, Close, Ellipsis, Lock, Plus, Server, Warning } from './icons';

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

// MARK: Dragging

/**
 * A row's drag carries only this, with no data: a terminal's page takes only files, and a drag
 * from elsewhere (a file from Finder) isn't taken for a row.
 */
const dragType = 'application/x-tessera-row';
const ours = (e: React.DragEvent): boolean => e.dataTransfer.types.includes(dragType);

interface Drag {
  dragged: Dragged | null;
  place: DropPlace | null;
  start: (d: Dragged) => (e: React.DragEvent) => void;
  end: () => void;
  /** Over no list: no line. */
  away: () => void;
  /** Handlers for a list the drag can land in; `at` names the place a pointer is over. */
  target: (at: (e: React.DragEvent) => DropPlace | null) => { onDragOver: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void };
}

function useDrag(s: Snapshot, page: Page): Drag {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [place, setPlace] = useState<DropPlace | null>(null);
  const end = () => { setDragged(null); setPlace(null); };
  // dragend doesn't reach the page when the row went meanwhile (its session deleted). No mouse
  // moves come during a drag, so the first one after it ends it.
  useEffect(() => {
    if (dragged === null) return;
    const over = () => { setDragged(null); setPlace(null); };
    window.addEventListener('mousemove', over);
    return () => { window.removeEventListener('mousemove', over); };
  }, [dragged]);
  return {
    dragged, place, end,
    away: () => { if (place !== null) setPlace(null); },
    start: (d) => (e) => {
      e.stopPropagation();
      e.dataTransfer.setData(dragType, '');
      e.dataTransfer.effectAllowed = 'move';
      // After dragstart: Favourites coming up moves the row, and Chromium may end a drag whose
      // row moves while it starts.
      setTimeout(() => { setDragged(d); }, 0);
    },
    target: (at) => {
      const where = (e: React.DragEvent): DropPlace | null => {
        if (dragged === null) return null;
        const p = at(e);
        return p !== null && dropIntents(dragged, p, s).length > 0 ? p : null;
      };
      return {
        onDragOver: (e) => {
          if (dragged === null || !ours(e)) return;
          e.stopPropagation();
          const p = where(e);
          // A place it can't go, or where it already is: no line, and the drop is refused.
          if (p !== null) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
          if (JSON.stringify(p) !== JSON.stringify(place)) setPlace(p);
        },
        onDrop: (e) => {
          if (!ours(e)) return;
          e.preventDefault();
          e.stopPropagation();
          const p = where(e);
          // One drop, one act: a favourite dragged home is two intents, and only the first is counted.
          if (dragged !== null && p !== null) act(page, () => { dropIntents(dragged, p, s).forEach((i, n) => { page.send(i, n === 0); }); });
          end();
        },
      };
    },
  };
}

/** The place among a list's rows (`selector`, children of the list) that the pointer is before. */
function rowIndex(e: React.DragEvent, selector: string): number {
  const rows = [...e.currentTarget.querySelectorAll(`:scope > ${selector}`)];
  return insertionIndex(rows.map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; }), e.clientY);
}

/** The line where a drop would land: before the row at `index`, or after the last. */
function dropLine(place: DropPlace | null, here: (p: DropPlace) => boolean, index: number, count: number): string {
  if (place === null || !here(place)) return '';
  if (place.index === index) return ' drop-before';
  return index === count - 1 && place.index === count ? ' drop-after' : '';
}

export function SidebarBody({ s, page }: { s: Snapshot; page: Page }): React.JSX.Element {
  const now = useNow();
  const drag = useDrag(s, page);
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
  const inFavourites = (p: DropPlace) => p.kind === 'favourites';
  // While a session is dragged, Favourites is there to drop it in, even with none yet.
  const showFavourites = favs.length > 0 || drag.dragged?.kind === 'session';
  const hostAt = (e: React.DragEvent): DropPlace | null => {
    const body = e.currentTarget.closest('.sidebar-body');
    if (body === null) return null;
    const heads = [...body.querySelectorAll(':scope > .section.host')];
    return { kind: 'hosts', index: insertionIndex(heads.map((h) => { const b = h.getBoundingClientRect(); return b.top + b.height / 2; }), e.clientY) };
  };
  return (
    <div className="sidebar-body" onDragOver={drag.away}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) drag.away(); }}>
      <Inbox s={s} page={page} now={now} />
      {showFavourites && (
        <section className={`section favourites${favs.length === 0 && drag.place?.kind === 'favourites' ? ' drop-into' : ''}`} aria-label="Favourites"
          {...drag.target((e) => ({ kind: 'favourites', index: rowIndex(e, '.session') }))}>
          <SectionLabel text="Favourites" />
          {favs.map(({ h, r }, i) => (
            <SessionBlock key={refKey(r.ref)} s={s} page={page} host={h} row={r} now={now} hint={hint(r)}
              showParent={false} hostName={h.name} drag={drag} line={dropLine(drag.place, inFavourites, i, favs.length)} />
          ))}
          {favs.length === 0 && <div className="drop-hint">Drop a session here</div>}
        </section>
      )}
      {s.hosts.map((h, i) => (
        <HostSection key={h.id} s={s} page={page} host={h} now={now} hint={hint} drag={drag} hostAt={hostAt}
          line={dropLine(drag.place, (p) => p.kind === 'hosts', i, s.hosts.length)} />
      ))}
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

function HostSection({ s, page, host, now, hint, drag, hostAt, line }: {
  s: Snapshot; page: Page; host: HostRow; now: number; hint: (r: SessionRow) => number | null;
  drag: Drag; hostAt: (e: React.DragEvent) => DropPlace | null;
  /** Where a host being dragged would land. */
  line: string;
}): React.JSX.Element {
  const rows = host.sessions.filter((r) => !r.favourite);
  const shared = sharedLeaves(rows.map((r) => r.item));
  const ready = host.state.kind === 'ready';
  const newSession = () => { page.send({ kind: 'sheet', sheet: 'newSession', host: host.id }); };
  const here = (p: DropPlace) => p.kind === 'host' && p.host === host.id;
  const into = rows.length === 0 && drag.place !== null && here(drag.place);
  return (
    <section className={`section host${line}${into ? ' drop-into' : ''}`} aria-label={host.name}
      {...drag.target((e) => (drag.dragged?.kind === 'host' ? hostAt(e) : { kind: 'host', host: host.id, index: rowIndex(e, '.session') }))}>
      <div className="host-head" draggable onDragStart={drag.start({ kind: 'host', host: host.id })} onDragEnd={drag.end}
        onContextMenu={onMenu(page, { kind: 'host', host: host.id })}>
        <SectionLabel text={host.name} />
        <HostStatus host={host} />
        <span className="spacer" />
        <span className="host-actions">
          <button type="button" className="icon-button" disabled={!ready} title={`New session on ${host.name} (⌘N)`} onClick={newSession}><Plus size={12} /></button>
          <button type="button" className="icon-button" title="Host actions" aria-label={`${host.name} actions`}
            onClick={(e) => { menuAt(page, { kind: 'host', host: host.id }, e.currentTarget); }}><Ellipsis size={13} /></button>
        </span>
      </div>
      {rows.map((r, i) => (
        <SessionBlock key={r.ref.name} s={s} page={page} host={host} row={r} now={now} hint={hint(r)}
          showParent={shared.has(leaf(title(r.item)))} hostName={null} drag={drag} line={dropLine(drag.place, here, i, rows.length)} />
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

function SessionBlock({ s, page, host, row, now, hint, showParent, hostName, drag, line }: {
  s: Snapshot; page: Page; host: HostRow; row: SessionRow; now: number; hint: number | null; showParent: boolean;
  /** In Favourites: the host's name beside it. */
  hostName: string | null;
  drag: Drag;
  /** Where a row being dragged would land, by this one. */
  line: string;
}): React.JSX.Element {
  const { item } = row;
  const selected = sameRef(s.selection, row.ref);
  const agents = sessionAgents(row);
  const top = topAgent(agents);
  const t = title(item);
  const help = [`${t} — ${host.name}`, statusLabel[item.status], ...(item.startedBy === undefined ? [] : [startedByHelp(item.startedBy)]),
    ...agents.map((a) => `${a.title}${a.label === '' ? '' : ` · ${a.label}`}: ${stateLabel[a.state]}`)].join('\n');
  return (
    <div className={`session${selected ? ' selected' : ''}${line}`} role="button" tabIndex={-1} aria-label={leaf(t)} aria-current={selected}
      draggable onDragStart={drag.start({ kind: 'session', ref: row.ref })} onDragEnd={drag.end}
      title={help} onClick={(e) => { if (e.detail > 1) return; act(page, () => { page.send(sessionClick(row, selected)); }); }}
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
        {item.startedBy !== undefined && <span className="ended">{startedByTag(item.startedBy)}</span>}
        {item.status === 'running' && (
          <button type="button" className="icon-button row-plus" title="New agent tab or conversation in this folder" aria-label="New agent tab or conversation"
            onClick={(e) => { e.stopPropagation(); menuAt(page, { kind: 'agentTab', ref: row.ref }, e.currentTarget); }}><Plus size={11} /></button>
        )}
      </div>
      {selected
        ? agents.map((a) => <AgentLine key={a.paneID} page={page} host={host} row={row} agent={a} now={now} />)
        : top !== null && (
          <div className="summary-line">
            <span className="state-column" />
            <span className={`summary ${stateClass(top.state)}`}>
              {isTabPane(top.paneID) ? <Chat className="chat-mark" /> : null}<b>{lineName(top)}</b>{top.label === '' ? '' : ` · ${top.label}`}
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
  const help = lineHelp(a);
  return (
    <div className={`agent-line${a.shown ? ' shown' : ''}`} role="button" tabIndex={-1} aria-label={lineLabel(a)} title={help}
      onClick={(e) => { e.stopPropagation(); act(page, () => { page.send({ kind: 'focusAgent', host: host.id, session: row.ref.name, paneID: a.paneID }); }); }}
      onContextMenu={onMenu(page, { kind: 'agent', host: host.id, session: row.ref.name, paneID: a.paneID, where: 'line' })}>
      <span className="state-column"><AgentGlyph state={a.state} /></span>
      {isTabPane(a.paneID) ? <Chat className="chat-mark" /> : null}
      <span className="agent-title">{lineName(a)}</span>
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
