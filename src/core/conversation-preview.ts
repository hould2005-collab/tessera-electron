// Code and Preview for an agent's blocks of HTML and SVG, as ChatGPT shows them: which blocks
// may be previewed, where an HTML block is served from, and the policy it runs under.
//
// An SVG is drawn by the page as an image (`svgImage`), where no script of it runs and it loads
// nothing. An HTML block runs its own scripts, in a frame of the page at a fixed height: main
// serves it from its own copy of the conversation under a scheme of its own (`zmpreview:`),
// with `previewPolicy`, and the frame is sandboxed with `allow-scripts` only. So it has an
// origin of its own (no cookies, storage, or reach into the page or the app), loads nothing from
// anywhere, and can't navigate the app; the conversation's partition refuses every request of
// a frame but its own preview's (`pageRequestAllowed`). Open in Viewer writes the block to a
// file of its own in the profile's caches (`snippetFile`), which the viewer serves with the
// same policy.

/** The kinds of block that have a preview. */
export type PreviewKind = 'html' | 'svg';

/** A fence's info string ("html", "HTML title=x", "svg") as a block that may be previewed, or null. */
export function previewKind(info: string): PreviewKind | null {
  const lang = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (lang === 'html' || lang === 'htm') return 'html';
  return lang === 'svg' ? 'svg' : null;
}

/** A block longer than this is shown as code only: a preview is for a snippet. */
export const previewLimit = 1024 * 1024;
/** A preview's height in the message, in CSS pixels: Fill Window in the viewer gives it the whole window. */
export const previewHeight = 360;

export const previewScheme = 'zmpreview';

/**
 * The policy an HTML preview runs under, in its frame and in the viewer: its own inline
 * scripts and styles (eval too, which an inline script could do anyway), pictures and fonts
 * only from data it holds, nothing from anywhere else, and a sandbox of scripts only, which
 * gives it an origin of its own.
 */
export const previewPolicy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; "
  + "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; "
  + "base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'";

/** The sandbox of a preview's frame: scripts, and nothing else. */
export const previewSandbox = 'allow-scripts';

/** A block of code of an agent's message: its turn, its item, and its place in the message from 0, as Copy names it. */
export interface BlockPlace { tab: string; turn: string; item: string; block: number }

const query = (fields: Record<string, string>): string =>
  Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

/** The fields of an address's query, decoded; null when one can't be. */
export function queryFields(url: string, prefix: string): Map<string, string> | null {
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  const fields = new Map<string, string>();
  for (const part of rest.split('#')[0]?.split('&') ?? []) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    try {
      fields.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1)));
    } catch {
      return null;
    }
  }
  return fields;
}

/** A whole number from 0 written plainly ("3"), or null. */
export function place(s: string | undefined): number | null {
  if (s === undefined || !/^(?:0|[1-9]\d{0,8})$/.test(s)) return null;
  return Number(s);
}

const previewPrefix = `${previewScheme}://preview/?`;

/** Where an HTML block's preview is loaded from. The tab is named so main serves only the tab it shows. */
export const previewURL = (p: BlockPlace): string =>
  previewPrefix + query({ tab: p.tab, turn: p.turn, item: p.item, block: String(p.block) });

export function parsePreviewURL(url: string): BlockPlace | null {
  const f = queryFields(url, previewPrefix);
  const tab = f?.get('tab'), turn = f?.get('turn'), item = f?.get('item');
  const block = place(f?.get('block'));
  if (tab === undefined || turn === undefined || item === undefined || block === null) return null;
  return { tab, turn, item, block };
}

/** An SVG as the address of an image (`<img>`): drawn as a picture, where its scripts never run. */
export const svgImage = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/**
 * A block as a file for the viewer (Open in Viewer): HTML as it is, an SVG in a page of its own
 * that draws it as an image, since the viewer shows an .svg file's code. Both are served with
 * `previewPolicy`.
 */
export function snippetFile(kind: PreviewKind, text: string): { name: string; body: string } {
  if (kind === 'html') return { name: 'preview.html', body: text };
  return {
    name: 'preview.html',
    body: '<!doctype html><meta charset="utf-8"><title>SVG preview</title>'
      + '<style>html,body{margin:0;height:100%;background:#fff}body{display:flex;align-items:center;justify-content:center}'
      + 'img{max-width:100%;max-height:100%}</style>'
      + `<img alt="" src="${svgImage(text)}">`,
  };
}

/** Said when Open in Viewer has nowhere to open the file it wrote. */
export const viewerNeedsMac = 'Open in Viewer needs This Mac in the sidebar.';

/**
 * The policy the viewer serves one of its files with, when that file is one the app wrote for
 * Open in Viewer: on This Mac, in `folder` (the profile's previews), an HTML page. Null for
 * every other file, which keeps the viewer's own rules.
 */
export function snippetPolicy(local: boolean, path: string, folder: string): string | null {
  const root = folder.replace(/\/+$/, '');
  if (!local || !path.startsWith(`${root}/`) || path.split('/').includes('..')) return null;
  return /\.html$/i.test(path) ? previewPolicy : null;
}
