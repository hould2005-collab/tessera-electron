// Spike B: zellij's web client in Electron, the way 1.0 plans to show it.
// Launched by test/spikes/spike-b.spec.ts against a throwaway zellij (its own socket folder and
// port). State the test reads lives in globalThis.spike.
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, session, WebContentsView } from 'electron';

const port = Number(process.env.SPIKE_PORT);
const token = process.env.SPIKE_TOKEN ?? '';
const names = (process.env.SPIKE_SESSIONS ?? '').split(',').filter(Boolean);
const base = `http://127.0.0.1:${port}`;
const here = import.meta.dirname;

const spike = {
  login: null,
  requests: [],          // main-frame loads seen by onBeforeRequest
  appLoads: new Set(),   // URLs the app itself loads
  inputs: [],            // before-input-event, per webContents
  menu: [],
  zm: [],                // what the shims tell main, with the view and time
  console: [],           // the pages' console messages
  views: {},             // name -> WebContentsView
  overlay: null,
  win: null,
  reloadDelayMs: 300,
};
globalThis.spike = spike;

function partition() {
  // In memory (no "persist:"), one per host: cookies ignore ports, and every host's web
  // server is on 127.0.0.1.
  return session.fromPartition('host-spike');
}

async function signIn(ses) {
  const res = await fetch(`${base}/command/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ auth_token: token, remember_me: true }),
  });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('session_token='));
  const value = cookie?.split(';')[0]?.slice('session_token='.length);
  spike.login = { status: res.status, cookie: cookie?.replace(/=[^;]+/, '=<value>') ?? null };
  if (value) {
    await ses.cookies.set({ url: base, name: 'session_token', value, httpOnly: true, sameSite: 'strict', path: '/' });
  }
}

function watchLoads(ses) {
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (details.resourceType !== 'mainFrame') return callback({});
    const own = spike.appLoads.delete(details.url);
    const entry = { url: details.url, own, at: Date.now(), allowedAt: null };
    spike.requests.push(entry);
    if (own) { entry.allowedAt = Date.now(); return callback({}); }
    // A load the page started itself (zellij reloads after its connection drops): ask the
    // host first, as 0.2 does. Here that's a fixed wait, to show the callback can wait.
    setTimeout(() => { entry.allowedAt = Date.now(); callback({}); }, spike.reloadDelayMs);
  });
}

function recordInput(wc, label) {
  wc.on('before-input-event', (_e, input) => {
    spike.inputs.push({ view: label, type: input.type, key: input.key, code: input.code, meta: input.meta, control: input.control });
  });
}

function addView(name, bounds, visible) {
  const view = new WebContentsView({
    webPreferences: {
      partition: 'host-spike',
      preload: join(here, 'terminal-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  view.setBackgroundColor('#282a36');
  spike.win.contentView.addChildView(view);
  view.setBounds(bounds);
  view.setVisible(visible);
  recordInput(view.webContents, name);
  view.webContents.on('console-message', (e, level, message) => {
    spike.console.push({ view: name, at: Date.now(), level: e.level ?? level, message: e.message ?? message });
  });
  view.webContents.on('render-process-gone', (_e, d) => { spike.console.push({ view: name, at: Date.now(), level: 'gone', message: d.reason }); });
  const url = `${base}/${name}`;
  spike.appLoads.add(url);
  void view.webContents.loadURL(url);
  spike.views[name] = view;
  return view;
}

// The overlay for the palette and sheets: a view above the terminals, see-through.
spike.showOverlay = async () => {
  const overlay = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  overlay.setBackgroundColor('#00000000');
  spike.win.contentView.addChildView(overlay);
  const [w, h] = spike.win.getContentSize();
  overlay.setBounds({ x: 0, y: 0, width: w, height: h });
  recordInput(overlay.webContents, 'overlay');
  await overlay.webContents.loadFile(join(here, 'overlay.html'));
  overlay.webContents.focus();
  spike.overlay = overlay;
};
spike.hideOverlay = (focusName) => {
  if (!spike.overlay) return;
  spike.win.contentView.removeChildView(spike.overlay);
  spike.overlay.webContents.close();
  spike.overlay = null;
  spike.views[focusName]?.webContents.focus();
};

// The window as one picture: each view's capture drawn at its place, in order.
spike.capture = async (file) => {
  const { nativeImage } = await import('electron');
  const { writeFile } = await import('node:fs/promises');
  const [w, h] = spike.win.getContentSize();
  const layers = [{ wc: spike.win.webContents, bounds: { x: 0, y: 0, width: w, height: h } }];
  for (const v of spike.win.contentView.children) if (v.getVisible()) layers.push({ wc: v.webContents, bounds: v.getBounds() });
  const first = await layers[0].wc.capturePage();
  const scale = first.getSize().width / w;
  const W = Math.round(w * scale), H = Math.round(h * scale);
  const out = Buffer.alloc(W * H * 4);
  for (const layer of layers) {
    const img = layer === layers[0] ? first : await layer.wc.capturePage();
    const { width: iw, height: ih } = img.getSize();
    const px = img.toBitmap();  // BGRA
    const ox = Math.round(layer.bounds.x * scale), oy = Math.round(layer.bounds.y * scale);
    for (let y = 0; y < ih && oy + y < H; y++) {
      for (let x = 0; x < iw && ox + x < W; x++) {
        const s = (y * iw + x) * 4, d = ((oy + y) * W + ox + x) * 4;
        const a = px[s + 3] / 255;
        for (let c = 0; c < 3; c++) out[d + c] = Math.round(px[s + c] * a + out[d + c] * (1 - a));
        out[d + 3] = 255;
      }
    }
  }
  await writeFile(file, nativeImage.createFromBitmap(out, { width: W, height: H }).toPNG());
  return { width: W, height: H, layers: layers.length };
};

ipcMain.on('spike:values', (e) => { e.returnValue = { fontDelta: 2, previewMode: 'option' }; });
ipcMain.on('zm', (e, body) => {
  const view = Object.keys(spike.views).find((n) => spike.views[n].webContents === e.sender) ?? '?';
  spike.zm.push({ ...body, view, at: Date.now() });
});
ipcMain.handle('zmpath', (_e, body) => ({ reply: 'from main', got: body }));

void app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'Session', submenu: [{ label: 'Go to…', accelerator: 'CmdOrCtrl+K', click: () => spike.menu.push('palette') }] },
  ]));
  const ses = partition();
  watchLoads(ses);
  await signIn(ses);
  const win = new BrowserWindow({ width: 900, height: 560, x: 40, y: 60, show: false, title: 'Tessera spike', backgroundColor: '#21222c' });
  spike.win = win;
  recordInput(win.webContents, 'app');
  await win.loadURL('data:text/html,<title>Tessera spike</title><body style="background:%2321222c"></body>');
  // Shown without taking focus from whatever the user is doing.
  win.showInactive();
  const [w, h] = win.getContentSize();
  names.forEach((name, i) => addView(name, { x: 200, y: 0, width: w - 200, height: h }, i === 0));
});

app.on('window-all-closed', () => app.quit());
