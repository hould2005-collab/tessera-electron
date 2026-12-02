// Step 0's recordings of the real codex app-server (test/fixtures/codex/), replayed through
// codex-events.ts into a conversation, as the client would: notifications into events,
// requests into waiting questions, a resume's turns merged, an exit as a dropped connection.
// Each process's request keys get a scope of their own, `g1`, `g2`…, as each connection's do.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyEvent, emptyConversation, type Conversation } from '../../src/core/conversation';
import { codexNotification, codexRequest, codexTurns } from '../../src/core/codex-events';

export interface Recorded { dir: 'in' | 'out' | 'exit'; msg?: Record<string, unknown>; signal?: string | null }

export function recording(name: string): Recorded[] {
  const text = readFileSync(join(import.meta.dirname, '../fixtures/codex', `${name}.jsonl`), 'utf8');
  return text.trim().split('\n').map((l) => JSON.parse(l) as Recorded);
}

export interface Replay { conversation: Conversation; unanswered: string[]; after: Conversation[] }

/** Every message in order; `after` has the conversation after each one. */
export function replay(lines: readonly Recorded[]): Replay {
  let c = emptyConversation;
  let generation = 1;
  const unanswered: string[] = [];
  const after: Conversation[] = [];
  for (const l of lines) {
    const scope = `g${String(generation)}`;
    if (l.dir === 'exit') {
      c = applyEvent(c, { kind: 'dropped' });
      generation += 1;
    }
    else if (l.dir === 'in' && l.msg !== undefined) {
      const m = l.msg;
      const method = typeof m.method === 'string' ? m.method : null;
      if (method !== null && 'id' in m) {
        const asked = codexRequest(scope, m.id, method, m.params, c);
        if (asked === null) unanswered.push(method);
        else c = applyEvent(c, { kind: 'asked', waiting: asked.waiting });
      } else if (method !== null) {
        for (const e of codexNotification(scope, method, m.params).events) c = applyEvent(c, e);
      } else {
        const thread = (m.result as { thread?: { turns?: unknown[] } } | undefined)?.thread;
        if (thread?.turns !== undefined && thread.turns.length > 0) c = applyEvent(c, { kind: 'resumed', turns: codexTurns(thread.turns) });
      }
    }
    after.push(c);
  }
  return { conversation: c, unanswered, after };
}
