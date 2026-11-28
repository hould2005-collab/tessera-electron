// node-pty's npm tarball ships spawn-helper without its exec bit, and npm doesn't run
// node-pty's own install script (allowScripts). Without it every pty spawn fails.
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const helper = join('node_modules', 'node-pty', 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
if (existsSync(helper)) chmodSync(helper, 0o755);
