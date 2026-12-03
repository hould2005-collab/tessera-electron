// Day and night (asked for on 2026-12-03): Tessera follows macOS's appearance, or keeps to Day
// or Night. Night is 0.2's Dracula Velvet; Day is Alucard, Dracula's own light theme, with the
// same roles. Main sets Electron's `nativeTheme.themeSource`, so every page (the app's, the
// viewer's, the conversations' and zellij's) sees `prefers-color-scheme` and draws itself; the
// sessions' zellij is told with `zellij action set-light-theme` / `set-dark-theme`, between
// config.kdl's theme_light and theme_dark (`themeScript` in host-scripts.ts). No Node, DOM or
// scripts here: the terminal's preload takes the palettes.

export type Appearance = 'system' | 'day' | 'night';

export const appearances: readonly Appearance[] = ['system', 'day', 'night'];

export const appearanceTitles: Record<Appearance, string> = { system: 'Follow macOS', day: 'Day', night: 'Night' };

/** A setting as read back: anything else (an older build's, none) follows macOS. */
export const parseAppearance = (v: unknown): Appearance => appearances.find((a) => a === v) ?? 'system';

/** Electron's `nativeTheme.themeSource` for it. */
export const themeSource = (a: Appearance): 'system' | 'light' | 'dark' => (a === 'day' ? 'light' : a === 'night' ? 'dark' : 'system');

/**
 * The colours, by role. The CSS keeps its own copy (velvet.css, the viewer's page.css), with a
 * few shades of its own: a test holds these roles equal there, and the terminal's background
 * and text (`terminalLook`) and zellij's (config.kdl's text_unselected) to them.
 */
export interface Palette {
  background: string;
  /** One step below the background: the sidebar, code blocks. */
  sunk: string;
  /** Selected and raised things. */
  raised: string;
  comment: string;
  /** Quiet text: between comment and text. */
  dim: string;
  text: string;
  purple: string;
  orange: string;
  green: string;
  red: string;
  cyan: string;
}

export const palettes: Record<'night' | 'day', Palette> = {
  night: {
    background: '#282a36', sunk: '#21222c', raised: '#44475a', comment: '#6272a4', dim: '#a3a8c3', text: '#f8f8f2',
    purple: '#bd93f9', orange: '#ffb86c', green: '#50fa7b', red: '#ff5555', cyan: '#8be9fd',
  },
  day: {
    background: '#fffbeb', sunk: '#f3eed7', raised: '#cfcfde', comment: '#635d97', dim: '#57536e', text: '#1f1f1f',
    purple: '#644ac9', orange: '#a34d14', green: '#14710a', red: '#cb3a2a', cyan: '#036a96',
  },
};

export const paletteFor = (dark: boolean): Palette => (dark ? palettes.night : palettes.day);

/** Behind each view until its page draws, so a view coming up doesn't flash the other look. */
export const viewBackground = (dark: boolean): string => paletteFor(dark).background;
