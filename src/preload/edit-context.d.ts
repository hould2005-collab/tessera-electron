// EditContext (https://w3c.github.io/edit-context/), which Chromium has and TypeScript's DOM
// types don't yet. Only the parts the key input uses.

interface TextUpdateEvent extends Event {
  readonly updateRangeStart: number;
  readonly updateRangeEnd: number;
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

interface CharacterBoundsUpdateEvent extends Event {
  readonly rangeStart: number;
  readonly rangeEnd: number;
}

interface EditContextEventMap {
  textupdate: TextUpdateEvent;
  textformatupdate: Event;
  characterboundsupdate: CharacterBoundsUpdateEvent;
  compositionstart: CompositionEvent;
  compositionend: CompositionEvent;
}

interface EditContext extends EventTarget {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  updateText(rangeStart: number, rangeEnd: number, text: string): void;
  updateSelection(start: number, end: number): void;
  updateControlBounds(bounds: DOMRect): void;
  updateSelectionBounds(bounds: DOMRect): void;
  updateCharacterBounds(rangeStart: number, bounds: DOMRect[]): void;
  addEventListener<K extends keyof EditContextEventMap>(type: K, listener: (ev: EditContextEventMap[K]) => void): void;
}

declare const EditContext: {
  prototype: EditContext;
  new (init?: { text?: string; selectionStart?: number; selectionEnd?: number }): EditContext;
};

interface HTMLElement {
  editContext: EditContext | null;
}
