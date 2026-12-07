// Messages between the app and `codex app-server`, checked against a JSON schema Codex
// generates (`codex app-server generate-json-schema`): the one the app was built with
// (test/fixtures/codex/schema, used by test/host/codex-schema.test.ts), or the installed Codex's
// own (`npm run check:agents`). Newer Codex versions put a type's file under v1/ or v2/.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv, type ValidateFunction } from 'ajv';

/** The schema for the answer to each request, by the request's method. */
export const answers: Readonly<Record<string, string>> = {
  initialize: 'InitializeResponse',
  'thread/start': 'ThreadStartResponse',
  'thread/resume': 'ThreadResumeResponse',
  'thread/read': 'ThreadReadResponse',
  'thread/list': 'ThreadListResponse',
  'turn/start': 'TurnStartResponse',
  'turn/steer': 'TurnSteerResponse',
  'turn/interrupt': 'TurnInterruptResponse',
  'item/commandExecution/requestApproval': 'CommandExecutionRequestApprovalResponse',
  'item/fileChange/requestApproval': 'FileChangeRequestApprovalResponse',
  'item/permissions/requestApproval': 'PermissionsRequestApprovalResponse',
};

export type Message = Record<string, unknown>;
export interface Problem { side: string; method: string | null; message: string; errors: string }
export interface Checked { problems: Problem[]; checked: Set<string> }

/**
 * A checker for the schema in `dir`. Each message is checked: `fromServer` are app-server's, the
 * rest the client's. An answer is checked against the schema for what it answers; an error
 * answer only for its shape. `only` (sides "client" or "server"): the rest are passed over.
 */
export function schemaCheck(dir: string): (messages: readonly { fromServer: boolean; msg: Message }[], only?: 'client' | 'server') => Checked {
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
  const schemas = new Map<string, ValidateFunction>();
  const schema = (name: string): ValidateFunction => {
    let v = schemas.get(name);
    if (v === undefined) {
      const file = [name, `v2/${name}`, `v1/${name}`].map((n) => join(dir, `${n}.json`)).find((f) => existsSync(f));
      if (file === undefined) throw new Error(`no schema for ${name} in ${dir}`);
      v = ajv.compile(JSON.parse(readFileSync(file, 'utf8')) as object);
      schemas.set(name, v);
    }
    return v;
  };
  return (messages, only) => {
    const asked = new Map<string, string>();
    const problems: Problem[] = [];
    const checked = new Set<string>();
    for (const { fromServer, msg } of messages) {
      // The transport's field: Codex's schema has the message without it.
      const { jsonrpc: _, ...m } = msg;
      const method = typeof m.method === 'string' ? m.method : null;
      const side = fromServer ? 'server' : 'client';
      if (method !== null && 'id' in m) asked.set(`${side}:${JSON.stringify(m.id)}`, method);
      if (only !== undefined && only !== side) continue;
      let name: string | undefined;
      if (method !== null && 'id' in m) name = fromServer ? 'ServerRequest' : 'ClientRequest';
      else if (method !== null) name = fromServer ? 'ServerNotification' : 'ClientNotification';
      else if ('error' in m) {
        const e = m.error as Message | null;
        if (typeof e?.code !== 'number' || typeof e.message !== 'string') problems.push({ side, method: null, message: JSON.stringify(m), errors: 'not an error answer' });
        continue;
      } else {
        const to = asked.get(`${fromServer ? 'client' : 'server'}:${JSON.stringify(m.id)}`);
        name = to === undefined ? undefined : answers[to];
        if (name === undefined) { problems.push({ side, method: to ?? null, message: JSON.stringify(m).slice(0, 300), errors: `an answer to ${to ?? 'no request'} with no schema here` }); continue; }
        const v = schema(name);
        if (!v(m.result)) problems.push({ side, method: to ?? null, message: JSON.stringify(m).slice(0, 300), errors: ajv.errorsText(v.errors) });
        checked.add(`${name} (${to ?? ''})`);
        continue;
      }
      const v = schema(name);
      if (!v(m)) problems.push({ side, method, message: JSON.stringify(m).slice(0, 300), errors: ajv.errorsText(v.errors).slice(0, 500) });
      checked.add(`${name} ${method}`);
    }
    return { problems, checked };
  };
}

/** The methods a schema's union of requests or notifications names (`ServerNotification`, …). */
export function methodsIn(dir: string, name: string): Set<string> {
  const file = [name, `v2/${name}`, `v1/${name}`].map((n) => join(dir, `${n}.json`)).find((f) => existsSync(f));
  if (file === undefined) return new Set();
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v !== 'object' || v === null) return;
    const o = v as Record<string, unknown>;
    const method = (o.properties as Record<string, { enum?: unknown[] } | undefined> | undefined)?.method?.enum;
    if (Array.isArray(method)) for (const m of method) if (typeof m === 'string') out.add(m);
    for (const k of ['oneOf', 'anyOf']) walk(o[k]);
  };
  walk(JSON.parse(readFileSync(file, 'utf8')));
  return out;
}
