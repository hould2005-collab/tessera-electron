// The preload of the app's own terminal page (src/renderer/panes.ts), which shows a hold
// session's tabs and panes.
//
// The page is the app's, not a web server's, so nothing is patched into it: it gets
// `window.panes` (main's events for its session, and what it says back), the same key input as
// zellij's page, and the same file drops. Main checks all it says (`pageSaid`).

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { paneChannels, type PanesBridge } from '../core/pane-page';
import type { SessionEvent } from '../core/session-layout';
import { terminalChannels as channel, terminalValues } from '../core/terminal-page';
import { installFileDrops } from './file-drops';
import { installKeyInput } from './key-input';

const values = terminalValues(ipcRenderer.sendSync(channel.values));

const bridge: PanesBridge = {
  fontDelta: values.fontDelta,
  onEvent: (f) => { ipcRenderer.on(paneChannels.event, (_e: IpcRendererEvent, m: SessionEvent) => { f(m); }); },
  say: (m) => { ipcRenderer.send(paneChannels.say, m); },
  tell: (m) => { ipcRenderer.send(channel.message, m); },
  paths: (req) => ipcRenderer.invoke(channel.paths, req),
  previewMode: values.previewMode,
  preview: (body) => ipcRenderer.invoke(channel.preview, body),
};

contextBridge.exposeInMainWorld('panes', bridge);
installKeyInput({ keys: 'presses' });
installFileDrops();
