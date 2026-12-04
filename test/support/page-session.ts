// A page of one pane on a hold session's handle (`SessionHandle`), for the tests that look at one
// terminal: the events of the focused pane (those of the others of its tab are left out), and
// the session's end and its waiting as the pane's. What the page says goes to the pane it shows.
import type { PaneEvent, PaneHandle } from '../../src/core/pane-feed';
import type { Focus, Layout } from '../../src/core/pane-layout';
import type { SessionEvent, SessionHandle } from '../../src/core/session-layout';

export interface PanePage extends PaneHandle {
  /** The pane it shows, as its events say; 0 until they do. */
  readonly pane: number;
  /** The session's layout, as last said. */
  readonly layout: Layout | null;
  readonly session: SessionHandle;
}

export function panePage(open: (event: (e: SessionEvent) => void) => SessionHandle | null, event: (e: PaneEvent) => void): PanePage | null {
  let pane = 0;
  let layout: Layout | null = null;
  let focus: Focus | null = null;
  const s = open((e) => {
    if (e.kind === 'layout') { layout = e.layout; focus = e.focus; return; }
    if (e.kind === 'gone') { event({ kind: 'gone' }); return; }
    if (e.kind === 'waiting') { event(e); return; }
    if (e.kind === 'note') return;
    // The page of one pane shows the focused one: the others of its tab, fed too, aren't its.
    if (focus !== null && e.pane !== focus.pane) return;
    pane = e.pane;
    event(e.e);
  });
  if (s === null) return null;
  return {
    get pane() { return pane; },
    get layout() { return layout; },
    session: s,
    ready: (cols, rows) => { s.ready({ cols, rows }); },
    input: (bytes, answer) => { s.input(pane, bytes, answer); },
    drawn: (bytes) => { s.drawn(pane, bytes); },
    resize: (cols, rows) => { s.resize({ cols, rows }); },
    seen: (gen) => { s.seen(pane, gen); },
    modes: (m) => { s.modes(pane, m); },
    stop: () => { s.stop(); },
  };
}
