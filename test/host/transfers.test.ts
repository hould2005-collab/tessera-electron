// Transfers against a local sh standing in for the host: the same streams the app sends over
// ssh, with no Docker.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { localEnvironment } from '../../src/core/environment';
import { catScript, placeScript, tarScript } from '../../src/core/transfer';
import { fetchInto, sendItems, TransferJob, type Spawn } from '../../src/host/transfers';

const root = mkdtempSync(join(tmpdir(), 'zm-transfer-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const env = localEnvironment(process.env, process.env.HOME ?? '/');
const sh = (script: string): Spawn => ({ file: '/bin/sh', args: ['-c', script], env });
const src = join(root, 'src'), dest = join(root, 'dest'), temp = join(root, 'temp');
for (const d of [join(src, 'folder/inner'), dest, temp]) mkdirSync(d, { recursive: true });
writeFileSync(join(src, 'notes.md'), 'new');
writeFileSync(join(src, 'folder/inner/x.txt'), 'x');
symlinkSync('inner/x.txt', join(src, 'folder/link'));
writeFileSync(join(dest, 'notes.md'), 'old');

describe('sending items', () => {
  test('files, a folder and bytes arrive under their names; a taken name gets -2; links in folders stay links', async () => {
    const seen: number[] = [];
    const r = await sendItems([
      { kind: 'file', path: join(src, 'notes.md') }, { kind: 'file', path: join(src, 'folder') },
      { kind: 'data', data: new TextEncoder().encode('png'), name: 'shot 1.png' },
    ], sh(placeScript({ kind: 'folder', path: dest })), new TransferJob(), (n) => seen.push(n), { temp, env });
    expect(r).toEqual({ ok: true, value: [join(dest, 'notes-2.md'), join(dest, 'folder'), join(dest, 'shot 1.png')] });
    expect(readFileSync(join(dest, 'notes.md'), 'utf8')).toBe('old');
    expect(readFileSync(join(dest, 'folder/inner/x.txt'), 'utf8')).toBe('x');
    expect(execFileSync('readlink', [join(dest, 'folder/link')], { encoding: 'utf8' }).trim()).toBe('inner/x.txt');
    expect(seen.at(-1)).toBeGreaterThan(0);
    expect(readdirSync(temp)).toEqual([]);
  });
  test('the host refusing them: its message', async () => {
    const r = await sendItems([{ kind: 'file', path: join(src, 'notes.md') }], sh('echo "No room here." >&2; exit 4'), new TransferJob(), () => undefined, { temp, env });
    expect(r).toEqual({ ok: false, message: 'No room here.' });
  });
  test("a source stopped mid-line doesn't run into the host's message", async () => {
    const out = await new TransferJob().run(sh('printf "tar: " >&2; exit 1'), { kind: 'process', spawn: sh('echo "No room here." >&2; exit 4') }, () => undefined);
    expect([out.ok, out.error]).toEqual([false, 'No room here.']);
  });
  test('an item that is gone', async () => {
    const r = await sendItems([{ kind: 'file', path: join(src, 'gone.md') }], sh(placeScript({ kind: 'folder', path: dest })), new TransferJob(), () => undefined, { temp, env });
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/^Couldn't prepare gone\.md: ENOENT/) as unknown });
    expect(existsSync(join(dest, 'gone.md'))).toBe(false);
  });
});

describe('fetching', () => {
  test('a file', async () => {
    const to = join(root, 'got.md');
    expect(await fetchInto(sh(catScript(join(src, 'notes.md'))), false, 'notes.md', to, new TransferJob(), () => undefined, env)).toBeNull();
    expect(readFileSync(to, 'utf8')).toBe('new');
  });
  test('a folder, whole, under the name asked for', async () => {
    const to = join(root, 'got folder');
    expect(await fetchInto(sh(tarScript(join(src, 'folder'))), true, 'folder', to, new TransferJob(), () => undefined, env)).toBeNull();
    expect(readFileSync(join(to, 'inner/x.txt'), 'utf8')).toBe('x');
    expect(readdirSync(root).filter((f) => f.startsWith('.tessera'))).toEqual([]);
  });
  test("a folder whose archive's padding comes after tar has read its end: fetched, not cut off", async () => {
    const to = join(root, 'padded');
    // The archive up to its end (a header, the byte's block, two empty blocks), then, a moment
    // later, what GNU tar pads it with.
    const archive = `cd ${JSON.stringify(src)} && /usr/bin/tar --format ustar --no-mac-metadata --no-xattrs -c -f - folder/inner/x.txt`;
    const source = sh(`${archive} | head -c 2048; sleep 0.3; head -c 65536 /dev/zero`);
    expect(await fetchInto(source, true, 'folder', to, new TransferJob(), () => undefined, env)).toBeNull();
    expect(readFileSync(join(to, 'inner/x.txt'), 'utf8')).toBe('x');
  });

  test('never over a file that is there', async () => {
    writeFileSync(join(root, 'there'), 'keep');
    expect(await fetchInto(sh(catScript(join(src, 'notes.md'))), false, 'notes.md', join(root, 'there'), new TransferJob(), () => undefined, env)).toBe("Couldn't create there");
    expect(readFileSync(join(root, 'there'), 'utf8')).toBe('keep');
  });
  test('a file that is gone: its error, and nothing left', async () => {
    const to = join(root, 'none');
    expect(await fetchInto(sh(catScript(join(src, 'gone'))), false, 'gone', to, new TransferJob(), () => undefined, env)).toMatch(/No such file/);
    expect(existsSync(to)).toBe(false);
  });
  test('progress at most every 100 ms, then the total; cancelled midway, nothing is left and the source is gone', async () => {
    const to = join(root, 'endless');
    const job = new TransferJob();
    const seen: number[] = [];
    const marker = `zm-endless-${String(process.pid)}`;
    const source = sh(`exec 3>/dev/null; while :; do head -c 65536 /dev/zero; sleep 0.01; done # ${marker}`);
    const started = Date.now();
    const out = fetchInto(source, false, basename(to), to, job, (n) => {
      seen.push(n);
      if (n > 2_000_000) job.cancel();
    }, env);
    expect(await out).toBe('Cancelled');
    expect(job.cancelled).toBe(true);
    expect(existsSync(to)).toBe(false);
    expect(seen.length).toBeLessThan((Date.now() - started) / 100 + 3);
    expect(execFileSync('sh', ['-c', `pgrep -f ${marker} || true`], { encoding: 'utf8' })).toBe('');
  });
  test('a job cancelled before it starts runs nothing', async () => {
    const job = new TransferJob();
    job.cancel();
    expect(await job.run(sh('touch should-not'), { kind: 'file', path: join(root, 'x') }, () => undefined)).toMatchObject({ ok: false, error: 'Cancelled' });
  });
});
