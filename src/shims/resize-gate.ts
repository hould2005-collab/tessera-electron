/**
 * Gives zellij one resize per change of size, not one per frame.
 *
 * zellij reflows text when a terminal gets narrower and moves rows into its scrollback when it
 * gets shorter. A shell sitting at its prompt redraws the prompt on every resize where it was
 * before, which after a reflow is the wrong line: each resize can leave a broken copy of the
 * prompt behind. The client resizes on every animation frame, so dragging a window edge stacked
 * dozens of them. Here its resize handling waits: while the app says a live resize is on
 * (window edge, viewer divider), then until the size has stopped changing. Only the client's
 * own listeners wait; xterm.js's still hear every resize.
 */
export function resizeGate(): void {
  const SETTLE_MS = 160;
  interface Entry { target: EventTarget; fn: EventListenerOrEventListenerObject; wrapper: (ev: Event) => void }
  const entries: Entry[] = [];
  const pending = new Map<EventTarget, Event>();   // target -> its latest resize event
  let held = false, timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    timer = undefined;
    if (held) return;
    const due = new Map(pending);
    pending.clear();
    for (const e of entries.slice()) {
      const ev = due.get(e.target);
      if (!ev) continue;
      try {
        if (typeof e.fn === 'function') e.fn.call(e.target, ev); else e.fn.handleEvent(ev);
      } catch (err) { console.warn(`zm resize: ${err instanceof Error ? err.stack ?? err.message : String(err)}`); }
    }
  };
  const settle = () => { clearTimeout(timer); timer = setTimeout(run, SETTLE_MS); };
  const gated = (target: EventTarget, type: string) =>
    type === 'resize' && (target === window || target === window.visualViewport);
  const fromClient = () => /\/assets\/app[^/]*\.js/.test(new Error().stack ?? '');
  /* eslint-disable @typescript-eslint/unbound-method -- called with .call on their own targets */
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  /* eslint-enable @typescript-eslint/unbound-method */
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions) {
    if (fn && gated(this, type) && fromClient()) {
      if (entries.some((e) => e.target === this && e.fn === fn)) return;
      const wrapper = (ev: Event) => { pending.set(this, ev); if (!held) settle(); };
      entries.push({ target: this, fn, wrapper });
      add.call(this, type, wrapper, options); return;
    }
    add.call(this, type, fn, options);
  };
  EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions) {
    if (gated(this, type)) {
      const i = entries.findIndex((e) => e.target === this && e.fn === fn);
      const entry = i >= 0 ? entries.splice(i, 1)[0] : undefined;
      if (entry) { remove.call(this, type, entry.wrapper, options); return; }
    }
    remove.call(this, type, fn, options);
  };
  // The app: a live resize started (true) or ended (false).
  window.__zmResizeHold = (on) => {
    held = on;
    if (held) clearTimeout(timer); else settle();
  };
  // Something else changed the terminal's grid (the font size): refit once settled.
  window.__zmResizeSoon = () => {
    pending.set(window, new Event('resize'));
    if (!held) settle();
  };
}
