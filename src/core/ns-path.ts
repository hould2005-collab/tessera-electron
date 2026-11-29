// NSString's path functions, as 0.2 used them, without the file system.
import { graphemes, hasPrefix, same, splitWhere } from './text';

/** Without trailing slashes, but "/" stays "/". */
function trimSlashes(path: string): string {
  const t = path.replace(/\/+$/, '');
  return t === '' && path !== '' ? '/' : t;
}

/** `lastPathComponent`: "/a/b/" → "b", "/" → "/". */
export function lastPathComponent(path: string): string {
  const t = trimSlashes(path);
  return t === '/' ? '/' : t.slice(t.lastIndexOf('/') + 1);
}

/** `deletingLastPathComponent`: "/a//b/./c" → "/a/b/.", "/a" → "/", "a" → "". */
export function deletingLastPathComponent(path: string): string {
  const t = trimSlashes(path.replace(/\/{2,}/g, '/'));
  if (t === '/') return '/';
  const at = t.lastIndexOf('/');
  if (at < 0) return '';
  return at === 0 ? '/' : t.slice(0, at);
}

/** `pathExtension` of a path's last component: none after a leading dot, or with a space in it. */
export function pathExtension(path: string): string {
  const name = lastPathComponent(path);
  const cs = graphemes(name);
  const dot = cs.lastIndexOf('.');
  if (dot <= 0) return '';
  const ext = cs.slice(dot + 1).join('');
  return ext.includes(' ') ? '' : ext;
}

/**
 * `standardizingPath` without the file system: "//" and "." go, ".." goes up in an absolute
 * path, a trailing "/" goes. NSString also expands "~" and drops "/private" by looking at this
 * Mac, which 0.2 did for hosts' paths too, wrongly.
 */
export function standardizingPath(path: string): string {
  if (path === '') return '';
  const absolute = hasPrefix(path, '/');
  const all = splitWhere(path, (c) => c === '/');
  const parts: string[] = [];
  for (const part of all) {
    if (same(part, '.')) continue;
    if (same(part, '..') && absolute) { parts.pop(); continue; }
    parts.push(part);
  }
  // As NSString has it: "." and "./" give ".", and "/." and "/./" give "/.".
  if (parts.length === 0 && !absolute) return '.';
  if (parts.length === 0 && all.length > 0 && all.every((p) => same(p, '.'))) return '/.';
  return absolute ? `/${parts.join('/')}` : parts.join('/');
}

/** `appendingPathComponent`: one "/" between, none at the end ("/" stays "/"). */
export function appendingPathComponent(folder: string, name: string): string {
  if (folder === '') return name;
  const base = folder.replace(/\/+$/, '');
  return `${base}/${name}`.replace(/\/+$/, '') || '/';
}
