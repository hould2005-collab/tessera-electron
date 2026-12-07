import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { agentLaunch } from '../../src/core/agent-launch';
import { localEnvironment } from '../../src/core/environment';
import * as hs from '../../src/core/host-scripts';
import * as setup from '../../src/core/host-setup';
import { chooseProfile, devDataVersion, devProfile, hostSide, macSocket, standardProfile, testProfile, type HostSide, type Profile } from '../../src/core/profile';
import { shSyntaxError } from './sh-syntax';

const std = hostSide(standardProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0 (build 1)');
const dev = hostSide(devProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0-dev');

describe('profiles', () => {
  const home = '/Users/me', tmp = '/var/folders/xy/abcdefghij0123456789abcdefgh/T/';
  const s = standardProfile(home, tmp), d = devProfile(home, tmp);
  test("standard has Tessera's own names", () => {
    expect([s.bundleId, s.folders.support, s.folders.logs, s.folders.caches, s.hostFolder, s.webPort, s.zellijSocketDir, macSocket(s, home)])
      .toEqual(['local.tessera', '/Users/me/Library/Application Support/Tessera', '/Users/me/Library/Logs/Tessera',
        '/Users/me/Library/Caches/Tessera', '.config/tessera', null, null, '/Users/me/.config/tessera/sockets/mac.sock']);
  });
  test('dev shares nothing outside with standard', () => {
    const outside = (p: Profile) => [p.bundleId, ...Object.values(p.folders), p.hostFolder, p.webPort ?? 8082, p.zellijSocketDir, macSocket(p, home)];
    const a = outside(s), b = outside(d);
    expect(b.filter((x) => a.includes(x))).toEqual([]);
  });
  test("dev's socket folder is in the temp folder", () => { expect(d.zellijSocketDir).toBe(`${tmp}zm-dev${String(devDataVersion)}`); });
  test('a session socket in it is no longer than in zellij\'s own', () => {
    // zellij's own on macOS: $TMPDIR/zellij-<uid>/; a version takes up to two digits.
    expect(`${devProfile(home, tmp, 99).zellijSocketDir ?? ''}/`.length).toBeLessThanOrEqual(`${tmp}zellij-501/`.length);
  });
  test('each dev data version has its own host folder and zellij; this Mac\'s folders are one, with the data in a folder of its own', () => {
    const at = (v: number) => devProfile(home, tmp, v);
    expect([at(3).bundleId, at(3).folders.support, at(3).folders.temp, at(3).hostFolder, at(3).zellijSocketDir, at(3).hostZellijSocketDir, macSocket(at(3), home)]).toEqual([
      'local.tessera.dev', '/Users/me/Library/Application Support/Tessera-dev', `${tmp}Tessera-dev`, '.config/tessera-dev-3',
      `${tmp}zm-dev3`, 'zm-dev3', '/Users/me/.config/tessera-dev-3/sockets/mac.sock']);
    const outside = (p: Profile) => [p.hostFolder, p.zellijSocketDir, p.hostZellijSocketDir, macSocket(p, home)];
    expect(outside(at(3)).filter((x) => outside(at(4)).includes(x))).toEqual([]);
    expect(outside(at(3)).filter((x) => outside(at(33)).includes(x))).toEqual([]);
    expect(at(3).folders).toEqual(at(4).folders);
  });
  test("the versions before Tessera's own names are found under 0.2's", () => {
    const at = (v: number) => devProfile(home, tmp, v);
    expect([at(2).folders.support, at(2).folders.temp, at(2).hostFolder, at(2).zellijSocketDir, at(2).hostZellijSocketDir, macSocket(at(2), home)]).toEqual([
      '/Users/me/Library/Application Support/ZellijManager-dev-2', `${tmp}ZellijManager-dev-2`, '.config/zellij-manager-dev-2',
      `${tmp}zm-dev2`, 'zm-dev2', '/Users/me/.config/zellij-manager-dev-2/sockets/mac.sock']);
    const outside = (p: Profile) => [...Object.values(p.folders), p.hostFolder, p.zellijSocketDir, p.hostZellijSocketDir];
    expect(outside(at(1)).filter((x) => outside(at(2)).includes(x))).toEqual([]);
    expect(outside(at(2)).filter((x) => outside(at(3)).includes(x))).toEqual([]);
  });
  test('version 0 is the dev profile from before versions, with no zellij home of its own', () => {
    const old = devProfile(home, tmp, 0);
    expect([old.folders.support, old.hostFolder, old.zellijSocketDir, old.hostZellijSocketDir, old.zellijHome])
      .toEqual(['/Users/me/Library/Application Support/ZellijManager-dev', '.config/zellij-manager-dev', `${tmp}zm-dev`, 'zm-dev', false]);
  });
  test('only dev gives zellij a home of its own', () => {
    expect([s.zellijHome, d.zellijHome, testProfile('/t', 9).zellijHome, hostSide(d, 'x').zellijHome]).toEqual([false, true, false, true]);
  });
  test('the profile at launch: dev unless packaged; test needs its folder and port', () => {
    const o = { home, tmp, packaged: false };
    const name = (env: Record<string, string>, packaged = false, bundleId: string | null = packaged ? 'local.tessera' : null) => {
      const l = chooseProfile(env, { ...o, packaged, bundleId });
      return typeof l === 'string' ? l : l.profile.name;
    };
    expect([name({}), name({}, true), name({ TESSERA_PROFILE: 'dev' }, true)]).toEqual(['dev', 'standard', 'dev']);
    expect(name({ TESSERA_PROFILE: 'standard' }, true)).toBe('standard');
    // The standard profile only in a release build, with 0.2's bundle id: never unpackaged, and
    // never the test builds, which must not meet the person's sessions.
    expect(name({ TESSERA_PROFILE: 'standard' })).toBe('The standard profile is for a packaged build: set TESSERA_PROFILE to dev or test.');
    expect(name({}, true, 'local.tessera.test')).toBe('This build is local.tessera.test, not local.tessera: set TESSERA_PROFILE to dev or test.');
    expect(name({}, true, null)).toBe('This build is unnamed, not local.tessera: set TESSERA_PROFILE to dev or test.');
    expect(name({ TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/r', TESSERA_TEST_PORT: '9000' }, true, 'local.tessera.test')).toBe('test');
    expect(name({ TESSERA_PROFILE: 'prod' })).toBe('TESSERA_PROFILE is prod: it can be standard, dev or test.');
    expect(name({ TESSERA_PROFILE: 'test', TESSERA_TEST_PORT: '9000' })).toBe('TESSERA_TEST_ROOT must be an absolute folder.');
    expect(name({ TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/tmp/zmT.1', TESSERA_TEST_PORT: '80' })).toBe('TESSERA_TEST_PORT must be a port above 1023.');
    const t = chooseProfile({ TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/tmp/zmT.1/', TESSERA_TEST_PORT: '9000', TESSERA_TEST_SSH: '/tmp/zmT.1/ssh' }, o);
    expect(t).toMatchObject({
      profile: { name: 'test', webPort: 9000, zellijSocketDir: '/tmp/zmT.1/zellij' }, home: '/tmp/zmT.1/home',
      ssh: { config: '/tmp/zmT.1/ssh/config', knownHosts: '/tmp/zmT.1/ssh/known_hosts', identity: '/tmp/zmT.1/ssh/id' },
      pasteboard: 'zm-test-9000',
    });
    expect(chooseProfile({ TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/r', TESSERA_TEST_PORT: '9000', TESSERA_TEST_PASTEBOARD: 'pb' }, o)).toMatchObject({ pasteboard: 'pb' });
    expect(chooseProfile({ TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/r', TESSERA_TEST_PORT: '9000', TESSERA_TEST_HOME: '/h' }, o)).toMatchObject({ home: '/h', ssh: null });
    expect(chooseProfile({}, o)).toMatchObject({ home, ssh: null, pasteboard: null });
  });
  test('the settings: UserDefaults for standard, a file for dev and test unless a packaged test build asks', () => {
    const o = { home, tmp, packaged: true, bundleId: 'local.tessera.test' };
    const test = { TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/r', TESSERA_TEST_PORT: '9000' };
    const settings = (env: Record<string, string>, packaged = true, bundleId: string | null = o.bundleId) => {
      const l = chooseProfile(env, { ...o, packaged, bundleId });
      return typeof l === 'string' ? l : l.settings;
    };
    expect([settings({}, true, 'local.tessera'), settings({ TESSERA_PROFILE: 'dev' }), settings(test), settings({ ...test, TESSERA_TEST_DEFAULTS: '1' })])
      .toEqual(['defaults', 'file', 'file', 'defaults']);
    expect(settings({ ...test, TESSERA_TEST_DEFAULTS: '0' })).toBe('file');
    // Never 0.2's domain (a release build run as test), nor Electron's own (unpackaged).
    const refused = 'TESSERA_TEST_DEFAULTS needs a packaged build with a test bundle id.';
    expect(settings({ ...test, TESSERA_TEST_DEFAULTS: '1' }, true, 'local.tessera')).toBe(refused);
    expect(settings({ ...test, TESSERA_TEST_DEFAULTS: '1' }, true, null)).toBe(refused);
    expect(settings({ ...test, TESSERA_TEST_DEFAULTS: '1' }, false, null)).toBe(refused);
  });
  test('test puts everything under its folder', () => {
    const t = testProfile('/tmp/zm-t1/', 18300);
    expect(Object.values(t.folders).every((f) => f.startsWith('/tmp/zm-t1/'))).toBe(true);
    expect(t.zellijSocketDir).toBe('/tmp/zm-t1/zellij');
  });
  test("a host folder the scripts would have to quote isn't taken", () => {
    expect(() => hostSide({ ...s, hostFolder: '.config/a "b"' }, 'x')).toThrow();
  });
});

describe('host setup: the parts that need no host', () => {
  test.each([
    ['Linux x86_64', 'x86_64-unknown-linux-musl'],
    ['Darwin arm64', 'aarch64-apple-darwin'],
    ['FreeBSD amd64', null],
  ])('zellij build for %s', (system, want) => { expect(setup.zellijTarget(system)).toBe(want); });
  const found = setup.parseTools('file_claude=/h/.local/bin/claude\nfile_codex=\nfile_agy=\nclaude=\ncodex=codex\nagy=\n');
  test('agent on disk but not on PATH', () => { expect(found.claude).toEqual({ kind: 'offPath', path: '/h/.local/bin/claude' }); });
  test('agent the shell finds (a function counts)', () => { expect(found.codex).toEqual({ kind: 'onPath' }); });
  test('agent not installed', () => { expect(found.agy).toEqual({ kind: 'missing' }); });
  test('⌘T: the last agent, when the host has it', () => { expect(setup.agentForNewTab('codex', found)).toBe('codex'); });
  test("⌘T: one the host has, when the last isn't on PATH", () => { expect(setup.agentForNewTab('claude', found)).toBe('codex'); });
  test("⌘T: one the host has, when the last isn't installed", () => { expect(setup.agentForNewTab('agy', found)).toBe('codex'); });
  test('⌘T: the last agent, before the host is checked', () => { expect(setup.agentForNewTab('claude', {})).toBe('claude'); });
  test('⌘T: nothing, when the host has no agent on PATH', () => {
    expect(setup.agentForNewTab('claude', { claude: { kind: 'missing' }, codex: { kind: 'offPath', path: '/x' }, agy: { kind: 'missing' } })).toBeNull();
  });
  test('host socket path', () => {
    expect(setup.socketPath(std, '/home/me', '1a2b3c4d')).toBe('/home/me/.config/tessera/sockets/1a2b3c4d.sock');
  });
  test('socket path fits a sockaddr', () => {
    for (const h of [std, dev]) expect(Buffer.byteLength(setup.socketPath(h, '/home/a-rather-long-user-name', '1a2b3c4d'))).toBeLessThan(104);
  });
  test("dev's tessera command looks in dev's sockets", () => {
    expect(setup.cliScript(dev)).toContain(`d="$HOME/.config/tessera-dev-${String(devDataVersion)}/sockets"`);
    expect(setup.cliScript(dev)).not.toContain('{{');
  });
  test("dev's terminals find dev's tessera first", () => {
    expect(setup.terminalEnvironment(dev)).toContain(`export PATH="$HOME/.config/tessera-dev-${String(devDataVersion)}/bin:$PATH"`);
  });
});

const previous = { pid: 42, canReuse: false, environment: { ZELLIJ_SOCKET_DIR: "/tmp/a b'c", TMPDIR: '/t/' } };
const scripts = (h: HostSide, label: string): [string, string][] => ([
  ['probe', hs.probe],
  ['web', hs.ensureWebServer(h, '/z z')],
  ['web-following', hs.ensureWebServer(h, '/z z', previous)],
  ['web-replacing', hs.ensureWebServer(h, '/z z', previous, true)],
  ['token', hs.freshToken('/z', "n'm")],
  ['token-first', hs.freshToken('/z', null)],
  ['create', hs.createSession(h, '/z', "~∕a'b", "/h/a'b")],
  ['folders', hs.listFolders('/tmp')],
  ['share', hs.shareSession('/z z', "n'm $x")],
  ['wait', hs.waitForClient('/z', "a'b")],
  ['tessera', setup.cliScript(h)],
  ['write-tessera', setup.writeCLI(h)],
  ['prepare-socket', setup.prepareSocket('/h/a b/.config/tessera/sockets/1a2b3c4d.sock')],
  ['config', setup.preferredShell + setup.writeConfig(h)],
  ['zellij-wrapper', setup.writeZellijHome(h, "/h/a b'c", "/opt/z $(x)/zellij")],
  ['install-zellij', setup.installZellij],
  ['install-zellij-input', setup.installZellijFromInput('x86_64-unknown-linux-musl', '0'.repeat(64))],
  ...setup.agents.map((a): [string, string] => [`install-${a.command}`, setup.installAgent(h, a)]),
  ['tools', setup.tools(h)],
  ['agent-codex', agentLaunch(h, 'codex')],
  ['agent-agy', agentLaunch(h, 'agy')],
] satisfies [string, string][]).map(([n, s]): [string, string] => [`${label} ${n}`, s]);

describe('the host scripts parse as sh and dash', () => {
  test.each([...scripts(std, 'standard'), ...scripts(dev, 'dev')])('%s', (_label, s) => { expect(shSyntaxError(s)).toBeNull(); });
});

// The config: written as is, zsh added, rewritten only when it changes, and valid for the local
// zellij (when there is one).
describe.each([['standard', std], ['dev', dev]] as const)('the %s config, written', (_name, h) => {
  const home = mkdtempSync(join(tmpdir(), 'zm-home-'));
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });
  const file = join(home, setup.configFile(h));
  const write = (side: HostSide, shell = '/bin/zsh') =>
    spawnSync('/bin/sh', ['-c', setup.preferredShell + setup.writeConfig(side)], { env: { HOME: home, PATH: '/usr/bin:/bin', SHELL: shell } }).status;

  test('written', () => { expect(write(h)).toBe(0); });
  test('as is', () => { expect(readFileSync(file, 'utf8').startsWith(`${setup.configText(h)}\n`)).toBe(true); });
  test('starts zsh: through bin/shell where zellij has a home of its own', () => {
    const text = readFileSync(file, 'utf8');
    if (h.zellijHome === true) expect(text).toContain(`\ndefault_shell "${home}/${setup.paneShell(h)}"\n`);
    else expect(text).toContain('\ndefault_shell "/bin/zsh"\n');
    // zellij would apply it to its own server too.
    expect(text).not.toContain('\nenv {');
  });
  test('says which build wrote it', () => { expect(readFileSync(file, 'utf8')).toContain(`\n// Written by ${h.writtenBy}.\n`); });
  test('sessions start locked', () => { expect(readFileSync(file, 'utf8')).toContain('\ndefault_mode "locked"\n'); });
  test('a locked client has a way out', () => {
    expect(readFileSync(file, 'utf8')).toContain('    locked {\n        bind "Ctrl Shift g" { SwitchToMode "normal"; }');
  });
  test('its web port', () => {
    const text = readFileSync(file, 'utf8');
    if (h.webPort === null) expect(text).not.toContain('web_server_port');
    else expect(text).toContain(`\nweb_server_port ${String(h.webPort)}\n`);
  });
  test('an odd build stamp is written literally', () => {
    expect(write({ ...h, writtenBy: "Tessera 9.9 (build 1, it's $(odd) `here`)" })).toBe(0);
    expect(readFileSync(file, 'utf8')).toContain("// Written by Tessera 9.9 (build 1, it's $(odd) `here`).\n");
  });
  test('not rewritten when unchanged', async () => {
    write(h);
    const before = statSync(file).mtimeMs;
    await new Promise((r) => setTimeout(r, 1100));
    write(h);
    expect(statSync(file).mtimeMs).toBe(before);
  });
  const zellij = ['/opt/homebrew/bin/zellij', '/usr/local/bin/zellij', `${homedir()}/.local/bin/zellij`].find((z) => existsSync(z));
  test.skipIf(zellij === undefined)('zellij accepts it', () => {
    write(h);
    const r = spawnSync(zellij ?? 'zellij', ['--config', file, 'setup', '--check'], { env: localEnvironment(process.env, homedir()), encoding: 'utf8' });
    expect(`${r.stdout}${r.stderr}`).toContain('Well defined');
  });
});

// config.kdl's keys (M7 step 2): Ctrl+Space and one key, as in tmux.
describe('the prefix', () => {
  /** A mode's block: each bind's keys and actions, with KDL's line continuations joined. */
  const binds = (text: string, head: string): { keys: string[]; actions: string }[] => {
    const block = new RegExp(`\\n {4}${head} \\{\\n([\\s\\S]*?)\\n {4}\\}\\n`).exec(text)?.[1];
    if (block === undefined) throw new Error(`no ${head}`);
    const joined = block.replace(/ \\\n\s*/g, ' ').replace(/\{\s+/g, '{ ').replace(/\s+\}/g, ' }');
    return [...joined.matchAll(/bind ((?:"(?:[^"\\]|\\.)*" ?)+)\{ ([^}]*) \}/g)].map((m) => ({
      keys: [...(m[1] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((k) => (k[1] ?? '').replace(/\\(.)/g, '$1')),
      actions: (m[2] ?? '').trim(),
    }));
  };
  const config = setup.standardConfig;
  const tmux = binds(config, 'tmux clear-defaults=true');
  const action = (key: string, list = tmux) => list.find((b) => b.keys.includes(key))?.actions;

  test('locked mode has it; twice sends it on', () => {
    expect(action('Ctrl Space', binds(config, 'locked'))).toBe('SwitchToMode "tmux";');
    expect(action('Ctrl Space')).toBe('Write 0; SwitchToMode "locked";');
  });
  test('every key typed after it is one thing, then locked: none waits, none closes', () => {
    const typed = [...Array(0x7f - 0x21).keys()].map((i) => String.fromCharCode(0x21 + i));
    for (const k of [...typed, 'Space', 'Tab', 'Backspace', 'Esc', 'Enter', 'Left', 'Right', 'Up', 'Down']) expect(action(k), k).toBeDefined();
    for (const b of tmux) {
      expect(b.actions, b.keys.join(' ')).toMatch(/SwitchToMode "(locked|renametab|scroll|resize)";( TabNameInput 0;)?$/);
      expect(b.actions).not.toMatch(/Close|Quit|Detach|SwapLayout/);
    }
    expect(action('c')).toBe('NewTab; SwitchToMode "locked";');
    expect(action('x')).toBe('SwitchToMode "locked";');
    expect(action('A')).toBe('SwitchToMode "locked";');
  });
  // Every way out that zellij's defaults give these modes goes to normal; each is ours instead.
  const zellij = ['/opt/homebrew/bin/zellij', '/usr/local/bin/zellij', `${homedir()}/.local/bin/zellij`].find((z) => existsSync(z));
  test.skipIf(zellij === undefined).each(['renametab', 'scroll', 'search', 'resize'])('%s ends in locked, whichever way out', (mode) => {
    const r = spawnSync(zellij ?? 'zellij', ['setup', '--dump-keybinds', 'default'], { env: localEnvironment(process.env, homedir()), encoding: 'utf8' });
    const defaults = r.stdout.replace(/\{primary\}/g, 'Ctrl').replace(/\{secondary\}/g, 'Alt');
    const own = binds(defaults, mode);
    // A shared block applies unless it names the mode; zellij's own shared ones name "locked" too.
    const shared = [...defaults.matchAll(/\n {4}shared_except ((?:"[^"]+" ?)+) \{\n/g)]
      .filter((m) => !(m[1] ?? '').toLowerCase().includes(`"${mode}"`))
      .flatMap((m) => binds(defaults, `shared_except ${m[1] ?? ''}`));
    const toNormal = [...own, ...shared].filter((b) => b.actions.includes('SwitchToMode "Normal"')).flatMap((b) => b.keys);
    expect(toNormal.length).toBeGreaterThan(0);
    const ours = binds(config, mode);
    for (const k of toNormal) expect(action(k, ours), `${mode} ${k}`).toMatch(/SwitchToMode "locked";$/);
  });
});

// bin/zellij and bin/shell: zellij in a home of its own, run here with stand-ins that say what
// they were given.
describe('the dev zellij, in its own home', () => {
  const home = mkdtempSync(join(tmpdir(), 'zm-home-'));
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });
  const real = join(home, "real zellij's");
  writeFileSync(real, '#!/bin/sh\nprintf \'%s|%s|%s|%s\\n\' "$HOME" "${XDG_CACHE_HOME-unset}" "${XDG_DATA_HOME-unset}" "$*"\n', { mode: 0o755 });
  const write = () => spawnSync('/bin/sh', ['-c', setup.writeZellijHome(dev, home, real)], { env: { HOME: home, PATH: '/usr/bin:/bin' } }).status;
  test('written, and not again when unchanged', async () => {
    expect(write()).toBe(0);
    const before = statSync(join(home, setup.zellijWrapper(dev))).mtimeMs;
    await new Promise((r) => setTimeout(r, 1100));
    expect(write()).toBe(0);
    expect(statSync(join(home, setup.zellijWrapper(dev))).mtimeMs).toBe(before);
  });
  test('runs the real zellij with its own home, and none of the XDG folders that come before it', () => {
    const r = spawnSync(join(home, setup.zellijWrapper(dev)), ['list-sessions', 'a b'], {
      env: { HOME: home, PATH: '/usr/bin:/bin', XDG_CACHE_HOME: '/c', XDG_DATA_HOME: '/d' }, encoding: 'utf8',
    });
    expect(r.stdout).toBe(`${home}/${setup.zellijHomeFolder(dev)}|unset|unset|list-sessions a b\n`);
    expect(statSync(join(home, setup.zellijHomeFolder(dev))).mode & 0o777).toBe(0o700);
  });
  test("bin/shell starts SHELL with the real home", () => {
    const shell = join(home, 'a shell');
    writeFileSync(shell, '#!/bin/sh\nprintf \'%s|%s\\n\' "$HOME" "$*"\n', { mode: 0o755 });
    const r = spawnSync(join(home, setup.paneShell(dev)), ['-l', 'x y'], { env: { HOME: '/elsewhere', PATH: '/usr/bin:/bin', SHELL: shell }, encoding: 'utf8' });
    expect(r.stdout).toBe(`${home}|-l x y\n`);
  });
  test('bin/shell never starts itself', () => {
    const own = join(home, setup.paneShell(dev));
    const r = spawnSync(own, ['-c', 'echo "$HOME $SHELL"'], { env: { HOME: '/elsewhere', PATH: '/usr/bin:/bin', SHELL: own }, encoding: 'utf8' });
    expect(r.stdout).toBe(`${home} /bin/sh\n`);
  });
  test("a home with a quote can't go in config.kdl, so nothing is written", () => {
    const odd = join(home, 'a"b');
    const r = spawnSync('/bin/sh', ['-c', setup.preferredShell + setup.writeConfig(dev)], { env: { HOME: odd, PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
    expect(r.status).toBe(5);
    expect(existsSync(join(odd, setup.configFile(dev)))).toBe(false);
  });
});
