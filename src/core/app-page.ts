// What passes between main and the app's own pages: the window's (the sidebar and the chrome),
// and the overlay's and the corner's. Snapshots go out; intents, queries and a page's requests
// of the window come in. Terminal and viewer pages never reach these channels: their preloads don't
// expose them, and main answers only its own pages (by `event.sender`).

import type { AnswerTo, Intent, Query, Snapshot } from './api';
import type { SessionRef } from './store-rules';

export const appChannels = {
  /** invoke, a page's first call: which page it is, and the snapshot as it stands. */
  hello: 'zm-app:hello',
  /** main → page: every snapshot after that. */
  snapshot: 'zm-app:snapshot',
  /** send: an `Intent` for the store. */
  intent: 'zm-app:intent',
  /** send: a `PageRequest` for the window. */
  request: 'zm-app:request',
  /** invoke: a `Query`, answered by the store (`AnswerTo`). */
  query: 'zm-app:query',
} as const;

/** The window's own page, the full-window overlay, and the transfer panel's corner. */
export type PageKind = 'window' | 'overlay' | 'corner';

/** `seq` counts snapshots, so a page keeps the newest of hello's and those sent meanwhile. */
export interface Hello { page: PageKind; seq: number; snapshot: Snapshot }

/** A context menu a page asks for; main works it out from the snapshot (`contextMenu`). */
export type ContextMenu =
  | { kind: 'session'; ref: SessionRef }
  | { kind: 'host'; host: string }
  | { kind: 'agent'; host: string; session: string; paneID: number; where: 'inbox' | 'line' }
  /** The strip's +. */
  | { kind: 'add' }
  /** A session's +: a new agent tab. */
  | { kind: 'agentTab'; ref: SessionRef }
  | { kind: 'viewer'; tab: string }
  | { kind: 'viewerTab'; tab: string };

/** What a page asks of the window, beside the store's intents. */
export type PageRequest =
  /** Focus goes back to the view that had it (the terminal), after a click in the sidebar. */
  | { kind: 'restoreFocus' }
  /**
   * A divider is being dragged: the terminals hold their size until it is let go, so zellij
   * redraws once (0.2's `holdResizes`).
   */
  | { kind: 'holdResizes'; on: boolean }
  /** A menu, at a point of the page (a button's corner), or at the pointer when there is none. */
  | { kind: 'menu'; menu: ContextMenu; at?: { x: number; y: number } }
  /** A click on the file's name in the viewer's bar: the files of its folder, listed through its host first. */
  | { kind: 'folderMenu'; tab: string; at?: { x: number; y: number } }
  /** Turn On Sharing, at the size the session's terminal will have: main knows the cell size. */
  | { kind: 'turnOnSharing'; ref: SessionRef }
  /** The corner's page: the size its transfer rows take, which its view is given. */
  | { kind: 'cornerSize'; width: number; height: number };

/** What the preload gives the app's pages as `window.tessera`. */
export interface AppBridge {
  hello(): Promise<Hello>;
  /** Called with each snapshot sent; returns a function that stops it. */
  onSnapshot(f: (s: Snapshot, seq: number) => void): () => void;
  /** `counted` false: an intent after the first of one act's (a drop's), so the act counts once. */
  send(i: Intent, counted?: boolean): void;
  request(r: PageRequest): void;
  /** A question with an answer: the palette's commands, folders, Add Host's check. */
  ask<Q extends Query>(q: Q): Promise<AnswerTo<Q>>;
}

/** An intent or request from a page, checked for its shape before main acts on it. */
export function isMessage(x: unknown): x is { kind: string } {
  return typeof x === 'object' && x !== null && typeof (x as { kind?: unknown }).kind === 'string';
}
