// The window's own page: the strip, the sidebar and its divider, the detail's states, and the
// viewer's chrome. The terminal, the viewer's content and the overlays are views main puts on
// top, at the same `layout()`.

import { useRef, useState } from 'react';
import { detailState, windowTitle } from '../core/detail';
import { layout, type Rect } from '../core/layout';
import { clamp, sidebarWidths } from '../core/store-rules';
import { useWindowSize, type Page } from './bridge';
import { Detail } from './Detail';
import { Plus, SidebarLeft, SidebarRight } from './icons';
import { SidebarBody } from './Sidebar';
import { Viewer } from './Viewer';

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
            <button type="button" className="strip-button" title="New session (⌘N), add host (⇧⌘N)" aria-label="New"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); page.request({ kind: 'menu', menu: { kind: 'add' }, at: { x: r.left, y: r.bottom + 2 } }); }}>
              <Plus size={12} />
            </button>
          </div>
          <SidebarBody s={s} page={page} />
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
      <Viewer page={page} l={l} />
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
