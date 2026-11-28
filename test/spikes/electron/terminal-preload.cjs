// Spike B's terminal preload: what 1.0's will do, in plain JS.
// Sandboxed, so only require('electron') works here.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload can only require.
const { contextBridge, ipcRenderer } = require('electron');

// Values that change while the app runs, read fresh on every load of the page.
const values = ipcRenderer.sendSync('spike:values');

// 0.2's shims talk to window.webkit.messageHandlers; keep that shape.
contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    zm: { postMessage: (body) => ipcRenderer.send('zm', body) },
    zmpath: { postMessage: (body) => ipcRenderer.invoke('zmpath', body) },
  },
});

// Runs in the page's own world, now, before any of the page's scripts.
contextBridge.executeInMainWorld({ func: shim, args: [values] });

function shim(values) {
  const s = (window.__spike = {
    values,
    readyState: document.readyState,
    scriptsAtStart: document.scripts.length,
    termSets: 0,
    jsonSeen: 0,
    wsMessages: 0,
    wsClosed: 0,
    lastMessageAt: 0,
    keydowns: [],
    visibility: [],
    // Which load of the page this is: a reload starts these counters again.
    loadId: performance.timeOrigin,
    // Every socket the client opens, however it listens to it.
    sockets: [],
  });
  const WS = window.WebSocket;
  const Counted = function (url, protocols) {
    const ws = protocols === undefined ? new WS(url) : new WS(url, protocols);
    const rec = { url: String(url).replace(/\?.*/, ''), openedAt: Date.now(), closedAt: null, code: null, messages: 0, lastAt: 0 };
    s.sockets.push(rec);
    // Also told to main, where the record outlives a reload of the page.
    const tell = (what, more) => window.webkit.messageHandlers.zm.postMessage({ ws: what, url: rec.url, messages: rec.messages, ...more });
    ws.addEventListener('message', () => { rec.messages++; rec.lastAt = Date.now(); });
    ws.addEventListener('open', () => { tell('open', {}); });
    ws.addEventListener('close', (e) => {
      rec.closedAt = Date.now(); rec.code = e.code;
      tell('close', { code: e.code, reason: e.reason, clean: e.wasClean, lastMessageAgoMs: rec.lastAt ? Date.now() - rec.lastAt : null });
    });
    return ws;
  };
  Counted.prototype = WS.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Counted[k] = WS[k];
  window.WebSocket = Counted;
  // 0.2's terminalExtras: the client keeps its terminal in window.term.
  let current;
  Object.defineProperty(window, 'term', {
    configurable: true,
    get() { return current; },
    set(v) { current = v; s.termSets++; },
  });
  // 0.2's bridge: the client's config arrives through Response.json and SetConfig messages.
  const json = Response.prototype.json;
  Response.prototype.json = async function () {
    const data = await json.call(this);
    if (data && data.config && typeof data.web_client_id === 'string') s.jsonSeen++;
    return data;
  };
  const onmessage = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage');
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    enumerable: onmessage.enumerable,
    get() { return onmessage.get.call(this); },
    set(fn) {
      onmessage.set.call(this, typeof fn !== 'function' ? fn : function (event) {
        s.wsMessages++;
        s.lastMessageAt = Date.now();
        return fn.call(this, event);
      });
    },
  });
  const close = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onclose');
  Object.defineProperty(WebSocket.prototype, 'onclose', {
    configurable: true,
    get() { return close.get.call(this); },
    set(fn) { close.set.call(this, function (e) { s.wsClosed++; return typeof fn === 'function' ? fn.call(this, e) : undefined; }); },
  });
  window.addEventListener('keydown', (e) => { s.keydowns.push(e.key); }, true);
  window.addEventListener('pagehide', () => { window.webkit.messageHandlers.zm.postMessage({ pagehide: true }); });
  document.addEventListener('visibilitychange', () => { s.visibility.push(document.visibilityState); });
  // Can the page's canvas use the installed font by its name? Proportional serif "i"s are
  // narrow; the monospaced font's aren't. If the name isn't found both fall back to serif.
  window.__spikeFont = () => {
    const c = document.createElement('canvas').getContext('2d');
    const width = (font) => { c.font = font; return c.measureText('iiiiiiiiii').width; };
    return { named: width('13px "JetBrainsMono Nerd Font Mono", serif'), serif: width('13px serif') };
  };
  window.__spikeAsk = () => window.webkit.messageHandlers.zmpath.postMessage({ row: 1, tokens: ['a'] });
  return 'installed';
}
