import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'Tessera',
    backgroundColor: '#282a36',
    webPreferences: { preload: join(import.meta.dirname, '../preload/app.cjs'), sandbox: true, contextIsolation: true },
  });
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev !== undefined) void win.loadURL(dev);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

void app.whenReady().then(createWindow);
// Sessions stay connected with no window open, as in 0.2.
app.on('window-all-closed', () => { /* keep running */ });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
