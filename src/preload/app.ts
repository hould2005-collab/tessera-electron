// The app's own pages (the window's, the overlay's, the corner's) get `window.tessera`: the
// snapshot, and intents, queries and requests to main. Nothing else of Electron's reaches them.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Intent, Snapshot } from '../core/api';
import { appChannels, type AppBridge, type Hello, type PageRequest } from '../core/app-page';

const bridge: AppBridge = {
  hello: () => ipcRenderer.invoke(appChannels.hello) as Promise<Hello>,
  onSnapshot: (f) => {
    const listener = (_e: IpcRendererEvent, s: Snapshot, seq: number) => { f(s, seq); };
    ipcRenderer.on(appChannels.snapshot, listener);
    return () => { ipcRenderer.off(appChannels.snapshot, listener); };
  },
  send: (i: Intent, counted?: boolean) => { ipcRenderer.send(appChannels.intent, i, counted); },
  request: (r: PageRequest) => { ipcRenderer.send(appChannels.request, r); },
  ask: (q) => ipcRenderer.invoke(appChannels.query, q) as Promise<never>,
};

contextBridge.exposeInMainWorld('tessera', bridge);
