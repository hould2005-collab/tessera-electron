// The app's own terminal page for a hold pane (M7 step 5, commit 4): what passes between it
// and main, and the page's decisions, so they can be checked with no xterm.js and no DOM.
//
// The page is the pane's terminal, and the only emulator. hold replays a pane's output into
// it; the page must not answer, a second time, what the program asked while that output was
// first written, and must do each reset and resize between the same writes it came between.
// So every event is applied in the order xterm.js parses the output (`PaneView.apply`, called
// from a write's callback), and the state the answers depend on is the state at that place.

import { keyBytes, type KeyPress } from './keys';
import { legacyBytes, type KeyModes } from './pane-bytes';
import type { PaneEvent } from './pane-feed';

/** The IPC channels of the panes preload, beside the terminal preload's `values`, `message` and `drop`. */
export const paneChannels = {
  /** main → page: a `PaneEvent`, in order. */
  event: 'panes:event',
  /** page → main: a `PageSaid`. */
  say: 'panes:say',
} as const;

/** What the page tells main about its pane, as it sends it. */
export type PageSaid =
  /** The terminal is there, with the size its view holds. */
  | { kind: 'ready'; cols: number; rows: number }
  | { kind: 'resize'; cols: number; rows: number }
  /**
   * For the program: what was typed or pasted, or (`answer`) the terminal's own: a mouse or
   * focus report, its answer to a query. `binary`: one byte a character.
   */
  | { kind: 'typed'; data: string; binary: boolean; answer: boolean }
  /** This many more bytes of output have been drawn. */
  | { kind: 'drawn'; bytes: number }
  | { kind: 'modes'; bracketed: boolean; appCursor: boolean }
  /** The end of replay `gen` is on screen, under the pane's last output. */
  | { kind: 'endShown'; gen: number }
  /** Return on a pane that has ended: the view can go. */
  | { kind: 'close' };

/** `window.panes`, from the page's preload. */
export interface PanesBridge {
  /** The app's font steps (View ▸ Bigger, Smaller) as the page loaded. */
  fontDelta: number;
  /** Calls `f` with each event from main, in order. */
  onEvent(f: (e: PaneEvent) => void): void;
  say(m: PageSaid): void;
  /** A link to open, or a line for web.log: main's `terminalMessage`, as zellij's page sends them. */
  tell(m: { open: string } | { log: string; text: string }): void;
}

const size = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 0xffff;
/** More than a paste may be (`maxWrite`): the feed refuses the longer ones, and says so. */
const maxTyped = 8 << 20;

/** A message from the page, checked: main takes nothing from a page on trust. */
export function pageSaid(body: unknown): PageSaid | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  switch (b.kind) {
    case 'ready': case 'resize': return size(b.cols) && size(b.rows) && usablePane({ cols: b.cols, rows: b.rows }) ? { kind: b.kind, cols: b.cols, rows: b.rows } : null;
    case 'typed': return typeof b.data === 'string' && b.data !== '' && b.data.length <= maxTyped ? { kind: 'typed', data: b.data, binary: b.binary === true, answer: b.answer === true } : null;
    case 'drawn': return typeof b.bytes === 'number' && Number.isInteger(b.bytes) && b.bytes > 0 ? { kind: 'drawn', bytes: b.bytes } : null;
    case 'modes': return { kind: 'modes', bracketed: b.bracketed === true, appCursor: b.appCursor === true };
    case 'endShown': return typeof b.gen === 'number' && Number.isInteger(b.gen) && b.gen > 0 ? { kind: 'endShown', gen: b.gen } : null;
    case 'close': return { kind: 'close' };
    default: return null;
  }
}

/** A string of one byte a character (xterm.js's `onBinary`: old mouse reports) as its bytes. */
export function binaryBytes(data: string): Uint8Array {
  return Uint8Array.from(data, (c) => c.charCodeAt(0) & 0xff);
}

/** The panes page and nothing else: the view never leaves it, whatever a program prints. */
export function panesNavigation(url: string, o: { page: string; appLoad: boolean }): 'allow' | 'cancel' {
  // A file's address may come back escaped another way than it was given.
  const bare = (u: string) => {
    const b = u.replace(/[?#].*$/, '');
    try { return decodeURI(b); } catch { return b; }
  };
  return o.appLoad && bare(url) === bare(o.page) ? 'allow' : 'cancel';
}

/**
 * A size the page may give its pane. A view is only loaded at a real size (`usableTerminal`),
 * but the page can measure itself before it is laid out, and a shell told it has two columns
 * redraws its prompt for them, into the history.
 */
export function usablePane(d: { cols: number; rows: number }): boolean {
  return Number.isInteger(d.cols) && Number.isInteger(d.rows) && d.cols >= 10 && d.rows >= 3 && d.cols <= 0xffff && d.rows <= 0xffff;
}

// MARK: The page's state

/** What the page does next, in order. */
export type PageDo =
  /** Start from nothing: a replay follows. */
  | { do: 'reset' }
  /** The pane's size, as hold says it. */
  | { do: 'resize'; cols: number; rows: number }
  /** The size the view holds: this terminal is the pane's. */
  | { do: 'fit' }
  /** The line under or over the terminal changed (`PaneView.strip`). */
  | { do: 'strip' }
  /** A note is up (`PaneView.note`): taken down again after `noteMs`, with `noteDone`. */
  | { do: 'note' }
  /** Tell main the end of this replay is on screen. */
  | { do: 'endShown'; gen: number };

/** How long a note stays up. */
export const noteMs = 5000;

/**
 * Whether a view made for one kind of page must be made again: its session is listed, by the
 * holder with the other kind. A view's preload is its for good, and a view made before the
 * session was listed took the kind new sessions get.
 */
export function wrongPage(has: 'page' | 'panes', listed: boolean, now: 'page' | 'panes' | null): boolean {
  return listed && now !== null && now !== has;
}

export const stripTexts = {
  ended: (status: number): string => (status === 0 ? 'Ended. Return closes it.' : `Ended with status ${String(status)}. Return closes it.`),
  gone: 'This session has ended. Return closes it.',
} as const;

export class PaneView {
  /** A replay is being drawn: what the program asked in it was answered long ago. */
  replaying = false;
  /** This terminal is the pane's: its size is the pane's, and its answers the program's. */
  driver = false;
  /** hold makes the program draw its screen again after this replay: what shows until then is partial. */
  redraw = false;
  private live = false;
  private ended: number | null = null;
  private gone = false;
  private waiting: string | null = null;
  /** Something typed here didn't go: said over the terminal for a while. */
  note: string | null = null;
  private gen = 0;

  /** An event from main, at its place among the writes. Output isn't one: it is written. */
  apply(e: Exclude<PaneEvent, { kind: 'output' }>): PageDo[] {
    switch (e.kind) {
      case 'replay':
        this.replaying = true;
        this.gen = e.gen;
        this.live = false;
        this.ended = null;
        this.gone = false;
        this.waiting = null;
        this.redraw = false;
        return [{ do: 'reset' }, { do: 'strip' }];
      case 'size':
        // A driver's own size comes back to it, perhaps after it has changed again: not taken.
        return this.fits ? [] : [{ do: 'resize', cols: e.cols, rows: e.rows }];
      case 'live':
        this.replaying = false;
        this.live = true;
        this.driver = e.driver;
        this.redraw = e.redraw;
        return [e.driver ? { do: 'fit' } : { do: 'resize', cols: e.cols, rows: e.rows }];
      case 'driver':
        this.driver = e.on;
        return this.sizeIsOwn ? [{ do: 'fit' }] : [];
      // The line takes room from the terminal, which fits what is left once the page has laid it out.
      case 'ended':
        this.ended = e.status;
        return [{ do: 'strip' }, { do: 'endShown', gen: this.gen }];
      case 'gone':
        this.gone = true;
        return [{ do: 'strip' }];
      case 'waiting':
        this.waiting = e.text;
        this.live = false;
        return [{ do: 'strip' }];
      case 'refused':
        this.note = e.text;
        return [{ do: 'strip' }, { do: 'note' }];
    }
  }

  /** The note has been up long enough. */
  noteDone(): PageDo[] {
    this.note = null;
    return [{ do: 'strip' }];
  }

  /** This terminal's size is the pane's: what the view holds, not what hold says. */
  get sizeIsOwn(): boolean { return this.live && !this.replaying && this.driver && this.ended === null; }

  /**
   * The terminal takes the size its view holds. Also when nobody else has a say in it: an ended
   * pane, whose last lines the line under it would otherwise cover.
   */
  get fits(): boolean { return this.sizeIsOwn || this.closes; }

  /**
   * Whether the terminal answers what the program asks at this place in the output (its
   * colours, the cursor's place, what it is): only live, and only the pane's own terminal.
   */
  get answers(): boolean { return this.sizeIsOwn; }

  /**
   * Whether something for the program goes on to main. `typed`: the person's keys and pastes,
   * which main keeps through a replay. Otherwise the terminal's own (an answer, a mouse or
   * focus report): during a replay those are about output from before.
   */
  passes(typed: boolean): boolean {
    if (this.gone || this.ended !== null) return false;
    return typed || !this.replaying;
  }

  /** Return lets the view go: there is nothing left to type into. */
  get closes(): boolean { return this.gone || this.ended !== null; }

  /** The line under the terminal, or (`stripOver`) over its foot; null for none. */
  get strip(): string | null {
    if (this.ended !== null) return stripTexts.ended(this.ended);
    if (this.gone) return stripTexts.gone;
    return this.note ?? this.waiting;
  }

  /**
   * The line lies over the terminal and takes no room from it. A pane that waits for its link
   * or says a note is still a program's terminal: a row less, at every reconnect, would have
   * the program told of a new size twice.
   */
  get stripOver(): boolean { return !this.closes; }
}

// MARK: Keys

/** The kitty keyboard protocol's first level, "disambiguate escape codes": all this terminal has. */
const disambiguate = 1;
const deepest = 16;

/**
 * What a program asked of the keyboard (the kitty keyboard protocol's flags), which xterm.js
 * 6.0 doesn't keep. zellij kept them for its own page; here the page does, from the four
 * sequences (CSI > u, CSI < u, CSI = u, CSI ? u), with a stack for each screen as the protocol
 * has it. Only the first level is taken, and the answer to a query says so: it is what makes
 * Shift+Return and Esc tell themselves apart, which Claude Code and neovim ask for.
 */
export class KittyKeys {
  private readonly stacks: Record<'main' | 'alt', number[]> = { main: [], alt: [] };
  private readonly now: Record<'main' | 'alt', number> = { main: 0, alt: 0 };

  flags(alt: boolean): number { return this.now[alt ? 'alt' : 'main']; }
  disambiguates(alt: boolean): boolean { return (this.flags(alt) & disambiguate) !== 0; }

  /** CSI > flags u: the flags before are kept, to come back at the pop. */
  push(alt: boolean, flags: number): void {
    const s = alt ? 'alt' : 'main';
    this.stacks[s].push(this.now[s]);
    // The oldest goes when the stack is full, as kitty has it.
    if (this.stacks[s].length > deepest) this.stacks[s].shift();
    this.now[s] = flags & disambiguate;
  }

  /** CSI < n u: n entries back; past the first, no flags. */
  pop(alt: boolean, n: number): void {
    const s = alt ? 'alt' : 'main';
    for (let i = 0; i < Math.max(1, n); i++) this.now[s] = this.stacks[s].pop() ?? 0;
  }

  /** CSI = flags ; mode u: 1 sets them, 2 adds, 3 takes away. */
  set(alt: boolean, flags: number, mode: number): void {
    const s = alt ? 'alt' : 'main';
    const f = flags & disambiguate;
    this.now[s] = mode === 2 ? this.now[s] | f : mode === 3 ? this.now[s] & ~f : f;
  }

  /** The answer to CSI ? u. */
  report(alt: boolean): string { return `\x1b[?${String(this.flags(alt))}u`; }

  /** The terminal was reset: a replay starts from nothing. */
  reset(): void {
    this.stacks.main = [];
    this.stacks.alt = [];
    this.now.main = 0;
    this.now.alt = 0;
  }
}

export interface PaneKeyModes extends KeyModes {
  /** The program asked for keys that say which they are (`KittyKeys.disambiguates`). */
  kitty: boolean;
}

const csiUNames: Record<number, string> = { 27: 'Esc', 13: 'Enter', 9: 'Tab', 127: 'Backspace' };

/**
 * The bytes a key press writes to a hold pane's program, or null where `keyBytes` has none
 * (text, a modifier alone, the app's ⌘ shortcuts).
 *
 * `keyBytes` says each key the way zellij's page sent it to zellij, which then wrote each
 * program the form it had asked for. Nothing stands between now: a program that asked for the
 * kitty form gets it, and every other gets what terminals have always written, where
 * Shift+Return is Return and Ctrl+letter a control character.
 */
export function paneKeyBytes(k: KeyPress, modes: PaneKeyModes): string | null {
  const said = keyBytes(k);
  if (said === null) return null;
  // Arrows, Home and End with nothing held follow the cursor-key mode in both forms.
  // eslint-disable-next-line no-control-regex -- an escape sequence
  const plain = /^\x1b\[([A-DFH])$/.exec(said);
  if (plain !== null) return modes.appCursor ? `\x1bO${plain[1] ?? ''}` : said;
  if (modes.kitty) return said;
  // eslint-disable-next-line no-control-regex -- an escape sequence
  const u = /^\x1b\[(\d+)(?:;(\d+))?u$/.exec(said);
  if (u === null) return said;
  const code = Number(u[1]), held = Number(u[2] ?? 1) - 1;
  return legacyBytes({ key: csiUNames[code] ?? String.fromCodePoint(code), shift: (held & 1) !== 0, alt: (held & 2) !== 0, ctrl: (held & 4) !== 0 });
}

// MARK: Drawn bytes

/** The page says what it has drawn once this much is, or after `drawnEveryMs`. */
export const drawnEvery = 64 << 10;
export const drawnEveryMs = 30;

/** What the page keeps of a pane above its screen, in lines: about hold's own 4 MB of history. */
export const paneScrollback = 50_000;
