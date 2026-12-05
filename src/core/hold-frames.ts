// hold's frames, and the channels `hold link` puts them on (M7 step 5, commit 4): encoded for
// what the app sends, and decoded from reads split anywhere. The protocol's own text is at the
// top of hold/main.go and hold/link.go.
//
// A frame is a type byte, the payload's length as a big-endian uint32, and the payload. A
// lowercase type is about one pane, and its payload starts with the pane's id (uint32). On the
// link every frame has its channel (uint32) before it; channel 0 is the link's own.

import { asBool, asInt, asNumber, asObject, asObjects, asString, parseJSON } from './json';
import { readPlace, type PanePlace } from './pane-layout';
import { utf8Decode, utf8Encode } from './utf8';

/** The protocol the app speaks: `protocol` in hold/main.go. */
export const holdProtocol = 3;
/** The longest frame hold reads from a client (`maxClientFrame`). */
export const maxClientFrame = 1 << 20;
/** The longest frame the link relays from a server. */
export const maxServerFrame = 64 << 20;
/** Input goes in pieces of this many bytes: a pane takes 1 MB waiting, in at most 1024 pieces. */
export const inputChunk = 16 << 10;
/**
 * The most one write or paste may be. A pane takes 1 MB of input waiting and refuses what comes
 * past it, piece by piece, so a longer paste could lose its end mark and leave the program
 * reading what is typed next as pasted. Under it, a write is whole or (to a program that isn't
 * reading) cut where hold says so.
 */
export const maxWrite = 768 << 10;
/** A pane no session has: hold counts its panes from 1. */
export const noPane = 0xffffffff;

export interface Frame {
  /** One character: 'o', 'S'… */
  type: string;
  payload: Uint8Array;
}

export interface ChannelFrame extends Frame {
  /** 0 off the link: a session's own connection has no channels. */
  channel: number;
}

const none = new Uint8Array(0);

function u32(n: number): Uint8Array {
  return Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}

function readU32(b: Uint8Array, at: number): number {
  return (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const json = (v: unknown): Uint8Array => utf8Encode(JSON.stringify(v));

export function frame(type: string, payload: Uint8Array = none): Uint8Array {
  return join([Uint8Array.of(type.charCodeAt(0)), u32(payload.length), payload]);
}

export function paneFrame(type: string, pane: number, body: Uint8Array = none): Uint8Array {
  return frame(type, join([u32(pane), body]));
}

/** A frame as the link takes it: its channel first. */
export function onChannel(channel: number, f: Uint8Array): Uint8Array {
  return join([u32(channel), f]);
}

// MARK: What the app sends

/** The colours a terminal reports for OSC 10, 11 and 12 ("rgb:f8f8/f8f8/f2f2"). */
export interface HoldColours { fg: string; bg: string; cursor: string }

/** "#f8f8f2" as a terminal reports a colour; null when it isn't one. */
export function oscColour(hex: string): string | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m === null ? null : `rgb:${m.slice(1).map((c) => `${c}${c}`.toLowerCase()).join('/')}`;
}

/** A look's colours (`terminalLook.theme` or `.light`) for hold to answer with while the app is away. */
export function holdColours(theme: Readonly<Record<string, string>>): HoldColours {
  const of = (k: string) => oscColour(theme[k] ?? '') ?? '';
  return { fg: of('foreground'), bg: of('background'), cursor: of('cursor') };
}

/** What a new pane runs, and where. */
export interface PaneSpec {
  /** Comes back with the pane ('n') or the refusal ('E'), to tell this open from others. At most 256 bytes. */
  tag: string;
  /** Where the pane goes in the layout. hold keeps it with the pane, for a Mac that hears of the pane before the layout that has it. */
  place?: PanePlace;
  cmd: readonly string[];
  /** "" for the session's folder. */
  dir: string;
  cols: number;
  rows: number;
}

export const toHold = {
  /** First on a connection. A driver may change the session. */
  hello: (driver: boolean): Uint8Array => frame('H', json({ v: holdProtocol, driver })),
  /** The answer to a ping. */
  pong: (): Uint8Array => frame('P'),
  colours: (c: HoldColours): Uint8Array => frame('C', json(c)),
  /** Asks for the layout. Answered in turn, so it also marks that what was sent before it has been read. */
  layout: (): Uint8Array => frame('G'),
  /** Sets the layout, as of the revision read: refused as stale, and the layout sent, when another write came first. */
  setLayout: (rev: number, blob: Uint8Array): Uint8Array => frame('L', join([u32(rev), blob])),
  open: (s: PaneSpec): Uint8Array => frame('N', json({ tag: s.tag, place: s.place, cmd: s.cmd, dir: s.dir, cols: s.cols, rows: s.rows })),
  /** Asks what each running pane has in front: answered with 'F' (`foregrounds`). */
  foreground: (): Uint8Array => frame('F'),
  /** Attaches to a pane at a size: its replay follows. `redraw`: whether a cut full-screen program is made to draw again. */
  attach: (pane: number, cols: number, rows: number, redraw: 'auto' | 'always' | 'never' = 'auto'): Uint8Array => paneFrame('a', pane, json({ cols, rows, redraw })),
  /**
   * Attaches as a standby driver: hold makes this client the pane's driver only while nobody
   * else is, and again whenever the driver goes; it never sets the pane's size. The app's
   * headless terminal for a pane attaches so, under any page that shows it.
   */
  standby: (pane: number): Uint8Array => paneFrame('a', pane, json({ cols: 0, rows: 0, redraw: 'never', standby: true })),
  /**
   * Marks that what was sent before it has been read: hold refuses a frame for a pane it
   * doesn't have ('e', "no pane") to the client that sent it only, in turn. `isSync` reads the
   * answer. A layout ('L') wouldn't do: every client gets one whenever any of them changes it.
   */
  sync: (): Uint8Array => paneFrame('d', noPane),
  /** Takes the pane from another driver. */
  take: (pane: number): Uint8Array => paneFrame('d', pane),
  /** Input, in pieces hold takes. */
  input: (pane: number, bytes: Uint8Array): Uint8Array[] => {
    const out: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += inputChunk) out.push(paneFrame('i', pane, bytes.subarray(i, i + inputChunk)));
    return out;
  },
  resize: (pane: number, cols: number, rows: number): Uint8Array => paneFrame('r', pane, Uint8Array.of((cols >> 8) & 0xff, cols & 0xff, (rows >> 8) & 0xff, rows & 0xff)),
  /** Hangs the pane's program up; it goes when that has ended. */
  close: (pane: number): Uint8Array => paneFrame('c', pane),
  /** The pane's end has been seen: it goes. */
  seen: (pane: number): Uint8Array => paneFrame('k', pane),
  /** The pane has been looked at: hold notes when, in its facts (`PaneFacts.seen`). */
  looked: (pane: number): Uint8Array => paneFrame('m', pane),
};

export const toLink = {
  /** Attaches a session to a channel of the app's choosing. */
  attach: (channel: number, session: string): Uint8Array => onChannel(0, frame('+', join([u32(channel), utf8Encode(session)]))),
  detach: (channel: number): Uint8Array => onChannel(0, frame('-', u32(channel))),
};

// MARK: What comes back

/**
 * Frames out of a stream of reads, which split anywhere: inside a channel, a type, a length or
 * a payload. `channels`: the link's stream, where each frame has its channel before it.
 * A frame longer than `limit` can't be passed over (its end is as far off as it says), so it
 * ends the stream: `problem` says so, and nothing more is read.
 */
export class FrameReader {
  problem: string | null = null;
  private readonly head: Uint8Array;
  private headGot = 0;
  private payload: Uint8Array | null = null;
  private payloadGot = 0;

  constructor(private readonly o: { channels: boolean; limit: number }) {
    this.head = new Uint8Array(o.channels ? 9 : 5);
  }

  push(bytes: Uint8Array): ChannelFrame[] {
    const out: ChannelFrame[] = [];
    let at = 0;
    while (this.problem === null) {
      if (this.payload === null) {
        const take = Math.min(this.head.length - this.headGot, bytes.length - at);
        this.head.set(bytes.subarray(at, at + take), this.headGot);
        this.headGot += take;
        at += take;
        if (this.headGot < this.head.length) break;
        const length = readU32(this.head, this.head.length - 4);
        if (length > this.o.limit) {
          this.problem = `a frame of ${String(length)} bytes, over the ${String(this.o.limit)} allowed`;
          break;
        }
        this.payload = new Uint8Array(length);
        this.payloadGot = 0;
      }
      const take = Math.min(this.payload.length - this.payloadGot, bytes.length - at);
      this.payload.set(bytes.subarray(at, at + take), this.payloadGot);
      this.payloadGot += take;
      at += take;
      if (this.payloadGot < this.payload.length) break;
      const c = this.o.channels;
      out.push({ channel: c ? readU32(this.head, 0) : 0, type: String.fromCharCode(this.head[c ? 4 : 0] ?? 0), payload: this.payload });
      this.payload = null;
      this.headGot = 0;
    }
    return out;
  }
}

/** A pane's frame: whose it is, and the rest. Null when it is too short to say. */
export function paneOf(payload: Uint8Array): { pane: number; body: Uint8Array } | null {
  return payload.length < 4 ? null : { pane: readU32(payload, 0), body: payload.subarray(4) };
}

/** 'z' and 'r': columns and rows. */
export function sizeOf(body: Uint8Array): { cols: number; rows: number } | null {
  return body.length !== 4 ? null : { cols: ((body[0] ?? 0) << 8) | (body[1] ?? 0), rows: ((body[2] ?? 0) << 8) | (body[3] ?? 0) };
}

/** 'l': where a replay ends. */
export interface ReplayEnd {
  /** The pane's size now. */
  cols: number;
  rows: number;
  /** The history started mid-stream: older output is gone. */
  trimmed: boolean;
  /** hold makes the program draw its screen again: what the replay drew of it is stale. */
  redraw: boolean;
  /** This client is the pane's driver. */
  driver: boolean;
  ended: boolean;
}

export function replayEnd(body: Uint8Array): ReplayEnd | null {
  const o = asObject(parseJSON(utf8Decode(body)));
  const cols = asInt(o?.cols), rows = asInt(o?.rows);
  if (o === null || cols === null || rows === null) return null;
  return { cols, rows, trimmed: asBool(o.trimmed) ?? false, redraw: asBool(o.redraw) ?? false, driver: asBool(o.driver) ?? false, ended: asBool(o.ended) ?? false };
}

export interface HoldPane {
  id: number;
  command: string[];
  folder: string;
  cols: number;
  rows: number;
  ended: boolean;
  /** Its exit status; null while it runs. */
  status: number | null;
  /** The tag of the 'N' that opened it; "" for the session's first pane. */
  tag: string;
  /** Where the 'N' that opened it said it goes: null for the first pane, or one hold of protocol 3 didn't open. */
  place: PanePlace | null;
  /** What its program said of itself; null from a server older than M7 step 7, which keeps none. */
  attention: PaneFacts | null;
}

/** An OSC 7501 report, the last of its id, as hold keeps it (hold/attention.go). */
export interface PaneReport {
  /** "" for a report with no id: the program's whole work. "build/test" is a part of "build". */
  id: string;
  /** idle, working, done, blocked or error. */
  state: string;
  /** The program that says it ("codex"); "" when it doesn't. */
  app: string;
  /** permission, question or auth, for blocked; "" otherwise. */
  kind: string;
  msg: string;
  title: string;
  at: number;
}

/**
 * What a pane's program said of itself, as hold keeps it (M7 step 7): its OSC 7501 reports,
 * its title, its last notification (OSC 9, 777 or 99), the bell, the name of the program in
 * front, and when the pane was last looked at (`toHold.looked`) and when its program ended.
 * Times are ms since 1970 on the host's clock; 0 for never.
 */
export interface PaneFacts {
  title: string;
  reports: PaneReport[];
  notice: { title: string; body: string; at: number } | null;
  bell: number;
  front: string;
  seen: number;
  ended: number;
}

/** A pane's facts, from its JSON's `attention` or an 's'; null for what isn't them. */
export function readFacts(v: unknown): PaneFacts | null {
  const o = asObject(v);
  const reports = asObjects(o?.reports);
  if (o === null || reports === null) return null;
  const n = asObject(o.notice);
  const at = (x: unknown) => asNumber(x) ?? 0;
  return {
    title: asString(o.title) ?? '',
    reports: reports.flatMap((r) => {
      const state = asString(r.state);
      return state === null ? [] : [{
        id: asString(r.id) ?? '', state, app: asString(r.app) ?? '', kind: asString(r.kind) ?? '',
        msg: asString(r.msg) ?? '', title: asString(r.title) ?? '', at: at(r.at),
      }];
    }),
    notice: n === null ? null : { title: asString(n.title) ?? '', body: asString(n.body) ?? '', at: at(n.at) },
    bell: at(o.bell), front: asString(o.front) ?? '', seen: at(o.seen), ended: at(o.ended),
  };
}

/** 's': a pane's facts changed. */
export function factsOf(body: Uint8Array): PaneFacts | null {
  return readFacts(parseJSON(utf8Decode(body)));
}

function paneInfo(o: Record<string, unknown>): HoldPane | null {
  const id = asInt(o.id);
  if (id === null) return null;
  return {
    id, command: Array.isArray(o.command) ? (o.command as unknown[]).filter((c): c is string => typeof c === 'string') : [],
    folder: asString(o.folder) ?? '', cols: asInt(o.cols) ?? 0, rows: asInt(o.rows) ?? 0,
    ended: asBool(o.ended) ?? false, status: asInt(o.status), tag: asString(o.tag) ?? '', place: readPlace(o.place),
    attention: readFacts(o.attention),
  };
}

/** 'S': the session as its server says it, panes by id. */
export function sessionInfo(payload: Uint8Array): { name: string; folder: string; panes: HoldPane[] } | null {
  const o = asObject(parseJSON(utf8Decode(payload)));
  const name = asString(o?.name), panes = asObjects(o?.panes);
  if (o === null || name === null || panes === null) return null;
  return { name, folder: asString(o.folder) ?? '', panes: panes.flatMap((p) => paneInfo(p) ?? []).sort((a, b) => a.id - b.id) };
}

/** 'n': a pane that opened. */
export function openedPane(body: Uint8Array): HoldPane | null {
  const o = asObject(parseJSON(utf8Decode(body)));
  return o === null ? null : paneInfo(o);
}

/** 'L': the session's layout, as its revision and the blob a driver set (empty: none yet). */
export function layoutOf(payload: Uint8Array): { rev: number; blob: Uint8Array } | null {
  return payload.length < 4 ? null : { rev: readU32(payload, 0), blob: payload.subarray(4) };
}

/** What a pane has in front, as 'F' says: its terminal's foreground process group, and that group's leader's name and current folder ("" where they couldn't be read). */
export interface PaneForeground { id: number; pgid: number; name: string; folder: string }

/** 'F': each running pane's foreground, by id. Null for a payload that isn't one. */
export function foregrounds(payload: Uint8Array): PaneForeground[] | null {
  const all = asObjects(parseJSON(utf8Decode(payload)));
  if (all === null) return null;
  return all.flatMap((o) => {
    const id = asInt(o.id), pgid = asInt(o.pgid);
    return id === null || pgid === null ? [] : [{ id, pgid, name: asString(o.name) ?? '', folder: asString(o.folder) ?? '' }];
  });
}

/** 'E' and 'e': what was refused, and why. */
export function refusal(body: Uint8Array): { what: string; why: string; tag: string } {
  const o = asObject(parseJSON(utf8Decode(body)));
  return { what: asString(o?.what) ?? '', why: asString(o?.why) ?? '', tag: asString(o?.tag) ?? '' };
}

/** 'x': the program's exit status. */
/** The answer to `toHold.sync`. */
export function isSync(f: Frame): boolean {
  return f.type === 'e' && paneOf(f.payload)?.pane === noPane;
}

export function exitStatus(body: Uint8Array): number {
  const n = Number(utf8Decode(body));
  return Number.isInteger(n) ? n : 0;
}

/** What the link says on its own channel. */
export type LinkNote =
  /** Once, first. */
  | { kind: 'version'; build: string; protocol: number }
  /** The channel's session is connected. */
  | { kind: 'attached'; channel: number }
  /** The channel is free: "detached", "not attached", "no session" or "ended". */
  | { kind: 'free'; channel: number; why: string }
  | { kind: 'refused'; channel: number; why: string };

export function linkNote(f: Frame): LinkNote | null {
  if (f.type === 'V') {
    const o = asObject(parseJSON(utf8Decode(f.payload)));
    const build = asString(o?.build), protocol = asInt(o?.protocol);
    return build === null || protocol === null ? null : { kind: 'version', build, protocol };
  }
  if (f.payload.length < 4) return null;
  const channel = readU32(f.payload, 0), why = utf8Decode(f.payload.subarray(4));
  switch (f.type) {
    case '+': return { kind: 'attached', channel };
    case '-': return { kind: 'free', channel, why };
    case 'E': return { kind: 'refused', channel, why };
    default: return null;
  }
}
