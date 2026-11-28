import { describe, expect, test } from 'vitest';
import { localEnvironment } from '../../src/core/environment';
import { shq } from '../../src/core/shell';
import { shSyntaxError } from './sh-syntax';

describe('shq', () => {
  test('quotes plain text', () => { expect(shq('a b')).toBe("'a b'"); });
  test('quotes single quotes', () => { expect(shq("it's")).toBe(`'it'\\''s'`); });
  test('empty', () => { expect(shq('')).toBe("''"); });
});

describe('localEnvironment', () => {
  const env = {
    PATH: '/usr/bin:/custom', HOME: '/Users/me', ZELLIJ: '0', ZELLIJ_SESSION_NAME: 'mine',
    ZELLIJ_PANE_ID: '3', ELECTRON_RUN_AS_NODE: '1', VITE_X: 'y', npm_lifecycle_event: 'dev',
    NODE_OPTIONS: '--inspect', TESSERA_PROFILE: 'dev', KEEP: 'me', GONE: undefined,
  };
  const out = localEnvironment(env, '/Users/me', '/tmp/zd');

  test('leaves out the session it was started from', () => {
    for (const k of ['ZELLIJ', 'ZELLIJ_SESSION_NAME', 'ZELLIJ_PANE_ID', 'ELECTRON_RUN_AS_NODE', 'VITE_X',
      'npm_lifecycle_event', 'NODE_OPTIONS', 'TESSERA_PROFILE', 'GONE']) expect(out).not.toHaveProperty(k);
  });
  test('keeps the rest', () => { expect(out.KEEP).toBe('me'); expect(out.HOME).toBe('/Users/me'); });
  test('the profile sets its socket folder', () => { expect(out.ZELLIJ_SOCKET_DIR).toBe('/tmp/zd'); });
  test('PATH keeps its order and gains the install places once', () => {
    expect(out.PATH).toBe('/usr/bin:/custom:/opt/homebrew/bin:/usr/local/bin:/Users/me/.local/bin:'
      + '/Users/me/.cargo/bin:/bin:/usr/sbin:/sbin');
  });
  test('LANG defaults to UTF-8', () => { expect(out.LANG).toBe('en_US.UTF-8'); });
  test('no socket folder unless the profile has one', () => {
    expect(localEnvironment({ ZELLIJ_SOCKET_DIR: '/x' }, '/h')).not.toHaveProperty('ZELLIJ_SOCKET_DIR');
  });
});

describe('sh -n and dash -n', () => {
  test('a quoted value stays one word', () => {
    expect(shSyntaxError(`printf '%s\\n' ${shq("a'b \"c\" $(x) `y`")}`)).toBeNull();
  });
  test('catches a broken script', () => { expect(shSyntaxError('if then')).not.toBeNull(); });
});
