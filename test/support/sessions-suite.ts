// One suite for a host's sessions and agents, run against This Mac (test:host) and the Docker
// hosts (check:hosts): folders, sessions, the agent poll, the hidden client and sharing.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { asObjects, asString, parseJSON } from '../../src/core/json';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { Host } from '../../src/host/host';
import { isState, type Kit } from './host-kit';

export interface Place {
  kit: Kit;
  /** Runs sh on the host as the app's user, with zellij in the profile's socket folder. */
  sh(script: string): { ok: boolean; out: string };
  stop(): Promise<void>;
}

// A stand-in for an agent: zellij takes it for Claude Code by its command's name, and its
// desktop notification (OSC 9) makes it need you.
const fakeAgent = `mkdir -p "$HOME/bin" && cat > "$HOME/bin/claude" <<'EOF'
#!/bin/sh
sleep 1
printf '\\033]9;%s\\007' 'Allow Bash?'
sleep 600
EOF
chmod 755 "$HOME/bin/claude"`;

export function sessionsSuite(label: string, open: () => Promise<Place>): void {
  describe(label, () => {
    let p: Place, h: Host;
    const until = (f: () => boolean, ms?: number) => p.kit.until(f, ms);
    beforeAll(async () => {
      p = await open();
      h = p.kit.host;
      h.connect();
      await until(() => isState(h, 'ready'), 60_000);
    });
    afterAll(async () => {
      for (const s of ['zm-agents', 'zm-unshared']) p.sh(`zellij kill-session ${s}; zellij delete-session --force ${s}`);
      await p.stop();
    });

    test('a folder: found, listed, and a session for it started, quit and deleted', async () => {
      expect(p.sh('mkdir -p "$HOME/proj x"').ok).toBe(true);
      expect(await h.resolveFolder('proj x')).toEqual({ ok: true, value: '~/proj x' });
      expect(await h.resolveFolder('~/nope')).toEqual({ ok: false, message: `There is no folder ~/nope on ${h.name}.` });
      expect(await h.folderNames('~')).toContain('proj x');
      const name = nameForDisplayPath('~/proj x');
      expect(await h.startSession('~/proj x')).toBeNull();
      expect(h.status(name)).toBe('running');
      expect(await h.killSession(name)).toBeNull();
      // Listed as ended, or not at all when zellij hadn't saved it yet; never still running,
      // which zellij says for a moment after kill-session returns (the app would open it again).
      expect(h.status(name)).not.toBe('running');
      if (h.status(name) === 'exited') expect(await h.deleteSession(name)).toBeNull();
      expect(h.status(name)).toBe('closed');
    });

    test('an agent is found by the poll, needs you, and marking it seen clears that', async () => {
      expect(p.sh(fakeAgent).ok).toBe(true);
      // An action sent the moment a session is created is dropped: it waits a second first.
      expect(p.sh('zellij attach --create-background zm-agents && sleep 1 && zellij --session zm-agents action new-pane --name fake -- "$HOME/bin/claude"').ok).toBe(true);
      const agent = () => h.agents.get('zm-agents')?.[0];
      await until(() => agent()?.state === 'needsYou', 30_000);
      expect([agent()?.agent, agent()?.message, agent()?.seen]).toEqual(['claude', 'Allow Bash?', false]);
      expect(p.kit.rec.agents.length).toBeGreaterThan(0);
      const a = agent();
      if (a === undefined) return;
      // zellij takes the pane back to idle; its `seen` stays false.
      await h.markSeen(a);
      await until(() => agent()?.state === 'idle', 10_000);
    });

    test('a new agent tab in a session nobody is attached to: a hidden client opens it, then goes', async () => {
      expect(await h.clientCount('zm-agents')).toBe(0);
      const r = await h.newAgentTab('zm-agents', 'codex');
      expect(r.ok).toBe(true);
      const tabs = asObjects(parseJSON(p.sh('zellij --session zm-agents action list-tabs --json').out)) ?? [];
      expect(tabs.map((t) => asString(t.name))).toContain('codex');
      await until(() => p.sh('zellij --session zm-agents action list-clients').out.trim().split('\n').length === 1, 10_000);
    });

    test('sharing turned on for a session started without it', async () => {
      expect(p.sh('zellij attach --create-background zm-unshared').ok).toBe(true);
      expect(await h.shareSession('zm-unshared', 120, 40)).toBeNull();
      await until(() => p.sh('zellij --session zm-unshared action list-clients').out.trim().split('\n').length === 1, 10_000);
    });
  });
}
