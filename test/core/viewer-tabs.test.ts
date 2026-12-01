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
  test('the tab on screen', () => {
    const v = V.open(V.noTabs, req('/a'), 't1').tabs;
    expect(V.currentTab(v)?.path).toBe('/a');
    expect(V.currentTab(V.noTabs)).toBeNull();
    expect(V.select(v, 'nope')).toBe(v);
  });
});
