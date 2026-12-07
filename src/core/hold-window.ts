// The protocols of hold the app speaks (docs/ISOLATION.md): its own, P, and the one before.
// hold's servers outlive the app, each with the binary it started with, so an update of the app
// meets servers of the release before, and must not cut them off.
//
// What the app does differently for a server of P − 1 lives here, and nowhere else. A feature
// an older server lacks is found from what the server says, never from the number: `m` goes
// only to a pane whose JSON has `attention`, and a server refuses a frame it doesn't know.
//
// The window moves with P. The change that raises `holdProtocol` (hold-frames.ts):
// - writes here what the app does for a server of the protocol it leaves (the new P − 1), and
//   sets `oldestSpoken` to it;
// - removes what spoke the one before that, and its sample;
// - records a session with the server it builds as test/fixtures/hold-p<P>/ (the app's side is
//   run against each sample: test/core/hold-window.test.ts).
// Until the first release nothing older than P was ever released, so `oldestSpoken` is P and a
// raise moves both: the dev profile ends an older version's servers by its data version.

import { holdProtocol } from './hold-frames';

/**
 * The oldest protocol the app speaks: P, or P − 1 once a release has shipped P − 1. The guard
 * (test/core/versions.test.ts) holds it to those two, and to one sample for each protocol
 * from it to P.
 */
export const oldestSpoken = 3;

/** The protocols the app opens a server of, both ends included. */
export interface HoldWindow { from: number; to: number }

export const holdWindow: HoldWindow = { from: oldestSpoken, to: holdProtocol };

/** A server by its protocol: spoken, or started by an older or a newer Tessera than this one speaks to. */
export type ServerStanding = 'spoken' | 'older' | 'newer';

export function serverStanding(protocol: number, window: HoldWindow = holdWindow): ServerStanding {
  return protocol < window.from ? 'older' : protocol > window.to ? 'newer' : 'spoken';
}

/** What a session outside the window says in the list, in place of its state. */
export const startedByOther = (s: 'older' | 'newer'): string => `Started by ${s === 'older' ? 'an older' : 'a newer'} Tessera`;

/** Why such a session isn't opened or written to. It keeps running until it is ended. */
export function notSpoken(s: 'older' | 'newer', session: string, host: string): string {
  return s === 'older'
    ? `${session} on ${host} was started by an older Tessera, which this one can no longer open. Its programs keep running: end the session when they are done, and start it again to use it here.`
    : `${session} on ${host} was started by a newer Tessera, which this one can't open. Use the newer Tessera for it, or end it and start it again here.`;
}
