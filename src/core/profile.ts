// What a build of the app touches outside itself. The standard profile is 0.2's, so a release
// finds the settings, host configs and permissions 0.2 left. dev and test have their own, so
// development never meets the user's sessions, nor the Swift app's web server, config.kdl or
// mac.sock.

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
   * Which ended sessions are shown. zellij keeps them in a cache that every socket folder
   * shares (docs/TESTING.md, Spike A), so dev and test show only those they started.
   */
  endedSessions: 'all' | 'own';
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

/** Releases: 0.2's identity. `tmp` is os.tmpdir(). */
export function standardProfile(home: string, tmp: string): Profile {
  return {
    name: 'standard',
    bundleId: 'local.zellij-manager',
    folders: macFolders(home, tmp, 'ZellijManager'),
    hostFolder: '.config/zellij-manager',
    webPort: null,
    zellijSocketDir: null,
    hostZellijSocketDir: null,
    endedSessions: 'all',
  };
}

/**
 * `npm run dev`. Its zellij socket folder is in the temp folder, as zellij's own is: a socket's
 * path (folder, `contract_version_1/`, session name) must fit in 104 bytes.
 */
export function devProfile(home: string, tmp: string): Profile {
  return {
    name: 'dev',
    bundleId: 'local.zellij-manager.dev',
    folders: macFolders(home, tmp, 'ZellijManager-dev'),
    hostFolder: '.config/zellij-manager-dev',
    webPort: 8182,
    zellijSocketDir: `${trimSlash(tmp)}/zm-dev`,
    hostZellijSocketDir: 'zm-dev',
    endedSessions: 'own',
  };
}

/** A test's: everything under `root`, a temp folder of its own, and a free port. */
export function testProfile(root: string, webPort: number): Profile {
  const r = trimSlash(root);
  return {
    name: 'test',
    bundleId: 'local.zellij-manager.test',
    folders: { support: `${r}/support`, chromium: `${r}/chromium`, logs: `${r}/logs`, caches: `${r}/caches`, temp: `${r}/temp` },
    hostFolder: '.config/zellij-manager-test',
    webPort,
    zellijSocketDir: `${r}/zellij`,
    hostZellijSocketDir: 'zm-test',
    endedSessions: 'own',
  };
}

/** What the host scripts need from the profile, and which build writes them. */
export interface HostSide {
  folder: string;
  webPort: number | null;
  /** Written into config.kdl, so `grep "Written by"` on a host says which build it has. */
  writtenBy: string;
}

export function hostSide(p: Profile, writtenBy: string): HostSide {
  // The scripts put the folder inside double quotes.
  if (!/^[A-Za-z0-9._/-]+$/.test(p.hostFolder)) throw new Error(`host folder ${p.hostFolder} needs quoting`);
  return { folder: p.hostFolder, webPort: p.webPort, writtenBy };
}

/** The `tessera` socket on this Mac. */
export function macSocket(p: Profile, home: string): string {
  return `${home}/${p.hostFolder}/sockets/mac.sock`;
}
