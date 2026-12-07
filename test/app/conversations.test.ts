// The agent tabs (src/app/conversations.ts) over stand-in links: agent-tabs.json, the tabs'
// numbers, what each intent asks of the link, and what is passed on to the store.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { Conversations } from '../../src/app/conversations';
import { agentTabsText, type AgentTab } from '../../src/core/agent-tabs';
import type { SendOutcome } from '../../src/core/agent-link';
import { emptyConversation, makeItem, type AgentKind, type ConversationEvent } from '../../src/core/conversation';
import { rewindProblems } from '../../src/core/conversation-actions';
import { noQueue } from '../../src/core/prompt-queue';
import { FakeLink } from './fakes';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const tab = (o: Partial<AgentTab> = {}): AgentTab => ({ host: 'h1', session: '~∕a', kind: 'codex', number: 1, threadId: 't1', title: 'Fix it', folder: '/home/a', ...o });

function make(o: { file?: string; hosts?: string[]; folderAtFile?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tessera-tabs-'));
  dirs.push(dir);
  const file = join(dir, 'agent-tabs.json');
  if (o.file !== undefined) writeFileSync(file, o.file);
  if (o.folderAtFile === true) mkdirSync(file);
  const links = new Map<string, FakeLink>();
  const told = { changed: 0, conversations: [] as string[], states: [] as string[], logged: [] as string[], seen: [] as string[] };
  const hosts = new Set(o.hosts ?? ['h1', 'h2']);
  const c = new Conversations({
    file,
    link: (host: string, kind: AgentKind) => {
      if (!hosts.has(host)) return null;
      const l = new FakeLink();
      links.set(`${host} ${kind}`, l);
      return l;
    },
    log: (l) => { told.logged.push(l); },
    changed: () => { told.changed += 1; },
    conversationChanged: (t) => { told.conversations.push(`${t.session}@${String(t.number)}`); },
    // Each tab's state as attention would read it when told.
    statesChanged: (h) => { told.states.push(h); told.seen.push(c.tabs.map((t) => c.pane(t).state).join(',')); },
    now: () => Date.UTC(2026, 11, 3, 1, 2, 3),
  });
  const saved = async () => { await c.flushed(); return readFileSync(file, 'utf8'); };
  return { c, file, dir, links, told, hosts, saved };
}

test("at launch: the tabs kept are opened, those of hosts that are gone dropped, and the file written again", async () => {
  const kept = { tabs: [tab(), tab({ host: 'gone', number: 4, threadId: 't9' }), tab({ number: 2, threadId: 't2' })], next: {} };
  const { c, links, saved } = make({ file: agentTabsText(kept) });
  await c.load(['h1', 'h2']);
  expect(c.tabs.map((t) => t.threadId)).toEqual(['t1', 't2']);
  expect(links.get('h1 codex')?.calls).toEqual(['open t1 /home/a', 'open t2 /home/a']);
  expect(JSON.parse(await saved())).toMatchObject({ tabs: [{ threadId: 't1' }, { threadId: 't2' }] });
});

test("a file it can't read is kept aside under a name of its own, and it starts with none", async () => {
  for (const text of ['{"tabs": ', JSON.stringify({ version: 2, tabs: [tab()] })]) {
    const { c, dir } = make({ file: text });
    expect(await c.load(['h1'])).toBe('Tessera couldn’t read its agent tabs, so it starts with none. The file is kept as “agent-tabs 2026-12-03T01-02-03Z unreadable.json”.');
    expect(c.tabs).toEqual([]);
    expect(readdirSync(dir)).toEqual(['agent-tabs 2026-12-03T01-02-03Z unreadable.json']);
    expect(readFileSync(join(dir, 'agent-tabs 2026-12-03T01-02-03Z unreadable.json'), 'utf8')).toBe(text);
  }
});

test("one it can't open isn't written over", async () => {
  const { c, file, dir } = make({ folderAtFile: true });
  expect(await c.load(['h1'])).toMatch(/leaves the file as it is/);
  await c.newTab('h1', 's', 'codex', '/');
  await c.flushed();
  expect([readdirSync(dir), readdirSync(file)]).toEqual([['agent-tabs.json'], []]);
});

test('a new tab: a thread in the folder, the next number, kept, and passed on', async () => {
  const { c, links, told, saved } = make();
  await c.load(['h1']);
  const one = await c.newTab('h1', '~∕a', 'codex', '/home/a');
  const two = await c.newTab('h1', '~∕a', 'codex', '/home/a');
  expect([one.ok && one.value.number, two.ok && two.value.number]).toEqual([1, 2]);
  expect(links.get('h1 codex')?.calls).toEqual(['start /home/a', 'start /home/a']);
  expect(told.changed).toBeGreaterThan(0);
  expect(told.states).toContain('h1');
  // Closing the first doesn't give its number again.
  c.close({ host: 'h1', session: '~∕a', number: 1 });
  const three = await c.newTab('h1', '~∕a', 'codex', '/home/a');
  expect(three.ok && three.value.number).toBe(3);
  expect(JSON.parse(await saved())).toMatchObject({ version: 1, tabs: [{ number: 2 }, { number: 3 }], next: { 'h1\n~∕a': 4 } });
});

test("a thread that won't start: its reason, and no tab", async () => {
  const { c, links } = make();
  await c.load(['h1']);
  const l = links.get('h1 codex') ?? (await c.newTab('h1', 's', 'codex', '/'), links.get('h1 codex'));
  if (l === undefined) throw new Error('no link');
  l.next = { ok: false, message: "Codex (codex) isn't installed on This Mac." };
  const before = c.tabs.length;
  expect(await c.newTab('h1', 's', 'codex', '/')).toEqual({ ok: false, message: "Codex (codex) isn't installed on This Mac." });
  expect(c.tabs.length).toBe(before);
  expect(await c.newTab('nohost', 's', 'codex', '/')).toEqual({ ok: false, message: "There's no host nohost." });
});

test("a prompt that doesn't go leaves the tab without a name", async () => {
  const { c, links } = make({ file: agentTabsText({ tabs: [tab({ title: '' })], next: {} }) });
  await c.load(['h1']);
  const l = links.get('h1 codex');
  if (l === undefined) throw new Error('no link');
  l.send = () => Promise.resolve({ ok: false, message: 'gpu is not connected.' });
  const ref = { host: 'h1', session: '~∕a', number: 1 };
  expect(await c.send(ref, 'Do it')).toBe('gpu is not connected.');
  expect(c.find(ref)?.title).toBe('');
});

test('attention counts a tab once its history is in, and none once quitting', async () => {
  const { c, links, told } = make({ file: agentTabsText({ tabs: [tab()], next: {} }) });
  await c.load(['h1']);
  const t = c.tabs[0];
  const l = links.get('h1 codex');
  if (t === undefined || l === undefined) throw new Error('no tab');
  expect(c.inAttention(t)).toBe(false);
  const states = told.states.length;
  // Its record comes in with nothing new in it: attention still hears the tab has joined.
  l.resume('t1', []);
  expect([c.inAttention(t), told.states.length]).toEqual([true, states + 1]);
  await c.stop();
  expect(c.inAttention(t)).toBe(false);
});

test('a host listing its sessions: tabs of one with no row go, as if it were deleted', async () => {
  const { c, links, saved } = make({ file: agentTabsText({ tabs: [tab(), tab({ session: 'scratch', threadId: 't2' })], next: {} }) });
  await c.load(['h1']);
  c.sessionsListed('h1', new Set(['~∕a']));
  expect(c.tabs.map((t) => t.threadId)).toEqual(['t1']);
  expect(links.get('h1 codex')?.calls).toContain('close t2');
  expect(JSON.parse(await saved())).toMatchObject({ tabs: [{ threadId: 't1' }] });
});

test('the first prompt names the tab; send, interrupt and answer go to its thread', async () => {
  const { c, links } = make({ file: agentTabsText({ tabs: [tab({ title: '' })], next: {} }) });
  await c.load(['h1']);
  const ref = { host: 'h1', session: '~∕a', number: 1 };
  expect(await c.send(ref, '\n  Fix the sidebar rows\nand more')).toBeNull();
  expect(c.find(ref)?.title).toBe('Fix the sidebar rows');
  // Its turn seen and over: the next isn't queued behind it.
  links.get('h1 codex')?.apply('t1', { kind: 'turnStarted', turnId: 'turn' }, { kind: 'turnEnded', turnId: 'turn', state: 'done', error: null });
  await c.send(ref, 'then this');
  expect(c.find(ref)?.title).toBe('Fix the sidebar rows');
  await c.interrupt(ref);
  expect(c.answer(ref, 'k', true)).toBeNull();
  const l = links.get('h1 codex');
  if (l !== undefined) l.answers = false;
  expect(c.answer(ref, 'k', false)).toBe('That question isn’t waiting any more.');
  expect(l?.calls).toEqual(['open t1 /home/a', 'send t1 \n  Fix the sidebar rows\nand more', 'send t1 then this', 'interrupt t1', 'answer t1 k true', 'answer t1 k false']);
  expect(await c.send({ ...ref, number: 9 }, 'x')).toBe('That tab is closed.');
});

test('what is passed on: every change to the view, to the sidebar only when its row would change', async () => {
  const { c, links, told } = make({ file: agentTabsText({ tabs: [tab()], next: {} }) });
  await c.load(['h1']);
  const l = links.get('h1 codex');
  if (l === undefined) throw new Error('no link');
  l.apply('t1', { kind: 'turnStarted', turnId: 'u1' });
  const sidebar = told.changed, states = told.states.length;
  // Words while it works: for the view only.
  for (const w of ['Hel', 'lo', ' there']) l.apply('t1', { kind: 'delta', turnId: 'u1', itemId: 'i1', to: 'text', text: w, make: { kind: 'agent', text: '' } });
  expect([told.changed, told.states.length]).toEqual([sidebar, states]);
  expect(told.conversations.length).toBeGreaterThanOrEqual(4);
  l.apply('t1', { kind: 'turnEnded', turnId: 'u1', state: 'done', error: null });
  expect(told.changed).toBe(sidebar + 1);
  expect(told.states.length).toBe(states + 1);
  // A thread no tab has: nothing.
  const n = told.conversations.length;
  l.apply('other', { kind: 'turnStarted', turnId: 'x' });
  expect(told.conversations.length).toBe(n);
});

test("a session gone takes its tabs and lets their threads go; a host gone ends its program", async () => {
  const { c, links, saved } = make({ file: agentTabsText({ tabs: [tab(), tab({ session: '~∕b', number: 1, threadId: 't3' }), tab({ host: 'h2', threadId: 't4' })], next: {} }) });
  await c.load(['h1', 'h2']);
  c.sessionGone('h1', '~∕a');
  expect(c.tabs.map((t) => t.threadId)).toEqual(['t3', 't4']);
  expect(links.get('h1 codex')?.calls).toContain('close t1');
  c.hostGone('h2');
  expect(c.tabs.map((t) => t.threadId)).toEqual(['t3']);
  expect(links.get('h2 codex')?.calls.at(-1)).toBe('closeAll');
  expect(JSON.parse(await saved())).toMatchObject({ tabs: [{ threadId: 't3' }] });
  // The session's numbers stay: one made again with the name doesn't reuse them.
  const again = await c.newTab('h1', '~∕a', 'codex', '/home/a');
  expect(again.ok && again.value.number).toBe(2);
});

test('hostUp reaches only that host’s links; stop ends them all and keeps the file', async () => {
  const { c, links, file } = make({ file: agentTabsText({ tabs: [tab(), tab({ host: 'h2', threadId: 't4' })], next: {} }) });
  await c.load(['h1', 'h2']);
  c.hostUp('h2');
  expect(links.get('h1 codex')?.calls).not.toContain('hostUp');
  expect(links.get('h2 codex')?.calls).toContain('hostUp');
  await c.stop();
  expect([links.get('h1 codex')?.calls.at(-1), links.get('h2 codex')?.calls.at(-1)]).toEqual(['closeAll', 'closeAll']);
  expect(existsSync(file)).toBe(true);
  expect(await c.newTab('h1', 's', 'codex', '/')).toMatchObject({ ok: false });
});

test("Codex and agy on one host: a link each, a session's numbers shared between them, and both ended with the host", async () => {
  const { c, links, saved } = make({ file: agentTabsText({ tabs: [tab(), tab({ kind: 'agy', number: 2, threadId: 's2', folder: '/home/b' })], next: {} }) });
  await c.load(['h1']);
  // Each opened on its own agent's link, in its folder (agy loads a session with it).
  expect([links.get('h1 codex')?.calls, links.get('h1 agy')?.calls]).toEqual([['open t1 /home/a'], ['open s2 /home/b']]);
  const agy = links.get('h1 agy');
  if (agy === undefined) throw new Error('no link');
  agy.next = { ok: true, value: 's3' };
  const made = await c.newTab('h1', '~∕a', 'agy', '/home/a');
  expect(made.ok && [made.value.number, made.value.kind, made.value.threadId]).toEqual([3, 'agy', 's3']);
  expect(await c.send({ host: 'h1', session: '~∕a', number: 2 }, 'Tidy up')).toBeNull();
  expect(agy.calls.slice(1)).toEqual(['start /home/a', 'send s2 Tidy up']);
  expect(JSON.parse(await saved())).toMatchObject({ tabs: [{ kind: 'codex', number: 1 }, { kind: 'agy', number: 2 }, { kind: 'agy', number: 3 }] });
  c.hostGone('h1');
  expect([links.get('h1 codex')?.calls.at(-1), agy.calls.at(-1), c.tabs]).toEqual(['closeAll', 'closeAll', []]);
});

test('Start Again: only from a stuck tab, starting its host’s program for its agent again; the ask counts the other tabs on that program', async () => {
  const { c, links, told } = make({ file: agentTabsText({ tabs: [
    tab({ kind: 'agy', threadId: 's1' }), tab({ kind: 'agy', number: 2, threadId: 's2' }), tab({ number: 3 }),
    tab({ kind: 'agy', host: 'h2', threadId: 's4' }),
  ], next: {} }) });
  await c.load(['h1', 'h2']);
  const agy = links.get('h1 agy');
  const [one, two] = c.tabs;
  if (agy === undefined || one === undefined || two === undefined) throw new Error('no tab');
  // Its own agent's tabs on its host only: not Codex's, nor another host's.
  expect(c.sharing(one)).toEqual({ others: 1, running: 0 });
  agy.apply('s2', { kind: 'turnStarted', turnId: 'u1' });
  expect(c.sharing(one)).toEqual({ others: 1, running: 1 });
  // One that is over isn't opened again, so isn't counted.
  agy.over.set('s2', 'Over.');
  expect(c.sharing(one)).toEqual({ others: 0, running: 0 });
  agy.over.delete('s2');
  const ref1 = { host: 'h1', session: '~∕a', number: 1 };
  // Not stuck: nothing is done.
  expect([c.startAgain(ref1), c.stuck(one), agy.calls.includes('restart')]).toEqual([null, null, false]);
  agy.stuckThreads.set('s1', 'held');
  expect(c.stuck(one)).toBe('held');
  expect(c.startAgain(ref1)).toBeNull();
  expect([agy.calls.at(-1), links.get('h1 codex')?.calls.includes('restart'), links.get('h2 agy')?.calls.includes('restart')]).toEqual(['restart', false, false]);
  expect(told.logged.at(-1)).toBe('Antigravity on h1 started again from tab @agy-1 of ~∕a');
  expect(c.startAgain({ ...ref1, number: 9 })).toBe('That tab is closed.');
});

// MARK: The queue

const started = (turnId: string): ConversationEvent => ({ kind: 'turnStarted', turnId });
/** A turn's end; cut off is the connection going. */
const ended = (turnId: string, state: 'done' | 'interrupted' | 'failed' | 'cutOff' = 'done'): ConversationEvent =>
  (state === 'cutOff' ? { kind: 'dropped' } : { kind: 'turnEnded', turnId, state, error: null });
const settle = () => new Promise((r) => setTimeout(r, 0));
const ref = { host: 'h1', session: '~∕a', number: 1 };

/** A tab whose history is in, on a link whose sends answer with the turns `turns` names in order (each turn seen only when the test says). */
async function queued(kind: AgentKind = 'codex') {
  const m = make({ file: agentTabsText({ tabs: [tab({ kind })], next: {} }) });
  await m.c.load(['h1']);
  const l = m.links.get(`h1 ${kind}`);
  const t = m.c.tabs[0];
  if (l === undefined || t === undefined) throw new Error('no tab');
  l.resume('t1', []);
  const answers: SendOutcome[] = [];
  l.send = (threadId, text) => {
    l.calls.push(`send ${threadId} ${text}`);
    return Promise.resolve(answers.shift() ?? { ok: true, value: `turn-${String(l.calls.length)}` });
  };
  const rows = () => m.c.queueView(t).rows.map((r) => r.text);
  return { ...m, l, t, answers, rows, state: () => m.c.pane(t).state, sent: () => l.calls.filter((x) => x.startsWith('send ')) };
}

test('a prompt while a turn runs waits in the queue, and goes when that turn ends done; the tab works on between them', async () => {
  const { c, l, t, told, answers, rows, state, sent } = await queued();
  l.apply('t1', started('u1'));
  expect(await c.send(ref, 'then this')).toBeNull();
  expect(await c.send(ref, 'and this')).toBeNull();
  expect([sent(), rows()]).toEqual([[], ['then this', 'and this']]);
  answers.push({ ok: true, value: 'u2' }, { ok: true, value: 'u3' });
  const seen = told.seen.length;
  l.apply('t1', ended('u1'));
  // At once, as the turn ends: no gap for a "done" to show in.
  expect([sent(), rows(), state()]).toEqual([['send t1 then this'], ['and this'], 'working']);
  await settle();
  // Codex answered with its turn, not yet seen: still on its way.
  expect([state(), c.queueView(t).sending]).toEqual(['working', true]);
  l.apply('t1', started('u2'));
  expect([state(), c.queueView(t).sending]).toEqual(['working', false]);
  l.apply('t1', ended('u2'));
  expect(sent()).toEqual(['send t1 then this', 'send t1 and this']);
  await settle();
  l.apply('t1', started('u3'), ended('u3'));
  expect([state(), rows(), c.queueView(t)]).toEqual(['done', [], noQueue]);
  // Attention heard no change from working until the last turn was done.
  expect(told.seen.slice(seen)).toEqual(['done']);
});

test('stopped, failed or cut off, the queue holds and says why; a prompt sent then goes now, and the queue goes on after its turn', async () => {
  for (const how of ['interrupted', 'failed', 'cutOff'] as const) {
    const { c, l, t, rows, state, sent } = await queued();
    l.apply('t1', started('u1'));
    await c.send(ref, 'queued');
    l.apply('t1', ended('u1', how));
    expect([sent(), rows()]).toEqual([[], ['queued']]);
    expect(c.queueView(t).note).toMatch(/^Held, as the last turn/);
    expect(state()).toBe(how === 'interrupted' ? 'idle' : 'failed');
    expect(await c.send(ref, 'now')).toBeNull();
    expect(sent()).toEqual(['send t1 now']);
    await settle();
    l.apply('t1', started('turn-2'));
    expect(c.queueView(t).note).toBeNull();
    l.apply('t1', ended('turn-2'));
    expect(sent()).toEqual(['send t1 now', 'send t1 queued']);
  }
});

test('Edit and Remove take a prompt out, once; a closed tab takes its queue; it holds 50', async () => {
  const { c, l, t, rows } = await queued();
  l.apply('t1', started('u1'));
  await c.send(ref, 'one');
  await c.send(ref, 'two');
  const [one, two] = c.queueView(t).rows;
  expect(c.unqueue(ref, one?.id ?? 0)).toBe('one');
  expect(c.unqueue(ref, one?.id ?? 0)).toBeNull();
  expect(rows()).toEqual(['two']);
  for (let n = 0; n < 49; n += 1) expect(await c.send(ref, `p${String(n)}`)).toBeNull();
  expect(await c.send(ref, 'one too many')).toBe('The queue is full: 50 prompts are waiting.');
  expect(rows()).toHaveLength(50);
  c.close(ref);
  expect([c.queueView(t), c.unqueue(ref, two?.id ?? 0)]).toEqual([noQueue, null]);
});

test('Send Now, Codex: the prompt joins the running turn; one Codex turns down is put back first, saying why until the turn ends', async () => {
  const { c, l, t, answers, rows, sent } = await queued();
  l.apply('t1', started('u1'));
  await c.send(ref, 'faster');
  await c.send(ref, 'later');
  answers.push({ ok: true, value: 'u1' });
  const first = c.queueView(t).rows[0]?.id ?? 0;
  expect(await c.sendQueuedNow(ref, first)).toBeNull();
  expect([sent(), rows()]).toEqual([['send t1 faster'], ['later']]);
  // A turn that can't be steered (a review): the prompt stays queued, first.
  answers.push({ ok: false, message: 'Codex didn’t take the prompt: not steerable' });
  expect(await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0)).toBeNull();
  expect(rows()).toEqual(['later']);
  // Not held: it goes with the turn's end, and says why it didn't go now.
  expect(c.queueView(t).note).toBe('Waits for this turn. Codex didn’t take the prompt: not steerable');
  l.apply('t1', ended('u1'));
  expect(sent()).toEqual(['send t1 faster', 'send t1 later', 'send t1 later']);
});

test('a turn refused a steer, then stopped: the line says the stop, not the refusal', async () => {
  const { c, l, t, answers } = await queued();
  l.apply('t1', started('u1'));
  await c.send(ref, 'faster');
  answers.push({ ok: false, message: 'Codex didn’t take the prompt: not steerable' });
  await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0);
  l.apply('t1', ended('u1', 'interrupted'));
  expect(c.queueView(t).note).toBe('Held, as the last turn was stopped.');
});

test('a queued prompt Codex may have taken (no answer) holds the queue until the person says: never sent again on its own', async () => {
  const { c, l, t, answers, rows, sent } = await queued();
  l.apply('t1', started('u1'));
  await c.send(ref, 'next');
  answers.push({ ok: false, message: 'Codex didn’t answer the prompt: timed out', unsure: true });
  l.apply('t1', ended('u1'));
  await settle();
  expect([rows(), c.queueView(t).note]).toEqual([['next'], 'Held: Codex didn’t answer the prompt: timed out It may have gone anyway; Send Now sends it again.']);
  // It had taken it after all: its turn runs and ends, and the queue doesn't send it again.
  l.apply('t1', started('x'), ended('x'));
  expect(sent()).toEqual(['send t1 next']);
  expect(await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0)).toBeNull();
  expect(sent()).toEqual(['send t1 next', 'send t1 next']);
});

test('Edit or Remove on the prompt a stop was asked for: the next isn’t sent in its place; the queue holds', async () => {
  const { c, l, t, rows, sent } = await queued('agy');
  l.apply('t1', started('u1'));
  await c.send(ref, 'A');
  await c.send(ref, 'B');
  await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0);
  expect(c.unqueue(ref, c.queueView(t).rows[0]?.id ?? 0)).toBe('A');
  l.apply('t1', ended('u1', 'interrupted'));
  expect([sent(), rows(), c.queueView(t).note]).toEqual([[], ['B'], 'Held, as the last turn was stopped.']);
});

test('Send Now, Antigravity: the turn is stopped, and the prompt goes once the stop is over; a session still held keeps it first', async () => {
  const { c, l, t, answers, rows, sent } = await queued('agy');
  l.apply('t1', started('u1'));
  await c.send(ref, 'instead');
  await c.send(ref, 'after');
  expect(await c.sendQueuedNow(ref, c.queueView(t).rows[1]?.id ?? 0)).toBeNull();
  // The one asked for goes first, once the stop is over.
  expect([l.calls.at(-1), rows(), c.queueView(t)]).toEqual(['interrupt t1', ['after', 'instead'], expect.objectContaining({ note: 'Sends once Antigravity has stopped.', sending: true })]);
  // Asked again meanwhile: nothing more.
  expect(await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0)).toBeNull();
  expect(l.calls.filter((x) => x === 'interrupt t1')).toHaveLength(1);
  l.apply('t1', ended('u1', 'interrupted'));
  expect([sent(), rows()]).toEqual([['send t1 after'], ['instead']]);
  await settle();
  l.apply('t1', started('turn-3'));
  // agy didn't say it stopped in time: held, and the prompt is put back first with why.
  expect(await c.sendQueuedNow(ref, c.queueView(t).rows[0]?.id ?? 0)).toBeNull();
  answers.push({ ok: false, message: 'Antigravity hasn’t stopped the last prompt yet.', busy: true });
  l.apply('t1', ended('turn-3', 'interrupted'));
  await settle();
  expect([rows(), c.queueView(t).note]).toEqual([['instead'], 'Held: Antigravity hasn’t stopped the last prompt yet.']);
});

test('a prompt the agent was busy for waits in the queue, saying why; any other that didn’t go is said', async () => {
  const { c, t, answers, rows } = await queued('agy');
  answers.push({ ok: false, message: 'Antigravity hasn’t stopped the last prompt yet.', busy: true });
  expect(await c.send(ref, 'go')).toBeNull();
  expect([rows(), c.queueView(t).note]).toEqual([['go'], 'Held: Antigravity hasn’t stopped the last prompt yet.']);
  answers.push({ ok: false, message: 'Antigravity stopped: exit 1.' });
  expect(await c.send(ref, 'other')).toBe('Antigravity stopped: exit 1.');
  expect(rows()).toEqual(['go']);
});

test('send --now: Codex steers at once; Antigravity is stopped and it goes next', async () => {
  const codex = await queued();
  codex.l.apply('t1', started('u1'));
  await codex.c.send(ref, 'queued');
  expect(await codex.c.sendNow(ref, 'steer')).toBeNull();
  expect([codex.sent(), codex.rows()]).toEqual([['send t1 steer'], ['queued']]);
  const agy = await queued('agy');
  agy.l.apply('t1', started('u1'));
  await agy.c.send(ref, 'queued');
  expect(await agy.c.sendNow(ref, 'now')).toBeNull();
  expect([agy.l.calls.at(-1), agy.rows()]).toEqual(['interrupt t1', ['now', 'queued']]);
  agy.l.apply('t1', ended('u1', 'interrupted'));
  expect(agy.sent()).toEqual(['send t1 now']);
  // Idle, it simply goes.
  const idle = await queued('agy');
  expect(await idle.c.sendNow(ref, 'hi')).toBeNull();
  expect(idle.sent()).toEqual(['send t1 hi']);
});

test("a program that goes: a turn it never told of isn't waited for", async () => {
  const { c, l, t, state } = await queued();
  expect(await c.send(ref, 'hi')).toBeNull();
  await settle();
  expect([state(), c.queueView(t).sending]).toEqual(['working', true]);
  l.state = { kind: 'down', message: 'Codex stopped.', retrying: true, words: null };
  l.onState();
  expect([state(), c.queueView(t)]).toEqual(['idle', noQueue]);
});

// MARK: Branch and Edit

test('Branch: a new tab in the session, its thread the branch the link made, titled as a branch and kept; not for agy, nor while a turn runs', async () => {
  const { c, l, told, saved } = await queued();
  l.apply('t1', started('u1'), ended('u1'));
  const r = await c.branch(ref, 'u1');
  expect(r.ok && r.value).toEqual({ host: 'h1', session: '~∕a', kind: 'codex', number: 2, threadId: 'branch-1', title: 'Branch · Fix it', folder: '/home/a' });
  expect(l.calls.filter((x) => x.startsWith('branch '))).toEqual(['branch t1 u1']);
  expect(told.conversations.at(-1)).toBe('~∕a@2');
  expect(JSON.parse(await saved())).toMatchObject({ tabs: [{ threadId: 't1' }, { threadId: 'branch-1', number: 2, title: 'Branch · Fix it' }] });
  // A turn running, or a prompt on its way: what the branch counts may still change.
  l.apply('t1', started('u2'));
  expect(await c.branch(ref, 'u1')).toEqual({ ok: false, message: 'Wait for Codex to finish the turn first.' });
  l.nextBranch = { ok: false, message: 'Codex has no record of that turn.' };
  l.apply('t1', ended('u2'));
  expect(await c.branch(ref, 'u9')).toEqual({ ok: false, message: 'Codex has no record of that turn.' });
  expect(c.tabs).toHaveLength(2);
  const agy = await queued('agy');
  expect(await agy.c.branch(ref, 'u1')).toEqual({ ok: false, message: "Antigravity can't branch a conversation or edit a prompt." });
  expect(agy.l.calls.some((x) => x.startsWith('branch '))).toBe(false);
});

test('Edit the last prompt: its turn dropped, then the text sent; meanwhile a prompt waits; the only prompt names the tab again', async () => {
  const { c, l, t, sent, rows, answers } = await queued();
  answers.push({ ok: true, value: 'u2' });
  l.apply('t1', started('u1'), { kind: 'item', turnId: 'u1', item: makeItem('p1', { kind: 'user', text: 'Fix it' }, 'done') }, ended('u1', 'failed'));
  let release: () => void = () => undefined;
  l.dropLastTurn = (threadId, turnId) => {
    l.calls.push(`drop ${threadId} ${turnId}`);
    return new Promise((resolve) => { release = () => { l.apply(threadId, { kind: 'rolledBack', turnId }); resolve({ ok: true, value: { only: true } }); }; });
  };
  const editing = c.editLast(ref, 'u1', 'Fix it, and test it');
  await settle();
  // A prompt sent meanwhile waits: the turn it would join may be the one going.
  expect(await c.send(ref, 'then this')).toBeNull();
  // Nothing runs yet: the tab isn't working, so its end isn't news; no branch meanwhile.
  expect([sent(), rows(), c.pane(t).state, c.queueView(t).sending]).toEqual([[], ['then this'], 'failed', true]);
  expect(await c.branch(ref, 'u1')).toEqual({ ok: false, message: 'Wait for Codex to finish the turn first.' });
  release();
  expect(await editing).toBeNull();
  expect([l.calls.filter((x) => x.startsWith('drop ') || x.startsWith('send ')), c.conversation(t).turns, c.find(ref)?.title])
    .toEqual([['drop t1 u1', 'send t1 Fix it, and test it'], [], 'Fix it, and test it']);
  // The queue goes on after the new turn, as after any prompt sent while it held.
  l.apply('t1', started('u2'));
  l.apply('t1', ended('u2'));
  expect(sent()).toEqual(['send t1 Fix it, and test it', 'send t1 then this']);
});

test('a branch holds its tab: a prompt sent meanwhile waits, and goes once the branch is made; no edit meanwhile', async () => {
  const { c, l, t, sent, rows, state, answers } = await queued();
  l.apply('t1', started('u1'), ended('u1'));
  answers.push({ ok: true, value: 'u2' });
  let made: () => void = () => undefined;
  l.branchThread = (threadId, turnId) => {
    l.calls.push(`branch ${threadId} ${turnId}`);
    return new Promise((resolve) => { made = () => { l.convs.set('branch-1', emptyConversation); resolve({ ok: true, value: 'branch-1' }); }; });
  };
  const branching = c.branch(ref, 'u1');
  await settle();
  // The turns counted can't change under it.
  expect(await c.editLast(ref, 'u1', 'again')).toBe('Wait for Codex to finish the turn first.');
  expect(await c.send(ref, 'then this')).toBeNull();
  expect([sent(), rows(), state()]).toEqual([[], ['then this'], 'done']);
  made();
  expect((await branching).ok).toBe(true);
  expect([sent(), rows()]).toEqual([['send t1 then this'], []]);
  // One that failed lets go of the tab too.
  await settle();
  l.apply('t1', started('u2'));
  l.apply('t1', ended('u2'));
  l.branchThread = () => Promise.resolve({ ok: false, message: 'Codex’s copy of the conversation didn’t match it, so no branch was made. Try again.' });
  expect((await c.branch(ref, 'u1')).ok).toBe(false);
  expect([c.queueView(t), state()]).toEqual([noQueue, 'done']);
});

test('the only prompt of a branch edited: the tab named by it, still marked as a branch', async () => {
  const { c, l } = await queued();
  l.apply('t1', started('u1'), ended('u1'));
  expect((await c.branch(ref, 'u1')).ok).toBe(true);
  const b = { ...ref, number: 2 };
  l.apply('branch-1', started('b1'), ended('b1'));
  l.nextDrop = { ok: true, value: { only: true } };
  expect(await c.editLast(b, 'b1', 'Fix it properly')).toBeNull();
  expect(c.find(b)?.title).toBe('Branch · Fix it properly');
});

test("an edit that can't go: why, the tab as it was, nothing sent; not for agy", async () => {
  const { c, l, t, sent } = await queued();
  l.apply('t1', started('u1'), ended('u1'));
  l.nextDrop = { ok: false, message: 'That prompt is no longer the last one.' };
  expect(await c.editLast(ref, 'u1', 'again')).toBe('That prompt is no longer the last one.');
  expect([sent(), c.conversation(t).turns.map((x) => x.id), c.queueView(t), c.pane(t).state]).toEqual([[], ['u1'], noQueue, 'done']);
  l.apply('t1', started('u2'));
  expect(await c.editLast(ref, 'u1', 'again')).toBe('Wait for Codex to finish the turn first.');
  const agy = await queued('agy');
  expect(await agy.c.editLast(ref, 'u1', 'again')).toBe("Antigravity can't branch a conversation or edit a prompt.");
  expect(await c.editLast({ ...ref, number: 9 }, 'u1', 'x')).toBe('That tab is closed.');
});

test("an edit's drop that failed while a prompt waited: why said, the turn kept, and the prompt goes", async () => {
  const { c, l, t, sent, rows, state } = await queued();
  l.apply('t1', started('u1'), ended('u1'));
  let fail: () => void = () => undefined;
  l.dropLastTurn = (threadId, turnId) => {
    l.calls.push(`drop ${threadId} ${turnId}`);
    return new Promise((resolve) => { fail = () => { resolve({ ok: false, message: rewindProblems.unsure }); }; });
  };
  const editing = c.editLast(ref, 'u1', 'again');
  await settle();
  expect(await c.send(ref, 'then this')).toBeNull();
  expect([sent(), rows()]).toEqual([[], ['then this']]);
  fail();
  expect(await editing).toBe(rewindProblems.unsure);
  expect([sent(), rows(), c.conversation(t).turns.map((x) => x.id), state()]).toEqual([['send t1 then this'], [], ['u1'], 'working']);
});

test('a link that throws in a branch or an edit lets go of the tab: what waited goes', async () => {
  for (const act of ['branch', 'edit'] as const) {
    const { c, l, sent, rows } = await queued();
    l.apply('t1', started('u1'), ended('u1'));
    let thrown: () => void = () => undefined;
    const broken = () => new Promise<never>((_resolve, reject) => { thrown = () => { reject(new Error('broken')); }; });
    l.branchThread = broken;
    l.dropLastTurn = broken;
    const going = act === 'branch' ? c.branch(ref, 'u1') : c.editLast(ref, 'u1', 'again');
    await settle();
    expect(await c.send(ref, 'then this')).toBeNull();
    expect([act, sent(), rows()]).toEqual([act, [], ['then this']]);
    thrown();
    await expect(going).rejects.toThrow('broken');
    expect([act, sent(), rows()]).toEqual([act, ['send t1 then this'], []]);
  }
});
