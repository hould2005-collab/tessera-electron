// The viewer's chrome (0.2's ViewerPane, ViewerTabs and ViewerBar): the tabs, the bar with the
// path and the buttons, and the divider to drag. The content under them is a view of main's.

import { useRef } from 'react';
import type { FileKind } from '../core/viewer';
import type { ViewerTabRow } from '../core/api';
import { draggedViewer, trafficLightsWidth, viewerHandle, type Layout, type Rect } from '../core/layout';
import type { Page } from './bridge';
import { openInTitle } from '../core/editor-tab';
import { Close, Code, Doc, DocText, Ellipsis, Expand, Folder, Globe, Pencil, Photo, Reload, Shrink, SidebarRight } from './icons';

const at = (r: Rect): React.CSSProperties => ({ left: r.x, top: r.y, width: r.width, height: r.height });

function KindIcon({ kind }: { kind: FileKind['kind'] }): React.JSX.Element {
  switch (kind) {
    case 'markdown': case 'pdf': return <DocText size={11} />;
    case 'html': return <Globe size={11} />;
    case 'image': return <Photo size={11} />;
    case 'directory': return <Folder size={11} />;
    case 'binary': return <Doc size={11} />;
    case 'code': return <Code size={11} />;
  }
}

export function Viewer({ page, l }: { page: Page; l: Layout }): React.JSX.Element | null {
  const v = page.snapshot.viewer;
  if (l.viewer === null) return null;
  const tab = v.tabs.find((t) => t.id === v.current);
  const host = page.snapshot.hosts.find((h) => h.id === tab?.host);
  const hostName = host?.name ?? '';
  /** A click in the chrome acts, then gives the keys back to the view that had them. */
  const act = (f: () => void) => () => { f(); page.request({ kind: 'restoreFocus' }); };
  const viewer = (action: 'hide' | 'fill') => act(() => { page.send({ kind: 'viewer', action }); });
  return (
    <>
      {l.viewerHandle !== null && <ViewerHandle rect={l.viewerHandle} width={l.viewer.width} room={l.detail.width + viewerHandle + l.viewer.width} page={page} />}
      <section className="at viewer" style={at(l.viewer)} aria-label="Viewer">
        <div className="viewer-tabs"
          onDoubleClick={(e) => { if ((e.target as Element).closest('[role=tab]') === null) viewer('fill')(); }}>
          {/* Room for the window's buttons, and a place to drag the window by. */}
          {v.filling && <span className="drag" style={{ flex: 'none', alignSelf: 'stretch', width: trafficLightsWidth }} />}
          <div className="viewer-tablist" role="tablist">
            {v.tabs.map((t) => <Tab key={t.id} tab={t} current={t.id === v.current} page={page} />)}
          </div>
        </div>
        {tab !== undefined && (
          <div className="viewer-bar">
            <div className="viewer-where">
              <ViewerPath tab={tab} page={page} />
              <div className="viewer-host">{hostName}</div>
            </div>
            {tab.kind !== 'directory' && (
              <button type="button" className="viewer-button" aria-label="Edit" title={`${openInTitle(host?.editor ?? null)}, in a new tab of the session`}
                onClick={act(() => { page.send({ kind: 'viewerTab', id: tab.id, action: 'edit' }); })}><Pencil /></button>
            )}
            <button type="button" className="viewer-button" aria-label="Reload" title="Read the file again (it also reloads by itself when it changes)"
              onClick={act(() => { page.send({ kind: 'viewerTab', id: tab.id, action: 'reload' }); })}><Reload /></button>
            <button type="button" className="viewer-button" aria-label="Fill Window" aria-pressed={v.filling}
              title={v.filling ? 'Stop filling the window (esc, ⇧⌘\\)' : 'Fill the window (⇧⌘\\)'} onClick={viewer('fill')}>
              {v.filling ? <Shrink /> : <Expand />}
            </button>
            <button type="button" className="viewer-button" aria-label="More" title="More"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); page.request({ kind: 'menu', menu: { kind: 'viewer', tab: tab.id }, at: { x: r.left, y: r.bottom + 2 } }); }}>
              <Ellipsis />
            </button>
            <button type="button" className="viewer-button" aria-label="Hide Viewer" title="Hide the viewer (⌘\)" onClick={viewer('hide')}><SidebarRight /></button>
          </div>
        )}
      </section>
    </>
  );
}

/**
 * Where the file is. A file's name is a button for its folder's other files (a menu of main's,
 * which lists them through the host); the folder before it gives way first when there is no room.
 */
function ViewerPath({ tab, page }: { tab: ViewerTabRow; page: Page }): React.JSX.Element {
  const line = tab.line === null ? '' : `:${String(tab.line)}`;
  const folder = tab.display.slice(0, tab.display.length - tab.name.length);
  if (tab.kind === 'directory' || !tab.display.endsWith(tab.name)) {
    return <div className="viewer-path selectable" title={tab.path}>{tab.display}{line}</div>;
  }
  return (
    <div className="viewer-path split selectable" title={tab.path}>
      <span className="viewer-folder">{folder}</span>
      <span className="viewer-name" role="button" aria-haspopup="menu" title="Files in this folder (⌥⌘← ⌥⌘→)"
        onClick={(e) => {
          // A drag that selected the path isn't a click on the name.
          if (window.getSelection()?.isCollapsed === false) return;
          const r = e.currentTarget.getBoundingClientRect();
          page.request({ kind: 'folderMenu', tab: tab.id, at: { x: r.left, y: r.bottom + 2 } });
        }}>{tab.name}</span>
      {line !== '' && <span className="viewer-line">{line}</span>}
    </div>
  );
}

function Tab({ tab, current, page }: { tab: ViewerTabRow; current: boolean; page: Page }): React.JSX.Element {
  const send = (action: 'select' | 'close' | 'keep') => { page.send({ kind: 'viewerTab', id: tab.id, action }); page.request({ kind: 'restoreFocus' }); };
  return (
    <div role="tab" aria-selected={current} className={`viewer-tab${current ? ' current' : ''}${tab.preview ? ' preview' : ''}`} title={tab.display}
      onClick={() => { if (!current) send('select'); }}
      // As in VS Code: a double-click keeps the preview tab.
      onDoubleClick={() => { if (tab.preview) send('keep'); }}
      onContextMenu={(e) => { e.preventDefault(); page.request({ kind: 'menu', menu: { kind: 'viewerTab', tab: tab.id } }); }}>
      <KindIcon kind={tab.kind} />
      <span className="viewer-tab-name">{tab.name}</span>
      <button type="button" className="viewer-tab-close" aria-label={`Close ${tab.name}`} title={`Close ${tab.name}`}
        onClick={(e) => { e.stopPropagation(); send('close'); }} onDoubleClick={(e) => { e.stopPropagation(); }}>
        <Close />
      </button>
    </div>
  );
}

/** The line between the terminal and the viewer. `room`: the width the two share. */
function ViewerHandle({ rect, width, room, page }: { rect: Rect; width: number; room: number; page: Page }): React.JSX.Element {
  const start = useRef<{ x: number; width: number; last: number } | null>(null);
  const frame = useRef(0);
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (s === null) return;
    const w = draggedViewer(s.width, e.clientX - s.x, room);
    s.last = w;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { page.send({ kind: 'viewerWidth', width: w }); });
  };
  const end = () => {
    const s = start.current;
    if (s === null) return;
    start.current = null;
    cancelAnimationFrame(frame.current);
    page.send({ kind: 'viewerWidth', width: s.last });
    page.request({ kind: 'holdResizes', on: false });
  };
  return (
    <div className="at viewer-handle" style={at(rect)} role="separator" aria-label="Viewer divider" aria-orientation="vertical"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width, last: width };
        // Like a window edge: the terminal gets its new size when the divider is let go.
        page.request({ kind: 'holdResizes', on: true });
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end} />
  );
}
