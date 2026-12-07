// The viewer's Markdown, drawn in a worker thread (markdown-worker.ts) rather than in main.
// Formulas have bounds (markdown-math.ts), but three reviews each found a way past them that
// took the heap: in a worker with a memory limit and a time limit, such a file ends the worker
// and shows as its text, and the app goes on. One file at a time; a worker that crashed or ran
// out of time is ended, and the next file gets a new one.

import type { Worker } from 'node:worker_threads';

export interface MarkdownDrawerOptions {
  /** A new worker running markdown-worker.ts, with its memory limited. */
  create(): Worker;
  /** How long a file may take, the worker's start included. */
  timeoutMs: number;
}

interface Answer { id: number; html: string | null }
const isAnswer = (m: unknown): m is Answer =>
  typeof m === 'object' && m !== null && typeof (m as Answer).id === 'number' && (typeof (m as Answer).html === 'string' || (m as Answer).html === null);

export class MarkdownDrawer {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private asked = 0;

  constructor(private readonly o: MarkdownDrawerOptions) {}

  /** `text` as the viewer's Markdown HTML (`markdownBody`); null if its worker crashed or ran out of time. */
  draw(text: string): Promise<string | null> {
    const drawn = this.queue.then(() => this.once(text));
    this.queue = drawn.catch(() => undefined);
    return drawn;
  }

  /** Ends the worker, if there is one. */
  async close(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    if (w !== null) await w.terminate();
  }

  private once(text: string): Promise<string | null> {
    const w = this.worker ?? this.started();
    const id = ++this.asked;
    return new Promise((resolve) => {
      const done = (html: string | null): void => {
        clearTimeout(timer);
        w.off('message', answered);
        w.off('exit', failed);
        if (html === null) this.end(w);
        resolve(html);
      };
      const answered = (m: unknown): void => { if (isAnswer(m) && m.id === id) done(m.html); };
      const failed = (): void => { done(null); };
      const timer = setTimeout(failed, this.o.timeoutMs);
      w.on('message', answered);
      w.on('exit', failed);
      w.postMessage({ id, text });
    });
  }

  private started(): Worker {
    const w = this.o.create();
    this.worker = w;
    // Out of memory, it says so before it exits; its file hears of the exit.
    w.on('error', () => undefined);
    w.on('exit', () => { if (this.worker === w) this.worker = null; });
    // Main's work keeps the app going; this worker needn't.
    w.unref();
    return w;
  }

  private end(w: Worker): void {
    if (this.worker === w) this.worker = null;
    void w.terminate();
  }
}
