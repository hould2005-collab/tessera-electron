// The tests' PATH without agent CLIs (test/support/agent-free.ts).
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { agentFreePath } from '../support/agent-free';

let root = '';
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const folder = (name: string, files: string[]): string => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const f of files) { writeFileSync(join(dir, f), '#!/bin/sh\n'); chmodSync(join(dir, f), 0o755); }
  return dir;
};

test("a folder holding an agent is replaced by links to the rest of it; others stay", () => {
  root = mkdtempSync(join(tmpdir(), 'zm-agent-free.'));
  const local = folder('local-bin', ['codex', 'zellij', 'claude-helper']);
  const brew = folder('brew-bin', ['git', 'agy']);
  const plain = folder('plain', ['ls']);
  const copies = join(root, 'copies');
  const path = agentFreePath(['', plain, local, brew].join(':'), copies);
  const dirs = path.split(':');
  expect(dirs[0]).toBe('');
  expect(dirs[1]).toBe(plain);
  expect(dirs[2]).toBe(join(copies, 'path-2'));
  expect(readdirSync(dirs[2] ?? '').sort()).toEqual(['claude-helper', 'zellij']);
  expect(readlinkSync(join(dirs[2] ?? '', 'zellij'))).toBe(join(local, 'zellij'));
  expect(readdirSync(dirs[3] ?? '')).toEqual(['git']);
  // Made again on the same root, as an app started again is: the same folders, nothing half-made.
  expect(agentFreePath(['', plain, local, brew].join(':'), copies)).toBe(path);
  expect(readdirSync(copies).sort()).toEqual(['path-2', 'path-3']);
});

test('an agent named in any case is left out, as the Mac finds it by any', () => {
  root = mkdtempSync(join(tmpdir(), 'zm-agent-free.'));
  const dir = folder('bin', ['Claude', 'codex', 'git']);
  expect(readdirSync(agentFreePath(dir, join(root, 'copies')))).toEqual(['git']);
});

test('a folder named like an agent is no agent', () => {
  root = mkdtempSync(join(tmpdir(), 'zm-agent-free.'));
  const dir = folder('bin', ['zellij']);
  mkdirSync(join(dir, 'codex'));
  expect(agentFreePath(dir, join(root, 'copies'))).toBe(dir);
});
