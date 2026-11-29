import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { HostConfig } from '../../src/core/host-config';
import { emptyState, parseState, stateText, swiftJSON, type SavedState } from '../../src/core/state-file';
import { canBuild, swiftOracle, swiftRepo } from '../support/swift-oracle';

const mac: HostConfig = { id: '6F1C2D3E-0A1B-4C5D-8E9F-001122334455', name: 'This Mac', kind: 'local', target: null, tokenName: 'token_3', fullAccess: false };
const server: HostConfig = { id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'server', kind: 'ssh', target: 'me@10.0.0.2', tokenName: null, fullAccess: true };
const sample = (): SavedState => ({
  hosts: [mac, server],
  folders: { [mac.id]: [{ path: '~/code/x', lastOpened: Date.UTC(2026, 10, 29, 7, 6, 40) }, { path: '~', lastOpened: null }], [server.id]: [] },
});

// What 0.2 wrote for that state (its fullAccess is 1.0's own key).
const written02 = `{
  "folders" : {
    "6F1C2D3E-0A1B-4C5D-8E9F-001122334455" : [
      {
        "lastOpened" : "2026-11-29T07:06:40Z",
        "path" : "~\\/code\\/x"
      },
      {
        "path" : "~"
      }
    ],
    "A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF" : [

    ]
  },
  "hosts" : [
    {
      "id" : "6F1C2D3E-0A1B-4C5D-8E9F-001122334455",
      "kind" : "local",
      "name" : "This Mac",
      "tokenName" : "token_3"
    },
    {
      "id" : "A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF",
      "kind" : "ssh",
      "name" : "server",
      "target" : "me@10.0.0.2"
    }
  ]
}`;

describe('state.json', () => {
  test('written as 0.2 writes it, with full access only when on', () => {
    const off = sample();
    off.hosts = off.hosts.map((h) => ({ ...h, fullAccess: false }));
    expect(stateText(off)).toBe(written02);
    expect(stateText(sample())).toBe(written02.replace('"id" : "A0B1', '"fullAccess" : true,\n      "id" : "A0B1'));
  });
  test('read back as written', () => {
    expect(parseState(stateText(sample()))).toEqual(sample());
    expect(parseState(written02)?.hosts[1]?.fullAccess).toBe(false);
  });
  test("what 0.2 accepts and 1.0 fills in", () => {
    // Lowercase ids, other keys, fractional seconds, an offset: 0.2's decoder takes them.
    const s = parseState('{"hosts":[{"id":"a0b1c2d3-e4f5-4677-8899-aabbccddeeff","name":"x","kind":"ssh","target":"x","extra":1}],'
      + '"folders":{"A":[{"path":"~","lastOpened":"2026-11-29T07:06:40.750Z"},{"path":"~/b","lastOpened":"2026-11-29T08:06:40+01:00"}]}}');
    expect(s?.hosts[0]).toEqual({ id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'x', kind: 'ssh', target: 'x', tokenName: null, fullAccess: false });
    expect(s?.folders.A?.map((f) => f.lastOpened)).toEqual([Date.UTC(2026, 10, 29, 7, 6, 40, 750), Date.UTC(2026, 10, 29, 7, 6, 40)]);
    // A key 0.2 would need is missing: 1.0 starts with what is there.
    expect(parseState('{"hosts":[]}')).toEqual(emptyState());
    expect(parseState('{}')).toEqual(emptyState());
  });
  test("what isn't a state", () => {
    for (const bad of ['', 'nope', '[]', 'null', '{"hosts":{}}', '{"hosts":[{"id":"not-a-uuid","name":"x","kind":"ssh"}]}',
      '{"hosts":[{"id":"A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF","name":"x","kind":"telnet"}]}',
      '{"folders":{"A":[{"path":"~","lastOpened":"yesterday"}]}}']) expect(parseState(bad)).toBeNull();
  });
  test('dates are written in whole seconds', () => {
    const s: SavedState = { hosts: [], folders: { A: [{ path: '~', lastOpened: Date.UTC(2026, 0, 2, 3, 4, 5, 999) }] } };
    expect(stateText(s)).toContain('"lastOpened" : "2026-01-02T03:04:05Z"');
  });
});

describe("Swift's pretty JSON", () => {
  test('spacing, empty containers, sorted keys, escapes', () => {
    expect(swiftJSON({}, '')).toBe('{\n\n}');
    expect(swiftJSON([], '')).toBe('[\n\n]');
    expect(swiftJSON({ b: [1, { x: null }], a: 'a/b', B: true }, '')).toBe(
      '{\n  "B" : true,\n  "a" : "a\\/b",\n  "b" : [\n    1,\n    {\n      "x" : null\n    }\n  ]\n}',
    );
    expect(swiftJSON('"\\\n\t\u0001\u007f\u2028é😀/', '')).toBe('"\\"\\\\\\n\\t\\u0001\u007f\u2028é😀\\/"');
    expect(swiftJSON({ gone: undefined }, '')).toBe('{\n\n}');
  });
});

// 0.2's own decoder and encoder, when swiftc and the Swift repository are here: 0.2 reads every
// file 1.0 writes, finds the same hosts, and writes it back byte for byte (minus 1.0's key).
const persistence = join(swiftRepo, 'Sources/ZellijManager/Persistence.swift');
const oracle = (texts: string[]) => swiftOracle(
  'state', readFileSync(join(import.meta.dirname, '../oracle/state-main.swift'), 'utf8'), [persistence], texts) as ({ text: string } | { error: string })[];

const names = ['This Mac', 'a/b', 'café', 'Café', '中文 😀', 'q"uote\\back', 'tab\tnew\nline', '\u0001\u001f\u007f', 'line\u2028sep', '', ' x '];
let seed = 20261129;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const hex = (n: number) => Array.from({ length: n }, () => pick('0123456789ABCDEF'.split(''))).join('');
const id = () => `${hex(8)}-${hex(4)}-4${hex(3)}-${pick(['8', '9', 'A', 'B'])}${hex(3)}-${hex(12)}`;

function generated(): SavedState {
  const hosts = Array.from({ length: Math.floor(rand() * 4) }, (): HostConfig => {
    const local = rand() < 0.3;
    return { id: id(), name: pick(names), kind: local ? 'local' : 'ssh', target: local ? null : pick(['me@h', 'alias', 'u@10.0.0.1:22', ...names]),
      tokenName: rand() < 0.5 ? null : `token_${String(Math.floor(rand() * 9))}`, fullAccess: rand() < 0.3 };
  });
  const folders = Object.fromEntries(hosts.filter(() => rand() < 0.8).map((h) => [h.id, Array.from({ length: Math.floor(rand() * 3) }, () => ({
    path: pick(['~', '~/code/x', '/srv/a b', `~/${pick(names)}`]),
    lastOpened: rand() < 0.3 ? null : Math.floor(rand() * 2_000_000_000) * 1000 + pick([0, 0, 1, 500, 999]),
  }))]));
  return { hosts, folders };
}

describe.skipIf(!canBuild([persistence]))("0.2's own decoder", () => {
  test('reads every state 1.0 writes and writes it back the same', () => {
    const states = [emptyState(), sample(), ...Array.from({ length: 60 }, generated)];
    const back = oracle(states.map(stateText));
    states.forEach((s, i) => {
      const r = back[i];
      const isolated: SavedState = { ...s, hosts: s.hosts.map((h) => ({ ...h, fullAccess: false })) };
      expect(r).toEqual({ text: stateText(isolated) });
      // And 1.0 reads what 0.2 wrote: the same state, the dates in whole seconds.
      const again = parseState(r && 'text' in r ? r.text : '');
      expect(again).toEqual({
        ...isolated,
        folders: Object.fromEntries(Object.entries(s.folders).map(([k, l]) => [k, l.map((f) => ({ ...f, lastOpened: f.lastOpened === null ? null : Math.floor(f.lastOpened / 1000) * 1000 }))])),
      });
    });
  }, 180_000);
  test("files 0.2 can't read", () => {
    const [noFolders, badID] = oracle(['{"hosts":[]}', '{"hosts":[{"id":"x","name":"x","kind":"ssh"}],"folders":{}}']);
    expect(noFolders && 'error' in noFolders).toBe(true);
    expect(badID && 'error' in badID).toBe(true);
  }, 180_000);
});
