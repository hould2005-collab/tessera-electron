// What a build of the app touches outside itself. The standard profile is 0.2's, so a release
// finds the settings, host configs and permissions 0.2 left. dev and test have their own, so
// development never meets the user's sessions, nor the Swift app's web server, config.kdl or
// mac.sock.

import type { Result } from './cli';
import type { HolderKind } from './holder';

export type ProfileName = 'standard' | 'dev' | 'test';

export interface Profile {
  name: ProfileName;
  bundleId: string;
  /** The app's own folders on this Mac. */
  folders: {
    /** state.json and Setup Prompt.md, as in 0.2. */
    support: string;
    /** Chromium's data, kept out of `support` so 0.2 finds only its own files there. */
    chromium: string;
    logs: string;
    caches: string;
    temp: string;
  };
  /** Where Download puts a host's files: the person's own Downloads, not the app's, or a test's. */
  downloads: string;
  /** The app's folder on this Mac and on every host, relative to the home folder. */
  hostFolder: string;
  /** The zellij web server's port, written into config.kdl. null leaves zellij's own, 8082. */
  webPort: number | null;
  /** ZELLIJ_SOCKET_DIR for this Mac's zellij. null is zellij's own. */
  zellijSocketDir: string | null;
  /**
   * The same on ssh hosts: `/tmp/<this>-<uid>` there (`hostZellijEnvironment` in
   * host-scripts.ts). null is zellij's own.
   */
  hostZellijSocketDir: string | null;
  /**
   * zellij runs with a home of its own, `zellij/` in the host folder (`bin/zellij`), and its
   * panes' shells with the real one (`bin/shell`) (dev). zellij keeps its sessions, the ones that ended and its login
   * tokens under HOME, which every socket folder shares, and on a Mac no other variable moves
   * them (docs/TESTING.md, Spike A).
   */
  zellijHome: boolean;
}

function macFolders(home: string, tmp: string, name: string): Profile['folders'] {
  const support = `${home}/Library/Application Support/${name}`;
  return {
    support,
    chromium: `${support}/Chromium`,
    logs: `${home}/Library/Logs/${name}`,
    caches: `${home}/Library/Caches/${name}`,
    temp: `${trimSlash(tmp)}/${name}`,
  };
}

function trimSlash(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/** 0.2's bundle id, so its UserDefaults domain. */
export const standardBundleId = 'local.zellij-manager';

/** Releases: 0.2's identity. `tmp` is os.tmpdir(). */
export function standardProfile(home: string, tmp: string): Profile {
  return {
    name: 'standard',
    bundleId: standardBundleId,
    folders: macFolders(home, tmp, 'ZellijManager'),
    downloads: `${home}/Downloads`,
    hostFolder: '.config/zellij-manager',
    webPort: null,
    zellijSocketDir: null,
    hostZellijSocketDir: null,
    zellijHome: false,
  };
}

/**
 * The dev profile's data version. Each has folders of its own, on this Mac and on hosts, and a
 * zellij of its own, so a new one starts empty: the dev app never reads an older one's data but
 * its hosts (`seededState`), and ends what an older one left (dev-spaces.ts). Raised with a
 * change that an older dev app's data can't take (AGENTS.md, rule 11).
 */
export const devDataVersion = 2;

/**
 * `npm run dev`, at a data version (`devDataVersion`; 0 is the one from before there were
 * versions, which had no zellij home). Its zellij socket folder is in the temp folder, as
 * zellij's own is: a socket's path (folder, `contract_version_1/`, session name) must fit in
 * 104 bytes.
 */
export function devProfile(home: string, tmp: string, version = devDataVersion): Profile {
  const n = version === 0 ? '' : String(version);
  return {
    name: 'dev',
    bundleId: 'local.zellij-manager.dev',
    folders: macFolders(home, tmp, version === 0 ? 'ZellijManager-dev' : `ZellijManager-dev-${n}`),
    downloads: `${home}/Downloads`,
    hostFolder: version === 0 ? '.config/zellij-manager-dev' : `.config/zellij-manager-dev-${n}`,
    webPort: 8182,
    zellijSocketDir: `${trimSlash(tmp)}/zm-dev${n}`,
    hostZellijSocketDir: `zm-dev${n}`,
    zellijHome: version > 0,
  };
}

/** A test's: everything under `root`, a temp folder of its own, and a free port. */
export function testProfile(root: string, webPort: number): Profile {
  const r = trimSlash(root);
  return {
    name: 'test',
    bundleId: 'local.zellij-manager.test',
    folders: { support: `${r}/support`, chromium: `${r}/chromium`, logs: `${r}/logs`, caches: `${r}/caches`, temp: `${r}/temp` },
    downloads: `${r}/downloads`,
    hostFolder: '.config/zellij-manager-test',
    webPort,
    zellijSocketDir: `${r}/zellij`,
    hostZellijSocketDir: 'zm-test',
    // Its own HOME on this Mac (`Launch.home`), and throwaway hosts: its suites call zellij as is.
    zellijHome: false,
  };
}

/** What the host scripts need from the profile, and which build writes them. */
export interface HostSide {
  folder: string;
  webPort: number | null;
  /** `Profile.zellijHome`; left out, false. */
  zellijHome?: boolean;
  /** Written into config.kdl, so `grep "Written by"` on a host says which build it has. */
  writtenBy: string;
  /** The host's zellij can't switch between Day and Night: config.kdl keeps to Night (`configText`). */
  nightOnly?: boolean;
  /**
   * Agents are looked for only under HOME, never in the Mac's own folders (test): a test's
   * HOME is its own, and an agent installed on the Mac (Codex.app's `codex`) must not run in it.
   */
  homeAgentsOnly?: boolean;
}

export function hostSide(p: Profile, writtenBy: string): HostSide {
  // The scripts put the folder inside double quotes.
  if (!/^[A-Za-z0-9._/-]+$/.test(p.hostFolder)) throw new Error(`host folder ${p.hostFolder} needs quoting`);
  return { folder: p.hostFolder, webPort: p.webPort, zellijHome: p.zellijHome, writtenBy, ...(p.name === 'test' ? { homeAgentsOnly: true } : {}) };
}

/** The `tessera` socket on this Mac. */
export function macSocket(p: Profile, home: string): string {
  return `${home}/${p.hostFolder}/sockets/mac.sock`;
}

/** What starts the app: a profile, the home folder its commands get, and a test's own ssh files. */
export interface Launch {
  profile: Profile;
  /** HOME for every command on this Mac, and where the app's sockets and `tessera` go. */
  home: string;
  /** The test profile's own ssh config, known hosts and key (`SSHSetup.isolated`). */
  ssh: { config: string; knownHosts: string; identity: string } | null;
  /**
   * The pasteboard ⌘V reads: null is the Mac's own. The test profile always has one of its own
   * (`TESSERA_TEST_PASTEBOARD`), so a test never reads the person's clipboard.
   */
  pasteboard: string | null;
  /**
   * Where the settings are kept. 'defaults' is UserDefaults, in the bundle's domain: 0.2's for
   * the standard profile. 'file' is a JSON file in the support folder, for dev and test, unless
   * `TESSERA_TEST_DEFAULTS=1` asks a packaged build with a test bundle id for UserDefaults.
   */
  settings: 'defaults' | 'file';
  /**
   * The holder new sessions start in. zellij, unless `TESSERA_HOLDER=hold` asks the dev or test
   * profile for Tessera's own (M7 step 5); the standard profile never reads it.
   */
  holder: HolderKind;
}

/** `TESSERA_HOLDER`'s values. */
export const holderKinds: readonly HolderKind[] = ['zellij', 'hold'];

/**
 * The holder new sessions start in, from `TESSERA_HOLDER`: read for the dev and test profiles
 * only, so a release keeps zellij whatever its environment says.
 */
export function chosenHolder(value: string | undefined, profile: ProfileName): Result<HolderKind> {
  if (profile === 'standard' || value === undefined || value === '') return { ok: true, value: 'zellij' };
  const kind = holderKinds.find((k) => k === value);
  return kind === undefined ? { ok: false, message: `TESSERA_HOLDER is ${value}: it can be ${holderKinds.join(' or ')}.` } : { ok: true, value: kind };
}

/**
 * The profile from the environment: `TESSERA_PROFILE=test` with `TESSERA_TEST_ROOT` and
 * `TESSERA_TEST_PORT` (and optionally `TESSERA_TEST_HOME`, `TESSERA_TEST_PASTEBOARD`,
 * `TESSERA_TEST_DEFAULTS` and `TESSERA_TEST_SSH`, a folder with `config`, `known_hosts` and
 * `id`); `dev`; or, unset, dev for an unpackaged build and standard for a packaged one.
 * `bundleId` is a packaged build's (null unpackaged). Only a packaged build with 0.2's bundle
 * id runs as the standard profile: its settings are that bundle's UserDefaults, and the test
 * builds, with their own id, must never meet the person's sessions. `TESSERA_HOLDER=hold`
 * (dev and test only) starts new sessions in Tessera's own holder. A string is the problem.
 */
export function chooseProfile(
  env: Readonly<Record<string, string | undefined>>,
  o: { home: string; tmp: string; packaged: boolean; bundleId?: string | null },
): Launch | string {
  const name = env.TESSERA_PROFILE ?? (o.packaged ? 'standard' : 'dev');
  switch (name) {
    case 'standard':
      if (!o.packaged) return 'The standard profile is for a packaged build: set TESSERA_PROFILE to dev or test.';
      if (o.bundleId !== standardBundleId) return `This build is ${o.bundleId ?? 'unnamed'}, not ${standardBundleId}: set TESSERA_PROFILE to dev or test.`;
      return { profile: standardProfile(o.home, o.tmp), home: o.home, ssh: null, pasteboard: null, settings: 'defaults', holder: 'zellij' };
    case 'dev': {
      const holder = chosenHolder(env.TESSERA_HOLDER, 'dev');
      if (!holder.ok) return holder.message;
      return { profile: devProfile(o.home, o.tmp), home: o.home, ssh: null, pasteboard: null, settings: 'file', holder: holder.value };
    }
    case 'test': {
      const root = env.TESSERA_TEST_ROOT ?? '', port = Number(env.TESSERA_TEST_PORT ?? '');
      if (!root.startsWith('/')) return 'TESSERA_TEST_ROOT must be an absolute folder.';
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return 'TESSERA_TEST_PORT must be a port above 1023.';
      const ssh = env.TESSERA_TEST_SSH;
      const defaults = env.TESSERA_TEST_DEFAULTS === '1';
      // The domain is the bundle's: never 0.2's (a release build run as test), nor Electron's own
      // (unpackaged).
      if (defaults && !(o.packaged && (o.bundleId ?? '').endsWith('.test'))) return 'TESSERA_TEST_DEFAULTS needs a packaged build with a test bundle id.';
      const holder = chosenHolder(env.TESSERA_HOLDER, 'test');
      if (!holder.ok) return holder.message;
      return {
        profile: testProfile(root, port),
        home: env.TESSERA_TEST_HOME ?? `${trimSlash(root)}/home`,
        ssh: ssh === undefined ? null : { config: `${ssh}/config`, knownHosts: `${ssh}/known_hosts`, identity: `${ssh}/id` },
        pasteboard: env.TESSERA_TEST_PASTEBOARD ?? `zm-test-${String(port)}`,
        settings: defaults ? 'defaults' : 'file',
        holder: holder.value,
      };
    }
    default: return `TESSERA_PROFILE is ${name}: it can be standard, dev or test.`;
  }
}
