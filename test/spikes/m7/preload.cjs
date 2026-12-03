// The spike page's bridge to its main (M7 step 4; not the app).
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload can only require.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('holder', {
  on: (channel, cb) => { ipcRenderer.on(channel, (_e, v) => { cb(v); }); },
  ready: (cols, rows) => { ipcRenderer.send('ready', { cols, rows }); },
  input: (data, binary) => { ipcRenderer.send('input', { data, binary }); },
  resize: (cols, rows) => { ipcRenderer.send('resize', { cols, rows }); },
  paste: (text) => { ipcRenderer.send('paste', text); },
});
