// Electron as a plain browser for the window's page: demo.html with the fake backend, no
// preload and no main of the app's. Shown inactive, so pictures can be taken (a hidden window
// doesn't draw) without taking focus from what the person is doing. Night unless DEMO_LOOK says
// day, whatever this Mac's appearance is, so the pictures don't change with it.
//
// The conversation's previews and pictures come from the app's own schemes, which main answers.
// Here they are answered from DEMO_SERVED (JSON): `{ preview: { html, policy }, pictures:
// [{ match, picture }] }`, a picture (a name in test/support/pictures.mjs) for the first address
// with its `match` in it, and nothing found for anything else. What was asked is kept in
// `globalThis.demoAsked`, for `app.evaluate`.
/* global Response -- Electron's main has the fetch API's. */
import { app, BrowserWindow, nativeTheme, protocol } from 'electron';
import * as pictures from '../support/pictures.mjs';

const day = process.env.DEMO_LOOK === 'day';
nativeTheme.themeSource = day ? 'light' : 'dark';

const served = JSON.parse(process.env.DEMO_SERVED ?? '{}');
globalThis.demoAsked = [];
protocol.registerSchemesAsPrivileged([
  { scheme: 'zmpreview', privileges: { standard: true } },
  { scheme: 'zmimage', privileges: { standard: true } },
]);
const notFound = () => new Response(null, { status: 404 });

app.setPath('userData', process.env.DEMO_DATA ?? app.getPath('temp'));
void app.whenReady().then(() => {
  protocol.handle('zmpreview', (r) => {
    globalThis.demoAsked.push(r.url);
    const p = served.preview;
    return p === undefined ? notFound() : new Response(p.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': p.policy } });
  });
  protocol.handle('zmimage', (r) => {
    globalThis.demoAsked.push(r.url);
    const p = (served.pictures ?? []).find((x) => r.url.includes(x.match));
    return p === undefined ? notFound() : new Response(pictures[p.picture](), { headers: { 'Content-Type': 'image/png', 'Content-Security-Policy': 'sandbox' } });
  });
  const win = new BrowserWindow({
    width: 1280, height: 800, show: false, titleBarStyle: 'hidden', backgroundColor: day ? '#fffbeb' : '#282a36',
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  win.showInactive();
  void win.loadFile(process.env.DEMO_PAGE ?? '', { search: process.env.DEMO_SEARCH ?? '' });
});
