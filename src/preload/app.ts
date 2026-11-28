import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('tessera', { ready: true });
