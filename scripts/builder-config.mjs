// electron-builder's config for one build: electron-builder.json with the bundle id, the output
// folder, and the version, build and commit in out/build-info.json, all kept as strings. Given
// on the command line (-c.x=y) its argument parser would take 1.10 for 1.1, and a commit such as
// 12345e1 for 123450.
//
//   node scripts/builder-config.mjs BUNDLE_ID OUTPUT_FOLDER CONFIG_TO_WRITE

import { readFileSync, writeFileSync } from 'node:fs';

const [bundleId, output, to] = process.argv.slice(2);
if (bundleId === undefined || output === undefined || to === undefined) {
  process.stderr.write('Usage: node scripts/builder-config.mjs BUNDLE_ID OUTPUT_FOLDER CONFIG_TO_WRITE\n');
  process.exit(2);
}
const config = JSON.parse(readFileSync('electron-builder.json', 'utf8'));
const info = JSON.parse(readFileSync('out/build-info.json', 'utf8'));
for (const key of ['version', 'build', 'commit']) {
  if (typeof info[key] !== 'string') throw new Error(`out/build-info.json has no ${key}`);
}
const written = {
  ...config,
  appId: bundleId,
  directories: { ...config.directories, output },
  extraMetadata: { ...config.extraMetadata, version: info.version },
  buildVersion: info.build,
  mac: {
    ...config.mac,
    bundleShortVersion: info.version,
    extendInfo: { ...config.mac?.extendInfo, TesseraCommit: info.commit },
  },
};
writeFileSync(to, `${JSON.stringify(written, null, 2)}\n`);
