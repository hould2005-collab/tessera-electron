// A stand-in for `hold link` and the session servers behind it, for the tests that have no
// process: it reads what the app writes to the link's stdin, and the test says what comes back.
import { frame, FrameReader, holdProtocol, maxClientFrame, onChannel, paneFrame, type ChannelFrame } from '../../src/core/hold-frames';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

export const json = (v: unknown): Uint8Array => utf8Encode(JSON.stringify(v));
const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const cat = (parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

/** What the app wrote, read back: "3 a 1 {…}" for a pane's frame on channel 3, "0 + 3 proj" for the link's own. */
export function said(f: ChannelFrame): string {
  const text = (b: Uint8Array) => (b.every((c) => c >= 0x20 && c < 0x7f) ? utf8Decode(b) : `<${[...b].map((c) => c.toString(16).padStart(2, '0')).join(' ')}>`);
  const about = f.channel === 0 || (f.type >= 'a' && f.type <= 'z');
  if (!about) return `${String(f.channel)} ${f.type} ${text(f.payload)}`.trimEnd();
  const id = (((f.payload[0] ?? 0) << 24) | ((f.payload[1] ?? 0) << 16) | ((f.payload[2] ?? 0) << 8) | (f.payload[3] ?? 0)) >>> 0;
  return `${String(f.channel)} ${f.type} ${String(id)} ${text(f.payload.subarray(4))}`.trimEnd();
}

export interface FakeLink {
  /** Give to what writes to the link. */
  write(bytes: Uint8Array): void;
  /** Everything the app has written, as `said` reads it; `take` empties it. */
  wrote: string[];
  take(): string[];
  /** The bytes the link would write for these. */
  version(protocol?: number): Uint8Array;
  attached(channel: number): Uint8Array;
  free(channel: number, why: string): Uint8Array;
  /** A session's frame on a channel. */
  on(channel: number, type: string, payload?: Uint8Array): Uint8Array;
  /** A pane's frame on a channel. */
  pane(channel: number, type: string, pane: number, body?: Uint8Array): Uint8Array;
  /** The session's word after a hello: 'S', then the layout. */
  session(channel: number, panes: readonly { id: number; ended?: boolean; status?: number | null; command?: string[]; cols?: number; rows?: number }[], name?: string): Uint8Array;
  /** A replay of a pane and its end. */
  replay(channel: number, pane: number, output: string, end?: Record<string, unknown>): Uint8Array;
}

export function fakeLink(): FakeLink {
  const reader = new FrameReader({ channels: true, limit: maxClientFrame });
  const wrote: string[] = [];
  const on = (channel: number, type: string, payload: Uint8Array = new Uint8Array(0)) => onChannel(channel, frame(type, payload));
  const pane = (channel: number, type: string, id: number, body: Uint8Array = new Uint8Array(0)) => onChannel(channel, paneFrame(type, id, body));
  return {
    write: (bytes) => { wrote.push(...reader.push(bytes).map(said)); },
    wrote,
    take: () => wrote.splice(0),
    version: (protocol = holdProtocol) => on(0, 'V', json({ build: 'fake', protocol })),
    attached: (channel) => on(0, '+', u32(channel)),
    free: (channel, why) => on(0, '-', cat([u32(channel), utf8Encode(why)])),
    on,
    pane,
    session: (channel, panes, name = 'proj') => cat([
      on(channel, 'S', json({ name, folder: '/p', panes: panes.map((p) => ({ command: ['/bin/zsh'], folder: '/p', cols: 80, rows: 24, ended: false, status: null, ...p })) })),
      on(channel, 'L', u32(0)),
    ]),
    replay: (channel, id, output, end = {}) => cat([
      pane(channel, 'z', id, Uint8Array.of(0, 80, 0, 24)),
      ...(output === '' ? [] : [pane(channel, 'o', id, utf8Encode(output))]),
      pane(channel, 'l', id, json({ cols: 80, rows: 24, trimmed: false, keptBytes: output.length, redraw: false, driver: true, ended: false, ...end })),
    ]),
  };
}
