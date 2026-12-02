// The conversation's page gets `window.conversation`, and nothing else of Electron's: what main
// sends it to show, and the composer's asks back (src/core/conversation-page.ts). Main checks
// every ask; this only carries them.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { conversationChannels, type ConversationBridge, type FromPage, type ToPage } from '../core/conversation-page';

const bridge: ConversationBridge = {
  onShow: (f) => {
    const listener = (_e: IpcRendererEvent, m: ToPage) => { f(m); };
    ipcRenderer.on(conversationChannels.toPage, listener);
    return () => { ipcRenderer.off(conversationChannels.toPage, listener); };
  },
  ask: (m: FromPage) => { ipcRenderer.send(conversationChannels.fromPage, m); },
};

contextBridge.exposeInMainWorld('conversation', bridge);
