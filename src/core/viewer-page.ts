// The pages the viewer shows: rendered Markdown, highlighted code, a picture, a message.
// Everything they need is inline; files next to the document come through the app's `zmfile:`
// scheme. Each page gets a fresh nonce from the caller, so only its own script runs.
import pageCss from '../../assets/viewer/page.css?raw';
import pageJs from '../../assets/viewer/page.js?raw';
import { escapeAttribute, escapeHTML, markdownBody } from './viewer';

/**
 * Only the page's own script runs (by nonce): a Markdown file's raw HTML can show things but
 * not run code, load frames or send anything anywhere.
 */
export function viewerPolicy(nonce: string): string {
  return `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; `
    + 'img-src zmfile: data: blob: https: http:; media-src zmfile: data: blob:; font-src zmfile: data: blob:; '
    + "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
}

/** JSON to put inside a <script>: "<" escaped, so no text can end the element. */
export function scriptJSON(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function page(body: string, script: string, nonce: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${viewerPolicy(nonce)}">
<meta name="color-scheme" content="dark">
<style>${pageCss}</style>
</head><body>
${body}
<script nonce="${nonce}">
${pageJs}
${script}
</script>
</body></html>`;
}

export function markdownPage(source: string, nonce: string): string {
  return page(`<article class="markdown">${markdownBody(source)}</article>`, 'highlightBlocks();', nonce);
}

/** `line`: scroll there and mark it. */
export function codePage(text: string, language: string, line: number | null, nonce: string): string {
  return page('<div id="code" class="code"></div>', `renderCode(${scriptJSON(text)}, ${scriptJSON(language)}, ${line === null ? 'null' : String(line)});`, nonce);
}

export function imagePage(src: string, name: string, nonce: string): string {
  return page(`<div class="image" id="frame"><img id="img" src="${escapeAttribute(src)}" alt="${escapeAttribute(name)}"></div>
<div class="size" id="size"></div>`, 'imageView();', nonce);
}

export function messagePage(text: string, nonce: string): string {
  return page(`<div class="message">${escapeHTML(text)}</div>`, '', nonce);
}
