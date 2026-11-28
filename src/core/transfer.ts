// Moving files between this Mac and a host (pasting into a terminal, copying and downloading
// from one), and the shell channel the app's small commands go through.
import channelLoopSh from '../../assets/host/channel-loop.sh?raw';
import pasteFolderSh from '../../assets/host/paste-folder.sh?raw';
import placeSh from '../../assets/host/place.sh?raw';
import { agentInCommand, parsePanes } from './agents';
import { swiftInt } from './cli';
import { asBool, asInt, asObject, asObjects, asString, parseJSON, type JSONObject } from './json';
import { shq } from './shell';
import { graphemes, hasPrefix, isNewline, same, splitWhere } from './text';
import { base64Encode, utf8Decode, utf8Encode } from './utf8';

/**
 * A shell that stays open on a host, over the ssh master connection: the app's small commands
 * (path checks, previews, the agent poll) each cost one round trip through it, instead of a
 * new ssh client, a new channel and a new shell.
 *
 * Each request is one line, the script in base64. The host runs it with stdin from /dev/null
 * and answers `ZMR <status> <stdout bytes> <stderr bytes>` and then those bytes, so any output
 * (binary files too) comes back exactly. Requests are answered in order.
 */
export const channelReady = 'ZMREADY';

/**
 * What the host runs (`sh -c`). Each request's output goes to files of its own, so a daemon a
 * script starts can't write into a later answer. Its folder goes when the loop ends: at end of
 * input, or when the app closes the channel mid-request (the next write then raises SIGPIPE,
 * which is trapped like the others so the folder still goes).
 */
export const channelLoop: string = channelLoopSh;

export function channelRequest(script: string): Uint8Array {
  return utf8Encode(`${base64Encode(utf8Encode(script))}\n`);
}

export interface ChannelAnswer { status: number; out: Uint8Array; err: Uint8Array }

const readyMark = utf8Encode(`${channelReady}\n`);

function indexOfBytes(data: Uint8Array, mark: Uint8Array): number {
  outer: for (let i = 0; i + mark.length <= data.length; i++) {
    for (let j = 0; j < mark.length; j++) if (data[i + j] !== mark[j]) continue outer;
    return i;
  }
  return -1;
}

/** Swift's Int32(text). */
function int32(s: string): number | null {
  const n = swiftInt(s);
  return n !== null && n >= -2147483648 && n <= 2147483647 ? n : null;
}

/**
 * Splits what the host sends into answers. Anything before the ready line (a login script that
 * prints) is dropped.
 */
export class ChannelParser {
  private buffer = new Uint8Array(0);
  private ready = false;

  get isReady(): boolean { return this.ready; }

  feed(data: Uint8Array): ChannelAnswer[] {
    const joined = new Uint8Array(this.buffer.length + data.length);
    joined.set(this.buffer);
    joined.set(data, this.buffer.length);
    this.buffer = joined;
    if (!this.ready) {
      const at = indexOfBytes(this.buffer, readyMark);
      if (at < 0) {
        if (this.buffer.length > 1 << 16) this.buffer = this.buffer.slice(-readyMark.length);
        return [];
      }
      this.buffer = this.buffer.slice(at + readyMark.length);
      this.ready = true;
    }
    const answers: ChannelAnswer[] = [];
    for (;;) {
      const nl = this.buffer.indexOf(0x0a);
      if (nl < 0) break;
      const header = splitWhere(utf8Decode(this.buffer.subarray(0, nl)), (c) => c === ' ');
      const body = nl + 1;
      const status = int32(header[1] ?? ''), o = swiftInt(header[2] ?? ''), e = swiftInt(header[3] ?? '');
      // 0.2 crashed on negative sizes; the loop never sends them.
      if (header.length !== 4 || !same(header[0] ?? '', 'ZMR') || status === null || o === null || e === null || o < 0 || e < 0) {
        this.buffer = this.buffer.slice(body);   // not an answer: skip the line
        continue;
      }
      if (this.buffer.length - body < o + e) break;
      answers.push({ status, out: this.buffer.slice(body, body + o), err: this.buffer.slice(body + o, body + o + e) });
      this.buffer = this.buffer.slice(body + o + e);
    }
    return answers;
  }
}

/** Bigger than this, a copy to the Mac's clipboard is refused (Download instead). */
export const copyLimit = 200_000_000;
/** Bigger than this, a paste asks first. */
export const pasteAskAbove = 500_000_000;

/**
 * Where on the host a paste goes:
 *  - `folder`: the pane's folder, so the files land where the shell is, as a paste in Finder
 *    would;
 *  - `temporary`: a new folder under ~/.cache/tessera/paste, for an agent or a program to read
 *    without adding files to the project. Old ones go after a week.
 */
export type Place = { kind: 'folder'; path: string } | { kind: 'temporary' };

/**
 * What pasting into a pane does by default: a shell at its prompt gets the files in its folder;
 * an agent or any other program gets paths to temporary copies (on this Mac, the files' own
 * paths).
 */
export function placeFor(pane: FocusedPane | null): Place {
  return pane?.kind === 'shell' && pane.cwd !== null ? { kind: 'folder', path: pane.cwd } : { kind: 'temporary' };
}

/**
 * Reads a tar stream on stdin whose top-level entries are "0/NAME", "1/NAME", … (one item each)
 * and moves every item into the place under its own name, or "NAME-2.EXT" when that's taken;
 * nothing is overwritten. Prints the final absolute paths, one per line.
 */
export function placeScript(place: Place): string {
  const dest = place.kind === 'folder' ? `dest=${shq(place.path)}\nmkdir -p "$dest" || exit 4` : pasteFolderSh;
  return `${dest}\n${placeSh}`;
}

/** A file's bytes, to stdout. */
export function catScript(path: string): string {
  return `cat -- ${shq(path)}`;
}

/**
 * `NSString.standardizingPath` without the file system: "//" and "." go, ".." goes up in an
 * absolute path, a trailing "/" goes. 0.2 also expanded "~" and dropped "/private" by looking
 * at this Mac, which was wrong for a host's path.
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

/** NSString's deletingLastPathComponent and lastPathComponent, for a standardized path. */
function splitLast(path: string): { parent: string; name: string } {
  if (path === '/') return { parent: '/', name: '/' };
  const at = path.lastIndexOf('/');
  if (at < 0) return { parent: '', name: path };
  return { parent: at === 0 ? '/' : path.slice(0, at), name: path.slice(at + 1) };
}

/** A folder as a tar stream with one top-level entry, "./NAME". */
export function tarScript(path: string): string {
  const { parent, name } = splitLast(standardizingPath(path));
  return `cd -- ${shq(parent === '' ? '/' : parent)} && tar -cf - ./${shq(name)}`;
}

/** Size in KB of a file or folder (`du -sk`), first field of the output. */
export function sizeScript(path: string): string {
  return `du -sk -- ${shq(path)} 2>/dev/null`;
}

/**
 * A name for `name` in a folder where `taken` says which are used: "name 2.ext", "name 3.ext"…,
 * as Finder does. A leading dot doesn't start an extension (".env 2").
 */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name;
  const cs = graphemes(name);
  const dot = cs.lastIndexOf('.');
  const stem = dot > 0 ? cs.slice(0, dot).join('') : name;
  const ext = dot > 0 ? cs.slice(dot).join('') : '';
  let k = 2;
  while (taken(`${stem} ${String(k)}${ext}`)) k++;
  return `${stem} ${String(k)}${ext}`;
}

/**
 * The pane a terminal shows as focused, and what runs in it:
 *  - `kind`: a coding agent, a shell at its prompt, or any other program (an editor, a REPL,
 *    ssh to elsewhere);
 *  - `cwd`: its folder, when it's on this host;
 *  - `command`: what runs in it, for messages ("vim", "codex").
 */
export interface FocusedPane {
  id: number;
  kind: 'agent' | 'shell' | 'program';
  cwd: string | null;
  command: string | null;
}

const shells = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'ksh', 'tcsh', 'csh', 'nu', 'xonsh', 'elvish', '-zsh', '-bash', '-sh']);

/** Script printing `list-clients`, a record separator line, and `list-panes --json`. */
export function focusedPaneScript(z: string, session: string): string {
  return `${shq(z)} --session ${shq(session)} action list-clients 2>/dev/null; printf '\\036\\n'; `
    + `${shq(z)} --session ${shq(session)} action list-panes --json 2>/dev/null`;
}

/** Character.isWhitespace: its first scalar is White_Space. */
const isWhitespace = (c: string): boolean => /^\p{White_Space}/u.test(c);

/**
 * The pane focused for this app's client. `output` is the script's; with more than one client
 * attached, the one whose focused pane holds the terminal's cursor (in screen cells) is this
 * app's. Null when it can't be told.
 */
export function parseFocusedPane(output: string, session: string, cursor: { x: number; y: number } | null): FocusedPane | null {
  const parts = output.split('\u001e\n');
  if (parts.length !== 2) return null;
  const [clients = '', json = ''] = parts;
  const panes = asObjects(parseJSON(json));
  if (!panes) return null;
  const terminal = (p: JSONObject) => asBool(p.is_plugin) !== true;
  const ids = splitWhere(clients, isNewline).slice(1).flatMap((line) => {
    const fields = splitWhere(line, isWhitespace);
    const f = fields[1];
    if (f === undefined || !hasPrefix(f, 'terminal_')) return [];
    const id = swiftInt(graphemes(f).slice('terminal_'.length).join(''));
    return id === null ? [] : [id];
  });
  const candidates = [...new Set(ids)].sort((a, b) => a - b);
  let pick: number | null = null;
  if (candidates.length === 1) {
    pick = candidates[0] ?? null;
  } else if (cursor) {
    const holding = panes.filter((p) => {
      const id = asInt(p.id), x = asInt(p.pane_content_x), y = asInt(p.pane_content_y);
      const w = asInt(p.pane_content_columns), h = asInt(p.pane_content_rows);
      if (!terminal(p) || id === null || !candidates.includes(id) || x === null || y === null || w === null || h === null) return false;
      return cursor.x >= x && cursor.x < x + w && cursor.y >= y && cursor.y < y + h;
    });
    pick = holding.length === 1 ? asInt(holding[0]?.id) : null;
  }
  if (pick === null) return null;
  const id = pick;
  const pane = panes.find((p) => terminal(p) && asInt(p.id) === id);
  if (!pane) return null;

  const state = asObject(pane.command_state);
  const cwdInfo = asObject(state?.cwd);
  // A cwd another machine reported (the pane runs ssh) isn't a folder here.
  const elsewhere = asBool(cwdInfo?.is_local) === false;
  const cwd = elsewhere ? null : (asString(pane.pane_cwd) ?? asString(cwdInfo?.path));
  const running = asString(asObject(asObject(state?.running)?.command)?.text);
  const program = running === null ? null
    : (splitWhere(splitWhere(running, (c) => c === ' ')[0] ?? '', (c) => c === '/').at(-1) ?? '');
  let kind: FocusedPane['kind'];
  if (parsePanes(session, json)?.some((p) => p.paneID === id) === true || (running !== null && agentInCommand(running) !== null)) {
    kind = 'agent';
  } else if (elsewhere) {
    kind = 'program';
  } else if (program === null || shells.has(program)) {
    kind = 'shell';
  } else {
    kind = 'program';
  }
  return { id, kind, cwd, command: program };
}

const special = new Set(graphemes(' \t\\\'"()[]{}<>|&;$`!*?#'));

/**
 * Text typed into a terminal for files: paths with the shell's special characters escaped, as
 * Terminal does for a dropped file.
 */
export function escapedPath(path: string): string {
  const cs = graphemes(path);
  if (cs.includes('\n')) return shq(path);
  return cs.map((c, i) => (special.has(c) || (c === '~' && i === 0) ? `\\${c}` : c)).join('');
}

/** Paths as typed into the terminal, with a space after so typing can go on. */
export function typedPaths(paths: readonly string[]): string {
  return `${paths.map(escapedPath).join(' ')} `;
}
