// Copy, Branch and Edit on a conversation: what is copied, what is offered and when, what a
// branch drops and what it keeps of what the app saw.

import { describe, expect, test } from 'vitest';
import {
  branchConversation, branchNote, branchTitle, copiedText, editKey, editNote, rewindOffers, rewindProblems, rewindRefused, rewinds, turnsAfter,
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
  test('a fence still open while the message is written is a block to its end', () => {
    expect(codeBlocks('```py\nprint(1)\nprint(2')).toEqual(['print(1)\nprint(2']);
    expect(codeBlocks('```\n\n```')).toEqual(['']);
  });
});

describe('Branch and Edit: what is offered', () => {
  const done = conv([
    turn('t1', 'done', [user('u1', 'Fix it'), agent('a1', 'Fixed.')]),
    turn('t2', 'failed', [user('u2', 'And test it'), command('c2'), user('u3', 'with coverage')]),
  ]);
  test('Codex only: agy has no way to go back in its record', () => {
    expect([rewinds('codex'), rewinds('agy')]).toEqual([true, false]);
    expect(rewindOffers('agy', done, false)).toEqual({ branch: new Set(), edit: null });
    expect(rewindRefused('agy', done, false)).toBe(rewindProblems.cannot('agy'));
  });
  test("every turn of the agent's may branch; the last turn's prompts, with those added as it ran, may be edited", () => {
    expect(rewindOffers('codex', done, false)).toEqual({ branch: new Set(['t1', 't2']), edit: { turn: 't2', text: 'And test it\n\nwith coverage' } });
    expect(rewindRefused('codex', done, false)).toBeNull();
  });
  test('neither while a turn runs or a prompt is on its way', () => {
    const running = conv([...done.turns, turn('t3', 'running', [user('u4', 'more')])]);
    expect(rewindOffers('codex', running, false)).toEqual({ branch: new Set(), edit: null });
    expect(rewindOffers('codex', done, true)).toEqual({ branch: new Set(), edit: null });
    expect([rewindRefused('codex', running, false), rewindRefused('codex', done, true)]).toEqual([rewindProblems.busy('codex'), rewindProblems.busy('codex')]);
  });
  test("not from a turn the app made for its notes; no Edit for a turn with no prompt, or one cut short to fit", () => {
    const notes = conv([turn('notes', 'done', [appNote('app-0')])]);
    expect(rewindOffers('codex', notes, false)).toEqual({ branch: new Set(), edit: null });
    const cut: Item = { ...user('u9', 'the end of a long prompt'), cut: 10 };
    expect(rewindOffers('codex', conv([turn('t1', 'done', [cut, agent('a', 'ok')])]), false).edit).toBeNull();
    expect(rewindOffers('codex', conv([turn('t1', 'done', [agent('a', 'compacted')])]), false)).toEqual({ branch: new Set(['t1']), edit: null });
    expect(rewindOffers('codex', conv([turn('t1', 'done', [user('u', '  '), agent('a', 'ok')])]), false).edit).toBeNull();
  });
  test('what the page says where the person chooses: only the conversation goes back, not the files', () => {
    for (const note of [branchNote, editNote]) expect(note).toContain('Only the conversation goes back: files stay as they are now.');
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
});

test('the box editing the last prompt: Return sends, ⇧Return is a new line, Esc leaves it; an input method keeps its keys', () => {
  const k = (key: string, o: Partial<ComposerKey> = {}): ComposerKey => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...o });
  expect([editKey(k('Enter')), editKey(k('Enter', { shiftKey: true })), editKey(k('Escape')), editKey(k('a'))]).toEqual(['send', null, 'cancel', null]);
  expect([editKey(k('Enter', { isComposing: true })), editKey(k('Escape', { isComposing: true })), editKey(k('Enter', { metaKey: true }))]).toEqual([null, null, null]);
});
