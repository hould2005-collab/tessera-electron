// The app's own terminal page (M7 step 5, commit 4; step 6, commit 4): a hold session's tab bar
// and the shown tab's panes, each an xterm.js sized to its cells in the tab. `window.panes` comes
// from its preload (src/preload/panes.ts).
//
// It carries out what src/core decides: where the panes and the lines between them are
// (`pageView`, src/core/page-panes.ts), and for each pane `PaneView` (src/core/pane-page.ts):
// every event from main is applied from a write's callback, so a reset or a resize lands between
// the same output it came between, and whether the terminal answers a program is the state at
// that place in the output.

import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './panes.css';
import { palettes } from '../core/appearance';
import type { KeyPress } from '../core/keys';
import { maxWrite } from '../core/hold-frames';
import { osc52Copy } from '../core/osc52';
import { refusedText, type PaneEvent } from '../core/pane-feed';
import { StatusEnds, statusQueryAnswer } from '../core/pane-mirror';
import { drawnEvery, drawnEveryMs, KittyKeys, noteMs, pageLine, paneKeyBytes, paneScrollback, PaneView, usablePane, type PageDo, type PanesBridge } from '../core/pane-page';
import { dragCells, lineDrag, lineRange, pageView, termSize, type PageLine, type PageView } from '../core/page-panes';
import { findLimit, findOptions, modeLabel, pageKeyUses, PageKeys, previewResize, type Found, type PageInput, type PageKeyDo, type PageMode } from '../core/page-keys';
import { allPanes, type Area, type Focus, type Layout } from '../core/pane-layout';
import { fontSizes, terminalLook } from '../core/terminal-look';
import { keyInputNames } from '../core/terminal-page';
import { PageLinks } from './pane-links';
import { LinkTip, PagePreviews } from './pane-preview';

declare global {
  interface Window {
    panes?: PanesBridge;
    /** As in zellij's page: main's calls (`pageCalls`) and the tests read it. The focused pane's. */
    term?: Terminal;
    __zmSetFontDelta?: (delta: number) => void;
    __zmResizeHold?: (on: boolean) => void;
    __zmCursor?: () => [number, number];
    /** Open File's list: the shown panes' targets (`PageLinks.screenPaths`), as main's `screenRows` reads them. */
    __zmScreenPaths?: () => unknown[];
    /** For the tests: the focused pane's state, and every pane's place. */
    __panes?: {
      view: PaneView; kitty: KittyKeys; renderer: () => 'webgl' | 'dom';
      shown: () => { pane: number; x: number; y: number; cols: number; rows: number; termCols: number; termRows: number; focused: boolean }[];
      tabs: () => { title: string; shown: boolean }[];
      lines: () => PageLine[];
      area: () => Area | null;
      cell: () => { w: number; h: number } | null;
      /** A pane's screen, as text: its rows, as they are shown. */
      text: (pane: number) => string | null;
      /** Each size the page has said to main, in order. */
      sizes: () => Area[];
      /** The keys' mode, as the bar says it. */
      mode: () => string | null;
    };
  }
}

/** The window reports xterm.js answers itself (CSI t): sizes, title, state. */
const windowReports = [11, 13, 14, 15, 16, 18, 19, 20, 21];
/** What the fit addon leaves at the right for xterm.js's scrollbar, which lies over the text. */
const scrollbarWidth = 14;

/** A pane on the page: its terminal, and the state its events keep. */
interface Box {
  pane: number;
  el: HTMLElement;
  strip: HTMLElement;
  term: Terminal;
  view: PaneView;
  kitty: KittyKeys;
  /** How each OSC 7501 written to its terminal ended, for its answer. */
  statusEnds: StatusEnds;
  renderer: 'webgl' | 'dom';
  /** Its cells in the tab, where the page draws it (resize mode moves it before it is written). */
  rect: { x: number; y: number; cols: number; rows: number };
  /** Its cells in the layout as written: what its terminal takes, as its program is told. */
  size: Area;
  /** A paste to its program, past the prefix and its modes. */
  paste: (text: string) => void;
  drawn: number;
  drawnTimer: number | null;
  noteTimer: number | null;
  bracketed: boolean;
  appCursor: boolean;
  /** Let go: what its timers and frames would still do is dropped. */
  dropped: boolean;
  /** Its WebGL addon, while it draws with one. */
  gl: WebglAddon | null;
  /** In a tab not shown: kept, and fed, so the tab is drawn at once when shown, but not drawn. */
  hidden: boolean;
  /** Scroll mode's search while there is one (commit 6c), and where it is among the matches. */
  search: SearchAddon | null;
  found: Found | null;
}

/** The cell xterm.js draws in, in CSS pixels: what its fit addon reads too. */
function cellOf(t: Terminal): { w: number; h: number } | null {
  const core = (t as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } })._core;
  const c = core?._renderService?.dimensions?.css?.cell;
  return c !== undefined && c.width > 0 && c.height > 0 ? { w: c.width, h: c.height } : null;
}

/** The page's elements: the tab bar, the area measured for cells, the stage inside its padding the panes and lines go on, and the page's own line. */
interface Elements { bar: HTMLElement; area: HTMLElement; stage: HTMLElement; lines: HTMLElement; strip: HTMLElement }

function start(bridge: PanesBridge, { bar, area: areaEl, stage, lines: linesEl, strip: pageStrip }: Elements): void {
  const day = window.matchMedia('(prefers-color-scheme: light)');
  const colours = () => (day.matches ? terminalLook.light : terminalLook.theme);
  const palette = () => (day.matches ? palettes.day : palettes.night);
  let fontSize = Math.min(fontSizes.max, Math.max(fontSizes.min, Math.round(terminalLook.font_size + bridge.fontDelta)));
  const sized = (delta: number) => Math.min(fontSizes.max, Math.max(fontSizes.min, Math.round(terminalLook.font_size + delta)));

  // MARK: The page's state

  /** The session's layout and the app's focus, once main has said them. */
  let layout: Layout | null = null;
  let focus: Focus | null = null;
  /** The cells the area holds, as last measured. */
  let area: Area | null = null;
  let cell: { w: number; h: number } | null = null;
  let shown: PageView = { tabs: [], panes: [], lines: [] };
  const boxes = new Map<number, Box>();
  /** Until the layout comes, the page shows one pane, whichever main names. */
  let solo: Box | null = null;
  /** The session has gone. */
  let over = false;
  /** Why the page waits, while nothing is fed. */
  let waiting: string | null = null;
  let said = false, holding = false;
  const sizes: Area[] = [];
  /** A line being dragged: what lets it go without a resize. */
  let dragging: { cancel(): void } | null = null;
  /** The prefix and its modes. */
  const keys = new PageKeys();
  /** Links and paths on screen (src/renderer/pane-links.ts), a link's hint and a file's preview (pane-preview.ts). */
  const look = () => ({ palette: palette(), day: day.matches, font: terminalLook.font });
  const tip = new LinkTip(look);
  const links = new PageLinks(bridge, tip);
  const previews = new PagePreviews(bridge, links, tip, look);
  /**
   * Resize mode's layout, written and not yet back: drawn until the layout comes, so the boxes
   * don't go back for the time it takes. A refusal sends nothing back, hence the timer.
   */
  let written: { layout: Layout; timer: number } | null = null;
  const dropWritten = () => {
    if (written !== null) window.clearTimeout(written.timer);
    written = null;
  };
  const holdWritten = (l: Layout) => {
    dropWritten();
    written = { layout: l, timer: window.setTimeout(() => { written = null; place(); }, 1000) };
  };

  const focused = (): Box | null => {
    if (focus !== null) { const b = boxes.get(focus.pane); if (b !== undefined && !b.hidden) return b; }
    return solo ?? shownBoxes()[0] ?? null;
  };
  const alt = (b: Box) => b.term.buffer.active.type === 'alternate';

  // MARK: Looks

  const paint = () => {
    const c = colours(), p = palette();
    document.body.style.background = c.background ?? '';
    bar.style.background = p.sunk;
    bar.style.color = p.dim;
    document.body.style.setProperty('--line', p.raised);
    document.body.style.setProperty('--line-focused', p.purple);
    document.body.style.setProperty('--tab-shown', c.background ?? '');
    document.body.style.setProperty('--tab-text', p.text);
    for (const b of all()) {
      b.term.options.theme = c;
      b.strip.style.background = p.sunk;
      b.strip.style.color = p.dim;
    }
    pageStrip.style.background = p.sunk;
    pageStrip.style.color = p.dim;
  };
  day.addEventListener('change', paint);
  const all = (): Box[] => [...new Set([...boxes.values(), ...(solo === null ? [] : [solo])])];
  const shownBoxes = (): Box[] => all().filter((b) => !b.hidden);

  // MARK: Panes

  /** Typing: the person's own input passes through xterm.js, which tells it from the terminal's answers. */
  let typing = false;
  const typed = (f: () => void) => { typing = true; try { f(); } finally { typing = false; } };

  const makeBox = (pane: number, hidden = false): Box => {
    const el = document.createElement('div');
    el.className = 'pane';
    // Hidden before it opens: xterm.js draws nothing for a terminal it can't see.
    el.style.display = hidden ? 'none' : '';
    const host = document.createElement('div');
    host.className = 'term';
    const strip = document.createElement('div');
    strip.className = 'strip';
    strip.hidden = true;
    el.append(host, strip);
    stage.append(el);
    const term = new Terminal({
      // The Unicode 11 widths are a proposed API.
      allowProposedApi: true,
      scrollback: paneScrollback,
      fontFamily: terminalLook.font,
      fontSize,
      theme: colours(),
      // OSC 8 links are opened by the pane's click handler (`PageLinks`), as plain links and
      // paths are: a handler that does nothing keeps xterm.js from opening them a second time.
      // It shows what a click opens, as a web address's does.
      linkHandler: { activate: () => undefined, hover: (ev, uri) => { tip.show(ev, uri, term); }, leave: () => { tip.hide(); } },
    });
    // Emoji and CJK take the cells programs count on.
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(host);
    const b: Box = {
      pane, el, strip, term, view: new PaneView(), kitty: new KittyKeys(), statusEnds: new StatusEnds(), renderer: 'dom',
      rect: { x: 0, y: 0, cols: term.cols, rows: term.rows }, size: { cols: term.cols, rows: term.rows }, paste: () => undefined, drawn: 0, drawnTimer: null, noteTimer: null, bracketed: false, appCursor: false, dropped: false, gl: null,
      hidden, search: null, found: null,
    };
    for (const d of b.view.setHidden(hidden)) act(b, d);
    if (!hidden) glOn(b);
    wire(b);
    links.attach(b, el);
    previews.attach(b, el);
    // A click on a pane shows it: the key input follows the focus.
    el.addEventListener('pointerdown', () => {
      if (layout !== null && focus?.pane !== b.pane) bridge.say({ kind: 'intent', intent: { kind: 'focusPane', pane: b.pane }, via: 'mouse' });
      input()?.focus();
    }, true);
    paint();
    return b;
  };

  /** Draws with WebGL, where it can: only the shown tab's panes do, so a page never holds many contexts. */
  const glOn = (b: Box) => {
    if (b.gl !== null) return;
    try {
      const gl = new WebglAddon();
      // A lost context (the GPU process restarted, too many contexts) leaves a blank canvas:
      // without the addon xterm.js draws with the DOM again.
      gl.onContextLoss(() => { if (b.dropped || b.gl !== gl) return; b.renderer = 'dom'; b.gl = null; gl.dispose(); });
      b.term.loadAddon(gl);
      b.renderer = 'webgl';
      b.gl = gl;
    } catch (e) {
      bridge.tell({ log: 'panes', text: `no WebGL, drawing with the DOM: ${String(e)}` });
    }
  };
  /**
   * Its WebGL context goes now, not when it is collected: a page keeps 16, and drops the oldest,
   * a pane still shown, past that. The addon keeps it to itself, and lets it go only to the
   * collector.
   */
  const glOff = (b: Box) => {
    const addon = b.gl;
    if (addon === null) return;
    b.gl = null;
    b.renderer = 'dom';
    const gl = (addon as unknown as { _renderer?: { _gl?: WebGL2RenderingContext } })._renderer?._gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    addon.dispose();
  };

  const dropBox = (b: Box) => {
    b.dropped = true;
    previews.gone(b);
    if (b.drawnTimer !== null) window.clearTimeout(b.drawnTimer);
    if (b.noteTimer !== null) window.clearTimeout(b.noteTimer);
    glOff(b);
    b.term.dispose();
    b.el.remove();
  };

  /** Its tab shown: drawn again, at its own size if it drives, in the page's font. */
  const showBox = (b: Box) => {
    if (!b.hidden) return;
    b.hidden = false;
    b.el.style.display = '';
    // A font step while it was hidden: measured now, where it can be.
    if (b.term.options.fontSize !== fontSize) b.term.options.fontSize = fontSize;
    glOn(b);
    for (const d of b.view.setHidden(false)) act(b, d);
  };
  /** Its tab hidden: kept, and fed, at the size it has, and not drawn. */
  const hideBox = (b: Box) => {
    if (b.hidden) return;
    b.hidden = true;
    previews.gone(b);
    b.el.style.display = 'none';
    b.el.classList.remove('focused');
    glOff(b);
    for (const d of b.view.setHidden(true)) act(b, d);
  };

  /** The page's one pane, until the layout comes: named for the pane main feeds it. */
  const soloFor = (pane: number): Box => {
    const had = boxes.get(pane);
    if (had !== undefined) return had;
    solo ??= makeBox(pane);
    boxes.delete(solo.pane);
    solo.pane = pane;
    boxes.set(pane, solo);
    place();
    return solo;
  };

  // MARK: Size and place

  const resizeTo = (b: Box, cols: number, rows: number) => { if (b.term.cols !== cols || b.term.rows !== rows) b.term.resize(cols, rows); };
  /** The size a pane's terminal takes when it is its own: its cells, less the line under it once it has ended. */
  const fitBox = (b: Box) => {
    if (!b.view.fits || b.hidden) return;
    // Never under 10×3, as its program is told (`termSize`): a pane smaller than that is cut.
    const s = termSize(b.size);
    resizeTo(b, s.cols, Math.max(1, s.rows - (b.view.closes ? 1 : 0)));
  };

  /** The bar: a tab each, the shown one marked (with the name being typed, in rename mode), and the keys' mode. */
  const drawBar = () => {
    const m = keys.mode;
    const tabs = shown.tabs.map((t) => {
      const el = document.createElement('div');
      el.className = t.shown ? 'tab shown' : 'tab';
      if (t.shown && m.kind === 'rename') {
        const draft = document.createElement('span');
        draft.className = 'draft';
        draft.textContent = m.draft;
        el.append(draft);
        el.classList.add('renaming');
      } else el.textContent = t.title;
      el.addEventListener('click', () => { bridge.say({ kind: 'intent', intent: { kind: 'tab', place: t.place }, via: 'mouse' }); });
      return el;
    });
    const label = modeLabel(m, focused()?.found ?? null);
    const mode = document.createElement('div');
    mode.className = 'mode';
    if (m.kind === 'search') {
      // The query being typed: the key element sits at its end, as on a tab's name.
      const draft = document.createElement('span');
      draft.className = 'draft';
      draft.textContent = label ?? '';
      mode.append(draft);
    } else mode.textContent = label ?? '';
    mode.hidden = label === null;
    bar.replaceChildren(...tabs, mode);
    bar.hidden = layout === null;
  };

  /** The page laid out again: the bar, each pane in its cells, the lines between them. */
  const place = () => {
    const a = area, c = cell;
    if (a === null || c === null) return;
    // A layout that comes during a drag ends it: its line may be gone or moved.
    dragging?.cancel();
    // Resize mode's steps are shown before they are written, and once written until the layout
    // comes back with them: the boxes and lines move, and the terminals keep the size their
    // programs have.
    const m = keys.mode;
    const steps = m.kind === 'resize' && m.steps.length > 0 && focus?.pane === m.pane ? m.steps : null;
    const real = layout === null ? { tabs: [], panes: [], lines: [] } : pageView(layout, focus, a);
    const drawn = layout === null ? null : steps !== null && focus !== null ? previewResize(layout, focus, steps, a).layout : (written?.layout ?? null);
    shown = drawn === null ? real : pageView(drawn, focus, a);
    drawBar();
    // Each pane in its cells; the page's one pane over the whole area until the layout comes.
    const placed = layout === null ? (solo === null ? [] : [{ pane: solo.pane, x: 0, y: 0, cols: a.cols, rows: a.rows, focused: true }]) : shown.panes;
    for (const p of placed) {
      let b = boxes.get(p.pane);
      if (b === undefined) {
        if (layout === null) continue;
        b = makeBox(p.pane);
        boxes.set(p.pane, b);
      }
      b.rect = { x: p.x, y: p.y, cols: p.cols, rows: p.rows };
      const r = layout === null ? p : (real.panes.find((x) => x.pane === p.pane) ?? p);
      b.size = { cols: r.cols, rows: r.rows };
      showBox(b);
      b.el.dataset.pane = String(p.pane);
      const s = b.el.style;
      s.left = `${String(p.x * c.w)}px`;
      s.top = `${String(p.y * c.h)}px`;
      s.width = `${String(p.cols * c.w)}px`;
      s.height = `${String(p.rows * c.h)}px`;
      b.el.classList.toggle('focused', p.focused && placed.length > 1);
      b.strip.style.height = b.strip.style.lineHeight = `${String(c.h)}px`;
      b.term.write('', () => { fitBox(b); });
    }
    // The other tabs' panes, and a zoomed tab's others, are kept hidden and fed, so showing
    // them replays nothing; panes no longer in the session go.
    if (layout !== null) {
      const kept = new Set(allPanes(layout));
      for (const pane of kept) {
        if (placed.some((p) => p.pane === pane)) continue;
        const b = boxes.get(pane);
        if (b === undefined) boxes.set(pane, makeBox(pane, true));
        else hideBox(b);
      }
      for (const [pane, b] of [...boxes]) {
        if (kept.has(pane)) continue;
        boxes.delete(pane);
        if (b === solo) solo = null;
        dropBox(b);
      }
    }
    drawLines(c);
    focusInput();
    placeInput();
    stripPage();
  };

  /** A line between two panes, and a band either side of it to drag. */
  const drawLines = (c: { w: number; h: number }) => {
    linesEl.replaceChildren(...shown.lines.map((l) => {
      const el = document.createElement('div');
      el.className = `line ${l.axis}${l.focused ? ' focused' : ''}`;
      const s = el.style;
      if (l.axis === 'v') {
        s.left = `${String(l.x * c.w)}px`;
        s.top = `${String(l.y * c.h)}px`;
        s.height = `${String(l.length * c.h)}px`;
      } else {
        s.left = `${String(l.x * c.w)}px`;
        s.top = `${String(l.y * c.h)}px`;
        s.width = `${String(l.length * c.w)}px`;
      }
      el.addEventListener('pointerdown', (ev) => { drag(ev, el, l, c); });
      return el;
    }));
  };

  /**
   * A line dragged: it follows the pointer, as far as the panes beside it allow, and the border
   * moves by the cells it went when let go. Esc, or a cancelled pointer, lets it go unmoved.
   * The lines are drawn again either way: from the layout that comes, or as they were when the
   * resize is refused.
   */
  const drag = (ev: PointerEvent, el: HTMLElement, l: PageLine, c: { w: number; h: number }) => {
    ev.preventDefault();
    ev.stopPropagation();
    dragging?.cancel();
    el.setPointerCapture(ev.pointerId);
    const from = l.axis === 'v' ? ev.clientX : ev.clientY, step = l.axis === 'v' ? c.w : c.h;
    const at = l.axis === 'v' ? l.x * c.w : l.y * c.h;
    const range = lineRange(shown, l);
    el.classList.add('dragging');
    const moved = (e: PointerEvent) => dragCells((l.axis === 'v' ? e.clientX : e.clientY) - from, step, range);
    const move = (e: PointerEvent) => { el.style[l.axis === 'v' ? 'left' : 'top'] = `${String(at + moved(e) * step)}px`; };
    const end = (e: PointerEvent | null) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancelled);
      if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      dragging = null;
      const intent = e === null ? null : lineDrag(l, moved(e));
      if (cell !== null) drawLines(cell);
      if (intent !== null) bridge.say({ kind: 'intent', intent, via: 'mouse' });
    };
    const up = (e: PointerEvent) => { end(e); };
    const cancelled = () => { end(null); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancelled);
    dragging = { cancel: cancelled };
  };

  /** The cells the area holds, measured with a pane's terminal: said to main when they change. */
  const measure = () => {
    if (holding) return;
    const b = focused();
    const c = b === null ? null : cellOf(b.term);
    if (c === null) return;
    const cs = window.getComputedStyle(areaEl);
    const w = areaEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - scrollbarWidth;
    const h = areaEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const d = { cols: Math.floor(w / c.w), rows: Math.floor(h / c.h) };
    // Not taken until it is a size: one taken while the page was too small would be "no change" after.
    if (!usablePane(d)) return;
    const cellChanged = cell?.w !== c.w || cell.h !== c.h;
    cell = c;
    if (!cellChanged && area?.cols === d.cols && area.rows === d.rows) return;
    if (area?.cols !== d.cols || area.rows !== d.rows) {
      bridge.say({ kind: said ? 'resize' : 'ready', ...d });
      sizes.push(d);
      said = true;
    }
    area = d;
    place();
  };
  // Not before the page's styles are in: until then the area is a line high, and a pane
  // attached at that size has its program draw for it.
  const watch = () => {
    new ResizeObserver(measure).observe(areaEl);
    measure();
  };
  window.__zmResizeHold = (on) => { holding = on; if (!on) measure(); };
  window.__zmSetFontDelta = (delta) => {
    fontSize = sized(delta);
    // The hidden ones take it when shown: only what is drawn is measured and drawn again now.
    for (const b of shownBoxes()) b.term.options.fontSize = fontSize;
    // The cell is measured again at the next frame.
    requestAnimationFrame(measure);
  };
  window.__zmScreenPaths = () => { const f = focused(); return links.screenPaths([...(f === null ? [] : [f]), ...shownBoxes().filter((b) => b !== f)]); };
  window.__zmCursor = () => {
    const b = focused();
    if (b === null) return [0, 0];
    return [b.rect.x + b.term.buffer.active.cursorX, b.rect.y + b.term.buffer.active.cursorY];
  };

  // MARK: What goes to the program

  /** A box's terminal said something for its program: the person's input, or its own answer. */
  const say = (b: Box, data: string, binary: boolean) => {
    if (!b.view.passes(typing)) return;
    // Main refuses it too, but nothing this long is worth sending there to be refused.
    if (data.length > maxWrite) { for (const d of b.view.apply({ kind: 'refused', what: 'input', why: 'too long', text: refusedText('input', 'too long') })) act(b, d); return; }
    bridge.say({ kind: 'typed', pane: b.pane, data, binary, answer: !typing });
  };

  const pressed = (k: KeyPress) => {
    const b = focused();
    const plain = k.key === 'Enter' && !k.shift && !k.ctrl && !k.alt && !k.meta;
    // The session gone, and nothing shown: Return lets the view go.
    if (b === null) { if (over && plain) bridge.say({ kind: 'close', pane: 0 }); return; }
    if (b.view.closes) {
      if (plain) bridge.say({ kind: 'close', pane: b.pane });
      return;
    }
    const bytes = paneKeyBytes(k, { appCursor: b.term.modes.applicationCursorKeysMode, kitty: b.kitty.disambiguates(alt(b)) });
    if (bytes !== null) typed(() => { b.term.input(bytes, true); });
  };
  // From the key input in the preload's world (src/preload/key-input.ts).
  document.addEventListener(keyInputNames.event, (ev) => {
    const detail: unknown = (ev as CustomEvent<unknown>).detail;
    if (typeof detail !== 'string') return;
    const m = JSON.parse(detail) as { data?: unknown; paste?: unknown; key?: KeyPress };
    const i: PageInput | null = typeof m.paste === 'string' ? { kind: 'paste', text: m.paste }
      : typeof m.data === 'string' ? { kind: 'text', text: m.data } : m.key !== undefined ? { kind: 'key', key: m.key } : null;
    if (i !== null) take(i);
  });

  /** An input as the program's: a paste, text, or a key press as the program asked for keys. */
  const pass = (i: PageInput) => {
    const b = focused();
    if (i.kind === 'paste') b?.paste(i.text);
    else if (i.kind === 'text') typed(() => { b?.term.input(i.text, true); });
    else pressed(i.key);
  };
  /** An input from the key input: the prefix's and its modes' first (`PageKeys`), else the program's. */
  const take = (i: PageInput) => {
    if (dragging !== null && i.kind === 'key' && i.key.key === 'Escape') { dragging.cancel(); return; }
    // The session gone: Return lets the view go, and no mode is left to start.
    if (over) { pass(i); return; }
    const was = keys.mode;
    const dos = keys.take(i, {
      focus: layout === null ? null : focus,
      resizes: (pane, steps) => (layout === null || area === null || focus?.pane !== pane ? [] : previewResize(layout, focus, steps, area).steps),
    });
    for (const d of dos) carry(d, i);
    for (const id of pageKeyUses(was, keys.mode, dos)) bridge.say({ kind: 'used', id, via: 'key' });
    if (keys.mode !== was) modeChanged();
  };
  const carry = (d: PageKeyDo, i: PageInput) => {
    const b = focused();
    switch (d.do) {
      case 'pass': pass(i); break;
      case 'write': if (b !== null && !b.view.closes) typed(() => { b.term.input(d.data, true); }); break;
      case 'intent':
        // Resize mode's steps stay on the page until the layout comes back with them.
        if (d.intent.kind === 'resizes' && layout !== null && area !== null && focus !== null) holdWritten(previewResize(layout, focus, d.intent.steps, area).layout);
        bridge.say({ kind: 'intent', intent: d.intent, via: 'key' });
        break;
      case 'scrollback': if (b !== null) bridge.say({ kind: 'scrollback', pane: b.pane, ask: d.ask }); break;
      case 'find': if (b !== null) find(b, d.query, d.back, d.fresh); break;
      case 'unfind': if (b !== null) unfind(b); break;
      case 'scroll':
        if (b === null) break;
        if ('lines' in d) b.term.scrollLines(d.lines);
        else if ('pages' in d) b.term.scrollPages(d.pages);
        else if (d.to === 'top') b.term.scrollToTop();
        else b.term.scrollToBottom();
        break;
    }
  };
  /**
   * Scroll mode's search on a box: every match marked, the next one up or down selected and
   * scrolled to, and the bar told where it is. The addon goes on from the selection, so a
   * search just typed drops it first, and starts from the bottom. The addon is loaded for a
   * search and let go after it, which also stops the search it does again after output.
   */
  const find = (b: Box, query: string, back: boolean, fresh: boolean) => {
    if (b.search === null) {
      const s = new SearchAddon({ highlightLimit: findLimit });
      b.term.loadAddon(s);
      s.onDidChangeResults((r) => {
        b.found = { index: r.resultIndex, count: r.resultCount };
        if (b === focused()) drawBar();
      });
      b.search = s;
    }
    if (fresh) b.term.clearSelection();
    const p = palette();
    const decorations = { matchBackground: p.raised, matchOverviewRuler: p.comment, activeMatchBackground: p.raised, activeMatchBorder: p.orange, activeMatchColorOverviewRuler: p.orange };
    const o = { ...findOptions(query), decorations };
    if (back) b.search.findPrevious(query, o); else b.search.findNext(query, o);
  };
  /** The addon let go, with its marks; the selection, its match, stays. */
  const dropSearch = (b: Box) => {
    b.search?.dispose();
    b.search = null;
    b.found = null;
  };
  const unfind = (b: Box) => {
    dropSearch(b);
    b.term.clearSelection();
    drawBar();
  };
  /** The box a mode's search is on, and its query, if it has one. */
  const searched = (m: PageMode): { b: Box; query: string } | null => {
    if ((m.kind !== 'scroll' && m.kind !== 'search') || m.query === undefined) return null;
    const b = boxes.get(m.pane);
    return b === undefined || b.search === null ? null : { b, query: m.query };
  };
  // Day or Night: the addon marks again only for another query, so the search is made again
  // where it is, in the new colours (its first try is the match selected).
  day.addEventListener('change', () => {
    const s = searched(keys.mode);
    if (s === null) return;
    dropSearch(s.b);
    find(s.b, s.query, true, false);
  });

  /** The bar says the mode; resize mode's steps move the boxes; the key element follows a rename. */
  const modeChanged = () => {
    if (cell !== null && area !== null) place(); else drawBar();
    placeInput();
  };

  // The key input has the keys, in its own element: no xterm.js textarea ever gets one. When an
  // xterm.js asks for focus the input element takes it, and the focused pane's xterm.js hears
  // its textarea gain and lose focus as that element does, so its cursor follows.
  const input = () => document.getElementById(keyInputNames.element);
  const isTextarea = (t: EventTarget | null) => all().some((b) => b.term.textarea === t);
  let hasKeys = false;
  for (const type of ['focus', 'blur'] as const) {
    document.addEventListener(type, (ev) => {
      if (isTextarea(ev.target) && ev.isTrusted) {
        ev.stopImmediatePropagation();
        if (type === 'focus') input()?.focus();
        return;
      }
      if (ev.target instanceof Element && ev.target.id === keyInputNames.element) {
        hasKeys = type === 'focus';
        focusInput();
        // A prefix left waiting (⌃Space, then another window) would take a key typed later.
        if (type === 'blur' && keys.mode.kind === 'prefix') { keys.reset(); modeChanged(); }
      }
    }, true);
  }
  /** Which xterm.js draws its cursor as focused: the focused pane's, while the page has the keys. */
  let cursorOn: Box | null = null;
  const focusInput = () => {
    const want = hasKeys ? focused() : null;
    if (cursorOn === want) return;
    cursorOn?.term.textarea?.dispatchEvent(new FocusEvent('blur'));
    cursorOn = want;
    want?.term.textarea?.dispatchEvent(new FocusEvent('focus'));
  };
  /** The input element on the focused pane's cursor, in the terminal's font: an input method's candidates come up there. */
  const placeInput = () => {
    // Renaming: on the end of the name being typed, in the bar's font.
    const draft = keys.mode.kind === 'rename' ? bar.querySelector('.tab.renaming .draft') : keys.mode.kind === 'search' ? bar.querySelector('.mode .draft') : null;
    const key = input();
    if (draft !== null && key !== null) {
      const r = draft.getBoundingClientRect(), s = key.style, cs = getComputedStyle(bar);
      s.left = `${String(r.right)}px`;
      s.top = `${String(bar.getBoundingClientRect().top)}px`;
      s.height = s.lineHeight = cs.height;
      s.fontFamily = cs.fontFamily;
      s.fontSize = cs.fontSize;
      s.color = palette().text;
      // An input method's word covers the tabs after it rather than mix with their names.
      s.background = cs.backgroundColor;
      return;
    }
    const el = key, b = focused(), screen = b?.el.querySelector('.xterm-screen');
    if (el === null || b === null || screen === null || screen === undefined) return;
    const r = screen.getBoundingClientRect();
    const cw = r.width / b.term.cols, ch = r.height / b.term.rows;
    const buf = b.term.buffer.active;
    const row = Math.min(Math.max(buf.cursorY + buf.baseY - buf.viewportY, 0), b.term.rows - 1);
    const s = el.style, c = colours();
    s.left = `${String(r.left + buf.cursorX * cw)}px`;
    s.top = `${String(r.top + row * ch)}px`;
    s.height = s.lineHeight = `${String(ch)}px`;
    s.fontFamily = terminalLook.font;
    s.fontSize = `${String(fontSize)}px`;
    s.color = c.foreground ?? '';
    s.background = c.background ?? '';
  };

  // The bar, the lines and the area's edge take no focus from the key input: the keys stay
  // with the page. A pane takes it back itself.
  for (const el of [bar, areaEl]) {
    el.addEventListener('mousedown', (ev) => { if (!(ev.target instanceof Element && ev.target.closest('.pane') !== null)) ev.preventDefault(); });
  }

  // ⌘C: the selection, as text: the focused pane's, else another's.
  document.addEventListener('copy', (ev) => {
    const b = [focused(), ...shownBoxes()].find((x) => x?.term.hasSelection() === true) ?? null;
    if (b === null || ev.clipboardData === null) return;
    ev.clipboardData.setData('text/plain', b.term.getSelection());
    ev.preventDefault();
  });

  // MARK: Each pane's terminal

  /** A box's terminal, wired to main and to its own view. */
  function wire(b: Box): void {
    const { term } = b;
    term.onData((data) => { say(b, data, false); });
    term.onBinary((data) => { say(b, data, true); });
    // Main's paste (`pageCalls.paste`: a test's pasteboard, the paths of dropped files) is the
    // person's too, and goes through the prefix and its modes as ⌘V does.
    const paste = term.paste.bind(term);
    b.paste = (text) => { typed(() => { paste(text); }); };
    term.paste = (text) => { take({ kind: 'paste', text }); };
    term.attachCustomKeyEventHandler(() => false);
    if (term.textarea !== undefined) term.textarea.focus = (options?: FocusOptions) => { input()?.focus(options); };
    term.onRender(() => { if (b === focused()) placeInput(); });

    // A replay holds what the program asked when its output was first written, and a pane
    // another terminal has is answered there. A handler that returns true stops xterm.js's own answer.
    const swallow = () => !b.view.answers;
    const P = term.parser;
    for (const id of [
      { final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' },
      { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }, { prefix: '>', final: 'q' },
    ]) P.registerCsiHandler(id, swallow);
    P.registerCsiHandler({ final: 't' }, (params) => swallow() && typeof params[0] === 'number' && windowReports.includes(params[0]));
    for (const n of [4, 10, 11, 12]) P.registerOscHandler(n, (d) => swallow() && d.split(';').includes('?'));
    P.registerDcsHandler({ intermediates: '$', final: 'q' }, swallow);
    // The kitty keyboard protocol's flags, which xterm.js 6.0 doesn't keep (`KittyKeys`).
    const n = (p: number | number[] | undefined, or: number) => (typeof p === 'number' && p > 0 ? p : or);
    P.registerCsiHandler({ prefix: '>', final: 'u' }, (p) => { b.kitty.push(alt(b), n(p[0], 0)); return true; });
    P.registerCsiHandler({ prefix: '<', final: 'u' }, (p) => { b.kitty.pop(alt(b), n(p[0], 1)); return true; });
    P.registerCsiHandler({ prefix: '=', final: 'u' }, (p) => { b.kitty.set(alt(b), n(p[0], 0), n(p[1], 1)); return true; });
    P.registerCsiHandler({ prefix: '?', final: 'u' }, () => {
      if (b.view.answers) bridge.say({ kind: 'typed', pane: b.pane, data: b.kitty.report(alt(b)), binary: false, answer: true });
      return true;
    });
    // An agent asks it before it reports what it does (M7 step 7), as zellij answers.
    P.registerOscHandler(7501, (d) => {
      const a = statusQueryAnswer(d, b.statusEnds.take());
      if (a !== null && b.view.answers) bridge.say({ kind: 'typed', pane: b.pane, data: a, binary: false, answer: true });
      return true;
    });
    // A program's copy (OSC 52) reaches the Mac's clipboard, as from zellij's page; it never
    // reads it. Not during a replay, which holds every copy the program ever made.
    P.registerOscHandler(52, (d) => {
      const text = osc52Copy(d);
      if (text !== null && b.view.passes(false)) bridge.tell({ copy: text });
      return true;
    });
    // A full reset (ESC c) is the keyboard's too; xterm.js does the rest.
    P.registerEscHandler({ final: 'c' }, () => { b.kitty.reset(); return false; });
  }

  // MARK: Main's events

  const sayDrawn = (b: Box) => {
    if (b.drawnTimer !== null) window.clearTimeout(b.drawnTimer);
    b.drawnTimer = null;
    if (b.drawn > 0 && !b.dropped) bridge.say({ kind: 'drawn', pane: b.pane, bytes: b.drawn });
    b.drawn = 0;
  };
  const wrote = (b: Box, bytes: number) => {
    b.drawn += bytes;
    if (b.drawn >= drawnEvery) sayDrawn(b);
    else b.drawnTimer ??= window.setTimeout(() => { sayDrawn(b); }, drawnEveryMs);
    // The app's own writes into this pane (`tessera send`, `keys`) follow what the program asked.
    const m = b.term.modes;
    if (m.bracketedPasteMode !== b.bracketed || m.applicationCursorKeysMode !== b.appCursor) {
      b.bracketed = m.bracketedPasteMode;
      b.appCursor = m.applicationCursorKeysMode;
      bridge.say({ kind: 'modes', pane: b.pane, bracketed: b.bracketed, appCursor: b.appCursor });
    }
  };
  function act(b: Box, d: PageDo): void {
    switch (d.do) {
      case 'reset':
        b.term.reset();
        b.kitty.reset();
        break;
      case 'resize': resizeTo(b, d.cols, d.rows); break;
      case 'fit': fitBox(b); break;
      case 'strip': {
        const text = b.view.strip;
        b.strip.textContent = text ?? '';
        b.strip.hidden = text === null;
        b.strip.classList.toggle('over', b.view.stripOver);
        // The line takes a row from the terminal once its pane has ended.
        fitBox(b);
        break;
      }
      case 'note':
        if (b.noteTimer !== null) window.clearTimeout(b.noteTimer);
        b.noteTimer = window.setTimeout(() => { b.noteTimer = null; for (const next of b.view.noteDone()) act(b, next); }, noteMs);
        break;
      // Once it is on screen, not when it was decided; and after the count of what was drawn
      // before it, which main waits for.
      case 'endShown': {
        const gen = d.gen;
        requestAnimationFrame(() => { if (b.dropped) return; sayDrawn(b); bridge.say({ kind: 'endShown', pane: b.pane, gen }); });
        break;
      }
    }
  }
  const paneEvent = (b: Box, e: PaneEvent) => {
    if (e.kind === 'output') {
      const bytes = e.bytes;
      b.statusEnds.read(bytes);
      b.term.write(bytes, () => { wrote(b, bytes.length); });
      return;
    }
    // A replay starts the terminal afresh: nothing written yet is from after it.
    if (e.kind === 'replay') { waiting = null; stripPage(); b.statusEnds.reset(); }
    b.term.write('', () => { for (const d of b.view.apply(e)) act(b, d); });
  };

  /** The page's own line: why it waits while nothing is fed, or that the session has gone. */
  const stripPage = () => {
    const text = pageLine({ gone: over, panes: shownBoxes().length, layoutKnown: layout !== null, waiting, paneSays: solo !== null && layout === null && solo.view.strip !== null });
    pageStrip.textContent = text ?? '';
    pageStrip.hidden = text === null;
  };

  bridge.onEvent((e) => {
    switch (e.kind) {
      case 'layout':
        layout = e.layout;
        focus = e.focus;
        waiting = null;
        dropWritten();
        {
          // A mode whose tab or pane is no longer the focus ends; a pane scrolled goes back down.
          const left = keys.follow(focus);
          if (left?.kind === 'scroll' || left?.kind === 'search') boxes.get(left.pane)?.term.scrollToBottom();
          // Only a search's: a selection made in plain scroll mode stays, as it would anywhere.
          const s = left === null ? null : searched(left);
          if (s !== null) unfind(s.b);
        }
        // The page's one pane, measured with but never fed, becomes the focused one's. One fed
        // already (as the session's first pane, with no session's channel) keeps its pane.
        if (solo !== null && solo.pane === 0 && focus !== null && !boxes.has(focus.pane) && boxes.size === 1) {
          boxes.delete(solo.pane);
          solo.pane = focus.pane;
          boxes.set(solo.pane, solo);
        }
        solo = null;
        place();
        return;
      case 'pane': {
        // Once the layout is known, only the session's panes have a terminal: what comes late
        // for one no longer there is dropped.
        const b = layout === null ? soloFor(e.pane) : boxes.get(e.pane);
        if (b !== undefined) paneEvent(b, e.e);
        return;
      }
      case 'gone':
        over = true;
        for (const b of all()) paneEvent(b, { kind: 'gone' });
        stripPage();
        // Nothing is left for a mode to act on, nor a search's marks.
        if (keys.mode.kind !== 'typing') {
          const s = searched(keys.mode);
          if (s !== null) unfind(s.b);
          keys.reset();
          modeChanged();
        }
        return;
      case 'waiting':
        waiting = e.text;
        stripPage();
        return;
      case 'note': {
        const b = focused();
        if (b !== null) paneEvent(b, { kind: 'refused', what: 'intent', why: '', text: e.text });
        return;
      }
    }
  });

  // The page's one pane, there from the start: the area is measured with its terminal.
  solo = makeBox(0);
  boxes.set(0, solo);
  paint();
  if (document.readyState === 'complete') watch(); else window.addEventListener('load', watch, { once: true });

  Object.defineProperty(window, 'term', { get: () => focused()?.term, configurable: true });
  window.__panes = {
    get view() { return focused()?.view ?? new PaneView(); },
    get kitty() { return focused()?.kitty ?? new KittyKeys(); },
    renderer: () => focused()?.renderer ?? 'dom',
    shown: () => shownBoxes().filter((b) => boxes.get(b.pane) === b).map((b) => ({ pane: b.pane, ...b.rect, termCols: b.term.cols, termRows: b.term.rows, focused: b === focused() })),
    tabs: () => shown.tabs.map((t) => ({ title: t.title, shown: t.shown })),
    lines: () => shown.lines,
    area: () => area,
    cell: () => cell,
    sizes: () => [...sizes],
    mode: () => modeLabel(keys.mode, focused()?.found ?? null),
    text: (pane) => {
      const t = boxes.get(pane)?.term;
      if (t === undefined) return null;
      const b = t.buffer.active, rows: string[] = [];
      for (let y = 0; y < t.rows; y++) rows.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '');
      return rows.join('\n');
    },
  };
}

const bridge = window.panes;
const [bar, area, stage, lines, strip] = ['bar', 'area', 'stage', 'lines', 'strip'].map((id) => document.getElementById(id));
if (bridge !== undefined && bar && area && stage && lines && strip) start(bridge, { bar, area, stage, lines, strip });
