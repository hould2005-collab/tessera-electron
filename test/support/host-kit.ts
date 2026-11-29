// A Host with stand-ins for the store: a cookie jar and events that record what they're given.
// Used by the This Mac and Docker suites alike.

import { randomUUID } from 'node:crypto';
import type { AgentPane } from '../../src/core/agents';
import type { HostState } from '../../src/core/connection';
import type { HostConfig } from '../../src/core/host-config';
import { hostSide, type Profile } from '../../src/core/profile';
import type { SSHSetup } from '../../src/core/ssh';
import type { WebCookie } from '../../src/core/web-sign-in';
import { Host, type HostDeps } from '../../src/host/host';
import { LogFile } from '../../src/host/logs';
import type { Fetch } from '../../src/host/web-sign-in';
import { freePort } from '../thismac/harness';

export interface Recorded {
  states: HostState[];
  listed: number;
  configs: HostConfig[];
  reloads: number;
  /** Each time the agents changed, what they became. */
  agents: ReadonlyMap<string, readonly AgentPane[]>[];
  /** Polls that brought nothing new. */
  quietPolls: number;
  cookies: WebCookie[];
  log: string[];
}

export interface Kit {
  host: Host;
  rec: Recorded;
  /** Waits until `f` is true, polling every 50 ms; throws after `ms` with what was recorded. */
  until(f: () => boolean, ms?: number): Promise<void>;
  /** The cookie in the jar now. */
  cookie(): WebCookie | null;
  installLog: LogFile;
}

export interface KitOptions {
  kind: 'local' | 'ssh';
  target?: string;
  profile: Profile;
  env: Record<string, string>;
  isolated?: SSHSetup['isolated'];
  pollMs?: number;
  freePort?: () => Promise<number>;
  fetch?: Fetch;
  tokenName?: string | null;
  /** The relay's fetch; by default every download fails, so no test downloads from GitHub. */
  downloads?: Fetch;
}

const noDownloads: Fetch = () => Promise.reject(new Error('no downloads in tests'));

export function hostKit(o: KitOptions): Kit {
  const rec: Recorded = { states: [], listed: 0, configs: [], reloads: 0, agents: [], quietPolls: 0, cookies: [], log: [] };
  let jar: WebCookie | null = null;
  const installLog = new LogFile(`${o.profile.folders.logs}/install.log`, 'install.log');
  const deps: HostDeps = {
    profile: o.profile,
    side: hostSide(o.profile, 'Tessera test'),
    env: o.env,
    isolated: o.isolated ?? null,
    cookies: {
      replace: (c) => { jar = c; rec.cookies.push(c); return Promise.resolve(); },
      clear: () => { jar = null; return Promise.resolve(); },
    },
    fetch: o.fetch ?? ((url, init) => fetch(url, init)),
    freePort: o.freePort ?? freePort,
    now: () => Date.now(),
    log: (l) => { rec.log.push(l); },
    installLog,
    downloads: o.downloads ?? noDownloads,
    timing: { pollMs: o.pollMs ?? 4000 },
  };
  const config: HostConfig = {
    id: randomUUID().toUpperCase(), name: o.kind === 'local' ? 'This Mac' : (o.target ?? 'host'), kind: o.kind,
    target: o.kind === 'local' ? null : (o.target ?? null), tokenName: o.tokenName ?? null, fullAccess: false,
  };
  const host = new Host(config, deps, {
    changed: (h) => {
      const last = rec.states.at(-1);
      if (JSON.stringify(last) !== JSON.stringify(h.state)) rec.states.push(h.state);
    },
    listed: () => { rec.listed += 1; },
    configChanged: (h) => { rec.configs.push(h.config); },
    reloadPages: () => { rec.reloads += 1; },
    agentsChanged: (h) => { rec.agents.push(h.agents); },
    agentsPolled: () => { rec.quietPolls += 1; },
  });
  const until = async (f: () => boolean, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!f()) {
      if (Date.now() > end) throw new Error(`timed out; states: ${JSON.stringify(rec.states)}; log: ${rec.log.join(' | ')}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  return { host, rec, until, cookie: () => jar, installLog };
}

export const isState = (h: Host, kind: HostState['kind']): boolean => h.state.kind === kind;
