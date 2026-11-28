// The port against 0.2 itself: test/oracle/cases.json holds generated inputs and what 0.2's
// ZMCore answered for them (test/oracle/generate.mjs). Every function here must answer the same.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as FC from '../../src/core/folder-completion';
import * as nav from '../../src/core/navigation';
import * as parsing from '../../src/core/parsing';
import * as names from '../../src/core/session-name';
import { shq } from '../../src/core/shell';

type Fn = (...args: never[]) => unknown;
const ported: Record<string, Fn> = {
  shq,
  sessions: parsing.sessions,
  createdToken: parsing.createdToken,
  portInStatus: parsing.portInStatus,
  version: parsing.version,
  keyValues: parsing.keyValues,
  nameForDisplayPath: names.nameForDisplayPath,
  displayPathForName: names.displayPathForName,
  abbreviate: names.abbreviate,
  expand: names.expand,
  normalize: names.normalize,
  problemWithDisplayPath: names.problemWithDisplayPath,
  urlPathComponent: names.urlPathComponent,
  fuzzyScore: nav.fuzzyScore,
  fuzzyTerms: nav.fuzzyTerms,
  ghostText: nav.ghostText,
  parsePaletteInput: nav.parsePaletteInput,
  splitTyped: FC.splitTyped,
  listed: FC.listed,
  matches: FC.matches,
  tab: FC.tab,
  target: FC.target,
};

interface Case { fn: string; args: unknown[]; want: unknown }
const { from, cases } = JSON.parse(readFileSync(join(import.meta.dirname, '../oracle/cases.json'), 'utf8')) as { from: string; cases: Case[] };

describe(`the port answers as 0.2 does (${from})`, () => {
  const byFn = Map.groupBy(cases, (c) => c.fn);
  for (const [fn, list] of byFn) {
    test(`${fn} (${list.length} cases)`, () => {
      const f = ported[fn];
      if (f === undefined) throw new Error(`not ported: ${fn}`);
      const wrong = list.flatMap((c) => {
        const got = (f as (...a: unknown[]) => unknown)(...c.args);
        return JSON.stringify(got) === JSON.stringify(c.want) || equalish(got, c.want) ? [] : [{ args: c.args, got, want: c.want }];
      });
      expect(wrong).toEqual([]);
    });
  }
});

// Objects compare without regard to key order.
function equalish(a: unknown, b: unknown): boolean {
  try { expect(a).toEqual(b); return true; } catch { return false; }
}
