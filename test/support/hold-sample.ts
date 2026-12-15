// A session with hold, recorded: what the app wrote to `hold link` at each step and what came
// back, kept as test/fixtures/hold-p<P>/session.json for each protocol the app speaks
// (docs/ISOLATION.md). The app's side is run against it (test/core/hold-window.test.ts): what
// it sends for each step is what it sent then, and it reads what the server said then as it
// did then.
//
// The script here is one for every protocol kept: a step a newer protocol adds goes at the
// end, so an older sample is the start of it.

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import {
  exitStatus, foregrounds, frame, FrameReader, layoutOf, linkNote, maxServerFrame, onChannel, openedPane, paneOf, refusal, replayEnd, sessionInfo, sizeOf,
  toHold, toLink, type ChannelFrame,
} from '../../src/core/hold-frames';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

export interface SampleStep {
  name: string;
  /** What the app wrote to the link for the step, as hex. */
  sent: string;
  /** What the link wrote back until the step was over, as hex. */
  got: string;
}

export interface HoldSample {
  /** The protocol of the server recorded, and of the link. */
  protocol: number;
  steps: SampleStep[];
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const unhex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'hex'));
const cat = (parts: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));

/** The session's name, its channel on the link, and the folder it runs in. */
export const sampleSession = 'sample';
const ch = 1;
const on = (frames: Uint8Array | readonly Uint8Array[]): Uint8Array => cat((frames instanceof Uint8Array ? [frames] : frames).map((f) => onChannel(ch, f)));
const paneFrames = (frames: readonly ChannelFrame[], type: string, pane: number) =>
  frames.filter((f) => f.channel === ch && f.type === type && paneOf(f.payload)?.pane === pane);
const output = (frames: readonly ChannelFrame[], pane: number): string =>
  utf8Decode(cat(paneFrames(frames, 'o', pane).map((f) => paneOf(f.payload)?.body ?? new Uint8Array(0))));

interface ScriptStep {
  name: string;
  /** What the app writes; `folder` is where the session runs. */
  send(folder: string): Uint8Array;
  /** The step is over once the frames got in it say so. */
  over(frames: readonly ChannelFrame[]): boolean;
}

export const sampleScript: readonly ScriptStep[] = [
  { name: 'the link says its version', send: () => new Uint8Array(0), over: (f) => f.some((x) => x.channel === 0 && x.type === 'V') },
  { name: 'a channel attached to the session', send: () => toLink.attach(ch, sampleSession), over: (f) => f.some((x) => x.channel === 0 && x.type === '+') },
  { name: 'hello, as a driver: the session and its layout', send: () => on(toHold.hello(true)), over: (f) => f.some((x) => x.channel === ch && x.type === 'L') },
  { name: 'pane 1 attached: its replay', send: () => on(toHold.attach(1, 80, 24)), over: (f) => paneFrames(f, 'l', 1).length > 0 && paneFrames(f, 'd', 1).length > 0 },
  { name: 'input, and the output it makes', send: () => on(toHold.input(1, utf8Encode('echo tessera-$((40+2))\n'))), over: (f) => output(f, 1).includes('tessera-42') },
  { name: 'what each pane has in front', send: () => on(toHold.foreground()), over: (f) => f.some((x) => x.channel === ch && x.type === 'F') },
  {
    name: 'a pane opened with a tag and a place, whose program ends',
    send: (folder) => on(toHold.open({ tag: 'sample-tag', place: { of: 1, dir: 'right' }, cmd: ['/bin/sh', '-c', 'exit 3'], dir: folder, cols: 80, rows: 24 })),
    over: (f) => paneFrames(f, 'x', 2).length > 0,
  },
  { name: 'the ended pane seen: it goes', send: () => on(toHold.seen(2)), over: (f) => paneFrames(f, 'g', 2).length > 0 },
  { name: 'the layout set', send: () => on(toHold.setLayout(0, utf8Encode('{"sample":true}'))), over: (f) => f.some((x) => x.channel === ch && x.type === 'L') },
  { name: 'a frame hold does not know', send: () => on(frame('?')), over: (f) => f.some((x) => x.channel === ch && x.type === 'E') },
  // A closed pane goes without being seen, and the session with its last pane.
  { name: 'pane 1 closed: it goes, and the session with it', send: () => on(toHold.close(1)), over: (f) => f.some((x) => x.channel === 0 && x.type === '-') },
];

/**
 * What the app reads in a step's frames, a line a frame: the decoders of hold-frames.ts, with
 * what differs from one recording to the next (ids of processes, times, the build, where the
 * test ran) left out when `plain`.
 */
function read(frames: readonly ChannelFrame[], plain: boolean): string[] {
  const out: string[] = [];
  const text = new Map<number, string>();
  const flush = () => { for (const [pane, t] of text) out.push(`o ${String(pane)} ${JSON.stringify(plain ? '…' : t)}`); text.clear(); };
  for (const f of frames) {
    if (f.channel === 0) {
      flush();
      const n = linkNote(f);
      if (n === null) out.push(`link ${f.type} unread`);
      else if (n.kind === 'version') out.push(`V protocol ${String(n.protocol)}${plain ? '' : ` build ${n.build}`}`);
      else out.push(`${f.type} ${String(n.channel)}${n.kind === 'attached' ? '' : ` ${n.why}`}`);
      continue;
    }
    const p = f.type >= 'a' && f.type <= 'z' ? paneOf(f.payload) : null;
    if (f.type === 'o' && p !== null) { text.set(p.pane, (text.get(p.pane) ?? '') + utf8Decode(p.body)); continue; }
    // A ping comes when it comes, and what a program says of itself at most every 200 ms.
    if (plain && (f.type === 'P' || f.type === 's')) continue;
    flush();
    switch (f.type) {
      case 'S': {
        const s = sessionInfo(f.payload);
        out.push(s === null ? 'S unread' : `S ${s.name} panes ${s.panes.map((x) => `${String(x.id)}:${x.command.join(' ')}:${String(x.cols)}x${String(x.rows)}${x.ended ? ':ended' : ''}`).join(',')}`);
        break;
      }
      case 'L': { const l = layoutOf(f.payload); out.push(l === null ? 'L unread' : `L rev ${String(l.rev)} ${JSON.stringify(utf8Decode(l.blob))}`); break; }
      case 'F': { const all = foregrounds(f.payload); out.push(all === null ? 'F unread' : `F ${all.map((x) => `${String(x.id)}:${x.name}`).join(',')}`); break; }
      case 'E': { const r = refusal(f.payload); out.push(`E ${r.what} ${r.why} ${r.tag}`.trimEnd()); break; }
      case 'P': out.push('P'); break;
      case 'n': {
        const o = p === null ? null : openedPane(p.body);
        out.push(o === null ? 'n unread' : `n ${String(o.id)} ${o.command.join(' ')} tag ${o.tag} place ${JSON.stringify(o.place)}`);
        break;
      }
      case 'z': { const s = p === null ? null : sizeOf(p.body); out.push(p === null || s === null ? 'z unread' : `z ${String(p.pane)} ${String(s.cols)}x${String(s.rows)}`); break; }
      case 'l': {
        const e = p === null ? null : replayEnd(p.body);
        out.push(p === null || e === null ? 'l unread' : `l ${String(p.pane)} ${String(e.cols)}x${String(e.rows)} trimmed ${String(e.trimmed)} redraw ${String(e.redraw)} driver ${String(e.driver)} ended ${String(e.ended)}`);
        break;
      }
      case 'd': out.push(p === null ? 'd unread' : `d ${String(p.pane)} ${p.body[0] === 1 ? 'on' : 'off'}`); break;
      case 'x': out.push(p === null ? 'x unread' : `x ${String(p.pane)} status ${String(exitStatus(p.body))}`); break;
      case 'g': out.push(p === null ? 'g unread' : `g ${String(p.pane)}`); break;
      case 'e': { const r = p === null ? null : refusal(p.body); out.push(p === null || r === null ? 'e unread' : `e ${String(p.pane)} ${r.what} ${r.why}`); break; }
      case 's': out.push(p === null ? 's unread' : `s ${String(p.pane)}`); break;
      default: out.push(`${f.type} unknown`);
    }
  }
  flush();
  return out;
}

/** What the app reads in each step of a sample. `plain`: without what differs between recordings. */
export function understood(sample: HoldSample, plain = false): Record<string, string[]> {
  const reader = new FrameReader({ channels: true, limit: maxServerFrame });
  const out: Record<string, string[]> = {};
  for (const step of sample.steps) out[step.name] = read(reader.push(unhex(step.got)), plain);
  if (reader.problem !== null) out.problem = [reader.problem];
  return out;
}

/** What the app writes for each step now, as hex; `folder` is where the recorded session ran. */
export function sentNow(folder: string): Record<string, string> {
  return Object.fromEntries(sampleScript.map((s) => [s.name, hex(s.send(folder))]));
}

/** Where a sample's session ran: its folder, as the server said it after the hello. */
export function sampleFolder(sample: HoldSample): string {
  const reader = new FrameReader({ channels: true, limit: maxServerFrame });
  for (const step of sample.steps) {
    for (const f of reader.push(unhex(step.got))) {
      if (f.channel === ch && f.type === 'S') return sessionInfo(f.payload)?.folder ?? '';
    }
  }
  return '';
}

/**
 * Records the script against a hold binary, in a folder of its own under /tmp: a session
 * running a plain sh, then the link. Everything it starts has ended when it returns.
 */
export async function recordSample(binary: string, protocol: number): Promise<HoldSample> {
  const root = mkdtempSync('/tmp/zmH.');
  const env = { HOME: root, PATH: '/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'C' };
  const sockets = `${root}/hold`;
  const hold = (...args: string[]) => spawnSync(binary, args, { env, encoding: 'utf8', timeout: 20_000 });
  try {
    const made = hold('new', '-d', sockets, '-n', sampleSession, '-x', '80', '-y', '24', '-c', root, '-e', 'PS1=$ ', '--', '/bin/sh');
    if (made.status !== 0) throw new Error(`hold new: ${made.stderr}`);
    const link = spawn(binary, ['link', '-d', sockets], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    const waiting: (() => void)[] = [];
    let got: Buffer[] = [];
    link.stdout.on('data', (b: Buffer) => { got.push(b); for (const w of waiting.splice(0)) w(); });
    const closed = new Promise<void>((resolve) => { link.once('close', () => { resolve(); for (const w of waiting.splice(0)) w(); }); });
    const steps: SampleStep[] = [];
    try {
      for (const step of sampleScript) {
        const sent = step.send(root);
        // Each step's frames are read on their own, from whole frames: a step ends between two.
        const reader = new FrameReader({ channels: true, limit: maxServerFrame });
        const frames: ChannelFrame[] = [];
        const bytes: Buffer[] = [];
        const take = () => { for (const b of got) { bytes.push(b); frames.push(...reader.push(new Uint8Array(b))); } got = []; };
        if (sent.length > 0) link.stdin.write(sent);
        const end = Date.now() + 15_000;
        take();
        while (!step.over(frames)) {
          if (Date.now() > end || link.exitCode !== null) throw new Error(`step “${step.name}” wasn't over in time`);
          await new Promise<void>((resolve) => { const t = setTimeout(resolve, 200); waiting.push(() => { clearTimeout(t); resolve(); }); });
          take();
        }
        // What follows at once belongs to the step too.
        await new Promise((r) => setTimeout(r, 300));
        take();
        // On the link a frame is 9 bytes and its payload.
        const whole = frames.reduce((n, f) => n + 9 + f.payload.length, 0);
        if (whole !== bytes.reduce((n, b) => n + b.length, 0)) throw new Error(`step “${step.name}” ended inside a frame`);
        steps.push({ name: step.name, sent: hex(sent), got: Buffer.concat(bytes).toString('hex') });
      }
    } finally {
      link.stdin.end();
      await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
      link.kill('SIGKILL');
      hold('kill', '-d', sockets, '-n', sampleSession);
    }
    return { protocol, steps };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
