/**
 * Text an input method types while Shift is down, before the key's own keydown.
 *
 * Squirrel (Rime) commits a shifted key's text (Shift+9 gives "（") before WebKit sends that
 * key's keydown. xterm.js lost it: from Shift's keydown until the next keyup it leaves `input`
 * events to the key's own events, and the late keydown finds the text already in its textarea,
 * so nothing looks new. This sends such text; in any other order of events xterm.js sends it as
 * before, so nothing goes twice. Whether Chromium gives the same order is checked by hand.
 */
export function shiftedInput(): void {
  let down: string | null = null, composition = false;
  window.addEventListener('keydown', (ev) => { down = ev.key; composition = false; }, true);
  window.addEventListener('keyup', () => { down = null; }, true);
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
    window.addEventListener(type, () => { composition = true; }, true);
  }
  window.addEventListener('input', (ev) => {
    const t = window.term;
    if (ev.target !== t?.textarea || down !== 'Shift' || composition || ev.isComposing) return;
    if (ev.inputType !== 'insertText' || !ev.data) return;
    t.input(ev.data, true);
  }, true);
}
