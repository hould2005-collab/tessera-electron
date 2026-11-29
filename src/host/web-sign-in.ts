// The two requests the app makes to a host's zellij web server itself, through the tunnel (or
// straight to This Mac's): the login that gives the cookie, and the poll's check that it is up.

import { fetchProblem, loginAnswer, loginBody, loginPath, sessionCookie, versionPath, type WebCookie } from '../core/web-sign-in';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type LoginOutcome =
  | { kind: 'ok'; cookie: WebCookie }
  /** The token was revoked elsewhere: make a new one and try again. */
  | { kind: 'newToken' }
  | { kind: 'failed'; message: string }
  /** No answer at all: the tunnel or the server is down, or the host refused the forward. */
  | { kind: 'unreachable'; message: string };

export async function login(f: Fetch, base: string, token: string, nowMs: number): Promise<LoginOutcome> {
  let res: Response;
  try {
    res = await f(`${base}${loginPath}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: loginBody(token),
      redirect: 'manual', signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    return { kind: 'unreachable', message: `Could not reach the zellij web server: ${fetchProblem(e)}` };
  }
  await res.body?.cancel();
  const a = loginAnswer(res.status);
  if (a.kind === 'newToken') return a;
  if (a.kind === 'refused') return { kind: 'failed', message: a.message };
  const cookie = sessionCookie(res.headers.getSetCookie(), base, nowMs);
  return cookie === null ? { kind: 'failed', message: 'zellij web did not return a session cookie.' } : { kind: 'ok', cookie };
}

export async function webAnswers(f: Fetch, base: string): Promise<boolean> {
  try {
    const r = await f(`${base}${versionPath}`, { signal: AbortSignal.timeout(4000) });
    await r.body?.cancel();
    return r.status === 200;
  } catch {
    return false;
  }
}
