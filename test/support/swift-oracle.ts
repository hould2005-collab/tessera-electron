// Small Swift programs that answer as 0.2 (or Foundation) does, compiled once and kept in the
// temp folder by the hash of their sources. Only where swiftc and the Swift repository are.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const swiftRepo = process.env.TESSERA_SWIFT ?? join(homedir(), 'WorkSpace', 'tessera');
const swiftc = '/usr/bin/swiftc';
export const haveSwiftc = existsSync(swiftc);

/** Whether the program can be built here: swiftc and every source file are present. */
export const canBuild = (sources: readonly string[]): boolean => haveSwiftc && sources.every((s) => existsSync(s));

/**
 * Runs `main` (top-level Swift) with `sources` beside it, `input` on stdin, and answers its
 * stdout parsed as JSON.
 */
export function swiftOracle(name: string, main: string, sources: readonly string[], input: unknown): unknown {
  const texts = sources.map((s) => readFileSync(s));
  const hash = createHash('sha256').update(main);
  for (const t of texts) hash.update(t);
  const dir = join(tmpdir(), `zm-oracle-${name}-${hash.digest('hex').slice(0, 16)}`);
  const bin = join(dir, name);
  if (!existsSync(bin)) {
    mkdirSync(dir, { recursive: true });
    const files = sources.map((s, i) => {
      const f = join(dir, basename(s));
      writeFileSync(f, texts[i] ?? '');
      return f;
    });
    writeFileSync(join(dir, 'main.swift'), main);
    execFileSync(swiftc, ['-o', `${bin}.part`, ...files, join(dir, 'main.swift')], { stdio: 'pipe' });
    renameSync(`${bin}.part`, bin);
  }
  return JSON.parse(execFileSync(bin, { input: JSON.stringify(input) }).toString());
}
