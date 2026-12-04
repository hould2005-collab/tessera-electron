// Links and paths on a hold pane's terminal (M7 step 6, commit 6), as zellij's page has them
// from its shim (src/shims/terminal-extras.ts), with the rules in src/core/screen-targets.ts:
//  - files on screen (OSC 8 file links, and words that look like paths and exist on the host,
//    tried in their pane's folder first) and plain web addresses are underlined;
//  - a click opens what is under it, files in the viewer and links in the browser, once it is
//    known not to be a double-click's first; ⇧-click and ⌘-click at once, and the program never
//    sees a ⌘-click;
//  - a right-click (or ⌃-click) on a file gives the app's menu for it; on anything else it is
//    the program's;
//  - `screenPaths` lists the shown panes' targets, for Open File.
// xterm.js's own activation of a link is left to this: a pane's `linkHandler` does nothing.
// A web address's hint and a file's hover preview are src/renderer/pane-preview.ts'.

import type { ILink, Terminal } from '@xterm/xterm';
import type { PanesBridge } from '../core/pane-page';
import type { PathHit } from '../core/paths-on-screen';
import { claimed, clickOpens, clickTarget, clickWaitMs, fileTargets, readRow, targetsAt, targetsPerRow, webLinks, type Press, type Row, type Target } from '../core/screen-targets';

/** A pane as its links see it. `rect`: where the page draws it, in cells. */
export interface LinkPane { readonly pane: number; readonly term: Terminal; readonly rect: { x: number; y: number } }

/** A row's words as main asks the host about them: the row and columns counted from the page's top left, as zellij's page counts them, and the pane named. */
interface Asked { row: number; pane: number; tokens: { text: string; col: number; fileLink: boolean }[] }

/** How long the host's word on a row is used before it is asked again. */
const keptMs = 5000;

const oscURI = (t: Terminal, id: number): string | undefined => {
  try {
    return (t as unknown as { _core?: { _oscLinkService?: { getLinkData(id: number): { uri: string } | undefined } } })._core?._oscLinkService?.getLinkData(id)?.uri;
  } catch { return undefined; }   // xterm.js's internals moved
};

/** A row of a terminal's buffer, as the rules read it. */
export function rowOf(t: Terminal, y: number): Row | null {
  const line = t.buffer.active.getLine(y);
  if (line === undefined) return null;
  return readRow(t.cols, (x) => {
    const c = line.getCell(x);
    // An OSC 8 link's id is kept with the cell, where the public API doesn't reach.
    return c === undefined ? undefined : { chars: c.getChars(), width: c.getWidth(), link: (c as unknown as { extended?: { urlId?: number } }).extended?.urlId ?? 0 };
  }, (id) => oscURI(t, id));
}

const trim = <K, V>(m: Map<K, V>, size: number) => {
  const first = m.keys().next();
  if (m.size > size && first.done !== true) m.delete(first.value);
};

const stop = (ev: Event) => { ev.preventDefault(); ev.stopImmediatePropagation(); };

/** A terminal cell under the pointer: its column, its row in the view and in the buffer; the screen's place, and a cell's size. */
export interface Cell { x: number; vy: number; y: number; r: DOMRect; cw: number; ch: number }

/** The cell under the pointer on a pane's element, or null off its terminal's screen. */
export function cellAt(el: HTMLElement, t: Terminal, ev: MouseEvent): Cell | null {
  const screen = el.querySelector('.xterm-screen');
  if (screen === null) return null;
  const r = screen.getBoundingClientRect();
  if (ev.clientX < r.left || ev.clientX >= r.right || ev.clientY < r.top || ev.clientY >= r.bottom) return null;
  const cw = r.width / t.cols, ch = r.height / t.rows;
  const x = Math.floor((ev.clientX - r.left) / cw), vy = Math.floor((ev.clientY - r.top) / ch);
  return { x, vy, y: vy + t.buffer.active.viewportY, r, cw, ch };
}

/** What shows what a link opens, by the pointer, for the terminal it is on. */
export interface Hint { show(ev: MouseEvent, uri: string, on: Terminal): void; hide(): void }

export class PageLinks {
  /** The host's answers by row asked, so the underline, a click and the menu ask once. */
  private readonly asked = new Map<string, { at: number; promise: Promise<PathHit[]> }>();
  /** Each underlined target's answer, so a click needn't ask again. */
  private readonly confirmed = new Map<string, { at: number; hit: PathHit }>();

  constructor(private readonly bridge: PanesBridge, private readonly hint: Hint) {}

  /** Underlines, clicks and the menu for a pane, whose page element is `el`. */
  attach(p: LinkPane, el: HTMLElement): void {
    const t = p.term;
    t.registerLinkProvider({ provideLinks: (y, callback) => { this.provide(p, y, callback); } });

    const at = (ev: MouseEvent) => cellAt(el, t, ev);
    /** What a click on a cell opens, as a function, or null. */
    const opener = (c: Cell): (() => void) | null => {
      const row = rowOf(t, c.y);
      const target = row === null ? null : clickTarget(row, c.x);
      if (target === null) return null;
      if (target.kind === 'link') return () => { this.bridge.tell({ open: target.uri }); };
      return () => { void this.fileAt(p, c.vy, target.found).then((f) => { if (f !== null) this.bridge.tell({ openPath: f.hit }); }); };
    };

    let down: Press | null = null, pending: number | undefined, swallowUp = false;
    // A right-click on what may be a file is kept from the program until the host says: a file
    // gets the app's menu, anything else gets its click back.
    interface RightPress { target: EventTarget; at: number; init: MouseEventInit & { button: number }; up: boolean; passUp: boolean }
    let right: RightPress | null = null, replaying = false;
    const replay = (press: RightPress, types: string[]) => {
      replaying = true;
      try {
        for (const type of types) press.target.dispatchEvent(new MouseEvent(type, { ...press.init, buttons: type === 'mousedown' ? (press.init.button === 2 ? 2 : 1) : 0 }));
      } finally { replaying = false; }
    };

    el.addEventListener('mousedown', (ev) => {
      if (replaying) return;
      window.clearTimeout(pending);
      pending = undefined;
      down = null;
      // A release that never came here (let go over another pane, the bar, or a menu that took
      // it) leaves nothing to swallow the next one's.
      swallowUp = false;
      right = null;
      const c = at(ev);
      if (c === null) return;
      // ⌘-click: at once, and never the program's, press or release.
      if (ev.button === 0 && ev.metaKey) {
        stop(ev);
        swallowUp = true;
        opener(c)?.();
        return;
      }
      if (ev.button === 2 || (ev.button === 0 && ev.ctrlKey)) {
        const row = rowOf(t, c.y);
        const found = row === null ? [] : targetsAt(row, c.x);
        if (found.length === 0 || ev.target === null) return;
        stop(ev);
        const press: RightPress = {
          target: ev.target, at: Date.now(), up: false, passUp: false,
          init: {
            bubbles: true, cancelable: true, view: window, detail: 1, button: ev.button,
            clientX: ev.clientX, clientY: ev.clientY, screenX: ev.screenX, screenY: ev.screenY,
            ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, altKey: ev.altKey, metaKey: ev.metaKey,
          },
        };
        right = press;
        // Once this press is done: xterm.js drops a release replayed from inside it.
        void this.fileAt(p, c.vy, found).then((f) => window.setTimeout(() => {
          if (f !== null) { this.bridge.tell({ pathMenu: f.hit }); return; }
          if (press.up) { replay(press, ['mousedown', 'mouseup']); return; }
          press.passUp = true;
          replay(press, ['mousedown']);
        }, 0));
        return;
      }
      if (ev.button === 0) down = { x: ev.clientX, y: ev.clientY, at: Date.now() };
    }, true);

    el.addEventListener('mouseup', (ev) => {
      if (replaying) return;
      if (swallowUp && ev.button === 0) { swallowUp = false; stop(ev); return; }
      const press = right;
      if (press !== null && ev.button === press.init.button) {
        right = null;
        if (press.passUp || Date.now() - press.at > 5000) return;
        press.up = true;
        stop(ev);
        return;
      }
      const d = down;
      down = null;
      const how = clickOpens(d, { x: ev.clientX, y: ev.clientY, at: Date.now(), button: ev.button, shift: ev.shiftKey, meta: ev.metaKey, ctrl: ev.ctrlKey, alt: ev.altKey, detail: ev.detail });
      const c = how === null ? null : at(ev);
      const go = c === null ? null : opener(c);
      if (go === null) return;
      if (how === 'now') go();
      else pending = window.setTimeout(() => { pending = undefined; go(); }, clickWaitMs);
    }, true);

    el.addEventListener('contextmenu', (ev) => {
      const c = at(ev);
      const row = c === null ? null : rowOf(t, c.y);
      if (c !== null && row !== null && targetsAt(row, c.x).length > 0) stop(ev);
    }, true);
  }

  /** The panes' targets, row by row, for Open File: what main's `screenRows` reads, which keeps the first rows. The focused pane comes first. */
  screenPaths(panes: readonly LinkPane[]): Asked[] {
    const out: Asked[] = [];
    for (const p of panes) {
      const t = p.term, top = t.buffer.active.viewportY;
      for (let vy = 0; vy < t.rows; vy++) {
        const row = rowOf(t, top + vy);
        const found = row === null ? [] : fileTargets(row).slice(0, targetsPerRow);
        if (found.length > 0) out.push(this.request(p, vy, found));
      }
    }
    return out;
  }

  /** The underlines of a row (`y` from 1): its web addresses at once, its files once the host has said. */
  private provide(p: LinkPane, y: number, callback: (links: ILink[] | undefined) => void): void {
    const t = p.term;
    const row = rowOf(t, y - 1);
    if (row === null) { callback(undefined); return; }
    // Only the underline (and a web address's hint): a click is the pane's handler's, and so is
    // what it opens; a file's preview is the page's.
    const link = (col: number, endCol: number, text: string): ILink => ({ range: { start: { x: col + 1, y }, end: { x: endCol, y } }, text, decorations: { underline: true, pointerCursor: true }, activate: () => undefined });
    const web = webLinks(row).map((w) => ({
      ...link(w.col, w.endCol, w.url),
      hover: (ev: MouseEvent) => { this.hint.show(ev, w.url, t); },
      leave: () => { this.hint.hide(); },
    }));
    const found = fileTargets(row).slice(0, targetsPerRow);
    if (found.length === 0) { callback(web.length > 0 ? web : undefined); return; }
    const vy = y - 1 - t.buffer.active.viewportY;
    void this.resolve(p, vy, found).then((hits) => {
      const files = claimed(found, hits).map(({ target, hit }) => {
        this.confirmed.set(this.key(p, vy, target), { at: Date.now(), hit });
        trim(this.confirmed, 400);
        return link(target.col, target.endCol, target.text);
      });
      const all = [...web, ...files];
      callback(all.length > 0 ? all : undefined);
    });
  }

  private request(p: LinkPane, vy: number, found: readonly Target[]): Asked {
    return { row: p.rect.y + vy, pane: p.pane, tokens: found.map((k) => ({ text: k.text, col: p.rect.x + k.col, fileLink: k.fileLink })) };
  }

  private key(p: LinkPane, vy: number, k: Target): string { return JSON.stringify([p.pane, vy, k.col, k.fileLink, k.text]); }

  /** Which of a row's targets are files on the host: asked of main, and kept a few seconds. */
  private resolve(p: LinkPane, vy: number, found: readonly Target[]): Promise<PathHit[]> {
    const req = this.request(p, vy, found);
    const key = JSON.stringify(req);
    const had = this.asked.get(key);
    if (had !== undefined && Date.now() - had.at < keptMs) return had.promise;
    const promise = this.bridge.paths(req).then((r) => (Array.isArray(r) ? r as PathHit[] : [])).catch(() => []);
    this.asked.set(key, { at: Date.now(), promise });
    trim(this.asked, 200);
    return promise;
  }

  /**
   * The file among the targets under a cell (`vy`: its row in the view), and the column its
   * text starts at: the one underlined there, else the first the host finds.
   */
  fileAt(p: LinkPane, vy: number, found: readonly Target[]): Promise<{ hit: PathHit; col: number } | null> {
    for (const k of found) {
      const known = this.confirmed.get(this.key(p, vy, k));
      if (known !== undefined && Date.now() - known.at < keptMs) return Promise.resolve({ hit: known.hit, col: k.col });
    }
    return this.resolve(p, vy, found).then((hits) => {
      const hit = hits[0], k = hit === undefined ? undefined : found[hit.index];
      return hit !== undefined && k !== undefined ? { hit, col: k.col } : null;
    });
  }
}
