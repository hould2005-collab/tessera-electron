import { expect, test } from 'vitest';
import { centredFrame, openingFrame, restoredFrame } from '../../src/core/window-frame';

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

test('where the window opens: where it was left, else centred', () => {
  const primary = screens[0] ?? { x: 0, y: 0, width: 0, height: 0 };
  const o = { saved: undefined, screens, primary };
  const own = { x: 40, y: 60, width: 1000, height: 700 };
  const centred = centredFrame(primary);
  expect(openingFrame({ ...o, saved: own })).toEqual(own);
  expect(openingFrame({ ...o, saved: { x: 5000, y: 5000, width: 900, height: 600 } })).toEqual(centred);
  expect(openingFrame(o)).toEqual(centred);
});
