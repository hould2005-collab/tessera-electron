// The terminal preload: zellij's page, made to work as part of the app.
//
// Sandboxed, so it can only require electron; electron-vite bundles the rest into one file.
// Each shim runs in the page's own world with executeInMainWorld, now, before any of the
// page's scripts (zellij's CSP would block a <script> tag). They're sent as their own source,
// so each is a self-contained function, with what it needs passed as arguments.

import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { terminalChannels as channel, keyInputNames, terminalValues } from '../core/terminal-page';
import { palettes } from '../core/appearance';
import { fontSizes, terminalLook } from '../core/terminal-look';
import { bridge } from '../shims/bridge';
import { diagnostics } from '../shims/diagnostics';
import { keyInput } from '../shims/key-input';
import { previewMode } from '../shims/preview-mode';
import { resizeGate } from '../shims/resize-gate';
import { sessionName } from '../shims/session-name';
import { terminalExtras } from '../shims/terminal-extras';
import { installKeyInput } from './key-input';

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

// 0.2's order, with the key input where 0.2 had its fix for shifted input-method text.
const run = <A extends unknown[]>(func: (...args: A) => void, ...args: A) => {
  contextBridge.executeInMainWorld({ func, args });
};
run(diagnostics);
run(resizeGate);
run(keyInput, keyInputNames);
run(previewMode, values.previewMode);
run(sessionName);
run(bridge, terminalLook, values.fontDelta, fontSizes.min, fontSizes.max);
run(terminalExtras, palettes);
installKeyInput();

// Files dragged from Finder are pasted, as with ⌘V (0.2's TerminalWebView). Taken here, in the
// preload's world, before the page's handlers: the page never sees them, can't navigate to a
// dropped file, and can't make up a drop (a page's File has no path, and its events aren't trusted).
const offersFiles = (e: DragEvent) => e.isTrusted && (e.dataTransfer?.types.includes('Files') ?? false);
window.addEventListener('dragover', (e) => {
  if (!offersFiles(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.dataTransfer !== null) e.dataTransfer.dropEffect = 'copy';
}, true);
window.addEventListener('drop', (e) => {
  if (!offersFiles(e) || e.dataTransfer === null) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const paths = [...e.dataTransfer.files].map((f) => webUtils.getPathForFile(f)).filter((p) => p !== '');
  if (paths.length > 0) ipcRenderer.send(channel.drop, { paths });
}, true);
