// Scroll mode's `e` and `c` (M7 step 6, commit 5), as zellij's scroll mode had them: the
// scrollback in the person's editor, in a pane of its own over the one it came from; and the
// last command's output copied, where the shell marks its prompts (OSC 133). Both read the
// app's headless terminal for the pane (`PaneMirror`), not the page's, so they read every line
// it keeps whatever the page shows.

import { shq } from './shell';

/** What scroll mode asks of a pane's scrollback. */
export type ScrollbackAsk = 'edit' | 'copy';

/** What came of it: text for the clipboard, and what the page says over the pane. */
export interface ScrollbackDone { copy: string | null; note: string | null }

// MARK: The last command's output

/**
 * OSC 133's marks, as shells with prompt marking write them (iTerm2's, kitty's, fish's own):
 * a prompt starts (A), the command line starts (B), its output starts (C), it has ended (D).
 */
export type MarkKind = 'A' | 'B' | 'C' | 'D';
export interface Place { line: number; col: number }
export interface Mark extends Place { kind: MarkKind }

/**
 * Where a mark is now, kept as the row its line starts on and how far into the line it was:
 * the same place after the terminal is made narrower or wider and its lines flow again.
 */
export function placeAt(lineStart: number, offset: number, cols: number): Place {
  return { line: lineStart + Math.floor(offset / cols), col: offset % cols };
}

/** The kind of an OSC 133's data ("A", "D;0", "A;aid=3"), or null for one that isn't a mark. */
export function markKind(data: string): MarkKind | null {
  const k = data[0];
  return (k === 'A' || k === 'B' || k === 'C' || k === 'D') && (data.length === 1 || data[1] === ';') ? k : null;
}

/**
 * The last command that has ended: from its output's start (C) to the end (D) or the next
 * prompt (A) after it, whichever comes first. A command still running is passed over for the
 * one before it. Null when no command that ended is marked.
 */
export function lastOutput(marks: readonly Mark[]): { from: Place; to: Place } | null {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (m?.kind !== 'C') continue;
    const end = marks.slice(i + 1).find((x) => x.kind === 'D' || x.kind === 'A');
    if (end !== undefined) return { from: { line: m.line, col: m.col }, to: { line: end.line, col: end.col } };
  }
  return null;
}

/** The part of xterm.js's buffer text is read from (`IBuffer`, `IBufferLine`). */
export interface TextBuffer { getLine(y: number): TextLine | undefined }
export interface TextLine {
  /** The row goes on from the one above it: a line longer than the terminal is wide. */
  readonly isWrapped: boolean;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number): string;
}

/**
 * The text from one place to another: a row that goes on from the one above joined to it (less
 * the cell left empty where a wide character didn't fit), each line's trailing spaces off, and
 * the newlines at the end off, as `$(…)` takes them.
 */
export function rangeText(b: TextBuffer, from: Place, to: Place): string {
  if (to.line < from.line || (to.line === from.line && to.col <= from.col)) return '';
  const lines: string[] = [];
  let line = '';
  for (let y = from.line; y <= to.line; y++) {
    const row = b.getLine(y);
    if (y > from.line && row?.isWrapped !== true) { lines.push(line); line = ''; }
    if (row === undefined) continue;
    // Trimmed of cells nothing was written to; spaces written stay until the line's end.
    line += row.translateToString(true, y === from.line ? from.col : 0, y === to.line ? to.col : undefined);
  }
  lines.push(line);
  return lines.map((l) => l.replace(/ +$/, '')).join('\n').replace(/\n+$/, '');
}

// MARK: The scrollback in an editor

/**
 * Writes what comes on stdin to a file of its own in the host's temporary folder, readable by
 * the person only (a scrollback may hold anything), saying its path first, so that one left
 * half written (the write cut off) can be removed. The editor's pane removes it. Exit 1: it
 * couldn't.
 */
export function scrollbackFileScript(): string {
  return `umask 077
f=$(mktemp "\${TMPDIR:-/tmp}/tessera-scrollback.XXXXXX") || exit 1
printf '%s\\n' "$f"
cat > "$f" || { command rm -f -- "$f"; exit 1; }`;
}

/** The path `scrollbackFileScript` said first, or null for anything that isn't one. */
export function scrollbackPath(stdout: string): string | null {
  const p = stdout.split('\n')[0] ?? '';
  return p.startsWith('/') && !p.includes('\0') && /\/tessera-scrollback\.[^/]+$/.test(p) ? p : null;
}

/** Removes a scrollback's file, as a host script. */
export const removeScrollbackScript = (path: string): string => `command rm -f -- ${shq(path)}`;

/** Shells that take `-l -i -c script name arg` as sh does. */
const shLike = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'yash']);

/**
 * The editor's pane: `$VISUAL`, else `$EDITOR`, else vi, on the file, taken as a command line
 * (`code -w`) as git takes it. Run by the session's shell as a login shell, interactive, when it
 * is of sh's kind, since its rc and profile files are where people set them; by sh otherwise,
 * with hold's environment. An sh of its own around it removes the file when it ends, whatever
 * that shell's files did: an alias or a function for `rm` (`rmtrash`), or an `exec` of another
 * shell; and when the pane is closed. Its status is the editor's.
 */
export function editorCommand(shell: readonly string[], path: string): string[] {
  const edit = `eval "\${VISUAL:-\${EDITOR:-vi}}" '"$1"'`;
  // The shell runs in the background, the terminal its input, so that the pane closed (hold's
  // SIGHUP to this sh, while an interactive shell has the editor in a group of its own) ends
  // the wait at once and runs the trap. ⌃C is the editor's.
  const around = `trap 'command rm -f -- "$1"' EXIT
trap 'exit 1' HUP TERM
trap '' INT QUIT
if [ -n "$2" ]; then { "$2" -l -i -c "$3" tessera "$1" <&9 9<&- & } 9<&0; else { sh -c "$3" tessera "$1" <&9 9<&- & } 9<&0; fi
wait $!`;
  const sh = shell[0] ?? '';
  const name = sh.split('/').pop() ?? '';
  return ['/bin/sh', '-c', around, 'tessera', path, sh.startsWith('/') && shLike.has(name) ? sh : '', edit];
}

/** A pane opened by `editorCommand`: not one whose command a new pane takes as the session's shell. */
export function isEditorPane(command: readonly string[]): boolean {
  return command.length === 7 && command[3] === 'tessera' && scrollbackPath(command[4] ?? '') !== null;
}

/**
 * What a new pane of the session runs: its first pane's command, an editor's pane passed over;
 * with only editors' panes left, the shell an editor's pane names, else sh. Null with no pane.
 */
export function sessionShell(panes: readonly { id: number; command: readonly string[] }[]): string[] | null {
  const sorted = [...panes].filter((p) => p.command.length > 0).sort((a, b) => a.id - b.id);
  const own = sorted.find((p) => !isEditorPane(p.command));
  if (own !== undefined) return [...own.command];
  const editor = sorted[0];
  if (editor === undefined) return null;
  const sh = editor.command[5] ?? '';
  return [sh === '' ? '/bin/sh' : sh];
}

// MARK: What the page says

export const scrollbackNotes = {
  copied: 'Copied the last command\'s output.',
  printedNothing: 'The last command printed nothing.',
  unmarked: 'No command\'s output is marked here: the shell doesn\'t mark its prompts.',
  /** Marks were seen, but none of an ended command is left (cleared, or scrolled off). */
  noneLeft: 'No command\'s output is left here to copy.',
  notWritten: (host: string) => `The scrollback couldn't be written on ${host}.`,
  notOpened: (why: string) => `The editor's pane wasn't opened: ${why}.`,
  failed: 'That didn\'t work: the log says why.',
};
