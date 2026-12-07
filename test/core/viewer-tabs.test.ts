import { describe, expect, test } from 'vitest';
import * as V from '../../src/core/viewer-tabs';

const H = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const req = (path: string, line: number | null = null, session: string | null = 's'): V.OpenRequest => ({ host: H, path, line, session });
const paths = (v: V.ViewerTabs): string[] => v.tabs.map((t) => `${t.preview ? '~' : ''}${t.path}`);

describe("the viewer's tabs", () => {
  test('the first open makes the preview tab and shows the viewer', () => {
    const o = V.open(V.noTabs, req('/a.md'), 't1');
    expect(o).toMatchObject({ id: 't1', fresh: true });
    expect(paths(o.tabs)).toEqual(['~/a.md']);
    expect(o.tabs.current).toBe('t1');
    expect(o.tabs.shown).toBe(true);
  });
  test('the next open takes the preview tab\'s place', () => {
    const v = V.open(V.open(V.noTabs, req('/a.md'), 't1').tabs, req('/b.md'), 't2');
    expect(paths(v.tabs)).toEqual(['~/b.md']);
    expect(v.tabs.current).toBe('t2');
  });
  test('a kept tab stays; a new file opens a preview tab right of the one on screen', () => {
    let v = V.keep(V.open(V.noTabs, req('/a.md'), 't1').tabs, 't1');
    v = V.open(v, req('/b.md'), 't2').tabs;
    v = V.keep(v, 't2');
    v = V.select(v, 't1');
    v = V.open(v, req('/c.md'), 't3').tabs;
    expect(paths(v)).toEqual(['/a.md', '~/c.md', '/b.md']);
  });
  test('a file with a kept tab selects it, with the new line and session', () => {
    let v = V.keep(V.open(V.noTabs, req('/a.md', 3), 't1').tabs, 't1');
    v = V.open(v, req('/b.md'), 't2').tabs;
    const o = V.open(v, req('/a.md', 9, 'other'), 't3');
    expect(o).toMatchObject({ id: 't1', fresh: false });
    expect(o.tabs.current).toBe('t1');
    expect(o.tabs.tabs[0]).toMatchObject({ line: 9, session: 'other' });
    expect(paths(o.tabs)).toEqual(['/a.md', '~/b.md']);
  });
  test('the file the preview tab shows: that tab, its line kept when none is given', () => {
    const v = V.open(V.noTabs, req('/a.md', 4), 't1').tabs;
    const o = V.open(v, req('/a.md', null, null), 't2');
    expect(o).toMatchObject({ id: 't1', fresh: false });
    expect(o.tabs.tabs[0]).toMatchObject({ line: 4, session: 's' });
  });
  test('the same path on another host is another file', () => {
    const v = V.keep(V.open(V.noTabs, req('/a.md'), 't1').tabs, 't1');
    expect(V.open(v, { ...req('/a.md'), host: 'B' }, 't2').fresh).toBe(true);
  });
  test('browsing a folder keeps its tab', () => {
    const v = V.browse(V.open(V.noTabs, req('/src'), 't1').tabs, 't1', '/src/app');
    expect(paths(v)).toEqual(['/src/app']);
  });
  test('closing shows the next tab, else the one before; the last hides the viewer', () => {
    let v = V.keep(V.open(V.noTabs, req('/a'), 't1').tabs, 't1');
    v = V.keep(V.open(v, req('/b'), 't2').tabs, 't2');
    v = V.open(v, req('/c'), 't3').tabs;
    v = V.select(v, 't2');
    v = V.close(v, 't2');
    expect(v.current).toBe('t3');
    v = V.close(v, 't3');
    expect(v.current).toBe('t1');
    v = V.close(V.fill(v), 't1');
    expect(v).toMatchObject({ tabs: [], current: null, shown: false, filling: false });
    expect(V.close(v, 'nope')).toBe(v);
  });
  test('closing one not on screen leaves the one on screen', () => {
    let v = V.keep(V.open(V.noTabs, req('/a'), 't1').tabs, 't1');
    v = V.open(v, req('/b'), 't2').tabs;
    expect(V.close(v, 't1').current).toBe('t2');
  });
  test('⌘\\ never shows an empty viewer; hiding stops filling', () => {
    expect(V.toggle(V.noTabs).shown).toBe(false);
    const v = V.open(V.noTabs, req('/a'), 't1').tabs;
    expect(V.toggle(V.fill(v))).toMatchObject({ shown: false, filling: false });
    expect(V.toggle(V.hide(v)).shown).toBe(true);
  });
  test('filling: on and off; it shows the viewer; Esc leaves it; nothing to fill with no tabs', () => {
    const v = V.hide(V.open(V.noTabs, req('/a'), 't1').tabs);
    expect(V.fill(v)).toMatchObject({ shown: true, filling: true });
    expect(V.fill(V.fill(v)).filling).toBe(false);
    expect(V.unfill(V.fill(v))).toMatchObject({ shown: true, filling: false });
    expect(V.fill(V.noTabs).filling).toBe(false);
  });
  test('a step moves the preview tab in its place, under a new id, with no line; its session kept', () => {
    let v = V.keep(V.open(V.noTabs, req('/d/a.md'), 't1').tabs, 't1');
    v = V.open(v, req('/d/x.md', 7, 'one'), 't2').tabs;
    const p = V.moveTo(v, 't2', '/d/y.md', 't3');
    expect(p).toMatchObject({ id: 't3', fresh: true });
    expect(paths(p.tabs)).toEqual(['/d/a.md', '~/d/y.md']);
    expect(p.tabs.tabs[1]).toMatchObject({ id: 't3', line: null, session: 'one', preview: true });
    expect(p.tabs.current).toBe('t3');
  });
  test('a step never changes a kept tab: the file opens in the preview tab, made if there is none', () => {
    // A preview tab to take the file.
    let v = V.keep(V.open(V.noTabs, req('/d/a.md', 7, 'one'), 't1').tabs, 't1');
    v = V.open(v, req('/e/x.md'), 't2').tabs;
    const k = V.moveTo(V.select(v, 't1'), 't1', '/d/b.md', 't3');
    expect(k).toMatchObject({ id: 't3', fresh: true });
    expect(paths(k.tabs)).toEqual(['/d/a.md', '~/d/b.md']);
    expect(k.tabs.tabs[0]).toMatchObject({ id: 't1', line: 7, preview: false });
    expect(k.tabs.tabs[1]).toMatchObject({ line: null, session: 'one' });
    expect(k.tabs.current).toBe('t3');
    // None: one is made, right of the kept tab.
    const only = V.keep(V.open(V.noTabs, req('/d/a.md'), 't1').tabs, 't1');
    const made = V.moveTo(only, 't1', '/d/b.md', 't4');
    expect(made).toMatchObject({ id: 't4', fresh: true });
    expect(paths(made.tabs)).toEqual(['/d/a.md', '~/d/b.md']);
  });
  test('kept b, preview a: → selects b; → again opens c in the preview tab, and b stays', () => {
    let v = V.keep(V.open(V.noTabs, req('/d/b'), 'K').tabs, 'K');
    v = V.open(v, req('/d/a'), 'P').tabs;
    const one = V.moveTo(v, 'P', '/d/b', 'n1');
    expect(one).toMatchObject({ id: 'K', fresh: false });
    expect(paths(one.tabs)).toEqual(['/d/b', '~/d/a']);
    const two = V.moveTo(one.tabs, 'K', '/d/c', 'n2');
    expect(two).toMatchObject({ id: 'n2', fresh: true });
    expect(paths(two.tabs)).toEqual(['/d/b', '~/d/c']);
    expect(two.tabs.current).toBe('n2');
    // And back: ← from c selects b, ← from b shows a in the preview tab.
    const three = V.moveTo(two.tabs, 'n2', '/d/b', 'n3');
    expect(three).toMatchObject({ id: 'K', fresh: false });
    const four = V.moveTo(three.tabs, 'K', '/d/a', 'n4');
    expect(paths(four.tabs)).toEqual(['/d/b', '~/d/a']);
    expect(four.tabs.current).toBe('n4');
  });
  test('a step to a file another tab shows selects that tab; the stepping tab stays as it was', () => {
    let v = V.keep(V.open(V.noTabs, req('/d/b.md'), 't1').tabs, 't1');
    v = V.open(v, req('/d/a.md'), 't2').tabs;
    // From a kept tab to the preview tab's file: as an open, the preview tab is selected.
    const back = V.moveTo(V.select(v, 't1'), 't1', '/d/a.md', 't3');
    expect(back).toMatchObject({ id: 't2', fresh: false });
    expect(paths(back.tabs)).toEqual(['/d/b.md', '~/d/a.md']);
    expect(back.tabs.current).toBe('t2');
    // Kept to kept.
    const two = V.keep(V.open(v, req('/d/c.md'), 't4').tabs, 't4');
    const k = V.moveTo(V.select(two, 't1'), 't1', '/d/c.md', 't5');
    expect(k).toMatchObject({ id: 't4', fresh: false });
    expect(paths(k.tabs)).toEqual(['/d/b.md', '/d/c.md']);
    // The same path on another host is another file.
    const other = V.keep(V.open(v, { host: 'other', path: '/d/c.md', line: null, session: null }, 't5').tabs, 't5');
    expect(V.moveTo(V.select(other, 't1'), 't1', '/d/c.md', 't6')).toMatchObject({ id: 't6', fresh: true });
  });
  test('a step to its own file, or from a tab that went, changes nothing', () => {
    const v = V.open(V.noTabs, req('/d/a.md'), 't1').tabs;
    expect(V.moveTo(v, 't1', '/d/a.md', 't2').tabs).toBe(v);
    expect(V.moveTo(v, 'nope', '/d/b.md', 't2').tabs).toBe(v);
  });
  test('the tab on screen', () => {
    const v = V.open(V.noTabs, req('/a'), 't1').tabs;
    expect(V.currentTab(v)?.path).toBe('/a');
    expect(V.currentTab(V.noTabs)).toBeNull();
    expect(V.select(v, 'nope')).toBe(v);
  });
});
