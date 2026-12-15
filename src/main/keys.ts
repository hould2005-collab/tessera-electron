// Keys main takes before any page or the menu (`appKey`): `before-input-event` on every page and
// view of the window, so they work whichever has focus; a few only where they aren't text's.

import type { Store } from '../app/store';
import { appKey, hintsAfterMs } from '../core/app-keys';
import type { Via } from '../core/usage';
import type { AppWindow } from './window';

export function watchKeys(win: AppWindow, store: Store, log: (line: string) => void): void {
  let timer: NodeJS.Timeout | null = null;
  let shown = false;
  const dispatch = (i: Parameters<Store['dispatch']>[0], via?: Via) => {
    store.dispatch(i, via).catch((e: unknown) => { log(`key: ${String(e)}`); });
  };
  const done = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!shown) return;
    shown = false;
    dispatch({ kind: 'hints', shown: false });
  };
  win.eachContents((wc, from) => {
    wc.on('before-input-event', (e, input) => {
      const a = appKey(input, { filling: win.current?.viewer.filling ?? false, from });
      if (a === null) return;
      switch (a.kind) {
        // A key held down counts once.
        case 'intent': e.preventDefault(); done(); dispatch(a.intent, input.isAutoRepeat ? undefined : 'key'); break;
        case 'metaDown':
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => { timer = null; shown = true; dispatch({ kind: 'hints', shown: true }); }, hintsAfterMs);
          break;
        case 'metaDone': done(); break;
        case 'dropped': e.preventDefault(); done(); break;
      }
    });
  });
  // ⌘ let go in another app: its key up never comes here.
  win.win.on('blur', done);
}
