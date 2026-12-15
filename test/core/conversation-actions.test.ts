// Copy, Branch and Edit on a conversation: what is copied, what is offered and when, what a
// branch drops, how its copy is checked, and what it keeps of what the app saw.

import { describe, expect, test } from 'vitest';
import {
  branchConversation, branchNote, branchTitle, copiedText, editedTitle, editHeld, editKey, editNote, evenCut, lateDropped, rewindOffers, rewindProblems, rewindRefused, rewinds,
  sameTurns, turnsAfter, type RewindOffers,
} from '../../src/core/conversation-actions';
import { emptyConversation, makeItem, type Conversation, type Item, type Turn } from '../../src/core/conversation';
import { agentHTML, codeBlocks, markdownLimit } from '../../src/core/conversation-markdown';
import type { ComposerKey } from '../../src/core/conversation-page';

const turn = (id: string, state: Turn['state'], items: Item[]): Turn => ({ id, state, items, error: null });
const user = (id: string, t: string) => makeItem(id, { kind: 'user', text: t }, 'done');
const agent = (id: string, t: string) => makeItem(id, { kind: 'agent', text: t }, 'done');
const command = (id: string) => makeItem(id, { kind: 'command', command: 'npm test', cwd: '/p', output: 'ok', exitCode: 0 }, 'done');
const appNote = (id: string) => makeItem(id, { kind: 'note', text: 'Codex stopped', error: true, app: true }, 'done');
const conv = (turns: Turn[], o: Partial<Conversation> = {}): Conversation => ({ ...emptyConversation, turns, ...o });

describe('Copy', () => {
  const md = 'Run this:\n\n```sh\nnpm test\n```\n\n- in a list:\n\n      indented code\n\nDone.';
  const c = conv([turn('t1', 'done', [user('u1', 'go'), agent('a1', md), command('c1')])]);
  test("an agent's message as its Markdown, or a block of code in it by its place", () => {
    expect(copiedText(c, 't1', 'a1', null)).toBe(md);
    expect([copiedText(c, 't1', 'a1', 0), copiedText(c, 't1', 'a1', 1)]).toEqual(['npm test', 'indented code']);
  });
  test("nothing that isn't an agent's message, or a block that isn't there", () => {
    expect([copiedText(c, 't1', 'u1', null), copiedText(c, 't1', 'c1', null), copiedText(c, 't1', 'a1', 2), copiedText(c, 'tx', 'a1', null), copiedText(c, 't1', 'ax', null)])
      .toEqual([null, null, null, null, null]);
  });
  test("each block's Copy is the app's, numbered as the blocks are drawn; the agent's own HTML makes none", () => {
    const html = agentHTML(md);
    expect(html.split('class="c-copy-block"').length - 1).toBe(codeBlocks(md).length);
    expect(agentHTML('<button class="c-copy-block">Copy</button>')).not.toContain('<button');
    // Past the limit the text is shown as it is: no blocks to copy.
    expect(codeBlocks(`\`\`\`\nx\n\`\`\`\n${'y'.repeat(markdownLimit)}`)).toEqual([]);
  });
  test("formulas: the message's Copy gives their TeX as written; a formula is no block of code, a fence of TeX is one", () => {
    const tex = 'So $x^2$ and \\(y\\):\n\n$$\n\\sum_i a_i\n$$\n\n```math\n\\frac{a}{b}\n```\n\n```latex\n$x$\n```\n\n$$\n\\int';
    const f = conv([turn('t1', 'done', [agent('a1', tex)])]);
    const html = agentHTML(tex);
    expect(html.match(/<math/g)).toHaveLength(3);
    expect(copiedText(f, 't1', 'a1', null)).toBe(tex);
    // The last, not closed, shows as code, with no Copy of its own.
    expect([copiedText(f, 't1', 'a1', 0), copiedText(f, 't1', 'a1', 1), copiedText(f, 't1', 'a1', 2)]).toEqual(['\\frac{a}{b}', '$x$', null]);
    expect(html.split('class="c-copy-block"').length - 1).toBe(2);
  });
  test('a fence still open while the message is written is a block to its end', () => {
    expect(codeBlocks('```py\nprint(1)\nprint(2')).toEqual(['print(1)\nprint(2']);
    expect(codeBlocks('```\n\n```')).toEqual(['']);
  });
});

describe('Branch and Edit: what is offered', () => {
  const done = conv([
    turn('t1', 'done', [user('u1', 'Fix it'), agent('a1', 'Fixed.')]),
    turn('t2', 'failed', [user('u2', 'And test it'), command('c2')]),
  ]);
  const branches = (o: RewindOffers) => [...o.branch];
  test('Codex only: agy has no way to go back in its record', () => {
    expect([rewinds('codex'), rewinds('agy')]).toEqual([true, false]);
    expect(rewindOffers('agy', done, false)).toEqual({ branch: new Map(), edit: null });
    expect(rewindRefused('agy', done, false)).toBe(rewindProblems.cannot('agy'));
  });
  test("every turn of the agent's may branch; the last turn's prompt may be edited", () => {
    const o = rewindOffers('codex', done, false);
    expect([branches(o), o.edit]).toEqual([[['t2', null], ['t1', null]], { turn: 't2', text: 'And test it', refused: null }]);
    expect(rewindRefused('codex', done, false)).toBeNull();
  });
  test('neither while a turn runs or a prompt is on its way', () => {
    const running = conv([...done.turns, turn('t3', 'running', [user('u4', 'more')])]);
    expect(rewindOffers('codex', running, false)).toEqual({ branch: new Map(), edit: null });
    expect(rewindOffers('codex', done, true)).toEqual({ branch: new Map(), edit: null });
    expect([rewindRefused('codex', running, false), rewindRefused('codex', done, true)]).toEqual([rewindProblems.busy('codex'), rewindProblems.busy('codex')]);
  });
  test('refused, saying why, past a turn with a prompt added as it ran, or with none: Codex may count prompts, not turns', () => {
    const steered = conv([
      turn('t1', 'done', [user('u1', 'Fix it'), agent('a1', 'Fixed.')]),
      turn('t2', 'done', [user('u2', 'Test it'), user('u3', 'with coverage'), agent('a2', 'Tested.')]),
      turn('t3', 'done', [user('u4', 'Commit it'), agent('a3', 'Done.')]),
    ]);
    const o = rewindOffers('codex', steered, false);
    // From t1 the cut would drop t2; from t2 on it drops only even turns.
    expect(branches(o)).toEqual([['t3', null], ['t2', null], ['t1', rewindProblems.uneven]]);
    expect(o.edit).toEqual({ turn: 't3', text: 'Commit it', refused: null });
    // The steered turn last: its Edit is refused too.
    const last = rewindOffers('codex', conv(steered.turns.slice(0, 2)), false);
    expect(last.edit).toEqual({ turn: 't2', text: 'Test it', refused: rewindProblems.uneven });
    // A turn of the agent's with no prompt (compacted) counts as uneven too; a turn of the app's notes isn't in Codex's record.
    const compacted = conv([turn('t1', 'done', [user('u1', 'Fix it')]), turn('t2', 'done', [agent('a', 'compacted')]), turn('notes', 'done', [appNote('app-0')])]);
    expect(branches(rewindOffers('codex', compacted, false))).toEqual([['t2', null], ['t1', rewindProblems.uneven]]);
    expect([evenCut([steered.turns[0] ?? turn('x', 'done', [])]), evenCut(steered.turns), evenCut([])]).toEqual([true, false, true]);
  });
  test("not from a turn the app made for its notes; no Edit for a turn with no prompt, one cut short to fit, or one whose start was left out for the limits", () => {
    const notes = conv([turn('notes', 'done', [appNote('app-0')])]);
    expect(rewindOffers('codex', notes, false)).toEqual({ branch: new Map(), edit: null });
    const cut: Item = { ...user('u9', 'the end of a long prompt'), cut: 10 };
    expect(rewindOffers('codex', conv([turn('t1', 'done', [cut, agent('a', 'ok')])]), false).edit).toBeNull();
    expect(rewindOffers('codex', conv([turn('t1', 'done', [agent('a', 'compacted')])]), false)).toEqual({ branch: new Map([['t1', null]]), edit: null });
    expect(rewindOffers('codex', conv([turn('t1', 'done', [user('u', '  '), agent('a', 'ok')])]), false).edit).toBeNull();
    // A long turn's first items left out: what is left may be a prompt added as it ran.
    const trimmed = conv([turn('t9', 'done', [user('u3', 'with coverage'), agent('a', 'ok')])], { dropped: 2000, droppedTurn: 't8' });
    expect(rewindOffers('codex', trimmed, false).edit).toBeNull();
    // An earlier turn left out whole: the last turn is whole.
    const earlier = conv([turn('t8', 'done', [agent('a8', 'end')]), turn('t9', 'done', [user('u9', 'Go'), agent('a9', 'ok')])], { dropped: 5 });
    expect(rewindOffers('codex', earlier, false).edit).toEqual({ turn: 't9', text: 'Go', refused: null });
  });
  test('an edit open already says why it can\'t be sent now, whatever the reason', () => {
    expect(editHeld('codex', done, false)).toBeNull();
    expect([editHeld('codex', done, true), editHeld('codex', conv([...done.turns, turn('t3', 'running', [user('u4', 'more')])]), false)])
      .toEqual([rewindProblems.busy('codex'), rewindProblems.busy('codex')]);
    const cut: Item = { ...user('u9', 'the end of a long prompt'), cut: 10 };
    expect([
      editHeld('codex', conv([turn('t1', 'done', [user('u1', 'Test it'), user('u2', 'with coverage')])]), false),
      editHeld('codex', conv([turn('t1', 'done', [cut, agent('a', 'ok')])]), false),
      editHeld('codex', conv([turn('t9', 'done', [user('u3', 'with coverage'), agent('a', 'ok')])], { dropped: 2000, droppedTurn: 't8' }), false),
      editHeld('codex', conv([turn('t1', 'done', [agent('a', 'compacted')])]), false),
      editHeld('codex', emptyConversation, false),
    ]).toEqual([rewindProblems.uneven, rewindProblems.cutShort, rewindProblems.leftOut, rewindProblems.noPrompt, rewindProblems.notLast]);
  });
  test('what the page says where the person chooses: only the conversation goes back, not the files', () => {
    for (const note of [branchNote, editNote]) expect(note).toContain('Only the conversation goes back: files stay as they are now.');
  });
});

describe("a drop that went through late: the tab follows Codex's record", () => {
  const t = (id: string) => turn(id, 'done', [user(`p-${id}`, id), agent(`a-${id}`, 'ok')]);
  const ids = (...xs: string[]) => xs.map(t);
  test("the turns at the tab's end that the record lacks go, from the first", () => {
    expect(lateDropped(ids('t1', 't2', 't3'), ids('t1', 't2'))).toBe('t3');
    expect(lateDropped(ids('t1', 't2', 't3'), ids('t1'))).toBe('t2');
    // Its only turn dropped: the record is empty.
    expect(lateDropped(ids('t1'), [])).toBe('t1');
    // The app's turns left out for its limits: what it has ends as the record does.
    expect(lateDropped(ids('t8', 't9'), ids('t1', 't2', 't8'))).toBe('t9');
  });
  test('nothing when the tab is as the record, behind it, or the record went another way', () => {
    expect(lateDropped(ids('t1', 't2'), ids('t1', 't2'))).toBeNull();
    expect(lateDropped(ids('t1'), ids('t1', 't2'))).toBeNull();
    expect(lateDropped(ids('t1', 't3'), ids('t1', 't2'))).toBeNull();
    expect(lateDropped(ids('t5'), ids('t1'))).toBeNull();
    expect(lateDropped([], [])).toBeNull();
  });
  test("a turn the app made for its notes isn't Codex's, so isn't dropped for its absence", () => {
    const notes = turn('notes', 'done', [appNote('app-0')]);
    expect(lateDropped([...ids('t1'), notes], ids('t1'))).toBeNull();
    expect(lateDropped([notes, ...ids('t1')], [])).toBe('t1');
  });
});

describe("Codex's copy of a thread", () => {
  const record = [turn('t1', 'done', [user('r1', 'Fix it')]), turn('t2', 'done', [user('r2', 'Test it')])];
  test('kept as counted: the same turns by id where it keeps them', () => {
    expect(sameTurns(record, record)).toBe(true);
    expect(sameTurns(record, record.slice(0, 1))).toBe(false);
    // The last turn edited between the read and the copy: another id, though as many turns.
    expect(sameTurns(record, [record[0] ?? turn('x', 'done', []), turn('t3', 'done', [user('r3', 'Test it again')])])).toBe(false);
    expect(sameTurns(record, [record[0] ?? turn('x', 'done', []), turn('t3', 'done', [user('r3', 'Test it')])])).toBe(false);
  });
  test('by their prompts where its turns have ids of their own', () => {
    const copy = [turn('f1', 'done', [user('c1', 'Fix it')]), turn('f2', 'done', [user('c2', 'Test it')])];
    expect(sameTurns(record, copy)).toBe(true);
    expect(sameTurns(record, [copy[0] ?? turn('x', 'done', []), turn('f3', 'done', [user('c3', 'Test it again')])])).toBe(false);
    // One turn, edited before the copy: its own id, and another prompt.
    expect(sameTurns(record.slice(0, 1), [turn('t9', 'done', [user('c9', 'Fix it now')])])).toBe(false);
  });
});

describe('what a branch counts and keeps', () => {
  const record = [turn('t1', 'done', [user('r1', 'Fix it'), agent('r2', 'Fixed.')]), turn('t2', 'done', []), turn('t3', 'interrupted', [])];
  test("the turns after one, in the agent's own record", () => {
    expect([turnsAfter(record, 't1'), turnsAfter(record, 't3'), turnsAfter(record, 'tx'), turnsAfter([], 't1')]).toEqual([2, 0, null, null]);
  });
  test("its conversation: the copy's record, with what the app saw of those turns (its commands, its notes)", () => {
    const seen = conv([
      turn('t1', 'done', [user('u1', 'Fix it'), command('c1'), agent('a1', 'Fixed.'), appNote('app-4')]),
      turn('t2', 'done', [user('u2', 'Test it')]),
      turn('notes', 'done', [appNote('app-5')]),
    ], { made: 6, waiting: [] });
    const b = branchConversation(seen, record.slice(0, 1));
    expect(b.turns.map((t) => [t.id, t.items.map((i) => i.id)])).toEqual([['t1', ['u1', 'c1', 'a1', 'app-4']]]);
    // The app's next note has an id none of these has.
    expect([b.made, b.waiting, b.dropped]).toEqual([6, [], 0]);
  });
  test('turns the app left out for its limits come back from the record, messages only', () => {
    const seen = conv([turn('t2', 'done', [user('u2', 'Test it'), command('c2')])], { dropped: 4, droppedTurn: 't1' });
    expect(branchConversation(seen, record.slice(0, 2)).turns.map((t) => [t.id, t.items.map((i) => i.id)])).toEqual([['t1', ['r1', 'r2']], ['t2', ['u2', 'c2']]]);
  });
  test("a copy whose turns have ids of their own is the record alone, never the app's turns twice", () => {
    const seen = conv([turn('t1', 'done', [user('u1', 'Fix it'), command('c1')])]);
    const copy = [turn('f1', 'done', [user('r1', 'Fix it')])];
    expect(branchConversation(seen, copy).turns).toEqual(copy);
  });
  test('its title: the conversation’s, marked as a branch once', () => {
    expect([branchTitle('Fix it'), branchTitle('Branch · Fix it'), branchTitle('')]).toEqual(['Branch · Fix it', 'Branch · Fix it', '']);
    // Held to a title's length, as a first prompt is.
    expect(branchTitle('x'.repeat(200))).toBe(`Branch · ${'x'.repeat(50)}…`);
  });
  test('the only prompt edited names the tab again; a branch stays marked as one', () => {
    expect([editedTitle('Fix it', 'Fix it now'), editedTitle('Branch · Fix it', '\n  Fix it now\nand test'), editedTitle('Branch · x', 'y'.repeat(200))])
      .toEqual(['Fix it now', 'Branch · Fix it now', `Branch · ${'y'.repeat(50)}…`]);
  });
});

test('the box editing the last prompt: Return sends, ⇧Return is a new line, Esc leaves it; an input method keeps its keys', () => {
  const k = (key: string, o: Partial<ComposerKey> = {}): ComposerKey => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...o });
  expect([editKey(k('Enter')), editKey(k('Enter', { shiftKey: true })), editKey(k('Escape')), editKey(k('a'))]).toEqual(['send', null, 'cancel', null]);
  expect([editKey(k('Enter', { isComposing: true })), editKey(k('Escape', { isComposing: true })), editKey(k('Enter', { metaKey: true }))]).toEqual([null, null, null]);
});
