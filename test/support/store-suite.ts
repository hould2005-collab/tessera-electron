// The store end to end, with the fakes for Electron's pieces, against This Mac (test:host) and
// Debian (check:hosts): connecting, a new session, an agent needing you and gone to, quitting,
// and a store started again from its state.json and settings.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { runCLI } from '../../src/app/cli-runner';
import { Store } from '../../src/app/store';
import type { HostConfig } from '../../src/core/host-config';
import type { Profile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { SSHSetup } from '../../src/core/ssh';
import { parseState, stateText } from '../../src/core/state-file';
import { FakeLink, fakePlatform, type FakePlatform } from '../app/fakes';

export interface StorePlace {
  profile: Profile;
  env: Record<string, string>;
  isolated: SSHSetup['isolated'];
  /** This Mac's home, for the logs' names. */
  home: string;
  entry: Pick<HostConfig, 'name' | 'kind' | 'target'>;
  /** Runs sh on the host as the app's user, with zellij in the profile's socket folder. */
  sh(script: string): { ok: boolean; out: string };
  stop(): Promise<void>;
}

const id = 'C0FFEE00-1234-4567-89AB-CDEF01234567';

// A stand-in for Claude Code (zellij knows it by its command's name) that needs you only once
// the test makes $HOME/zm-go (each run has a HOME of its own): an agent first seen already
// needing you is no news (0.2's rule), so it must be seen idle first.
const laterAgent = `mkdir -p "$HOME/bin" && cat > "$HOME/bin/claude" <<'EOF'
#!/bin/sh
while [ ! -e "$HOME/zm-go" ]; do sleep 0.2; done
printf '\\033]9;%s\\007' 'Allow Bash?'
sleep 600
EOF
chmod 755 "$HOME/bin/claude"`;

export function storeSuite(label: string, open: () => Promise<StorePlace>): void {
  describe(`the store on ${label}`, () => {
    let place: StorePlace, p: FakePlatform, store: Store;
    // Conversations' links are stand-ins: no agent runs on the host.
    let link = new FakeLink();
    const start = async () => {
      link = new FakeLink();
      store = await Store.start({ profile: place.profile, platform: p, env: place.env, isolated: place.isolated, writtenBy: 'Tessera test', home: place.home, agentLink: () => link });
      return store;
    };
    const until = async (f: () => boolean, ms = 30_000, what = '') => {
      const end = Date.now() + ms;
      while (!f()) {
        if (Date.now() > end) throw new Error(`timed out${what === '' ? '' : ` waiting for ${what}`}: ${JSON.stringify(store.snapshot().hosts.map((h) => [h.state, h.sessions.map((s) => [s.ref.name, s.item.status, s.agents])]))}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const host = () => store.snapshot().hosts[0];
    const row = (name: string) => host()?.sessions.find((s) => s.ref.name === name);
    const statePath = () => join(place.profile.folders.support, 'state.json');
    const folder = nameForDisplayPath('~/st x');

    beforeAll(async () => {
      place = await open();
      mkdirSync(place.profile.folders.support, { recursive: true });
      writeFileSync(statePath(), stateText({ hosts: [{ id, ...place.entry, tokenName: null, fullAccess: false }], folders: {} }));
      p = fakePlatform();
      await start();
      await until(() => host()?.state.kind === 'ready', 90_000, 'the host');
    });
    afterAll(async () => {
      for (const s of ['zm-store', folder]) place.sh(`zellij kill-session '${s}'; zellij delete-session --force '${s}'`);
      await store.shutdown();
      await place.stop();
    });

    test('a new session for a folder is started, shown and remembered', async () => {
      expect(place.sh('mkdir -p "$HOME/st x"').ok).toBe(true);
      await store.dispatch({ kind: 'newSession', host: id, folder: 'st x' });
      const snap = store.snapshot();
      expect(snap.alert).toBeNull();
      expect(snap.selection).toEqual({ host: id, name: folder });
      expect([row(folder)?.item.status, row(folder)?.attached]).toEqual(['running', true]);
      await store.flushed();
      expect(parseState(readFileSync(statePath(), 'utf8'))?.folders[id]?.map((f) => [f.path, f.lastOpened !== null])).toEqual([['~/st x', true]]);
      // The login token's name was saved too.
      expect(parseState(readFileSync(statePath(), 'utf8'))?.hosts[0]?.tokenName).toMatch(/./);
    });

    test('an agent needing you is posted and waits; ⌘J goes to it and it is no longer waiting', async () => {
      expect(place.sh(laterAgent).ok).toBe(true);
      expect(place.sh('zellij attach --create-background zm-store && sleep 1 && zellij --session zm-store action new-pane --name fake -- "$HOME/bin/claude"').ok).toBe(true);
      await until(() => (row('zm-store')?.agents.length ?? 0) > 0, 30_000, 'the agent');
      expect(store.snapshot().waiting).toEqual([]);
      expect(place.sh('touch "$HOME/zm-go"').ok).toBe(true);
      await until(() => store.snapshot().waiting.length === 1, 30_000, 'the agent to need you');
      const snap = store.snapshot();
      expect(snap.badge).toBe(1);
      expect(row('zm-store')?.agents.map((a) => [a.agent, a.state, a.message, a.waiting])).toEqual([['claude', 'needsYou', 'Allow Bash?', true]]);
      expect(p.rec.posted.map((n) => [n.title, n.body, n.sound])).toEqual([['Claude needs you', 'Allow Bash?', true]]);
      expect(p.rec.posted[0]?.subtitle).toMatch(new RegExp(`^zm-store( · .*)? — ${place.entry.name}$`));
      expect(p.rec.badges.at(-1)).toBe(1);
      await store.dispatch({ kind: 'nextWaiting' });
      expect(store.snapshot().selection).toEqual({ host: id, name: 'zm-store' });
      expect(p.rec.withdrawn).toContain(p.rec.posted[0]?.key);
      // zellij marks it seen once the switch is done (it waits up to 10 s for a terminal).
      await until(() => store.snapshot().waiting.length === 0, 40_000, 'the agent to be seen');
      expect(p.rec.badges.at(-1)).toBe(0);
    });

    test("tessera new --agent: the folder's row with a conversation in it, by its id; no session started", async () => {
      expect(place.sh('mkdir -p "$HOME/conv y"').ok).toBe(true);
      const r = await runCLI(store, {
        socket: 'mac', request: { args: ['new', '--agent', 'codex', '~/conv y'], via: 'mac', session: '', pane: '', cwd: '', stdin: null },
        gone: () => false, closing: () => false,
      });
      expect(r).toMatchObject({ status: 200, body: expect.stringMatching(/:~\/conv y@codex-1$/) as unknown });
      const conv = nameForDisplayPath('~/conv y');
      expect([row(conv)?.item.status, row(conv)?.agentTabs.map((t) => t.number)]).toEqual(['closed', [1]]);
      expect(link.calls.at(-1)).toMatch(/^start \/.*\/conv y$/);
    });

    test("quitting a session keeps its folder's row", async () => {
      await store.dispatch({ kind: 'quit', ref: { host: id, name: folder } });
      expect(store.snapshot().alert).toBeNull();
      expect(p.rec.drops).toContain(`${id}\t${folder}`);
      await until(() => row(folder)?.item.status !== 'running', 15_000, 'the session to end');
      expect(row(folder)?.item.displayPath).toBe('~/st x');
    });

    test('started again from its state.json and settings, it shows the session last looked at', async () => {
      await store.shutdown();
      expect(p.values.get('RecentSessions')).toEqual([`${id}\tzm-store`, `${id}\t${folder}`]);
      p = fakePlatform({ settings: Object.fromEntries(p.values) });
      await start();
      await until(() => store.snapshot().selection !== null, 60_000, 'the selection');
      expect(store.snapshot().selection).toEqual({ host: id, name: 'zm-store' });
      expect(host()?.state.kind).toBe('ready');
    });
  });
}
