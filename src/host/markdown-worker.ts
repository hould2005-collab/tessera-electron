// A worker thread of main's that draws the viewer's Markdown (markdown-drawer.ts): each message
// a file's text, each answer its HTML. markdown-it and Temml run here, so a file that takes
// all the memory or time this worker has ends it, not the app.

import { parentPort } from 'node:worker_threads';
import { markdownBody } from '../core/viewer-page';

parentPort?.on('message', (m: { id: number; text: string }) => {
  let html: string | null;
  try {
    html = markdownBody(m.text);
  } catch {
    html = null;
  }
  parentPort?.postMessage({ id: m.id, html });
});
