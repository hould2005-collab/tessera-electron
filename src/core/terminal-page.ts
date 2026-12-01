// What passes between zellij's page (the terminal preload) and main.

import { type PreviewMode, previewModes } from './path-preview';

/** The IPC channels the terminal preload uses. */
export const terminalChannels = {
  /** sendSync, on every load of the page: the current `TerminalValues`. */
  values: 'terminal:values',
  /** send: a message from the page (copy, open, a path clicked, a log line…). */
  message: 'terminal:message',
  /** invoke: which of a row's path-like words exist. */
  paths: 'terminal:paths',
  /** invoke: a hover preview of a path. */
  preview: 'terminal:preview',
} as const;

/**
 * The page's key input has a half in each world (src/preload/key-input.ts, and the shim
 * src/shims/key-input.ts): its element, and the event that carries what it sends.
 */
export const keyInputNames = { element: 'zm-input', event: 'zm-input' } as const;

/**
 * What can change while the app runs, read on every load of the page, so a page that loads
 * again (a reconnect) starts with the current ones, as 0.2's reinstalled scripts do.
 */
export interface TerminalValues { fontDelta: number; previewMode: PreviewMode }

export const defaultTerminalValues: TerminalValues = { fontDelta: 0, previewMode: 'automatic' };

/** main's answer to `values`, or the defaults for anything missing or of the wrong kind. */
export function terminalValues(raw: unknown): TerminalValues {
  if (typeof raw !== 'object' || raw === null) return defaultTerminalValues;
  const { fontDelta, previewMode } = raw as Record<string, unknown>;
  return {
    fontDelta: typeof fontDelta === 'number' && Number.isInteger(fontDelta) ? fontDelta : defaultTerminalValues.fontDelta,
    previewMode: previewModes.find((m) => m === previewMode) ?? defaultTerminalValues.previewMode,
  };
}

/**
 * A host's partition: in memory, one per host, since every host's web server is on 127.0.0.1
 * and cookies ignore ports.
 */
export const hostPartition = (hostID: string): string => `host-${hostID.toLowerCase()}`;
