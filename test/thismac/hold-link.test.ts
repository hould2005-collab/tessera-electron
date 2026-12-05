// hold's link on This Mac (M7 step 5, commit 4), in the test profile's own HOME, with the real
// binary: what is typed reaches a session's program and its output comes back; the app's verbs
// write with no terminal showing the pane; the link killed, the app starts it again and the
// pane is replayed; and a server that pings often keeps the app, since the app answers.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { holdFolder, holdPath } from '../../src/core/hold-scripts';
import { asObject, asString, parseJSON } from '../../src/core/json';
import { nameForDisplayPath } from '../../src/core/session-name';
import { utf8Encode } from '../../src/core/utf8';
import { maxWrite } from '../../src/core/hold-frames';
import { behindLimit } from '../../src/core/pane-feed';
import { hostKit, isState, terminal, type Kit } from '../support/host-kit';
import { thisMac, type ThisMac } from './harness';

describe("hold's link on This Mac", () => {
  let mac: ThisMac, kit: Kit;
  const bin = () => join(mac.home, holdPath(mac.side)), sockets = () => join(mac.home, holdFolder(mac.side));
  const sh = (script: string) => {
    const r = spawnSync('/bin/sh', ['-c', script], { env: mac.env, encoding: 'utf8', timeout: 30_000 });
    return { ok: r.status === 0, out: r.stdout };
  };
  const listed = () => sh(`"${bin()}" list -d "${sockets()}"`).out.split('\n').filter((l) => l !== '').map((l) => asObject(parseJSON(l)) ?? {});
  /** The link's processes: the test's own, told by its socket folder. */
  const links = () => spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
    .filter((l) => l.includes(`link -d ${sockets()}`)).map((l) => Number(l.trim().split(/\s+/)[0]));
  const name = nameForDisplayPath('~/link proj');
  /** A session of its own for a case, running a plain sh. */
  const fresh = async (session: string) => {
    expect(sh(`"${bin()}" new -d "${sockets()}" -n '${session}' -x 80 -y 24 -c "$HOME" -e PS1='$ ' -- /bin/sh`).ok).toBe(true);
    await kit.until(() => kit.host.status(session) === 'running', 10_000);
    return session;
  };

  beforeAll(async () => {
    mac = await thisMac();
    kit = hostKit({ kind: 'local', profile: mac.profile, env: mac.env, hold: true, pollMs: 500 });
    kit.host.connect();
    await kit.until(() => isState(kit.host, 'ready'), 60_000);
    await kit.until(() => kit.host.holdState?.state !== 'unknown', 60_000);
    // A plain sh, so no rc file or first-run question of the person's shell is in the output.
    expect(sh('mkdir -p "$HOME/link proj"').ok).toBe(true);
    expect(sh(`cd "$HOME/link proj" && "${bin()}" new -d "${sockets()}" -n '${name}' -x 80 -y 24 -c "$PWD" -e PS1='$ ' -- /bin/sh`).ok).toBe(true);
    await kit.until(() => kit.host.status(name) === 'running', 10_000);
  });
  afterAll(async () => {
    if (existsSync(bin())) for (const s of listed()) sh(`"${bin()}" kill -d "${sockets()}" -n '${(asString(s.name) ?? '').replaceAll("'", `'\\''`)}'`);
    await kit.host.stop();
    expect(links()).toEqual([]);
    mac.stop();
  });

  test('the link is one local process, up once hold is ready', async () => {
    await kit.until(() => kit.host.holdLinkUp, 10_000);
    expect(links().length).toBe(1);
  });

  test("the app's verbs write to a pane no terminal shows", async () => {
    expect(await kit.host.send(name, 1, 'echo sent$((40+2))', true)).toBeNull();
    expect(await kit.host.typeText(name, 1, 'echo typed$((1')).toBeNull();
    expect(await kit.host.keys(name, 1, ['+', '1', ')', ')', 'Enter'])).toBeNull();
    expect(await kit.host.writeBytes(name, 1, utf8Encode('echo bytes$((2+1))\r'))).toBeNull();
    expect(await kit.host.send(name, 9, 'x', true)).toBe(`${name} has no pane 9.`);
    expect(await kit.host.send('nothing here', 1, 'x', true)).not.toBeNull();
  });

  test('a terminal gets the replay, then what it types comes back as output', async () => {
    const t = terminal(kit, name);
    t.handle.ready(100, 30);
    await kit.until(() => t.live, 10_000);
    expect([...new Set(t.events)]).toEqual(['replay', 'driver', 'size', 'output', 'live']);
    const told = t.events.length;
    // What the verbs wrote before any terminal was there is in the replay.
    for (const said of ['sent42', 'typed2', 'bytes3']) expect(t.text).toContain(said);
    t.type('echo round$((6*7)); stty size\r');
    await kit.until(() => t.text.includes('round42') && t.text.includes('30 100'), 10_000);
    t.handle.resize(90, 20);
    t.type('stty size\r');
    await kit.until(() => t.text.includes('20 90'), 10_000);
    // The verbs go through the terminal that shows the pane, and it stays the pane's driver.
    expect(await kit.host.send(name, 1, 'echo again$((2+2))', true)).toBeNull();
    await kit.until(() => t.text.includes('again4'), 10_000);
    expect(t.events.slice(told)).not.toContain('driver');
    t.handle.stop();
  });

  test('the link killed: the app starts it again, and the pane is replayed', async () => {
    const t = terminal(kit, name);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    t.type('echo before$((1+1))\r');
    await kit.until(() => t.text.includes('before2'), 10_000);
    const [pid] = links();
    expect(pid).toBeGreaterThan(0);
    process.kill(pid ?? 0);
    await kit.until(() => t.waits === 1, 10_000);
    await kit.until(() => t.live && kit.host.holdLinkUp, 20_000);
    expect(links().length).toBe(1);
    expect(links()[0]).not.toBe(pid);
    expect(t.events.slice(t.events.lastIndexOf('replay'))).toContain('live');
    expect(t.text).toContain('before2');
    t.type('echo after$((2+3))\r');
    await kit.until(() => t.text.includes('after5'), 10_000);
    t.handle.stop();
  });

  test('a server that pings every 300 ms keeps the app: its pings are answered', async () => {
    const quick = 'quick pings';
    expect(sh(`"${bin()}" new -d "${sockets()}" -n '${quick}' -x 80 -y 24 -c "$HOME" -k 300 -e PS1='$ ' -- /bin/sh`).ok).toBe(true);
    await kit.until(() => kit.host.status(quick) === 'running', 10_000);
    const t = terminal(kit, quick);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    // Eight pings' worth: a client silent for two is dropped.
    await new Promise((r) => setTimeout(r, 2500));
    t.type('echo still$((5+5))\r');
    await kit.until(() => t.text.includes('still10'), 10_000);
    expect([t.waits, t.events.filter((e) => e === 'replay').length]).toEqual([0, 1]);
    t.handle.stop();
    expect(await kit.host.killSession(quick)).toBeNull();
  });

  test('a terminal that draws nothing is sent little more than the limit, and is replayed once it has drawn', async () => {
    const slow = terminal(kit, name, { draws: false });
    slow.handle.ready(80, 24);
    await kit.until(() => slow.live, 10_000);
    const replayed = slow.sent;
    const t = terminal(kit, name);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    // Twelve megabytes and then a word: far more than a terminal may be behind.
    t.type("head -c 12000000 /dev/zero | tr '\\0' x; echo; echo flood$((1+1))\r");
    await kit.until(() => t.text.includes('flood2'), 60_000);
    // The one that draws got it all. The other was cut off soon after the limit, and has no
    // replay yet: one comes when it has drawn what it was sent.
    await new Promise((r) => setTimeout(r, 300));
    expect(slow.sent - replayed).toBeGreaterThan(behindLimit);
    expect(slow.sent - replayed).toBeLessThan(behindLimit + (4 << 20));
    expect(slow.events.filter((e) => e === 'replay').length).toBe(1);
    expect(slow.text).not.toContain('flood2');
    slow.drawAll();
    await kit.until(() => slow.events.filter((e) => e === 'replay').length === 2 && slow.live, 20_000);
    expect(slow.text).toContain('flood2');
    // It can type again, and takes the pane with the key.
    slow.drawAll();
    slow.type('echo back$((2+2))\r');
    await kit.until(() => slow.text.includes('back4') && t.text.includes('back4'), 10_000);
    slow.handle.stop();
    t.handle.stop();
  });

  test('one write of the most a write may be arrives whole; a longer one is refused, and nothing of it is written', async () => {
    const big = await fresh('big write');
    const t = terminal(kit, big);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    // No line editing in the way: the program reads exactly that many bytes, and says how many
    // it got. Not before it says it is there: a tty still editing lines drops a line that long.
    t.type('stty -icanon -echo; echo go$((1+1)); head -c ' + String(maxWrite) + ' > "$HOME/got"; stty sane; echo got$(($(wc -c < "$HOME/got")))\r');
    await kit.until(() => t.text.includes('go2'), 10_000);
    expect(await kit.host.writeBytes(big, 1, new Uint8Array(maxWrite + (512 << 10)).fill(0x62))).toBe('That is too long to write at once: 768 KB is the most.');
    expect(await kit.host.writeBytes(big, 1, new Uint8Array(maxWrite).fill(0x61))).toBeNull();
    await kit.until(() => t.text.includes(`got${String(maxWrite)}`), 30_000);
    expect(sh('tr -d a < "$HOME/got" | wc -c').out.trim()).toBe('0');
    // From a terminal, a paste that long is refused whole too, and the terminal is told.
    t.handle.input(new Uint8Array(maxWrite + 1).fill(0x63));
    expect(t.refused).toEqual(['Too long to paste at once.']);
    t.handle.stop();
    expect(await kit.host.killSession(big)).toBeNull();
  }, 60_000);

  test('a flood, then the program ends, at a terminal that is behind: its last output is replayed before the end is seen', async () => {
    const flood = await fresh('flood exit');
    const slow = terminal(kit, flood, { draws: false });
    slow.handle.ready(80, 24);
    await kit.until(() => slow.live, 10_000);
    slow.type("head -c 6000000 /dev/zero | tr '\\0' x; echo; echo last$((1+1)); exit 3\r");
    // Cut off past the limit, it hears of the end on a channel that isn't attached: the replay brings the rest.
    await kit.until(() => slow.events.includes('ended'), 60_000);
    expect(slow.events.filter((e) => e === 'replay').length).toBe(2);
    expect(slow.text).toContain('last2');
    // Said seen before it has drawn that: hold keeps the pane.
    slow.seen();
    await new Promise((r) => setTimeout(r, 400));
    expect([slow.events.includes('gone'), listed().some((s) => asString(s.name) === flood)]).toEqual([false, true]);
    slow.drawAll();
    await kit.until(() => slow.events.includes('gone'), 10_000);
    await kit.until(() => kit.host.status(flood) === 'closed', 10_000);
    slow.handle.stop();
  }, 90_000);

  test("a replay cut to hold's history still says what the program asked of the keyboard", async () => {
    const keys = await fresh('kitty keys');
    const t = terminal(kit, keys);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    // As Claude Code asks, then more output than hold keeps.
    t.type("printf '\\033[>1u'; head -c 5000000 /dev/zero | tr '\\0' x; echo; echo done$((1+1))\r");
    await kit.until(() => t.text.includes('done2'), 60_000);
    const late = terminal(kit, keys);
    late.handle.ready(80, 24);
    await kit.until(() => late.live, 20_000);
    expect(late.sent).toBeLessThan(5_000_000);
    expect(late.text.slice(0, 64)).toContain('\x1b[>1u');
    t.handle.stop();
    late.handle.stop();
    expect(await kit.host.killSession(keys)).toBeNull();
  }, 90_000);

  test("the app's headless terminal: a pane's screen read and watched, and the program's questions answered while no page shows it", async () => {
    const s = await fresh('headless');
    const read = async () => { const r = await kit.host.screen(s, 1, { full: true, ansi: false }); return r.ok ? r.value : ''; };
    const until = async (f: () => Promise<boolean>, ms = 15_000) => {
      for (const end = Date.now() + ms; !(await f());) {
        if (Date.now() > end) throw new Error(`not in time; the screen: ${await read()}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    // Where is the cursor? A program that asks waits for the answer: the app's terminal gives it.
    const ask = (tag: string) => `stty -icanon -echo min 0 time 10; printf '\\033[6n'; r=$(dd bs=1 count=12 2>/dev/null); stty sane; echo "${tag}:$r" | tr '\\033' E`;
    expect(await kit.host.send(s, 1, ask('first'), true)).toBeNull();
    await until(async () => /first:E\[\d+;1R/.test(await read()));
    // Watched: each screen as it changes.
    const screens: string[] = [];
    const w = kit.host.watch(s, 1, false, (d) => { screens.push(d); });
    if (!w.ok) throw new Error(w.message);
    expect(await kit.host.send(s, 1, 'echo watched$((3*3))', true)).toBeNull();
    await until(() => Promise.resolve(screens.some((d) => d.includes('\nwatched9'))));
    w.value.stop();
    expect(await w.value.done).toBe('stopped');
    // A page on the pane answers for it (this one doesn't); once it has gone, hold gives the pane
    // back to the app's headless terminal, which answers what is asked after: nothing is typed
    // meanwhile that could take the pane for it.
    const t = terminal(kit, s);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    t.type(`sleep 1; ${ask('again')}\r`);
    await kit.until(() => t.text.includes('sleep 1'), 10_000);
    t.handle.stop();
    await until(async () => /again:E\[\d+;1R/.test(await read()));
    expect(await kit.host.killSession(s)).toBeNull();
  });

  test("an agent in a hold pane (M7 step 7): asked, it is answered; then listed working, done, and needing you at the bell, until seen", async () => {
    const s = await fresh('agent');
    // A stand-in for Codex or Claude Code: it asks OSC 7501's "?" as Claude Code does, and
    // reports only once answered (the app's headless terminal answers: no page shows the pane).
    const answer = '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\';
    const b64 = (t: string) => Buffer.from(t).toString('base64');
    const report = (body: string) => `printf '\\033]7501;${body}\\033\\\\'`;
    expect(sh(`cat > "$HOME/agent.sh" <<'EOF'
stty -echo -icanon min 0 time 50
printf '\\033]7501;?\\033\\\\'
a=$(dd bs=1 count=${String(answer.length)} 2>/dev/null)
stty sane
case $a in
*states=idle,working*) ${report(`state=working:app=codex:msg=${b64('Reading')}`)} ;;
*) ${report(`state=error:app=codex:msg=${b64('not answered')}`)} ;;
esac
read x
${report(`state=done:app=codex:msg=${b64('All done')}`)}
read x
printf '\\a'
read x
EOF`).ok).toBe(true);
    const agent = () => kit.host.agents.get(s)?.[0];
    expect(await kit.host.send(s, 1, 'sh "$HOME/agent.sh"', true)).toBeNull();
    await kit.until(() => agent()?.state === 'working' || agent()?.state === 'failed', 15_000);
    expect(agent()).toMatchObject({ session: s, paneID: 1, agent: 'codex', state: 'working', message: 'Reading' });
    expect(await kit.host.writeBytes(s, 1, utf8Encode('\r'))).toBeNull();
    await kit.until(() => agent()?.state === 'done', 10_000);
    expect(agent()).toMatchObject({ message: 'All done', seen: false, attentionNews: true });
    await kit.host.markSeen(s, 1);
    await kit.until(() => agent()?.seen === true, 10_000);
    expect(agent()).toMatchObject({ state: 'done', attentionNews: false });
    expect(await kit.host.writeBytes(s, 1, utf8Encode('\r'))).toBeNull();
    await kit.until(() => agent()?.state === 'needsYou', 10_000);
    expect(agent()).toMatchObject({ seen: false, seenAnswers: true, attentionNews: true });
    await kit.host.markSeen(s, 1);
    await kit.until(() => agent()?.state === 'done', 10_000);
    // The agent ends; then the session.
    expect(await kit.host.writeBytes(s, 1, utf8Encode('\r'))).toBeNull();
    expect(await kit.host.send(s, 1, 'echo over', true)).toBeNull();
    expect(await kit.host.killSession(s)).toBeNull();
    await kit.until(() => !kit.host.agents.has(s), 10_000);
  });

  test("a session's layout on a real hold: a new tab and a split written with their revision, each pane's place kept, and 'F' read from macOS", async () => {
    const s = await fresh('tabs');
    const info = () => listed().find((x) => x.name === s) ?? {};
    const panes = () => (Array.isArray(info().panes) ? info().panes as Record<string, unknown>[] : []);
    const front = () => kit.host.focusedPane(s, null);
    const until = async (f: () => Promise<boolean>, ms = 15_000) => {
      for (const end = Date.now() + ms; !(await f());) {
        if (Date.now() > end) throw new Error(`not in time; in front: ${JSON.stringify(await front())}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    // As macOS says it: /tmp is a link to /private/tmp.
    const deep = join(realpathSync(mac.home), 'deep er');
    const t = terminal(kit, s);
    t.handle.ready(100, 30);
    await kit.until(() => t.live && t.handle.layout !== null, 10_000);
    // Reading the layout writes nothing.
    expect([t.handle.layout?.tabs.map((x) => x.root), info().layoutRev]).toEqual([[{ pane: 1 }], 0]);
    const tab = await kit.host.newTab(s, { name: 'second', folder: null, line: 'echo second$((1+1))', what: 'sh', shown: true });
    expect(tab).toEqual({ ok: true, value: 2 });
    await kit.until(() => t.handle.pane === 2 && info().layoutRev === 1, 10_000);
    expect(t.handle.layout?.tabs.map((x) => x.root)).toEqual([{ pane: 1 }, { pane: 2 }]);
    expect(panes().find((p) => p.id === 2)?.place).toEqual({ tab: true });
    await kit.until(() => t.text.includes('second2'), 10_000);
    // A split takes its folder from what runs in front of the focused pane, as macOS says it
    // now: not as 'F' said it a moment before, which the page's spots keep for 3 s.
    expect(sh('mkdir -p "$HOME/deep er"').ok).toBe(true);
    expect((await kit.host.paneSpots(s))[0]?.cwd).toBe(realpathSync(mac.home));
    t.type('cd "$HOME/deep er" && echo moved$((1+1))\r');
    await kit.until(() => t.text.includes('moved2'), 10_000);
    t.handle.session.intent({ kind: 'split', dir: 'right' });
    await kit.until(() => t.handle.pane === 3 && info().layoutRev === 2, 10_000);
    expect(t.handle.layout?.tabs.map((x) => x.root)).toEqual([{ pane: 1 }, { axis: 'row', parts: [{ share: 1, node: { pane: 2 } }, { share: 1, node: { pane: 3 } }] }]);
    expect(panes().find((p) => p.id === 3)).toMatchObject({ folder: deep, place: { of: 2, dir: 'right' } });
    // Fed at its size in the tab: half the page.
    await kit.until(() => { const p = panes().find((x) => x.id === 3); return p?.cols === 50 && p.rows === 30; }, 10_000);
    expect(await front()).toMatchObject({ id: 3, kind: 'shell', cwd: deep });
    // A program in front: its name, and the folder it runs in.
    t.type('sleep 30\r');
    await until(async () => (await front())?.command === 'sleep');
    expect(await front()).toMatchObject({ id: 3, kind: 'program', cwd: deep });
    t.handle.stop();
    expect(await kit.host.killSession(s)).toBeNull();
  }, 60_000);

  test('the program ends: the terminal is told its status, and once seen the session has gone', async () => {
    const t = terminal(kit, name);
    t.handle.ready(80, 24);
    await kit.until(() => t.live, 10_000);
    t.type('exit 3\r');
    await kit.until(() => t.events.includes('ended'), 10_000);
    expect(listed().map((s) => asString(s.name))).toEqual([name]);
    t.seen();
    await kit.until(() => t.events.includes('gone'), 10_000);
    await kit.until(() => kit.host.status(name) === 'closed', 10_000);
    expect(listed()).toEqual([]);
    t.handle.stop();
  });
});
