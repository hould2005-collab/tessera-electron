// How often the person does each thing in the app, and how: by a key, from the menu bar, a
// context menu, a click, the palette, or a notification (the owner's ask, 2026-12-07). The
// counts stay on this Mac, in the profile's `usage.json` (`src/app/usage.ts`).
//
// An action's id is made only from its kind and its fixed choices (a direction, an agent's
// command, a mode), so the file never holds a host, a session, a folder, a path or anything
// typed. One action has one id however it is done: Split Right is `terminalMove.split.right`
// from ⌘D, the Terminal menu, `:split right` and ⌃Space % on a hold page alike. What isn't an
// action (⌘ held for the hints, a divider dragged, an overlay closed, an alert dismissed, a
// question answered, a prompt typed) has no id and isn't counted.

import { launchable } from './agents';
import type { FileAction, Intent } from './api';
import type { PageKind } from './app-page';
import { appearances } from './appearance';
import { conversationAgents } from './conversation';
import type { QueueAct } from './conversation-page';
import { agents as installable } from './host-setup';
import { isObject, asInt, asObject } from './json';
import type { MainAction } from './menus';
import type { PageSaid } from './pane-page';
import type { PaletteRun } from './palette';
import { previewModes } from './path-preview';
import type { PageIntent } from './session-layout';

/** How an action was done. */
export type Via = 'key' | 'menu' | 'context' | 'mouse' | 'palette' | 'notification';
export const vias: readonly Via[] = ['key', 'menu', 'context', 'mouse', 'palette', 'notification'];

/** `values` that `v` is, or null: what a page sends is checked, not trusted. */
const oneOf = <T extends string>(values: readonly T[], v: unknown): T | null => values.find((x) => x === v) ?? null;
/** `kind.value` when `v` is one of `values`, else `kind` alone: the action counts all the same. */
const sub = (kind: string, values: readonly string[], v: unknown): string => {
  const x = oneOf(values, v);
  return x === null ? kind : `${kind}.${x}`;
};
/** A place from 1 to 9 (⌘1–9, ⌃1–9, a tab clicked): further ones count together. */
const place = (kind: string, n: unknown): string => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 9 ? `${kind}.${String(n)}` : kind);
const way = (kind: string, n: unknown): string => (typeof n === 'number' ? `${kind}.${n > 0 ? 'next' : 'previous'}` : kind);
const onOff = (kind: string, on: unknown, words: [string, string]): string => (typeof on === 'boolean' ? `${kind}.${on ? words[0] : words[1]}` : kind);
const step = (kind: string, by: unknown): string => (typeof by === 'number' ? `${kind}.${by > 0 ? '+1' : '-1'}` : kind);

const agentCommands = launchable.map((a) => a.command);
const installs = ['zellij', ...installable.map((a) => a.command)];
const directions = ['left', 'right', 'up', 'down'];
// Records, so a value added to the type has to be added here.
const fileActions: Record<FileAction, true> = {
  view: true, edit: true, openOnMac: true, reveal: true, copyItem: true, copyText: true, download: true, copyPath: true, copyPathWithTilde: true,
};
const viewerActions: Record<Extract<Intent, { kind: 'viewer' }>['action'], true> = { toggle: true, hide: true, fill: true, unfill: true, closeAll: true };
const viewerTabActions: Record<Extract<Intent, { kind: 'viewerTab' }>['action'], true> = { select: true, close: true, keep: true, reload: true, edit: true };
const sheets: Record<Extract<Intent, { kind: 'sheet' }>['sheet'], true> = { newSession: true, addHost: true, openFile: true };
/** The palette as the menus bring it up, by what it starts with. */
const paletteSeeds: Record<string, string> = { '': 'goTo', ':': 'commands', ':agent ': 'newAgentTab', '?': 'shortcuts' };
const seedId = (seed: unknown): string => (typeof seed === 'string' && Object.hasOwn(paletteSeeds, seed) ? `palette.${paletteSeeds[seed] ?? ''}` : 'palette');

/** A move in the session's terminal, as the Terminal menu names them. */
function moveId(m: unknown): string {
  const kind = 'terminalMove';
  if (!isObject(m)) return kind;
  switch (m.kind) {
    case 'nextTab': case 'previousTab': case 'newTab': return `${kind}.${m.kind}`;
    case 'tabAt': return place(`${kind}.tabAt`, m.place);
    case 'split': return sub(`${kind}.split`, ['right', 'down'], m.direction);
    case 'focus': return sub(`${kind}.focus`, directions, m.direction);
    default: return kind;
  }
}

/**
 * The id of what an intent does, or null when it isn't an action of the person's. A page's
 * intent is taken as sent (main checks only that it has a kind), so every field read here is
 * checked again.
 */
export function actionId(i: Intent): string | null {
  switch (i.kind) {
    case 'select': case 'open': case 'back': case 'forward': case 'lastSession': case 'newSession': case 'start': case 'quit':
    case 'delete': case 'forget': case 'turnOnSharing': case 'focusAgent': case 'nextWaiting': case 'markAllSeen': case 'newTabWithLastAgent':
    case 'agentInterrupt': case 'agentStartAgain': case 'closeAgentTab': case 'addHost': case 'removeHost': case 'moveHost':
    case 'copySetupPrompt': case 'editSetupPrompt': case 'fontReset': case 'cancelTransfer': case 'dismissTransfer': case 'revealTransfer':
    case 'askRemoveHost': case 'askFullAccess': case 'reconnect': case 'moveSession': case 'moveFavourite': case 'markSeen':
    case 'copySessionPath': case 'openInTerminal': case 'copyAttachCommand': case 'tryAgain':
      return i.kind;
    case 'neighbour': case 'agentStep': case 'viewerStep': return way(i.kind, i.delta);
    // A file picked from the name's menu in the viewer's bar: never which.
    case 'viewerSibling': return i.kind;
    // By the place, from 1, as ⌘1–9 are.
    case 'selectIndex': return place(i.kind, i.index + 1);
    case 'newAgentTab': return sub(i.kind, agentCommands, i.command);
    case 'terminalMove': return moveId(i.move);
    case 'newConversation': return sub(i.kind, conversationAgents, i.agent);
    case 'showAgentTab': return `${i.kind}.${i.number === null ? 'terminal' : 'conversation'}`;
    case 'agentAnswer': return onOff(i.kind, i.approve, ['approve', 'deny']);
    case 'setFullAccess': return onOff(i.kind, i.on, ['on', 'off']);
    case 'askInstall': case 'install': return sub(i.kind, installs, i.agent ?? 'zellij');
    case 'fontStep': return step(i.kind, i.by);
    case 'previewMode': return sub(i.kind, previewModes, i.mode);
    case 'appearance': return sub(i.kind, appearances, i.value);
    // Only shown or hidden: a width is a divider dragged.
    case 'sidebar': return typeof i.hidden === 'boolean' ? `${i.kind}.${i.hidden ? 'hide' : 'show'}` : null;
    case 'palette': return seedId(i.seed);
    // What the sheet is for: New Session… is `newSession`, as `:new ~/x` is, sheet or not.
    case 'sheet': return oneOf(Object.keys(sheets), i.sheet) ?? i.kind;
    case 'file': return sub(i.kind, Object.keys(fileActions), i.action);
    case 'favourite': return onOff(i.kind, i.on, ['add', 'remove']);
    case 'viewer': return sub(i.kind, Object.keys(viewerActions), i.action);
    case 'viewerTab': return sub(i.kind, Object.keys(viewerTabActions), i.action);
    // Not the person's doing, or not an action: what was typed, a question answered, an
    // overlay or alert put away, a width dragged, ⌘ held.
    case 'agentSend': case 'confirmInstall': case 'dismissAlert': case 'closeOverlay': case 'confirm':
    case 'viewerWidth': case 'hints':
      return null;
    default: return null;
  }
}

/**
 * Intents counted once they have done something, not as they are asked (`Store.dispatch`): a
 * step through the viewer's folder beeps at either end, and the name's menu may pick the file
 * already shown.
 */
export const countedWhenDone = (i: Intent): boolean => i.kind === 'viewerStep' || i.kind === 'viewerSibling';

/** A palette command's id: the same as the menu item that does the same. Null when it was refused. */
export function runId(r: PaletteRun): string | null {
  switch (r.kind) {
    case 'intent': return actionId(r.intent);
    case 'newSession': return 'newSession';
    case 'agentTab': return sub('newAgentTab', agentCommands, r.command);
    case 'openFile': return 'openFile';
    case 'editFile': return 'editFile';
    case 'move': return moveId(r.move);
    case 'problem': return null;
  }
}

/** One of the Menu bar's own actions (paste, Close Window, About). */
export const mainActionId = (a: MainAction): string => a;

/** A menu item: a context menu's, or the menu bar's, clicked or by its key equivalent. */
export const menuVia = (where: 'bar' | 'context', byKey: boolean | undefined): Via => (where === 'context' ? 'context' : byKey === true ? 'key' : 'menu');

/**
 * How the app's pages do things: the window's and the corner's by the pointer, the overlay's from
 * the palette. Not counted when the page says the act was counted already (`AppBridge.send`).
 */
export const pageVia = (page: PageKind, counted?: unknown): Via | undefined =>
  (counted === false ? undefined : page === 'overlay' ? 'palette' : 'mouse');

/** A hold page's intent, with the menu's id for the same move (`moveIntent`). */
export function pageActionId(i: PageIntent): string {
  switch (i.kind) {
    case 'split': return moveId({ kind: 'split', direction: i.dir });
    case 'newTab': return moveId({ kind: 'newTab' });
    case 'focus': return moveId({ kind: 'focus', direction: i.dir });
    case 'tab': return moveId({ kind: 'tabAt', place: i.place });
    case 'tabBeside': return moveId({ kind: i.way === 'next' ? 'nextTab' : 'previousTab' });
    case 'close': return 'pane.close';
    // A click on a pane.
    case 'focusPane': return 'pane.focus';
    case 'nextPane': return 'pane.next';
    case 'move': return `pane.move.${i.way}`;
    case 'break': return 'pane.break';
    case 'zoom': return 'pane.zoom';
    // A line dragged, or resize mode's steps written.
    case 'resize': case 'resizes': return 'pane.resize';
    case 'rename': return 'tab.rename';
  }
}

/** What a hold page said, as an action to count, or null. */
export function pageUse(m: PageSaid): { id: string; via: Via } | null {
  switch (m.kind) {
    case 'intent': return m.via === undefined ? null : { id: pageActionId(m.intent), via: m.via };
    // Only keys ask it: scroll mode's e and c.
    case 'scrollback': return { id: `pane.scrollback.${m.ask}`, via: 'key' };
    case 'used': return { id: m.id, via: m.via };
    default: return null;
  }
}

/** Links and paths followed by a click: in a terminal, in the viewer's document, in a conversation. */
export const linkIds = {
  terminalLink: 'terminal.openLink',
  terminalPath: 'terminal.openPath',
  /** Within the viewer: a link to another file, or a folder's row. */
  viewerFollow: 'viewer.followLink',
  /** From the viewer to the browser. */
  viewerLink: 'viewer.openLink',
  conversationLink: 'conversation.openLink',
} as const;

/** A conversation page's queued prompt: Edit, Remove or Send Now. */
export const queueActId = (a: QueueAct): string => `agentQueue.${a}`;

/**
 * What a conversation page asks main to do, counted once main has done it: a message copied
 * (its Markdown, or a block of code), a branch made, the last prompt edited and sent, a
 * block's preview or a picture opened in the viewer. How is the gesture main checked: a click,
 * or Return or Space. What the page does by itself (find, the jump, the turn keys, a block's
 * Preview and Code) it says itself (`conversationUses`).
 */
export const conversationIds = {
  copy: 'conversation.copy',
  copyCode: 'conversation.copyCode',
  branch: 'conversation.branch',
  edit: 'conversation.edit',
  openPreview: 'conversation.openPreview',
  openPicture: 'conversation.openPicture',
} as const;

// MARK: usage.json

/** The version of usage.json this app writes, and the only one it reads. */
export const usageVersion = 1;

/** Each action's count, by how it was done. */
export type UsageCounts = Readonly<Record<string, Readonly<Record<string, number>>>>;

export const noUsage = (): UsageCounts => ({});

/** The counts with one more of `id` done `via`. */
export function addUse(c: UsageCounts, id: string, via: Via): UsageCounts {
  const was = Object.hasOwn(c, id) ? c[id] : undefined;
  const n = was !== undefined && Object.hasOwn(was, via) ? (was[via] ?? 0) : 0;
  return { ...c, [id]: { ...was, [via]: n + 1 } };
}

/** usage.json read: `lost` when some of it was left out, so the file is kept before it's written over. */
export interface UsageRead { counts: UsageCounts; lost: boolean }

/**
 * usage.json read. An action whose counts aren't an object, a count that isn't a whole number
 * from 0, or anything beside `version` and `counts` is left out, and `lost` says so. A way this
 * app doesn't know is kept, for the version that wrote it. null when the file isn't one this
 * app reads (another version, another shape): kept aside, not written over.
 */
export function parseUsage(text: string): UsageRead | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  const o = asObject(v);
  const counts = asObject(o?.counts);
  if (o?.version !== usageVersion || counts === null) return null;
  let lost = Object.keys(o).some((k) => k !== 'version' && k !== 'counts');
  const kept = Object.fromEntries(Object.entries(counts).flatMap(([id, byVia]) => {
    const ways = asObject(byVia);
    const good = Object.entries(ways ?? {}).flatMap(([via, n]) => {
      const i = asInt(n);
      return i !== null && i >= 0 ? [[via, i] as const] : [];
    });
    if (ways === null || good.length < Object.keys(ways).length) lost = true;
    return good.length === 0 ? [] : [[id, Object.fromEntries(good)] as const];
  }));
  return { counts: kept, lost };
}

/** usage.json as written: its ids sorted, so it reads and compares easily. */
export function usageText(c: UsageCounts): string {
  const counts = Object.fromEntries(Object.keys(c).sort().map((id) => [id, c[id]]));
  return `${JSON.stringify({ version: usageVersion, counts }, null, 2)}\n`;
}
