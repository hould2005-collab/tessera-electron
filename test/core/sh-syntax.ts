import { execFileSync } from 'node:child_process';

/**
 * Checks a host script's syntax with the shells hosts may have: macOS's sh (bash) and dash,
 * which macOS also ships. Returns the first complaint, or null.
 */
export function shSyntaxError(script: string): string | null {
  for (const shell of ['/bin/sh', '/bin/dash']) {
    try {
      execFileSync(shell, ['-n'], { input: script, stdio: ['pipe', 'ignore', 'pipe'] });
    } catch (e) {
      const err = e as { stderr?: Buffer };
      return `${shell}: ${err.stderr?.toString().trim() ?? 'failed'}`;
    }
  }
  return null;
}
