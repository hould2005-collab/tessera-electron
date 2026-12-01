// The window's own page: the strip, the sidebar and its divider, the detail's states, and the
// viewer's chrome. The terminal, the viewer's content and the overlays are views main puts on
// top, at the same `layout()`.

import { useRef, useState } from 'react';
import type { Snapshot } from '../core/api';
import { detailState, windowTitle, type DetailState } from '../core/detail';
import { layout, type Rect } from '../core/layout';
import { clamp, sidebarWidths } from '../core/store-rules';
import { useWindowSize, type Page } from './bridge';
import { Folder, Panes, Resume, SidebarLeft, SidebarRight } from './icons';

const at = (r: Rect): React.CSSProperties => ({ left: r.x, top: r.y, width: r.width, height: r.height });

export function WindowPage({ page }: { page: Page }): React.JSX.Element {
  const s = page.snapshot;
  const size = useWindowSize();
  // While the divider is dragged the page follows the pointer, and main follows the intents;
  // once let go, the page keeps the width until the snapshot has it.
  const [drag, setDrag] = useState<{ width: number; active: boolean } | null>(null);
  const sidebarWidth = drag !== null && (drag.active || drag.width !== s.settings.sidebarWidth) ? drag.width : s.settings.sidebarWidth;
  const l = layout({
    ...size,
    sidebarHidden: s.settings.sidebarHidden,
    sidebarWidth,
    viewer: s.viewer.tabs.length === 0 ? null : { shown: s.viewer.shown, filling: s.viewer.filling, width: s.viewer.width },
    corner: null,
  });
  const toggleSidebar = () => { page.send({ kind: 'sidebar', hidden: !s.settings.sidebarHidden }); };
  return (
    <>
      {l.sidebar !== null && (
        <aside className="at sidebar" style={at(l.sidebar)} aria-label="Sidebar">
          <div className="strip drag">
            <span className="spacer" />
            {s.viewer.tabs.length > 0 && (
              <button type="button" className="strip-button" title={s.viewer.shown ? 'Hide the viewer (⌘\\)' : 'Show the viewer (⌘\\)'}
                onClick={() => { page.send({ kind: 'viewer', action: 'toggle' }); }}>
                <SidebarRight />
              </button>
            )}
            <button type="button" className="strip-button" title="Hide the sidebar (⌃⌘S)" onClick={toggleSidebar}><SidebarLeft /></button>
          </div>
          <div className="sidebar-body" />
        </aside>
      )}
      {l.sidebarHandle !== null && (
        <SidebarHandle rect={l.sidebarHandle} width={sidebarWidth} page={page} onDrag={setDrag} />
      )}
      {l.strip !== null && (
        <div className="at strip drag detail" style={at(l.strip)}>
          <button type="button" className="strip-button" title="Show the sidebar (⌃⌘S)" onClick={toggleSidebar}><SidebarLeft /></button>
          <span className="strip-title">{windowTitle(s)}</span>
        </div>
      )}
      <main className="at detail" style={at(l.detail)}>
        <Detail state={detailState(s)} page={page} />
      </main>
    </>
  );
}

function SidebarHandle({ rect, width, page, onDrag }: {
  rect: Rect; width: number; page: Page; onDrag: (d: { width: number; active: boolean }) => void;
}): React.JSX.Element {
  const start = useRef<{ x: number; width: number; last: number } | null>(null);
  const frame = useRef(0);
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (s === null) return;
    const w = clamp(Math.round(s.width + e.clientX - s.x), sidebarWidths);
    s.last = w;
    onDrag({ width: w, active: true });
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { page.send({ kind: 'sidebar', width: w }); });
  };
  const end = () => {
    const s = start.current;
    if (s === null) return;
    start.current = null;
    cancelAnimationFrame(frame.current);
    page.send({ kind: 'sidebar', width: s.last });
    onDrag({ width: s.last, active: false });
    page.request({ kind: 'holdResizes', on: false });
  };
  return (
    <div className="at handle" style={at(rect)} role="separator" aria-label="Sidebar divider" aria-orientation="vertical">
      <div className="handle-grip"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, width, last: width };
          page.request({ kind: 'holdResizes', on: true });
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end} />
    </div>
  );
}

function Detail({ state, page }: { state: DetailState; page: Page }): React.JSX.Element | null {
  switch (state.kind) {
    case 'placeholder':
      return (
        <div className="panel">
          <Panes className="panel-icon" />
          <div className="panel-title">{state.title}</div>
          <div className="panel-detail">{state.detail}</div>
        </div>
      );
    case 'ending':
      return <div className="panel"><div className="spinner" /><div className="panel-detail">{state.doing}</div></div>;
    case 'terminal':
      // The terminal's view is drawn here by main.
      return null;
    case 'start': {
      const ref = { host: state.host.id, name: state.name };
      return (
        <div className="panel">
          {state.exited ? <Resume className="panel-icon" /> : <Folder className="panel-icon" />}
          <div className="panel-path">{state.path}</div>
          <div className="panel-detail">
            {state.exited ? 'This session ended. Resuming brings back its tabs and panes.' : `No session is running in this folder on ${state.host.name}.`}
          </div>
          <button type="button" className="primary" disabled={state.host.state.kind !== 'ready'}
            onClick={() => { page.send({ kind: 'start', ref }); }}>
            {state.exited ? 'Resume Session' : 'Start Session'}
          </button>
        </div>
      );
    }
    // Drawn in full in M3 step 4.
    case 'host':
      return <div className="panel"><div className="panel-title">{state.host.name}</div><div className="panel-detail">{hostLine(state.host.state)}</div></div>;
    case 'refused':
      return <div className="panel"><div className="panel-detail">{`${state.session.item.displayPath ?? state.session.item.name} turned the app away.`}</div></div>;
  }
}

function hostLine(st: Snapshot['hosts'][number]['state']): string {
  switch (st.kind) {
    case 'idle': return 'Not connected.';
    case 'connecting': return st.step;
    case 'ready': return 'Ready.';
    case 'failed': return st.message;
  }
}
