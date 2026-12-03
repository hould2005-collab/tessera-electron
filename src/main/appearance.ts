// What main does for Day and Night (src/core/appearance.ts): Electron's nativeTheme carries the
// setting to every page; the views' own backgrounds, shown before a page draws, follow it here.

import { nativeTheme } from 'electron';
import type { Store } from '../app/store';
import { themeSource, viewBackground, type Appearance } from '../core/appearance';
import type { AppWindow } from './window';

/** The background for a view made now. */
export const background = (): string => viewBackground(nativeTheme.shouldUseDarkColors);

export function setAppearance(a: Appearance): void {
  nativeTheme.themeSource = themeSource(a);
}

/** The store and the window's views hear each change: the setting's, or macOS's under Follow macOS. */
export function watchHue(store: Store, window: AppWindow): void {
  const tell = () => {
    store.hueChanged(nativeTheme.shouldUseDarkColors);
    window.paint(background());
  };
  nativeTheme.on('updated', tell);
  tell();
}
