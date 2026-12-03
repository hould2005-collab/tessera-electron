import type { PageMessage, PathHit, PreviewData, PopupColours, XtermLink, XtermTerminal } from './page';

/**
 * Makes the terminal behave like a Mac terminal app:
 *  - ⌘C with text selected in the page copies it (keys are the key input's,
 *    src/preload/key-input.ts);
 *  - copies (zellij's mouse selection, and programs like neovim using OSC 52) reach the Mac
 *    clipboard through the app. Programs can't read the clipboard;
 *  - links open through the app (web links in the browser, file links in the viewer);
 *  - file paths in the terminal (agent output, compiler errors, `ls`) are links when they exist
 *    on the host: a click opens them in the viewer (a drag still selects);
 *  - a right-click on such a path shows the app's menu for it (`pathMenu`);
 *  - a path can show a preview of what it holds when the pointer rests on it;
 *  - `__zmScreenPaths()` lists the path-like words on screen, for Open File; `__zmCursor()` gives
 *    the cursor's cell, for telling which pane a paste goes to.
 */
/** `colours`: Night's and Day's (appearance.ts), taken as `prefers-color-scheme` says when each popup is drawn. */
export function terminalExtras(colours: { night: PopupColours; day: PopupColours }): void {
  const day = window.matchMedia('(prefers-color-scheme: light)');
  const k = () => (day.matches ? colours.day : colours.night);
  const tell = (msg: PageMessage) => { window.webkit?.messageHandlers?.zm?.postMessage(msg); };
  const resolver = () => window.webkit?.messageHandlers?.zmpath;

  interface Candidate { text: string; start: number; end: number }
  /** What can be a file on a row: an OSC 8 file link (`text` its URI), or a word. */
  interface Target { text: string; col: number; endCol: number; fileLink: boolean }
  interface Row { plain: string; cols: number[]; links: { uri: string; col: number; endCol: number }[] }
  interface Cell { t: XtermTerminal; r: DOMRect; cw: number; ch: number; x: number; vy: number; y: number }
  /** The targets under a cell, the likeliest first, keyed by where they are on screen. */
  interface PathAt { found: Target[]; key: string }

  // Clipboard: writes go to the Mac clipboard through the app; reads are refused.
  try {
    Object.assign(navigator.clipboard, {
      writeText: (text: string) => { tell({ copy: text }); return Promise.resolve(); },
      readText: () => Promise.resolve(''),
    });
  } catch { /* no clipboard API here */ }

  // Clicks. A plain click opens what's under the pointer, as a click on a link would anywhere
  // else: a path that exists in the viewer, a web or OSC 8 link in the browser. The script finds
  // the target itself (`targetAt`) rather than wait for xterm's link activation: xterm drops a
  // link whenever its rows are drawn again, and zellij redraws them for every click it's sent,
  // so a plain click never got there. It has to be a click: a drag selects, and the first click
  // of a double-click waits 250 ms for a second one (a double-click selects a word and opens
  // nothing). Shift-click opens at once; ⌘-click too, and zellij never sees it (in `hook`).
  let down: { x: number; y: number; at: number } | null = null;
  let pending: ReturnType<typeof setTimeout> | undefined, clickedAt = 0;
  window.addEventListener('mousedown', (ev) => {
    if (pending) { clearTimeout(pending); pending = undefined; }
    dropHover();
    quiet();
    down = ev.button === 0 && !ev.metaKey ? { x: ev.clientX, y: ev.clientY, at: Date.now() } : null;
  }, true);
  window.addEventListener('mouseup', (ev) => {
    const d = down;
    down = null;
    if (!d || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.altKey || ev.detail > 1) return;
    if (Math.abs(ev.clientX - d.x) + Math.abs(ev.clientY - d.y) > 4 || Date.now() - d.at > 600) return;
    const go = targetAt(ev);
    if (!go) return;
    clickedAt = Date.now();
    if (ev.shiftKey) { go(); return; }
    pending = setTimeout(() => { pending = undefined; go(); }, 250);
  }, true);
  // xterm's own activation of a link the script already opened (zellij's web-link addon calls
  // window.open) is dropped; anything else the page opens goes to the app.
  window.open = (url?: string | URL) => {
    if (Date.now() - clickedAt > 1000) tell({ open: String(url) });
    return null;
  };
  // A right-click (or ⌃-click) on a path that exists shows the app's menu for it (Open, Copy,
  // Download, Copy Path) instead of the page's or zellij's. It's caught on the press: by the
  // contextmenu event xterm has already sent the press to zellij, which opens a menu of its
  // own. A word that turns out not to be a file gets its click back, so zellij's menu comes up
  // as it would have.
  interface Press { target: EventTarget; at: number; init: MouseEventInit & { button: number }; up: boolean; passUp: boolean }
  let rightPress: Press | null = null, replaying = false;
  const replay = (press: Press, types: string[]) => {
    replaying = true;
    try {
      for (const type of types) {
        press.target.dispatchEvent(new MouseEvent(type, {
          ...press.init,
          buttons: type === 'mousedown' ? (press.init.button === 2 ? 2 : 1) : 0,
        }));
      }
    } finally { replaying = false; }
  };
  window.addEventListener('mousedown', (ev) => {
    if (replaying || !(ev.button === 2 || (ev.button === 0 && ev.ctrlKey))) return;
    const c = cellAt(ev);
    const p = c && pathAt(c);
    if (!c || !p || !ev.target) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const press: Press = {
      target: ev.target, at: Date.now(), up: false, passUp: false,
      init: {
        bubbles: true, cancelable: true, view: window, detail: 1, button: ev.button,
        clientX: ev.clientX, clientY: ev.clientY, screenX: ev.screenX, screenY: ev.screenY,
        ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, altKey: ev.altKey, metaKey: ev.metaKey,
      },
    };
    rightPress = press;
    dropHover();
    quiet();
    // Answered once this press is done dispatching: xterm drops a release replayed from inside it.
    void confirmPath(c.vy, p).then((got) => setTimeout(() => {
      if (got) { tell({ pathMenu: got.hit }); return; }
      // Not a file: zellij gets the click after all. The press now; the release now too if it
      // came already, else when it comes.
      if (press.up) { replay(press, ['mousedown', 'mouseup']); return; }
      press.passUp = true;
      replay(press, ['mousedown']);
    }, 0));
  }, true);
  // Its release is kept from xterm too, unless xterm has had the press by then.
  window.addEventListener('mouseup', (ev) => {
    const press = rightPress;
    if (replaying || ev.button !== press?.init.button) return;
    rightPress = null;
    if (press.passUp || Date.now() - press.at > 5000) return;
    press.up = true;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);
  window.addEventListener('contextmenu', (ev) => {
    const c = cellAt(ev);
    if (!c || !pathAt(c)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);
  // Where the cursor is, in screen cells: it's in the pane zellij has focused.
  window.__zmCursor = () => {
    const t = window.term;
    return t ? [t.buffer.active.cursorX, t.buffer.active.cursorY] : null;
  };
  // A preview goes away on a key, a click, a scroll, or the pointer leaving the page, and none
  // comes up for a moment after one of those. Pressing ⌥ shows one at once.
  const quiet = () => { quietUntil = Date.now() + 600; };
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Alt') {
      if (!ev.repeat) showNow();
      return;
    }
    dropHover();
    quiet();
  }, true);
  window.addEventListener('keyup', (ev) => {
    if (ev.key === 'Alt' && previewMode() === 'option') dropHover();
  }, true);
  window.addEventListener('wheel', () => { dropHover(); quiet(); }, { capture: true, passive: true });
  window.addEventListener('blur', () => { dropHover(); });
  document.addEventListener('mouseleave', () => { pointer = null; dropHover(); });

  // ⌘C with a selection copies it. Other ⌘ keys go on to the key input, which leaves those
  // that aren't line edits to the app's menus.
  window.addEventListener('keydown', (ev) => {
    if (!ev.metaKey || ev.ctrlKey || ev.altKey || (ev.key !== 'c' && ev.key !== 'C')) return;
    const t = window.term;
    if (!t?.hasSelection()) return;
    tell({ copy: t.getSelection() });
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);

  // An OSC 8 link's URI (xterm keeps them by id).
  const oscURI = (t: XtermTerminal, id: number): string | undefined => {
    try { return t._core?._oscLinkService?.getLinkData(id)?.uri; } catch { return undefined; }   // xterm's internals moved
  };
  const isFileLink = (uri: string) => /^file:/i.test(uri);
  // A screen row: its text with each OSC 8 link's label blanked out (`plain`), the column each
  // character starts at, and its links with the columns their labels take.
  const rowText = (t: XtermTerminal, y: number): Row | null => {
    const line = t.buffer.active.getLine(y);
    if (!line) return null;
    let plain = '', lastID = 0, uri: string | undefined;
    const cols: number[] = [];
    const links: Row['links'] = [];
    for (let x = 0; x < t.cols; x++) {
      const cell = line.getCell(x);
      const width = cell?.getWidth() ?? 0;
      if (!cell || width === 0) continue;   // the second half of a wide character
      const ch = cell.getChars() || ' ';
      const id = cell.extended?.urlId ?? 0;
      if (id !== lastID) {
        lastID = id;
        uri = id ? oscURI(t, id) : undefined;
        if (uri) links.push({ uri, col: x, endCol: x });
      }
      const link = links[links.length - 1];
      if (uri && link) link.endCol = x + width;
      cols.push(...new Array<number>(ch.length).fill(x));   // one per UTF-16 unit, as the regexes count
      plain += uri ? ' '.repeat(ch.length) : ch;
    }
    cols.push(t.cols);
    return { plain, cols, links };
  };
  const at = (cols: number[], i: number) => cols[i] ?? cols[cols.length - 1] ?? 0;

  // Words that look like paths: "src/app.ts:42", "~/notes.md", "./a/b", "/etc/hosts",
  // "README.md", "Update(src/x.swift)", "docs/设计（终稿）.md", "My Notes.md". The app checks which
  // exist; the likeliest come first.
  const EXT = /\.(md|markdown|mdx|txt|rst|org|html?|xhtml|svg|png|jpe?g|gif|webp|heic|bmp|tiff?|ico|avif|pdf|zip|json|jsonl|ya?ml|toml|ini|cfg|conf|env|lock|csv|tsv|xml|plist|log|ipynb|sh|bash|zsh|fish|ps1|py|pyi|rb|pl|php|lua|vim|el|clj|ex|exs|erl|hs|ml|mli|fs|go|rs|c|h|cc|cpp|cxx|hpp|hh|m|mm|swift|kt|kts|java|scala|groovy|gradle|dart|cs|vb|r|jl|nim|zig|v|sol|js|mjs|cjs|jsx|ts|tsx|vue|svelte|astro|css|scss|sass|less|sql|graphql|proto|tex|bib|cmake|mk|dockerfile|tf|nix|patch|diff)$/i;
  const candidates = (text: string): Candidate[] => {
    const explicit: Candidate[] = [], words: Candidate[] = [], spaced: Candidate[] = [];
    const isURL = (word: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(word);
    const trimSentence = (word: string) => word.replace(/[.,:;!?]+$/, '');
    const withoutLocation = (word: string) => word.replace(/(?::\d+(?::\d+)?|#L\d+)$/, '');
    const add = (list: Candidate[], word: string, start: number) => {
      if (isURL(word)) return;
      const plain = withoutLocation(word);
      if (plain.length < 2 || plain.length > 512) return;
      const pathy = plain.includes('/') && !/^\/+$/.test(plain) && !/^\d+\/\d+/.test(plain);
      if (!pathy && !EXT.test(plain)) return;
      if (/^[0-9.]+$/.test(plain)) return;
      list.push({ text: word, start, end: start + word.length });
    };
    // A quoted name with a space in it: "docs/Network Design (draft).pdf".
    for (const q of text.matchAll(/"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`/g)) {
      const name = q[1] ?? q[2] ?? q[3] ?? '';
      if (/\s/.test(name)) add(explicit, name, q.index + 1);
    }
    // Words. Chinese punctuation may touch a path, or be part of a real name: the whole word
    // comes first, then its parts between those marks.
    for (const w of text.matchAll(/[^\s"'`()<>[\]{}|│┃║╎╏┆┇┊┋,;]+/g)) {
      const at0 = w.index;
      if (isURL(w[0])) continue;
      add(words, trimSentence(w[0]), at0);
      for (const part of w[0].matchAll(/[^：；，。！？、（）【】《》〈〉「」『』“”‘’]+/g)) {
        if (part[0] !== w[0]) add(words, trimSentence(part[0]), at0 + part.index);
      }
    }
    // A name with spaces shown without its quotes (agents style them away): up to 8 words
    // before a known extension, for the host to confirm. A word starting with /, ~/ or ./
    // starts the name.
    for (const phrase of text.matchAll(/[^"'`()<>[\]{}|│┃║╎╏┆┇┊┋,;：；，。！？、（）【】《》〈〉「」『』“”‘’\r\n]+/g)) {
      const at0 = phrase.index;
      const ws = Array.from(phrase[0].matchAll(/\S+/g));
      for (const [i, word] of ws.entries()) {
        const last = trimSentence(word[0]);
        if (isURL(last) || !EXT.test(withoutLocation(last))) continue;
        const end = word.index + last.length;
        for (const previous of ws.slice(Math.max(0, i - 8), i).reverse()) {
          if (isURL(previous[0])) break;
          const rooted = /^(?:\/|~\/|\.\.?\/)/.test(previous[0]);
          add(rooted ? explicit : spaced, phrase[0].slice(previous.index, end), at0 + previous.index);
          if (rooted) break;
        }
      }
    }
    const seen = new Set<string>();
    return explicit.concat(words, spaced).filter(({ start, end }) => {
      const range = `${String(start)}:${String(end)}`;
      if (seen.has(range)) return false;
      seen.add(range);
      return true;
    });
  };
  // What on a row can be a file: its OSC 8 file links, then the words that look like paths.
  // The underline, the preview, a click, the menu and Open File all take these.
  const fileTargets = (row: Row): Target[] => [
    ...row.links.filter((l) => isFileLink(l.uri)).map((l) => ({ text: l.uri, col: l.col, endCol: l.endCol, fileLink: true })),
    ...candidates(row.plain).map((k) => ({ text: k.text, col: at(row.cols, k.start), endCol: at(row.cols, k.end), fileLink: false })),
  ];
  const token = (k: Target) => ({ text: k.text, col: k.col, fileLink: k.fileLink });
  const targetKey = (vy: number, k: Target) => JSON.stringify([vy, k.col, k.fileLink, k.text]);
  const trim = <K, V>(m: Map<K, V>, size: number) => {
    const first = m.keys().next();
    if (m.size > size && !first.done) m.delete(first.value);
  };

  // Asks the app which candidates exist (cached for a few seconds).
  const cache = new Map<string, { at: number; promise: Promise<PathHit[]> }>();
  const resolve = (row: number, items: Target[]): Promise<PathHit[]> => {
    const port = resolver();
    if (!port || !items.length) return Promise.resolve([]);
    const tokens = items.map(token);
    const key = JSON.stringify([row, tokens]);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 5000) return hit.promise;
    const promise = port.postMessage({ row, tokens })
      .then((r) => (Array.isArray(r) ? r as PathHit[] : []))
      .catch(() => []);
    cache.set(key, { at: Date.now(), promise });
    trim(cache, 200);
    return promise;
  };

  const openPath = (found: PathHit) => { tell({ openPath: found }); };

  // The terminal cell under the pointer, or null off the terminal.
  const cellAt = (ev: MouseEvent): Cell | null => {
    const t = window.term;
    const el = document.querySelector('#terminal .xterm-screen');
    if (!t || !el) return null;
    const r = el.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX >= r.right || ev.clientY < r.top || ev.clientY >= r.bottom) return null;
    const cw = r.width / t.cols, ch = r.height / t.rows;
    const x = Math.floor((ev.clientX - r.left) / cw), vy = Math.floor((ev.clientY - r.top) / ch);
    return { t, r, cw, ch, x, vy, y: vy + t.buffer.active.viewportY };
  };
  // The targets under a cell: several when punctuation or spaces touch a name.
  const pathAt = (c: Pick<Cell, 't' | 'x' | 'vy' | 'y'>, row = rowText(c.t, c.y)): PathAt | null => {
    if (!row) return null;
    const found = fileTargets(row).filter((k) => c.x >= k.col && c.x < k.endCol);
    return found.length ? { found, key: JSON.stringify([c.vy, found.map(token)]) } : null;
  };
  // The app's answers for the underlined targets, so a click or a preview needn't ask again.
  const confirmed = new Map<string, { at: number; hit: PathHit }>();
  // The file under the pointer, and the column its text starts at (where a preview goes): the
  // one underlined there if any, else the first of them the host finds.
  const confirmPath = (vy: number, p: PathAt): Promise<{ hit: PathHit; col: number } | null> => {
    for (const k of p.found) {
      const known = confirmed.get(targetKey(vy, k));
      if (known && Date.now() - known.at < 5000) return Promise.resolve({ hit: known.hit, col: k.col });
    }
    return resolve(vy, p.found).then(([hit]) => {
      const k = hit && p.found[hit.index];
      return hit && k ? { hit, col: k.col } : null;
    });
  };
  // What a click at `ev` opens, as a function, or null: an OSC 8 or web link in the browser, or
  // a file (an OSC 8 file link, or a word that looks like a path) once the app says it exists.
  const targetAt = (ev: MouseEvent): (() => void) | null => {
    const c = cellAt(ev);
    const row = c && rowText(c.t, c.y);
    if (!c || !row) return null;
    const link = row.links.find((l) => c.x >= l.col && c.x < l.endCol);
    if (link && !isFileLink(link.uri)) return () => { tell({ open: link.uri }); };
    if (!link) {
      const web = /(https?:\/\/[^\s"'`<>│]+)/g;
      let m: RegExpExecArray | null;
      while ((m = web.exec(row.plain))) {
        const a = at(row.cols, m.index), b = at(row.cols, m.index + m[0].length);
        if (c.x >= a && c.x < b) {
          const url = m[0].replace(/[.,;:!?)\]]+$/, '');
          return () => { tell({ open: url }); };
        }
      }
    }
    const p = pathAt(c, row);
    return p ? () => { void confirmPath(c.vy, p).then((got) => { if (got) openPath(got.hit); }); } : null;
  };

  // Hover preview: a path that exists can show what it holds (the app's `preview`): lines of a
  // file, around the line `file:42` names; a picture of an image or PDF; a folder's entries.
  // When, is the app's View ▸ Hover Previews (`window.__zmPreviewMode`):
  //  - "automatic": once the pointer has stayed still on the path for STILL_MS (moves of up to
  //    3 px don't count), and not within a moment of a key, click or scroll. Passing over
  //    paths, or typing with the pointer parked on one, brings none up.
  //  - "option": only while ⌥ is held.
  //  - "off".
  // ⌥ shows one at once in both modes. Moving off the word, a click, a key or a scroll hides
  // it, and so does the word changing under it.
  const STILL_MS = 500;
  const previewMode = () => window.__zmPreviewMode ?? 'automatic';
  const previewPort = () => window.webkit?.messageHandlers?.zmpreview;
  const previews = new Map<string, { at: number; promise: Promise<PreviewData | null> }>();
  let hoverKey = '', hoverTimer: ReturnType<typeof setTimeout> | undefined, hoverGen = 0;
  let card: HTMLElement | undefined;
  let cardAt: { vy: number; x: number; key: string; r: DOMRect; cw: number; ch: number; col: number } | null = null;
  let pointer: { c: Cell; p: PathAt } | null = null, restAt: { x: number; y: number } | null = null, quietUntil = 0;
  const hideCard = () => {
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
    hoverGen++;
    if (card) { card.remove(); card = undefined; }
    cardAt = null;
  };
  // Also forgets the word, so the pointer has to move before a preview comes back.
  function dropHover() { hoverKey = ''; restAt = null; hideCard(); }
  window.__zmDropHover = dropHover;
  window.addEventListener('mousemove', (ev) => {
    if (ev.buttons) { pointer = null; dropHover(); return; }
    const c = cellAt(ev);
    const p = c && pathAt(c);
    pointer = c && p ? { c, p } : null;
    const key = p ? p.key : '';
    if (key !== hoverKey) { hoverKey = key; restAt = null; hideCard(); }
    if (!c || !p || card) return;
    if (ev.altKey) { showNow(); return; }
    if (restAt && Math.abs(ev.clientX - restAt.x) + Math.abs(ev.clientY - restAt.y) <= 3) return;
    restAt = { x: ev.clientX, y: ev.clientY };
    clearTimeout(hoverTimer);
    hoverTimer = previewMode() === 'automatic' ? setTimeout(() => { showPreview(c, p); }, STILL_MS) : undefined;
  }, true);
  // ⌥: the path under the pointer, now.
  const showNow = () => {
    if (!pointer || card || previewMode() === 'off') return;
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
    hoverKey = pointer.p.key;
    showPreview(pointer.c, pointer.p, true);
  };
  const showPreview = (c: Cell, p: PathAt, now = false) => {
    const port = previewPort();
    if (!port || previewMode() === 'off') return;
    if (!now) {
      if (previewMode() !== 'automatic') return;
      const wait = quietUntil - Date.now();
      if (wait > 0) { hoverTimer = setTimeout(() => { showPreview(c, p); }, wait); return; }
      if (c.t.hasSelection()) return;
    }
    const gen = hoverGen;
    void confirmPath(c.vy, p).then((found) => {
      if (!found || gen !== hoverGen) return;
      const body = { path: found.hit.path, dir: found.hit.dir, line: found.hit.line ?? 0 };
      const k = JSON.stringify(body);
      let got = previews.get(k);
      if (!got || Date.now() - got.at > 5000) {
        got = { at: Date.now(), promise: port.postMessage(body).catch(() => null) };
        previews.set(k, got);
        trim(previews, 50);
      }
      return got.promise.then((data) => { if (data && gen === hoverGen) drawCard(c, p, data, found.col); });
    });
  };
  const el = (tag: string, text: string | null, css?: string) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (css) e.style.cssText = css;
    return e;
  };
  const drawCard = (c: Cell, p: PathAt, data: PreviewData, col: number) => {
    hideCard();
    hideTip();
    const mono = `12px/1.45 ${c.t.options.fontFamily ?? 'monospace'}`;
    const K = k();
    const me = el('div', null, 'position:fixed;z-index:60;pointer-events:none;visibility:hidden;box-sizing:border-box;' +
      `max-width:min(640px,calc(100vw - 16px));min-width:200px;background:${K.sunk};color:${K.text};` +
      `border:1px solid ${K.comment};border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,${day.matches ? '.18' : '.5'});overflow:hidden;` +
      'font:12px -apple-system,sans-serif;');
    const head = el('div', null, `display:flex;gap:12px;align-items:baseline;padding:5px 10px;background:${K.background};border-bottom:1px solid ${K.raised};`);
    head.append(
      el('span', data.display + (data.mark ? `:${String(data.mark)}` : ''),
        `flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${K.purple};font-weight:600;`),
      el('span', 'Click to open', `color:${K.comment};white-space:nowrap;font-size:11px;`));
    me.append(head);
    let body: HTMLElement;
    if (data.kind === 'text') {
      body = el('div', null, `padding:5px 0;font:${mono};`);
      (data.lines ?? []).forEach((text, i) => {
        const n = (data.first ?? 1) + i, mark = n === data.mark;
        const line = el('div', null, `display:flex;white-space:pre;padding-right:10px;${mark ? `background:color-mix(in srgb,${K.purple} 20%,transparent);` : ''}`);
        line.append(
          el('span', String(n), `flex:none;min-width:3em;text-align:right;padding:0 10px 0 6px;color:${mark ? K.purple : K.comment};`),
          el('span', text || ' ', 'overflow:hidden;text-overflow:ellipsis;'));
        body.append(line);
      });
    } else if (data.kind === 'image') {
      body = el('div', null, 'padding:8px 10px 6px;text-align:center;');
      const img = el('img', null, 'display:block;max-width:360px;max-height:260px;margin:0 auto 5px;border-radius:4px;') as HTMLImageElement;
      img.onload = () => { place(me); };
      img.src = data.src ?? '';
      body.append(img, el('div', data.caption ?? '', `color:${K.comment};font-size:11px;`));
    } else if (data.kind === 'folder') {
      const entries = data.entries ?? [];
      body = el('div', null, `padding:5px 10px;font:${mono};${entries.length > 7 ? 'columns:2;column-gap:20px;' : ''}`);
      for (const e of entries) {
        body.append(el('div', e.name + (e.dir ? '/' : ''),
          `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${e.dir ? K.cyan : K.text};`));
      }
      if (data.more) body.append(el('div', `+${String(data.more)} more`, `color:${K.comment};`));
    } else {
      body = el('div', data.text ?? '', 'padding:7px 10px;');
    }
    me.append(body);
    document.body.appendChild(me);
    card = me;
    cardAt = { vy: c.vy, x: c.x, key: p.key, r: c.r, cw: c.cw, ch: c.ch, col };
    place(me);
  };
  // Below the word, or above it when there's no room below; inside the window.
  const place = (me: HTMLElement) => {
    if (me !== card || !cardAt) return;
    const a = cardAt, w = me.offsetWidth, h = me.offsetHeight;
    const left = Math.max(8, Math.min(a.r.left + a.col * a.cw, window.innerWidth - w - 8));
    const below = a.r.top + (a.vy + 1) * a.ch + 4, above = a.r.top + a.vy * a.ch - h - 4;
    const top = below + h <= window.innerHeight - 8 || above < 8 ? below : above;
    me.style.left = `${String(left)}px`;
    me.style.top = `${String(Math.max(8, top))}px`;
    me.style.visibility = 'visible';
  };
  let tip: HTMLElement | undefined;
  const hideTip = () => { if (tip) { tip.remove(); tip = undefined; } };
  const showTip = (event: MouseEvent, label: string) => {
    hideTip();
    tip = document.createElement('div');
    tip.textContent = label;
    const K = k();
    tip.style.cssText = 'position:fixed;z-index:50;pointer-events:none;font:12px -apple-system,sans-serif;' +
      `color:${K.text};background:${K.raised};border:1px solid ${K.comment};border-radius:6px;padding:3px 7px;` +
      `left:${String(event.clientX + 14)}px;top:${String(event.clientY + 18)}px;max-width:70%;`;
    document.body.appendChild(tip);
  };

  const hook = (t: XtermTerminal | undefined) => {
    if (!t || t.__zmHooked) return;
    t.__zmHooked = true;
    // OSC 8 and web links: the same hint and handling as paths. zellij's web-link addon shares
    // this object with the terminal, so its hint changes too.
    setTimeout(() => {
      const lh = t.options.linkHandler ?? {};
      lh.activate = () => { /* the click handler above opens it */ };
      lh.hover = (ev, uri) => { showTip(ev, `Click to open ${uri}`); };
      lh.leave = hideTip;
      t.options.linkHandler = lh;
    }, 0);
    t.registerLinkProvider({
      provideLinks(y, callback) {
        const row = rowText(t, y - 1);
        if (!row) { callback(undefined); return; }
        const found = fileTargets(row).slice(0, 40);
        if (!found.length) { callback(undefined); return; }
        const viewRow = y - 1 - t.buffer.active.viewportY;
        void resolve(viewRow, found).then((hits) => {
          const claimed: Target[] = [];
          const links = hits.flatMap((h): XtermLink[] => {
            const c = found[h.index];
            // The likeliest file that exists wins its cells; one overlapping it isn't a second link.
            if (!c || claimed.some((o) => c.col < o.endCol && o.col < c.endCol)) return [];
            claimed.push(c);
            confirmed.set(targetKey(viewRow, c), { at: Date.now(), hit: h });
            trim(confirmed, 400);
            // Only the underline: the click handler opens it, the hover preview shows it.
            return [{
              range: { start: { x: c.col + 1, y }, end: { x: c.endCol, y } },
              text: c.text,
              decorations: { underline: true, pointerCursor: true },
              activate: () => { /* the click handler opens it */ },
            }];
          });
          callback(links.length ? links : undefined);
        });
      },
    });
    // The word under a preview changed (new output, another screen): it goes.
    t.onRender(() => {
      if (!cardAt) return;
      const p = pathAt({ t, x: cardAt.x, vy: cardAt.vy, y: cardAt.vy + t.buffer.active.viewportY });
      if (p?.key !== cardAt.key) dropHover();
    });
    // ⌘-click opens at once, and zellij never sees it. Its mouseup is kept from xterm too: it
    // would otherwise count the click as its own and open the same link a second time.
    let swallowUp = false;
    window.addEventListener('mouseup', (ev) => {
      if (!swallowUp || ev.button !== 0) return;
      swallowUp = false;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }, true);
    window.addEventListener('mousedown', (ev) => {
      if (!ev.metaKey || ev.button !== 0 || !cellAt(ev)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      swallowUp = true;
      clickedAt = Date.now();
      const go = targetAt(ev);
      if (go) go();
    }, true);
  };

  // What on screen can be a file, by row, for Open File's list.
  window.__zmScreenPaths = () => {
    const t = window.term;
    if (!t) return [];
    const out: { row: number; tokens: { text: string; col: number; fileLink: boolean }[] }[] = [];
    const top = t.buffer.active.viewportY;
    for (let vy = 0; vy < t.rows; vy++) {
      const row = rowText(t, top + vy);
      if (!row) continue;
      const found = fileTargets(row).slice(0, 40).map(token);
      if (found.length) out.push({ row: vy, tokens: found });
    }
    return out;
  };

  // The client keeps its terminal in window.term.
  let current: XtermTerminal | undefined;
  Object.defineProperty(window, 'term', {
    configurable: true,
    get() { return current; },
    set(v: XtermTerminal | undefined) {
      current = v;
      try { hook(v); } catch (e) { console.warn(`zm hook: ${String(e)}`); }
    },
  });
}
