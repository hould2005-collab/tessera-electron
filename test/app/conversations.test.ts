// The agent tabs (src/app/conversations.ts) over stand-in links: agent-tabs.json, the tabs'
// numbers, what each intent asks of the link, and what is passed on to the store.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { Conversations } from '../../src/app/conversations';
import { agentTabsText, type AgentTab } from '../../src/core/agent-tabs';
import type { AgentKind } from '../../src/core/conversation';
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
  const told = { changed: 0, conversations: [] as string[], states: [] as string[], logged: [] as string[] };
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
    statesChanged: (h) => { told.states.push(h); },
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
