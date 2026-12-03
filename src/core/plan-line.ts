// The plan in view (M6): the last turn's newest plan, as a line above the composer that opens
// to its steps. The plan stays in its turn too; this is where it is seen while the turn runs on.

import type { Conversation, Item, PlanStep } from './conversation';

export interface PlanLine {
  /** "Plan · 2 of 5 · Fix it" while the turn runs, "Plan · 2 of 5 done" after; or a plan with no steps' first line. */
  summary: string;
  steps: PlanStep[];
  /** The agent's words over the steps (Codex's explanation, or a plan with no steps). */
  text: string;
  /** Its turn runs: the step in progress is being done now. */
  live: boolean;
}

/** How much of a plan's words its first line is looked for in: a long one isn't read through on every word. */
const lookAt = 2000;

/** The first line of `text` that says something, without the marks of a Markdown heading, list item or bold line. */
function firstLine(text: string): string {
  for (const raw of text.slice(0, lookAt).split(/\r\n|[\n\r\u2028\u2029]/)) {
    const line = raw.trim().replace(/^(?:#{1,6}|[-*+]|\d{1,3}[.)])(?:\s+|$)/, '').replace(/^\*\*(.+)\*\*$/, '$1').trim();
    if (line !== '') return line;
  }
  return '';
}

/** A plan's first line, once it is whole: not while its words come and that line is still being written. */
function wholeFirstLine(item: Item & { kind: 'plan' }): string {
  const line = firstLine(item.text);
  if (item.status !== 'running' || line === '') return line;
  const at = item.text.indexOf(line);
  return /[\n\r\u2028\u2029]/.test(item.text.slice(at + line.length, at + line.length + lookAt)) ? line : '';
}

/**
 * The plan line, or null when the last turn has no plan that says anything. The newest with
 * steps, else the newest with words: an agent's plan is updated in place (`plan-<turn>`), so
 * its place in the turn says nothing of when it last changed. The step it names is the one in
 * progress, else the first still to do; once the turn has ended, how many were done.
 */
export function planLine(c: Conversation): PlanLine | null {
  const turn = c.turns.at(-1);
  if (turn === undefined) return null;
  const plans = turn.items.filter((i): i is Item & { kind: 'plan' } => i.kind === 'plan');
  const live = turn.state === 'running';
  const stepped = plans.findLast((p) => p.steps.length > 0);
  if (stepped === undefined) {
    const worded = plans.findLast((p) => p.text.trim() !== '');
    if (worded === undefined) return null;
    const line = wholeFirstLine(worded);
    return { summary: line === '' ? 'Plan' : `Plan · ${line}`, steps: [], text: worded.text, live };
  }
  const { steps, text } = stepped;
  const n = String(steps.length);
  const done = steps.filter((s) => s.status === 'completed').length;
  let at = steps.findIndex((s) => s.status === 'inProgress');
  if (at < 0) at = steps.findIndex((s) => s.status === 'pending');
  const step = steps[at];
  if (!live || step === undefined) return { summary: `Plan · ${String(done)} of ${n} done`, steps, text, live };
  const name = firstLine(step.step);
  return { summary: `Plan · ${String(at + 1)} of ${n}${name === '' ? '' : ` · ${name}`}`, steps, text, live };
}
