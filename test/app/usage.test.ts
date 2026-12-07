// usage.json on disk (src/app/usage.ts): read at start, written a little after a change and at
// quit, and a file it can't read kept rather than written over.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { Usage } from '../../src/app/usage';
import { usageText } from '../../src/core/usage';

const root = mkdtempSync(join(tmpdir(), 'zmU.'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
let n = 0;

function usage(o: { text?: string; writeMs?: number } = {}) {
  const dir = join(root, String(n++));
  mkdirSync(dir);
  const file = join(dir, 'usage.json');
  if (o.text !== undefined) writeFileSync(file, o.text);
  const logged: string[] = [];
  const u = new Usage({ file, log: (l) => { logged.push(l); }, now: () => Date.UTC(2026, 11, 7, 9, 30), writeMs: o.writeMs ?? 60_000 });
  const read = () => readFileSync(file, 'utf8');
  return { u, dir, file, logged, read };
}

test('none at first; written a little after a change, and what was kept before is added to', async () => {
  const a = usage({ writeMs: 20 });
  await a.u.load();
  expect(a.u.counts).toEqual({});
  a.u.add('sidebar.hide', 'menu');
  a.u.add('sidebar.hide', 'key');
  expect(readdirSync(a.dir)).toEqual([]);
  await vi.waitFor(() => { expect(readdirSync(a.dir)).toEqual(['usage.json']); }, { timeout: 5000 });
  expect(a.read()).toBe(usageText({ 'sidebar.hide': { menu: 1, key: 1 } }));

  const b = new Usage({ file: a.file, log: () => undefined, now: () => 0 });
  await b.load();
  b.add('sidebar.hide', 'menu');
  await b.stop();
  expect(a.read()).toBe(usageText({ 'sidebar.hide': { menu: 2, key: 1 } }));
  // No .part left behind.
  expect(readdirSync(a.dir)).toEqual(['usage.json']);
});

test('quitting writes what is waiting; nothing waiting, nothing written', async () => {
  const a = usage();
  await a.u.load();
  await a.u.stop();
  expect(readdirSync(a.dir)).toEqual([]);
  const b = usage();
  await b.u.load();
  b.u.add('fontReset', 'palette');
  await b.u.stop();
  expect(b.read()).toBe(usageText({ fontReset: { palette: 1 } }));
});

test("one it can't read is kept aside, and counting starts again", async () => {
  const a = usage({ text: '{"version": 9, "counts": {}}' });
  await a.u.load();
  expect(a.u.counts).toEqual({});
  expect(readdirSync(a.dir)).toEqual(['usage 2026-12-07T09-30-00Z unreadable.json']);
  a.u.add('back', 'key');
  await a.u.flush();
  expect(a.read()).toBe(usageText({ back: { key: 1 } }));
  expect(a.logged.join('\n')).toMatch(/kept as .*usage 2026-12-07T09-30-00Z unreadable\.json/);
});

test("one that can't be read at all is left as it is, and not written", async () => {
  const a = usage();
  mkdirSync(a.file);
  await a.u.load();
  a.u.add('back', 'key');
  await a.u.stop();
  expect(readdirSync(a.file)).toEqual([]);
  expect(a.logged.join('\n')).toMatch(/isn't written this time/);
});

test('one read only in part is kept aside, and counting goes on from the part read', async () => {
  const a = usage({ text: JSON.stringify({ version: 1, counts: { back: { key: 2, menu: -1 }, forward: 'x' } }) });
  await a.u.load();
  expect(a.u.counts).toEqual({ back: { key: 2 } });
  expect(readdirSync(a.dir)).toEqual(['usage 2026-12-07T09-30-00Z partly read.json']);
  a.u.add('back', 'key');
  await a.u.flush();
  expect(a.read()).toBe(usageText({ back: { key: 3 } }));
  expect(a.logged.join('\n')).toMatch(/couldn't read all of .*; kept as .*partly read\.json/);
});

test('what is done once quitting has begun is written at once', async () => {
  const a = usage();
  await a.u.load();
  a.u.add('back', 'key');
  await a.u.stop();
  a.u.add('back', 'menu');
  // No timer to wait for (writeMs is a minute here): flush only waits for the write begun.
  await a.u.flush();
  expect(a.read()).toBe(usageText({ back: { key: 1, menu: 1 } }));
});

test('a .part left by a write cut short is removed at start; other files are not', async () => {
  const a = usage({ text: usageText({ back: { key: 1 } }) });
  for (const f of ['usage.json.123.part', 'usage.json.part', 'usage.json.x.part', 'other.json.123.part']) writeFileSync(join(a.dir, f), '{');
  await a.u.load();
  expect(readdirSync(a.dir).sort()).toEqual(['other.json.123.part', 'usage.json', 'usage.json.part', 'usage.json.x.part']);
  expect(a.u.counts).toEqual({ back: { key: 1 } });
});
