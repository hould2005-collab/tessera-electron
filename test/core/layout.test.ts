import { describe, expect, test } from 'vitest';
import * as L from '../../src/core/layout';

const base: L.LayoutInput = { width: 1280, height: 800, sidebarHidden: false, sidebarWidth: 260, viewer: null, corner: null };

describe('the window', () => {
  test('sidebar, its line, and the terminal to the top edge', () => {
    const l = L.layout(base);
    expect(l.sidebar).toEqual({ x: 0, y: 0, width: 260, height: 800 });
    expect(l.sidebarHandle).toEqual({ x: 260, y: 0, width: 1, height: 800 });
    expect(l.terminal).toEqual({ x: 261, y: 0, width: 1019, height: 800 });
    expect(l.strip).toBeNull();
    expect(l.viewer).toBeNull();
    expect(l.overlay).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  });
  test('the sidebar keeps to 200…420', () => {
    expect(L.layout({ ...base, sidebarWidth: 50 }).sidebar?.width).toBe(200);
    expect(L.layout({ ...base, sidebarWidth: 900 }).sidebar?.width).toBe(420);
  });
  test('sidebar hidden: a strip on top, the terminal under it', () => {
    const l = L.layout({ ...base, sidebarHidden: true });
    expect(l.sidebar).toBeNull();
    expect(l.strip).toEqual({ x: 0, y: 0, width: 1280, height: 32 });
    expect(l.terminal).toEqual({ x: 0, y: 32, width: 1280, height: 768 });
  });
});

describe('the viewer', () => {
  const shown = { shown: true, filling: false, width: 560 };
  test('beside the terminal, its content under its tabs and bar', () => {
    const l = L.layout({ ...base, viewer: shown });
    expect(l.viewer).toEqual({ x: 720, y: 0, width: 560, height: 800 });
    expect(l.viewerHandle).toEqual({ x: 715, y: 0, width: 5, height: 800 });
    expect(l.viewerContent).toEqual({ x: 720, y: L.viewerChrome, width: 560, height: 800 - L.viewerChrome });
    expect(l.terminal).toEqual({ x: 261, y: 0, width: 454, height: 800 });
  });
  test('the terminal keeps 320, the viewer 300', () => {
    expect(L.layout({ ...base, viewer: { ...shown, width: 2000 } }).terminal?.width).toBe(320);
    expect(L.layout({ ...base, viewer: { ...shown, width: 10 } }).viewer?.width).toBe(300);
    expect(L.viewerWidth(500, 700)).toBe(375);
  });
  test('hidden: as if closed', () => {
    expect(L.layout({ ...base, viewer: { ...shown, shown: false } })).toEqual(L.layout(base));
  });
  test('filling the window: over everything, the terminal hidden', () => {
    const l = L.layout({ ...base, viewer: { ...shown, filling: true } });
    expect(l.viewer).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
    expect(l.viewerContent).toEqual({ x: 0, y: L.viewerChrome, width: 1280, height: 800 - L.viewerChrome });
    expect(l.terminal).toBeNull();
    expect(l.viewerHandle).toBeNull();
  });
  test('a terminal too small for a real size is hidden, not shrunk', () => {
    // 760 wide, the widest sidebar: 339 left, of which the viewer takes 300 and its line 5.
    const l = L.layout({ ...base, width: 760, sidebarWidth: 420, viewer: shown });
    expect(l.viewer?.width).toBe(300);
    expect(l.detail.width).toBe(34);
    expect(l.terminal).toBeNull();
  });
  test('dragging the lines', () => {
    expect(L.draggedSidebar(260, 30)).toBe(290);
    expect(L.draggedSidebar(260, -300)).toBe(200);
    expect(L.draggedViewer(560, 40, 1019)).toBe(520);
    expect(L.draggedViewer(560, -900, 1019)).toBe(694);
  });
});

describe('the transfer panel', () => {
  test("in the terminal's bottom right corner", () => {
    const l = L.layout({ ...base, corner: { width: 340, height: 120 } });
    expect(l.corner).toEqual({ x: 1280 - 12 - 340, y: 800 - 12 - 120, width: 340, height: 120 });
  });
  test('beside the viewer, and smaller when there is no room', () => {
    const l = L.layout({ ...base, viewer: { shown: true, filling: false, width: 2000 }, corner: { width: 340, height: 120 } });
    expect(l.corner).toEqual({ x: 261 + 12, y: 668, width: 296, height: 120 });
  });
  test("in the window's corner while the viewer fills it", () => {
    const l = L.layout({ ...base, viewer: { shown: true, filling: true, width: 560 }, corner: { width: 340, height: 120 } });
    expect(l.corner).toEqual({ x: 928, y: 668, width: 340, height: 120 });
  });
});
