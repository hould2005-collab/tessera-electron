// The terminal preload: zellij's page, made to work as part of the app.
//
// Sandboxed, so it can only require electron; electron-vite bundles the rest into one file.
// Each shim runs in the page's own world with executeInMainWorld, now, before any of the
// page's scripts (zellij's CSP would block a <script> tag). They're sent as their own source,
// so each is a self-contained function, with what it needs passed as arguments.

import { contextBridge, ipcRenderer } from 'electron';
import { terminalChannels as channel, terminalValues } from '../core/terminal-page';
import { fontSizes, terminalLook } from '../core/terminal-look';
import { bridge } from '../shims/bridge';
import { diagnostics } from '../shims/diagnostics';
import { previewMode } from '../shims/preview-mode';
import { resizeGate } from '../shims/resize-gate';
import { sessionName } from '../shims/session-name';
import { shiftedInput } from '../shims/shifted-input';
import { terminalExtras } from '../shims/terminal-extras';

const values = terminalValues(ipcRenderer.sendSync(channel.values));

// 0.2's shims talk to WebKit's message handlers: keep their shape. Those with an answer return
// a Promise of it.
contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    zm: { postMessage: (body: unknown) => { ipcRenderer.send(channel.message, body); } },
    zmpath: { postMessage: (body: unknown) => ipcRenderer.invoke(channel.paths, body) },
    zmpreview: { postMessage: (body: unknown) => ipcRenderer.invoke(channel.preview, body) },
  },
});

// 0.2's order.
const run = <A extends unknown[]>(func: (...args: A) => void, ...args: A) => {
  contextBridge.executeInMainWorld({ func, args });
};
run(diagnostics);
run(resizeGate);
run(shiftedInput);
run(previewMode, values.previewMode);
run(sessionName);
run(bridge, terminalLook, values.fontDelta, fontSizes.min, fontSizes.max);
run(terminalExtras);
