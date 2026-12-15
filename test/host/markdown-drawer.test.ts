// The viewer's Markdown in a worker thread: drawn there, and a worker that runs out of memory
// or time is ended while the process that asked goes on, the next file getting a new worker.
// The worker is markdown-worker.ts as Vite builds it, everything in one file.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, type ResourceLimits } from 'node:worker_threads';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MarkdownDrawer } from '../../src/host/markdown-drawer';

const repo = join(import.meta.dirname, '../..');
let dir = '';
let script = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tessera-markdown-worker-'));
  await build({
    configFile: false, logLevel: 'silent', root: repo,
    ssr: { noExternal: true },
    build: {
      ssr: join(repo, 'src/host/markdown-worker.ts'), outDir: dir, emptyOutDir: false, minify: false,
      rolldownOptions: { output: { entryFileNames: 'markdown-worker.mjs', format: 'es' } },
    },
  });
  script = join(dir, 'markdown-worker.mjs');
}, 60_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

/** Workers running markdown-worker.ts, each with the limits `limits` gives for it, counted. */
function real(limits: (n: number) => ResourceLimits = () => ({})) {
  let made = 0;
  return { create: () => new Worker(script, { resourceLimits: limits(made++) }), made: () => made };
}

describe('in a worker', () => {
  test('a file is drawn there, its formulas too', async () => {
    const w = real();
    const d = new MarkdownDrawer({ create: w.create, timeoutMs: 10_000 });
    const html = await d.draw('# Notes\n\nWith $x^2$ in it.');
    expect(html).toContain('<h1>Notes</h1>');
    expect(html).toContain('<math>');
    expect(await d.draw('Again')).toBe('<p>Again</p>\n');
    expect(w.made()).toBe(1);
    await d.close();
  });

  test('one that runs out of memory is ended, and this process goes on: the next file gets a new one', async () => {
    // The first worker has 16 MB: a 3 MB page takes far more.
    const w = real((n) => (n === 0 ? { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 4 } : {}));
    const d = new MarkdownDrawer({ create: w.create, timeoutMs: 20_000 });
    expect(await d.draw('Some words $x$ and more words.\n\n'.repeat(100_000))).toBeNull();
    expect(await d.draw('Still $y$ here')).toContain('<math>');
    expect(w.made()).toBe(2);
    await d.close();
  }, 30_000);
});

describe('its time', () => {
  // A stand-in worker: "loop" never ends, anything else comes back upper case.
  const code = `const { parentPort } = require('node:worker_threads');
parentPort.on('message', (m) => { if (m.text === 'loop') for (;;); parentPort.postMessage({ id: m.id, html: m.text.toUpperCase() }); });`;
  const standIn = () => {
    let made = 0;
    return { create: () => { made++; return new Worker(code, { eval: true }); }, made: () => made };
  };

  test('one past its time is ended; the next file gets a new one', async () => {
    const w = standIn();
    const d = new MarkdownDrawer({ create: w.create, timeoutMs: 300 });
    expect(await d.draw('a')).toBe('A');
    expect(await d.draw('loop')).toBeNull();
    expect(await d.draw('b')).toBe('B');
    expect(w.made()).toBe(2);
    await d.close();
  });

  test('files asked for at once are drawn one after another, each its own', async () => {
    const w = standIn();
    const d = new MarkdownDrawer({ create: w.create, timeoutMs: 300 });
    expect(await Promise.all([d.draw('a'), d.draw('loop'), d.draw('c'), d.draw('d')])).toEqual(['A', null, 'C', 'D']);
    expect(w.made()).toBe(2);
    await d.close();
  });
});
