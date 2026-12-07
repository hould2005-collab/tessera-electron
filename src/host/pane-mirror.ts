// The app's headless terminal for one hold pane (M7 step 5, commit 5), in main: an
// @xterm/headless terminal fed by a standby `PaneFeed`. Its decisions are src/core/pane-mirror.ts.
//
// Every event is applied where xterm.js has parsed the output up to it (a write's callback), as
// the page does: what the program asked in a replay isn't answered, and the size changes between
// the same bytes it came between.

// @xterm/headless is CommonJS, in which Node's ESM loader finds no named exports: the built main
// takes it whole. (Vitest's loader would find them, so only the built app shows this.)
import headless from '@xterm/headless';
import type { IMarker, Terminal } from '@xterm/headless';
import type { HoldColours } from '../core/hold-frames';
import type { PaneEvent } from '../core/pane-feed';
import { colourAnswer, mirrorScrollback, MirrorView, screenDump, StatusEnds, statusQueryAnswer } from '../core/pane-mirror';
import { KittyKeys } from '../core/pane-page';
import { lastOutput, markKind, placeAt, rangeText, type MarkKind } from '../core/scrollback';
import { utf8Encode } from '../core/utf8';

/** The prompt marks kept: four for each command, for the last 64 commands. */
const keptMarks = 256;

export interface MirrorTo {
  /** The terminal's answer to the program, for the feed (`PaneFeed.type(bytes, true)`). */
  answer(bytes: Uint8Array): void;
  /** It has drawn this many more bytes of output (`PaneFeed.drawn`). */
  drawn(bytes: number): void;
  colours(): HoldColours;
}

export class PaneMirror {
  readonly view = new MirrorView();
  private readonly term: Terminal;
  private readonly kitty = new KittyKeys();
  /** How each OSC 7501 written to the terminal ended, for its answer. */
  private readonly statusEnds = new StatusEnds();
  /** Told after each write it has parsed: what it shows may have changed. */
  private readonly changes = new Set<() => void>();
  /**
   * The shell's prompt marks (OSC 133) on the main screen, the last `keptMarks`: a marker on the
   * row the mark's line starts on, which follows the scrollback, and how far into the line it is.
   */
  private marks: { kind: MarkKind; at: IMarker; offset: number }[] = [];
  /** Whether the shell has marked a prompt here: a note says which of two things is missing. */
  private marked = false;
  private disposed = false;

  constructor(private readonly to: MirrorTo) {
    const term = new headless.Terminal({ cols: 80, rows: 24, scrollback: mirrorScrollback, allowProposedApi: true });
    this.term = term;
    term.onData((d) => { this.answer(d); });
    const P = term.parser;
    const alt = () => term.buffer.active.type === 'alternate';
    const n = (p: number | number[] | undefined, or: number) => (typeof p === 'number' ? p : or);
    // The keyboard flags a program asks for, as the page keeps them: the app's `keys` follow them.
    P.registerCsiHandler({ prefix: '>', final: 'u' }, (p) => { this.kitty.push(alt(), n(p[0], 0)); return true; });
    P.registerCsiHandler({ prefix: '<', final: 'u' }, (p) => { this.kitty.pop(alt(), n(p[0], 1)); return true; });
    P.registerCsiHandler({ prefix: '=', final: 'u' }, (p) => { this.kitty.set(alt(), n(p[0], 0), n(p[1], 1)); return true; });
    P.registerCsiHandler({ prefix: '?', final: 'u' }, () => { this.answer(this.kitty.report(alt())); return true; });
    P.registerEscHandler({ final: 'c' }, () => { this.kitty.reset(); this.forgetMarks(); return false; });
    // Where the shell's commands start and end, for scroll mode's `c`.
    P.registerOscHandler(133, (data) => {
      const kind = markKind(data);
      if (kind === null || alt()) return true;
      const b = term.buffer.active;
      let up = 0;
      while (b.getLine(b.baseY + b.cursorY - up)?.isWrapped === true) up++;
      const at = term.registerMarker(-up);
      if (at === undefined) return true;
      this.marked = true;
      this.marks.push({ kind, at, offset: up * term.cols + b.cursorX });
      while (this.marks.length > keptMarks) this.marks.shift()?.at.dispose();
      return true;
    });
    // xterm.js answers the colours only where it draws: here they are the app's terminals' own.
    for (const osc of [10, 11, 12]) {
      P.registerOscHandler(osc, (data) => {
        const a = colourAnswer(osc, data, this.to.colours());
        if (a !== null) this.answer(a);
        return a !== null;
      });
    }
    // Asked by an agent before it reports what it does (M7 step 7), as zellij answers it.
    P.registerOscHandler(7501, (data) => {
      const a = statusQueryAnswer(data, this.statusEnds.take());
      if (a !== null) this.answer(a);
      return true;
    });
  }

  private answer(data: string): void {
    if (this.view.answers && !this.disposed) this.to.answer(utf8Encode(data));
  }

  /** An event from its feed. */
  event(e: PaneEvent): void {
    if (this.disposed) return;
    if (e.kind === 'output') {
      const bytes = e.bytes;
      this.statusEnds.read(bytes);
      this.term.write(bytes, () => { this.to.drawn(bytes.length); this.changed(); });
      return;
    }
    // A replay starts the terminal afresh: nothing written yet is from after it.
    if (e.kind === 'replay') this.statusEnds.reset();
    this.term.write('', () => {
      if (this.disposed) return;
      for (const d of this.view.apply(e)) {
        if (d.do === 'reset') { this.term.reset(); this.kitty.reset(); this.forgetMarks(); }
        else if (d.cols !== this.term.cols || d.rows !== this.term.rows) this.term.resize(d.cols, d.rows);
      }
      this.changed();
    });
  }

  private changed(): void { for (const f of [...this.changes]) f(); }

  /** `f` after each write parsed, until the returned function is called. */
  onChange(f: () => void): () => void {
    this.changes.add(f);
    return () => { this.changes.delete(f); };
  }

  /** What it shows, as `zellij action dump-screen` gives it (`screenDump`). */
  screen(o: { full: boolean; ansi: boolean }): string {
    return screenDump(this.term.buffer.active, this.term.rows, o);
  }

  /**
   * The output of the last command that has ended, where the shell marks its prompts (OSC 133);
   * null when none is marked in what it keeps.
   */
  lastOutput(): { text: string } | { none: 'unmarked' | 'noneLeft' } {
    const cols = this.term.cols;
    const marks = this.marks.filter((m) => !m.at.isDisposed && m.at.line >= 0).map((m) => ({ kind: m.kind, ...placeAt(m.at.line, m.offset, cols) }));
    const r = lastOutput(marks);
    if (r === null) return { none: this.marked ? 'noneLeft' : 'unmarked' };
    return { text: rangeText(this.term.buffer.normal, r.from, r.to) };
  }

  /**
   * The main screen's lines, kept and shown, with a line longer than the terminal is wide in one
   * piece, for an editor: the shell's history under a full-screen program, not that program's screen.
   */
  scrollbackText(): string {
    const b = this.term.buffer.normal;
    return rangeText(b, { line: 0, col: 0 }, { line: Math.max(0, b.length - 1), col: this.term.cols });
  }

  private forgetMarks(): void {
    for (const m of this.marks) m.at.dispose();
    this.marks = [];
  }

  /** What the program asked of a terminal that the app's own writes follow, as parsed so far. */
  get modes(): { appCursor: boolean; bracketed: boolean; kitty: boolean } {
    const m = this.term.modes;
    return { appCursor: m.applicationCursorKeysMode, bracketed: m.bracketedPasteMode, kitty: this.kitty.disambiguates(this.term.buffer.active.type === 'alternate') };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.changes.clear();
    this.term.dispose();
  }
}
