// Electron as a plain browser for the window's page: demo.html with the fake backend, no
// preload and no main of the app's. Shown inactive, so pictures can be taken (a hidden window
// doesn't draw) without taking focus from what the person is doing. Night unless DEMO_LOOK says
// day, whatever this Mac's appearance is, so the pictures don't change with it.
import { app, BrowserWindow, nativeTheme } from 'electron';

const day = process.env.DEMO_LOOK === 'day';
nativeTheme.themeSource = day ? 'light' : 'dark';

app.setPath('userData', process.env.DEMO_DATA ?? app.getPath('temp'));
void app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280, height: 800, show: false, titleBarStyle: 'hidden', backgroundColor: day ? '#fffbeb' : '#282a36',
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  win.showInactive();
  void win.loadFile(process.env.DEMO_PAGE ?? '', { search: process.env.DEMO_SEARCH ?? '' });
});
