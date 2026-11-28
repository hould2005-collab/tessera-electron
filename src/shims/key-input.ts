import type { XtermTerminal } from './page';

/**
 * The page's half of the terminal's key input; the input layer (src/preload/key-input.ts)
 * takes the keys, in its own element. xterm.js's textarea never gets one, so neither xterm.js
 * nor zellij's web client handles keys or input-method text.
 *  - What the input layer sends comes as `names.event` events: typed input goes to zellij as
 *    the user's (`term.input`), a paste as a paste (`term.paste`, bracketed if the program
 *    asked).
 *  - When xterm.js asks for focus for its textarea, the input element gets it. xterm.js hears
 *    its textarea gain and lose focus as the input element does, so its cursor follows that
 *    element; the textarea's own focus changes never reach it. (Focus reports would follow
 *    too, but zellij 0.46.1 doesn't turn them on in its web client.)
 *  - The input element sits on the cursor in the terminal's font and colours: an input
 *    method's candidates come up there, and the text it is composing shows there.
 */
export function keyInput(names: { element: string; event: string }): void {
  const input = () => document.getElementById(names.element);
  const isTextarea = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement && target.classList.contains('xterm-helper-textarea');

  document.addEventListener(names.event, (ev) => {
    const t = window.term;
    const detail: unknown = (ev as CustomEvent<unknown>).detail;
    if (!t || typeof detail !== 'string') return;
    const m = JSON.parse(detail) as { data?: unknown; paste?: unknown };
    if (typeof m.paste === 'string') t.paste(m.paste);
    else if (typeof m.data === 'string') t.input(m.data, true);
  });

  for (const type of ['focus', 'blur'] as const) {
    document.addEventListener(type, (ev) => {
      if (isTextarea(ev.target) && ev.isTrusted) {
        ev.stopImmediatePropagation();
        if (type === 'focus') input()?.focus();
        return;
      }
      if (ev.target instanceof Element && ev.target.id === names.element) {
        window.term?.textarea?.dispatchEvent(new FocusEvent(type));
      }
    }, true);
  }

  const place = (t: XtermTerminal) => {
    const el = input();
    const screen = document.querySelector('#terminal .xterm-screen');
    if (!el || !screen) return;
    const r = screen.getBoundingClientRect();
    const cw = r.width / t.cols, ch = r.height / t.rows;
    const b = t.buffer.active;
    const row = Math.min(Math.max(b.cursorY + b.baseY - b.viewportY, 0), t.rows - 1);
    const s = el.style;
    s.left = `${String(r.left + b.cursorX * cw)}px`;
    s.top = `${String(r.top + row * ch)}px`;
    s.height = s.lineHeight = `${String(ch)}px`;
    s.fontFamily = t.options.fontFamily ?? '';
    s.fontSize = `${String(t.options.fontSize ?? 13)}px`;
    s.color = t.options.theme?.foreground ?? '';
    s.background = t.options.theme?.background ?? '';
  };

  // The client keeps its terminal in window.term; its textarea comes once it's open.
  const wait = setInterval(() => {
    const t = window.term;
    const ta = t?.textarea;
    if (!t || !ta) return;
    clearInterval(wait);
    ta.focus = (options?: FocusOptions) => { input()?.focus(options); };
    t.onRender(() => { place(t); });
    place(t);
    if (document.activeElement === ta) input()?.focus();
  }, 50);
}
