// The app's side of `hold`, the holder of Tessera's own tried in M7 step 4's spike (not the app).
// Frames are a type byte, a big-endian uint32 length and the payload, both ways, through
// `hold attach` (locally, or through ssh: it only relays bytes). See hold/main.go.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

export function frame(type, payload) {
  const p = typeof payload === 'string' ? Buffer.from(payload) : Buffer.from(payload);
  const h = Buffer.allocUnsafe(5);
  h[0] = type.charCodeAt(0);
  h.writeUInt32BE(p.length, 1);
  return Buffer.concat([h, p]);
}

export const sizeBytes = (cols, rows) => { const b = Buffer.allocUnsafe(4); b.writeUInt16BE(cols, 0); b.writeUInt16BE(rows, 2); return b; };

/** Emits 'frame' (type, Buffer) and 'exit' (code). */
export class HoldClient extends EventEmitter {
  constructor(argv, env) {
    super();
    this.rest = Buffer.alloc(0);
    this.closed = false;
    this.stderr = '';
    this.proc = spawn(argv[0], argv.slice(1), { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (d) => { this.feed(d); });
    this.proc.stderr.setEncoding('utf8').on('data', (d) => { this.stderr += d; });
    // A write after the relay went is answered by 'close' below.
    this.proc.stdin.on('error', () => undefined);
    this.proc.on('close', (code) => { this.closed = true; this.emit('exit', code); });
  }

  get pid() { return this.proc.pid; }

  send(type, payload) { if (!this.closed) this.proc.stdin.write(frame(type, payload)); }
  hello(o) { this.send('H', JSON.stringify(o)); }
  input(bytes) { this.send('i', bytes); }
  resize(cols, rows) { this.send('r', sizeBytes(cols, rows)); }
  close() { this.proc.stdin.end(); }
  kill(signal = 'SIGKILL') { this.proc.kill(signal); }

  feed(d) {
    let b = this.rest.length ? Buffer.concat([this.rest, d]) : d;
    while (b.length >= 5) {
      const n = b.readUInt32BE(1);
      if (b.length < 5 + n) break;
      this.emit('frame', String.fromCharCode(b[0]), b.subarray(5, 5 + n));
      b = b.subarray(5 + n);
    }
    this.rest = Buffer.from(b);
  }
}
