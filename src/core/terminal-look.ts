// How the terminal in zellij's page looks, whatever each host's config says.

/**
 * JetBrainsMono Nerd Font Mono: the same letterforms as Ghostty's built-in font, and every p10k
 * / Nerd Font icon exactly one cell wide (xterm.js lays text out on a fixed grid). Menlo keeps
 * the grid if it is missing; PingFang SC for Chinese, which neither has (two cells per
 * character).
 */
export const terminalFont = '"JetBrainsMono Nerd Font Mono", Menlo, "PingFang SC", "Hiragino Sans GB", monospace';

/**
 * 13 px like Ghostty, and the full Dracula palette: zellij only sends the background and
 * foreground of its theme, so the 16 ANSI colours would otherwise be xterm's. A host's own
 * web_client theme colours still win over these.
 */
export const terminalLook = {
  font: terminalFont,
  font_size: 13,
  theme: {
    background: '#282a36', foreground: '#f8f8f2',
    cursor: '#f8f8f2', cursorAccent: '#282a36',
    selectionBackground: '#44475a', selectionInactiveBackground: '#44475a99',
    black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c',
    blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
    brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94',
    brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df',
    brightCyan: '#a4ffff', brightWhite: '#ffffff',
  } as Record<string, string>,
};

/** The terminal font sizes View ▸ Bigger / Smaller can reach, in px. */
export const fontSizes = { min: 7, max: 40 } as const;
