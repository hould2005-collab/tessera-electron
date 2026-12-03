// The app's own terminal page (M7 step 5, commit 4): one hold pane in an xterm.js that fills the
// view. `window.panes` comes from its preload (src/preload/panes.ts).
//
// It carries out what src/core/pane-page.ts decides: every event from main is applied from a
// write's callback, so a reset or a resize lands between the same output it came between, and
// whether the terminal answers a program is the state at that place in the output.

import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './panes.css';
import { palettes } from '../core/appearance';
import type { KeyPress } from '../core/keys';
import { maxWrite } from '../core/hold-frames';
import { refusedText } from '../core/pane-feed';
import { drawnEvery, drawnEveryMs, KittyKeys, noteMs, paneKeyBytes, paneScrollback, PaneView, usablePane, type PageDo, type PanesBridge } from '../core/pane-page';
import { fontSizes, terminalLook } from '../core/terminal-look';
import { keyInputNames } from '../core/terminal-page';

declare global {
  interface Window {
    panes?: PanesBridge;
    /** As in zellij's page: main's calls (`pageCalls`) and the tests read it. */
    term?: Terminal;
    __zmSetFontDelta?: (delta: number) => void;
    __zmResizeHold?: (on: boolean) => void;
    __zmCursor?: () => [number, number];
    /** For the tests: the page's state. */
    __panes?: { view: PaneView; kitty: KittyKeys; renderer: () => 'webgl' | 'dom' };
  }
}

/** The window reports xterm.js answers itself (CSI t): sizes, title, state. */
const windowReports = [11, 13, 14, 15, 16, 18, 19, 20, 21];

function start(bridge: PanesBridge, host: HTMLElement, strip: HTMLElement): void {
  const day = window.matchMedia('(prefers-color-scheme: light)');
  const colours = () => (day.matches ? terminalLook.light : terminalLook.theme);
  const sized = (delta: number) => Math.min(fontSizes.max, Math.max(fontSizes.min, Math.round(terminalLook.font_size + delta)));

  const term = new Terminal({
    // The Unicode 11 widths are a proposed API.
    allowProposedApi: true,
    scrollback: paneScrollback,
    fontFamily: terminalLook.font,
    fontSize: sized(bridge.fontDelta),
    theme: colours(),
    // OSC 8 links: to the browser or the viewer, as main decides.
    linkHandler: { activate: (_e, text) => { bridge.tell({ open: text }); } },
  });
  // Emoji and CJK take the cells programs count on.
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);

  let renderer: 'webgl' | 'dom' = 'dom';
  try {
    const gl = new WebglAddon();
    // A lost context (the GPU process restarted, too many contexts) leaves a blank canvas:
    // without the addon xterm.js draws with the DOM again.
    gl.onContextLoss(() => { renderer = 'dom'; gl.dispose(); });
    term.loadAddon(gl);
    renderer = 'webgl';
  } catch (e) {
    bridge.tell({ log: 'panes', text: `no WebGL, drawing with the DOM: ${String(e)}` });
  }

  const view = new PaneView();
  const kitty = new KittyKeys();
  const alt = () => term.buffer.active.type === 'alternate';

  // MARK: Looks

  const paint = () => {
    const c = colours(), p = day.matches ? palettes.day : palettes.night;
    term.options.theme = c;
    document.body.style.background = c.background ?? '';
    strip.style.background = p.sunk;
    strip.style.color = p.dim;
  };
  day.addEventListener('change', paint);
  paint();

  // MARK: Size

  /** What the view holds, as last measured. */
  let held: { cols: number; rows: number } | null = null;
  let said = false, holding = false;
  const resizeTo = (cols: number, rows: number) => { if (term.cols !== cols || term.rows !== rows) term.resize(cols, rows); };
  const measure = () => {
    if (holding) return;
    const d = fit.proposeDimensions();
    if (d === undefined || !usablePane(d)) return;
    if (held?.cols === d.cols && held.rows === d.rows) return;
    held = { cols: d.cols, rows: d.rows };
    bridge.say({ kind: said ? 'resize' : 'ready', ...held });
    said = true;
    term.write('', () => { if (view.fits && held !== null) resizeTo(held.cols, held.rows); });
  };
  // Not before the page's styles are in: until then the terminal's box is a line high, and a
  // pane attached at that size has its program draw for it.
  const watch = () => { new ResizeObserver(measure).observe(host); measure(); };
  if (document.readyState === 'complete') watch(); else window.addEventListener('load', watch, { once: true });
  window.__zmResizeHold = (on) => { holding = on; if (!on) measure(); };
  window.__zmSetFontDelta = (delta) => {
    term.options.fontSize = sized(delta);
    // The cell is measured again at the next frame.
    requestAnimationFrame(measure);
  };
  window.__zmCursor = () => [term.buffer.active.cursorX, term.buffer.active.cursorY];

  // MARK: What goes to the program

  /** Set while the person's own input passes through xterm.js, which tells it from the terminal's answers. */
  let typing = false;
  const typed = (f: () => void) => { typing = true; try { f(); } finally { typing = false; } };
  const say = (data: string, binary: boolean) => {
    if (!view.passes(typing)) return;
    // Main refuses it too, but nothing this long is worth sending there to be refused.
    if (data.length > maxWrite) { for (const d of view.apply({ kind: 'refused', what: 'input', why: 'too long', text: refusedText('input', 'too long') })) act(d); return; }
    bridge.say({ kind: 'typed', data, binary, answer: !typing });
  };
  term.onData((data) => { say(data, false); });
  term.onBinary((data) => { say(data, true); });
  // Main's paste (`pageCalls.paste`) is the person's too.
  const paste = term.paste.bind(term);
  term.paste = (text) => { typed(() => { paste(text); }); };

  const pressed = (k: KeyPress) => {
    if (view.closes) {
      if (k.key === 'Enter' && !k.shift && !k.ctrl && !k.alt && !k.meta) bridge.say({ kind: 'close' });
      return;
    }
    const bytes = paneKeyBytes(k, { appCursor: term.modes.applicationCursorKeysMode, kitty: kitty.disambiguates(alt()) });
    if (bytes !== null) typed(() => { term.input(bytes, true); });
  };
  // From the key input in the preload's world (src/preload/key-input.ts).
  document.addEventListener(keyInputNames.event, (ev) => {
    const detail: unknown = (ev as CustomEvent<unknown>).detail;
    if (typeof detail !== 'string') return;
    const m = JSON.parse(detail) as { data?: unknown; paste?: unknown; key?: KeyPress };
    const { data, paste: pasted } = m;
    if (typeof pasted === 'string') term.paste(pasted);
    else if (typeof data === 'string') typed(() => { term.input(data, true); });
    else if (m.key !== undefined) pressed(m.key);
  });

  // The key input has the keys, in its own element: xterm.js's textarea never gets one. When
  // xterm.js asks for focus the input element takes it, and xterm.js hears its textarea gain
  // and lose focus as that element does, so its cursor follows.
  term.attachCustomKeyEventHandler(() => false);
  const input = () => document.getElementById(keyInputNames.element);
  for (const type of ['focus', 'blur'] as const) {
    document.addEventListener(type, (ev) => {
      if (ev.target === term.textarea && ev.isTrusted) {
        ev.stopImmediatePropagation();
        if (type === 'focus') input()?.focus();
        return;
      }
      if (ev.target instanceof Element && ev.target.id === keyInputNames.element) term.textarea?.dispatchEvent(new FocusEvent(type));
    }, true);
  }
  if (term.textarea !== undefined) term.textarea.focus = (options?: FocusOptions) => { input()?.focus(options); };
  /** The input element on the cursor, in the terminal's font: an input method's candidates come up there. */
  const place = () => {
    const el = input(), screen = host.querySelector('.xterm-screen');
    if (el === null || screen === null) return;
    const r = screen.getBoundingClientRect();
    const cw = r.width / term.cols, ch = r.height / term.rows;
    const b = term.buffer.active;
    const row = Math.min(Math.max(b.cursorY + b.baseY - b.viewportY, 0), term.rows - 1);
    const s = el.style, c = colours();
    s.left = `${String(r.left + b.cursorX * cw)}px`;
    s.top = `${String(r.top + row * ch)}px`;
    s.height = s.lineHeight = `${String(ch)}px`;
    s.fontFamily = terminalLook.font;
    s.fontSize = `${String(term.options.fontSize ?? terminalLook.font_size)}px`;
    s.color = c.foreground ?? '';
    s.background = c.background ?? '';
  };
  term.onRender(place);

  // ⌘C: the selection, as text.
  document.addEventListener('copy', (ev) => {
    if (!term.hasSelection() || ev.clipboardData === null) return;
    ev.clipboardData.setData('text/plain', term.getSelection());
    ev.preventDefault();
  });

  // MARK: What the program asks

  // A replay holds what the program asked when its output was first written, and a pane another
  // terminal has is answered there. A handler that returns true stops xterm.js's own answer.
  const swallow = () => !view.answers;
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
  P.registerCsiHandler({ prefix: '>', final: 'u' }, (p) => { kitty.push(alt(), n(p[0], 0)); return true; });
  P.registerCsiHandler({ prefix: '<', final: 'u' }, (p) => { kitty.pop(alt(), n(p[0], 1)); return true; });
  P.registerCsiHandler({ prefix: '=', final: 'u' }, (p) => { kitty.set(alt(), n(p[0], 0), n(p[1], 1)); return true; });
  P.registerCsiHandler({ prefix: '?', final: 'u' }, () => {
    if (view.answers) bridge.say({ kind: 'typed', data: kitty.report(alt()), binary: false, answer: true });
    return true;
  });
  // A full reset (ESC c) is the keyboard's too; xterm.js does the rest.
  P.registerEscHandler({ final: 'c' }, () => { kitty.reset(); return false; });

  // MARK: Main's events

  let pending = 0, timer: number | null = null;
  const sayDrawn = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    if (pending > 0) bridge.say({ kind: 'drawn', bytes: pending });
    pending = 0;
  };
  let bracketed = false, appCursor = false;
  const wrote = (bytes: number) => {
    pending += bytes;
    if (pending >= drawnEvery) sayDrawn();
    else timer ??= window.setTimeout(sayDrawn, drawnEveryMs);
    // The app's own writes into this pane (`tessera send`, `keys`) follow what the program asked.
    const m = term.modes;
    if (m.bracketedPasteMode !== bracketed || m.applicationCursorKeysMode !== appCursor) {
      bracketed = m.bracketedPasteMode;
      appCursor = m.applicationCursorKeysMode;
      bridge.say({ kind: 'modes', bracketed, appCursor });
    }
  };
  let noteTimer: number | null = null;
  function act(d: PageDo): void {
    switch (d.do) {
      case 'reset':
        term.reset();
        kitty.reset();
        break;
      case 'resize': resizeTo(d.cols, d.rows); break;
      case 'fit': if (held !== null) resizeTo(held.cols, held.rows); break;
      case 'strip': {
        const text = view.strip;
        strip.textContent = text ?? '';
        strip.hidden = text === null;
        strip.classList.toggle('over', view.stripOver);
        break;
      }
      case 'note':
        if (noteTimer !== null) window.clearTimeout(noteTimer);
        noteTimer = window.setTimeout(() => { noteTimer = null; for (const next of view.noteDone()) act(next); }, noteMs);
        break;
      // Once it is on screen, not when it was decided; and after the count of what was drawn
      // before it, which main waits for.
      case 'endShown': {
        const gen = d.gen;
        requestAnimationFrame(() => { sayDrawn(); bridge.say({ kind: 'endShown', gen }); });
        break;
      }
    }
  }
  bridge.onEvent((e) => {
    if (e.kind === 'output') {
      const bytes = e.bytes;
      term.write(bytes, () => { wrote(bytes.length); });
      return;
    }
    term.write('', () => { for (const d of view.apply(e)) act(d); });
  });

  window.term = term;
  window.__panes = { view, kitty, renderer: () => renderer };
}

const bridge = window.panes, host = document.getElementById('terminal'), strip = document.getElementById('strip');
if (bridge !== undefined && host !== null && strip !== null) start(bridge, host, strip);
