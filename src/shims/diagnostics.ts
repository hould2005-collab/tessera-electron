/**
 * Reports what goes wrong inside the page (script errors, blocked loads, socket closes) to the
 * app, which keeps them in the web log. The control socket's resizes and cell size go to the
 * app too: it sizes things like the "sharing off" panel's terminal from them.
 */
export function diagnostics(): void {
  const handler = () => window.webkit?.messageHandlers?.zm;
  const tell = (level: string, text: unknown) => {
    try { handler()?.postMessage({ log: level, text: String(text).slice(0, 2000) }); } catch { /* the app is gone */ }
  };
  const show = (x: unknown): string => {
    if (x instanceof Error) return x.stack ?? x.message;
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- what console would print: an object that JSON can't write, a primitive, a function
    if (typeof x === 'object') { try { return JSON.stringify(x); } catch { return String(x); } }
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- as above
    return String(x);
  };
  for (const level of ['error', 'warn'] as const) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .apply on console
    const orig = console[level];
    console[level] = function (this: Console, ...args: unknown[]) { tell(level, args.map(show).join(' ')); orig.apply(this, args); };
  }
  window.addEventListener('error', (e) => {
    const t: (EventTarget & { src?: string; href?: string }) | null = e.target;
    if (t && t !== window && (t.src ?? t.href)) tell('load', `failed to load ${String(t.src ?? t.href)}`);
    else tell('error', `${e.message} at ${e.filename}:${String(e.lineno)}`);
  }, true);
  window.addEventListener('unhandledrejection', (e) => { tell('error', `unhandled: ${show(e.reason)}`); });
  document.addEventListener('securitypolicyviolation', (e) => { tell('csp', `${e.effectiveDirective} blocked ${e.blockedURI}`); });
  const WS = window.WebSocket;
  const where = (url: string | URL) => String(url).replace(/web_client_id=[^&]*/, 'web_client_id=…');
  function Wrapped(url: string | URL, protocols?: string | string[]): WebSocket {
    const ws = protocols === undefined ? new WS(url) : new WS(url, protocols);
    ws.addEventListener('open', () => { tell('ws', `open ${where(url)}`); });
    ws.addEventListener('close', (e) => { tell('ws', `closed ${where(url)} code ${String(e.code)}${e.reason ? ` ${e.reason}` : ''}`); });
    if (String(url).includes('/ws/control')) {
      const send = ws.send.bind(ws);
      ws.send = (data) => {
        try {
          if (typeof data !== 'string') throw new Error('not text');
          const p = (JSON.parse(data) as { payload?: { type?: string; cols?: number; rows?: number; cell_pixel_width?: number; cell_pixel_height?: number } }).payload;
          if (p?.type === 'TerminalResize') tell('resize', `${String(p.cols)}x${String(p.rows)}`);
          if (p?.type === 'TerminalMetrics') handler()?.postMessage({ cell: [p.cell_pixel_width ?? 0, p.cell_pixel_height ?? 0] });
        } catch { /* not JSON: not ours to read */ }
        send(data);
      };
    }
    return ws;
  }
  Wrapped.prototype = WS.prototype;
  Object.assign(Wrapped, { CONNECTING: WS.CONNECTING, OPEN: WS.OPEN, CLOSING: WS.CLOSING, CLOSED: WS.CLOSED });
  window.WebSocket = Wrapped as unknown as typeof WebSocket;
}
