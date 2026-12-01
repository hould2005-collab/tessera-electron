// M3 step 0: what the app's window rests on, checked in a bare window with real key presses
// (Playwright's don't reach the menu or before-input-event). Run by hand:
//   SPIKE_DIR=<empty temp folder> npx electron test/spikes/m3/main.mjs
// Each event is a JSON line in $SPIKE_DIR/log.jsonl. The Spike menu runs the other checks.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, Menu, Notification, protocol, session, WebContentsView } from 'electron';

const dir = process.env.SPIKE_DIR;
if (!dir) throw new Error('SPIKE_DIR is needed');
app.setPath('userData', join(dir, 'data'));
const log = (what, more = {}) => appendFileSync(join(dir, 'log.jsonl'), `${JSON.stringify({ at: Date.now(), what, ...more })}\n`);

if (process.env.SPIKE_NO_OCCLUSION) app.commandLine.appendSwitch('disable-features', 'MacWebContentsOcclusion');
protocol.registerSchemesAsPrivileged([
  { scheme: 'zmfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// A one-page PDF, offsets worked out as it is written.
function tinyPDF() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const text = 'BT /F1 24 Tf 40 100 Td (Tessera PDF check) Tj ET';
  objects[3] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const page = (body) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8">${body}`)}`;
const sidebar = page(`<style>
  html,body{margin:0;height:100%;background:#21222c;color:#a3a8c3;font:13px -apple-system}
  .strip{height:32px;-webkit-app-region:drag;display:flex;align-items:center;padding-left:80px;border-bottom:1px solid #44475a}
</style><div class="strip">strip (drag)</div><p style="padding:8px">sidebar</p>`);
const terminal = page(`<style>html,body{margin:0;height:100%;background:#282a36;color:#f8f8f2;font:13px monospace}</style>
<textarea id=t autofocus style="width:90%;height:50%;background:#44475a;color:#f8f8f2"></textarea>
<div id=n>0</div><script>let n=0;setInterval(()=>{n++;document.getElementById('n').textContent=n},100);window.ticks=()=>n;</script>`);
const overlay = page(`<style>html,body{margin:0;height:100%;background:rgba(0,0,0,.35)}
  .box{width:420px;margin:80px auto;background:#44475a;padding:12px;border-radius:8px}</style>
<div class=box><input id=q autofocus style="width:100%" placeholder="overlay: type, then Esc"></div>`);

const s = { win: null, term: null, overlay: null, viewer: null, quitting: false };
globalThis.spike = s;

function inputs(wc, label) {
  wc.on('before-input-event', (e, i) => {
    log('input', { view: label, type: i.type, key: i.key, code: i.code, meta: i.meta, control: i.control, shift: i.shift, alt: i.alt, isAutoRepeat: i.isAutoRepeat });
    if (s.overlay && i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); hideOverlay(); }
  });
}

async function focusReport(why) {
  if (!s.term) return;
  const wc = s.term.webContents;
  log('focused views', { why, window: s.win.webContents.isFocused(), terminal: wc.isFocused(), overlay: s.overlay?.webContents.isFocused() ?? null });
  const r = await wc.executeJavaScript('({ hasFocus: document.hasFocus(), active: document.activeElement?.id ?? document.activeElement?.tagName })');
  log('focus', { why, isFocused: wc.isFocused(), ...r });
}

function showOverlay() {
  if (s.overlay) return;
  const v = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
  v.setBackgroundColor('#00000000');
  s.win.contentView.addChildView(v);
  const [w, h] = s.win.getContentSize();
  v.setBounds({ x: 0, y: 0, width: w, height: h });
  inputs(v.webContents, 'overlay');
  void v.webContents.loadURL(overlay).then(() => { v.webContents.focus(); log('overlay shown'); });
  s.overlay = v;
}

function hideOverlay() {
  const v = s.overlay;
  if (!v) return;
  s.overlay = null;
  s.win.contentView.removeChildView(v);
  v.webContents.close();
  s.term.webContents.focus();
  setTimeout(() => void focusReport('after overlay'), 300);
}

async function showPDF() {
  const ses = session.fromPartition('viewer-spike');
  if (!ses.protocol.isProtocolHandled('zmfile')) {
    ses.protocol.handle('zmfile', (req) => {
      log('zmfile request', { url: req.url });
      return new Response(tinyPDF(), { headers: { 'content-type': 'application/pdf' } });
    });
  }
  const v = new WebContentsView({ webPreferences: { partition: 'viewer-spike', plugins: true, sandbox: true, contextIsolation: true } });
  s.win.contentView.addChildView(v);
  const [w, h] = s.win.getContentSize();
  v.setBounds({ x: w - 420, y: 40, width: 400, height: h - 60 });
  v.webContents.on('did-finish-load', () => log('pdf did-finish-load', { url: v.webContents.getURL() }));
  v.webContents.on('did-fail-load', (_e, code, desc) => log('pdf did-fail-load', { code, desc }));
  await v.webContents.loadURL('zmfile://host-1/tmp/check.pdf').catch((e) => log('pdf load threw', { message: String(e) }));
  setTimeout(async () => {
    const img = await v.webContents.capturePage().catch((e) => { log('pdf capture failed', { message: String(e) }); return null; });
    if (img === null) return;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'pdf.png'), img.toPNG());
    const frames = v.webContents.mainFrame.framesInSubtree.map((f) => f.url);
    log('pdf captured', { size: img.getSize(), frames });
  }, 2500);
  s.viewer = v;
}

async function notify() {
  log('notifications supported', { ok: Notification.isSupported() });
  const post = (title) => {
    const n = new Notification({ id: 'zm-spike-1', title, body: 'Tessera check: removed in a few seconds', silent: true });
    n.on('show', () => log('notification show', { title }));
    n.on('failed', (_e, error) => log('notification failed', { title, error }));
    n.on('click', () => log('notification click', { title }));
    n.show();
  };
  post('Tessera check 1');
  setTimeout(() => post('Tessera check 2 (same id)'), 1500);
  setTimeout(async () => {
    const h = await Notification.getHistory();
    log('history', { ids: h.map((n) => n.id), titles: h.map((n) => n.title) });
    Notification.remove('zm-spike-1');
    setTimeout(async () => log('history after remove', { ids: (await Notification.getHistory()).map((n) => n.id) }), 800);
  }, 4000);
  app.dock.setBadge('3');
  log('badge', { badge: app.dock.getBadge() });
  setTimeout(() => { app.dock.setBadge(''); log('badge cleared', { badge: app.dock.getBadge() }); }, 6000);
}

void app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [{ id: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+W', click: () => { log('menu', { item: 'close' }); s.win.close(); } }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { id: 'bigger', label: 'Increase Font Size', accelerator: 'CmdOrCtrl+Plus', click: () => log('menu', { item: 'bigger' }) },
      { id: 'sidebar', label: 'Hide Sidebar', accelerator: 'Ctrl+Cmd+S', click: () => log('menu', { item: 'sidebar' }) },
    ] },
    { label: 'Session', submenu: [
      { id: 'palette', label: 'Go to…', accelerator: 'CmdOrCtrl+K', click: () => { log('menu', { item: 'palette' }); showOverlay(); } },
      { id: 'next', label: 'Next Agent', accelerator: 'CmdOrCtrl+J', click: () => log('menu', { item: 'next' }) },
      { id: 'back', label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => log('menu', { item: 'back' }) },
      { id: 'one', label: 'Session 1', accelerator: 'CmdOrCtrl+1', click: () => log('menu', { item: 'one' }) },
      { id: 'down', label: 'Next Session', accelerator: 'Alt+CmdOrCtrl+Down', click: () => log('menu', { item: 'down' }) },
    ] },
    { label: 'Spike', submenu: [
      { label: 'Show PDF', click: () => void showPDF() },
      { label: 'Notify and Badge', click: () => void notify() },
      { label: 'Report Focus', click: () => void focusReport('asked') },
      { label: 'Focus Terminal', click: () => { s.term.webContents.focus(); setTimeout(() => void focusReport('focus terminal'), 200); } },
      { label: 'Focus Window Page', click: () => { s.win.webContents.focus(); setTimeout(() => void focusReport('focus window page'), 200); } },
      { label: 'Close Overlay', click: () => hideOverlay() },
      { label: 'Hide Then Show Inactive', click: () => { s.win.hide(); setTimeout(() => { s.win.showInactive(); log('shown inactive'); }, 800); } },
      { label: 'PDF Frames', click: async () => {
        const wc = s.viewer?.webContents;
        if (!wc) return;
        const embed = await wc.executeJavaScript("[...document.querySelectorAll('embed,iframe')].map((e) => e.type + ' ' + (e.src || e.getAttribute('original-url') || ''))").catch((e) => String(e));
        log('pdf frames', { frames: wc.mainFrame.framesInSubtree.map((f) => f.url), embed, title: wc.getTitle() });
      } },
      { label: 'Toggle Views', click: () => { for (const v of s.win.contentView.children) { v.setVisible(false); v.setVisible(true); } log('views toggled'); } },
      { label: 'Re-add Views', click: () => { for (const v of [...s.win.contentView.children]) { s.win.contentView.removeChildView(v); s.win.contentView.addChildView(v); } log('views re-added'); } },
      { label: 'Invalidate Views', click: () => { for (const v of s.win.contentView.children) v.webContents.invalidate(); log('views invalidated', { visible: s.win.contentView.children.map((v) => v.getVisible()), occluded: s.win.isVisible() }); } },
      { label: 'Report Ticks', click: async () => log('ticks', { n: await s.term.webContents.executeJavaScript('window.ticks()') }) },
    ] },
  ]));
  const win = new BrowserWindow({
    width: 900, height: 560, minWidth: 760, minHeight: 440, title: 'Tessera M3 spike',
    titleBarStyle: 'hidden', backgroundColor: '#282a36', show: false,
  });
  s.win = win;
  inputs(win.webContents, 'window');
  for (const ev of ['maximize', 'unmaximize', 'minimize', 'restore', 'enter-full-screen']) win.on(ev, () => log('window', { ev, bounds: win.getBounds() }));
  win.on('close', (e) => { if (!s.quitting) { e.preventDefault(); win.hide(); log('window hidden'); } });
  app.on('activate', () => { if (!win.isVisible()) { win.show(); log('window shown'); setTimeout(async () => log('ticks', { n: await s.term.webContents.executeJavaScript('window.ticks()') }), 200); } });
  app.on('before-quit', () => { s.quitting = true; });
  win.on('focus', () => { log('window focus'); setTimeout(() => void focusReport('window became key'), 100); });
  await win.loadURL(sidebar);
  // Shown without taking focus from whatever the user is doing.
  win.showInactive();
  const term = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  term.setBackgroundColor('#282a36');
  win.contentView.addChildView(term);
  const place = () => { const [w, h] = win.getContentSize(); term.setBounds({ x: 260, y: 0, width: w - 260, height: h }); };
  place();
  win.on('resize', place);
  inputs(term.webContents, 'terminal');
  await term.webContents.loadURL(terminal);
  s.term = term;
  term.webContents.focus();
  log('ready', { trafficLights: win.getWindowButtonPosition?.() ?? null, bounds: win.getBounds() });
});
