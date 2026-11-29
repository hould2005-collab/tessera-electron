import { dropFirst, count, hasPrefix, isNewline, graphemes, same, trimWhitespaceAndNewlines } from './text';

/**
 * One working directory <-> one zellij session.
 *
 * zellij refuses "/" in session names, so the session name is the directory's display path
 * ("~/code/proj") with every "/" replaced by U+2215 DIVISION SLASH: "~∕code∕proj". It reads
 * like the path in `zellij ls` and in the tab bar, and it converts back exactly.
 */
export const slash = '\u2215';

/** "~/code/proj" -> "~∕code∕proj" */
export function nameForDisplayPath(path: string): string {
  return path.replaceAll('/', slash);
}

/**
 * "~∕code∕proj" -> "~/code/proj". Null for names that are not paths (sessions this app did
 * not create, such as "dev" or "polite-pepper").
 */
export function displayPathForName(name: string): string | null {
  const isPath = same(name, '~') || hasPrefix(name, `~${slash}`) || hasPrefix(name, slash);
  return isPath ? name.replaceAll(slash, '/') : null;
}

/** Absolute path -> display path, using "~" for the host's home folder. */
export function abbreviate(absolute: string, home: string): string {
  const path = normalize(absolute);
  const h = normalize(home);
  if (h === '/' || h === '') return path;
  if (same(path, h)) return '~';
  if (hasPrefix(path, `${h}/`)) return `~${dropFirst(path, count(h))}`;
  return path;
}

/**
 * Display path or user input -> absolute path on the host. "~" and "~/x" expand against
 * `home`; a relative path is taken relative to home.
 */
export function expand(input: string, home: string): string {
  const p = normalize(input);
  if (same(p, '~')) return normalize(home);
  if (hasPrefix(p, '~/')) return normalize(`${home}/${dropFirst(p, 2)}`);
  if (hasPrefix(p, '/')) return p;
  return normalize(`${home}/${p}`);
}

/**
 * Trims whitespace, collapses repeated slashes and drops a trailing slash. Does not resolve
 * "." or ".." — the host's `cd && pwd` does that.
 */
export function normalize(input: string): string {
  let s = trimWhitespaceAndNewlines(input);
  while (s.includes('//')) s = s.replaceAll('//', '/');
  while (count(s) > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

/** Why a folder can't be mapped to a session name, or null if it can. */
export function problemWithDisplayPath(path: string): string | null {
  if (path === '') return 'The folder path is empty.';
  if (path.includes(slash)) return `The folder path contains “${slash}”, which this app uses in session names.`;
  if (graphemes(path).some(isNewline)) return 'The folder path contains a line break.';
  return null;
}

// CharacterSet.urlPathAllowed without "/?#%;", as 0.2 used.
const urlAllowed = /^[!$&'()*+,\-.0-9:=@A-Z_a-z~]$/;

/** Path segment for the web client URL: http://127.0.0.1:PORT/<this> */
export function urlPathComponent(name: string): string {
  let out = '';
  for (const ch of name) {
    if (urlAllowed.test(ch)) { out += ch; continue; }
    // Every character encodeURIComponent leaves alone is in the allowed set, so this escapes
    // all the rest, as UTF-8 in upper-case hex. A lone surrogate becomes U+FFFD.
    try { out += encodeURIComponent(ch); } catch { out += '%EF%BF%BD'; }
  }
  return out;
}
