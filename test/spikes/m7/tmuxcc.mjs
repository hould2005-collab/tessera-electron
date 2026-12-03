// A client of tmux's control mode (`tmux -C attach`), for M7 step 4's spike: not the app.
// Control mode is tmux's interface for a terminal that draws tmux's panes itself (iTerm2's tmux
// integration). Commands go in as lines; each reply comes back between `%begin` and `%end` (or
// `%error`), and in between tmux sends notifications, `%output %<pane> <bytes>` above all.
// Over ssh it is the same: the argv is just `ssh … tmux -C attach`.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

/** `%output`'s data: bytes below 32 and `\` come as `\ooo`; the rest, UTF-8 included, as is. */
export function unescapeOutput(b, start = 0) {
  const out = Buffer.allocUnsafe(b.length - start);
  let n = 0;
  for (let i = start; i < b.length; i++) {
    const c = b[i];
    if (c === 0x5c && i + 3 < b.length && isOctal(b[i + 1]) && isOctal(b[i + 2]) && isOctal(b[i + 3])) {
      out[n++] = ((b[i + 1] - 48) << 6) | ((b[i + 2] - 48) << 3) | (b[i + 3] - 48);
      i += 3;
    } else out[n++] = c;
  }
  return out.subarray(0, n);
}
const isOctal = (c) => c !== undefined && c >= 48 && c <= 55;

/**
 * Emits 'output' (pane id like '%0', Buffer), 'notification' (line as text), 'exit' (code).
 * `command` answers { ok, lines } with each line a Buffer, in the order sent.
 */
export class ControlClient extends EventEmitter {
  constructor(argv, env) {
    super();
    this.pending = [];
    this.block = null;
    this.blockTag = '';
    this.rest = Buffer.alloc(0);
    this.closed = false;
    this.proc = spawn(argv[0], argv.slice(1), { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (d) => { this.feed(d); });
    this.stderr = '';
    this.proc.stderr.setEncoding('utf8').on('data', (d) => { this.stderr += d; });
    // A write after the client went is answered by 'close' below.
    this.proc.stdin.on('error', () => undefined);
    this.proc.on('close', (code) => {
      this.closed = true;
      for (const p of this.pending) p.resolve([...p.blocks, { ok: false, lines: [Buffer.from('client gone')] }]);
      this.pending = [];
      this.emit('exit', code);
    });
  }

  get pid() { return this.proc.pid; }

  command(line) {
    return this.commands(line, 1).then((b) => b[0]);
  }

  /**
   * A line of `n` commands joined by ` ; `: tmux answers each in a block of its own, and stops
   * at the first that fails. `atEnd` runs as the last block ends, before any output after it.
   */
  commands(line, n, atEnd) {
    if (this.closed) return Promise.resolve([{ ok: false, lines: [Buffer.from('client gone')] }]);
    return new Promise((resolve) => {
      this.pending.push({ resolve, n, blocks: [], atEnd });
      this.proc.stdin.write(`${line}\n`);
    });
  }

  close() {
    if (this.closed) return;
    // An empty line detaches a control client.
    this.proc.stdin.end('\n');
  }

  kill(signal = 'SIGKILL') { this.proc.kill(signal); }

  feed(d) {
    let buf = this.rest.length ? Buffer.concat([this.rest, d]) : d;
    let at = 0;
    for (;;) {
      const nl = buf.indexOf(0x0a, at);
      if (nl < 0) break;
      this.line(buf.subarray(at, nl));
      at = nl + 1;
    }
    this.rest = Buffer.from(buf.subarray(at));
  }

  line(b) {
    if (this.block !== null) {
      const t = b.toString('latin1');
      // A block ends at the %end or %error with its %begin's time, number and flags: a line of
      // the reply itself (a pane's text) may start with "%end ".
      if ((t.startsWith('%end ') || t.startsWith('%error ')) && t.slice(t.indexOf(' ') + 1) === this.blockTag) {
        const ok = t.startsWith('%end ');
        const flags = Number(t.split(' ')[3]);
        const lines = this.block;
        this.block = null;
        // Flag 1: the reply to a command of this client's (the attach's own block has 0).
        if (!(flags & 1)) return;
        const p = this.pending[0];
        if (p === undefined) return;
        p.blocks.push({ ok, lines });
        if (ok && p.blocks.length < p.n) return;
        this.pending.shift();
        p.atEnd?.(p.blocks);
        p.resolve(p.blocks);
        return;
      }
      this.block.push(Buffer.from(b));
      return;
    }
    if (b[0] !== 0x25) return;   // not a notification: control mode sends nothing else
    if (b.subarray(0, 8).toString('latin1') === '%output ') {
      const sp = b.indexOf(0x20, 8);
      this.emit('output', b.subarray(8, sp).toString('latin1'), unescapeOutput(b, sp + 1));
      return;
    }
    const s = b.toString('utf8');
    if (s.startsWith('%begin ')) { this.block = []; this.blockTag = s.slice(7); return; }
    this.emit('notification', s);
    if (s.startsWith('%exit')) this.emit('tmux-exit', s);
  }
}

/** Bytes as `send-keys -H`'s hex arguments, in commands short enough for tmux's line limit. */
export function sendKeysCommands(pane, bytes, per = 512) {
  const out = [];
  for (let i = 0; i < bytes.length; i += per) {
    const hex = [...bytes.subarray(i, i + per)].map((c) => c.toString(16).padStart(2, '0')).join(' ');
    out.push(`send-keys -t ${pane} -H ${hex}`);
  }
  return out;
}

/** tmux's quoting for a command argument. */
export const tq = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
