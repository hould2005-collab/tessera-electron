// The Claude Code installed on this Mac (`npm run check:agents`), where the everyday tests have
// a script named `claude` that sends OSC 9. The app draws no Claude Code conversation: it watches
// Claude Code in panes, so what it relies on is what Claude Code says of itself there (its name,
// its title, OSC 7501 and OSC 9; docs/ARCHITECTURE.md). Its model is the stand-in
// (test/support/fake-messages.mjs, at ANTHROPIC_BASE_URL with a key of no account), so no
// sign-in is needed and no model is called; its config is the test HOME's, never ~/.claude.
// What runs this check may itself have Anthropic credentials in its environment (the Claude
// app gives its sessions theirs): every ANTHROPIC_ and CLAUDE variable is dropped, and each case
// checks that the claude it started has only the four this file sets, and that each request
// the stand-in got came with this file's key.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn as ptySpawn } from 'node-pty';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agentIn, agentInTitle, parsePanes, topicInTitle } from '../../src/core/agents';
import { holdAgentOf, paneAttention } from '../../src/core/hold-agents';
import { thisMac, type ThisMac } from '../thismac/harness';
import { agentEnv, endAll, installed, leftAfter, named, pause, realBin, standIn, startedIn, until, writeZshrc } from './installed';
import { holdSession, zellijSession } from './panes';

const claude = installed('claude');
const say = (what: string, lines: readonly string[]) => { console.log(`[claude ${claude.version ?? ''}] ${what}${lines.length === 0 ? ': none' : `:\n  ${lines.join('\n  ')}`}`); };

const asks = '\u001b]7501;?';
const da1 = '\u001b[c';
/** The OSC sequences in `out`: number, body, and how it ended. */
// eslint-disable-next-line no-control-regex -- escape sequences are what is read.
const oscs = (out: string) => [...out.matchAll(/\u001b\](\d+);([^\u0007\u001b]*)(\u0007|\u001b\\)/g)]
  .map((m) => ({ n: Number(m[1]), body: m[2] ?? '', end: m[3] === '\u0007' ? 'BEL' : 'ST' }));
/** Its OSC 7501 reports, read: "state=blocked:app=claude-code:kind=permission:msg=<base64>". */
const reports = (out: string) => oscs(out).filter((o) => o.n === 7501 && o.body !== '?').map((o) => {
  const kv = Object.fromEntries(o.body.split(':').map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
  return { state: kv.state ?? '', app: kv.app ?? '', kind: kv.kind ?? '', msg: kv.msg === undefined ? '' : Buffer.from(kv.msg, 'base64').toString('utf8') };
});
/** What is on screen, roughly: the text without its escapes (a cursor move as a space). */
// eslint-disable-next-line no-control-regex -- escape sequences are what is taken out.
const text = (out: string) => out.replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g, '').replace(/\u001b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ').replace(/\s+/g, ' ');

describe.skipIf(claude.path === null)(named(claude, 'Claude Code'), () => {
  let mac: ThisMac;
  let env: Record<string, string>;
  let work: string;
  let model: { port: number; stop: () => void } | undefined;
  /** The ANTHROPIC_ and CLAUDE variables this file gives Claude Code, as `NAME=value`: no others. */
  let given: string[] = [];
  /** Each claude this file started and that still runs has those and no others. */
  const onlyGiven = (running: number) => {
    const started = startedIn(mac.home, 'claude');
    expect(started.map((c) => c.pid)).toHaveLength(running);
    for (const c of started) expect(c.env.filter((e) => /^(ANTHROPIC|CLAUDE)\w*=/.test(e)).sort()).toEqual(given);
  };

  beforeAll(async () => {
    mac = await thisMac();
    const bin = realBin(mac.home, claude);
    work = join(mac.home, 'work');
    mkdirSync(work);
    writeZshrc(mac.home, bin);
    // A key of no account: the stand-in takes any, and says whether a request came with it.
    // Approved ahead, with the first run's questions answered and the folder trusted, so
    // Claude Code goes straight to its prompt.
    const key = 'sk-ant-api03-tessera-check-agents-0000000000000000';
    model = await standIn('fake-messages.mjs', join(mac.root, 'model.log'), { FAKE_MESSAGES_KEY: key });
    const config = join(mac.home, '.claude');
    mkdirSync(config, { recursive: true });
    const trusted = { hasTrustDialogAccepted: true, allowedTools: [] };
    writeFileSync(join(config, '.claude.json'), JSON.stringify({
      hasCompletedOnboarding: true, theme: 'dark', numStartups: 1,
      customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] },
      projects: { [work]: trusted, [realpathSync(work)]: trusted },
    }));
    // Every Bash command asks, whatever mode it starts in (2.1 starts in auto mode, which runs
    // what it judges safe).
    writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { ask: ['Bash'] } }));
    env = {
      ...agentEnv(mac.env, bin), TERM: 'xterm-256color',
      CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(model.port)}`, ANTHROPIC_API_KEY: key,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    };
    given = Object.entries(env).filter(([k]) => /^(ANTHROPIC|CLAUDE)/.test(k)).map(([k, v]) => `${k}=${v}`).sort();
    expect(given).toHaveLength(4);
  });
  afterAll(async () => {
    model?.stop();
    await endAll(mac.root);
    mac.stop();
  });

  /**
   * Claude Code under a terminal of the test's: DA1 answered, its `?` answered with `answer`
   * (or not at all), a prompt given as it starts. Returns all it wrote once `done(out)` holds.
   */
  const underPty = async (o: { answer: 'BEL' | 'ST' | null; prompt: string; more?: Record<string, string>; done: (out: string) => boolean; linger?: number }) => {
    const p = ptySpawn(join(mac.home, 'agents-bin/claude'), [o.prompt], { name: 'xterm-256color', cols: 120, rows: 40, cwd: work, env: { ...env, ...o.more } });
    let out = '';
    let exited = false;
    const ended = () => exited;
    p.onExit(() => { exited = true; });
    p.onData((d) => {
      out += d;
      if (o.answer !== null && d.includes(asks)) p.write(`\u001b]7501;?:states=idle,working,blocked,done,error${o.answer === 'BEL' ? '\u0007' : '\u001b\\'}`);
      if (d.includes(da1)) p.write('\u001b[?62;22c');
    });
    try {
      await until('Claude Code', () => o.done(out) || exited, 60_000);
      if (!ended()) onlyGiven(1);
      // What it says a moment after, too.
      await pause(o.linger ?? 0);
      return out;
    } finally {
      p.kill('SIGHUP');
      await until('Claude Code to end', () => exited, 10_000).catch(() => { p.kill('SIGKILL'); });
    }
  };
  const asking = (out: string) => text(out).includes('Do you want to proceed');

  let first = '';

  test('its title names it; it asks OSC 7501 ; ? with a DA1 behind it, ending in BEL', async () => {
    first = await underPty({ answer: 'BEL', prompt: 'run: touch made-bel', done: (out) => reports(out).some((r) => r.state === 'blocked') });
    const titles = oscs(first).filter((o) => o.n === 0 || o.n === 2).map((o) => o.body);
    say('its titles', [...new Set(titles)]);
    expect(titles).toContain('✳ Claude Code');
    for (const t of new Set(titles)) {
      expect(agentInTitle(t), t).toBe('claude');
      expect(topicInTitle(t, 'claude', '', ['work']), t).toBeNull();
    }
    // The terminal that doesn't know OSC 7501 answers the DA1 alone, so it knows not to report.
    expect(first).toContain(`${asks}\u0007${da1}`);
    // It asked the stand-in, with the key it was given.
    const asked = readFileSync(join(mac.root, 'model.log'), 'utf8').split('\n').filter((l) => l.startsWith('POST /v1/messages'));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((l) => !l.endsWith(' key: ours'))).toEqual([]);
  });

  test('its ? answered with BEL, as zellij and hold answer: it reports as claude-code, working, then blocked on the permission', () => {
    // Given a prompt as it starts, it is working before it would say it is idle.
    const r = reports(first);
    say('its reports', r.map((x) => JSON.stringify(x)));
    expect(r.map((x) => x.app)).toEqual(r.map(() => 'claude-code'));
    expect(agentIn('claude-code')).toBe('claude');
    expect(r.map((x) => x.state)).toEqual(expect.arrayContaining(['working', 'blocked']));
    expect(r.find((x) => x.state === 'blocked')).toMatchObject({ kind: 'permission', msg: 'approve Bash: touch made-bel' });
    // No notification: in a terminal it doesn't know, its needs-you is the report alone.
    expect(oscs(first).filter((o) => [9, 777, 99].includes(o.n))).toEqual([]);
  });

  test("its ? answered with ST, as the app's own terminals answer: it reports all the same", async () => {
    const out = await underPty({ answer: 'ST', prompt: 'run: touch made-st', done: (o) => reports(o).some((r) => r.state === 'blocked') });
    expect(reports(out).find((x) => x.state === 'blocked')).toMatchObject({ app: 'claude-code', kind: 'permission', msg: 'approve Bash: touch made-st' });
  });

  test('its ? not answered: no report, and no OSC 9 either while it asks; only its title changes', async () => {
    const out = await underPty({ answer: null, prompt: 'run: touch made-none', done: asking, linger: 3000 });
    expect(reports(out)).toEqual([]);
    expect(oscs(out).filter((o) => [9, 777, 99].includes(o.n))).toEqual([]);
    say('its titles while it worked and asked', [...new Set(oscs(out).filter((o) => o.n === 0).map((o) => o.body))]);
  });

  test("with TERM_PROGRAM=iTerm.app: OSC 9, 'Claude needs your permission', beside its report", async () => {
    const out = await underPty({ answer: 'BEL', prompt: 'run: touch made-iterm', more: { TERM_PROGRAM: 'iTerm.app' }, done: (o) => oscs(o).some((x) => x.n === 9) });
    expect(oscs(out).filter((o) => o.n === 9).map((o) => o.body)).toEqual(['Claude needs your permission']);
  });

  test('in a zellij pane, as a command and typed into a shell: Claude Code, needing you, with its question', async () => {
    const z = await zellijSession(env, work, 'zm-claude');
    try {
      z.newPane(['claude', 'run: touch made-in-zellij']);
      // As New Claude Code Tab starts it: typed into the session's shell.
      const shell = parsePanesRaw(z.panesJSON()).find((p) => p.is_plugin !== true && (p.terminal_command ?? null) === null);
      expect(shell).toBeDefined();
      z.z('--session', 'zm-claude', 'action', 'write-chars', '--pane-id', `terminal_${String(shell?.id)}`, "claude 'run: touch typed-in-zellij'\n");
      const agents = () => parsePanes('zm-claude', z.panesJSON()) ?? [];
      await until('both to need you', () => agents().filter((a) => a.state === 'needsYou').length === 2, 60_000);
      onlyGiven(2);
      const raw = parsePanesRaw(z.panesJSON()).filter((p) => p.is_plugin !== true);
      say('the panes as zellij lists them', raw.map((p) => JSON.stringify({ id: p.id, title: p.title, terminal_command: p.terminal_command, attention: p.attention, program_status: p.program_status })));
      expect(agents().map((a) => [a.agent, a.state, a.message, a.kind])).toEqual(expect.arrayContaining([
        ['claude', 'needsYou', 'approve Bash: touch made-in-zellij', 'permission'],
        ['claude', 'needsYou', 'approve Bash: touch typed-in-zellij', 'permission'],
      ]));
    } finally {
      z.kill();
    }
  });

  test('in a hold pane, hold answering its ?: Claude Code by its reports and the program in front, needing you, with its question', async () => {
    const h = holdSession(mac.root, env, work, 'claude', [join(mac.home, 'agents-bin/claude'), 'run: touch made-in-hold']);
    try {
      const attention = () => { const p = h.pane(); return p.facts === null ? null : paneAttention(p.facts, { ended: p.ended, status: null }); };
      await until('it to need you', () => attention()?.state === 'needsYou', 60_000);
      onlyGiven(1);
      const p = h.pane();
      say('the pane as hold keeps it', [JSON.stringify({ front: p.facts?.front, title: p.facts?.title, reports: p.facts?.reports, notice: p.facts?.notice })]);
      expect(p.facts?.front).toBe('claude');
      expect(p.facts === null ? null : holdAgentOf(p.facts, p)).toBe('claude');
      expect(attention()).toMatchObject({ state: 'needsYou', message: 'approve Bash: touch made-in-hold', kind: 'permission' });
    } finally {
      h.kill();
    }
  });

  test('every request the stand-in got came with the key this file gave', () => {
    const asked = readFileSync(join(mac.root, 'model.log'), 'utf8').split('\n').filter((l) => l.startsWith('POST '));
    say('requests the stand-in got', [`${String(asked.length)}, ${String(asked.filter((l) => l.endsWith(' key: ours')).length)} with its key`]);
    expect(asked.filter((l) => !l.endsWith(' key: ours'))).toEqual([]);
  });

  test('nothing of Claude Code is left running once its panes and sessions end', async () => {
    const left = await leftAfter(mac.root, 10_000);
    say('left running', left.map((l) => `${String(l.pid)} ${l.command}`));
    expect(left).toEqual([]);
  });
});

/** zellij's own JSON for the panes, for what the app's reading leaves out. */
function parsePanesRaw(json: string): { id?: number; is_plugin?: boolean; title?: string; terminal_command?: string | null; attention?: unknown; program_status?: unknown }[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v as { id?: number }[] : [];
  } catch {
    return [];
  }
}
