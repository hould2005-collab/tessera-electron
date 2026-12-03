import type { TerminalLook } from './page';

/**
 * Applies the app's look to the config the client boots with (its /session reply) and to every
 * live SetConfig message, so it holds after a host's config is reloaded; sets the font size from
 * the app's steps (View ▸ Bigger / Smaller); and tells the app when zellij moves this client to
 * another session or refuses it.
 *
 * The colours are the look's for Day or Night, as `prefers-color-scheme` says (the app's
 * appearance, through Electron), and follow it when it changes.
 *
 * `delta` is the app's current step count, `min` and `max` the sizes it may reach.
 */
export function bridge(look: TerminalLook, delta: number, min: number, max: number): void {
  window.__zmFontDelta = delta;
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const day = window.matchMedia('(prefers-color-scheme: light)');
  const colours = () => (day.matches ? look.light : look.theme);
  const patch = (cfg: unknown) => {
    if (!isObject(cfg)) return cfg;
    cfg.font = look.font;
    if (!(typeof cfg.font_size === 'number' && cfg.font_size > 0)) cfg.font_size = look.font_size;
    // zellij's own background and foreground are a grey of its own, not its theme's: ours win.
    cfg.theme = Object.assign({}, isObject(cfg.theme) ? cfg.theme : {}, colours());
    // Option is Meta, as zellij's Alt keybindings and neovim expect.
    cfg.mac_option_is_meta = true;
    return cfg;
  };
  // The app's steps on top of the size the host's config asks for (or the look's). The client
  // takes its font size only from the config it boots with.
  const sized = (base: number) => {
    const d = typeof window.__zmFontDelta === 'number' ? window.__zmFontDelta : 0;
    return Math.min(max, Math.max(min, Math.round(base + d)));
  };
  day.addEventListener('change', () => {
    const c = colours();
    const t = window.term;
    if (t) t.options.theme = Object.assign({}, t.options.theme, c);
    // zellij's client paints the page behind the terminal (the edges the grid doesn't fill)
    // from its config, only at boot and on SetConfig.
    const bg = c.background;
    for (const el of [document.body, document.getElementById('terminal')]) {
      if (el?.style.background && bg !== undefined) el.style.background = bg;
    }
  });
  window.__zmSetFontDelta = (d) => {
    window.__zmFontDelta = d;
    const t = window.term, base = window.__zmBaseFontSize;
    if (!t || typeof base !== 'number') return;
    const size = sized(base);
    if (t.options.fontSize === size) return;
    t.options.fontSize = size;
    // Refit to the new cell size and tell zellij, once the presses have settled.
    if (window.__zmResizeSoon) window.__zmResizeSoon();
    else window.dispatchEvent(new Event('zellij:rendering-resize'));
  };
  const tell = (msg: { switched: string } | { refused: true } | { log: string; text: string }) => {
    window.webkit?.messageHandlers?.zm?.postMessage(msg);
  };
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .call on each response
  const json = Response.prototype.json;
  Response.prototype.json = async function (this: Response): Promise<unknown> {
    const data: unknown = await json.call(this);
    if (isObject(data) && isObject(data.config) && typeof data.web_client_id === 'string') {
      patch(data.config);
      const base = data.config.font_size;
      window.__zmBaseFontSize = typeof base === 'number' ? base : look.font_size;
      data.config.font_size = sized(window.__zmBaseFontSize);
    }
    return data;
  };
  const onmessage = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage');
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .call on each socket
  const getter = onmessage?.get, setter = onmessage?.set;
  if (!getter || !setter) return;
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    enumerable: onmessage.enumerable ?? false,
    get(this: WebSocket): unknown { return getter.call(this); },
    set(this: WebSocket, fn: unknown) {
      setter.call(this, typeof fn !== 'function' ? fn : function (this: WebSocket, event: MessageEvent) {
        const text: unknown = event.data;
        if (typeof text === 'string' && (text.includes('"SetConfig"') || text.includes('"SwitchedSession"') || text.includes('"LogError"'))) {
          try {
            const msg = JSON.parse(text) as { type?: string; new_session_name?: unknown; lines?: unknown };
            if (msg.type === 'SetConfig') {
              event = new MessageEvent('message', { data: JSON.stringify(patch(msg)) });
            } else if (msg.type === 'SwitchedSession' && typeof msg.new_session_name === 'string') {
              tell({ switched: msg.new_session_name });
            } else if (msg.type === 'LogError' && Array.isArray(msg.lines)) {
              // The client prints these as their indices ("for…in"); the app keeps the text.
              const lines = (msg.lines as unknown[]).map(String).join('\n');
              tell({ log: 'zellij', text: lines });
              if (lines.includes('does not allow web connections')) tell({ refused: true });
            }
          } catch { /* not JSON after all: the client's to read */ }
        }
        return (fn as (this: WebSocket, ev: MessageEvent) => unknown).call(this, event);
      });
    },
  });
}
