// JSON-RPC 2.0 over a child's stdio, one message a line, as `codex app-server` and ACP agents
// speak it: requests with ids and their answers, notifications, and requests from the other
// side, which the owner answers.
//
// The script that starts the agent prints a marker line before it `exec`s it, so whatever a
// login shell prints first never reaches the parser. A line longer than `maxLine` ends the
// connection rather than growing without bound. A request still waiting when the connection
// ends fails; one answered after it gave up is logged.

import type { Readable, Writable } from 'node:stream';
import { asInt, asObject, asString, isObject } from '../core/json';

export interface RpcError { code: number; message: string; data?: unknown }
export type RpcAnswer = { ok: true; result: unknown } | { ok: false; error: RpcError };

/** The most bytes in one message. */
export const maxLine = 16 * 1024 * 1024;

/** JSON-RPC's own codes. */
export const rpcCodes = { invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603, connectionClosed: -32099, timedOut: -32098 } as const;

export interface JsonRpcOptions {
  /** Lines before this one are not the agent's: they are passed to `log` and dropped. */
  marker?: string;
  maxLine?: number;
  log?: (line: string) => void;
  /**
   * Its streams ending or failing don't close it: `onEnding` is told, and the owner closes it
   * once it knows more (a process's output ends before its exit says why).
   */
  ownerCloses?: boolean;
}

interface Pending { method: string; resolve: (a: RpcAnswer) => void; timer: NodeJS.Timeout | null }

export class JsonRpcConnection {
  /** A notification from the other side. */
  onNotification: (method: string, params: unknown) => void = () => undefined;
  /** A request from the other side: answer it with `respond` or `respondError`. */
  onRequest: (id: string | number, method: string, params: unknown) => void = () => undefined;
  /** The connection ended, with why. */
  onClose: (why: string) => void = () => undefined;
  /** With `ownerCloses`: a stream ended or failed, so the owner should close it soon. */
  onEnding: (why: string) => void = () => undefined;

  private readonly pending = new Map<number, Pending>();
  /** Requests given up on, by id, with their method: an answer may still come. */
  private readonly gaveUp = new Map<number, string>();
  private nextId = 1;
  private chunks: Buffer[] = [];
  private buffered = 0;
  private readyFor: string | undefined;
  private readyResolve: (ok: boolean) => void = () => undefined;
  private closedWhy: string | null = null;
  private readonly limit: number;
  /** Resolves true once the marker is seen (at once without one), false if it closes first. */
  readonly ready: Promise<boolean>;
  /** The marker line's own text after the marker, such as the path of what it started. */
  readyText = '';

  constructor(private readonly input: Readable, private readonly output: Writable, private readonly o: JsonRpcOptions = {}) {
    this.limit = o.maxLine ?? maxLine;
    this.readyFor = o.marker;
    this.ready = new Promise((resolve) => { this.readyResolve = resolve; });
    if (this.readyFor === undefined) this.readyResolve(true);
    input.on('data', (b: Buffer) => { this.received(b); });
    input.on('end', () => { this.ended('it closed its output'); });
    input.on('error', (e) => { this.ended(`reading it failed: ${e.message}`); });
    output.on('error', (e) => { this.ended(`writing to it failed: ${e.message}`); });
  }

  get closed(): boolean { return this.closedWhy !== null; }
  get why(): string | null { return this.closedWhy; }

  request(method: string, params: unknown, timeoutMs?: number): Promise<RpcAnswer> {
    if (this.closedWhy !== null) return Promise.resolve({ ok: false, error: { code: rpcCodes.connectionClosed, message: this.closedWhy } });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = timeoutMs === undefined ? null : setTimeout(() => {
        this.pending.delete(id);
        this.gaveUp.set(id, method);
        resolve({ ok: false, error: { code: rpcCodes.timedOut, message: `${method} had no answer in ${String(Math.round(timeoutMs / 1000))} s` } });
      }, timeoutMs);
      timer?.unref();
      this.pending.set(id, { method, resolve, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    this.write(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params });
  }

  respond(id: string | number, result: unknown): void {
    this.write({ jsonrpc: '2.0', id, result });
  }

  respondError(id: string | number, code: number, message: string): void {
    this.write({ jsonrpc: '2.0', id, error: { code, message } });
  }

  /** Ends the connection: what waits fails with `why`. Doesn't stop the process. */
  close(why: string): void {
    if (this.closedWhy !== null) return;
    this.closedWhy = why;
    this.chunks = [];
    this.buffered = 0;
    this.readyResolve(false);
    for (const p of this.pending.values()) {
      if (p.timer !== null) clearTimeout(p.timer);
      p.resolve({ ok: false, error: { code: rpcCodes.connectionClosed, message: why } });
    }
    this.pending.clear();
    this.gaveUp.clear();
    this.onClose(why);
  }

  private ended(why: string): void {
    if (this.o.ownerCloses === true) {
      if (this.closedWhy === null) this.onEnding(why);
    } else this.close(why);
  }

  private write(m: unknown): void {
    if (this.closedWhy !== null) return;
    try {
      this.output.write(`${JSON.stringify(m)}\n`);
    } catch (e) {
      this.ended(`writing to it failed: ${String(e)}`);
    }
  }

  private received(b: Buffer): void {
    if (this.closedWhy !== null) return;
    let start = 0;
    for (;;) {
      const nl = b.indexOf(10, start);
      if (nl === -1) break;
      const piece = b.subarray(start, nl);
      const line = this.chunks.length === 0 ? piece : Buffer.concat([...this.chunks, piece]);
      this.chunks = [];
      this.buffered = 0;
      start = nl + 1;
      if (line.length > this.limit) { this.close(`a message was longer than ${String(this.limit)} bytes`); return; }
      this.line(line.toString('utf8').replace(/\r$/, ''));
      // Handling a line may have closed it.
      if (this.closed) return;
    }
    if (start < b.length) {
      const rest = b.subarray(start);
      this.chunks.push(rest);
      this.buffered += rest.length;
      if (this.buffered > this.limit) this.close(`a message was longer than ${String(this.limit)} bytes`);
    }
  }

  private line(text: string): void {
    if (this.readyFor !== undefined) {
      if (text === this.readyFor || text.startsWith(`${this.readyFor} `)) {
        this.readyText = text.slice(this.readyFor.length).trim();
        this.readyFor = undefined;
        this.readyResolve(true);
      } else this.o.log?.(text);
      return;
    }
    if (text.trim() === '') return;
    let m: unknown;
    try { m = JSON.parse(text); } catch { this.o.log?.(`not JSON: ${text.slice(0, 200)}`); return; }
    if (!isObject(m)) { this.o.log?.(`not a message: ${text.slice(0, 200)}`); return; }
    const method = asString(m.method);
    const id = typeof m.id === 'string' ? m.id : asInt(m.id);
    if (method !== null && id === null && m.id !== undefined && m.id !== null) {
      // A request with an id that is no id (1.5, a list): left as a notification it would wait
      // for an answer for good. Answered under the number it gave, else as JSON-RPC answers
      // what it can't read, with no id.
      this.o.log?.(`${method.slice(0, 80)} came with an id that isn't one`);
      this.write({ jsonrpc: '2.0', id: typeof m.id === 'number' && Number.isFinite(m.id) ? m.id : null, error: { code: rpcCodes.invalidRequest, message: 'the id must be a string or a whole number' } });
      return;
    }
    if (method !== null) {
      // The owner's handlers are its own code: one failing loses that message, not the connection.
      try {
        if (id !== null) this.onRequest(id, method, m.params);
        else this.onNotification(method, m.params);
      } catch (e) {
        this.o.log?.(`handling ${method} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (typeof id !== 'number') { this.o.log?.(`an answer to no request: ${text.slice(0, 200)}`); return; }
    const p = this.pending.get(id);
    if (p === undefined) {
      const late = this.gaveUp.get(id);
      this.gaveUp.delete(id);
      this.o.log?.(late === undefined ? `an answer to no request: ${text.slice(0, 200)}` : `${late} was answered after the app gave up on it`);
      return;
    }
    this.pending.delete(id);
    if (p.timer !== null) clearTimeout(p.timer);
    const error = asObject(m.error);
    if (error !== null) {
      p.resolve({ ok: false, error: { code: asInt(error.code) ?? rpcCodes.internal, message: asString(error.message) ?? 'error', data: error.data } });
    } else p.resolve({ ok: true, result: m.result });
  }
}
