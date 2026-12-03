// The app's headless terminal for one hold pane (M7 step 5, commit 5), in main: an
// @xterm/headless terminal fed by a standby `PaneFeed`. Its decisions are src/core/pane-mirror.ts.
//
// Every event is applied where xterm.js has parsed the output up to it (a write's callback), as
// the page does: what the program asked in a replay isn't answered, and the size changes between
// the same bytes it came between.

// @xterm/headless is CommonJS, in which Node's ESM loader finds no named exports: the built main
// takes it whole. (Vitest's loader would find them, so only the built app shows this.)
import headless from '@xterm/headless';
import type { Terminal } from '@xterm/headless';
import type { HoldColours } from '../core/hold-frames';
import type { PaneEvent } from '../core/pane-feed';
import { colourAnswer, mirrorScrollback, MirrorView, screenDump } from '../core/pane-mirror';
import { KittyKeys } from '../core/pane-page';
import { utf8Encode } from '../core/utf8';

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
  /** Told after each write it has parsed: what it shows may have changed. */
  private readonly changes = new Set<() => void>();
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
    P.registerEscHandler({ final: 'c' }, () => { this.kitty.reset(); return false; });
    // xterm.js answers the colours only where it draws: here they are the app's terminals' own.
    for (const osc of [10, 11, 12]) {
      P.registerOscHandler(osc, (data) => {
        const a = colourAnswer(osc, data, this.to.colours());
        if (a !== null) this.answer(a);
        return a !== null;
      });
    }
  }

  private answer(data: string): void {
    if (this.view.answers && !this.disposed) this.to.answer(utf8Encode(data));
  }

  /** An event from its feed. */
  event(e: PaneEvent): void {
    if (this.disposed) return;
    if (e.kind === 'output') {
      const bytes = e.bytes;
      this.term.write(bytes, () => { this.to.drawn(bytes.length); this.changed(); });
      return;
    }
    this.term.write('', () => {
      if (this.disposed) return;
      for (const d of this.view.apply(e)) {
        if (d.do === 'reset') { this.term.reset(); this.kitty.reset(); }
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
