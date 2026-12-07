// `tessera` and an agent in a hold session on the Docker hosts (M7 step 7, its second part), with
// the store and the switch on: the script run by the pane's own shell under dash (Debian) and
// busybox (Alpine), posting over the ssh forward where it is from `TESSERA_SESSION` and
// `TESSERA_PANE`; a session started, read, written and ended by the host's own `tessera`; and a
// stand-in agent in the pane that asks `OSC 7501 ; ?`, is answered by the app's headless
// terminal over the link, and is listed as it reports.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { via } from '../../src/core/cli';
import { holdFolder, holdPath } from '../../src/core/hold-scripts';
import { binFolder, socketFolder } from '../../src/core/host-setup';
import { asObject, asObjects, asString, parseJSON } from '../../src/core/json';
import { hostSide, testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { stateText } from '../../src/core/state-file';
import { fakePlatform } from '../app/fakes';
import { builtHold } from '../support/host-kit';
import { leftoverContainers, startHost, type HostKind, type TestHost } from './docker';

const ID = 'B0B0B0B0-3333-4333-8333-333333333333';

// It reports only once answered, as Claude Code does; then waits for a file.
const b64 = (s: string) => Buffer.from(s).toString('base64');
const report = (body: string) => `printf '\\033]7501;${body}\\033\\\\'`;
const agent = `#!/bin/sh
stty -echo -icanon min 0 time 50
printf '\\033]7501;?\\033\\\\'
a=$(dd bs=1 count=80 2>/dev/null)
stty sane
case $a in
*states=idle,working*) ;;
*) ${report(`state=error:app=codex:msg=${b64('not answered')}`)}; sleep 600 ;;
esac
${report(`state=working:app=codex:msg=${b64('Reading files')}`)}
while [ ! -e "$HOME/go-done" ]; do sleep 0.2; done
${report(`state=done:app=codex:msg=${b64('All tests pass')}`)}
sleep 600
`;

describe.each<HostKind>(['debian', 'alpine'])('tessera in a hold session on %s', (kind) => {
  let h: TestHost, store: Store, root: string;
  const profile = () => testProfile(join(root, 'p'), 8282);
  const side = () => hostSide(profile(), 'Tessera test');
  const bin = () => `"$HOME/${holdPath(side())}"`, sockets = () => `"$HOME/${holdFolder(side())}"`;
  const tessera = () => `"$HOME/${binFolder(side())}/tessera"`;
  const listed = () => h.exec(`${bin()} list -d ${sockets()}`).stdout.split('\n').filter((l) => l !== '').map((l) => asObject(parseJSON(l)) ?? {});
  /** The host's own `tessera`, outside any session. */
  const on = (args: string) => h.execAsync(`${tessera()} ${args}`);
  const name = nameForDisplayPath('~/hp');
  const until = async (f: () => boolean | Promise<boolean>, ms: number, what: string) => {
    const end = Date.now() + ms;
    while (!(await f())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const file = (f: string) => { const r = h.exec(`cat "$HOME/${f}" 2>/dev/null`); return r.status === 0 ? r.stdout : null; };
  /** A line typed into the session's first pane, whose shell runs it: `tessera` there is the pane's own. */
  const inPane = async (line: string, wrote: string) => {
    expect((await on(`send '~/hp#1' '${line}; echo $? > "$HOME/${wrote}.st"'`)).stderr).toBe('');
    await until(() => file(`${wrote}.st`) !== null, 30_000, `${wrote}: ${line}`);
    return { status: (file(`${wrote}.st`) ?? '').trim(), out: file(wrote) ?? '' };
  };

  beforeAll(async () => {
    h = await startHost(kind);
    root = mkdtempSync('/tmp/zmP.');
    expect(h.exec(`mkdir -p "$HOME/hp" && cat > "$HOME/agent.sh" <<'EOF'\n${agent}EOF\nchmod 755 "$HOME/agent.sh"`).status).toBe(0);
    mkdirSync(profile().folders.support, { recursive: true });
    writeFileSync(join(profile().folders.support, 'state.json'), stateText({ hosts: [{ id: ID, name: 'box', kind: 'ssh', target: h.alias, tokenName: null, fullAccess: false }], folders: {} }));
    store = await Store.start({ profile: profile(), platform: fakePlatform(), env: h.env, isolated: h.isolated, writtenBy: 'Tessera test', home: join(root, 'mac'), hold: { binaries: builtHold().binaries } });
    await until(() => store.hosts[0]?.state.kind === 'ready', 120_000, 'the host');
    await until(() => store.hosts[0]?.holdState?.state === 'ready', 60_000, 'hold');
    // The forward is opened just after the host shows as ready.
    await until(async () => (await h.execAsync(`test -S "$HOME/${socketFolder(side())}/${via(ID)}.sock"`)).status === 0, 20_000, 'the socket');
  }, 300_000);
  afterAll(async () => {
    for (const s of listed()) h.exec(`${bin()} kill -d ${sockets()} -n '${(asString(s.name) ?? '').replaceAll("'", `'\\''`)}'`);
    await store.shutdown();
    h.stop();
    rmSync(root, { recursive: true, force: true });
  }, 60_000);

  test('new: started in hold by the host\'s own tessera, and listed', async () => {
    expect(await on("new '~/hp'")).toMatchObject({ status: 0, stdout: 'box:~/hp\n', stderr: '' });
    expect(store.hosts[0]?.live.find((s) => s.name === name)).toMatchObject({ holder: 'hold', exited: false });
    expect(listed().map((s) => [asString(s.name), asString(s.folder)])).toEqual([[name, '/home/zm/hp']]);
    expect((await on('sessions')).stdout).toMatch(/^box:~\/hp +running/m);
  });

  test("context, typed in the pane: the session and pane hold gave its program, under the host's own sh", async () => {
    expect(h.exec('readlink -f /bin/sh').stdout.trim()).toMatch(kind === 'debian' ? /dash$/ : /busybox$/);
    const r = await inPane('tessera context > "$HOME/ctx"', 'ctx');
    expect(r.status).toBe('0');
    expect(r.out).toMatch(/^host +box\nsession +box:~\/hp\npane +box:~\/hp#1\ncwd +\/home\/zm\/hp\naccess +this host\n/);
    // Outside a pane the same script knows neither.
    expect((await on('context')).stdout).toMatch(/^host +box\nsession +-\npane +-\n/);
  });

  test('read, keys and wait --match on its own pane, by "#1"', async () => {
    expect((await on("type '~/hp#1' 'echo typed$((1'")).status).toBe(0);
    expect((await on("keys '~/hp#1' + 1 ')' ')' Enter")).status).toBe(0);
    const r = await inPane('tessera wait "#1" --match typed2 --timeout 20 > /dev/null && tessera read "#1" > "$HOME/screen"', 'screen');
    expect(r.status).toBe('0');
    expect(r.out).toContain('typed2');
  });

  test('an agent in the pane: asked, it is answered over the link; listed working, then done; seen', async () => {
    expect((await on("send '~/hp#1' 'sh \"$HOME/agent.sh\"'")).status).toBe(0);
    await until(() => store.hosts[0]?.agents.get(name)?.[0]?.state === 'working', 40_000, 'the agent working');
    expect((await on('agents')).stdout).toMatch(/^box:~\/hp#1 +codex +working/m);
    const waiting = on("wait '~/hp' --timeout 40");
    expect(h.exec('touch "$HOME/go-done"').status).toBe(0);
    expect(await waiting).toMatchObject({ status: 0, stdout: 'box:~/hp#1 done: All tests pass\n' });
    expect((await on("seen '~/hp#1'")).status).toBe(0);
    await until(() => Number(asObject(asObjects(listed()[0]?.panes)?.[0]?.attention)?.seen ?? 0) > 0, 20_000, 'hold told it was seen');
  });

  test('quit: its programs end, and nothing lists it', async () => {
    const pid = Number(asObjects(listed()[0]?.panes)?.[0]?.pid ?? 0);
    expect((await on("quit '~/hp'")).status).toBe(0);
    expect(store.hosts[0]?.status(name)).toBe('closed');
    expect(listed()).toEqual([]);
    expect(h.exec(`kill -0 ${String(pid)}`).status).not.toBe(0);
  });
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
