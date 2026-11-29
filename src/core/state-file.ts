// state.json: the hosts and the folders remembered for each. It is written exactly as 0.2's
// JSONEncoder writes it (sorted keys, `"key" : value`, `\/`, whole-second ISO dates, uppercase
// UUIDs, no newline at the end), so a rollback to 0.2 finds every host. 0.2 can't read a file
// with a key missing or an id that isn't a UUID: it then starts with no hosts at all.
//
// A host's full access for `tessera` is 1.0's own key, written only when it is on, so a state
// without it is byte for byte what 0.2 writes. 0.2 ignores the key, and drops it if it saves the
// file after a rollback: that host is then isolated again.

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
 * starts empty and keeps the file aside rather than writing over it. Keys 0.2 needs but 1.0
 * doesn't are filled in.
 */
export function parseState(text: string): SavedState | null {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return null; }
  const r = stateSchema.safeParse(json);
  return r.success ? r.data : null;
}

/** state.json's text, as 0.2 writes it. */
export function stateText(s: SavedState): string {
  const hosts = s.hosts.map((h) => ({
    id: h.id.toUpperCase(), kind: h.kind, name: h.name,
    target: h.target ?? undefined, tokenName: h.tokenName ?? undefined, fullAccess: h.fullAccess ? true : undefined,
  }));
  const folders = Object.fromEntries(Object.entries(s.folders).map(([id, list]) => [id, list.map((f) => ({
    path: f.path, lastOpened: f.lastOpened === null ? undefined : isoSeconds(new Date(f.lastOpened)),
  }))]));
  return swiftJSON({ folders, hosts }, '');
}

type JSONValue = null | boolean | number | string | JSONValue[] | { [k: string]: JSONValue | undefined };

/**
 * JSON as Swift's JSONEncoder writes it with `.prettyPrinted, .sortedKeys`: two spaces a level,
 * `"key" : value`, keys in code unit order, `/` escaped, and an empty array or object as its
 * brackets around a blank line. Undefined values are left out, as Swift leaves out nil ones.
 */
export function swiftJSON(v: JSONValue, indent: string): string {
  if (v === null || typeof v !== 'object') return typeof v === 'string' ? JSON.stringify(v).replaceAll('/', '\\/') : JSON.stringify(v);
  const inner = `${indent}  `;
  if (Array.isArray(v)) {
    if (v.length === 0) return `[\n\n${indent}]`;
    return `[\n${v.map((x) => inner + swiftJSON(x, inner)).join(',\n')}\n${indent}]`;
  }
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  if (keys.length === 0) return `{\n\n${indent}}`;
  return `{\n${keys.map((k) => `${inner}${swiftJSON(k, inner)} : ${swiftJSON(v[k] ?? null, inner)}`).join(',\n')}\n${indent}}`;
}
