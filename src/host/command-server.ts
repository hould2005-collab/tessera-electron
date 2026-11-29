// The app's end of `tessera`: HTTP over unix sockets, one request per connection, in just
// enough HTTP for curl (`parseHTTP`). One listener per caller: `sockets/mac.sock` for This Mac,
// and `sockets/hosts/<via>.sock` for each ssh host, whose own socket is forwarded to it. The
// app knows who asks by the listener a request came in on, never by what it says.

import { chmod, mkdir, unlink } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { decodeForm, formBytes, httpResponse, parseHTTP, replyFailed, replyUsage, requestFromForm, streamEnd, streamHead, streamLines, streamTick, streamTickMs, type CLIReply, type CLIRequest } from '../core/cli';
import { utf8Decode } from '../core/utf8';

export interface Asked {
  /** The listener's name: "mac", or the host's via. */
  socket: string;
  request: CLIRequest;
  /** Whether the caller has gone (Ctrl-C during `wait`). */
  gone(): boolean;
  /** Whether its socket is closing: the host was removed, or Tessera is quitting. */
  closing(): boolean;
}

export interface StreamOut {
  /** Sends text as lines of the answer, once the caller has taken what was sent before. */
  write(text: string): Promise<void>;
}

/**
 * An answer printed as it comes (`watch`): what `stream` writes, then how it ended, the script's
 * exit status and a line for stderr. See `streamHead` in core/cli.ts.
 */
export interface CLIStream { stream(out: StreamOut): Promise<{ status: number; message: string }> }

export type Answer = CLIReply | CLIStream;
export const isStream = (a: Answer): a is CLIStream => 'stream' in a;

export type Handler = (a: Asked) => Promise<Answer>;

export interface ServerOptions {
  /** A request must arrive whole within this long. */
  readTimeoutMs?: number;
  /** Requests answered at once per socket; more are turned away. */
  maxConcurrent?: number;
  log?: (line: string) => void;
}

export const tooMany = 'Too many tessera commands at once from here; try again when one has finished.';

const failed = (e: unknown) => `Tessera failed: ${e instanceof Error ? e.message : String(e)}`;

interface Listener { server: Server; path: string; active: number; closing: boolean; open: Set<Socket> }

/** How long requests under way get to answer once their socket closes. */
const closeGraceMs = 2000;

export class CommandServer {
  private readonly servers = new Map<string, Listener>();
  private readonly readTimeoutMs: number;
  private readonly maxConcurrent: number;

  constructor(private readonly handler: Handler, o: ServerOptions = {}) {
    this.readTimeoutMs = o.readTimeoutMs ?? 15_000;
    this.maxConcurrent = o.maxConcurrent ?? 8;
    this.log = o.log ?? (() => undefined);
  }

  private readonly log: (line: string) => void;

  listening(name: string): boolean { return this.servers.has(name); }

  /**
   * Listens on `path` (its folder 0700, the socket 0600) for the caller `name`. A socket left
   * by a run that didn't quit cleanly is taken over. Answers a problem, or null.
   */
  async listen(name: string, path: string): Promise<string | null> {
    if (this.servers.has(name)) return null;
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await chmod(dirname(path), 0o700);
      await unlink(path).catch(() => undefined);
      const entry: Listener = { server: createServer((c) => { this.serve(name, c, entry); }), path, active: 0, closing: false, open: new Set() };
      await new Promise<void>((resolve, reject) => {
        entry.server.once('error', reject);
        entry.server.listen(path, () => { entry.server.off('error', reject); resolve(); });
      });
      await chmod(path, 0o600);
      this.servers.set(name, entry);
      this.log(`listening on ${path}`);
      return null;
    } catch (e) {
      const message = `Couldn't open ${path} (${e instanceof Error ? e.message : String(e)}).`;
      this.log(message);
      return message;
    }
  }

  /**
   * Stops listening for a caller and removes its socket. Requests under way are told
   * (`closing`), so a `wait` ends, and get a moment to answer before they are cut off.
   */
  async close(name: string): Promise<void> {
    const e = this.servers.get(name);
    if (e === undefined) return;
    this.servers.delete(name);
    e.closing = true;
    const closed = new Promise<void>((r) => { e.server.close(() => { r(); }); });
    await unlink(e.path).catch(() => undefined);
    const cut = setTimeout(() => { for (const c of e.open) c.destroy(); }, closeGraceMs);
    await closed;
    clearTimeout(cut);
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.servers.keys()].map((n) => this.close(n)));
  }

  private serve(name: string, c: Socket, entry: Listener): void {
    let data = new Uint8Array(0);
    let done = false;
    let gone = false;
    entry.open.add(c);
    c.on('close', () => { gone = true; entry.open.delete(c); });
    c.on('end', () => { gone = true; });
    c.on('error', () => { gone = true; });
    c.setTimeout(this.readTimeoutMs, () => { if (!done) c.destroy(); });
    c.on('data', (chunk: Buffer) => {
      if (done) return;
      const next = new Uint8Array(data.length + chunk.length);
      next.set(data);
      next.set(chunk, data.length);
      data = next;
      const parsed = parseHTTP(data);
      if (parsed.kind === 'incomplete') return;
      done = true;
      c.setTimeout(0);
      if (parsed.kind === 'bad') { this.answer(c, replyUsage(parsed.message)); return; }
      if (entry.active >= this.maxConcurrent) { this.answer(c, replyFailed(tooMany)); return; }
      const body = utf8Decode(parsed.request.body);
      const request = { ...requestFromForm(decodeForm(body)), stdinBytes: formBytes(body, 'stdin') };
      entry.active += 1;
      this.handler({ socket: name, request, gone: () => gone, closing: () => entry.closing })
        .catch((e: unknown): Answer => replyFailed(failed(e)))
        .then(async (r) => { if (isStream(r)) await this.streamTo(c, r); else this.answer(c, r); })
        .finally(() => { entry.active -= 1; })
        .catch(() => undefined);
    });
  }

  private answer(c: Socket, r: CLIReply): void {
    if (c.destroyed) return;
    c.end(httpResponse(r));
  }

  private async streamTo(c: Socket, s: CLIStream): Promise<void> {
    const send = (data: string | Uint8Array) => new Promise<void>((resolve) => {
      if (c.destroyed || c.writableEnded) { resolve(); return; }
      if (c.write(data)) { resolve(); return; }
      const done = () => { c.off('drain', done); c.off('close', done); resolve(); };
      c.on('drain', done);
      c.on('close', done);
    });
    await send(streamHead);
    // Only when nothing waits to go: a caller that stopped reading isn't sent more.
    const tick = setInterval(() => { if (!c.writableNeedDrain) void send(streamTick); }, streamTickMs);
    let end: { status: number; message: string };
    try {
      end = await s.stream({ write: (text) => send(streamLines(text)) });
    } catch (e) {
      end = { status: 1, message: failed(e) };
    } finally {
      clearInterval(tick);
    }
    if (!c.destroyed && !c.writableEnded) c.end(streamEnd(end.status, end.message));
  }
}
