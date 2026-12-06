import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { hostZellijEnvironment } from '../../src/core/host-scripts';
import { devDataVersion, devProfile, standardProfile, testProfile } from '../../src/core/profile';
import { fetchProblem, loginAnswer, loginBody, pagesNeedReload, sessionCookie } from '../../src/core/web-sign-in';
import { shSyntaxError } from './sh-syntax';

const url = 'http://127.0.0.1:50123';
const now = Date.UTC(2026, 10, 29, 12, 0, 0);

describe('signing in', () => {
  test("the login's body", () => {
    expect(JSON.parse(loginBody('abc-123'))).toEqual({ auth_token: 'abc-123', remember_me: true });
  });

  test.each([
    [200, { kind: 'ok' }],
    [401, { kind: 'newToken' }],
    [500, { kind: 'refused', message: 'zellij web refused the login (HTTP 500).' }],
  ])('HTTP %i', (status, want) => { expect(loginAnswer(status)).toEqual(want); });

  test('the session cookie is always HttpOnly, SameSite=Strict, for the whole site', () => {
    expect(sessionCookie(['other=1; Path=/', 'session_token=f00d; Path=/x; SameSite=Lax; Max-Age=3600'], url, now)).toEqual({
      url, name: 'session_token', value: 'f00d', path: '/', httpOnly: true, sameSite: 'strict', expirationDate: now / 1000 + 3600,
    });
  });

  test("its lifetime is zellij's: Max-Age before Expires, or none", () => {
    expect(sessionCookie(['session_token=a; Expires=Sun, 29 Nov 2026 13:00:00 GMT; Max-Age=60'], url, now)?.expirationDate).toBe(now / 1000 + 60);
    expect(sessionCookie(['session_token=a; Expires=Sun, 29 Nov 2026 13:00:00 GMT'], url, now)?.expirationDate).toBe(now / 1000 + 3600);
    expect(sessionCookie(['session_token=a; HttpOnly'], url, now)?.expirationDate).toBeNull();
  });

  test('no session cookie', () => {
    expect(sessionCookie([], url, now)).toBeNull();
    expect(sessionCookie(['session_token=; Path=/', 'session_tokens=x'], url, now)).toBeNull();
  });

  test("pages load again when the port or the cookie changed (0.2 looked at the port only)", () => {
    const a = { port: 8082, cookie: 'a' };
    expect(pagesNeedReload(null, a)).toBe(true);
    expect(pagesNeedReload(a, { ...a })).toBe(false);
    expect(pagesNeedReload(a, { port: 8082, cookie: 'b' })).toBe(true);
    expect(pagesNeedReload(a, { port: 9000, cookie: 'a' })).toBe(true);
  });

  test("a fetch's failure in a line", () => {
    expect(fetchProblem(new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:1') }))).toBe('connect ECONNREFUSED 127.0.0.1:1');
    expect(fetchProblem(new Error('first\nlast\n'))).toBe('last');
    expect(fetchProblem('x')).toBe('x');
  });
});

describe("a profile's zellij socket folder on ssh hosts", () => {
  test('standard uses zellij\'s own, as 0.2 does: the scripts are unchanged', () => {
    expect(hostZellijEnvironment(standardProfile('/h', '/tmp'))).toBe('');
  });

  test('dev and test have their own, in /tmp, per user', () => {
    expect(hostZellijEnvironment(devProfile('/h', '/tmp'))).toBe(
      `ZELLIJ_SOCKET_DIR=/tmp/zm-dev${String(devDataVersion)}-$(id -u); export ZELLIJ_SOCKET_DIR\nmkdir -m 700 "$ZELLIJ_SOCKET_DIR" 2>/dev/null || true\n`);
    expect(hostZellijEnvironment(testProfile('/t', 9))).toContain('/tmp/zm-test-$(id -u)');
  });

  test('it runs, and makes the folder for this user only', () => {
    const text = hostZellijEnvironment(testProfile('/t', 9));
    expect(shSyntaxError(text)).toBeNull();
    const out = execFileSync('/bin/sh', ['-c', `${text}printf '%s ' "$ZELLIJ_SOCKET_DIR"; ls -ld "$ZELLIJ_SOCKET_DIR" | cut -c1-10; rmdir "$ZELLIJ_SOCKET_DIR"`], { encoding: 'utf8' });
    expect(out).toBe(`/tmp/zm-test-${String(process.getuid?.() ?? 0)} drwx------\n`);
  });

  test("web_server_bus fits in 98 bytes for any uid", () => {
    expect('/tmp/zm-test-4294967295/contract_version_1/web_server_bus'.length).toBeLessThanOrEqual(98);
  });
});
