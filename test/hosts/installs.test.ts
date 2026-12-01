// Installing on a Docker host with no zellij, where github.com goes nowhere: the relay from
// this Mac, and an agent's installer (a fake one, a script in the container). No download
// leaves this Mac: its fetch always fails, and the release comes from test/hosts/.cache.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agents } from '../../src/core/host-setup';
import { relayFileNames, relayFolder } from '../../src/core/installs';
import { testProfile } from '../../src/core/profile';
import { hostKit, isState, type Kit } from '../support/host-kit';
import { leftoverContainers, startHost, zellijRelease, type HostKind, type TestHost } from './docker';

const fakeInstaller = `cat > "$HOME/fake-install.sh" <<'EOF'
echo "fake installer ran in $(pwd)"
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho fake claude\\n' > "$HOME/.local/bin/claude"
chmod 755 "$HOME/.local/bin/claude"
EOF`;

describe.each<HostKind>(['debian', 'alpine'])('%s without zellij or GitHub', (kind) => {
  let h: TestHost, k: Kit;
  const log = () => readFileSync(k.installLog.path, 'utf8');
  beforeAll(async () => {
    h = await startHost(kind, { noZellij: true, offline: true });
    k = hostKit({ kind: 'ssh', target: h.alias, profile: testProfile(h.root, 8282), env: h.env, isolated: h.isolated });
  });
  afterAll(async () => { await k.host.stop(); h.stop(); });

  test("connecting says zellij isn't there, and that it can be installed", async () => {
    k.host.connect();
    await k.until(() => isState(k.host, 'failed'), 60_000);
    expect(k.host.state).toEqual({ kind: 'failed', message: `zellij isn't installed on ${h.alias}.` });
    expect(k.host.canInstallZellij).toBe(true);
  });

  test("neither the host nor this Mac can download it: it says where to put the release's files", async () => {
    const { target } = zellijRelease();
    const names = relayFileNames(target);
    const problem = await k.host.installZellij() ?? '';
    expect(problem).toMatch(new RegExp(`^${h.alias} can't download zellij \\(This host couldn't download .*\\), and neither can this Mac: couldn't download ${names.sum} \\(no downloads in tests\\)\\.`));
    expect(problem).toContain(`put ${names.archive} and ${names.sum} from https://github.com/`);
    expect(log()).toMatch(new RegExp(`==== \\S+ zellij 0.46.1 on ${h.alias}: exit 7\n`));
    expect(k.host.installing).toBeNull();
  });

  test('the release put in the relay folder: sent from this Mac, checked there, and the host connects', async () => {
    const r = zellijRelease();
    const folder = relayFolder(testProfile(h.root, 8282).folders.caches);
    const names = relayFileNames(r.target);
    mkdirSync(folder, { recursive: true });
    copyFileSync(r.archive, join(folder, names.archive));
    writeFileSync(join(folder, names.sum), r.sum);
    expect(await k.host.installZellij()).toBeNull();
    await k.until(() => isState(k.host, 'ready'), 60_000);
    expect(k.host.zellijPath).toBe('/home/zm/.local/bin/zellij');
    expect(h.exec('"$HOME/.local/bin/zellij" --version').stdout).toBe('zellij 0.46.1\n');
    expect(log()).toMatch(new RegExp(`==== \\S+ zellij 0.46.1, sent from this Mac on ${h.alias}: exit 0\nReceived \\d+ bytes from the Mac\nChecksum matches the release\n`));
  });

  test("an agent's installer runs in the home folder, its output is logged, and the app says what the shell finds", async () => {
    expect(h.exec(fakeInstaller).status).toBe(0);
    const claude = agents[0];
    if (claude === undefined) throw new Error('no agents');
    const msg = await k.host.installAgent({ ...claude, installer: 'file:///home/zm/fake-install.sh', runner: 'sh' });
    // The sessions' shell here doesn't put ~/.local/bin on its PATH.
    expect(msg).toBe(`Claude Code is installed on ${h.alias} (~/.local/bin/claude), but its shell doesn't find it: that folder isn't on its PATH. Copy Shell Setup Prompt has an agent fix that.`);
    expect(k.host.tools.claude).toEqual({ kind: 'offPath', path: '/home/zm/.local/bin/claude' });
    expect(log()).toContain(`Claude Code on ${h.alias}: exit 0\nfake installer ran in /home/zm\n`);
  });
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
