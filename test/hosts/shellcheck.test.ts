// shellcheck, from its own image, on every complete script the app runs on a host, as sh
// (hosts may have dash or busybox), and on the repository's own (scripts/build.sh, release.sh, hold.sh). The fragments in assets/host are checked as part of the
// scripts they go into, not alone: on their own they use names the script around them sets.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { agentLaunch, agentTools } from '../../src/core/agent-launch';
import * as agents from '../../src/core/agents';
import * as cli from '../../src/core/cli';
import * as ds from '../../src/core/dev-spaces';
import * as hold from '../../src/core/hold-scripts';
import * as hs from '../../src/core/host-scripts';
import * as setup from '../../src/core/host-setup';
import * as pk from '../../src/core/pane-keys';
import * as pw from '../../src/core/pane-watch';
import * as pp from '../../src/core/path-preview';
import { devProfile, hostSide, standardProfile } from '../../src/core/profile';
import * as tr from '../../src/core/transfer';
import * as viewer from '../../src/core/viewer';

const z = '/home/zm/.local/bin/zellij', s = "it's x";
// A quote in a value is checked by running it (web-process.test.ts); shellcheck takes one in an
// export for a mistake (SC2089).
const previous = { pid: 42, canReuse: false, environment: { ZELLIJ_SOCKET_DIR: '/tmp/a b' } };
const scripts: Record<string, string> = {};
const devSide = hostSide(devProfile('/h', '/tmp'), 'Tessera dev');
for (const [label, side] of [['standard', hostSide(standardProfile('/h', '/tmp'), 'Tessera')], ['dev', hostSide(devProfile('/h', '/tmp'), 'Tessera dev')]] as const) {
  Object.assign(scripts, Object.fromEntries(Object.entries({
    ensureWebServer: hs.ensureWebServer(side, z), ensureWebServerReplacing: hs.ensureWebServer(side, z, previous, true),
    ensureWebServerFollowing: hs.ensureWebServer(side, z, previous), createSession: hs.createSession(side, z, s, '/home/zm/x'),
    writeConfig: setup.writeConfig(side), cliScript: setup.cliScript(side), writeCLI: setup.writeCLI(side),
    tools: setup.tools(side), ...Object.fromEntries(setup.agents.map((a) => [`installAgent ${a.command}`, setup.installAgent(side, a)])),
    agentCodex: agentLaunch(side, 'codex'), agentAgy: agentLaunch(side, 'agy'), agentTools: agentTools(side),
    holdVersion: hold.holdVersionScript(side), installHold: hold.installHoldScript(side, 3080318, { build: '4dbdd0eefb4f9c96', protocol: 1 }),
    holdList: hold.holdList(side), holdNew: hold.holdNew(side, s, '/home/zm/x y'), holdKill: hold.holdKill(side, s), holdLink: hold.holdLink(side),
  }).map(([k, v]) => [`${label} ${k}`, v])));
}
Object.assign(scripts, {
  probe: hs.probe, freshToken: hs.freshToken(z, 'token_1'), revokeToken: hs.revokeToken(z, 'token_1'), listSessions: hs.listSessions(z),
  resolveFolder: hs.resolveFolder('/home/zm/x y'), shareSession: hs.shareSession(z, s), waitForClient: hs.waitForClient(z, s),
  killSession: hs.killSession(z, s), deleteSession: hs.deleteSession(z, s), listFolders: hs.listFolders('/home/zm'),
  prepareSocket: setup.prepareSocket('/home/zm/.config/zellij-manager/sockets/1a2b3c4d.sock'),
  installZellij: setup.installZellij, installZellijFromInput: setup.installZellijFromInput('aarch64-unknown-linux-musl', 'ab'.repeat(32)),
  channelLoop: tr.channelLoop, placeFolder: tr.placeScript({ kind: 'folder', path: '/home/zm/x' }), placeTemporary: tr.placeScript({ kind: 'temporary' }),
  cat: tr.catScript('/x'), tar: tr.tarScript('/x'), size: tr.sizeScript('/x'), focusedPane: tr.focusedPaneScript(z, s),
  stat: viewer.statScript('/x'), read: viewer.readScript('/x', 100), readWithin: viewer.readWithinScript('/x/y', '/x', 100), edit: viewer.editScript(z, s, '/x/y', 3),
  lines: pp.linesScript('/x', [1, 20]),
  listPanes: agents.listPanesScript(z, [s, 'b']), focus: agents.focusScript(z, s, 1, 2), markSeen: agents.markSeenScript(z, s, 2),
  newTab: agents.newTabScript(z, s, 'codex', '/home/zm/x'), type: agents.typeScript(z, s, 2, 'hi\r'),
  paneSend: cli.paneSend(z, s, 2, 'a\nb', true), paneRead: cli.paneRead(z, s, 2, true), paneFocus: cli.paneFocus(z, s, 2),
  keys: pk.keysScript(z, s, 2, ['Ctrl c', 'Enter']), typeChars: pk.typeScript(z, s, 2, 'x'), write: pk.writeScript(z, s, 2, Uint8Array.of(27, 255)),
  watch: pw.watchScript(z, s, 2, true),
  hostZellijEnvironment: hs.hostZellijEnvironment(devProfile('/h', '/tmp')) + hs.listSessions(z),
  writeZellijHome: setup.writeZellijHome(devSide, '/home/zm', z), zellijWrapper: setup.zellijWrapperText(devSide, '/home/zm', z),
  paneShell: setup.paneShellText('/home/zm'), olderDevSpaces: ds.olderSpacesScript(3, [1]),
  cleanDevSpaces: ds.cleanSpacesScript([{ version: 0, holdServers: [12] }, { version: 2, holdServers: [] }], z, null),
  cleanDevSpacesHere: ds.cleanSpacesScript([{ version: 1, holdServers: [] }], null, { tmp: '/var/folders/x/T/' }),
});
for (const f of ['scripts/build.sh', 'scripts/release.sh', 'scripts/hold.sh']) scripts[f] = readFileSync(join(import.meta.dirname, '../..', f), 'utf8');

// SC2163: `export "$kv"` (login-proxy.sh) exports the NAME=value a login shell printed, on purpose.
const excluded = ['SC2163'];
// Findings that are known and harmless, in scripts that stay byte-identical to 0.2's.
const known = new Set([
  // `zellijBuild` sets `v` for both installs; only installZellij prints it.
  'installZellijFromInput:1:1: warning: v appears unused. Verify use (or export if used externally). [SC2034]',
]);
const dir = mkdtempSync('/tmp/zmS.');
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('every host script passes shellcheck', () => {
  const files = Object.entries(scripts).map(([name, text], i) => {
    const f = `${String(i)}.sh`;
    writeFileSync(join(dir, f), text);
    return [f, name] as const;
  });
  execFileSync('docker', ['pull', '-q', 'koalaman/shellcheck:stable'], { stdio: 'ignore' });
  const r = spawnSync('docker', ['run', '--rm', '-v', `${dir}:/mnt:ro`, 'koalaman/shellcheck:stable', '-s', 'sh', '-S', 'warning',
    '-e', excluded.join(','), '-f', 'gcc', ...files.map(([f]) => `/mnt/${f}`)], { encoding: 'utf8' });
  const named = Object.fromEntries(files);
  const found = r.stdout.split('\n').filter((l) => l !== '').map((l) => l.replace(/^\/mnt\/(\d+\.sh)/, (_m, f: string) => named[f] ?? f));
  expect(found.filter((l) => !known.has(l))).toEqual([]);
  // A known finding that went away should come off the list.
  expect([...known].filter((l) => !found.includes(l))).toEqual([]);
  expect(Object.keys(scripts).length).toBeGreaterThan(50);
});
