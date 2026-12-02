import { expect, test } from 'vitest';
import { appKitFrame, appKitFrameKeys, centredFrame, openingFrame, restoredFrame } from '../../src/core/window-frame';

const screens = [{ x: 0, y: 25, width: 1512, height: 920 }, { x: 1512, y: 0, width: 2560, height: 1415 }];

test('a saved frame comes back while its top is on a screen', () => {
  expect(restoredFrame({ x: 100, y: 60, width: 1200, height: 760 }, screens)).toEqual({ x: 100, y: 60, width: 1200, height: 760 });
  expect(restoredFrame({ x: 1600.4, y: 10, width: 900, height: 500 }, screens)).toEqual({ x: 1600, y: 10, width: 900, height: 500 });
  // A screen that went away, or the top above every screen.
  expect(restoredFrame({ x: 5000, y: 60, width: 1200, height: 760 }, screens)).toBeNull();
  expect(restoredFrame({ x: 100, y: -400, width: 1200, height: 760 }, screens)).toBeNull();
  // Only a sliver of the top on a screen.
  expect(restoredFrame({ x: -1150, y: 60, width: 1200, height: 760 }, screens)).toBeNull();
});

test("what isn't a frame, or is smaller than the window can be", () => {
  for (const v of [null, 'x', { x: 1 }, { x: 0, y: 30, width: Number.NaN, height: 500 }, { x: 0, y: 30, width: 700, height: 500 }]) {
    expect(restoredFrame(v, screens)).toBeNull();
  }
});

test('a first window: 1280×800 centred, smaller on a small screen', () => {
  expect(centredFrame({ x: 0, y: 25, width: 1512, height: 920 })).toEqual({ x: 116, y: 85, width: 1280, height: 800 });
  expect(centredFrame({ x: 0, y: 25, width: 1024, height: 743 })).toEqual({ x: 20, y: 45, width: 984, height: 703 });
});

test("0.2's window, as AppKit kept it, from the main screen's bottom left to Electron's top left", () => {
  // A 1512×982 main screen: a 1280×800 window 100 from the left and 80 from the bottom, then
  // its screen's visible frame, which isn't used.
  expect(appKitFrame('100 80 1280 800 0 0 1512 945 ', 982)).toEqual({ x: 100, y: 102, width: 1280, height: 800 });
  // On a screen above the main one: below zero, as Electron has it.
  expect(appKitFrame('200.5 1100 900 600 0 982 2560 1415', 982)).toEqual({ x: 201, y: -718, width: 900, height: 600 });
  // On the left of the main one.
  expect(appKitFrame('-1800 100 1000 700 -2560 0 2560 1415', 982)).toEqual({ x: -1800, y: 182, width: 1000, height: 700 });
  // Then restored as any saved frame: kept only with its top on a screen.
  expect(restoredFrame(appKitFrame('100 80 1280 800 0 0 1512 945', 982), screens)).toEqual({ x: 100, y: 102, width: 1280, height: 800 });
  for (const s of ['', 'a b c d', '1 2 3', '1 2 NaN 4']) expect(appKitFrame(s, 982)).toBeNull();
});

test("where the window opens: 1.0's own frame, else 0.2's, else centred", () => {
  const primary = screens[0] ?? { x: 0, y: 0, width: 0, height: 0 };
  const o = { saved: undefined, appKit: [] as string[], mainHeight: 982, screens, primary };
  const own = { x: 40, y: 60, width: 1000, height: 700 };
  const centred = centredFrame(primary);
  expect(openingFrame({ ...o, saved: own, appKit: ['100 80 1280 800 0 0 1512 945'] })).toEqual(own);
  expect(openingFrame({ ...o, appKit: ['100 80 1280 800 0 0 1512 945'] })).toEqual({ x: 100, y: 102, width: 1280, height: 800 });
  // The first of 0.2's keys that is on a screen: one off every screen, or unreadable, is passed over.
  expect(openingFrame({ ...o, appKit: ['5000 5000 900 600', 'junk', '10 20 900 600'] })).toEqual({ x: 10, y: 362, width: 900, height: 600 });
  expect(openingFrame({ ...o, appKit: ['5000 5000 900 600'] })).toEqual(centred);
  // Once 1.0 has kept a frame, 0.2's isn't used again, even when 1.0's is off every screen.
  expect(openingFrame({ ...o, saved: { x: 5000, y: 5000, width: 900, height: 600 }, appKit: ['100 80 1280 800'] })).toEqual(centred);
  expect(openingFrame(o)).toEqual(centred);
  // SwiftUI's name for the window, then the one it gives a window it numbers.
  expect(appKitFrameKeys).toEqual(['NSWindow Frame main', 'NSWindow Frame main-AppWindow-1']);
});
