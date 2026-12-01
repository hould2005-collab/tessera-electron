// "Open in Terminal": a `.command` file in the profile's temp folder, which macOS opens in the
// user's own terminal app. Opening it is the platform's (M3).

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachScript } from '../core/host-sessions';

/** Writes the file and returns its path. */
export function writeAttachFile(tempFolder: string, shownName: string, hostName: string, command: string): string {
  mkdirSync(tempFolder, { recursive: true, mode: 0o700 });
  const file = join(tempFolder, `attach-${randomBytes(4).toString('hex')}.command`);
  writeFileSync(file, attachScript(shownName, hostName, command), { mode: 0o700 });
  return file;
}
