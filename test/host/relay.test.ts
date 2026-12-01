// The relay with a fetch that serves a made-up release, and the log file.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { localEnvironment } from '../../src/core/environment';
import { releaseBase } from '../../src/core/host-setup';
import { LogFile } from '../../src/host/logs';
import { zellijPackage, type Relay } from '../../src/host/relay';
import type { Fetch } from '../../src/host/web-sign-in';

const root = mkdtempSync(join(tmpdir(), 'zm-relay-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const env = localEnvironment(process.env, process.env.HOME ?? '/');
const target = 'x86_64-unknown-linux-musl';

// A release whose archive holds a "zellij" with known bytes.
const made = join(root, 'made');
mkdirSync(made);
writeFileSync(join(made, 'zellij'), '#!/bin/sh\necho zellij 0.46.1\n');
execFileSync('/usr/bin/tar', ['-czf', join(root, 'release.tgz'), '-C', made, 'zellij']);
const archive = readFileSync(join(root, 'release.tgz'));
const sha = createHash('sha256').update(readFileSync(join(made, 'zellij'))).digest('hex');

function serving(files: Record<string, Uint8Array | string | number>): { fetch: Fetch; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    fetch: (url) => {
      asked.push(url.replace(`${releaseBase}/`, ''));
      const f = files[url.replace(`${releaseBase}/`, '')];
      if (f === undefined) return Promise.reject(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND github.com') }));
      return Promise.resolve(typeof f === 'number' ? new Response('no', { status: f }) : new Response(typeof f === 'string' ? f : Buffer.from(f)));
    },
  };
}
let n = 0;
const relay = (fetch: Fetch): Relay => ({ folder: join(root, `relay${String(n++)}`), displayFolder: '~/relay', fetch, env, temp: join(root, 'temp') });
const release = { [`zellij-${target}.tar.gz`]: archive, [`zellij-${target}.sha256sum`]: `${sha}  zellij\n` };

describe('the relay', () => {
  test('downloads the checksum first, then the archive, checks it, and keeps both for the next host', async () => {
    const s = serving(release);
    const r = relay(s.fetch);
    const got = await zellijPackage(r, target);
    expect(got).toEqual({ ok: true, value: { archive: new Uint8Array(archive), sha256: sha } });
    expect(s.asked).toEqual([`zellij-${target}.sha256sum`, `zellij-${target}.tar.gz`]);
    expect((await zellijPackage(r, target)).ok).toBe(true);
    expect(s.asked).toHaveLength(2);
  });
  test('files put there by hand are used', async () => {
    const r = relay(serving({}).fetch);
    mkdirSync(r.folder, { recursive: true });
    for (const [name, data] of Object.entries(release)) writeFileSync(join(r.folder, name), data);
    expect((await zellijPackage(r, target)).ok).toBe(true);
  });
  test("GitHub can't be reached", async () => {
    expect(await zellijPackage(relay(serving({}).fetch), target)).toEqual({
      ok: false, message: `couldn't download zellij-${target}.sha256sum (getaddrinfo ENOTFOUND github.com)`,
    });
  });
  test('GitHub answers something else', async () => {
    expect(await zellijPackage(relay(serving({ ...release, [`zellij-${target}.tar.gz`]: 404 }).fetch), target)).toEqual({
      ok: false, message: `GitHub answered 404 for zellij-${target}.tar.gz`,
    });
  });
  test("an archive that doesn't match the checksum is refused", async () => {
    expect(await zellijPackage(relay(serving({ ...release, [`zellij-${target}.sha256sum`]: `${'0'.repeat(64)}  zellij\n` }).fetch), target)).toEqual({
      ok: false, message: `the zellij in zellij-${target}.tar.gz doesn't match the release's checksum`,
    });
  });
  test("a checksum file that holds none, and an archive that isn't one", async () => {
    expect(await zellijPackage(relay(serving({ ...release, [`zellij-${target}.sha256sum`]: 'Not Found' }).fetch), target))
      .toEqual({ ok: false, message: `zellij-${target}.sha256sum doesn't hold a SHA-256` });
    const bad = await zellijPackage(relay(serving({ ...release, [`zellij-${target}.tar.gz`]: 'not gzip' }).fetch), target);
    expect(bad.ok ? '' : bad.message).toMatch(new RegExp(`^zellij-${target}.tar.gz isn't a zellij archive`));
  });
});

describe('a log file', () => {
  test('lines in the order written, and a file past 1 MB started again when opened', async () => {
    const path = join(root, 'logs/install.log');
    mkdirSync(join(root, 'logs'));
    writeFileSync(path, 'x'.repeat(1_000_001));
    const log = new LogFile(path, '~/install.log');
    void log.write('a\n');
    void log.write('b\n');
    await log.write('c\n');
    expect(readFileSync(path, 'utf8')).toBe('a\nb\nc\n');
    const fresh = new LogFile(join(root, 'new/folder/web.log'), '');
    await fresh.write('x\n');
    expect(existsSync(join(root, 'new/folder/web.log'))).toBe(true);
  });
});
