// The app's headless terminal for a hold pane (M7 step 5, commit 5): its decisions, with no
// xterm.js, so they can be checked alone.
//
// zellij kept every pane's screen on the host, and the app read it there (`dump-screen`). hold
// keeps only bytes, so the app keeps a terminal for every pane itself, in main, whether a page
// shows the pane or not. It is attached as a standby (`toHold.standby`): hold makes it the pane's
// driver only while nothing else drives the pane, so exactly one terminal answers the program's
// questions, whatever the app's windows show. It gives `tessera read` and `watch` their screens,
// and the app's verbs the modes the program asked for.

import type { HoldColours } from './hold-frames';
import type { WatchEnd } from './holder';
import type { PaneEvent } from './pane-feed';

/** Lines a headless terminal keeps above its screen: zellij's own default. */
export const mirrorScrollback = 10_000;

/** A watched screen is read again at most this often while it changes (zellij's loop read it every 500 ms). */
export const watchEveryMs = 250;

/** What a headless terminal does for an event from its feed, at its place among the writes. */
export type MirrorDo = { do: 'reset' } | { do: 'resize'; cols: number; rows: number };

/**
 * A headless terminal's view of its pane, kept in the order its writes are parsed, as the
 * page's (`PaneView`): what the program asked in a replay was answered long ago.
 */
export class MirrorView {
  replaying = false;
  live = false;
  driver = false;
  ended: number | null = null;
  gone = false;

  apply(e: Exclude<PaneEvent, { kind: 'output' }>): MirrorDo[] {
    switch (e.kind) {
      case 'replay':
        this.replaying = true;
        this.live = false;
        this.ended = null;
        this.gone = false;
        return [{ do: 'reset' }];
      // The pane's size is the pane's: a headless terminal has none of its own.
      case 'size': return [{ do: 'resize', cols: e.cols, rows: e.rows }];
      case 'live':
        this.replaying = false;
        this.live = true;
        this.driver = e.driver;
        return [{ do: 'resize', cols: e.cols, rows: e.rows }];
      case 'driver': this.driver = e.on; return [];
      case 'ended': this.ended = e.status; return [];
      case 'gone': this.gone = true; return [];
      case 'waiting': this.live = false; return [];
      case 'refused': return [];
    }
  }

  /** It answers the program here: live, past the replay, and the pane's driver. */
  get answers(): boolean { return this.live && !this.replaying && this.driver && this.ended === null && !this.gone; }
}

/**
 * How the watches on a pane end when its headless terminal has gone, once the list has said:
 * with the session or the pane when the list no longer has it; 'lost' when it still has the
 * pane, and the terminal gave up on its channel (it isn't made again until the next connect).
 */
export function goneEnd(sessionListed: boolean, paneListed: boolean): WatchEnd {
  return paneListed ? 'lost' : sessionListed ? 'paneGone' : 'sessionGone';
}

/**
 * The answer to an OSC 10, 11 or 12 query, with the colours the app's terminals have: "?" asks
 * for that one, "?;?" for it and the next, as xterm reads them. Null for anything else.
 */
export function colourAnswer(osc: number, data: string, colours: HoldColours): string | null {
  const asked = data.split(';');
  if (asked.some((a) => a !== '?')) return null;
  let out = '';
  for (let n = osc; n < osc + asked.length; n++) {
    const c = n === 10 ? colours.fg : n === 11 ? colours.bg : n === 12 ? colours.cursor : null;
    if (c !== null) out += `\x1b]${String(n)};${c}\x1b\\`;
  }
  return out === '' ? null : out;
}

/** How an OSC ended: with BEL, or with ST (ESC \). */
export type OscEnd = 'bel' | 'st';

/**
 * The answer to OSC 7501's "?" (`OSC 7501 ; ?`), as zellij 0.46.1 gives it and hold does while
 * no terminal drives the pane: the states and kinds a program may report, ended as the question
 * was. Claude Code reports them only to a terminal that answers. Null for anything else.
 */
export function statusQueryAnswer(data: string, end: OscEnd = 'st'): string | null {
  return data.trim() === '?' ? `\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth${end === 'bel' ? '\x07' : '\x1b\\'}` : null;
}

/** As many ends as are kept for OSCs the terminal hasn't read yet: more than a write holds. */
const keptEnds = 256;
/** xterm.js gives up on an OSC longer than this, and tells no handler. */
const oscLimit = 10_000_000;

/**
 * How each OSC 7501 in a pane's output ended, for the answer to end the same way: xterm.js
 * tells a handler an OSC's text and not its end. It reads the bytes on their way into the
 * terminal, as xterm.js's parser takes them (ESC starts a sequence anywhere, BEL, ESC or C1's ST
 * ends an OSC, CAN and SUB drop it), and the terminal's handler takes one end for each OSC 7501
 * it is told, in the same order.
 */
export class StatusEnds {
  private state: 'ground' | 'esc' | 'osc' = 'ground';
  /** The OSC's number so far (none yet: -1); NaN once it isn't one. */
  private id = -1;
  private inId = true;
  private length = 0;
  /** The byte before was C2: the C1 controls are C2 80 to C2 9F in UTF-8. */
  private c2 = false;
  private readonly ends: OscEnd[] = [];

  /** Output on its way into the terminal. */
  read(bytes: Uint8Array): void {
    for (const b of bytes) {
      const c1 = this.c2 && b >= 0x80 && b <= 0x9f ? b : 0;
      this.c2 = b === 0xc2;
      if (b === 0x1b) {
        if (this.state === 'osc') this.ended('st');
        this.state = 'esc';
      } else if (b === 0x18 || b === 0x1a) {
        this.state = 'ground';
      } else if (c1 === 0x9d || (this.state === 'esc' && b === 0x5d)) {
        this.state = 'osc';
        this.id = -1;
        this.inId = true;
        this.length = 0;
      } else if (c1 !== 0) {
        // C1's ST ends an OSC; any other C1 control drops it.
        if (this.state === 'osc' && c1 === 0x9c) this.ended('st');
        this.state = 'ground';
      } else if (this.state === 'osc') {
        if (b === 0x07) {
          this.ended('bel');
          this.state = 'ground';
        } else if (b >= 0x20 && !this.c2) {
          this.length += 1;
          if (!this.inId) continue;
          if (b === 0x3b) this.inId = false;
          else if (b >= 0x30 && b <= 0x39) this.id = Math.min(Math.max(this.id, 0) * 10 + (b - 0x30), 1e12);
          else this.id = NaN;
        }
      } else if (this.state === 'esc' && b >= 0x20 && b !== 0x7f && !this.c2) {
        // Any other sequence: where it ends doesn't matter here, only that no OSC began.
        this.state = 'ground';
      }
    }
  }

  private ended(end: OscEnd): void {
    if (this.id !== 7501 || this.length > oscLimit) return;
    this.ends.push(end);
    if (this.ends.length > keptEnds) this.ends.shift();
  }

  /** The terminal was told an OSC 7501: how that one ended. ST when it isn't known. */
  take(): OscEnd { return this.ends.shift() ?? 'st'; }

  /** The terminal was reset: a sequence half read is forgotten, as its parser forgets it. */
  reset(): void { this.state = 'ground'; this.c2 = false; }
}

// MARK: Screens

/** The part of xterm.js's buffer a screen is read from (`IBuffer`, `IBufferLine`, `IBufferCell`). */
export interface DumpBuffer {
  readonly length: number;
  /** The row where the screen starts, under the scrollback. */
  readonly baseY: number;
  getLine(y: number): DumpLine | undefined;
}
export interface DumpLine {
  readonly length: number;
  translateToString(trimRight?: boolean): string;
  getCell(x: number): DumpCell | undefined;
}
export interface DumpCell {
  getWidth(): number;
  getChars(): string;
  isBold(): number; isDim(): number; isItalic(): number; isUnderline(): number; isBlink(): number;
  isInverse(): number; isInvisible(): number; isStrikethrough(): number; isOverline(): number;
  isFgRGB(): boolean; isFgPalette(): boolean; getFgColor(): number;
  isBgRGB(): boolean; isBgPalette(): boolean; getBgColor(): number;
}

/**
 * What a pane shows, as `zellij action dump-screen` gives it: a line for each row of the screen,
 * or (`full`) of the scrollback and the screen; with `ansi`, each run of text after the SGR that
 * draws it, and a reset at the end of a line that set any. `C.screen` trims what is blank.
 */
export function screenDump(b: DumpBuffer, rows: number, o: { full: boolean; ansi: boolean }): string {
  const from = o.full ? 0 : b.baseY;
  const to = Math.min(b.length, o.full ? b.length : b.baseY + rows);
  const lines: string[] = [];
  for (let y = from; y < to; y++) {
    const line = b.getLine(y);
    // xterm.js trims only cells nothing was written to: spaces written go too, as in zellij's.
    lines.push(line === undefined ? '' : o.ansi ? ansiLine(line) : line.translateToString(true).replace(/ +$/, ''));
  }
  return lines.join('\n');
}

function ansiLine(line: DumpLine): string {
  // Blank cells at the end with nothing drawn under them are no part of the line.
  let end = line.length;
  for (; end > 0; end--) {
    const c = line.getCell(end - 1);
    if (c === undefined) continue;
    if ((c.getChars() !== '' && c.getChars() !== ' ') || shows(c)) break;
  }
  let out = '', now = '';
  for (let x = 0; x < end; x++) {
    const c = line.getCell(x);
    // The second half of a wide character: drawn with the first.
    if (c === undefined || c.getWidth() === 0) continue;
    const style = sgr(c);
    if (style !== now) {
      out += `\x1b[0${style === '' ? '' : `;${style}`}m`;
      now = style;
    }
    out += c.getChars() === '' ? ' ' : c.getChars();
  }
  return now === '' ? out : `${out}\x1b[0m`;
}

/** A blank cell that is still seen: a background, inverse, a line through or under it. */
function shows(c: DumpCell): boolean {
  return c.isBgRGB() || c.isBgPalette() || c.isInverse() !== 0 || c.isUnderline() !== 0 || c.isStrikethrough() !== 0 || c.isOverline() !== 0;
}

/** The SGR parameters that draw a cell, after a reset; '' for the default. */
export function sgr(c: DumpCell): string {
  const p: string[] = [];
  if (c.isBold()) p.push('1');
  if (c.isDim()) p.push('2');
  if (c.isItalic()) p.push('3');
  if (c.isUnderline()) p.push('4');
  if (c.isBlink()) p.push('5');
  if (c.isInverse()) p.push('7');
  if (c.isInvisible()) p.push('8');
  if (c.isStrikethrough()) p.push('9');
  if (c.isOverline()) p.push('53');
  const colour = (rgb: boolean, palette: boolean, n: number, base: number, bright: number) => {
    if (rgb) p.push(`${String(base + 8)};2;${String((n >> 16) & 0xff)};${String((n >> 8) & 0xff)};${String(n & 0xff)}`);
    else if (palette) p.push(n < 8 ? String(base + n) : n < 16 ? String(bright + n - 8) : `${String(base + 8)};5;${String(n)}`);
  };
  colour(c.isFgRGB(), c.isFgPalette(), c.getFgColor(), 30, 90);
  colour(c.isBgRGB(), c.isBgPalette(), c.getBgColor(), 40, 100);
  return p.join(';');
}
