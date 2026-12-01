// A stand-in for the app's main, for test/e2e/terminal-page.spec.ts: one zellij session in a
// WebContentsView with the built terminal preload, and main's side of its channels. What the
// page sends lives in globalThis.e2e for the test to read.
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, session, WebContentsView } from 'electron';

const { E2E_BASE: base = '', E2E_TOKEN: token = '', E2E_SESSION: name = '', E2E_PRELOAD: preload = '' } = process.env;
const channel = JSON.parse(process.env.E2E_CHANNELS ?? '{}');
const values = JSON.parse(process.env.E2E_VALUES ?? '{}');
/** Paths that "exist on the host": the words the page asks about that are one of these. */
const files = new Set((process.env.E2E_FILES ?? '').split(',').filter(Boolean));

const e2e = { messages: [], asked: [], console: [] };
globalThis.e2e = e2e;

ipcMain.on(channel.values, (e) => { e.returnValue = values; });
ipcMain.on(channel.message, (_e, body) => { e2e.messages.push(body); });
ipcMain.handle(channel.paths, (_e, body) => {
  e2e.asked.push(body);
  // As the app reads them: "path:line".
  return body.tokens.flatMap((t, index) => {
    // An OSC 8 link names its file as a URI, with no line.
    const [, path = '', line] = t.fileLink
      ? [t.text, t.text.startsWith('file://') ? fileURLToPath(t.text) : '']
      : /^(.*?)(?::(\d+))?$/.exec(t.text) ?? [];
    return files.has(path) ? [{ row: body.row, index, path, dir: false, display: path, ...(line ? { line: Number(line) } : {}) }] : [];
  });
});
ipcMain.handle(channel.preview, (_e, body) => ({ kind: 'note', display: body.path, text: 'a preview' }));

void app.whenReady().then(async () => {
  const ses = session.fromPartition('host-e2e');
  const res = await fetch(`${base}/command/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ auth_token: token, remember_me: true }),
  });
  const value = res.headers.getSetCookie().find((c) => c.startsWith('session_token='))?.split(';')[0]?.slice('session_token='.length);
  if (value) await ses.cookies.set({ url: base, name: 'session_token', value, httpOnly: true, sameSite: 'strict', path: '/' });
  const win = new BrowserWindow({ width: 900, height: 560, show: false, title: 'Tessera e2e', backgroundColor: '#21222c' });
  await win.loadURL('data:text/html,<title>Tessera e2e</title>');
  win.showInactive();
  const view = new WebContentsView({
    webPreferences: { partition: 'host-e2e', ...(preload ? { preload } : {}), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  view.webContents.on('console-message', (e) => { e2e.console.push({ level: e.level, message: e.message }); });
  win.contentView.addChildView(view);
  const [w, h] = win.getContentSize();
  view.setBounds({ x: 0, y: 0, width: w, height: h });
  void view.webContents.loadURL(`${base}/${name}`);
});

app.on('window-all-closed', () => app.quit());
