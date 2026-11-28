// One tsc run per folder, each with its own settings, so a folder can't use what its
// boundary leaves out (src/core: no Node, DOM or Electron).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const projects = ['.', 'src/core', 'src/host', 'src/app', 'src/main', 'src/preload', 'src/shims', 'src/renderer', 'test'];
const tsc = 'node_modules/.bin/tsc';
let failed = false;
for (const p of projects) {
  if (!existsSync(`${p}/tsconfig.json`) || !hasSources(p)) continue;
  try {
    execFileSync(tsc, ['-p', p], { stdio: 'inherit' });
  } catch {
    failed = true;
    console.error(`typecheck failed: ${p}`);
  }
}
process.exit(failed ? 1 : 0);

function hasSources(dir) {
  if (dir === '.') return true;
  return readdirSync(dir, { recursive: true }).some((f) => /\.tsx?$/.test(String(f)));
}
