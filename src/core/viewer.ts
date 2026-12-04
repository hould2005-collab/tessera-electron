// The file viewer: what a file is, paths written in terminals, Markdown, the scripts that read
// files on a host, and where each pane is on screen.
import MarkdownIt from 'markdown-it';
import { asBool, asInt, asObject, asObjects, asString, parseJSON } from './json';
import { deletingLastPathComponent, lastPathComponent, pathExtension, standardizingPath } from './ns-path';
import { shq } from './shell';
import { graphemes, hasPrefix, hasSuffix, lastIndexOfCharacter, lowercased, same, splitWhere } from './text';
import { swiftInt } from './cli';

/** What a file is, for the viewer. `code` is source or plain text, with the highlighter's language. */
export type FileKind =
  | { kind: 'markdown' | 'html' | 'image' | 'pdf' | 'directory' | 'binary' }
  | { kind: 'code'; lang: string };

const codeLanguages: Readonly<Record<string, string>> = {
  swift: 'swift', py: 'python', pyi: 'python', rb: 'ruby', js: 'js', mjs: 'js', cjs: 'js',
  jsx: 'js', ts: 'ts', tsx: 'ts', vue: 'html', svelte: 'html', astro: 'html',
  go: 'go', rs: 'rust', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp',
  hh: 'cpp', m: 'objc', mm: 'objc', java: 'java', kt: 'kotlin', kts: 'kotlin',
  scala: 'scala', cs: 'csharp', php: 'php', lua: 'lua', sh: 'shell', bash: 'shell',
  zsh: 'shell', fish: 'shell', ps1: 'shell', sql: 'sql', json: 'json', jsonl: 'json',
  yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'toml', cfg: 'toml', conf: 'toml',
  xml: 'html', plist: 'html', svg: 'html', css: 'css', scss: 'css', sass: 'css', less: 'css',
  vim: 'vim', el: 'lisp', clj: 'lisp', hs: 'haskell', ml: 'ocaml', zig: 'zig', nim: 'nim',
  dart: 'dart', r: 'r', jl: 'julia', tex: 'tex', kdl: 'kdl', nix: 'nix', tf: 'hcl',
  proto: 'c', graphql: 'js', diff: 'diff', patch: 'diff', dockerfile: 'shell', mk: 'shell',
  cmake: 'shell', ex: 'ruby', exs: 'ruby', erl: 'haskell', gradle: 'kotlin', groovy: 'java',
  txt: 'text', log: 'text', csv: 'text', tsv: 'text', lock: 'text', env: 'shell', rst: 'text',
  org: 'text', ipynb: 'json', bib: 'tex',
};
const shellNames = new Set(['makefile', 'dockerfile', 'justfile', 'rakefile', 'gemfile', 'procfile', 'brewfile',
  '.zshrc', '.bashrc', '.profile', '.zprofile', '.bash_profile', '.gitignore', '.gitconfig', '.env']);
const textNames = new Set(['license', 'readme', 'changelog', 'authors', 'copying', 'todo']);

export function fileKind(path: string): FileKind {
  const name = lowercased(lastPathComponent(path));
  const ext = pathExtension(name);
  if (['md', 'markdown', 'mdx', 'mdown'].includes(ext)) return { kind: 'markdown' };
  if (['html', 'htm', 'xhtml'].includes(ext)) return { kind: 'html' };
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'ico', 'avif'].includes(ext)) return { kind: 'image' };
  if (ext === 'pdf') return { kind: 'pdf' };
  const lang = Object.hasOwn(codeLanguages, ext) ? codeLanguages[ext] : undefined;
  if (lang !== undefined) return { kind: 'code', lang };
  if (shellNames.has(name)) return { kind: 'code', lang: 'shell' };
  if (textNames.has(name)) return { kind: 'code', lang: 'text' };
  return ext === '' ? { kind: 'code', lang: 'text' } : { kind: 'binary' };
}

/** Text-like kinds are fetched whole, and shown as text even when the extension is unknown if the bytes look like text. */
export function isText(k: FileKind): boolean {
  return k.kind === 'markdown' || k.kind === 'html' || k.kind === 'code';
}

/** A path written in a terminal ("src/a.ts:42:7", "~/x.md") split into path, line and column. */
export interface PathToken { path: string; line: number | null; column: number | null }

export function pathToken(text: string): PathToken {
  let path = text;
  const numbers: number[] = [];
  // Up to two ":N" suffixes (line, column).
  for (let i = 0; i < 2; i++) {
    const colon = lastIndexOfCharacter(path, ':');
    if (colon < 0) break;
    const n = swiftInt(path.slice(colon + 1));
    if (n === null || colon === 0) break;
    numbers.unshift(n);
    path = path.slice(0, colon);
  }
  // "a/b.c#L42", from links.
  const hash = path.lastIndexOf('#L');
  const n = hash < 0 ? null : swiftInt(path.slice(hash + 2));
  if (n !== null) {
    numbers.splice(0, numbers.length, n);
    path = path.slice(0, hash);
  }
  return { path, line: numbers[0] ?? null, column: numbers[1] ?? null };
}

/**
 * The file an OSC 8 link names ("file:///docs/user%20guide.html"): its path, with no line, or
 * null for any other link. A link's host part names the machine the program ran on, which is
 * the terminal's own host, so it is left out.
 */
export function pathTokenFromFileURL(uri: string): PathToken | null {
  const m = /^file:(?:\/\/[^/?#]*)?([^?#]*)/i.exec(uri.trim());
  if (!m) return null;
  let path: string;
  try { path = decodeURIComponent(m[1] ?? ''); } catch { return null; }
  return hasPrefix(path, '/') ? { path, line: null, column: null } : null;
}

/** `&`, `<` and `>` as entities. */
export function escapeHTML(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** For an attribute value: `escapeHTML`, and `"` too. */
export function escapeAttribute(s: string): string {
  return escapeHTML(s).replaceAll('"', '&quot;');
}

const markdown = new MarkdownIt({ html: true });
// As 0.2 wrote them: struck text as <del>, and pictures loaded as they scroll in.
markdown.renderer.rules.s_open = () => '<del>';
markdown.renderer.rules.s_close = () => '</del>';
const image = markdown.renderer.rules.image;
markdown.renderer.rules.image = (tokens, i, options, env, self) => {
  tokens[i]?.attrSet('loading', 'lazy');
  return image ? image(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
};
// GitHub's task lists: "- [ ] x" and "- [x] x" as check boxes (0.2's page script did this).
markdown.core.ruler.after('inline', 'task-lists', (state) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const t = tokens[i], para = tokens[i - 1], item = tokens[i - 2];
    if (t?.type !== 'inline' || para?.type !== 'paragraph_open' || item?.type !== 'list_item_open') continue;
    const first = t.children?.[0];
    const m = first?.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null;
    if (!m || !first) continue;
    first.content = first.content.slice(m[0].length);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
    t.children?.unshift(box);
    item.attrJoin('class', 'task');
  }
});

/**
 * Markdown to HTML: CommonMark with GitHub's tables, strikethrough and task lists. Raw HTML is
 * kept; the page's policy keeps its scripts from running.
 */
export function markdownBody(source: string): string {
  let text = source;
  let html = '';
  // YAML front matter: shown as a quiet block rather than parsed as a rule and text.
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 4);
    if (end >= 0) {
      html += `<pre class="front-matter">${escapeHTML(text.slice(4, end))}</pre>\n`;
      text = text.slice(end + 5);
    }
  }
  return html + markdown.render(text);
}

/** "d" for a folder, "f SIZE MTIME" for a file, "none" otherwise. */
export function statScript(path: string): string {
  return `p=${shq(path)}
if [ -d "$p" ]; then echo d
elif [ -f "$p" ]; then echo "f $(stat -c '%s %Y' -- "$p" 2>/dev/null || stat -f '%z %m' -- "$p" 2>/dev/null)"
else echo none; fi`;
}

export interface FileInfo { isDirectory: boolean; size: number; stamp: string }

/** What `statScript` printed: a folder, a file with its size and stamp, or nothing there. */
export function parseStat(output: string): FileInfo | null {
  const parts = output.split(/\s+/).filter((p) => p !== '');
  switch (parts[0]) {
    case 'd': return { isDirectory: true, size: 0, stamp: '' };
    case 'f': return { isDirectory: false, size: Number.parseInt(parts[1] ?? '', 10) || 0, stamp: parts.slice(1).join(' ') };
    default: return null;
  }
}

/** The first `limit` bytes of a file, as is. */
export function readScript(path: string, limit: number): string {
  return `head -c ${String(limit)} -- ${shq(path)}`;
}

/**
 * Like `readScript`, but only for a file inside `root` once symlinks are followed, and not a
 * hidden one (no ".ssh", ".env"): what an HTML page may load.
 *
 * busybox's realpath takes `--` for a file: it prints the path, fails, and 0.2's fallback then
 * printed it a second time, so nothing was ever inside. Paths here are absolute, and one that
 * starts with "-" is made safe without `--`.
 */
export function readWithinScript(path: string, root: string, limit: number): string {
  return `real() {
  case "$1" in -*) set -- "./$1" ;; esac
  x=$(realpath "$1" 2>/dev/null) || x=$(readlink -f "$1" 2>/dev/null) || return 1
  [ -n "$x" ] && printf '%s\\n' "$x"
}
r=$(real ${shq(root)}) && p=$(real ${shq(path)}) || exit 3
case "$p" in "$r"/*) ;; *) exit 4 ;; esac
case "\${p#"$r"/}" in .*|*/.*) exit 4 ;; esac
[ -f "$p" ] || exit 3
head -c ${String(limit)} -- "$p"`;
}

/** Whether `path` is inside `root` and not hidden there, as text (symlinks aside). */
export function isWithin(path: string, root: string): boolean {
  const p = standardizingPath(path), r = standardizingPath(root);
  const prefix = hasSuffix(r, '/') ? r : `${r}/`;
  if (!hasPrefix(p, prefix)) return false;
  const rest = graphemes(p).slice(graphemes(prefix).length).join('');
  return !splitWhere(rest, (c) => c === '/').some((part) => hasPrefix(part, '.'));
}

/** "d\tNAME" / "f\tNAME" lines for the entries of a folder (hidden ones too). */
export function listScript(path: string): string {
  return `cd -- ${shq(path)} || exit 3
for f in * .[!.]* ..?*; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  if [ -d "$f" ]; then printf 'd\\t%s\\n' "$f"; else printf 'f\\t%s\\n' "$f"; fi
done`;
}

/** `listScript`'s lines, as entries. */
export function parseList(output: string): { name: string; isDirectory: boolean }[] {
  return output.split('\n').flatMap((line) => {
    const tab = line.indexOf('\t');
    return tab < 0 ? [] : [{ name: line.slice(tab + 1), isDirectory: line.slice(0, tab) === 'd' }];
  });
}

/** For each path that exists, a line "INDEX d" or "INDEX f". */
export function existScript(paths: readonly string[]): string {
  return paths.map((p, i) => `if [ -d ${shq(p)} ]; then echo '${String(i)} d'; elif [ -e ${shq(p)} ]; then echo '${String(i)} f'; fi\n`).join('')
    + 'true\n';
}

/** Opens a file in the user's $EDITOR in a floating pane of a session (`zellij edit`). */
export function editScript(z: string, session: string, path: string, line: number | null): string {
  return `${shq(z)} --session ${shq(session)} action edit --floating${line === null ? '' : ` --line-number ${String(line)}`}`
    + ` --cwd ${shq(deletingLastPathComponent(path))} -- ${shq(path)} 2>&1`;
}

/** Where a pane of a session is on screen, and the folder its shell is in. `pane`: hold's id for it, on the app's own page. */
export interface PaneSpot { x: number; y: number; width: number; height: number; cwd: string | null; focused: boolean; floating: boolean; pane?: number }

const holds = (s: PaneSpot, column: number, row: number) => column >= s.x && column < s.x + s.width && row >= s.y && row < s.y + s.height;

export function parsePaneSpots(json: string): PaneSpot[] {
  const panes = asObjects(parseJSON(json));
  if (!panes) return [];
  return panes.flatMap((p) => {
    if (asBool(p.is_plugin) === true || asBool(p.is_suppressed) === true) return [];
    // zellij's own `pane_cwd` first: `command_state`'s cwd is there only where the shell
    // reports it (zellij's shell integration), which many hosts don't have. A cwd another
    // machine reported (the pane runs ssh) isn't a folder on this host.
    const reported = asObject(asObject(p.command_state)?.cwd);
    const cwd = asBool(reported?.is_local) === false ? null : (asString(p.pane_cwd) ?? asString(reported?.path));
    return [{
      x: asInt(p.pane_x) ?? 0, y: asInt(p.pane_y) ?? 0, width: asInt(p.pane_columns) ?? 0, height: asInt(p.pane_rows) ?? 0,
      cwd, focused: asBool(p.is_focused) ?? false, floating: asBool(p.is_floating) ?? false,
    }];
  });
}

/**
 * Folders to try a relative path in, for a click at (column, row): the panes there (focused and
 * floating first), then every other pane's folder. A word whose pane is named (the app's own
 * page) is tried in that pane's folder first, wherever the page drew it.
 */
export function foldersAt(column: number, row: number, spots: readonly PaneSpot[], pane?: number): string[] {
  const rank = (s: PaneSpot) => (s.focused ? 0 : 2) + (s.floating ? 0 : 1);
  const named = pane === undefined ? [] : spots.filter((s) => s.pane === pane);
  const here = named.length > 0 ? named : spots.filter((s) => holds(s, column, row)).sort((a, b) => rank(a) - rank(b));
  const out: string[] = [];
  for (const s of [...here, ...spots]) {
    if (s.cwd !== null && !out.some((f) => same(f, s.cwd ?? ''))) out.push(s.cwd);
  }
  return out;
}
