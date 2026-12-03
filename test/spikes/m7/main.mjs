// M7 step 4's spike (not the app): xterm.js in a window of its own, fed by a holder of
// sessions: tmux's control mode, or `hold` (hold/). Run by test/spikes/m7/holders.spec.ts,
// configured through SPIKE_CONFIG (JSON):
//   dir       a folder of its own for Electron's data
//   xterm     a folder with xterm.js and xterm.css
//   holder    'tmux' | 'hold'
//   argv      what to run to reach the holder: `tmux … -C attach -t s`, `hold attach -s SOCK`,
//             either one behind `ssh`
//   env       its environment
//   cols, rows  the terminal's size to start with
//   observer  watch only: no keys, its size doesn't count, and it never answers queries (the
//             spec's reference: a client attached all along, to compare a reattached one with)
//   swallow   tmux only: false lets xterm.js answer queries tmux has answered already
import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { HoldClient } from './holdc.mjs';
import { ControlClient, sendKeysCommands } from './tmuxcc.mjs';

const here = import.meta.dirname;
const cfg = JSON.parse(process.env.SPIKE_CONFIG ?? '{}');
app.setPath('userData', join(cfg.dir, 'data'));
const spike = { events: [], connects: 0, transportPid: null, size: null };
globalThis.spike = spike;
const log = (what, more = {}) => { spike.events.push({ at: Date.now(), what, ...more }); };

let win = null;
const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };

// tmux's pane state, read with the screen to put a fresh xterm.js where tmux's emulator is.
const FIELDS = ['pane_id', 'pane_width', 'pane_height', 'alternate_on', 'alternate_saved_x', 'alternate_saved_y',
  'cursor_x', 'cursor_y', 'cursor_flag', 'insert_flag', 'keypad_cursor_flag', 'keypad_flag', 'mouse_standard_flag',
  'mouse_button_flag', 'mouse_all_flag', 'mouse_sgr_flag', 'mouse_utf8_flag', 'origin_flag', 'wrap_flag',
  'scroll_region_upper', 'scroll_region_lower', 'history_size'];
const FORMAT = FIELDS.map((f) => `#{${f}}`).join(' ');
const parseFlags = (line) => {
  const v = line.toString('latin1').split(' ');
  const o = {};
  FIELDS.forEach((f, i) => { o[f] = f === 'pane_id' ? v[i] : Number(v[i]); });
  return o;
};

const ESC = '\x1b';
/**
 * What to write into a cleared xterm.js of the pane's size so it shows what tmux shows:
 * the history and the main screen as joined lines (so xterm.js wraps them where tmux did, and
 * can reflow them later), then the alternate screen by row, then the cursor and the modes tmux
 * reports. Not reported, so not restored: bracketed paste (pastes go through tmux, which
 * brackets them itself), focus reporting, the SGR attributes at the cursor, and the cursor's
 * shape.
 */
function restoreBytes(f, normal, alt) {
  const parts = [];
  const lines = (blk) => {
    const l = blk.lines.map((b) => b.toString('utf8'));
    return l;
  };
  parts.push(lines(normal).map((l) => `${ESC}[0m${l}`).join('\r\n'));
  if (f.alternate_on && alt) {
    parts.push(`${ESC}[0m${ESC}[${f.alternate_saved_y + 1};${f.alternate_saved_x + 1}H${ESC}[?1049h`);
    lines(alt).forEach((l, i) => { if (l !== '') parts.push(`${ESC}[${i + 1};1H${ESC}[0m${l}`); });
  }
  parts.push(`${ESC}[0m`);
  if (f.scroll_region_upper !== 0 || f.scroll_region_lower !== f.pane_height - 1) parts.push(`${ESC}[${f.scroll_region_upper + 1};${f.scroll_region_lower + 1}r`);
  if (f.origin_flag) parts.push(`${ESC}[?6h`);
  if (!f.wrap_flag) parts.push(`${ESC}[?7l`);
  if (f.insert_flag) parts.push(`${ESC}[4h`);
  if (f.keypad_cursor_flag) parts.push(`${ESC}[?1h`);
  if (f.keypad_flag) parts.push(`${ESC}=`);
  if (f.mouse_standard_flag) parts.push(`${ESC}[?1000h`);
  if (f.mouse_button_flag) parts.push(`${ESC}[?1002h`);
  if (f.mouse_all_flag) parts.push(`${ESC}[?1003h`);
  if (f.mouse_utf8_flag) parts.push(`${ESC}[?1005h`);
  if (f.mouse_sgr_flag) parts.push(`${ESC}[?1006h`);
  const y = f.origin_flag ? f.cursor_y - f.scroll_region_upper : f.cursor_y;
  parts.push(`${ESC}[${y + 1};${f.cursor_x + 1}H`);
  if (!f.cursor_flag) parts.push(`${ESC}[?25l`);
  return Buffer.from(parts.join(''), 'utf8');
}

/** tmux's quoting inside double quotes for any text: controls and the specials as \ooo. */
const tmuxString = (s) => `"${[...s].map((c) => {
  const n = c.codePointAt(0);
  return n < 0x20 || n === 0x7f || '"\\$~#;'.includes(c) ? `\\${n.toString(8).padStart(3, '0')}` : c;
}).join('')}"`;

class TmuxSide {
  constructor() { this.c = null; this.pane = null; this.live = false; this.queued = []; }

  connect(cols, rows) {
    const c = new ControlClient(cfg.argv, cfg.env);
    this.c = c;
    this.live = false;
    spike.connects++;
    spike.transportPid = c.pid;
    log('connect', { pid: c.pid });
    c.on('output', (p, b) => { if (this.live && p === this.pane && c === this.c) send('out', b); });
    c.on('notification', (n) => {
      // One window of one pane: its size is the window's.
      const m = /^%layout-change @\d+ [0-9a-f]+,(\d+)x(\d+),/.exec(n);
      if (m && c === this.c) { spike.size = { cols: Number(m[1]), rows: Number(m[2]) }; send('size', spike.size); }
      if (n.startsWith('%exit')) log('tmux-exit', { n });
    });
    c.on('exit', (code) => {
      log('exit', { code, stderr: c.stderr.slice(0, 500) });
      if (c === this.c) { this.live = false; send('state', { connected: false }); }
    });
    void this.restore(c, cols, rows);
  }

  async restore(c, cols, rows) {
    const t0 = Date.now();
    if (!cfg.observer) await c.command(`refresh-client -C ${cols}x${rows}`);
    for (let tries = 0; tries < 5 && !c.closed; tries++) {
      const first = await c.command(`list-panes -F '${FORMAT}'`);
      if (!first.ok || first.lines.length === 0) { log('restore-failed', { why: first.lines.map(String).join(' ') }); return; }
      const guess = parseFlags(first.lines[0]);
      const p = guess.pane_id;
      // The pane's state and screen at one instant: tmux runs a line's commands one after the
      // other, with no output in between, and sends no notification inside a reply.
      const cmds = [`list-panes -t ${p} -F '${FORMAT}'`];
      if (guess.alternate_on) cmds.push(`capture-pane -p -e -J -S - -E -1 -t ${p}`, `capture-pane -p -e -J -a -t ${p}`, `capture-pane -p -e -N -t ${p}`);
      else cmds.push(`capture-pane -p -e -J -S - -E - -t ${p}`);
      let done = false;
      await c.commands(cmds.join(' ; '), cmds.length, (blocks) => {
        if (blocks.length !== cmds.length || blocks.some((b) => !b.ok)) return;
        const f = parseFlags(blocks[0].lines[0]);
        if (f.alternate_on !== guess.alternate_on) return;   // switched in between: again
        // With no history, `-S - -E -1` answers the screen's first row, not nothing.
        const normal = f.alternate_on ? { lines: [...(f.history_size > 0 ? blocks[1].lines : []), ...blocks[2].lines] } : blocks[1];
        const bytes = restoreBytes(f, normal, f.alternate_on ? blocks[3] : null);
        // Before any output after the reply: that output is newer than the capture.
        this.pane = p;
        this.live = true;
        for (const q of this.queued.splice(0)) q();
        spike.size = { cols: f.pane_width, rows: f.pane_height };
        send('restore', { bytes, cols: f.pane_width, rows: f.pane_height, ms: Date.now() - t0 });
        // tmux answers a program's colour queries itself, and can't ask a control client: the
        // app tells it the colours, per pane.
        if (cfg.colours !== false) {
          for (const [n, rgb] of [[10, 'f8f8/f8f8/f2f2'], [11, '2121/2222/2c2c']]) {
            const line = `refresh-client -r ${tmuxString(`${p}:${ESC}]${String(n)};rgb:${rgb}${ESC}\\`)}`;
            void c.command(line).then((r) => { log('colours', { line, ok: r.ok, reply: r.lines.map(String) }); });
          }
        }
        send('state', { connected: true });
        log('restored', { ms: Date.now() - t0, bytes: bytes.length, history: f.history_size, alt: f.alternate_on });
        done = true;
      });
      if (done) return;
    }
  }

  // Keys, pastes and resizes before the screen is restored wait for it, in order.
  later(fn) { if (this.live) fn(); else this.queued.push(fn); }

  input(bytes) {
    this.later(() => { for (const cmd of sendKeysCommands(this.pane, bytes)) void this.c.command(cmd); });
  }

  paste(text) {
    // `--`: a paste may start with "-".
    this.later(() => { void this.c.commands(`set-buffer -b tessera -- ${tmuxString(text)} ; paste-buffer -p -d -b tessera -t ${this.pane}`, 2); });
  }

  resize(cols, rows) { this.later(() => { void this.c.command(`refresh-client -C ${cols}x${rows}`); }); }
  drop() { this.c?.kill(); }
  close() { this.c?.close(); }
}

class HoldSide {
  constructor() { this.h = null; }

  connect(cols, rows) {
    const h = new HoldClient(cfg.argv, cfg.env);
    this.h = h;
    const t0 = Date.now();
    spike.connects++;
    spike.transportPid = h.pid;
    log('connect', { pid: h.pid });
    send('replay', { on: true });
    let bytes = 0;
    // The replay's output goes to the page in runs, not a message per frame: an agent's small
    // writes are kept as a record each.
    let run = [];
    let replaying = true;
    const flush = () => { if (run.length) { send('out', Buffer.concat(run)); run = []; } };
    h.on('frame', (t, p) => {
      if (h !== this.h) return;
      if (t === 'o') { bytes += p.length; if (replaying) run.push(Buffer.from(p)); else send('out', p); return; }
      flush();
      if (t === 'z') { spike.size = { cols: p.readUInt16BE(0), rows: p.readUInt16BE(2) }; send('size', spike.size); }
      else if (t === 'l') {
        replaying = false;
        const info = { ...JSON.parse(p.toString()), ms: Date.now() - t0, replayBytes: bytes };
        log('replayed', info);
        send('replay', { on: false, info });
        send('state', { connected: true });
      } else if (t === 'x') { log('program-exited', { status: p.toString() }); send('state', { connected: false, exited: p.toString() }); }
    });
    h.on('exit', (code) => {
      log('exit', { code, stderr: h.stderr.slice(0, 500) });
      if (h === this.h) send('state', { connected: false });
    });
    h.hello({ observer: cfg.observer === true, cols, rows, redraw: cfg.redraw ?? 'auto' });
  }

  input(bytes) { this.h?.input(bytes); }
  paste(text) { this.h?.input(Buffer.from(text)); }
  resize(cols, rows) { this.h?.resize(cols, rows); }
  drop() { this.h?.kill(); }
  close() { this.h?.close(); }
}

const side = cfg.holder === 'tmux' ? new TmuxSide() : new HoldSide();
let size = { cols: cfg.cols, rows: cfg.rows };
// For the spec: the connection dropped (as ssh does), and connecting again.
globalThis.spikeDrop = () => { side.drop(); };
globalThis.spikeReconnect = () => { side.connect(size.cols, size.rows); };

ipcMain.on('ready', (_e, s) => { size = s; side.connect(s.cols, s.rows); });
ipcMain.on('input', (_e, { data, binary }) => { side.input(Buffer.from(data, binary ? 'latin1' : 'utf8')); });
ipcMain.on('resize', (_e, s) => { size = s; side.resize(s.cols, s.rows); });
ipcMain.on('paste', (_e, text) => { side.paste(text); });

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1000, height: 640, show: false, paintWhenInitiallyHidden: true, backgroundColor: '#21222c',
    webPreferences: { preload: join(here, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  void win.loadFile(join(here, 'page.html'), {
    query: { xterm: cfg.xterm, cfg: JSON.stringify({ holder: cfg.holder, observer: cfg.observer === true, cols: cfg.cols, rows: cfg.rows, swallow: cfg.swallow }) },
  });
});
app.on('before-quit', () => { side.close(); });
app.on('window-all-closed', () => { app.quit(); });
