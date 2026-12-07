// What the agents check (test/agents) does with panes and programs: a launch script's child
// with what goes over its stdio kept, and hold and zellij sessions of the test's own.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { readFacts, type PaneFacts } from '../../src/core/hold-frames';
import type { PipedChild } from '../../src/host/process';
import { holdBinary, until } from './installed';

/** A JSON-RPC message as it went over a program's stdio. */
export interface WireMessage { fromServer: boolean; msg: Record<string, unknown> }

/** A launch script's child, with every JSON line each way kept in `wire`. */
export function tapped(child: PipedChild, wire: WireMessage[]): PipedChild {
  let held = '';
  child.stdout.on('data', (b: Buffer) => {
    held += b.toString('utf8');
    for (let i = held.indexOf('\n'); i >= 0; i = held.indexOf('\n')) {
      const line = held.slice(0, i);
      held = held.slice(i + 1);
      if (line.startsWith('{')) wire.push({ fromServer: true, msg: JSON.parse(line) as Record<string, unknown> });
    }
  });
  const write = child.stdin.write.bind(child.stdin) as (chunk: unknown, ...rest: unknown[]) => boolean;
  child.stdin.write = ((chunk: unknown, ...rest: unknown[]) => {
    for (const line of String(chunk).split('\n')) if (line.startsWith('{')) wire.push({ fromServer: false, msg: JSON.parse(line) as Record<string, unknown> });
    return write(chunk, ...rest);
  }) as Writable['write'];
  return child;
}

/** A hold session of one pane running `command`, as the app's hold would start it, and what hold keeps of the pane. */
export function holdSession(root: string, env: Record<string, string>, folder: string, name: string, command: readonly string[]): {
  pane: () => { command: string[]; facts: PaneFacts | null; ended: boolean };
  kill: () => void;
} {
  const hold = holdBinary();
  const dir = join(root, 'hold');
  const h = (...args: string[]) => spawnSync(hold, args, { env, encoding: 'utf8', timeout: 20_000, cwd: folder });
  const made = h('new', '-d', dir, '-n', name, '-x', '120', '-y', '40', '-c', folder, '-l', join(root, 'hold.log'), '--', ...command);
  if (made.status !== 0) throw new Error(`hold new: ${made.stderr}`);
  const pane = () => {
    for (const line of h('list', '-d', dir).stdout.split('\n')) {
      if (line === '') continue;
      const s = JSON.parse(line) as { name?: string; panes?: { command?: string[]; attention?: unknown; ended?: boolean }[] };
      const p = s.name === name ? s.panes?.[0] : undefined;
      if (p !== undefined) return { command: p.command ?? [], facts: readFacts(p.attention), ended: p.ended === true };
    }
    return { command: [], facts: null, ended: true };
  };
  return { pane, kill: () => { h('kill', '-d', dir, '-n', name); } };
}

/** A zellij session in the test's own socket folder (`env`'s), started in the background, as the app starts one. */
export async function zellijSession(env: Record<string, string>, folder: string, name: string): Promise<{
  z: (...args: string[]) => { out: string; ok: boolean };
  /** A command pane running `command`, as `new-pane -- command` makes it. */
  newPane: (command: readonly string[]) => void;
  /** `list-panes --json --all`, as the app's poll reads it. */
  panesJSON: () => string;
  kill: () => void;
}> {
  const z = (...args: string[]) => {
    const r = spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, cwd: folder });
    return { out: `${r.stdout}${r.stderr}`, ok: r.status === 0 };
  };
  if (!z('attach', '--create-background', name).ok) throw new Error(`zellij couldn't start ${name}`);
  // An action sent the moment a session is created is dropped (docs/TESTING.md).
  await until('the session\'s shell', () => z('--session', name, 'action', 'list-panes', '--json', '--all').out.includes('"is_plugin": false'), 20_000);
  return {
    z,
    newPane: (command) => { if (!z('--session', name, 'action', 'new-pane', '--cwd', folder, '--', ...command).ok) throw new Error('new-pane failed'); },
    panesJSON: () => spawnSync('zellij', ['--session', name, 'action', 'list-panes', '--json', '--all'], { env, encoding: 'utf8', timeout: 20_000 }).stdout,
    kill: () => { z('kill-session', name); z('delete-session', '--force', name); },
  };
}
