// A small `hold link` and its sessions in memory, for HoldHolder's tests (no process): it
// answers the frames the app writes as hold does, as far as the app's verbs go (hold/main.go's
// protocol). The real hold is in test/thismac and test/hosts.
import { frame, FrameReader, holdProtocol, maxClientFrame, noPane, onChannel, paneFrame, paneOf, sizeOf, type ChannelFrame } from '../../src/core/hold-frames';
import type { Result } from '../../src/core/cli';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import type { HostDuplex, StreamEnds } from '../../src/host/holder-host';

const json = (v: unknown): Uint8Array => utf8Encode(JSON.stringify(v));
const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const cat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

export interface SimPane {
  id: number;
  /** What a replay brings. */
  history: string;
  /** Everything written to its program. */
  input: string;
  cols: number;
  rows: number;
  ended: boolean;
  status: number;
  /** The channel that drives it. */
  driver: number | null;
  /** Channels attached as standbys, oldest first: the pane goes to the first when its driver goes. */
  standby: number[];
  /** Its program reads nothing: input is refused. */
  full: boolean;
  command: string[];
  folder: string;
}

export interface SimHold {
  duplex(script: string, to: StreamEnds): Promise<Result<HostDuplex>>;
  sessions: Map<string, SimPane[]>;
  pane(session: string, id: number): SimPane;
  /** Adds a session with one running pane. */
  add(session: string, more?: Partial<SimPane>): SimPane;
  /** The program writes: every channel attached to the pane gets it. */
  output(session: string, id: number, text: string): void;
  /** The program ends. */
  end(session: string, id: number, status: number): void;
  /** The pane goes ('g'), and the session with its last. */
  gone(session: string, id: number): void;
  /** The link's process dies. */
  kill(status?: number): void;
  /** How many times the link was started, and whether one runs now. */
  starts: number;
  running: boolean;
  /** The channels open now, by session. */
  channels(): string[];
  /** The panes closed with 'c'. */
  closed: number[];
  /** The colours the app last gave, by session. */
  colours: Map<string, unknown>;
  /** New starts fail with this. */
  refuse: string | null;
  /** It takes what is written and answers nothing (a host that hangs). */
  silent: boolean;
  /** Its pipe is full: writes are kept, and read at `drain`. */
  stalled: boolean;
  drain(): void;
  /** Sends bytes as the link would, to every channel's reader. */
  say(bytes: Uint8Array): void;
  /** Another client changes the layout as input arrives: every channel gets an 'L' before the input is taken or refused. */
  layoutOnInput: boolean;
  /** Marks (`toHold.sync`) go unanswered: a server that stopped reading. */
  mute: boolean;
  /** Called once a channel has been told the session's panes, before it says more. */
  afterHello: ((channel: number) => void) | null;
  /** The server lets a channel's client go, as hold does one that fell too far behind. */
  close(channel: number, why: string): void;
  /** A pane opened by 'N' is announced only at `open`. */
  slowOpen: boolean;
  open(): void;
  protocol: number;
}

export function simHold(): SimHold {
  let to: StreamEnds | null = null;
  let reader = new FrameReader({ channels: true, limit: maxClientFrame });
  /** channel → its session, and the panes it is attached to. */
  let conns = new Map<number, { session: string; greeted: boolean; attached: Set<number> }>();
  const emit = (bytes: Uint8Array) => { const t = to; setImmediate(() => { if (t === to) t?.data(bytes); }); };
  const note = (type: string, channel: number, why = '') => { emit(onChannel(0, frame(type, cat(u32(channel), utf8Encode(why))))); };
  const info = (p: SimPane, tag = '') => ({ id: p.id, command: p.command, folder: p.folder, cols: p.cols, rows: p.rows, ended: p.ended, status: p.ended ? p.status : null, ...(tag === '' ? {} : { tag }) });
  const all = (session: string, f: Uint8Array, only?: number) => {
    for (const [ch, c] of conns) if (c.session === session && (only === undefined || c.attached.has(only))) emit(onChannel(ch, f));
  };
  const drop = (session: string) => {
    sim.sessions.delete(session);
    for (const [ch, c] of [...conns]) if (c.session === session) { conns.delete(ch); note('-', ch, 'ended'); }
  };

  /** A client gone: its panes go to the client attached first as a standby, as hold's `handOver`. */
  const forget = (channel: number): boolean => {
    const had = conns.delete(channel);
    for (const panes of sim.sessions.values()) {
      for (const p of panes) {
        p.standby = p.standby.filter((ch) => ch !== channel);
        if (p.driver !== channel) continue;
        p.driver = null;
        const next = p.standby[0];
        if (next !== undefined) { p.driver = next; emit(onChannel(next, paneFrame('d', p.id, Uint8Array.of(1)))); }
      }
    }
    return had;
  };

  function handle(f: ChannelFrame): void {
    if (f.channel === 0) {
      const about = paneOf(f.payload);
      if (about === null) return;
      if (f.type === '+') {
        const session = utf8Decode(about.body);
        if (!sim.sessions.has(session)) { note('-', about.pane, 'no session'); return; }
        conns.set(about.pane, { session, greeted: false, attached: new Set() });
        note('+', about.pane);
      } else if (f.type === '-') {
        note('-', about.pane, forget(about.pane) ? 'detached' : 'not attached');
      }
      return;
    }
    const c = conns.get(f.channel);
    const panes = c === undefined ? undefined : sim.sessions.get(c.session);
    if (c === undefined || panes === undefined) return;
    const send = (g: Uint8Array) => { emit(onChannel(f.channel, g)); };
    switch (f.type) {
      case 'H':
        c.greeted = true;
        send(frame('S', json({ name: c.session, folder: '/p', panes: panes.map((p) => info(p)) })));
        send(frame('L', u32(0)));
        sim.afterHello?.(f.channel);
        return;
      case 'P': return;
      case 'C': sim.colours.set(c.session, JSON.parse(utf8Decode(f.payload))); return;
      case 'G': send(frame('L', u32(0))); return;
      case 'N': {
        const spec = JSON.parse(utf8Decode(f.payload)) as { tag: string; cmd: string[]; dir: string; cols: number; rows: number };
        if (sim.refuse !== null) { send(frame('E', json({ what: 'open', why: sim.refuse, tag: spec.tag }))); return; }
        const p = newPane(Math.max(0, ...panes.map((x) => x.id)) + 1, { command: spec.cmd, folder: spec.dir, cols: spec.cols, rows: spec.rows });
        const open = () => { panes.push(p); all(c.session, paneFrame('n', p.id, json(info(p, spec.tag)))); };
        if (sim.slowOpen) opening.push(open); else open();
        return;
      }
    }
    const about = paneOf(f.payload);
    if (about === null) return;
    const p = panes.find((x) => x.id === about.pane);
    const refuse = (what: string, why: string) => { send(paneFrame('e', about.pane, json({ what, why }))); };
    const drive = (pane: SimPane) => {
      if (pane.driver === f.channel) return;
      if (pane.driver !== null) emit(onChannel(pane.driver, paneFrame('d', pane.id, Uint8Array.of(0))));
      pane.driver = f.channel;
      send(paneFrame('d', pane.id, Uint8Array.of(1)));
    };
    const names: Record<string, string> = { a: 'attach', d: 'drive', i: 'input', r: 'resize', c: 'close', k: 'seen' };
    if (p === undefined) {
      if (!(sim.mute && about.pane === noPane)) refuse(names[f.type] ?? '', 'no pane');
      return;
    }
    if (f.type === 'i' && sim.layoutOnInput) all(c.session, frame('L', u32(1)));
    switch (f.type) {
      case 'a': {
        const a = JSON.parse(utf8Decode(about.body)) as { cols: number; rows: number; standby?: boolean };
        p.standby = p.standby.filter((ch) => ch !== f.channel);
        if (a.standby === true) p.standby.push(f.channel);
        if (a.standby !== true || p.driver === null) drive(p);
        send(paneFrame('z', p.id, Uint8Array.of(p.cols >> 8, p.cols & 0xff, p.rows >> 8, p.rows & 0xff)));
        if (!p.ended && a.standby !== true) { p.cols = a.cols; p.rows = a.rows; }
        if (p.history !== '') send(paneFrame('o', p.id, utf8Encode(p.history)));
        send(paneFrame('l', p.id, json({ cols: p.cols, rows: p.rows, trimmed: false, keptBytes: p.history.length, redraw: false, driver: p.driver === f.channel, ended: p.ended })));
        c.attached.add(p.id);
        if (p.ended) send(paneFrame('x', p.id, utf8Encode(String(p.status))));
        return;
      }
      case 'd': drive(p); return;
      case 'c':
        panes.splice(panes.indexOf(p), 1);
        sim.closed.push(p.id);
        all(c.session, paneFrame('g', p.id));
        return;
      case 'k':
        if (!p.ended) { refuse('seen', 'running'); return; }
        panes.splice(panes.indexOf(p), 1);
        all(c.session, paneFrame('g', p.id));
        if (panes.length === 0) drop(c.session);
        return;
    }
    if (p.driver !== f.channel) { refuse(names[f.type] ?? '', 'not the driver'); return; }
    // hold says so of input, so a write that waits for its mark isn't taken as read.
    if (p.ended) { if (f.type === 'i') refuse('input', 'ended'); return; }
    if (f.type === 'i') {
      if (p.full) refuse('input', 'full');
      else p.input += utf8Decode(about.body);
    } else if (f.type === 'r') {
      const s = sizeOf(about.body);
      if (s !== null) { p.cols = s.cols; p.rows = s.rows; all(c.session, paneFrame('z', p.id, about.body), p.id); }
    }
  }

  const newPane = (id: number, more: Partial<SimPane> = {}): SimPane =>
    ({ id, history: '', input: '', cols: 80, rows: 24, ended: false, status: 0, driver: null, standby: [], full: false, command: ['/bin/zsh'], folder: '/p', ...more });

  const opening: (() => void)[] = [];
  let kept: Uint8Array[] = [];
  let mine: StreamEnds | null = null;
  const sim: SimHold = {
    stalled: false,
    layoutOnInput: false,
    mute: false,
    drain: () => {
      sim.stalled = false;
      for (const bytes of kept.splice(0)) for (const f of reader.push(bytes)) handle(f);
      mine?.drain?.();
    },
    say: (bytes) => { emit(bytes); },
    afterHello: null,
    slowOpen: false,
    open: () => { for (const o of opening.splice(0)) o(); },
    closed: [],
    sessions: new Map(),
    colours: new Map(),
    starts: 0,
    running: false,
    refuse: null,
    silent: false,
    protocol: holdProtocol,
    duplex: (_script, ends) => {
      if (sim.refuse?.startsWith('link:') === true) return Promise.resolve({ ok: false, message: sim.refuse.slice(5) });
      sim.starts += 1;
      sim.running = true;
      to = ends;
      reader = new FrameReader({ channels: true, limit: maxClientFrame });
      conns = new Map();
      kept = [];
      mine = ends;
      if (!sim.silent) emit(onChannel(0, frame('V', json({ build: 'sim', protocol: sim.protocol }))));
      return Promise.resolve({
        ok: true,
        value: {
          write: (bytes) => {
            if (to !== ends || sim.silent) return true;
            if (sim.stalled) { kept.push(bytes); return false; }
            for (const f of reader.push(bytes)) handle(f);
            return true;
          },
          stop: () => { if (to === ends) sim.kill(); },
        },
      });
    },
    pane: (session, id) => {
      const p = sim.sessions.get(session)?.find((x) => x.id === id);
      if (p === undefined) throw new Error(`no pane ${String(id)} in ${session}`);
      return p;
    },
    add: (session, more) => {
      const p = newPane(1, more);
      sim.sessions.set(session, [p]);
      return p;
    },
    output: (session, id, text) => {
      sim.pane(session, id).history += text;
      all(session, paneFrame('o', id, utf8Encode(text)), id);
    },
    end: (session, id, status) => {
      const p = sim.pane(session, id);
      p.ended = true;
      p.status = status;
      all(session, paneFrame('x', id, utf8Encode(String(status))));
    },
    close: (channel, why) => {
      if (forget(channel)) note('-', channel, why);
    },
    gone: (session, id) => {
      const panes = sim.sessions.get(session) ?? [];
      const i = panes.findIndex((p) => p.id === id);
      if (i < 0) throw new Error(`no pane ${String(id)} in ${session}`);
      panes.splice(i, 1);
      all(session, paneFrame('g', id));
      if (panes.length === 0) drop(session);
    },
    kill: (status = 0) => {
      const t = to;
      to = null;
      sim.running = false;
      for (const panes of sim.sessions.values()) for (const p of panes) { p.driver = null; p.standby = []; }
      setImmediate(() => { t?.end(status); });
    },
    channels: () => [...conns.values()].map((c) => c.session),
  };
  return sim;
}
