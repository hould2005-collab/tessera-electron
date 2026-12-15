import { describe, expect, test } from 'vitest';
import type { HostConfig } from '../../src/core/host-config';
import { emptyState, parseState, stateText, type SavedState } from '../../src/core/state-file';

const mac: HostConfig = { id: '6F1C2D3E-0A1B-4C5D-8E9F-001122334455', name: 'This Mac', kind: 'local', target: null, tokenName: 'token_3', fullAccess: false };
const server: HostConfig = { id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'server', kind: 'ssh', target: 'me@10.0.0.2', tokenName: null, fullAccess: true };
const sample = (): SavedState => ({
  hosts: [mac, server],
  folders: { [mac.id]: [{ path: '~/code/x', lastOpened: Date.UTC(2026, 10, 29, 7, 6, 40) }, { path: '~', lastOpened: null }], [server.id]: [] },
});

const written = `{
  "hosts": [
    {
      "id": "6F1C2D3E-0A1B-4C5D-8E9F-001122334455",
      "name": "This Mac",
      "kind": "local",
      "tokenName": "token_3",
      "fullAccess": false
    },
    {
      "id": "A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF",
      "name": "server",
      "kind": "ssh",
      "target": "me@10.0.0.2",
      "fullAccess": true
    }
  ],
  "folders": {
    "6F1C2D3E-0A1B-4C5D-8E9F-001122334455": [
      {
        "path": "~/code/x",
        "lastOpened": "2026-11-29T07:06:40Z"
      },
      {
        "path": "~"
      }
    ],
    "A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF": []
  }
}
`;

// A state as 0.2 wrote it, which the owner may copy hosts from by hand (docs/ISOLATION.md).
const written02 = `{
  "folders" : {
    "6F1C2D3E-0A1B-4C5D-8E9F-001122334455" : [
      {
        "lastOpened" : "2026-11-29T07:06:40Z",
        "path" : "~\\/code\\/x"
      }
    ]
  },
  "hosts" : [
    {
      "id" : "6F1C2D3E-0A1B-4C5D-8E9F-001122334455",
      "kind" : "local",
      "name" : "This Mac",
      "tokenName" : "token_3"
    }
  ]
}`;

describe('state.json', () => {
  test("written in 1.0's own form: plain JSON, nulls left out", () => {
    expect(stateText(sample())).toBe(written);
    expect(stateText(emptyState())).toBe('{\n  "hosts": [],\n  "folders": {}\n}\n');
  });
  test('read back as written', () => {
    expect(parseState(stateText(sample()))).toEqual(sample());
    expect(parseState(stateText(emptyState()))).toEqual(emptyState());
  });
  test('read leniently: either case of id, other keys, fractional seconds, an offset, keys missing', () => {
    const s = parseState('{"hosts":[{"id":"a0b1c2d3-e4f5-4677-8899-aabbccddeeff","name":"x","kind":"ssh","target":"x","extra":1}],'
      + '"folders":{"A":[{"path":"~","lastOpened":"2026-11-29T07:06:40.750Z"},{"path":"~/b","lastOpened":"2026-11-29T08:06:40+01:00"}]}}');
    expect(s?.hosts[0]).toEqual({ id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'x', kind: 'ssh', target: 'x', tokenName: null, fullAccess: false });
    expect(s?.folders.A?.map((f) => f.lastOpened)).toEqual([Date.UTC(2026, 10, 29, 7, 6, 40, 750), Date.UTC(2026, 10, 29, 7, 6, 40)]);
    expect(parseState('{"hosts":[]}')).toEqual(emptyState());
    expect(parseState('{}')).toEqual(emptyState());
    // 0.2's file reads too, for hosts copied over by hand.
    expect(parseState(written02)).toEqual({
      hosts: [{ ...mac }], folders: { [mac.id]: [{ path: '~/code/x', lastOpened: Date.UTC(2026, 10, 29, 7, 6, 40) }] },
    });
  });
  test("what isn't a state", () => {
    for (const bad of ['', 'nope', '[]', 'null', '{"hosts":{}}', '{"hosts":[{"id":"not-a-uuid","name":"x","kind":"ssh"}]}',
      '{"hosts":[{"id":"A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF","name":"x","kind":"telnet"}]}',
      '{"folders":{"A":[{"path":"~","lastOpened":"yesterday"}]}}']) expect(parseState(bad)).toBeNull();
  });
  test('dates are written in whole seconds', () => {
    const s: SavedState = { hosts: [], folders: { A: [{ path: '~', lastOpened: Date.UTC(2026, 0, 2, 3, 4, 5, 999) }] } };
    expect(stateText(s)).toContain('"lastOpened": "2026-01-02T03:04:05Z"');
  });
});
