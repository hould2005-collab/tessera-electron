// electron-vite's `?nodeWorker` import: the module built as a file of its own, and a function
// that starts it in a worker thread (electron-vite/node.d.ts, which brings more than this).
declare module '*?nodeWorker' {
  import type { Worker, WorkerOptions } from 'node:worker_threads';
  export default function createWorker(options?: WorkerOptions): Worker;
}
