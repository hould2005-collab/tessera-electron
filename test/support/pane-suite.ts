// `tessera`'s pane verbs end to end, through the store and the real script, against This Mac
// (test:host) and Debian (check:hosts): type, keys, write and read on real ptys, watch as it
// streams and ends, wait --match and --quiet, and the limit on watches.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { sessionLimits } from '../../src/core/ssh';
import type { HostConfig } from '../../src/core/host-config';
import type { Profile } from '../../src/core/profile';
import type { SSHSetup } from '../../src/core/ssh';
import { stateText } from '../../src/core/state-file';
import { fakePlatform } from '../app/fakes';

export interface PanePlace {
  profile: Profile;
  env: Record<string, string>;
  isolated: SSHSetup['isolated'];
  home: string;
  entry: Pick<HostConfig, 'name' | 'kind' | 'target'>;
  /** Runs sh on the host, with zellij in the profile's socket folder. */
  sh(script: string): { ok: boolean; out: string };
  /** The same without blocking, for `tessera`, which reaches the app in this process. */
  shAsync(script: string): Promise<{ status: number | null; out: string; err: string }>;
  /** The host's `tessera`, as sh would run it. */
  tessera: string;
  /** Resolves once the host's `tessera` can reach the app. */
  reachable(): Promise<void>;
  stop(): Promise<void>;
}

const id = 'BEEFBEEF-1234-4567-89AB-CDEF01234567';
const session = 'zm-pv';

export function paneSuite(label: string, open: () => Promise<PanePlace>): void {
  describe(`tessera's pane verbs on ${label}`, () => {
    let place: PanePlace, store: Store;
    const until = async (f: () => boolean | Promise<boolean>, ms: number, what: string) => {
      const end = Date.now() + ms;
      while (!(await f())) {
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    const tessera = (args: string) => place.shAsync(`${place.tessera} ${args}`);
    const zellij = (args: string) => place.sh(`zellij --session ${session} action ${args}`);
    let host = '';
    /** A new pane running `command`: its target, as tessera names it. */
    const pane = async (name: string, command: string): Promise<string> => {
      expect(zellij(`new-pane --name ${name} -- sh -c '${command}'`).ok).toBe(true);
      let n: number | undefined;
      await until(() => {
        const panes = JSON.parse(zellij('list-panes --json').out || '[]') as { id: number; title: string; is_plugin: boolean }[];
        n = panes.find((p) => !p.is_plugin && p.title === name)?.id;
        return n !== undefined;
      }, 10_000, `the pane ${name}`);
      return `${host}:${session}#${String(n)}`;
    };
    const screen = async (t: string, flags = '') => (await tessera(`read '${t}' ${flags}`)).out;

    beforeAll(async () => {
      place = await open();
      mkdirSync(place.profile.folders.support, { recursive: true });
      writeFileSync(join(place.profile.folders.support, 'state.json'), stateText({ hosts: [{ id, ...place.entry, tokenName: null, fullAccess: false }], folders: {} }));
      store = await Store.start({ profile: place.profile, platform: fakePlatform(), env: place.env, isolated: place.isolated, writtenBy: 'Tessera test', home: place.home });
      await until(() => store.snapshot().hosts[0]?.state.kind === 'ready', 90_000, 'the host');
      await place.reachable();
      expect(place.sh(`zellij attach --create-background ${session}`).ok).toBe(true);
      // A pane asked for before the session has a tab is dropped (BACKLOG).
      await until(() => zellij('list-panes --json').out.includes('"id"'), 10_000, 'the session');
      await new Promise((r) => setTimeout(r, 1000));
      await until(async () => (await tessera('sessions')).out.includes(`${session} `), 20_000, 'the session in tessera');
      host = /^(\S+):/m.exec((await tessera('sessions')).out.split('\n')[1] ?? '')?.[1] ?? '';
    });
    afterAll(async () => {
      place.sh(`zellij kill-session ${session}; zellij delete-session --force ${session}`);
      await store.shutdown();
      await place.stop();
    });

    test('type types without Return; keys presses it; read shows both', async () => {
      const t = await pane('cat', 'cat');
      expect(await tessera(`type '${t}' 'hello wörld'`)).toEqual({ status: 0, out: '', err: '' });
      await until(async () => (await screen(t)).includes('hello wörld'), 10_000, 'the typed text');
      expect((await screen(t)).split('hello wörld').length).toBe(2);
      expect((await tessera(`keys '${t}' Enter`)).status).toBe(0);
      // The tty echoes the line, then cat prints it.
      await until(async () => (await screen(t)).split('hello wörld').length === 3, 10_000, "cat's line");
    });

    test('read --full has the scrollback, and --ansi the styles', async () => {
      const t = await pane('long', 'seq 300; printf "\\033[31mred\\033[0m\\n"; sleep 600');
      await until(async () => (await screen(t)).includes('red'), 10_000, 'the output');
      const plain = await screen(t);
      expect(plain).not.toContain('\x1b');
      expect(plain.split('\n')).not.toContain('1');
      const full = await screen(t, '--full');
      expect(full.split('\n').slice(0, 3)).toEqual(['1', '2', '3']);
      expect(full).toContain('\n300\nred');
      const ansi = await screen(t, '--ansi');
      // zellij resets other styles between the colour and the text.
      const esc = String.fromCharCode(27);
      expect(ansi).toMatch(new RegExp(`${esc}\\[31m(${esc}\\[[0-9;]*m)*red`));
    });

    test('write sends bytes as they are, and keys the bytes for each key', async () => {
      const t = await pane('raw', 'stty raw -echo; head -c 8 | od -An -tx1 > "$HOME/zm-bytes"; sleep 600');
      await new Promise((r) => setTimeout(r, 500));
      // Not UTF-8, an escape sequence: byte for byte.
      expect((await tessera(`write '${t}' - < /dev/null`)).status).toBe(0);
      expect((await place.shAsync(`printf '\\377\\376\\033[A' | ${place.tessera} write '${t}' -`)).status).toBe(0);
      expect((await tessera(`keys '${t}' Esc a Enter`)).status).toBe(0);
      await until(() => place.sh('test -s "$HOME/zm-bytes"').ok, 10_000, 'the bytes');
      expect(place.sh('cat "$HOME/zm-bytes"').out.trim().split(/\s+/)).toEqual(['ff', 'fe', '1b', '5b', '41', '1b', '61', '0d']);
      place.sh('rm -f "$HOME/zm-bytes"');
    });

    test('wait --match prints the line (already there counts), and gives up with 124', async () => {
      const t = await pane('lines', 'echo "first line"; sleep 2; echo "the second line here"; sleep 600');
      expect(await tessera(`wait '${t}' --match 'first' --timeout 10`)).toEqual({ status: 0, out: 'first line\n', err: '' });
      expect((await tessera(`wait '${t}' --match 'second' --timeout 10`)).out).toBe('the second line here\n');
      const r = await tessera(`wait '${t}' --match 'never there' --timeout 2`);
      expect([r.status, r.err]).toEqual([124, `No line of ${t} had “never there” after 2s.\n`]);
    });

    test('wait --quiet ends once the screen has stopped changing', async () => {
      const t = await pane('ticker', 'for i in 1 2 3 4 5 6; do echo $i; sleep 0.5; done; sleep 600');
      const started = Date.now();
      expect(await tessera(`wait '${t}' --quiet 2 --timeout 20`)).toEqual({ status: 0, out: `${t}\n`, err: '' });
      expect(Date.now() - started).toBeGreaterThan(2000);
      const r = await tessera(`wait '${t}' --quiet 5 --timeout 1`);
      expect(r.status).toBe(124);
    });

    test('watch | head -1 ends at the next change, and its watch with it', async () => {
      const t = await pane('watched', 'cat');
      const r = tessera(`watch '${t}' | head -1`);
      await new Promise((x) => setTimeout(x, 2000));
      expect((await tessera(`type '${t}' x`)).status).toBe(0);
      const got = await r;
      expect([got.status, got.err]).toEqual([0, '']);
      expect(got.out).toMatch(new RegExp(`^=== ${t.replace(/[#.]/g, '\\$&')} \\d\\d:\\d\\d:\\d\\d\\n$`));
    });

    test('watch prints each screen, and ends with exit 0 when the pane closes', async () => {
      const t = await pane('closing', 'echo one; sleep 1.5; echo two; sleep 600');
      const r = tessera(`watch '${t}'`);
      await new Promise((x) => setTimeout(x, 3000));
      expect(zellij(`close-pane --pane-id terminal_${t.split('#')[1] ?? ''}`).ok).toBe(true);
      const got = await r;
      expect([got.status, got.err]).toEqual([0, `${t} closed.\n`]);
      const screens = got.out.split(/^=== .*$/m).slice(1).map((s) => s.trim());
      expect(screens.at(-1)).toMatch(/^one\s+two$/);
      expect(screens[0]).toMatch(/^one/);
      expect(readFileSync(join(place.profile.folders.logs, 'commands.log'), 'utf8')).toContain(`tessera watch ${t} → 200, then exit 0: ${t} closed.`);
    });

    test(`at most ${String(sessionLimits.watches)} watches at once; they free their places as they end`, async () => {
      const t = await pane('busy', 'cat');
      const holding = Array.from({ length: sessionLimits.watches }, () => tessera(`wait '${t}' --match 'never there' --timeout 4`));
      await new Promise((x) => setTimeout(x, 1500));
      const over = await tessera(`watch '${t}'`);
      expect([over.status, over.err]).toEqual([1, `${place.entry.name} has ${String(sessionLimits.watches)} watches or waits on screens going; one must end first.\n`]);
      expect((await Promise.all(holding)).map((r) => r.status)).toEqual(Array(sessionLimits.watches).fill(124));
      expect((await tessera(`wait '${t}' --quiet 1 --timeout 10`)).status).toBe(0);
    });

    test('no watch loop is left on the host', async () => {
      await until(() => !place.sh('ls -d "${TMPDIR:-/tmp}"/zm-watch.* >/dev/null 2>&1').ok, 5000, 'the watch loops to end');
    });
  });
}
