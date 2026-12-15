// The pages the viewer shows: rendered Markdown, highlighted code, a picture, a message.
// Everything they need is inline; files next to the document come through the app's `zmfile:`
// scheme. Each page gets a fresh nonce from the caller, so only its own script runs. Markdown is
// drawn here rather than in viewer.ts, which the window's pages import for paths: so they don't
// load markdown-it and Temml.
import MarkdownIt from 'markdown-it';
import mathCss from '../../assets/math.css?raw';
import pageCss from '../../assets/viewer/page.css?raw';
import pageJs from '../../assets/viewer/page.js?raw';
import { markdownMath } from './markdown-math';
import { escapeAttribute, escapeHTML } from './viewer';

/**
 * Only the page's own script runs (by nonce): a Markdown file's raw HTML can show things but
 * not run code, load frames or send anything anywhere.
 */
export function viewerPolicy(nonce: string): string {
  return `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; `
    + 'img-src zmfile: data: blob: https: http:; media-src zmfile: data: blob:; font-src zmfile: data: blob:; '
    + "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
}

const markdown = new MarkdownIt({ html: true });
// Formulas, GitHub's ways too; the page's policy allows Temml's styles.
markdownMath(markdown, { prefix: '', inlineStyles: true, github: true, streaming: false });
// As 0.2 wrote them: struck text as <del>, and pictures loaded as they scroll in.
markdown.renderer.rules.s_open = () => '<del>';
markdown.renderer.rules.s_close = () => '</del>';
const image = markdown.renderer.rules.image;
markdown.renderer.rules.image = (tokens, i, options, env, self) => {
  tokens[i]?.attrSet('loading', 'lazy');
  return image ? image(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
};
// GitHub's task lists: "- [ ] x" and "- [x] x" as check boxes (0.2's page script did this).
markdown.core.ruler.after('inline', 'task-lists', (state) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const t = tokens[i], para = tokens[i - 1], item = tokens[i - 2];
    if (t?.type !== 'inline' || para?.type !== 'paragraph_open' || item?.type !== 'list_item_open') continue;
    const first = t.children?.[0];
    const m = first?.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null;
    if (!m || !first) continue;
    first.content = first.content.slice(m[0].length);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
    t.children?.unshift(box);
    item.attrJoin('class', 'task');
  }
});

/**
 * Markdown to HTML: CommonMark with GitHub's tables, strikethrough, task lists and formulas
 * (markdown-math.ts). Raw HTML is kept; the page's policy keeps its scripts from running.
 */
export function markdownBody(source: string): string {
  let text = source;
  let html = '';
  // YAML front matter: shown as a quiet block rather than parsed as a rule and text.
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 4);
    if (end >= 0) {
      html += `<pre class="front-matter">${escapeHTML(text.slice(4, end))}</pre>\n`;
      text = text.slice(end + 5);
    }
  }
  return html + markdown.render(text);
}

/** JSON to put inside a <script>: "<" escaped, so no text can end the element. */
export function scriptJSON(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function page(body: string, script: string, nonce: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${viewerPolicy(nonce)}">
<meta name="color-scheme" content="light dark">
<style>${pageCss}
${mathCss}</style>
</head><body>
${body}
<script nonce="${nonce}">
${pageJs}
${script}
</script>
</body></html>`;
}

export function markdownPage(source: string, nonce: string): string {
  return drawnMarkdownPage(markdownBody(source), nonce);
}

/** A Markdown file's page from its HTML, drawn elsewhere (`markdownBody`, in a worker of main's). */
export function drawnMarkdownPage(body: string, nonce: string): string {
  return page(`<article class="markdown">${body}</article>`, 'highlightBlocks();', nonce);
}

/** A Markdown file as its text, with why: drawing it crashed or took too long. */
export function undrawnMarkdownPage(text: string, note: string, nonce: string): string {
  return page(`<div class="banner">${escapeHTML(note)}</div><div id="code" class="code"></div>`, `renderCode(${scriptJSON(text)}, "text", null);`, nonce);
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

const icons = {
  folder: '<svg viewBox="0 0 16 16" class="dir"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5h6.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/></svg>',
  file: '<svg viewBox="0 0 16 16"><path d="M4 1.5h5.5L13 5v9a.5.5 0 0 1-.5.5h-8.5a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9.5 1.5V5H13"/></svg>',
  up: '<svg viewBox="0 0 16 16"><path d="M12.5 13.5h-5a3 3 0 0 1-3-3v-7"/><path d="m1.5 6 3-3 3 3"/></svg>',
} as const;

export interface FolderPage {
  /** The folder above, or null at "/". */
  parent: string | null;
  entries: readonly { name: string; isDirectory: boolean; href: string }[];
  /** What an empty folder says. */
  empty: string;
}

/** A folder: each row is a link, which the viewer follows (a folder in place, a file in a tab). */
export function folderPage(f: FolderPage, nonce: string): string {
  const row = (href: string, icon: string, name: string): string =>
    `<a class="row" href="${escapeAttribute(href)}">${icon}<span>${escapeHTML(name)}</span></a>`;
  const rows = [
    ...(f.parent === null ? [] : [row(f.parent, icons.up, '..')]),
    ...f.entries.map((e) => row(e.href, e.isDirectory ? icons.folder : icons.file, e.isDirectory ? `${e.name}/` : e.name)),
  ];
  return page(`<nav class="folder">${rows.join('\n')}${f.entries.length === 0 ? `<div class="empty">${escapeHTML(f.empty)}</div>` : ''}</nav>`, '', nonce);
}

/** A note in place of a file: one that can't be shown, or couldn't be read. `action` is a link under it. */
export function notePage(n: { title: string; detail: string; action: { title: string; href: string } | null }, nonce: string): string {
  const action = n.action === null ? '' : `<a class="action" href="${escapeAttribute(n.action.href)}">${escapeHTML(n.action.title)}</a>`;
  return page(`<div class="note"><h1>${escapeHTML(n.title)}</h1><p>${escapeHTML(n.detail)}</p>${action}</div>`, '', nonce);
}
