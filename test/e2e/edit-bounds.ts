// Where the key input last told Chromium the caret is: where an input method's candidates come
// up as it starts a composition. The EditContext is the preload's, made in its own world, whose
// EditContext.prototype the page's world doesn't share: it is read there, through CDP.

import { keyInputNames } from '../../src/core/terminal-page';
import type { CDPSession, Page } from '@playwright/test';

export interface Told { x: number; y: number; height: number }

export interface EditBounds {
  /** The caret the key input told Chromium since the last `forget`, or null if none. */
  told(): Promise<Told | null>;
  forget(): Promise<void>;
  /** Where the key element is: the caret, by the page's place for it. */
  element(): Promise<Told>;
}

interface ContextCreated { context: { id: number; name: string; auxData?: { type?: string } } }

export async function editBounds(page: Page, cdp?: CDPSession): Promise<EditBounds> {
  const s = cdp ?? await page.context().newCDPSession(page);
  const made: ContextCreated['context'][] = [];
  s.on('Runtime.executionContextCreated', (e: ContextCreated) => { made.push(e.context); });
  await s.send('Runtime.enable');
  const world = made.find((c) => c.auxData?.type === 'isolated' && c.name === 'Electron Isolated Context');
  if (world === undefined) throw new Error(`no preload world among ${made.map((c) => c.name).join(', ')}`);
  const run = async (expression: string): Promise<unknown> => {
    const r = await s.send('Runtime.evaluate', { contextId: world.id, expression, returnByValue: true });
    if (r.exceptionDetails !== undefined) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  await run(`(() => {
    const p = EditContext.prototype, was = p.updateSelectionBounds;
    globalThis.__told = null;
    p.updateSelectionBounds = function (r) { globalThis.__told = { x: r.x, y: r.y, height: r.height }; return was.call(this, r); };
  })()`);
  return {
    told: async () => (await run('globalThis.__told')) as Told | null,
    forget: async () => { await run('globalThis.__told = null'); },
    element: () => page.evaluate((id) => {
      const r = document.getElementById(id)?.getBoundingClientRect();
      return r === undefined ? { x: -1, y: -1, height: 0 } : { x: r.right, y: r.top, height: r.height };
    }, keyInputNames.element),
  };
}

/** Told the element's place, within a pixel. */
export const sameCaret = (a: Told | null, b: Told): boolean =>
  a !== null && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.height - b.height) < 1;
