// Open in Editor: a new tab of the session, named after the file, in its folder, whose shell
// is given `$EDITOR [+N] 'path' && exit`, so the tab goes when the editor quits normally. 0.2
// opened neovim in a floating pane instead (`editScript`). The host's own editor is asked for
// once on connect, by a probe of its own so `tools` stays as 0.2 wrote it.

import { keyValues } from './parsing';
import { preferredShell, terminalEnvironment } from './host-setup';
import { deletingLastPathComponent, lastPathComponent } from './ns-path';
import type { HostSide } from './profile';
import { shq } from './shell';
import { trimWhitespace } from './text';

/** The EDITOR and VISUAL a new tab's shell has: printed by an interactive run of the sessions' shell. */
export function editorProbe(h: HostSide): string {
  return `${terminalEnvironment(h)}${preferredShell}"\${SH:-\${SHELL:-sh}}" -ic 'printf "\\n__ZM__EDITOR=%s\\n__ZM__VISUAL=%s\\n" "$EDITOR" "$VISUAL"' \\
  </dev/null 2>/dev/null | sed -n 's/^__ZM__//p'`;
}

/**
 * The editor from the probe's output: EDITOR, else VISUAL, else vi. Null when the shell printed
 * neither (it timed out, or isn't one the probe's line works in): it wasn't asked.
 */
export function editorFrom(output: string): string | null {
  const kv = keyValues(output);
  if (kv.EDITOR === undefined) return null;
  for (const v of [kv.EDITOR, kv.VISUAL]) {
    const t = trimWhitespace(v ?? '');
    if (t !== '' && !t.includes('\n')) return t;
  }
  return 'vi';
}

/** The program's name: "nvim" for "/usr/bin/nvim -p". */
export function editorName(editor: string): string {
  const first = trimWhitespace(editor).split(/\s+/)[0] ?? '';
  return lastPathComponent(first) === '' ? editor : lastPathComponent(first);
}

/** Editors that take "+N" for the line to start on. */
const takesPlusLine = new Set(['vi', 'vim', 'nvim', 'view', 'gvim', 'nano', 'pico', 'emacs', 'emacsclient', 'micro', 'kak', 'joe', 'jed', 'mg', 'ne', 'mcedit', 'ex']);

export const takesLine = (editor: string): boolean => takesPlusLine.has(editorName(editor));

/** What is typed into the new tab's shell. The editor is the host's own setting, typed as it is. */
export function editorLine(editor: string, path: string, line: number | null): string {
  const at = line !== null && line > 0 && takesLine(editor) ? ` +${String(line)}` : '';
  return `${editor}${at} ${shq(path)} && exit`;
}

/**
 * A path with a control character can't be typed into the shell: its line editor acts on one
 * (^C drops what was typed so far, and the Return after it runs the rest).
 */
export function cannotType(path: string): string | null {
  const control = (i: number, s: string) => s.charCodeAt(i) < 0x20 || s.charCodeAt(i) === 0x7f;
  if (!Array.from({ length: path.length }, (_, i) => control(i, path)).includes(true)) return null;
  const name = editorTabName(path);
  let shown = '';
  for (let i = 0; i < name.length; i++) shown += control(i, name) ? '?' : name.charAt(i);
  return `“${shown}” has a control character in its path, so it can't be typed into the shell.`;
}

/** The tab's name: the file's. */
export const editorTabName = (path: string): string => lastPathComponent(path) || path;

/** The folder the tab starts in: the file's. */
export const editorFolder = (path: string): string => deletingLastPathComponent(path) || '/';

/** "Open in nvim", or "Open in Editor" before the host has said. */
export const openInTitle = (editor: string | null): string => `Open in ${editor === null ? 'Editor' : editorName(editor)}`;

/**
 * The session the editor opens in (0.2's Edit): the file's own session if it runs, else the
 * selected one on that host, else that host's first running one; null when none runs.
 */
export function editorSession(o: { fileSession: string | null; selected: string | null; running: readonly string[] }): string | null {
  if (o.fileSession !== null && o.running.includes(o.fileSession)) return o.fileSession;
  if (o.selected !== null && o.running.includes(o.selected)) return o.selected;
  return o.running[0] ?? null;
}

/** `:edit` on a folder: the editor takes files. */
export const isAFolder = (display: string): string => `${display} is a folder.`;

export const noSessionForEditor = (hostName: string): string =>
  `Start a session on ${hostName} first: the editor opens in a new tab of one of its sessions.`;
