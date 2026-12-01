// Installing zellij and the agents on a host, and the relay: what to make of each run, and what
// to tell the user. The scripts are in host-setup.ts; the runs in src/host/installs.ts.
//
// zellij is installed by the host itself from GitHub. A host that can't reach it (clusters
// without internet) gets the release from this Mac instead, which downloads it into the relay
// folder, checks it, and sends it over ssh, where it is checked again.

import { summary, succeeded, type CommandResult } from './command-result';
import { cantDownloadStatus, releaseBase, zellijTarget, zellijVersion, type Agent, type ToolState } from './host-setup';
import { keyValues, version } from './parsing';
import { abbreviate } from './session-name';

/** The release's files for a build. */
export function relayFileNames(target: string): { archive: string; sum: string } {
  return { archive: `zellij-${target}.tar.gz`, sum: `zellij-${target}.sha256sum` };
}

/**
 * Where this Mac keeps the release files, in the profile's caches folder. Files of the same
 * names put there by hand (from the release page) are used too, once they pass the check.
 */
export function relayFolder(caches: string): string {
  return `${caches}/zellij-${zellijVersion}`;
}

/** The SHA-256 a `.sha256sum` file of the release gives, or null when it holds none. */
export function releaseSum(text: string): string | null {
  const first = text.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return /^[0-9a-f]{64}$/.test(first) ? first : null;
}

/** Where an install script put zellij (`installed=PATH`), or null when it didn't. */
export function installedPath(r: CommandResult): string | null {
  return succeeded(r) ? (keyValues(r.stdout).installed ?? null) : null;
}

export type ZellijInstall = { kind: 'installed' } | { kind: 'failed'; message: string; canRetry: boolean };

/** After the host tried to download zellij itself: done, bring it from this Mac, or failed. */
export function afterHostInstall(r: CommandResult, system: string, place: string): ZellijInstall | { kind: 'relay'; build: string } {
  if (installedPath(r) !== null) return { kind: 'installed' };
  const build = zellijTarget(system);
  if (r.status === cantDownloadStatus && build !== null) return { kind: 'relay', build };
  return failed(r, place);
}

/** After the Mac sent the release. */
export function afterRelayInstall(r: CommandResult, place: string): ZellijInstall {
  return installedPath(r) !== null ? { kind: 'installed' } : failed(r, place);
}

function failed(r: CommandResult, place: string): ZellijInstall {
  // 9: zellij has no build for the host's system; trying again won't change that.
  return { kind: 'failed', message: `Couldn't install zellij on ${place}: ${summary(r)}`, canRetry: r.status !== 9 };
}

/** Neither the host nor this Mac could get the release. */
export function relayUnavailable(place: string, hostRun: CommandResult, problem: string, build: string, displayFolder: string): ZellijInstall {
  const names = relayFileNames(build);
  return {
    kind: 'failed', canRetry: true,
    message: `${place} can't download zellij (${summary(hostRun)}), and neither can this Mac: ${problem}.\n\n`
      + `To install it anyway, put ${names.archive} and ${names.sum} from ${releaseBase} `
      + `in ${displayFolder} on this Mac, then try again.`,
  };
}

/** Whether the zellij in use is older than the one the app installs. */
export function zellijOutdated(have: string): boolean {
  const h = version(have), w = version(zellijVersion);
  if (h === null || w === null) return false;
  for (let i = 0; i < 3; i++) if (h[i] !== w[i]) return (h[i] ?? 0) < (w[i] ?? 0);
  return false;
}

/** What to tell the user after an agent's installer ran, from what the shell finds now. */
export function agentInstalled(a: Agent, host: string, r: CommandResult, found: ToolState | undefined, home: string, logDisplay: string): string {
  if (!succeeded(r)) return `Couldn't install ${a.title} on ${host}: ${summary(r)}\n\nThe installer's output is in ${logDisplay}.`;
  switch (found?.kind) {
    case 'onPath': return `${a.title} is installed on ${host}. Session ▸ New Agent Tab starts it.`;
    case 'offPath':
      return `${a.title} is installed on ${host} (${abbreviate(found.path, home)}), but its shell doesn't find it: that folder isn't on its PATH. Copy Shell Setup Prompt has an agent fix that.`;
    default: return `The ${a.title} installer finished, but ${a.command} isn't where it usually goes. Its output is in ${logDisplay}.`;
  }
}
