// Files dragged from Finder onto a terminal are pasted, as with ⌘V (0.2's TerminalWebView). Taken
// in the preload's world, before the page's handlers: the page never sees them, can't navigate
// to a dropped file, and can't make up a drop (a page's File has no path, and its events aren't
// trusted). For zellij's page and the app's own alike.

import { ipcRenderer, webUtils } from 'electron';
import { terminalChannels as channel } from '../core/terminal-page';

export function installFileDrops(): void {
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
}
