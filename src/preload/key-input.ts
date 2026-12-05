// The terminal's key input, in the preload's world. The page's half is src/shims/key-input.ts.
//
// A browser terminal usually reads keys from a hidden textarea and works out what was typed
// from the order of key, composition and input events, which differs between browsers and
// input methods. 0.2 lost text that way (Squirrel's "（" on Shift+9, a comma after Chinese).
// Here the two never mix: text comes only from EditContext, which hands over what was typed
// and what an input method commits as text, whatever the keys did; every other key comes from
// its keydown and goes through `keyBytes`. A key an input method has (keyCode 229, or one
// pressed while composing) is left to it.
//
// The app's own terminal page (src/renderer/panes.ts) uses the same layer and is sent each key
// press as it was (`presses`), not its bytes: with no zellij between, the bytes depend on what
// the program asked of the keyboard, which only the page's terminal knows.

import { keyBytes, type KeyPress } from '../core/keys';
import { keyInputNames as names } from '../core/terminal-page';

type Sent = { data: string } | { paste: string } | { key: KeyPress };

export interface KeyInputOptions {
  /** What a key that isn't text is sent as: its bytes for zellij, or the press itself. */
  keys: 'bytes' | 'presses';
}

function send(m: Sent): void {
  // Only a string crosses to the page's world as an event's detail.
  document.dispatchEvent(new CustomEvent(names.event, { detail: JSON.stringify(m) }));
}

function start(o: KeyInputOptions): void {
  const el = document.createElement('div');
  el.id = names.element;
  // The page's half moves it onto the cursor and gives it the terminal's font and colours.
  Object.assign(el.style, {
    position: 'fixed', left: '0', top: '0', zIndex: '10', minWidth: '1px',
    pointerEvents: 'none', whiteSpace: 'pre', textDecoration: 'underline', outline: 'none',
  });
  const ec = new EditContext();
  el.editContext = ec;
  let composing = false;

  // The buffer holds only what is being composed: anything else has gone already.
  const clear = () => { ec.updateText(0, ec.text.length, ''); ec.updateSelection(0, 0); };
  const caret = () => {
    const r = el.getBoundingClientRect();
    return new DOMRect(r.right, r.top, 0, r.height);
  };
  /** Where the input method's candidates go: the text being composed, on the cursor. */
  const bounds = () => {
    ec.updateControlBounds(el.getBoundingClientRect());
    ec.updateSelectionBounds(caret());
  };
  // Chromium keeps the last bounds it was told, and an input method asks for them as it starts
  // a composition, before the page hears of it. Told only while composing, the candidates came
  // up where the last composition had been: far off once the cursor had gone to another row,
  // pane or tab. So they follow the element wherever the page moves it.
  new MutationObserver(bounds).observe(el, { attributes: true, attributeFilter: ['style'] });
  el.addEventListener('focus', bounds);
  const charRects = (start: number, end: number) => {
    const node = el.firstChild;
    const rects: DOMRect[] = [];
    for (let i = start; i < end; i++) {
      if (node instanceof Text && i < node.length) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        rects.push(range.getBoundingClientRect());
      } else rects.push(caret());
    }
    return rects;
  };

  ec.addEventListener('textupdate', (e) => {
    if (composing) {
      el.textContent = ec.text;
      bounds();
      return;
    }
    clear();
    if (e.text) send({ data: e.text });
  });
  ec.addEventListener('compositionstart', () => {
    composing = true;
    bounds();
  });
  ec.addEventListener('compositionend', () => {
    composing = false;
    const text = ec.text;
    el.textContent = '';
    clear();
    if (text) send({ data: text });
  });
  ec.addEventListener('characterboundsupdate', (e) => {
    ec.updateCharacterBounds(e.rangeStart, charRects(e.rangeStart, e.rangeEnd));
  });

  el.addEventListener('keydown', (ev) => {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- 229 is how Chromium marks a key an input method has
    if (ev.isComposing || composing || ev.keyCode === 229) return;
    const key: KeyPress = { key: ev.key, code: ev.code, shift: ev.shiftKey, ctrl: ev.ctrlKey, alt: ev.altKey, meta: ev.metaKey, ...(ev.repeat ? { repeat: true } : {}) };
    // Which keys are the terminal's is the same either way: those `keyBytes` has bytes for.
    const bytes = keyBytes(key);
    if (bytes === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    send(o.keys === 'presses' ? { key } : { data: bytes });
  });
  el.addEventListener('paste', (ev) => {
    const text = ev.clipboardData?.getData('text/plain') ?? '';
    ev.preventDefault();
    if (text) send({ paste: text });
  });

  document.body.appendChild(el);
  // It takes the keys unless something else of the page's has them (a dialog of zellij's).
  const active = document.activeElement;
  if (!active || active === document.body || active.classList.contains('xterm-helper-textarea')) el.focus();
}

/** Takes the page's keys once it has a body. */
export function installKeyInput(o: KeyInputOptions = { keys: 'bytes' }): void {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { start(o); }, { once: true });
  else start(o);
}
