// M7 step 4: xterm.js fed by each holder, tried with what Tessera's terminals show. Not part of
// any check; run by hand:
//   npx playwright test -c test/spikes/playwright.config.ts m7/holders.spec.ts
// SPIKE_ONLY=tmux|hold|ssh runs one part. Results: test/spikes/m7/.results/report.json and
// screenshots beside it (not in test-results/, which every Playwright run empties).
//
// Each holder runs in a folder of its own under /tmp/zmT.* (tmux with its own socket and config,
// `hold` with its own sockets), with HOME and the XDG folders there too, so neither touches the
// user's sessions or settings. A (the app) attaches, quits, drops and comes back; R (an
// observer, attached all along) is what A should show. For tmux, tmux's own `capture-pane` is
// compared as well.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { localEnvironment } from '../../../src/core/environment';

const here = import.meta.dirname;
const OUT = process.env.SPIKE_OUT ?? join(here, '.results');
const only = process.env.SPIKE_ONLY;
// Made in the worker only: Playwright's runner loads this file too, to list its tests, and runs
// no afterAll there.
const T = process.env.TEST_WORKER_INDEX === undefined ? '/nonexistent' : mkdtempSync('/tmp/zmT.');
const report: Record<string, Record<string, unknown>> = {};
const note = (part: string, key: string, v: unknown) => { (report[part] ??= {})[key] = v; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Screen { cols: number; rows: number; alt: boolean; cursor: { x: number; y: number }; lines: string[]; attrs: string[]; length: number }
interface St { connected: boolean; replaying: boolean; replay: Record<string, unknown> | null; lastRestore: Record<string, unknown> | null; restores: number; written: number;
  /** The screen as the replay or restore alone left it. */
  atReplay: Screen | null }
interface Spike { screen(): Screen; history(n: number): string[]; modes(): Record<string, unknown>; resize(c: number, r: number): void;
  type(t: string): void; paste(t: string): void; cellAt(x: number, y: number): { x: number; y: number }; settled(ms: number): Promise<void>; st: St }
const sp = (p: Page) => ({
  screen: () => p.evaluate(() => (window as unknown as { spike: Spike }).spike.screen()),
  history: (n: number) => p.evaluate((n) => (window as unknown as { spike: Spike }).spike.history(n), n),
  modes: () => p.evaluate(() => (window as unknown as { spike: Spike }).spike.modes()),
  // Undefined until the page has made its terminal.
  st: () => p.evaluate(() => { const s = (window as unknown as { spike?: Spike }).spike?.st; return s ? { ...s } : { connected: false, replaying: true } as St; }),
  resize: (c: number, r: number) => p.evaluate(([c, r]) => { (window as unknown as { spike: Spike }).spike.resize(c, r); }, [c, r] as const),
  type: (t: string) => p.evaluate((t) => { (window as unknown as { spike: Spike }).spike.type(t); }, t),
  paste: (t: string) => p.evaluate((t) => { (window as unknown as { spike: Spike }).spike.paste(t); }, t),
  cellAt: (x: number, y: number) => p.evaluate(([x, y]) => (window as unknown as { spike: Spike }).spike.cellAt(x, y), [x, y] as const),
  settled: (ms = 400) => p.evaluate((ms) => (window as unknown as { spike: Spike }).spike.settled(ms), ms),
});

// xterm.js as zellij's web server serves it (5.5.0): no download, and what the app runs today.
function fetchXterm(): string {
  const dir = join(T, 'xterm');
  mkdirSync(dir);
  const z = join(T, 'zs');
  const conf = join(T, 'z.kdl');
  writeFileSync(conf, 'web_server_port 8197\nshow_startup_tips false\nshow_release_notes false\n');
  // Its own HOME too, and the port free first: an answer there would be someone else's.
  const env = { ...localEnvironment(process.env, home, z), HOME: home };
  if (spawnSync('curl', ['-s', '-o', '/dev/null', 'http://127.0.0.1:8197/']).status === 0) throw new Error('something answers on 8197 already');
  spawnSync('zellij', ['--config', conf, 'web', '--daemonize'], { env, stdio: 'ignore', timeout: 20_000 });
  try {
    for (let i = 0; i < 40; i++) {
      const r = spawnSync('curl', ['-sf', '-o', join(dir, 'xterm.js'), 'http://127.0.0.1:8197/assets/xterm.js']);
      if (r.status === 0) break;
      spawnSync('sleep', ['0.25']);
    }
    execFileSync('curl', ['-sf', '-o', join(dir, 'xterm.css'), 'http://127.0.0.1:8197/assets/xterm.css']);
  } finally {
    spawnSync('zellij', ['--config', conf, 'web', '--stop'], { env, stdio: 'ignore', timeout: 20_000 });
  }
  return dir;
}

function goBuild(mod: string, out: string, goos = 'darwin', goarch = 'arm64'): void {
  execFileSync('go', ['build', '-o', out, '.'], {
    cwd: join(here, mod), stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, GOPROXY: 'off', CGO_ENABLED: '0', GOOS: goos, GOARCH: goarch, GOFLAGS: '-trimpath' },
  });
}

let xterm = '';
const bin = join(T, 'bin');
const home = join(T, 'home');
// The programs' environment on this Mac: HOME and the XDG folders in the spike's folder.
const progEnv: Record<string, string> = {
  PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, LANG: 'en_US.UTF-8', SHELL: '/bin/sh', PS1: '$ ', ENV: '',
  XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
  TMPDIR: join(T, 'tmp'),
};

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
  for (const d of [bin, home, join(T, 'tmp'), join(home, 'config')]) mkdirSync(d, { recursive: true });
  goBuild('standin', join(bin, 'standin'));
  xterm = fetchXterm();
  writeFileSync(join(home, 'file.txt'), Array.from({ length: 40 }, (_, i) => `line ${String(i + 1)}: 世界 ✻ some text to edit ${'x'.repeat(i % 7)}`).join('\n') + '\n');
});

test.afterAll(() => {
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  rmSync(T, { recursive: true, force: true });
});

interface Target {
  holder: 'tmux' | 'hold';
  name: string;
  argv(observer: boolean, session?: string): string[];
  /** `hold` only: a session that keeps only `bytes` of output. */
  budget?(session: string, bytes: number): void;
  env: Record<string, string>;
  /** Types a line into the session from outside the app (no client needed). */
  start(session: string, line: string): void;
  /** tmux's own view of the screen, when there is one. */
  capture?(): { lines: string[]; cursor: { x: number; y: number } };
  /** A program's log file's lines. */
  read(file: string): string;
  bin: string;
  dir: string;
  stop(): void;
}

async function launch(t: Target, o: { observer?: boolean; cols?: number; rows?: number; swallow?: boolean; session?: string } = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const dir = mkdtempSync(join(T, 'app.'));
  const app = await electron.launch({
    args: [join(here, 'main.mjs')],
    env: { ...(process.env as Record<string, string>), SPIKE_CONFIG: JSON.stringify({
      dir, xterm, holder: t.holder, argv: t.argv(o.observer === true, o.session), env: t.env,
      cols: o.cols ?? 100, rows: o.rows ?? 30, observer: o.observer === true, swallow: o.swallow,
    }) },
  });
  const page = await app.firstWindow();
  await expect.poll(() => sp(page).st().then((s) => s.connected && !s.replaying), { timeout: 20_000 }).toBe(true);
  return { app, page };
}

// Trailing spaces aside: tmux's capture drops them, xterm.js keeps those a program wrote.
const trimEnd = (l: string[]) => { const o = l.map((x) => x.trimEnd()); while (o.length && o[o.length - 1] === '') o.pop(); return o; };
/**
 * Polls until A shows what R shows (and what tmux's capture shows); answers how long that took,
 * or, when it never did, what differed and the screens. A and R are compared on text, cursor,
 * size, which screen, and colours and styles; tmux's capture on text and cursor.
 */
interface View { lines: string[]; cursor: { x: number; y: number } }
const text = (x: View, y: View) => JSON.stringify(trimEnd(x.lines)) === JSON.stringify(trimEnd(y.lines));
const cursor = (x: View, y: View) => x.cursor.x === y.cursor.x && x.cursor.y === y.cursor.y;
const parts = (x: Screen, y: Screen) => ({ text: text(x, y), cursor: cursor(x, y), size: x.cols === y.cols && x.rows === y.rows,
  alt: x.alt === y.alt, attrs: JSON.stringify(x.attrs) === JSON.stringify(y.attrs) });
/** Two screens at one moment: the same, or what differs and from which row. */
function compare(x: Screen, y: Screen): Record<string, unknown> {
  const p = parts(x, y);
  if (Object.values(p).every(Boolean)) return { same: true };
  const row = x.lines.findIndex((l, i) => l.trimEnd() !== y.lines[i]?.trimEnd() || x.attrs[i] !== y.attrs[i]);
  return { same: false, ...p, row, x: x.lines[row], y: y.lines[row], xAttrs: x.attrs[row], yAttrs: y.attrs[row], cursors: [x.cursor, y.cursor] };
}

async function same(a: Page, r: Page, t: Target, ms = 8000): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  let last: { a: Screen; r: Screen; c?: View } | null = null;
  while (Date.now() - t0 < ms) {
    await sp(a).settled(250);
    const [sa, sr] = [await sp(a).screen(), await sp(r).screen()];
    const c = t.capture?.();
    last = { a: sa, r: sr, c };
    if (Object.values(parts(sa, sr)).every(Boolean) && (c === undefined || (text(sa, c) && cursor(sa, c)))) return { same: true, ms: Date.now() - t0 };
    await sleep(150);
  }
  if (last === null) return { same: false };
  const pr = parts(last.a, last.r);
  const rAttrs = last.r.attrs;
  const firstAttr = last.a.attrs.findIndex((x, i) => x !== rAttrs[i]);
  return { same: false, ms: Date.now() - t0, aIsR: pr, ...(last.c ? { aIsTmux: text(last.a, last.c) && cursor(last.a, last.c), rIsTmux: text(last.r, last.c) && cursor(last.r, last.c) } : {}),
    a: trimEnd(last.a.lines), r: trimEnd(last.r.lines), tmux: last.c && trimEnd(last.c.lines),
    cursor: { a: last.a.cursor, r: last.r.cursor, tmux: last.c?.cursor },
    ...(pr.attrs ? {} : { attrRow: firstAttr, attrA: last.a.attrs[firstAttr], attrR: last.r.attrs[firstAttr] }) };
}

async function waitFor(p: Page, text: string | RegExp, ms = 15_000): Promise<number> {
  const t0 = Date.now();
  await expect.poll(async () => (await sp(p).screen()).lines.join('\n'), { timeout: ms }).toMatch(text);
  return Date.now() - t0;
}

const logLines = (t: Target, f: string) => t.read(f).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);

/** The scenarios, the same for each holder and place. */
async function scenarios(part: string, t: Target, o: { nvim: boolean }): Promise<void> {
  const shot = (p: Page, name: string) => p.screenshot({ path: join(OUT, `${part}-${name}.png`) });
  let A = await launch(t);
  const R = await launch(t, { observer: true });
  const check = async (name: string, ms?: number) => {
    const s = await same(A.page, R.page, t, ms);
    note(part, name, s);
    await shot(A.page, name);
    return s;
  };
  // The stand-ins' spinners stop 5 s after the last key: after this, nothing writes.
  const quiet = async () => { await sleep(5600); await sp(R.page).settled(300); };
  /**
   * Quits A and starts it again at the size it had (or another), and notes what R received
   * meanwhile: none means A's screen came from the replay or restore alone, not a repaint.
   */
  // With `alone`, A's screen as the replay or restore left it is compared with R's just before A
  // came back (R quiet by then): no repaint by the program has helped.
  const restart = async (name: string, o: { size?: { cols: number; rows: number }; alone?: boolean } = {}) => {
    const was = await sp(A.page).screen();
    await A.app.close();
    await sleep(1000);
    await sp(R.page).settled(500);   // A's focus going out redraws a frame
    const rBefore = await sp(R.page).screen();
    const before = (await sp(R.page).st()).written;
    const t0 = Date.now();
    A = await launch(t, o.size ?? { cols: was.cols, rows: was.rows });
    const st = await sp(A.page).st();
    note(part, `${name}:reattach`, { ms: Date.now() - t0, replay: st.replay, restore: st.lastRestore, rGotMeanwhile: (await sp(R.page).st()).written - before,
      ...(o.alone === false || st.atReplay === null ? {} : { alone: compare(st.atReplay, rBefore) }) });
  };
  try {
    await waitFor(A.page, /\$/);
    await test.step('typed with the keyboard', async () => {
      await A.page.keyboard.type('echo typed-here');
      await A.page.keyboard.press('Enter');
      await waitFor(A.page, /^typed-here$/m);
      await check('keyboard');
    });

    await test.step('wide characters: does xterm.js give them the width the holder does?', async () => {
      const widths: Record<string, unknown> = {};
      for (const ch of ['世', '✻', '⏺', '🙂', 'é']) {
        await sp(A.page).type(`printf 'A${ch}B'; read x\r`);
        await sleep(400);
        const xa = (await sp(A.page).screen()).cursor.x;
        widths[ch] = { xterm: xa - 2, ...(t.capture ? { tmux: t.capture().cursor.x - 2 } : {}) };
        await sp(A.page).type('\r');
        await sleep(150);
      }
      note(part, 'widths', widths);
      await sp(A.page).type(`clear; printf '\\033[31mred\\033[0m héllo 世界 ✻ 한국어 end\\n'\r`);
      await waitFor(A.page, /한국어 end/);
      await check('wide');
    });

    await test.step('a long build log', async () => {
      const t0 = Date.now();
      await sp(A.page).type(`${t.bin}/standin log 20000\r`);
      await waitFor(A.page, /BUILD DONE 20000/, 60_000);
      note(part, 'log:shown-ms', Date.now() - t0);
      await check('log');
      const [ha, hr] = [await sp(A.page).history(300), await sp(R.page).history(300)];
      note(part, 'log:history-same', JSON.stringify(ha) === JSON.stringify(hr));
    });

    await test.step('quit and start again after the log', async () => {
      await quiet();
      await restart('log');
      await check('log-again');
      const [ha, hr, la, lr] = [await sp(A.page).history(300), await sp(R.page).history(300), (await sp(A.page).screen()).length, (await sp(R.page).screen()).length];
      note(part, 'log-again:history', { same: JSON.stringify(ha) === JSON.stringify(hr), lengthA: la, lengthR: lr,
        firstDiff: ha.findIndex((l, i) => l !== hr[i]), a: ha.slice(0, 3), r: hr.slice(0, 3) });
    });

    await test.step("an inline UI redrawn in place (Claude Code's way)", async () => {
      // Cleared without CSI 3 J (`clear`'s), which would empty xterm.js's scrollback and not
      // tmux's history (the wide step shows that once).
      await sp(A.page).type(`printf '\\033[H\\033[2J'; ${t.bin}/standin ink -log ${t.dir}/ink.log\r`);
      await waitFor(A.page, /Thinking/);
      await sp(A.page).type('hello 世界');
      await sp(A.page).type('\r');
      await waitFor(A.page, /⏺ Read the prompt/);
      await sp(A.page).paste('one\ntwo\nthree');
      await waitFor(A.page, /Pasted text \+3 lines/);
      await check('ink', 9000);
      note(part, 'ink:log', logLines(t, `${t.dir}/ink.log`).filter((l) => l.reply !== undefined || l.paste !== undefined));
      note(part, 'ink:main', await A.app.evaluate(() => (globalThis as unknown as { spike: { events: { what: string }[] } }).spike.events.filter((e) => e.what === 'colours')));
    });

    await test.step('quit, and start again', async () => {
      await quiet();
      await restart('ink');
      await check('ink-again', 1500);
    });

    await test.step('quit while it draws, and start again', async () => {
      await sp(A.page).type('x');
      await restart('ink-drawing', { alone: false });
      await check('ink-again-drawing', 9000);
    });

    await test.step('a resize', async () => {
      await sp(A.page).resize(80, 24);
      await check('ink-resized', 9000);
      note(part, 'ink:sizes', logLines(t, `${t.dir}/ink.log`).filter((l) => l.size !== undefined).map((l) => l.size));
    });

    await test.step('the connection drops, and comes back', async () => {
      await quiet();
      const before = (await sp(R.page).st()).written;
      await A.app.evaluate(() => { (globalThis as unknown as { spikeDrop(): void }).spikeDrop(); });
      await expect.poll(() => sp(A.page).st().then((s) => s.connected), { timeout: 10_000 }).toBe(false);
      await sleep(1000);
      await sp(R.page).settled(500);
      const rBefore = await sp(R.page).screen();
      await A.app.evaluate(() => { (globalThis as unknown as { spikeReconnect(): void }).spikeReconnect(); });
      await expect.poll(() => sp(A.page).st().then((s) => s.connected && !s.replaying), { timeout: 20_000 }).toBe(true);
      const at = (await sp(A.page).st()).atReplay;
      note(part, 'ink-dropped:reattach', { rGotMeanwhile: (await sp(R.page).st()).written - before, alone: at && compare(at, rBefore) });
      await check('ink-dropped', 1500);
      await sp(A.page).type('\x03');
      await waitFor(A.page, /bye/);
    });

    await test.step("an inline viewport over a scroll region (Codex's way)", async () => {
      await sp(A.page).type(`printf '\\033[H\\033[2J'; ${t.bin}/standin tui -log ${t.dir}/tui.log\r`);
      await waitFor(A.page, /Working/);
      await sp(A.page).type('first prompt');
      await sp(A.page).type('\r');
      await waitFor(A.page, /> first prompt/);
      // Enough answers that the viewport reaches the bottom and history scrolls up above it.
      for (const n of [2, 3, 4, 5, 6]) {
        await sp(A.page).type(`prompt ${String(n)}\r`);
        await waitFor(A.page, new RegExp(`> prompt ${String(n)}`));
      }
      await check('tui', 9000);
      note(part, 'tui:start', logLines(t, `${t.dir}/tui.log`).find((l) => l.start !== undefined));
      await quiet();
      await restart('tui');
      await check('tui-again', 1500);
      const [ha, hr] = [await sp(A.page).history(60), await sp(R.page).history(60)];
      // The stand-ins' lines in each whole buffer: tmux keeps no line that a scroll region short of
      // the screen pushes off the top, xterm.js does.
      const marks = async (p: Page) => {
        const all = await sp(p).history(100_000);
        return Object.fromEntries(['Stand-in agent', 'ink-style', 'tui-style', '> first prompt', '> prompt 2', '> prompt 6', '> hello', 'BUILD DONE'].map((m) => [m, all.filter((l) => l.includes(m)).length]));
      };
      note(part, 'tui-again:marks', { a: await marks(A.page), r: await marks(R.page) });
      const d = ha.findIndex((l, i) => l.trimEnd() !== hr[i]?.trimEnd());
      note(part, 'tui-again:history', { same: d < 0, from: d, a: ha.slice(Math.max(0, d - 2), d + 10), r: hr.slice(Math.max(0, d - 2), d + 10) });
      // Back at another size: the program redraws for it, and each emulator makes room its way.
      const was = await sp(A.page).screen();
      await restart('tui-other-size', { size: was.cols === 100 ? { cols: 80, rows: 24 } : { cols: 100, rows: 30 }, alone: false });
      await check('tui-other-size', 9000);
      await sp(A.page).type('\x03');
      await sleep(500);
    });

    if (o.nvim) await test.step('nvim, with the mouse', async () => {
      await sp(A.page).resize(100, 30);
      await sp(A.page).type(`printf '\\033[H\\033[2J'; nvim --clean -n ${home}/file.txt\r`);
      await waitFor(A.page, /line 1: 世界/);
      await sp(A.page).type(':set mouse=a number\r');
      await sleep(500);
      await check('nvim');
      const click = async () => {
        const at = await sp(A.page).cellAt(20, 5);
        await A.page.mouse.click(at.x, at.y);
        await sleep(500);
        return (await sp(A.page).screen()).cursor;
      };
      note(part, 'nvim:click', await click());
      await restart('nvim');
      await check('nvim-again');
      note(part, 'nvim-again:modes', await sp(A.page).modes());
      await sp(A.page).type('gg');
      await sleep(300);
      note(part, 'nvim-again:click', await click());
      await sp(A.page).resize(90, 26);
      await check('nvim-resized');
      await sp(A.page).type('\x1b:q!\r');
      await sleep(500);
      // The screen nvim was started from, kept under its alternate screen across the reattach.
      await check('nvim-quit');
    });

    await test.step('many small writes', async () => {
      await sp(A.page).type(`${t.bin}/standin progress 5000\r`);
      await waitFor(A.page, /PROGRESS DONE 5000/, 60_000);
      await check('progress');
      await quiet();
      await restart('progress');
      await check('progress-again', 1500);
    });

    if (t.budget) await test.step('the kept output trimmed: a full-screen program whose start was cut', async () => {
      t.budget?.('b', 262_144);
      let A2 = await launch(t, { session: 'b' });
      const R2 = await launch(t, { observer: true, session: 'b' });
      try {
        await waitFor(A2.page, /\$/);
        await sp(A2.page).type(`${t.bin}/standin log 5000\r`);
        await waitFor(A2.page, /BUILD DONE 5000/, 60_000);
        await sp(A2.page).type(`${t.bin}/standin alt 200\r`);
        await waitFor(A2.page, /frame 200 row 1 /);
        note(part, 'trim:live', await same(A2.page, R2.page, t));
        await A2.app.close();
        await sleep(1000);
        await sp(R2.page).settled(500);
        const rBefore = await sp(R2.page).screen();
        A2 = await launch(t, { session: 'b' });
        const st = await sp(A2.page).st();
        // Before the forced redraw: what the cut replay alone shows.
        note(part, 'trim:reattach', { replay: st.replay, alone: st.atReplay && compare(st.atReplay, rBefore) });
        note(part, 'trim:again', await same(A2.page, R2.page, t));
        await shot(A2.page, 'trim-again');
        await sp(A2.page).type('q');
        await sleep(800);
        const back = await same(A2.page, R2.page, t, 3000);
        note(part, 'trim:after-alt', { same: back.same, a: (back.a as string[] | undefined)?.slice(-6), r: (back.r as string[] | undefined)?.slice(-6) });
        await shot(A2.page, 'trim-after-alt');
      } finally {
        await A2.app.close().catch(() => undefined);
        await R2.app.close().catch(() => undefined);
      }
    });

    await test.step('without swallowing, xterm.js answers queries too', async () => {
      if (t.holder !== 'tmux') return;
      await A.app.close();
      A = await launch(t, { swallow: false });
      await sp(A.page).type(`${t.bin}/standin query ${t.dir}/q.txt da1 dsr6 osc11\r`);
      await sleep(3500);
      note(part, 'unswallowed-replies', t.read(`${t.dir}/q.txt`));
      await A.app.close();
      A = await launch(t);
      await sp(A.page).type(`${t.bin}/standin query ${t.dir}/q2.txt da1 dsr6 osc11\r`);
      await sleep(3500);
      note(part, 'swallowed-replies', t.read(`${t.dir}/q2.txt`));
    });
  } finally {
    await A.app.close().catch(() => undefined);
    await R.app.close().catch(() => undefined);
  }
}

/** A program started with no app attached, as `tessera` starts an agent in a tab: does it wait? */
async function detachedStart(part: string, t: Target): Promise<void> {
  t.start('d', `${t.bin}/standin tui -log ${t.dir}/tui-d.log`);
  await sleep(3000);
  note(part, 'detached:tui-start', logLines(t, `${t.dir}/tui-d.log`).find((l) => l.start !== undefined));
}

function tmuxTarget(): Target {
  const dir = join(T, 't');
  mkdirSync(dir);
  const sock = join(dir, 's');
  const conf = join(dir, 'c');
  writeFileSync(conf, 'set -g status off\nset -g history-limit 50000\nset -g default-terminal tmux-256color\nset -g window-size latest\n');
  const tmux = (...a: string[]) => execFileSync('tmux', ['-S', sock, '-f', conf, ...a], { env: progEnv, encoding: 'utf8' });
  tmux('new-session', '-d', '-s', 's', '-x', '100', '-y', '30', '/bin/sh');
  return {
    holder: 'tmux', name: 'tmux on this Mac', bin, dir, env: progEnv,
    argv: (obs) => ['tmux', '-S', sock, '-f', conf, '-C', 'attach', ...(obs ? ['-f', 'read-only,ignore-size'] : []), '-t', 's'],
    start: (session, line) => {
      tmux('new-session', '-d', '-s', session, '-x', '100', '-y', '30', '/bin/sh');
      tmux('send-keys', '-t', session, '-l', line);
      tmux('send-keys', '-t', session, 'Enter');
    },
    capture: () => {
      const lines = tmux('capture-pane', '-p', '-t', 's').split('\n');
      lines.pop();
      const [x, y] = tmux('display-message', '-p', '-t', 's', '#{cursor_x} #{cursor_y}').trim().split(' ').map(Number);
      return { lines: lines.map((l) => l.trimEnd()), cursor: { x: x ?? -1, y: y ?? -1 } };
    },
    read: (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } },
    stop: () => { try { tmux('kill-server'); } catch { /* gone */ } },
  };
}

function holdTarget(): Target {
  const dir = join(T, 'h');
  mkdirSync(dir);
  goBuild('hold', join(bin, 'hold'));
  const env = Object.entries(progEnv).filter(([k]) => k !== 'PATH').flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  const hold = (...a: string[]) => execFileSync(join(bin, 'hold'), a, { env: progEnv, encoding: 'utf8' });
  hold('new', '-s', join(dir, 's'), '-x', '100', '-y', '30', '-c', home, ...env, '--', '/bin/sh');
  return {
    holder: 'hold', name: 'hold on this Mac', bin, dir, env: progEnv,
    argv: (_o, session = 's') => [join(bin, 'hold'), 'attach', '-s', join(dir, session)],
    start: (session, line) => { hold('new', '-s', join(dir, session), '-x', '100', '-y', '30', '-c', home, ...env, '--', '/bin/sh', '-c', line); },
    budget: (session, bytes) => { hold('new', '-s', join(dir, session), '-b', String(bytes), '-x', '100', '-y', '30', '-c', home, ...env, '--', '/bin/sh'); },
    read: (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } },
    stop: () => {
      for (const s of ['s', 'd', 'b']) spawnSync(join(bin, 'hold'), ['kill', '-s', join(dir, s)], { stdio: 'ignore' });
    },
  };
}

// A Debian or Alpine test host as test/hosts/docker.ts starts them (that file's imports need
// Vitest), from the image check:hosts built: a throwaway key and ssh config of its own, never ~/.ssh.
interface TestHost { kind: string; alias: string; container: string; env: Record<string, string>;
  isolated: { config: string; knownHosts: string; identity: string }; exec(s: string): { status: number | null; stdout: string; stderr: string }; stop(): void }
async function startHost(kind: 'alpine' | 'debian'): Promise<TestHost> {
  const root = mkdtempSync('/tmp/zmH.');
  const key = join(root, 'key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'tessera-test', '-f', key]);
  const name = `tessera-test-${kind}-${String(process.pid)}-m7`;
  execFileSync('docker', ['run', '-d', '--rm', '--name', name, '--label', 'tessera-test', '-p', '127.0.0.1::22',
    '-e', `ZM_KEY=${readFileSync(`${key}.pub`, 'utf8').trim()}`, `tessera-test-${kind}:0.46.1`], { stdio: 'ignore' });
  let port: string | undefined;
  try {
    port = /:(\d+)\s*$/.exec(execFileSync('docker', ['port', name, '22/tcp'], { encoding: 'utf8' }).split('\n')[0] ?? '')?.[1];
  } finally {
    if (port === undefined) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  }
  const alias = `zm-test-${kind}`;
  const config = join(root, 'config');
  writeFileSync(config, `Host ${alias}\n  HostName 127.0.0.1\n  Port ${String(port)}\n  User zm\n  StrictHostKeyChecking accept-new\n`);
  const isolated = { config, knownHosts: join(root, 'known_hosts'), identity: key };
  const env = localEnvironment(process.env, homedir());
  const host: TestHost = {
    kind, alias, container: name, isolated, env,
    exec: (script) => {
      const r = spawnSync('docker', ['exec', '-u', 'zm', '-w', '/home/zm', name, 'sh', '-c', script], { encoding: 'utf8' });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    stop: () => { spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' }); rmSync(root, { recursive: true, force: true }); },
  };
  for (let i = 0; i < 40; i++) {
    const r = spawnSync('ssh', ['-F', config, '-o', `UserKnownHostsFile=${isolated.knownHosts}`, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
      '-i', key, '-o', 'IdentityAgent=none', '-o', 'ConnectTimeout=2', alias, 'true'], { env, stdio: 'ignore' });
    if (r.status === 0) return host;
    await sleep(250);
  }
  host.stop();
  throw new Error(`${name}: sshd didn't answer`);
}

function sshHoldTarget(host: TestHost): Target {
  const lin = join(T, 'linux');
  mkdirSync(lin);
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  goBuild('hold', join(lin, 'hold'), 'linux', arch);
  goBuild('standin', join(lin, 'standin'), 'linux', arch);
  // The container is a test's own, thrown away after: the binaries go in its /tmp.
  host.exec('mkdir -p /tmp/m7');
  for (const b of ['hold', 'standin']) execFileSync('docker', ['cp', join(lin, b), `${host.container}:/tmp/m7/${b}`]);
  execFileSync('docker', ['exec', host.container, 'chmod', '755', '/tmp/m7/hold', '/tmp/m7/standin']);
  const ssh = ['ssh', '-F', host.isolated.config, '-o', `UserKnownHostsFile=${host.isolated.knownHosts}`, '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes', '-i', host.isolated.identity, '-o', 'IdentityAgent=none', '-o', 'ServerAliveInterval=5', host.alias];
  // Through ssh, as the app would: the session has to outlive the ssh session that started it.
  const remote = (cmd: string) => {
    const r = spawnSync(ssh[0] ?? 'ssh', [...ssh.slice(1), cmd], { env: host.env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr}`);
    return r.stdout;
  };
  remote("/tmp/m7/hold new -s /tmp/m7/s -x 100 -y 30 -e PS1='$ ' -e HOME=/home/zm -- /bin/sh");
  return {
    holder: 'hold', name: `hold over ssh (${host.kind})`, bin: '/tmp/m7', dir: '/tmp/m7', env: host.env,
    argv: (_o, session = 's') => [...ssh, `/tmp/m7/hold attach -s /tmp/m7/${session}`],
    budget: (session, bytes) => { remote(`/tmp/m7/hold new -s /tmp/m7/${session} -b ${String(bytes)} -x 100 -y 30 -e PS1='$ ' -e HOME=/home/zm -- /bin/sh`); },
    start: (session, line) => { remote(`/tmp/m7/hold new -s /tmp/m7/${session} -x 100 -y 30 -e PS1='$ ' -- /bin/sh -c '${line}'`); },
    read: (f) => host.exec(`cat ${f}`).stdout,
    stop: () => { host.exec('for s in s d b; do /tmp/m7/hold kill -s /tmp/m7/$s; done'); },
  };
}

test.describe.configure({ mode: 'serial' });

test('tmux control mode on this Mac', async () => {
  test.skip(only !== undefined && only !== 'tmux');
  test.setTimeout(600_000);
  const t = tmuxTarget();
  try {
    await scenarios('tmux', t, { nvim: true });
    await detachedStart('tmux', t);
  } finally { t.stop(); }
});

test('hold on this Mac', async () => {
  test.skip(only !== undefined && only !== 'hold');
  test.setTimeout(600_000);
  const t = holdTarget();
  try {
    await scenarios('hold', t, { nvim: true });
    await detachedStart('hold', t);
  } finally { t.stop(); }
});

test('hold over ssh to a Docker host', async () => {
  test.skip(only !== undefined && only !== 'ssh');
  test.setTimeout(600_000);
  const host = await startHost('alpine');
  try {
    const t = sshHoldTarget(host);
    try {
      await scenarios('ssh-hold', t, { nvim: false });
      await detachedStart('ssh-hold', t);
    } finally { t.stop(); }
  } finally { host.stop(); }
});

// For a quick look at the numbers after a run.
test.afterAll(() => {
  for (const [part, r] of Object.entries(report)) {
    console.log(`\n== ${part}`);
    for (const [k, v] of Object.entries(r)) console.log(`${k}: ${JSON.stringify(v).slice(0, 400)}`);
  }
});

