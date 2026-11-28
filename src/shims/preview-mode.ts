/** View ▸ Hover Previews, as the page loads (`terminalExtras` reads it on every hover). */
export function previewMode(mode: 'automatic' | 'option' | 'off'): void {
  window.__zmPreviewMode = mode;
}
