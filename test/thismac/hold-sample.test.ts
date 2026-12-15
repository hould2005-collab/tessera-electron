// The recorded session with hold (test/support/hold-sample.ts), against the binary
// scripts/hold.sh built: the server it builds still says what the kept sample of its protocol
// has, as the app reads it. With TESSERA_RECORD_HOLD=1 the sample is written instead, which
// the change that raises the protocol (or adds a frame) does:
//
//   TESSERA_RECORD_HOLD=1 npx vitest run -c vitest.thismac.config.ts test/thismac/hold-sample.test.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { holdProtocol } from '../../src/core/hold-frames';
import { builtHold } from '../support/host-kit';
import { recordSample, understood, type HoldSample } from '../support/hold-sample';

const folder = join(import.meta.dirname, `../fixtures/hold-p${String(holdProtocol)}`);
const file = join(folder, 'session.json');

test("the server scripts/hold.sh builds says what the sample of the app's protocol has", async () => {
  const built = builtHold();
  expect(built.manifest.protocol).toBe(holdProtocol);
  const binary = join(built.binaries, `hold-darwin-${process.arch === 'arm64' ? 'arm64' : 'amd64'}`);
  const fresh = await recordSample(binary, built.manifest.protocol);
  if (process.env.TESSERA_RECORD_HOLD === '1') {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, `${JSON.stringify(fresh, null, 1)}\n`);
    writeFileSync(join(folder, 'understood.json'), `${JSON.stringify(understood(fresh), null, 1)}\n`);
  }
  if (!existsSync(file)) throw new Error(`No ${file}: record it with TESSERA_RECORD_HOLD=1 (see the top of this file).`);
  const kept = JSON.parse(readFileSync(file, 'utf8')) as HoldSample;
  expect(kept.protocol).toBe(holdProtocol);
  // Not byte for byte: process ids, times and how the output was cut differ each time.
  expect(understood(fresh, true)).toEqual(understood(kept, true));
});
