// Day and Night in the sessions' zellij: which to tell, and when (`themeScript` tells one).
// The theme is the session's: every client draws it, also one that joins after it was told
// (checked with zellij 0.46.1's web client). So a session is told once per change, as soon as
// it runs. It is told only while the app has a terminal of it, not every session a host lists:
// one started by hand isn't the app's to change.

/** What the store says of a session now. */
export type ThemeState =
  /** Running, ours, and on a zellij that switches: tell it. */
  | 'tell'
  /** Not now (not running yet or any more, its terminal refused, its host not ready or its
   * zellij older than the app's): told again once it is 'tell', since a session that starts
   * again starts in Night. */
  | 'wait'
  /** Its host was removed. */
  | 'gone';

/** Where a session is, as the store's host says. */
export interface ThemeFacts {
  /** Undefined once the host is removed. */
  host: { ready: boolean; outdated: boolean; status: 'running' | 'exited' | 'closed' } | undefined;
  /** Its terminal was turned away: someone else's session. */
  refused: boolean;
}

export function themeState(f: ThemeFacts): ThemeState {
  if (f.host === undefined) return 'gone';
  // An older zellij keeps to Night (`nightOnlyConfig`).
  if (!f.host.ready || f.host.outdated || f.host.status !== 'running' || f.refused) return 'wait';
  return 'tell';
}

/**
 * Tries for one look before giving up until the page loads again: a session whose config pins
 * one theme takes the switch only once zellij has reloaded the config the connect wrote.
 */
export const themeTries = 3;

export class SessionThemes {
  /** Sessions the app has a terminal of, by the store's key. */
  private readonly shown = new Set<string>();
  /** The look each was last told: true for Night. */
  private readonly told = new Map<string, boolean>();
  /** Failed tries of a look, each told again at the next `due` until `themeTries`. */
  private readonly failures = new Map<string, { dark: boolean; n: number }>();

  /**
   * Its terminal page loaded, or moved to it (a switch in zellij's own session manager). Told
   * again: it may be a new session of the same name.
   */
  loaded(key: string): void {
    this.shown.add(key);
    this.told.delete(key);
    this.failures.delete(key);
  }

  /** Its terminal went away. */
  forget(key: string): void {
    this.shown.delete(key);
    this.told.delete(key);
    this.failures.delete(key);
  }

  /** The sessions to tell now that the look is `dark`, each marked told. */
  due(dark: boolean, state: (key: string) => ThemeState): string[] {
    const out: string[] = [];
    for (const k of [...this.shown]) {
      const s = state(k);
      if (s === 'gone') { this.forget(k); continue; }
      if (s === 'wait') { this.told.delete(k); continue; }
      if (this.told.get(k) === dark) continue;
      this.told.set(k, dark);
      out.push(k);
    }
    return out;
  }

  /** Telling it `dark` failed: it is due again, unless that was the last try of the look. */
  failed(key: string, dark: boolean): void {
    if (!this.shown.has(key)) return;
    const f = this.failures.get(key);
    const n = f?.dark === dark ? f.n + 1 : 1;
    this.failures.set(key, { dark, n });
    if (n < themeTries && this.told.get(key) === dark) this.told.delete(key);
  }
}
