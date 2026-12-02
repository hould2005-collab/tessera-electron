// zellij for hosts that can't download it themselves: this Mac gets the release into the relay
// folder (core/installs.ts) and checks the zellij in it against the release's SHA-256. The
// fetch is passed in: in the app it is Electron's `net.fetch`, so the system proxy holds.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { Result } from '../core/cli';
import { summary, succeeded } from '../core/command-result';
import { releaseBase } from '../core/host-setup';
import { relayFileNames, relayFolder, releaseSum } from '../core/installs';
import { abbreviate } from '../core/session-name';
import { fetchProblem } from '../core/web-sign-in';
import { run } from './process';
import type { Fetch } from './web-sign-in';

export interface ZellijPackage {
  archive: Uint8Array;
  /** SHA-256 of the zellij binary in the archive, as the release lists it. */
  sha256: string;
}

export interface Relay {
  folder: string;
  displayFolder: string;
  fetch: Fetch;
  env: Record<string, string>;
  /** A folder to unpack in for the check. */
  temp: string;
}

/** This Mac's relay for a profile: its download cache, shown from home. */
export function macRelay(o: { caches: string; temp: string; home: string; env: Record<string, string>; fetch: Fetch }): Relay {
  const folder = relayFolder(o.caches);
  return { folder, displayFolder: abbreviate(folder, o.home), fetch: o.fetch, env: o.env, temp: o.temp };
}

/** The release archive for `target`: the kept one if it passes the check, else downloaded. */
export async function zellijPackage(r: Relay, target: string): Promise<Result<ZellijPackage>> {
  const kept = await checked(r, target);
  if (kept.ok) return kept;
  const problem = await download(r, target);
  return problem === null ? checked(r, target) : { ok: false, message: problem };
}

async function download(r: Relay, target: string): Promise<string | null> {
  const names = relayFileNames(target);
  try { await mkdir(r.folder, { recursive: true }); } catch (e) { return fetchProblem(e); }
  // The small checksum first: if GitHub can't be reached, that fails fast.
  for (const name of [names.sum, names.archive]) {
    let res: Response;
    try { res = await r.fetch(`${releaseBase}/${name}`); } catch (e) { return `couldn't download ${name} (${fetchProblem(e)})`; }
    if (res.status !== 200) return `GitHub answered ${String(res.status)} for ${name}`;
    const dest = `${r.folder}/${name}`, part = `${dest}.part`;
    try {
      await writeFile(part, Buffer.from(await res.arrayBuffer()));
      await rename(part, dest);
    } catch (e) {
      await rm(part, { force: true });
      return `couldn't download ${name} (${fetchProblem(e)})`;
    }
  }
  return null;
}

async function checked(r: Relay, target: string): Promise<Result<ZellijPackage>> {
  const names = relayFileNames(target);
  const archivePath = `${r.folder}/${names.archive}`;
  let sumText: string, archive: Buffer;
  try {
    sumText = await readFile(`${r.folder}/${names.sum}`, 'utf8');
    archive = await readFile(archivePath);
  } catch {
    return { ok: false, message: `${names.archive} isn't there yet` };
  }
  const want = releaseSum(sumText);
  if (want === null) return { ok: false, message: `${names.sum} doesn't hold a SHA-256` };
  const work = `${r.temp}/zm-zellij-${randomUUID()}`;
  try {
    await mkdir(work, { recursive: true });
    const tar = await run('/usr/bin/tar', ['-xzf', archivePath, '-C', work, 'zellij'], { env: r.env, timeoutMs: 120_000 });
    if (!succeeded(tar)) return { ok: false, message: `${names.archive} isn't a zellij archive (${summary(tar)})` };
    const got = createHash('sha256').update(await readFile(`${work}/zellij`)).digest('hex');
    if (got !== want) return { ok: false, message: `the zellij in ${names.archive} doesn't match the release's checksum` };
    return { ok: true, value: { archive: new Uint8Array(archive), sha256: want } };
  } catch (e) {
    return { ok: false, message: fetchProblem(e) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
