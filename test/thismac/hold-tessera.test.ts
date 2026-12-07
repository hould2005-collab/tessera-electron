// `tessera` from a hold pane on This Mac (M7 step 7, its second part), in the test profile's
// own HOME: the store with hold switched on, the real binary, and the real script run by the
// pane's own shell, which has `TESSERA_SESSION` and `TESSERA_PANE` and no zellij around it.
// Each verb that works from a zellij pane: where it is, the lists, the pane verbs, a new tab
// with a stand-in agent, wait, seen, go, open, and quit.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { holdFolder, holdPath } from '../../src/core/hold-scripts';
import { binFolder } from '../../src/core/host-setup';
import { asObject, asString, parseJSON } from '../../src/core/json';
import { nameForDisplayPath } from '../../src/core/session-name';
import { stateText } from '../../src/core/state-file';
import { FakeLink, fakePlatform, type FakePlatform } from '../app/fakes';
import { builtHold } from '../support/host-kit';
import { thisMac, type ThisMac } from './harness';

const id = 'C0FFEE00-1234-4567-89AB-CDEF01234568';

// A stand-in named as Claude Code is, first on the pane's PATH, so no installed agent runs.
// It reports only once its question is answered, as Claude Code does; then waits for a file.
const b64 = (s: string) => Buffer.from(s).toString('base64');
const report = (body: string) => `printf '\\033]7501;${body}\\033\\\\'`;
const agent = `#!/bin/sh
printf '%s\\n' "$*" > "$HOME/agent-args"
stty -echo -icanon min 0 time 50
printf '\\033]7501;?\\033\\\\'
a=$(dd bs=1 count=80 2>/dev/null)
stty sane
case $a in
*states=idle,working*) ;;
*) ${report(`state=error:app=claude:msg=${b64('not answered')}`)}; sleep 600 ;;
esac
${report(`state=working:app=claude:msg=${b64('Reading files')}`)}
while [ ! -e "$HOME/go-done" ]; do sleep 0.2; done
${report(`state=done:app=claude:msg=${b64('All tests pass')}`)}
sleep 600
`;

describe('tessera from a hold pane on This Mac', () => {
  let mac: ThisMac, p: FakePlatform, store: Store;
  const bin = () => join(mac.home, holdPath(mac.side)), sockets = () => join(mac.home, holdFolder(mac.side));
  const script = () => join(mac.home, binFolder(mac.side), 'tessera');
  const listed = () => (existsSync(bin()) ? spawnSync(bin(), ['list', '-d', sockets()], { env: mac.env, encoding: 'utf8' }).stdout : '')
    .split('\n').filter((l) => l !== '').map((l) => asObject(parseJSON(l)) ?? {});
  const name = nameForDisplayPath('~/ht a');
  const host = () => store.hosts[0];
  const until = async (f: () => boolean, ms = 30_000, what = '') => {
    const end = Date.now() + ms;
    while (!f()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  /** `tessera` run on This Mac outside any session. Not spawnSync: the app answering it is this process. */
  const tessera = (args: string[], o: { stdin?: string; cwd?: string } = {}) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
    const c = spawn('/bin/sh', [script(), ...args], { cwd: o.cwd ?? mac.home, env: mac.env });
    let out = '', err = '';
    c.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
    c.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
    c.on('error', reject);
    c.on('close', (status) => { resolve({ status, out, err }); });
    c.stdin.end(o.stdin ?? '');
  });
  const ok = async (args: string[], o: { stdin?: string } = {}) => {
    const r = await tessera(args, o);
    expect([r.status, r.err], args.join(' ')).toEqual([0, '']);
    return r.out;
  };
  const file = (f: string) => join(mac.home, f);
  const text = (f: string) => (existsSync(file(f)) ? readFileSync(file(f), 'utf8') : null);
  /** A line typed into the session's first pane, whose shell runs it: `tessera` there is the pane's own. */
  const inPane = async (line: string, wrote: string) => {
    await ok(['send', `${name}#1`, `${line}; echo $? > "$HOME/${wrote}.st"`]);
    await until(() => text(`${wrote}.st`) !== null, 30_000, `${wrote}: ${line}`);
    return { status: (text(`${wrote}.st`) ?? '').trim(), out: text(wrote) ?? '' };
  };

  beforeAll(async () => {
    mac = await thisMac();
    mkdirSync(join(mac.home, 'ht a'));
    mkdirSync(join(mac.home, 'bin'));
    writeFileSync(join(mac.home, 'bin/claude'), agent, { mode: 0o755 });
    writeFileSync(join(mac.home, 'ht a/notes.md'), '# notes\n');
    // A prompt of the test's own, no first-run questions, and the stand-in agent before any installed one.
    writeFileSync(join(mac.home, '.zshrc'), "PS1='zm$ '\nunsetopt PROMPT_SP\nexport PATH=\"$HOME/bin:$PATH\"\n");
    mkdirSync(mac.profile.folders.support, { recursive: true });
    writeFileSync(join(mac.profile.folders.support, 'state.json'), stateText({ hosts: [{ id, name: 'This Mac', kind: 'local', target: null, tokenName: null, fullAccess: false }], folders: {} }));
    p = fakePlatform();
    store = await Store.start({
      profile: mac.profile, platform: p, env: mac.env, isolated: null, writtenBy: 'Tessera test', home: mac.home,
      hold: { binaries: builtHold().binaries }, agentLink: () => new FakeLink(),
    });
    await until(() => host()?.state.kind === 'ready', 90_000, 'This Mac');
    await until(() => host()?.holdState?.state === 'ready', 60_000, 'hold');
  }, 180_000);
  afterAll(async () => {
    for (const s of listed()) spawnSync(bin(), ['kill', '-d', sockets(), '-n', asString(s.name) ?? ''], { env: mac.env });
    await store.shutdown();
    mac.stop();
  });

  test('new: a session in hold, printed by its id and listed running', async () => {
    expect(await ok(['new', '~/ht a'])).toBe('thismac:~/ht a\n');
    expect(host()?.live.find((s) => s.name === name)).toMatchObject({ holder: 'hold', exited: false });
    expect(listed().map((s) => asString(s.name))).toEqual([name]);
    expect(await ok(['sessions'])).toMatch(/^thismac:~\/ht a\s+running/m);
  });

  test('context, in the pane: its session and pane from TESSERA_SESSION and TESSERA_PANE; outside one, neither', async () => {
    const r = await inPane('tessera context --json > "$HOME/ctx"', 'ctx');
    expect(r.status).toBe('0');
    expect(parseJSON(r.out)).toMatchObject({ host: 'This Mac', session: 'thismac:~/ht a', pane: 'thismac:~/ht a#1', cwd: join(mac.home, 'ht a') });
    // What isn't known is left out.
    expect(Object.keys(asObject(parseJSON(await ok(['context', '--json']))) ?? {}).sort()).toEqual(['access', 'app', 'cwd', 'host']);
  });

  test('read, type, keys and write on the pane it runs in ("#1", "."): what the pane shows, and what is written to it', async () => {
    expect(await ok(['type', `${name}#1`, 'echo typed$((1'])).toBe('');
    expect(await ok(['keys', `${name}#1`, '+', '1', ')', ')', 'Enter'])).toBe('');
    expect(await ok(['write', `${name}#1`, '-'], { stdin: 'echo bytes$((2+1))\r' })).toBe('');
    const r = await inPane('tessera read "#1" > "$HOME/screen"', 'screen');
    expect(r.status).toBe('0');
    expect(r.out).toContain('typed2');
    expect(r.out).toContain('bytes3');
    // The same screen from outside, by the session's id.
    expect(await ok(['read', 'thismac:~/ht a#1', '--full'])).toContain('bytes3');
    // No agent yet: a session with none has to be told which pane, and hold's first is 1.
    expect((await tessera(['read', name])).err).toBe('thismac:~/ht a has no agent: name a pane, as in thismac:~/ht a#1.\n');
  });

  test('wait --match and watch: on the headless terminal, with no window showing the pane', async () => {
    const waiting = tessera(['wait', `${name}#1`, '--match', 'matched42', '--timeout', '30']);
    await ok(['send', `${name}#1`, 'echo matched$((6*7))']);
    expect(await waiting).toMatchObject({ status: 0, out: expect.stringContaining('matched42') as unknown });
    // Each screen as it changes, until the caller goes (Ctrl-C).
    const w = spawn('/bin/sh', [script(), 'watch', `${name}#1`], { cwd: mac.home, env: mac.env, detached: true });
    let seen = '';
    w.stdout.setEncoding('utf8').on('data', (d: string) => { seen += d; });
    await until(() => seen.includes('matched42'), 20_000, 'the first screen');
    await ok(['send', `${name}#1`, 'echo watched$((40+3))']);
    await until(() => seen.includes('watched43'), 20_000, 'the screen after a change');
    // To its whole group, as the terminal's Ctrl-C goes: the script waits for its curl.
    if (w.pid !== undefined) process.kill(-w.pid, 'SIGINT');
    await new Promise((r) => w.on('close', r));
    // The app heard the caller go, and its watch on the pane is over: the next one starts as the first did.
    expect(await ok(['read', `${name}#1`])).toContain('watched43');
  });

  test('tab, in the pane: an agent in a tab of this session, its pane printed; then agents, wait, send and seen', async () => {
    const r = await inPane('tessera tab claude --prompt "fix it" > "$HOME/tab"', 'tab');
    expect([r.status, r.out]).toEqual(['0', 'thismac:~/ht a#2\n']);
    await until(() => text('agent-args') !== null, 20_000, 'the agent started');
    expect(text('agent-args')).toBe('fix it\n');
    // Its own pane says where it is.
    await until(() => host()?.agents.get(name)?.[0]?.state === 'working', 30_000, 'the agent working');
    expect(await ok(['agents'])).toMatch(/^thismac:~\/ht a#2\s+claude\s+working/m);
    // The session's only agent is what its name means.
    const waiting = tessera(['wait', name, '--timeout', '30']);
    writeFileSync(file('go-done'), '');
    expect(await waiting).toMatchObject({ status: 0, out: 'thismac:~/ht a#2 done: All tests pass\n' });
    expect(parseJSON(`{"rows":${await ok(['agents', '--waiting', '--json'])}}`)).toMatchObject({ rows: [{ id: 'thismac:~/ht a#2', agent: 'claude', state: 'done', waiting: true }] });
    expect((await inPane('tessera seen "#2"', 'seen')).status).toBe('0');
    await until(() => store.snapshot().waiting.length === 0, 20_000, 'seen');
    // hold was told, so another Mac's app reads it too.
    const facts = asObject((listed()[0]?.panes as unknown[] | undefined)?.find((x) => asObject(x)?.id === 2))?.attention;
    expect(asObject(facts)?.seen).toBeGreaterThan(0);
  });

  test('go and open, in the pane: the pane shown, and a file of its folder in the viewer', async () => {
    expect((await inPane('tessera go "#2"', 'go')).status).toBe('0');
    expect(store.snapshot().selection).toEqual({ host: id, name });
    await until(() => host()?.agents.get(name)?.[0]?.focused === true, 10_000, 'the agent focused');
    expect((await inPane('tessera open notes.md', 'open')).status).toBe('0');
    // From the session it ran in: where the viewer's Edit opens the editor.
    expect(store.viewer.tabs.tabs.map((t) => [t.path, t.session])).toEqual([[join(mac.home, 'ht a/notes.md'), name]]);
  });

  test('quit, in the pane: its own session ends, and nothing of it is left running', async () => {
    const pids = (listed()[0]?.panes as unknown[] | undefined)?.map((x) => Number(asObject(x)?.pid)) ?? [];
    expect(pids.length).toBe(2);
    await ok(['send', `${name}#1`, 'tessera quit .']);
    await until(() => host()?.status(name) === 'closed', 20_000, 'the session to end');
    expect(listed()).toEqual([]);
    expect(pids.filter((pid) => spawnSync('kill', ['-0', String(pid)]).status === 0)).toEqual([]);
    expect(await ok(['sessions'])).toMatch(/^thismac:~\/ht a\s+closed/m);
    expect(await ok(['delete', name])).toBe('');
    expect(await ok(['sessions'])).not.toContain('ht a');
  });
});
