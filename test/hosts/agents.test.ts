// An agent's program started on a Docker host through the master, as an agent tab starts
// `codex app-server` there: found in an installer's folder, its JSON on stdio past the login
// shell, and its ssh session given back when it ends. The program is a stand-in in sh (the
// hosts have no node) that answers `initialize` only.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agentMissingMessage } from '../../src/core/agent-launch';
import { testProfile } from '../../src/core/profile';
import { CodexClient } from '../../src/host/codex-client';
import { hostKit, isState, type Kit } from '../support/host-kit';
import { startHost, type HostKind, type TestHost } from './docker';

const fakeCodex = `#!/bin/sh
echo "fake codex starting" >&2
while IFS= read -r line; do
  id=$(printf '%s\\n' "$line" | sed -n 's/.*"id":\\([0-9][0-9]*\\).*/\\1/p')
  case "$line" in
    *'"method":"initialize"'*)
      printf '{"id":%s,"result":{"userAgent":"tessera/0.136.0-alpha.2 (fake; linux)","codexHome":"/home/zm/.codex","platformFamily":"unix","platformOs":"linux"}}\\n' "$id" ;;
  esac
done
`;

describe.each<HostKind>(['debian', 'alpine'])('%s', (kind) => {
  let h: TestHost, k: Kit;
  const clients: CodexClient[] = [];
  beforeAll(async () => {
    h = await startHost(kind);
    k = hostKit({ kind: 'ssh', target: h.alias, profile: testProfile(h.root, 8282), env: h.env, isolated: h.isolated, pollMs: 600_000 });
    k.host.connect();
    await k.until(() => isState(k.host, 'ready'), 60_000);
  }, 90_000);
  afterAll(async () => {
    for (const c of clients) c.close();
    await k.host.stop();
    h.stop();
  });

  const client = async () => {
    const child = await k.host.startAgent('codex');
    if (!child.ok) return child;
    const c = await CodexClient.connect(child.value, { appVersion: '1.0.0', place: h.alias, conversation: () => null, log: () => undefined });
    if (c.ok) clients.push(c.value);
    return c;
  };

  test("none there: the tab says it isn't installed", async () => {
    // Its `lastWords` (M6 step 2) are the link's to drop for a missing program.
    expect(await client()).toMatchObject({ ok: false, message: agentMissingMessage('codex', h.alias) });
  });

  test("found in ~/.local/bin, it starts past the login shell and answers", async () => {
    expect(h.exec(`mkdir -p ~/.local/bin && cat > ~/.local/bin/codex <<'EOF'\n${fakeCodex}EOF\nchmod +x ~/.local/bin/codex`).status).toBe(0);
    const c = await client();
    expect(c.ok && [c.value.path, c.value.version]).toEqual(['/home/zm/.local/bin/codex', '0.136.0-alpha.2']);
  });

  test('two agents at most hold a session each; one ending gives its session back', async () => {
    const second = await client();
    expect(second.ok).toBe(true);
    expect(await k.host.startAgent('codex')).toEqual({ ok: false, message: `${h.alias} has no ssh session to spare for another agent.` });
    const first = clients[0];
    const closed = new Promise<string>((resolve) => { if (first !== undefined) first.onClose = resolve; });
    first?.close();
    expect(await closed).toBe('closed');
    // The session is given back when the ssh process exits, just after.
    let again = await client();
    for (let i = 0; i < 20 && !again.ok; i++) {
      await new Promise((r) => setTimeout(r, 100));
      again = await client();
    }
    expect(again.ok).toBe(true);
  });
});
