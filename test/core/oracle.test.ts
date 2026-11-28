// The port against 0.2 itself: test/oracle/cases.json holds generated inputs and what 0.2's
// ZMCore answered for them (test/oracle/generate.mjs). Every function here must answer the same.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as FC from '../../src/core/folder-completion';
import * as nav from '../../src/core/navigation';
import * as parsing from '../../src/core/parsing';
import * as preview from '../../src/core/path-preview';
import * as prompt from '../../src/core/setup-prompt';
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
  mayHoldSecrets: preview.mayHoldSecrets,
  previewWindow: preview.previewWindow,
  linesScript: (path: string, from: number, to: number) => preview.linesScript(path, [from, to]),
  previewLines: preview.previewLines,
  previewEntries: (list: [string, boolean][], limit: number) =>
    preview.previewEntries(list.map(([name, isDirectory]) => ({ name, isDirectory })), limit),
  modeScript: preview.modeScript,
  sshCommand: prompt.sshCommand,
  fillSetupPrompt: (template: string | null, host: string, ssh: string | null, system: string, zsh: string) =>
    prompt.fillSetupPrompt(template ?? prompt.defaultTemplate, { host, ssh, system, zsh }),
};

interface Case { fn: string; args: unknown[]; want: unknown }

// Where 1.0 deliberately answers differently from 0.2: the cases left out, and why.
const fixedIn10: Record<string, { why: string; skip: (args: unknown[]) => boolean }> = {
  previewLines: {
    why: '0.2 showed a file with \\r\\n line endings as one line (path-preview.test.ts)',
    skip: (args) => String(args[0]).includes('\r\n'),
  },
};
const { from, cases } = JSON.parse(readFileSync(join(import.meta.dirname, '../oracle/cases.json'), 'utf8')) as { from: string; cases: Case[] };

describe(`the port answers as 0.2 does (${from})`, () => {
  const byFn = Map.groupBy(cases, (c) => c.fn);
  for (const [fn, list] of byFn) {
    test(`${fn} (${list.length} cases)`, () => {
      const f = ported[fn];
      if (f === undefined) throw new Error(`not ported: ${fn}`);
      const wrong = list.filter((c) => fixedIn10[fn]?.skip(c.args) !== true).flatMap((c) => {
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
