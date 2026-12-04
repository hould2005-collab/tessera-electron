// A hold session's layout as the app has it (src/core/session-layout.ts): hold's frames in, the
// frames written out, as the session's channel carries them.
import { describe, expect, test } from 'vitest';
import { frame, paneFrame, toHold, type Frame } from '../../src/core/hold-frames';
import * as L from '../../src/core/pane-layout';
import { placed } from '../../src/core/session-layout';
import {
  focusedFromForeground, intentDo, layoutNotOurs, pageSpots, pageStep, paneGoneStep, paneSize, SessionLayout, sessionChannelTries, triesAfter, type KeptFocus,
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
    opened: (p) => { opened.push(p.id); },
    refused: (what, why, tag) => { refused.push(`${what} ${why}${tag === '' ? '' : ` ${tag}`}`); },
  }, kept);
  const hold = {
    session: (...panes: unknown[]) => { s.frame(asFrame(frame('S', j({ name: 's', folder: '/p', panes })))); },
    layout: (rev: number, l: unknown) => { s.frame(asFrame(frame('L', Uint8Array.from([...u32(rev), ...(l === null ? [] : j(l))])))); },
    opened: (id: number, more: Record<string, unknown> = {}) => { s.frame(asFrame(paneFrame('n', id, j(pane(id, more))))); },
    ended: (id: number, status: number) => { s.frame(asFrame(paneFrame('x', id, utf8Encode(String(status))))); },
    gone: (id: number) => { s.frame(asFrame(paneFrame('g', id))); },
    stale: () => { s.frame(asFrame(frame('E', j({ what: 'layout', why: 'stale' })))); },
    /** hold takes the app's last write: every client hears it, at the next revision. */
    takes: () => {
      const last = sent.findLast((x) => x.startsWith('L '));
      if (last === undefined) throw new Error('nothing written');
      const [, rev = '0', ...blob] = last.split(' ');
      s.frame(asFrame(frame('L', Uint8Array.from([...u32(Number(rev) + 1), ...utf8Encode(blob.join(' '))]))));
    },
  };
  return { s, hold, sent, refused, opened, changes: () => changes };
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
    expect(w.s.intent(placed(7, true), true).ok).toBe(true);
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

  test('nothing fed until the layout is known; then the focused pane, at its size in its tab', () => {
    const facts = { model: null, noChannel: false, fed: null, lost: null, area };
    expect(pageStep(facts)).toEqual({ do: 'wait' });
    // A pane already fed is left as it is: not resized to the whole page.
    expect(pageStep({ ...facts, fed: { pane: 1 } })).toEqual({ do: 'wait' });
    expect(pageStep({ ...facts, model: model({ tab: 1, pane: 2 }) })).toEqual({ do: 'feed', pane: 2, size: { cols: 50, rows: 30 } });
    expect(pageStep({ ...facts, model: model({ tab: 1, pane: 2 }), fed: { pane: 2 } })).toEqual({ do: 'resize', size: { cols: 50, rows: 30 } });
    expect(pageStep({ ...facts, model: model({ tab: 2, pane: 3 }), fed: { pane: 2 } })).toEqual({ do: 'feed', pane: 3, size: area });
    // A feed whose pane hold hasn't named: fed the focus instead, once the layout is known.
    expect(pageStep({ ...facts, model: model({ tab: 1, pane: 2 }), fed: { pane: null } })).toEqual({ do: 'feed', pane: 2, size: { cols: 50, rows: 30 } });
    expect(pageStep({ ...facts, model: model(null) })).toEqual({ do: 'wait' });
  });

  test("a pane whose feed said it went isn't fed again while the session's channel still focuses it", () => {
    const facts = { model: model({ tab: 1, pane: 2 }), noChannel: false, fed: null, lost: 2, area };
    expect(pageStep(facts)).toEqual({ do: 'wait' });
    expect(pageStep({ ...facts, lost: 3 })).toEqual({ do: 'feed', pane: 2, size: { cols: 50, rows: 30 } });
  });

  test("with no session's channel to be had, the page is fed the first pane, as in step 5, at the page's size", () => {
    expect(pageStep({ model: null, noChannel: true, fed: null, lost: null, area })).toEqual({ do: 'feed', pane: null, size: area });
    // Not started again while hold hasn't named its pane: resized.
    expect(pageStep({ model: null, noChannel: true, fed: { pane: null }, lost: null, area })).toEqual({ do: 'resize', size: area });
    expect(pageStep({ model: null, noChannel: true, fed: { pane: 4 }, lost: null, area: { cols: 90, rows: 20 } })).toEqual({ do: 'resize', size: { cols: 90, rows: 20 } });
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

  test("the focused pane's size: its rect, the whole page while zoomed; the page's spots, the focused pane's alone", () => {
    expect(paneSize(half, { tab: 1, pane: 1 }, area)).toEqual({ cols: 50, rows: 30 });
    const zoomed: L.Layout = { ...half, tabs: half.tabs.map((t) => (t.id === 1 ? { ...t, zoomed: 1 } : t)) };
    expect(paneSize(zoomed, { tab: 1, pane: 1 }, area)).toEqual(area);
    expect(paneSize(half, null, area)).toEqual(area);
    expect(pageSpots(half, { tab: 1, pane: 2 }, area, (p) => `/f${String(p)}`)).toEqual([{ x: 0, y: 0, width: 50, height: 30, cwd: '/f2', focused: true, floating: false }]);
    expect(pageSpots(half, null, area, () => null)).toEqual([]);
  });

  test("the page's intents: a split that fits opens a pane beside the focus; one too small, nothing", () => {
    const f = { tab: 1, pane: 1 };
    expect(intentDo({ kind: 'split', dir: 'down' }, half, f, area, () => undefined)).toEqual({ do: 'open', place: { of: 1, dir: 'down' } });
    expect(intentDo({ kind: 'split', dir: 'down' }, half, f, { cols: 100, rows: 5 }, () => undefined)).toMatchObject({ do: 'none' });
    expect(intentDo({ kind: 'newTab' }, half, f, area, () => undefined)).toEqual({ do: 'open', place: { tab: true } });
    expect(intentDo({ kind: 'close' }, half, f, area, () => undefined)).toEqual({ do: 'close', pane: 1 });
    expect(intentDo({ kind: 'close' }, half, null, area, () => undefined)).toEqual({ do: 'none', why: 'no focus' });
    // Focus moves change no layout: the focus alone.
    expect(intentDo({ kind: 'focus', dir: 'right' }, half, f, area, () => undefined)).toEqual({ do: 'focus', focus: { tab: 1, pane: 2 } });
    expect(intentDo({ kind: 'tab', place: 2 }, half, f, area, () => undefined)).toEqual({ do: 'focus', focus: { tab: 2, pane: 3 } });
    expect(intentDo({ kind: 'focus', dir: 'left' }, half, f, area, () => undefined)).toEqual({ do: 'none', why: '' });
    expect(intentDo({ kind: 'zoom' }, half, f, area, () => undefined)).toMatchObject({ do: 'layout' });
  });

  test("what runs in front: an agent, a shell or a program, in its folder, else the pane's", () => {
    const p = { ...pane(3), folder: '/home', tag: '', place: null };
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: 'claude', folder: '/w' })).toEqual({ id: 3, kind: 'agent', cwd: '/w', command: 'claude' });
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: '-zsh', folder: '' })).toEqual({ id: 3, kind: 'shell', cwd: '/home', command: '-zsh' });
    expect(focusedFromForeground(p, { id: 3, pgid: 9, name: '', folder: '' })).toEqual({ id: 3, kind: 'program', cwd: '/home', command: null });
    expect(focusedFromForeground({ ...p, folder: '' }, undefined)).toEqual({ id: 3, kind: 'program', cwd: null, command: null });
  });
});
