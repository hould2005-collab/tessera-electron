// Watching a terminal pane for `tessera`: the loop that watches a pane's screen (`watch`,
// `wait --quiet`, `wait --match`), and when a wait is over. Driving one is pane-keys.ts.
//
// The loop polls `dump-screen` every 0.5 s on the host and sends a screen only when it changed.
// zellij's own `subscribe` would push changes, but only while a client is attached and drawing
// (docs/TESTING.md, M2 step 0), and a client kept attached for it would be one more for zellij
// to switch tabs in.

import { screen } from './cli';
import { shq } from './shell';
import { utf8Decode } from './utf8';

// MARK: The watch loop

/** How the loop ends: the session went (4), or the pane did (5). */
export const watchExit = { sessionGone: 4, paneGone: 5 } as const;

/**
 * Runs on the host until the pane or session goes, or its ssh session closes. Each changed
 * screen goes as "ZMS <bytes>\n" and the screen. zellij 0.46.1 writes no file for a pane that
 * isn't there, and an empty one for an empty screen.
 *
 * "ZMT" goes out each round: over ssh with no tty, a loop whose caller has gone learns it only
 * when a write fails, and on a still screen nothing else would be written.
 */
export function watchScript(z: string, session: string, pane: number, ansi: boolean): string {
  const dump = `${shq(z)} --session ${shq(session)} action dump-screen --pane-id terminal_${String(pane)}${ansi ? ' --ansi' : ''}`;
  return `d=$(mktemp -d "\${TMPDIR:-/tmp}/zm-watch.XXXXXX") || exit 3
trap 'rm -rf "$d"' EXIT
trap 'exit 1' HUP INT TERM PIPE
while :; do
  printf 'ZMT\\n' || exit 1
  rm -f "$d/n"
  ${dump} --path "$d/n" 2>"$d/e" || { cat "$d/e" >&2; exit ${String(watchExit.sessionGone)}; }
  [ -e "$d/n" ] || exit ${String(watchExit.paneGone)}
  n=$(wc -c <"$d/n" | tr -d ' ')
  if ! cmp -s "$d/n" "$d/o"; then
    printf 'ZMS %s\\n' "$n"
    cat "$d/n"
    mv "$d/n" "$d/o"
  fi
  sleep 0.5
done`;
}

/** Reads the loop's output as it comes, a chunk at a time, into whole screens. */
export class ScreenFrames {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): string[] {
    const joined = new Uint8Array(this.buf.length + chunk.length);
    joined.set(this.buf);
    joined.set(chunk, this.buf.length);
    this.buf = joined;
    const out: string[] = [];
    for (;;) {
      const nl = this.buf.indexOf(10);
      if (nl < 0) break;
      const head = utf8Decode(this.buf.subarray(0, nl));
      const m = /^ZMS (\d+)$/.exec(head);
      if (!m) { this.buf = this.buf.subarray(nl + 1); continue; }
      const size = Number(m[1]);
      if (this.buf.length < nl + 1 + size) break;
      out.push(utf8Decode(this.buf.subarray(nl + 1, nl + 1 + size)));
      this.buf = this.buf.subarray(nl + 1 + size);
    }
    return out;
  }
}

/** What `watch` prints for each screen: a line naming the pane and the time, then the screen. */
export function watchedScreen(id: string, dump: string, at: number): string {
  const d = new Date(at);
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  return `=== ${id} ${time}\n${screen(dump, null)}\n`;
}

// MARK: Waiting on the screen

export type ScreenUntil = { kind: 'quiet'; seconds: number } | { kind: 'match'; text: string };

/**
 * When `wait --quiet` or `--match` is over. It hears each screen the loop sends (the first is
 * the screen as it was when the wait began) and the time between. A line already on screen
 * when the wait begins matches.
 */
export class ScreenWait {
  private lastChange: number;
  constructor(private readonly until: ScreenUntil, start: number) { this.lastChange = start; }

  /** A screen came. For --match, the line that matched, if one does. */
  screen(dump: string, now: number): string | null {
    this.lastChange = now;
    if (this.until.kind !== 'match') return null;
    const text = this.until.text;
    return screen(dump, null).split('\n').find((l) => l.includes(text)) ?? null;
  }

  /** For --quiet: whether the screen has been still long enough. */
  quiet(now: number): boolean {
    return this.until.kind === 'quiet' && now - this.lastChange >= this.until.seconds * 1000;
  }
}
