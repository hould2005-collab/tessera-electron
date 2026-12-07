// `npm run check:agents`: Tessera against the agent CLIs installed on this Mac (Codex, agy,
// Claude Code), to catch a real CLI drifting from the stand-ins the everyday tests use
// (test/agents; docs/TESTING.md says what it covers). Never part of `npm run check` or CI: it
// depends on what this Mac has installed. Run it after a CLI updates and before a release.
//
// It builds the app and hold, runs the Vitest cases and then the Playwright restart, and ends
// with a line per CLI: the version it found and what passed. A CLI that isn't installed is
// skipped and said so. `TESSERA_CHECK_CODEX=/path/to/codex` (or AGY, CLAUDE) takes that program
// in place of what the PATH finds; `TESSERA_CHECK_CODEX=none` leaves Codex out. Every case runs
// in a HOME of its own under /tmp/zmT.*, in the test profile, with a stand-in model: no
// sign-in, no paid call.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = (name) => join('node_modules', '.bin', name);

function step(what, command, args, env = {}) {
  console.log(`\n== ${what}`);
  return spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } }).status === 0;
}

function stop(why) {
  console.error(`check:agents: ${why}`);
  process.exit(1);
}

if (!step('Building the app', bin('electron-vite'), ['build'])) stop('the app did not build.');
if (!step("Building hold's binaries", 'scripts/hold.sh', []) || !existsSync(join('out', 'hold', 'manifest.json'))) {
  stop('hold did not build. It needs Go 1.22 or later on the PATH.');
}

const dir = mkdtempSync(join(tmpdir(), 'check-agents.'));
/** Each CLI's describe title ("Codex 0.173.0 (~/.local/bin/codex)") with its cases' outcomes. */
const clis = new Map();
const add = (title, test, outcome) => {
  if (!clis.has(title)) clis.set(title, { passed: 0, skipped: 0, failed: [] });
  const c = clis.get(title);
  if (outcome === 'passed') c.passed++;
  else if (outcome === 'skipped') c.skipped++;
  else c.failed.push(test);
};
const missing = [];
try {
  const vitestJSON = join(dir, 'vitest.json');
  step('Vitest: test/agents/*.test.ts', bin('vitest'), ['run', '-c', 'vitest.agents.config.ts', '--reporter=verbose', '--reporter=json', `--outputFile.json=${vitestJSON}`]);
  if (existsSync(vitestJSON)) {
    for (const file of JSON.parse(readFileSync(vitestJSON, 'utf8')).testResults) {
      for (const r of file.assertionResults) {
        add(r.ancestorTitles[0] ?? file.name, r.title, r.status === 'passed' ? 'passed' : ['skipped', 'pending', 'todo'].includes(r.status) ? 'skipped' : 'failed');
      }
      // A file that failed before its cases ran (an import, a hook) has none to count.
      if (file.assertionResults.length === 0 && file.status === 'failed') add(file.name, 'the file itself', 'failed');
    }
  } else missing.push('Vitest');

  const playwrightJSON = join(dir, 'playwright.json');
  step('Playwright: test/agents/*.spec.ts', bin('playwright'), ['test', '--project=agents', '--reporter=list,json'], { PLAYWRIGHT_JSON_OUTPUT_FILE: playwrightJSON });
  if (existsSync(playwrightJSON)) {
    const walk = (suite, title) => {
      for (const spec of suite.specs ?? []) {
        for (const t of spec.tests) add(title ?? suite.title, spec.title, t.status === 'expected' || t.status === 'flaky' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed');
      }
      for (const s of suite.suites ?? []) walk(s, title ?? s.title);
    };
    const report = JSON.parse(readFileSync(playwrightJSON, 'utf8'));
    for (const file of report.suites) walk(file, undefined);
    for (const e of report.errors ?? []) add('Playwright', e.message?.split('\n')[0] ?? 'an error outside a case', 'failed');
  } else missing.push('Playwright');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('\n== Each CLI');
let failed = missing.length > 0;
for (const [title, c] of clis) {
  if (c.passed === 0 && c.failed.length === 0) {
    console.log(title.includes('so not checked') ? title : `${title}: skipped`);
    continue;
  }
  const said = [c.failed.length > 0 ? `${String(c.failed.length)} failed` : '', `${String(c.passed)} passed`, c.skipped > 0 ? `${String(c.skipped)} skipped` : ''];
  console.log(`${title}: ${said.filter((s) => s !== '').join(', ')}`);
  for (const t of c.failed) console.log(`  failed: ${t}`);
  if (c.failed.length > 0) failed = true;
}
for (const m of missing) console.log(`${m} gave no results.`);
process.exit(failed ? 1 : 0);
