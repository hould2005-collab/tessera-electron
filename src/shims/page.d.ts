// zellij's web client page (0.46.1) as the shims see it: the xterm.js terminal it keeps in
// window.term, the app's message handlers (the terminal preload), and what the shims leave on
// window for each other and for the app. Only the parts the shims use.

export interface XtermCell {
  getWidth(): number;
  getChars(): string;
  extended?: { urlId?: number };
}

export interface XtermLink {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: string;
  decorations: { underline: boolean; pointerCursor: boolean };
  activate(): void;
}

export interface XtermLinkHandler {
  activate?: (ev: MouseEvent, uri: string) => void;
  hover?: (ev: MouseEvent, uri: string) => void;
  leave?: () => void;
}

export interface XtermTerminal {
  cols: number;
  rows: number;
  textarea?: HTMLTextAreaElement;
  buffer: {
    active: {
      cursorX: number;
      cursorY: number;
      viewportY: number;
      baseY: number;
      getLine(y: number): { getCell(x: number): XtermCell | undefined; translateToString(trim?: boolean): string } | undefined;
    };
  };
  options: {
    fontSize?: number;
    fontFamily?: string;
    linkHandler?: XtermLinkHandler | null;
    theme?: { background?: string; foreground?: string };
  };
  input(data: string, wasUserInput?: boolean): void;
  /** Pastes text: bracketed when the program asked for it. */
  paste(data: string): void;
  hasSelection(): boolean;
  getSelection(): string;
  registerLinkProvider(provider: { provideLinks(y: number, callback: (links: XtermLink[] | undefined) => void): void }): unknown;
  onRender(fn: () => void): unknown;
  _core?: { _oscLinkService?: { getLinkData(id: number): { uri?: string } | undefined } };
  __zmHooked?: boolean;
}

/** How the terminal looks (src/core/terminal-look.ts), in zellij's config's terms. */
/** The popups' colours, by role (appearance.ts' `Palette`). */
export interface PopupColours { background: string; sunk: string; raised: string; comment: string; text: string; purple: string; cyan: string }

export interface TerminalLook { font: string; font_size: number; theme: Record<string, string>; light: Record<string, string> }

/** A path the app says exists: which word it was (row, index), and where it leads. */
export interface PathHit { row: number; index: number; path: string; dir: boolean; display: string; line?: number; column?: number }

/** What a hover preview shows (the app's answer to zmpreview). */
export interface PreviewData {
  kind: 'text' | 'image' | 'folder' | 'note';
  display: string;
  mark?: number;
  first?: number;
  lines?: string[];
  src?: string;
  caption?: string;
  entries?: { name: string; dir: boolean }[];
  more?: number;
  text?: string;
}

/** What the page tells the app (window.webkit.messageHandlers.zm). */
export type PageMessage =
  | { copy: string }
  | { open: string }
  | { openPath: PathHit }
  | { pathMenu: PathHit }
  | { switched: string }
  | { refused: true }
  | { log: string; text: string }
  | { cell: [number, number] };

declare global {
  interface Window {
    term?: XtermTerminal;
    webkit?: {
      messageHandlers?: {
        zm?: { postMessage(body: PageMessage): void };
        zmpath?: { postMessage(body: { row: number; tokens: { text: string; col: number; fileLink: boolean }[] }): Promise<unknown> };
        zmpreview?: { postMessage(body: { path: string; dir: boolean; line: number }): Promise<PreviewData | null> };
      };
    };
    /** View ▸ Bigger / Smaller: the app's steps on top of the host's size. */
    __zmFontDelta?: number;
    __zmBaseFontSize?: number;
    __zmSetFontDelta?: (delta: number) => void;
    /** View ▸ Hover Previews. */
    __zmPreviewMode?: 'automatic' | 'option' | 'off';
    __zmResizeHold?: (on: boolean) => void;
    __zmResizeSoon?: () => void;
    __zmDropHover?: () => void;
    __zmCursor?: () => [number, number] | null;
    __zmScreenPaths?: () => { row: number; tokens: { text: string; col: number; fileLink: boolean }[] }[];
  }
}
