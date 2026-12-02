// The two streams a transfer is: items of this Mac as one tar stream into a script on the host
// (`placeScript`), and a file (`catScript`) or folder (`tarScript`) of the host back. The host
// side is any process: ssh in the app, a local sh on This Mac and in the tests.
//
// A `TransferJob` streams one process's stdout into a file or another process's stdin, counting
// the bytes, so a transfer of any size never sits in memory and can show its progress.

import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Result } from '../core/cli';
import { sessionWasRefused } from '../core/command-result';
import { lastPathComponent } from '../core/ns-path';
import { lines, trimWhitespace } from '../core/text';
import { stopGroup } from './process';

/** A process to start. */
export interface Spawn { file: string; args: readonly string[]; env: Record<string, string> }

export type Sink = { kind: 'file'; path: string } | { kind: 'process'; spawn: Spawn };

export interface Outcome {
  ok: boolean;
  /** The sink process's stdout (where pasted files landed). */
  output: string;
  /** What went wrong: the last line of stderr, or why. */
  error: string;
  /** Both processes' stderr, whole. */
  stderr: string;
}

export type Progress = (bytes: number) => void;
const progressEveryMs = 100;

export class TransferJob {
  private running: ChildProcess[] = [];
  private stopped = false;
  private wasRefused = false;

  get cancelled(): boolean { return this.stopped; }
  /** sshd turned its ssh session away (MaxSessions): nothing was moved. */
  get refused(): boolean { return this.wasRefused; }

  cancel(): void {
    this.stopped = true;
    for (const p of this.running) stopGroup(p);
  }

  // `cancel` can come at any await; a method keeps TypeScript from taking the field as fixed.
  private stoppedNow(): boolean { return this.stopped; }

  async run(source: Spawn, sink: Sink, progress: Progress): Promise<Outcome> {
    if (this.stopped) return { ok: false, output: '', error: 'Cancelled', stderr: '' };
    let sinkProc: ChildProcessWithoutNullStreams | null = null;
    let writer: Writable;
    try {
      if (sink.kind === 'process') {
        sinkProc = launch(sink.spawn);
        writer = sinkProc.stdin;
      } else {
        writer = createWriteStream(sink.path, { flags: 'r+' });
      }
    } catch (e) {
      return { ok: false, output: '', error: String(e), stderr: '' };
    }
    let src: ChildProcessWithoutNullStreams;
    try {
      src = launch(source);
    } catch (e) {
      if (sinkProc !== null) stopGroup(sinkProc);
      writer.destroy();
      return { ok: false, output: '', error: String(e), stderr: '' };
    }
    src.stdin.end();
    this.running = sinkProc === null ? [src] : [src, sinkProc];

    const srcDone = finished(src, false), sinkDone = sinkProc === null ? null : finished(sinkProc, true);
    let total = 0, last = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, next) {
        total += chunk.length;
        const now = Date.now();
        if (now - last > progressEveryMs) { progress(total); last = now; }
        next(null, chunk);
      },
    });
    let writeFailed = false;
    try {
      await pipeline(src.stdout, counter, writer);
    } catch {
      if (!this.stoppedNow()) writeFailed = true;
      stopGroup(src);
      if (sinkProc !== null) stopGroup(sinkProc);
    }
    progress(total);
    const [s, k] = await Promise.all([srcDone, sinkDone]);
    this.running = [];
    // On lines of their own: a source stopped mid-line would run into the host's message.
    const stderr = [s.err, k?.err ?? ''].filter((e) => e !== '').join('\n');
    if (sessionWasRefused(stderr)) this.wasRefused = true;
    const cancelled = this.stoppedNow();
    const ok = !cancelled && !writeFailed && s.status === 0 && (k === null || k.status === 0);
    const lastLine = lines(stderr).map(trimWhitespace).filter((l) => l !== '').at(-1);
    const error = cancelled ? 'Cancelled'
      : this.wasRefused ? 'the host allows no more ssh sessions on this connection (MaxSessions)'
      : lastLine ?? (writeFailed ? "Couldn't write the data" : `exit status ${String(s.status ?? k?.status ?? -1)}`);
    return { ok, output: k?.out ?? '', error: ok ? '' : error, stderr };
  }
}

function launch(s: Spawn): ChildProcessWithoutNullStreams {
  const p = spawn(s.file, [...s.args], { env: s.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdin.on('error', () => undefined);
  return p;
}

/** Waits for a process to end, with its stderr and, for a sink, its stdout (a source's goes into the pipeline). */
function finished(p: ChildProcessWithoutNullStreams, readStdout: boolean): Promise<{ status: number | null; out: string; err: string }> {
  const out: Buffer[] = [], err: Buffer[] = [];
  p.stderr.on('data', (b: Buffer) => err.push(b));
  if (readStdout) p.stdout.on('data', (b: Buffer) => out.push(b));
  const text = (b: Buffer[]) => Buffer.concat(b).toString('utf8');
  return new Promise((resolve) => {
    let status: number | null = null;
    p.once('error', () => { resolve({ status: null, out: '', err: text(err) }); });
    p.once('exit', (code) => { status = code; });
    p.once('close', () => { resolve({ status, out: text(out), err: text(err) }); });
  });
}

/** Something to paste: a file or folder of this Mac, or bytes for a new file (a picture). */
export type PasteItem = { kind: 'file'; path: string } | { kind: 'data'; data: Uint8Array; name: string };

export const itemName = (i: PasteItem): string => (i.kind === 'file' ? lastPathComponent(i.path) : i.name);

/** Bytes the items take on this Mac, folders counted file by file (links not followed), for the paste's question and progress. */
export async function localSize(items: readonly PasteItem[]): Promise<number> {
  const size = async (path: string): Promise<number> => {
    const s = await lstat(path).catch(() => null);
    if (s === null) return 0;
    if (s.isFile()) return s.size;
    if (!s.isDirectory()) return 0;
    const names = await readdir(path).catch(() => [] as string[]);
    let total = 0;
    for (const n of names) total += await size(join(path, n));
    return total;
  };
  let total = 0;
  for (const i of items) total += i.kind === 'data' ? i.data.byteLength : await size(i.path);
  return total;
}

/**
 * Sends `items` into `sink`, a process running `placeScript`, as "0/NAME", "1/NAME", …; gives
 * the paths they got there. The items are staged as links in `temp` so tar names them right.
 */
export async function sendItems(items: readonly PasteItem[], sink: Spawn, job: TransferJob, progress: Progress,
  o: { temp: string; env: Record<string, string> }): Promise<Result<string[]>> {
  const stage = join(o.temp, `TesseraSend-${randomUUID()}`);
  try {
    const names: string[] = [];
    for (const [i, item] of items.entries()) {
      const name = itemName(item);
      try {
        await mkdir(join(stage, String(i)), { recursive: true });
        const entry = join(stage, String(i), name);
        // A link to nothing would arrive as one (tar -H keeps a broken link as it is).
        if (item.kind === 'file') { await stat(item.path); await symlink(item.path, entry); }
        else await writeFile(entry, item.data);
      } catch (e) {
        return { ok: false, message: `Couldn't prepare ${name}: ${e instanceof Error ? e.message : String(e)}` };
      }
      names.push(`${String(i)}/${name}`);
    }
    // -H follows the links named here (the items), not links inside folders.
    const tar: Spawn = {
      file: '/usr/bin/tar', args: ['-c', '-f', '-', '-H', '--no-mac-metadata', '--no-xattrs', '-C', stage, ...names],
      env: { ...o.env, COPYFILE_DISABLE: '1' },
    };
    const out = await job.run(tar, { kind: 'process', spawn: sink }, progress);
    if (!out.ok) return { ok: false, message: out.error };
    const paths = lines(out.output).filter((l) => l !== '');
    return paths.length === 0 ? { ok: false, message: 'Nothing arrived' } : { ok: true, value: paths };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/**
 * Writes what `source` sends to `destination`, which must not exist: a file's bytes, or a
 * folder as tar whose one entry is `name`. Gives what went wrong, or null.
 */
export async function fetchInto(source: Spawn, isDirectory: boolean, name: string, destination: string, job: TransferJob,
  progress: Progress, env: Record<string, string>): Promise<string | null> {
  if (!isDirectory) {
    try { await (await open(destination, 'wx')).close(); } catch { return `Couldn't create ${lastPathComponent(destination)}`; }
    const out = await job.run(source, { kind: 'file', path: destination }, progress);
    if (!out.ok) { await rm(destination, { force: true }); return out.error; }
    return null;
  }
  const stage = join(dirname(destination), `.tessera-${randomUUID()}`);
  try {
    await mkdir(stage, { recursive: true });
    // tar stops reading at the archive's end. What comes after it (GNU tar pads to a whole
    // record) is read too: writing it to a tar that has gone would fail a fetch that worked.
    const untar: Spawn = { file: '/bin/sh', args: ['-c', '/usr/bin/tar -x -f - -C "$1" || exit; cat >/dev/null', 'sh', stage], env };
    const out = await job.run(source, { kind: 'process', spawn: untar }, progress);
    if (!out.ok) return out.error;
    await rename(join(stage, name), destination);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
