// Installing zellij on a host, for a Host and for Add Host's check alike: the host downloads it
// itself; when it can't, this Mac does (the relay) and sends it over ssh. Every run's output
// goes to install.log. Installs run over a connection of their own, so a reconnect of the
// master meanwhile doesn't cut them off.

import type { CommandResult } from '../core/command-result';
import { installZellijFromInput, installZellij as installZellijScript, zellijVersion } from '../core/host-setup';
import { afterHostInstall, afterRelayInstall, relayUnavailable, type ZellijInstall } from '../core/installs';
import { installEntry } from '../core/logs';
import { sshArgs, type SSHSetup } from '../core/ssh';
import type { LogFile } from './logs';
import { run } from './process';
import { zellijPackage, type Relay } from './relay';
import { sshPath } from './ssh-master';

/** Runs a script on a host over a connection of its own (no master); on This Mac, `sh -c`. */
export function runOnce(setup: SSHSetup | null, env: Record<string, string>, script: string,
  o: { timeoutMs: number; input?: Uint8Array }): Promise<CommandResult> {
  if (setup === null) return run('/bin/sh', ['-c', script], { env, ...o });
  return run(sshPath, sshArgs(setup, { kind: 'once', script }), { env, overSSH: true, ...o });
}

export interface InstallPlace {
  setup: SSHSetup | null;
  env: Record<string, string>;
  /** `uname -sm` there. */
  system: string;
  /** Its name, for messages. */
  place: string;
}

/** `step` hears which part is under way ("downloading it on this Mac"). */
export async function installZellij(p: InstallPlace, relay: Relay, log: LogFile, now: () => Date,
  step: (s: string) => void): Promise<ZellijInstall> {
  const what = `zellij ${zellijVersion}`;
  const r = await runOnce(p.setup, p.env, installZellijScript, { timeoutMs: 900_000 });
  await log.write(installEntry(now(), p.place, what, r));
  const first = afterHostInstall(r, p.system, p.place);
  if (first.kind !== 'relay') return first;

  step('downloading it on this Mac');
  const pkg = await zellijPackage(relay, first.build);
  if (!pkg.ok) return relayUnavailable(p.place, r, pkg.message, first.build, relay.displayFolder);
  step(p.setup === null ? 'installing' : 'sending it from this Mac');
  const sent = await runOnce(p.setup, p.env, installZellijFromInput(first.build, pkg.value.sha256),
    { timeoutMs: 1_800_000, input: pkg.value.archive });
  await log.write(installEntry(now(), p.place, `${what}, sent from this Mac`, sent));
  return afterRelayInstall(sent, p.place);
}
