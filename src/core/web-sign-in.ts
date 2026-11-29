// Signing in to a host's zellij web server, which the user never sees: a login token made on
// the host and kept in memory only, exchanged for the `session_token` cookie, which goes into
// the host's own cookie jar (one partition per host, so hosts never see each other's cookies).

import { lines, trimWhitespace } from './text';

export const loginPath = '/command/login';
/** Answers without signing in: the poll's check that the web server is up. */
export const versionPath = '/info/version';
export const cookieName = 'session_token';

export function loginBody(token: string): string {
  return JSON.stringify({ auth_token: token, remember_me: true });
}

/** What the login's HTTP status means. A 401 is a token revoked elsewhere: make a new one. */
export function loginAnswer(status: number): { kind: 'ok' } | { kind: 'newToken' } | { kind: 'refused'; message: string } {
  if (status === 200) return { kind: 'ok' };
  if (status === 401) return { kind: 'newToken' };
  return { kind: 'refused', message: `zellij web refused the login (HTTP ${String(status)}).` };
}

/** The cookie as the jar takes it (Electron's `cookies.set`). */
export interface WebCookie {
  url: string;
  name: string;
  value: string;
  path: string;
  httpOnly: boolean;
  sameSite: 'strict';
  /** Seconds since 1970, or null for a cookie that lasts while the app runs. */
  expirationDate: number | null;
}

/**
 * The session cookie from the login's Set-Cookie headers, for `url` (the tunnel's
 * http://127.0.0.1:port). It is always HttpOnly, SameSite=Strict and for the whole site,
 * whatever zellij sends; only its lifetime is zellij's.
 */
export function sessionCookie(setCookie: readonly string[], url: string, nowMs: number): WebCookie | null {
  for (const header of setCookie) {
    const [pair = '', ...attributes] = header.split(';');
    const eq = pair.indexOf('=');
    if (eq < 0 || trimWhitespace(pair.slice(0, eq)) !== cookieName) continue;
    const value = trimWhitespace(pair.slice(eq + 1));
    if (value === '') continue;
    let expirationDate: number | null = null;
    for (const a of attributes) {
      const i = a.indexOf('=');
      const k = trimWhitespace(i < 0 ? a : a.slice(0, i)).toLowerCase(), v = i < 0 ? '' : trimWhitespace(a.slice(i + 1));
      if (k === 'max-age' && /^-?\d+$/.test(v)) {
        expirationDate = Math.floor(nowMs / 1000) + Number(v);
        break;
      }
      if (k === 'expires') {
        const t = Date.parse(v);
        if (!Number.isNaN(t)) expirationDate = Math.floor(t / 1000);
      }
    }
    return { url, name: cookieName, value, path: '/', httpOnly: true, sameSite: 'strict', expirationDate };
  }
  return null;
}

/**
 * Open pages are loaded again after a connect when they'd talk to an old tunnel port or with an
 * old cookie. 0.2 compared only the port, so after This Mac reconnected (same port, new token)
 * its pages kept a cookie that no longer worked.
 */
export function pagesNeedReload(before: { port: number; cookie: string } | null, now: { port: number; cookie: string }): boolean {
  return before?.port !== now.port || before.cookie !== now.cookie;
}

/** The last line of an error, for "Could not reach the zellij web server: …". */
export function fetchProblem(e: unknown): string {
  const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : '';
  const text = cause !== '' ? cause : e instanceof Error ? e.message : String(e);
  return lines(text).map(trimWhitespace).filter((l) => l !== '').at(-1) ?? 'no answer';
}
