// Hover previews and the link hint on a hold pane's terminal (M7 step 6, commit 6b), as zellij's
// page has them from its shim (src/shims/terminal-extras.ts), with the rules in
// src/core/hover-rest.ts:
//  - a path that exists shows what it holds (main's `preview`: lines of a file around the line
//    it names, a picture of an image or PDF, a folder's entries) in a card under it;
//  - a web address or an OSC 8 link shows what a click opens, by the pointer.

import type { Terminal } from '@xterm/xterm';
import type { Palette } from '../core/appearance';
import { previewCardOf, type PreviewCard } from '../core/hover-preview';
import { cardPlace, HoverRest, linkHint, type HoverDo } from '../core/hover-rest';
import type { PanesBridge } from '../core/pane-page';
import type { PreviewMode } from '../core/path-preview';
import { targetsAt, type Target } from '../core/screen-targets';
import { cellAt, rowOf, type Cell, type Hint, type LinkPane, type PageLinks } from './pane-links';

declare global {
  interface Window {
    /** View ▸ Hover Previews, set by main when it changes (`modeScript`). */
    __zmPreviewMode?: PreviewMode;
    /** Main's word that the mode changed: what is shown goes. */
    __zmDropHover?: () => void;
  }
}

/** How the page looks now: its colours, whether it is Day, and the terminal's font. */
export interface PopupLook { palette: Palette; day: boolean; font: string }

/** How long a path's preview is kept to be shown again. */
const keptMs = 5000;

const el = (tag: string, text: string | null, css = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (text !== null) e.textContent = text;
  e.style.cssText = css;
  return e;
};

/** What a web address or an OSC 8 link opens, by the pointer, while it is on the link. */
export class LinkTip implements Hint {
  private tip: HTMLElement | null = null;
  /** The terminal whose link it is for. */
  private on: Terminal | null = null;

  constructor(private readonly look: () => PopupLook) {}

  show(ev: MouseEvent, uri: string, on: Terminal): void {
    this.hide();
    this.on = on;
    const k = this.look().palette;
    this.tip = el('div', linkHint(uri), 'position:fixed;z-index:50;pointer-events:none;font:12px -apple-system,sans-serif;'
      + `color:${k.text};background:${k.raised};border:1px solid ${k.comment};border-radius:6px;padding:3px 7px;`
      + `left:${String(ev.clientX + 14)}px;top:${String(ev.clientY + 18)}px;max-width:70%;`);
    this.tip.className = 'link-hint';
    document.body.append(this.tip);
  }

  hide(): void {
    this.tip?.remove();
    this.tip = null;
    this.on = null;
  }

  /** A terminal hidden or let go: xterm.js says nothing of the link the pointer was on. */
  gone(t: Terminal): void { if (this.on === t) this.hide(); }
}

/** The word under the pointer that may be a file: its pane, its cell, its targets, and a key saying which and where. */
interface Pointer { p: LinkPane; cell: Cell; found: Target[]; word: string }

const wordKey = (p: LinkPane, vy: number, found: readonly Target[]) => JSON.stringify([p.pane, vy, found.map((k) => [k.col, k.endCol, k.text])]);

export class PagePreviews {
  private readonly rest = new HoverRest(() => window.__zmPreviewMode ?? this.bridge.previewMode, () => Date.now());
  /** The panes by their elements: only a shown one is ever under the pointer. */
  private readonly panes = new WeakMap<Element, LinkPane>();
  private pointer: Pointer | null = null;
  private timer: number | undefined;
  /** Counts the hides: a preview on its way when one came is dropped. */
  private gen = 0;
  /** The card, the word it is for, and the column that word's text starts at, where it goes. */
  private card: { el: HTMLElement; at: Pointer; col: number } | null = null;
  private readonly asked = new Map<string, { at: number; promise: Promise<PreviewCard | null> }>();

  constructor(private readonly bridge: PanesBridge, private readonly links: PageLinks, private readonly tip: LinkTip, private readonly look: () => PopupLook) {
    window.addEventListener('mousemove', (ev) => { this.moved(ev); }, true);
    window.addEventListener('mousedown', () => { this.act(this.rest.quiet()); }, true);
    window.addEventListener('keydown', (ev) => { this.act(ev.key === 'Alt' ? this.rest.option(true, ev.repeat) : this.rest.quiet()); }, true);
    window.addEventListener('keyup', (ev) => { if (ev.key === 'Alt') this.act(this.rest.option(false)); }, true);
    window.addEventListener('wheel', () => { this.act(this.rest.quiet()); }, { capture: true, passive: true });
    window.addEventListener('blur', () => { this.act(this.rest.stop()); });
    document.addEventListener('mouseleave', () => { this.pointer = null; this.act(this.rest.left()); });
    window.__zmDropHover = () => { this.act(this.rest.stop()); };
  }

  /** A pane's terminal, on its page element. */
  attach(p: LinkPane, paneEl: HTMLElement): void {
    this.panes.set(paneEl, p);
    // The word under the card changed (new output, another screen): it goes.
    p.term.onRender(() => {
      const c = this.card?.at;
      if (c?.p !== p) return;
      const row = rowOf(p.term, c.cell.vy + p.term.buffer.active.viewportY);
      const found = row === null ? [] : targetsAt(row, c.cell.x);
      this.act(this.rest.under(found.length > 0 ? wordKey(p, c.cell.vy, found) : null));
    });
  }

  /**
   * A pane hidden (another tab shown) or let go: what the pointer was on there, and its card,
   * go, as if the pointer had left; ⌥ shows nothing until it moves. Its terminal no longer
   * draws, so the word under the card can't be read again.
   */
  gone(p: LinkPane): void {
    this.tip.gone(p.term);
    if (this.pointer?.p !== p && this.card?.at.p !== p) return;
    this.pointer = null;
    this.act(this.rest.left());
  }

  private moved(ev: MouseEvent): void {
    const paneEl = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.pane') : null;
    const p = paneEl === null ? undefined : this.panes.get(paneEl);
    const cell = p === undefined || paneEl === null ? null : cellAt(paneEl, p.term, ev);
    const row = p === undefined || cell === null ? null : rowOf(p.term, cell.y);
    const found = row === null || cell === null ? [] : targetsAt(row, cell.x);
    this.pointer = p !== undefined && cell !== null && found.length > 0 ? { p, cell, found, word: wordKey(p, cell.vy, found) } : null;
    this.act(this.rest.move({ word: this.pointer?.word ?? null, x: ev.clientX, y: ev.clientY, alt: ev.altKey, held: ev.buttons !== 0 }));
  }

  private act(dos: readonly HoverDo[]): void {
    for (const d of dos) {
      window.clearTimeout(this.timer);
      this.timer = undefined;
      if (d.do === 'hide') {
        this.gen += 1;
        this.card?.el.remove();
        this.card = null;
      } else if (d.do === 'wait') {
        this.timer = window.setTimeout(() => {
          this.timer = undefined;
          this.act(this.rest.due(this.pointer?.p.term.hasSelection() === true));
        }, d.ms);
      } else this.show();
    }
  }

  /** The file under the pointer, once the host has said it is one, and its preview has come. */
  private show(): void {
    const at = this.pointer;
    if (at === null) return;
    const gen = this.gen;
    void this.links.fileAt(at.p, at.cell.vy, at.found).then((f) => {
      if (f === null || gen !== this.gen) return;
      const body = { path: f.hit.path, dir: f.hit.dir, line: f.hit.line ?? 0 };
      const key = JSON.stringify(body);
      let got = this.asked.get(key);
      if (got === undefined || Date.now() - got.at > keptMs) {
        got = { at: Date.now(), promise: this.bridge.preview(body).then(previewCardOf).catch(() => null) };
        this.asked.delete(key);
        this.asked.set(key, got);
        const first = this.asked.keys().next();
        if (this.asked.size > 50 && first.done !== true) this.asked.delete(first.value);
      }
      return got.promise.then((card) => { if (card !== null && gen === this.gen) this.draw(at, card, f.col); });
    });
  }

  private draw(at: Pointer, data: PreviewCard, col: number): void {
    this.act([{ do: 'hide' }]);
    this.tip.hide();
    const { palette: k, day, font } = this.look();
    const mono = `12px/1.45 ${font}`;
    const me = el('div', null, 'position:fixed;z-index:60;pointer-events:none;visibility:hidden;box-sizing:border-box;'
      + `max-width:min(640px,calc(100vw - 16px));min-width:200px;background:${k.sunk};color:${k.text};`
      + `border:1px solid ${k.comment};border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,${day ? '.18' : '.5'});overflow:hidden;`
      + 'font:12px -apple-system,sans-serif;');
    me.className = 'hover-preview';
    const head = el('div', null, `display:flex;gap:12px;align-items:baseline;padding:5px 10px;background:${k.background};border-bottom:1px solid ${k.raised};`);
    const mark = data.kind === 'text' ? data.mark : undefined;
    head.append(
      el('span', data.display + (mark !== undefined ? `:${String(mark)}` : ''), `flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${k.purple};font-weight:600;`),
      el('span', 'Click to open', `color:${k.comment};white-space:nowrap;font-size:11px;`),
    );
    me.append(head);
    let body: HTMLElement;
    switch (data.kind) {
      case 'text':
        body = el('div', null, `padding:5px 0;font:${mono};`);
        data.lines.forEach((text, i) => {
          const n = data.first + i, marked = n === data.mark;
          const line = el('div', null, `display:flex;white-space:pre;padding-right:10px;${marked ? `background:color-mix(in srgb,${k.purple} 20%,transparent);` : ''}`);
          line.append(
            el('span', String(n), `flex:none;min-width:3em;text-align:right;padding:0 10px 0 6px;color:${marked ? k.purple : k.comment};`),
            el('span', text === '' ? ' ' : text, 'overflow:hidden;text-overflow:ellipsis;'),
          );
          body.append(line);
        });
        break;
      case 'image': {
        body = el('div', null, 'padding:8px 10px 6px;text-align:center;');
        const img = document.createElement('img');
        img.style.cssText = 'display:block;max-width:360px;max-height:260px;margin:0 auto 5px;border-radius:4px;';
        img.onload = () => { this.place(me); };
        img.src = data.src;
        body.append(img, el('div', data.caption, `color:${k.comment};font-size:11px;`));
        break;
      }
      case 'folder':
        body = el('div', null, `padding:5px 10px;font:${mono};${data.entries.length > 7 ? 'columns:2;column-gap:20px;' : ''}`);
        for (const e of data.entries) body.append(el('div', e.name + (e.dir ? '/' : ''), `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${e.dir ? k.cyan : k.text};`));
        if (data.more > 0) body.append(el('div', `+${String(data.more)} more`, `color:${k.comment};`));
        break;
      case 'note':
        body = el('div', data.text, 'padding:7px 10px;');
        break;
    }
    me.append(body);
    document.body.append(me);
    this.card = { el: me, at, col };
    this.rest.drawn();
    this.place(me);
  }

  /** Under the word, or over it when there is no room under; inside the window. */
  private place(me: HTMLElement): void {
    if (this.card?.el !== me) return;
    const c = this.card.at.cell;
    const word = { left: c.r.left + this.card.col * c.cw, top: c.r.top + c.vy * c.ch, bottom: c.r.top + (c.vy + 1) * c.ch };
    const at = cardPlace(word, { w: me.offsetWidth, h: me.offsetHeight }, { w: window.innerWidth, h: window.innerHeight });
    me.style.left = `${String(at.left)}px`;
    me.style.top = `${String(at.top)}px`;
    me.style.visibility = 'visible';
  }
}
