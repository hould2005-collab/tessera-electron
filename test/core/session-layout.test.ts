// A hold session's layout as the app has it (src/core/session-layout.ts): hold's frames in, the
// frames written out, as the session's channel carries them.
import { describe, expect, test } from 'vitest';
import { frame, paneFrame, toHold, type Frame } from '../../src/core/hold-frames';
import * as L from '../../src/core/pane-layout';
import { moveIntent, placed } from '../../src/core/session-layout';
import {
  focusedFromForeground, intentDo, layoutNotOurs, layoutTold, pageSpots, pageStep, paneGoneStep, paneSize, SessionLayout, sessionChannelTries, triesAfter, type KeptFocus,
} from '../../src/core/session-layout';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

const j = (v: unknown) => utf8Encode(JSON.stringify(v));
const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const asFrame = (bytes: Uint8Array): Frame => ({ type: String.fromCharCode(bytes[0] ?? 0), payload: bytes.subarray(5) });
const pane = (id: number, more: Record<string, unknown> = {}) => ({ id, command: ['/bin/zsh'], folder: '/p', cols: 80, rows: 24, ended: false, status: null, ...more });

/** What hold sent and what the app wrote, by kind: 'L 3 {…}' for a layout at revision 3, 'k 2' for a pane seen. */
function world(kept?: KeptFocus) {
  const sent: string[] = [];
  const refused: string[] = [];
  const opened: number[] = [];
  const told: number[] = [];
  let changes = 0;
  const s = new SessionLayout({
    send: (frames) => {
      for (const f of frames) {
        const k = String.fromCharCode(f[0] ?? 0), body = f.subarray(5);
        if (k === 'L') sent.push(`L ${String(new DataView(body.buffer, body.byteOffset).getUint32(0))} ${utf8Decode(body.subarray(4))}`);
        else sent.push(`${k} ${String(new DataView(body.buffer, body.byteOffset).getUint32(0))}`);
      }
    },
    changed: () => { changes += 1; },
    facts: (p) => { told.push(p); },
    opened: (p) => { opened.push(p.id); },
    refused: (what, why, tag) => { refused.push(`${what} ${why}${tag === '' ? '' : ` ${tag}`}`); },
  }, kept);
  const hold = {
    session: (...panes: unknown[]) => { s.frame(asFrame(frame('S', j({ name: 's', folder: '/p', panes })))); },
    layout: (rev: number, l: unknown) => { s.frame(asFrame(frame('L', Uint8Array.from([...u32(rev), ...(l === null ? [] : j(l))])))); },
    opened: (id: number, more: Record<string, unknown> = {}) => { s.frame(asFrame(paneFrame('n', id, j(pane(id, more))))); },
    ended: (id: number, status: number) => { s.frame(asFrame(paneFrame('x', id, utf8Encode(String(status))))); },
    gone: (id: number) => { s.frame(asFrame(paneFrame('g', id))); },
    facts: (id: number, f: unknown) => { s.frame(asFrame(paneFrame('s', id, j(f)))); },
    stale: () => { s.frame(asFrame(frame('E', j({ what: 'layout', why: 'stale' })))); },
    /** hold takes the app's last write: every client hears it, at the next revision. */
    takes: () => {
      const last = sent.findLast((x) => x.startsWith('L '));
      if (last === undefined) throw new Error('nothing written');
      const [, rev = '0', ...blob] = last.split(' ');
      s.frame(asFrame(frame('L', Uint8Array.from([...u32(Number(rev) + 1), ...utf8Encode(blob.join(' '))]))));
    },
  };
  return { s, hold, sent, refused, opened, told, changes: () => changes };
}

const shape = (l: L.Layout) => l.tabs.map((t) => panesOf(t.root));
function panesOf(n: L.LayoutNode): unknown {
  return L.isLeaf(n) ? n.pane : { [n.axis]: n.parts.map((p) => panesOf(p.node)) };
}
const written = (sent: string[]) => sent.filter((x) => x.startsWith('L ')).map((x) => {
  const [, rev, ...blob] = x.split(' ');
  const r = L.readLayout(utf8Encode(blob.join(' ')));
  return { rev: Number(rev), tabs: r.kind === 'ok' ? shape(r.layout) : r.kind, focus: r.kind === 'ok' ? r.layout.focus : null };
});
const splitRight = (f: L.Focus | null, id: number) => (l: L.Layout) => L.split(l, f, 'right', id, { cols: 120, rows: 40 });

describe("a hold session's layout, from its channel", () => {
  test("a pane's facts: from 'S' and 'n', then each 's'; the agents are told, the pages aren't", () => {
    const w = world();
    const f = { title: 'codex', reports: [{ state: 'working', app: 'codex', at: 1 }] };
    w.hold.session(pane(1, { attention: f }), pane(2));
    w.hold.layout(0, null);
    w.hold.opened(3, { attention: { reports: [] } });
    expect([1, 2, 3].map((id) => w.s.panes.get(id)?.attention?.title ?? null)).toEqual(['codex', null, '']);
    const changes = w.changes();
    w.hold.facts(1, { ...f, bell: 9 });
    // One that isn't facts, or of a pane hold hasn't said, changes nothing.
    w.hold.facts(1, { title: 'x' });
    w.hold.facts(9, f);
    expect([w.s.panes.get(1)?.attention?.bell, w.told, w.changes() - changes]).toEqual([9, [1], 0]);
  });

  test('with none written: a tab a pane, the first focused, and nothing written', () => {
    const w = world();
    w.hold.session(pane(1), pane(2));
    w.hold.layout(0, null);
    expect([shape(w.s.layout), w.s.focus, w.s.ready, w.sent]).toEqual([[1, 2], { tab: 1, pane: 1 }, true, []]);
  });

  test("the layout hold keeps, fitted to its panes; the hint is the focus until the app chooses", () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3));
    w.hold.layout(4, { v: 1, tabs: [{ id: 7, name: 'work', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 9 } }] } }], focus: { tab: 7, pane: 1 } });
    // 9 has gone; 2 and 3, placed nowhere, have tabs of their own.
    expect(shape(w.s.layout)).toEqual([1, 2, 3]);
    expect(w.s.focus).toEqual({ tab: 7, pane: 1 });
    expect(w.s.setFocus({ tab: 9, pane: 2 })).toBe(false);
    const second = w.s.layout.tabs[1];
    expect(w.s.setFocus({ tab: second?.id ?? 0, pane: 2 })).toBe(true);
    expect(w.s.focus).toEqual({ tab: second?.id, pane: 2 });
    expect(w.sent).toEqual([]);
  });

  test('an intent is written as of the revision read; hold taking it is the next revision, and the next intent goes from there', () => {
    const w = world();
    w.hold.session(pane(1), pane(2));
    w.hold.layout(3, null);
    expect(w.s.intent((l) => L.close(l, w.s.focus, 2)).ok).toBe(true);
    expect(shape(w.s.layout)).toEqual([1]);
    // A second intent while the first is out waits for it.
    w.s.intent((l) => L.rename(l, w.s.focus, 'one'));
    expect(written(w.sent)).toEqual([{ rev: 3, tabs: [1], focus: { tab: 1, pane: 1 } }]);
    w.hold.takes();
    expect(written(w.sent).map((x) => x.rev)).toEqual([3, 4]);
    w.hold.takes();
    expect([w.s.layout.tabs[0]?.name, written(w.sent).length]).toEqual(['one', 2]);
  });

  test('a write refused as stale is made again, from the same intent, on the layout another Mac wrote', () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3));
    w.hold.layout(0, null);
    const f = w.s.focus;
    w.s.intent((l) => L.rename(l, f, 'mine'));
    // Another Mac's write lands first: every client hears it, then this one's is refused.
    const theirs = { v: 1, tabs: [{ id: 1, name: '', root: { axis: 'column', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }, { id: 2, name: '', root: { pane: 3 } }], focus: null };
    w.hold.layout(1, theirs);
    expect(w.s.layout.tabs[0]?.name).toBe('mine');
    w.hold.stale();
    w.hold.layout(1, theirs);
    expect(written(w.sent)).toEqual([
      { rev: 0, tabs: [1, 2, 3], focus: { tab: 1, pane: 1 } },
      { rev: 1, tabs: [{ column: [1, 2] }, 3], focus: { tab: 1, pane: 1 } },
    ]);
    w.hold.takes();
    expect([shape(w.s.layout), w.s.layout.tabs[0]?.name, w.refused]).toEqual([[{ column: [1, 2] }, 3], 'mine', []]);
  });

  test("an intent that no longer fits another Mac's layout is dropped and said", () => {
    const w = world();
    w.hold.session(pane(1), pane(2));
    w.hold.layout(0, null);
    w.s.intent(splitRight({ tab: 2, pane: 2 }, 5));
    w.hold.layout(1, { v: 1, tabs: [{ id: 1, name: '', root: { pane: 1 } }, { id: 3, name: '', root: { pane: 2 } }], focus: null });
    w.hold.stale();
    w.hold.layout(1, { v: 1, tabs: [{ id: 1, name: '', root: { pane: 1 } }, { id: 3, name: '', root: { pane: 2 } }], focus: null });
    expect([written(w.sent).length, w.refused, shape(w.s.layout)]).toEqual([1, ['layout no focus'], [1, 2]]);
  });

  test("a pane opened with a place is shown there at once, and written only with this app's write of it", () => {
    const w = world();
    w.hold.session(pane(1));
    w.hold.layout(0, null);
    w.hold.opened(2, { tag: 'mine', place: { of: 1, dir: 'down' } });
    expect([shape(w.s.layout), w.opened, w.sent]).toEqual([[{ column: [1, 2] }], [2], []]);
    // Another app's new tab: shown, not written.
    w.hold.opened(3, { tag: 'theirs', place: { tab: true } });
    expect([shape(w.s.layout), w.sent]).toEqual([[{ column: [1, 2] }, 3], []]);
    // This app's: written, with the focus on it.
    w.s.intent((l) => ({ ok: true, layout: l, focus: { tab: L.tabOf(l, 2)?.id ?? 0, pane: 2 } }), true);
    expect(written(w.sent)).toEqual([{ rev: 0, tabs: [{ column: [1, 2] }, 3], focus: { tab: 1, pane: 2 } }]);
    expect(w.s.focus).toEqual({ tab: 1, pane: 2 });
  });

  test('a write of what hold already keeps writes nothing', () => {
    const w = world();
    const kept = { v: 1, tabs: [{ id: 1, name: '', root: { pane: 1 } }], focus: { tab: 1, pane: 1 } };
    w.hold.session(pane(1));
    w.hold.layout(5, kept);
    w.s.intent((l) => ({ ok: true, layout: l, focus: null }), true);
    expect(w.sent).toEqual([]);
  });

  test('a program that ended with 0 closes its pane; one that ended otherwise stays with its status', () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3, { ended: true, status: 0 }), pane(4, { ended: true, status: 1 }));
    expect(w.sent).toEqual(['k 3']);
    w.hold.layout(0, null);
    w.hold.ended(1, 0);
    w.hold.ended(2, 130);
    expect([w.sent, w.s.panes.get(2)?.status, w.s.panes.get(1)?.ended]).toEqual([['k 3', 'k 1'], 130, true]);
  });

  test('the focused pane gone: the focus goes to the pane that took its space', () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3));
    w.hold.layout(0, { v: 1, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }, { id: 2, name: '', root: { pane: 3 } }], focus: null });
    w.s.setFocus({ tab: 1, pane: 2 });
    w.hold.gone(2);
    expect([shape(w.s.layout), w.s.focus]).toEqual([[1, 3], { tab: 1, pane: 1 }]);
    w.hold.gone(1);
    expect([shape(w.s.layout), w.s.focus, w.sent]).toEqual([[3], { tab: 2, pane: 3 }, []]);
  });

  test("a layout of a newer app's form: shown flat, and never written; a new pane's place still focuses it", () => {
    const w = world();
    w.hold.session(pane(4), pane(2));
    w.hold.layout(9, { v: 2, anything: true });
    expect([w.s.foreign, shape(w.s.layout)]).toEqual([true, [2, 4]]);
    expect(w.s.intent((l) => L.close(l, w.s.focus, 4))).toEqual({ ok: false, why: layoutNotOurs });
    expect(w.s.intent((l) => L.focusToward(l, w.s.focus, 'right')).ok).toBe(true);
    w.hold.opened(7, { tag: 't-1', place: { tab: true } });
    expect(w.s.intent(placed(7, true), true)).toEqual({ ok: false, why: layoutNotOurs });
    expect([w.s.focus, w.sent]).toEqual([{ tab: 3, pane: 7 }, []]);
  });

  test("the app's focus kept for the session's next channel, and taken where the layout still has it", () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3));
    w.hold.layout(0, null);
    w.s.setFocus({ tab: 3, pane: 3 });
    w.s.setFocus({ tab: 2, pane: 2 });
    const next = world(w.s.kept());
    next.hold.session(pane(1), pane(2), pane(3));
    next.hold.layout(0, null);
    expect([next.s.focus, next.s.lastIn(3)]).toEqual([{ tab: 2, pane: 2 }, 3]);
    // Its pane gone meanwhile: the layout's hint, else the first tab.
    const gone = world(w.s.kept());
    gone.hold.session(pane(1), pane(3));
    gone.hold.layout(0, null);
    expect(gone.s.focus).toEqual({ tab: 1, pane: 1 });
  });

  test("panes opened by an 'N' are told as 'n' says them, and as 'S' lists them to a channel that attached after", () => {
    const w = world();
    w.hold.session(pane(1), pane(2, { tag: 'tab-a-1' }));
    w.hold.opened(3, { tag: 'tab-a-2' });
    expect(w.opened).toEqual([2, 3]);
  });

  test('the channel closed: an unanswered write is not made again, intents not yet sent are', () => {
    const w = world();
    w.hold.session(pane(1), pane(2), pane(3));
    w.hold.layout(0, null);
    w.s.intent((l) => L.close(l, w.s.focus, 3));
    w.s.intent((l) => L.rename(l, w.s.focus, 'later'));
    w.s.reset();
    expect(w.s.ready).toBe(false);
    w.hold.session(pane(1), pane(2));
    w.hold.layout(1, { v: 1, tabs: [{ id: 1, name: '', root: { pane: 1 } }, { id: 2, name: '', root: { pane: 2 } }], focus: null });
    expect(written(w.sent).map((x) => x.rev)).toEqual([0, 1]);
    w.hold.takes();
    expect([shape(w.s.layout), w.s.layout.tabs[0]?.name]).toEqual([[1, 2], 'later']);
  });

  test("hold's refusals of this app's opens are passed on with their tags", () => {
    const w = world();
    w.hold.session(pane(1));
    w.s.frame(asFrame(frame('E', j({ what: 'open', why: 'ending', tag: 't-1' }))));
    w.s.frame(asFrame(toHold.foreground()));
    expect(w.refused).toEqual(['open ending t-1']);
  });
});

describe("a page's session", () => {
  const area = { cols: 100, rows: 30 };
  const half: L.Layout = { tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] }, zoomed: null }, { id: 2, name: '', root: { pane: 3 }, zoomed: null }], focus: null };
  const model = (focus: L.Focus | null) => ({ layout: half, focus });

  test("nothing fed until the layout is known; then the shown tab's panes, each at its size in the tab; once those are live, the others, as standbys", () => {
    const facts = { model: null, noChannel: false, fed: [], lost: new Set<number>(), live: new Set<number>(), focused: null, area };
    expect(pageStep(facts)).toEqual({ do: 'wait' });
    // Panes already fed are left as they are: not resized to the whole page.
    expect(pageStep({ ...facts, fed: [1] })).toEqual({ do: 'wait' });
    const both = [{ pane: 1, size: { cols: 50, rows: 30 }, shown: true }, { pane: 2, size: { cols: 50, rows: 30 }, shown: true }];
    const tab1 = { ...facts, model: model({ tab: 1, pane: 2 }) };
    // Each attach replays up to 4 MB: the hidden tab's wait until the shown tab's are live.
    expect(pageStep(tab1)).toEqual({ do: 'feed', panes: both });
    expect(pageStep({ ...tab1, fed: [1, 2], live: new Set([1]) })).toEqual({ do: 'feed', panes: both });
    expect(pageStep({ ...tab1, fed: [1, 2], live: new Set([1, 2]) })).toEqual({ do: 'feed', panes: [...both, { pane: 3, size: area, shown: false }] });
    // Another tab shown: those fed already are kept, hidden; one not fed yet waits.
    const tab2 = { ...facts, model: model({ tab: 2, pane: 3 }) };
    expect(pageStep({ ...tab2, fed: [1, 2] })).toEqual({ do: 'feed', panes: [{ pane: 3, size: area, shown: true }, { pane: 1, size: area, shown: false }, { pane: 2, size: area, shown: false }] });
    expect(pageStep({ ...tab2, fed: [2] })).toEqual({ do: 'feed', panes: [{ pane: 3, size: area, shown: true }, { pane: 2, size: area, shown: false }] });
    // A zoomed pane has the tab to itself: its tab's others are hidden too.
    const zoomed: L.Layout = { ...half, tabs: half.tabs.map((t) => (t.id === 1 ? { ...t, zoomed: 2 } : t)) };
    expect(pageStep({ ...facts, model: { layout: zoomed, focus: { tab: 1, pane: 2 } } })).toEqual({ do: 'feed', panes: [{ pane: 2, size: area, shown: true }] });
    expect(pageStep({ ...facts, model: { layout: zoomed, focus: { tab: 1, pane: 2 } }, live: new Set([2]) })).toEqual({ do: 'feed', panes: [
      { pane: 2, size: area, shown: true }, { pane: 1, size: area, shown: false }, { pane: 3, size: area, shown: false },
    ] });
    expect(pageStep({ ...facts, model: model(null) })).toEqual({ do: 'wait' });
  });

  test("a pane whose feed said it went isn't fed again while the session's channel still shows it", () => {
    const facts = { model: model({ tab: 1, pane: 2 }), noChannel: false, fed: [1], lost: new Set([2]), live: new Set<number>(), focused: 2, area };
    expect(pageStep(facts)).toEqual({ do: 'feed', panes: [{ pane: 1, size: { cols: 50, rows: 30 }, shown: true }] });
    expect(pageStep({ ...facts, live: new Set([1]) })).toEqual({ do: 'feed', panes: [{ pane: 1, size: { cols: 50, rows: 30 }, shown: true }, { pane: 3, size: area, shown: false }] });
    expect(pageStep({ ...facts, model: model({ tab: 2, pane: 3 }), lost: new Set([3]) })).toEqual({ do: 'wait' });
  });

  test("with no session's channel to be had, the page is fed one pane, as in step 5, at the page's size", () => {
    const facts = { model: null, noChannel: true, fed: [], lost: new Set<number>(), live: new Set<number>(), focused: null, area };
    const one = (pane: number | null) => ({ do: 'feed', panes: [{ pane, size: area, shown: true }] });
    expect(pageStep(facts)).toEqual(one(null));
    // The one fed is kept, named or not.
    expect(pageStep({ ...facts, fed: [null] })).toEqual(one(null));
    expect(pageStep({ ...facts, fed: [4] })).toEqual(one(4));
    // Of several (a tab's, and the hidden tabs'), the one the page was told has the focus.
    expect([pageStep({ ...facts, fed: [1, 3], focused: 3 }), pageStep({ ...facts, fed: [1, 3], focused: 2 })]).toEqual([one(3), one(null)]);
  });

  test('a pane gone: the session only when its feed gave up, or there is no channel to say more', () => {
    expect(paneGoneStep({ gaveUp: false, noChannel: false })).toBe('wait');
    expect(paneGoneStep({ gaveUp: true, noChannel: false })).toBe('session gone');
    expect(paneGoneStep({ gaveUp: false, noChannel: true })).toBe('session gone');
  });

  test("a session's channel is tried three times in a row that close before hold says the session; one of use starts the count again", () => {
    let tries = 0;
    for (let i = 0; i < sessionChannelTries; i++) tries = triesAfter(false, tries);
    expect(tries).toBe(3);
    expect(triesAfter(true, tries)).toBe(0);
  });

  test("the focused pane's size: its rect, the whole page while zoomed; the page's spots, the shown tab's panes", () => {
    expect(paneSize(half, { tab: 1, pane: 1 }, area)).toEqual({ cols: 50, rows: 30 });
    const zoomed: L.Layout = { ...half, tabs: half.tabs.map((t) => (t.id === 1 ? { ...t, zoomed: 1 } : t)) };
    expect(paneSize(zoomed, { tab: 1, pane: 1 }, area)).toEqual(area);
    expect(paneSize(half, null, area)).toEqual(area);
    expect(pageSpots(half, { tab: 1, pane: 2 }, area, (p) => `/f${String(p)}`)).toEqual([
      { x: 0, y: 0, width: 50, height: 30, cwd: '/f1', focused: false, floating: false, pane: 1 },
      { x: 50, y: 0, width: 50, height: 30, cwd: '/f2', focused: true, floating: false, pane: 2 },
    ]);
    expect(pageSpots(half, null, area, () => null)).toEqual([]);
  });

  test("the page's intents: a split that fits opens a pane beside the focus; one too small, nothing", () => {
    const f = { tab: 1, pane: 1 };
    // Its program starts at its size in the tab: half of pane 1's rows.
    expect(intentDo({ kind: 'split', dir: 'down' }, half, f, area, () => undefined)).toEqual({ do: 'open', place: { of: 1, dir: 'down' }, size: { cols: 50, rows: 15 } });
    expect(intentDo({ kind: 'split', dir: 'down' }, half, f, { cols: 100, rows: 5 }, () => undefined)).toMatchObject({ do: 'none' });
    expect(intentDo({ kind: 'newTab' }, half, f, area, () => undefined)).toEqual({ do: 'open', place: { tab: true }, size: area });
    expect(intentDo({ kind: 'close' }, half, f, area, () => undefined)).toEqual({ do: 'close', pane: 1 });
    expect(intentDo({ kind: 'close' }, half, null, area, () => undefined)).toEqual({ do: 'none', why: 'no focus' });
    // Focus moves change no layout: the focus alone.
    expect(intentDo({ kind: 'focus', dir: 'right' }, half, f, area, () => undefined)).toEqual({ do: 'focus', focus: { tab: 1, pane: 2 } });
    expect(intentDo({ kind: 'tab', place: 2 }, half, f, area, () => undefined)).toEqual({ do: 'focus', focus: { tab: 2, pane: 3 } });
    expect(intentDo({ kind: 'focus', dir: 'left' }, half, f, area, () => undefined)).toEqual({ do: 'none', why: '' });
    expect(intentDo({ kind: 'zoom' }, half, f, area, () => undefined)).toMatchObject({ do: 'layout' });
  });

  test('a pane clicked is focused on its tab; a line dragged resizes the pane it names, not the focused one', () => {
    const f = { tab: 2, pane: 3 };
    expect(intentDo({ kind: 'focusPane', pane: 2 }, half, f, area, () => undefined)).toEqual({ do: 'focus', focus: { tab: 1, pane: 2 } });
    expect(intentDo({ kind: 'focusPane', pane: 9 }, half, f, area, () => undefined)).toEqual({ do: 'none', why: '' });
    const r = intentDo({ kind: 'resize', dir: 'right', cells: 10, pane: 1 }, half, f, area, () => undefined);
    if (r.do !== 'layout') throw new Error(r.do);
    const c = r.intent(half);
    expect(c.ok && L.rects(c.layout.tabs[0]?.root ?? { pane: 0 }, area).get(1)).toEqual({ x: 0, y: 0, cols: 60, rows: 30 });
    // The focus isn't moved.
    expect(c.ok && c.focus).toBeNull();
    expect(intentDo({ kind: 'resize', dir: 'right', cells: 1, pane: 9 }, half, f, area, () => undefined)).toEqual({ do: 'none', why: 'gone' });
    // Without a pane, the focused one's border: pane 3 is alone in its tab.
    expect(intentDo({ kind: 'resize', dir: 'right', cells: 1 }, half, f, area, () => undefined)).toMatchObject({ do: 'none' });
  });

  test("a layout with no pane left isn't told to the page: the last pane's end stays on it", () => {
    expect([layoutTold(half), layoutTold({ tabs: [], focus: null })]).toEqual([true, false]);
  });

  test('the ⌘ moves, as intents', () => {
    expect([
      moveIntent({ kind: 'nextTab' }), moveIntent({ kind: 'previousTab' }), moveIntent({ kind: 'tabAt', place: 3 }), moveIntent({ kind: 'newTab' }),
      moveIntent({ kind: 'split', direction: 'down' }), moveIntent({ kind: 'focus', direction: 'left' }),
    ]).toEqual([
      { kind: 'tabBeside', way: 'next' }, { kind: 'tabBeside', way: 'previous' }, { kind: 'tab', place: 3 }, { kind: 'newTab' },
      { kind: 'split', dir: 'down' }, { kind: 'focus', dir: 'left' },
    ]);
  });

  test("a pane opened in a tab of its own takes the tab's name; one placed beside another leaves its tab's", () => {
    const named = placed(3, true, 'claude')(half);
    expect(named.ok && [named.layout.tabs[1]?.name, named.focus]).toEqual(['claude', { tab: 2, pane: 3 }]);
    const beside = placed(2, false, 'claude')(half);
    expect(beside.ok && [beside.layout === half, beside.focus]).toEqual([true, null]);
    expect(placed(3, true)(half)).toMatchObject({ ok: true, layout: half });
    expect(placed(9, true, 'x')(half)).toEqual({ ok: false, why: 'gone' });
  });

  test("what runs in front: an agent, a shell or a program, in its folder, else the pane's", () => {
    const p = { ...pane(3), folder: '/home', tag: '', place: null, attention: null };
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: 'claude', folder: '/w' })).toEqual({ id: 3, kind: 'agent', cwd: '/w', command: 'claude' });
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: '-zsh', folder: '' })).toEqual({ id: 3, kind: 'shell', cwd: '/home', command: '-zsh' });
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: '', folder: '' })).toEqual({ id: 3, kind: 'program', cwd: '/home', command: null });
    expect(focusedFromForeground({ ...p, folder: '' }, undefined)).toEqual({ id: 3, kind: 'program', cwd: null, command: null });
  });
});
