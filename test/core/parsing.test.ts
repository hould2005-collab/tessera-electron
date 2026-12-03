import { describe, expect, test } from 'vitest';
import { createdToken, keyValues, listedBy, portInStatus, sessions, version } from '../../src/core/parsing';
import { shq } from '../../src/core/shell';

describe('parsing', () => {
  const ls = [
    'adventurous-galaxy [Created 2h 45m 13s ago]',
    '~∕code∕my [proj] [Created 3s ago] (current)',
    'old [Created 1d ago] (EXITED - attach to resurrect)',
    'No active zellij sessions found.',
  ].join('\n');
  test('list-sessions', () => {
    expect(sessions(ls)).toEqual([
      { name: 'adventurous-galaxy', exited: false, created: '2h 45m 13s ago' },
      { name: '~∕code∕my [proj]', exited: false, created: '3s ago' },
      { name: 'old', exited: true, created: '1d ago' },
    ]);
  });
  test('no sessions', () => { expect(sessions('No active zellij sessions found.')).toEqual([]); });
  test("a holder's list says whose it is", () => {
    expect(listedBy('zellij', sessions(ls)).map((s) => [s.name, s.holder, s.exited])).toEqual([
      ['adventurous-galaxy', 'zellij', false], ['~∕code∕my [proj]', 'zellij', false], ['old', 'zellij', true],
    ]);
  });
  const uuid = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
  test('token', () => { expect(createdToken(`token_3: ${uuid}\n`)).toEqual({ name: 'token_3', token: uuid }); });
  test('read-only token', () => { expect(createdToken(`token_4: ${uuid} (read-only)`)).toEqual({ name: 'token_4', token: uuid }); });
  test('error is not a token', () => {
    expect(createdToken("Error: the argument '--create-token' cannot be used with other arguments")).toBeNull();
  });
  test('usage is not a token', () => { expect(createdToken('Usage: zellij web [OPTIONS]')).toBeNull(); });
  test('status port', () => { expect(portInStatus('Web server is offline, checked: http://127.0.0.1:8082')).toBe(8082); });
  test('https port', () => { expect(portInStatus('online https://0.0.0.0:18082/')).toBe(18082); });
  test('version', () => { expect(version('zellij 0.46.1')).toEqual([0, 46, 1]); });
  test('key values', () => {
    expect(keyValues('home=/h\nzellij=/z b\nweird line\nversion=zellij 0.46.1'))
      .toEqual({ home: '/h', zellij: '/z b', version: 'zellij 0.46.1' });
  });
  test('shell quote', () => { expect(shq("a'b")).toBe("'a'\\''b'"); });
  // zellij 0.46.1's own output, as seen in Spike A.
  test('a token as zellij 0.46.1 prints it', () => {
    expect(createdToken(`Created token successfully\n\ntoken_2: ${uuid}\n`)).toEqual({ name: 'token_2', token: uuid });
  });
});
