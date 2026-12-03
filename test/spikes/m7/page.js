// The spike's page (M7 step 4; not the app): one xterm.js, fed by its main from a holder.
// window.spike is what the spec reads and drives.
/* global Terminal, holder */
const cfg = JSON.parse(new URLSearchParams(location.search).get('cfg'));
const term = new Terminal({
  cols: cfg.cols, rows: cfg.rows, scrollback: 50000, allowProposedApi: true,
  fontFamily: 'Menlo, monospace', fontSize: 13,
  theme: { background: '#21222c', foreground: '#f8f8f2' },
});
term.open(document.getElementById('t'));
const stateEl = document.getElementById('state');

const st = { atReplay: null, connected: false, replaying: false, written: 0, lastWriteAt: 0, replay: null, restores: 0, lastRestore: null, exited: null, inputs: 0 };

// Terminal queries in the output. With tmux, tmux has answered them already (they still come
// through in %output), so xterm.js answering too would type a second reply into the program.
// With `hold`, the replay holds old queries: xterm.js answers only live ones. An observer never
// answers. Each handler that returns true stops xterm.js's own.
const swallow = () => cfg.observer || (cfg.holder === 'tmux' && cfg.swallow !== false) || st.replaying;
const P = term.parser;
for (const id of [{ final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' },
  { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }, { prefix: '>', final: 'q' }]) {
  P.registerCsiHandler(id, () => swallow());
}
P.registerCsiHandler({ final: 't' }, (params) => swallow() && [11, 13, 14, 15, 16, 18, 19, 20, 21].includes(params[0]));
for (const n of [4, 10, 11, 12]) P.registerOscHandler(n, (d) => swallow() && d.split(';').includes('?'));
P.registerDcsHandler({ intermediates: '$', final: 'q' }, () => swallow());

let fromHolder = false;   // a resize the holder asked for, not to be sent back
// Typed during a replay: sent once it ends. (Replies to the replay's old queries never get here:
// the handlers above swallow them while it runs.)
const typed = [];
const send = (d, binary) => {
  if (cfg.observer) return;
  if (st.replaying) { typed.push([d, binary]); return; }
  st.inputs++;
  holder.input(d, binary);
};
term.onData((d) => { send(d, false); });
term.onBinary((d) => { send(d, true); });
const flushTyped = () => { for (const [d, b] of typed.splice(0)) send(d, b); };
term.onResize(({ cols, rows }) => { if (!fromHolder && !cfg.observer) holder.resize(cols, rows); });

// xterm.js parses writes later, in order; a resize or reset has to land between the same writes
// it came between, so it runs from a write's callback.
const after = (fn) => term.write('', fn);
const resizeTo = (cols, rows) => {
  if (term.cols === cols && term.rows === rows) return;
  fromHolder = true;
  try { term.resize(cols, rows); } finally { fromHolder = false; }
};

holder.on('out', (b) => { st.written += b.length; st.lastWriteAt = Date.now(); term.write(b); });
holder.on('size', ({ cols, rows, always }) => { if (always || cfg.observer || st.replaying) after(() => { resizeTo(cols, rows); }); });
// How long until the page has drawn what came back, from when the main began receiving it.
holder.on('replay', ({ on, info }) => {
  if (on) { st.replaying = true; st.replayStart = Date.now(); after(() => { term.reset(); }); return; }
  // The screen as the replay alone left it, before anything typed or written after.
  after(() => { st.replaying = false; st.replay = { ...info, drawnMs: Date.now() - st.replayStart }; st.atReplay = screenNow(); flushTyped(); show(); });
});
// tmux: the screen as tmux has it, written into a cleared terminal of the pane's size.
holder.on('restore', ({ bytes, cols, rows, ms }) => {
  st.replaying = true;
  const at = Date.now();
  after(() => { term.reset(); resizeTo(cols, rows); });
  term.write(bytes);
  after(() => { st.replaying = false; st.restores++; st.lastRestore = { cols, rows, ms, bytes: bytes.length, drawnMs: ms + Date.now() - at }; st.atReplay = screenNow(); flushTyped(); show(); });
});
holder.on('state', (s) => { st.connected = s.connected; if (s.exited !== undefined) st.exited = s.exited; show(); });
function show() { stateEl.textContent = `${cfg.holder}${cfg.observer ? ' observer' : ''} ${st.connected ? 'connected' : 'not connected'}`; }

const rowText = (buf, y) => buf.getLine(y)?.translateToString(true) ?? '';
/** What the terminal shows: text, cursor, size, which screen, and each row's colours and styles. */
function screenNow() {
  const b = term.buffer.active;
  const lines = [];
  const attrs = [];
  const cell = b.getNullCell();
  for (let y = 0; y < term.rows; y++) {
    const line = b.getLine(b.baseY + y);
    lines.push(line?.translateToString(true) ?? '');
    // Each row's colours and styles, as runs: what text alone wouldn't show.
    let sig = '';
    let last = '';
    let n = 0;
    for (let x = 0; line && x < term.cols; x++) {
      line.getCell(x, cell);
      const f = [cell.isBold(), cell.isItalic(), cell.isDim(), cell.isUnderline(), cell.isInverse(), cell.isInvisible(), cell.isStrikethrough()].map((v) => (v ? 1 : 0)).join('');
      const k = `${cell.getFgColorMode()}:${cell.getFgColor()}/${cell.getBgColorMode()}:${cell.getBgColor()}/${f}`;
      if (k === last) n++;
      else { if (n) sig += `${last}*${n} `; last = k; n = 1; }
    }
    if (n) sig += `${last}*${n}`;
    attrs.push(sig);
  }
  return { cols: term.cols, rows: term.rows, alt: b.type === 'alternate', cursor: { x: b.cursorX, y: b.cursorY }, lines, attrs, length: term.buffer.normal.length };
}

window.spike = {
  st, term,
  screen: screenNow,
  history(n) {
    const b = term.buffer.normal;
    const out = [];
    for (let y = Math.max(0, b.length - n); y < b.length; y++) out.push(rowText(b, y));
    return out;
  },
  modes() { return { ...term.modes, alt: term.buffer.active.type === 'alternate' }; },
  resize(cols, rows) { term.resize(cols, rows); },
  type(text) { term.input(text, true); },
  // tmux: through tmux's paste buffer, which brackets the paste if the program asked; xterm.js
  // doesn't know whether it did once the screen came from capture-pane.
  paste(text) { if (cfg.holder === 'tmux') holder.paste(text); else term.paste(text); },
  /** Where a cell is, in the page's pixels, for a mouse click. */
  cellAt(x, y) {
    const r = term.element.querySelector('.xterm-screen').getBoundingClientRect();
    return { x: r.left + (x + 0.5) * (r.width / term.cols), y: r.top + (y + 0.5) * (r.height / term.rows) };
  },
  settled: (ms) => new Promise((res) => { const t = () => { if (Date.now() - st.lastWriteAt >= ms) after(res); else setTimeout(t, 25); }; t(); }),
};
term.focus();
show();
holder.ready(term.cols, term.rows);
