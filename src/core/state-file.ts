// state.json: the hosts and the folders remembered for each, in the profile's data folder.
// Plain JSON in 1.0's own form: `hosts` then `folders`, a host's id in capitals, a date as ISO
// in whole seconds, a value that is null left out. It is read leniently (other keys passed
// over, either case of id), so a file written by hand, or copied from 0.2's, reads too.

import { z } from 'zod';
import type { HostConfig } from './host-config';
import { isoSeconds } from './logs';

/** A working folder remembered for a host, in "~" form. It outlives its session. */
export interface RememberedFolder {
  path: string;
  /** ms since 1970, or null when it was never opened. */
  lastOpened: number | null;
}

export interface SavedState {
  hosts: HostConfig[];
  /** By host id. */
  folders: Record<string, RememberedFolder[]>;
}

export const emptyState = (): SavedState => ({ hosts: [], folders: {} });

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).transform((s) => s.toUpperCase());
const date = z.string().transform((s, ctx) => {
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) { ctx.addIssue({ code: 'custom', message: `not a date: ${s}` }); return z.NEVER; }
  return ms;
});
const hostSchema = z.object({
  id: uuid,
  name: z.string(),
  kind: z.enum(['local', 'ssh']),
  target: z.string().nullish().transform((v) => v ?? null),
  tokenName: z.string().nullish().transform((v) => v ?? null),
  fullAccess: z.boolean().nullish().transform((v) => v ?? false),
});
const folderSchema = z.object({ path: z.string(), lastOpened: date.nullish().transform((v) => v ?? null) });
const stateSchema = z.object({
  hosts: z.array(hostSchema).default([]),
  folders: z.record(z.string(), z.array(folderSchema)).default({}),
});

/**
 * Reads state.json. null when it isn't a state at all (not JSON, wrong shapes): the store then
 * starts empty and keeps the file aside rather than writing over it. A key that is missing is
 * filled in.
 */
export function parseState(text: string): SavedState | null {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return null; }
  const r = stateSchema.safeParse(json);
  return r.success ? r.data : null;
}

/** state.json's text. */
export function stateText(s: SavedState): string {
  const hosts = s.hosts.map((h) => ({
    id: h.id.toUpperCase(), name: h.name, kind: h.kind,
    target: h.target ?? undefined, tokenName: h.tokenName ?? undefined, fullAccess: h.fullAccess,
  }));
  const folders = Object.fromEntries(Object.entries(s.folders).map(([id, list]) => [id, list.map((f) => ({
    path: f.path, lastOpened: f.lastOpened === null ? undefined : isoSeconds(new Date(f.lastOpened)),
  }))]));
  return `${JSON.stringify({ hosts, folders }, null, 2)}\n`;
}

/** The form state.json is read in, as JSON Schema: for the check that it doesn't change unseen (test/core/versions.test.ts). */
export const stateForm = (): unknown => z.toJSONSchema(stateSchema, { io: 'input', unrepresentable: 'any' });
