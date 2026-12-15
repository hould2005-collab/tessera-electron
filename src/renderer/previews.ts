// Code and Preview on a block of HTML or SVG in an agent's message (src/core/conversation-preview.ts).
// The block is drawn with the message's Markdown, as HTML the page sets; which blocks show their
// preview is the message's state (`AgentItem`), and this brings each block's nodes in line with
// it after each draw, so a block drawn again (the message ending) keeps what it showed.

import { previewHeight, previewSandbox, previewURL, svgImage, type BlockPlace } from '../core/conversation-preview';

/** Shows block `b` (a `.c-previewable`) as its preview, or as its code again; nothing when it is so already. */
export function showBlock(b: HTMLElement, on: boolean, place: BlockPlace, svg: () => string | null): void {
  if (b.classList.contains('previewing') === on) return;
  b.classList.toggle('previewing', on);
  b.querySelector('.c-switch-code')?.setAttribute('aria-pressed', String(!on));
  b.querySelector('.c-switch-preview')?.setAttribute('aria-pressed', String(on));
  if (!on) {
    for (const el of b.querySelectorAll('.c-preview, .c-open-preview')) el.remove();
    return;
  }
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'c-open-preview';
  open.title = 'Open the preview in the viewer, where Fill Window shows it whole';
  open.textContent = 'Open in Viewer';
  b.querySelector('.c-copy-block')?.before(open);
  const box = document.createElement('div');
  box.className = 'c-preview';
  if (b.dataset.preview === 'svg') {
    // An image: none of its scripts runs, and it loads nothing.
    const img = document.createElement('img');
    img.alt = 'The SVG, drawn';
    img.src = svgImage(svg() ?? '');
    box.classList.add('c-preview-svg');
    box.append(img);
  } else {
    // Its scripts run, in an origin of its own that loads nothing (`previewPolicy`, served by main).
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', previewSandbox);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = 'Preview';
    frame.height = String(previewHeight);
    frame.src = previewURL(place);
    box.append(frame);
  }
  b.querySelector('.c-block-bar')?.after(box);
}
