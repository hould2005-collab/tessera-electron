// An agent's Markdown as HTML for the conversation's page. Its raw HTML is shown as text, and a
// link is kept only to a web page, mail or a file; where a link goes is decided in main
// (`conversationLink`) when it is clicked. An image of a file is drawn from the app's own
// address for it (`DrawOptions.picture`, conversation-pictures.ts), which main loads through
// the conversation's host; one of a web address is its words and address, never loaded, since
// loading it would tell that server the conversation is open. A block of code has a Copy
// button, which the agent's own text can't make: main copies the block by its place
// (`codeBlocks`); a block of HTML or SVG that has ended has Code and Preview too
// (conversation-preview.ts).
// Formulas are drawn as MathML (markdown-math.ts).

import MarkdownIt, { type Token } from 'markdown-it';
import { conversationLink, linkScheme } from './conversation-page';
import { previewKind, previewLimit } from './conversation-preview';
import { type MathBudget, type MathEnv, markdownMath, mathBudget } from './markdown-math';

/** Past this, a text is shown as it is, not as Markdown: drawing it again on every word would be slow. */
export const markdownLimit = 200_000;

const md = new MarkdownIt({ html: false, linkify: false });
const escape = md.utils.escapeHtml;
// The page's policy refuses style attributes: Temml's are made classes, or dropped.
markdownMath(md, { prefix: 'c-', inlineStyles: false, github: false, streaming: true });

md.validateLink = (url: string): boolean => {
  const scheme = linkScheme(url);
  return scheme === undefined || scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'file';
};

// A table's column alignment as a class: the page's policy allows no style attributes.
for (const cell of ['th_open', 'td_open'] as const) {
  md.renderer.rules[cell] = (tokens, i, options, _env, self) => {
    const t = tokens[i];
    const align = /^text-align:(left|center|right)$/.exec(String(t?.attrGet('style') ?? ''))?.[1];
    if (t !== undefined && t.attrs !== null) t.attrs = t.attrs.filter(([k]) => k !== 'style');
    if (align !== undefined) t?.attrJoin('class', `c-align-${align}`);
    return self.renderToken(tokens, i, options);
  };
}

/** How an agent's text is drawn, besides its formulas' budget. */
export interface DrawOptions {
  /** Its blocks of HTML and SVG have ended, and offer Code and Preview. */
  previews?: boolean;
  /** The app's address for an image of a file, by its address in the text; without it, an image is its words. */
  picture?: (src: string) => string;
}
type AgentEnv = MathEnv & DrawOptions;

/** An image's address names a file (on the conversation's host, relative to its folder), not a web page. */
const fileImage = (src: string): boolean => conversationLink(src, '/', '/')?.kind === 'file';

md.renderer.rules.image = (tokens, i, _options, env) => {
  const t = tokens[i];
  const src = String(t?.attrGet('src') ?? '');
  const alt = t?.content ?? '';
  const picture = (env as AgentEnv | undefined)?.picture;
  const url = picture !== undefined && fileImage(src) ? picture(src) : undefined;
  if (url === undefined) return `<span class="c-image" title="${escape(src)}">[image: ${escape(alt === '' ? src : alt)}]</span>`;
  // Loaded as it comes into view; what it is is said on hover, and in its place if it can't be.
  return `<img class="c-md-picture" src="${escape(url)}" alt="${escape(alt === '' ? src : alt)}" title="${escape(src)}" data-src="${escape(src)}" loading="lazy">`;
};

const linkOpen = md.renderer.rules.link_open;
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  // Where it goes, on hover: the words may say otherwise.
  const href = tokens[i]?.attrGet('href');
  if (href != null) tokens[i]?.attrSet('title', href);
  return linkOpen ? linkOpen(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
};

const copyButton = '<button type="button" class="c-copy-block" title="Copy the code">Copy</button>';

// Copy over each block of code, and Code and Preview over one of HTML or SVG that has ended.
// They are the app's, not the agent's: raw HTML is never drawn.
for (const rule of ['fence', 'code_block'] as const) {
  const draw = md.renderer.rules[rule];
  md.renderer.rules[rule] = (tokens, i, options, env, self) => {
    const code = draw?.(tokens, i, options, env, self) ?? '';
    const t = tokens[i];
    const previews = (env as AgentEnv | undefined)?.previews === true;
    const kind = rule === 'fence' && previews && t !== undefined && t.content.length <= previewLimit ? previewKind(t.info) : null;
    if (kind === null) return `<div class="c-block">${copyButton}${code}</div>`;
    return `<div class="c-block c-previewable" data-preview="${kind}"><div class="c-block-bar">`
      + '<div class="c-switch" role="group" aria-label="Code or preview">'
      + '<button type="button" class="c-switch-code" aria-pressed="true">Code</button>'
      + '<button type="button" class="c-switch-preview" aria-pressed="false">Preview</button>'
      + `</div>${copyButton}</div>${code}</div>`;
  };
}

/** A block of code in an agent's text: its fence's info string (empty for an indented block) and its text. */
export interface CodeFence { info: string; content: string }

/**
 * Each block of code in an agent's text, in the order they are drawn, its text without the line
 * break that ends it. None past the limit, where the text is shown as it is.
 */
export function codeFences(text: string): CodeFence[] {
  if (text.length > markdownLimit) return [];
  return md.parse(text, {}).filter((t) => t.type === 'fence' || t.type === 'code_block')
    .map((t) => ({ info: t.type === 'fence' ? t.info : '', content: t.content.replace(/\n$/, '') }));
}

/** What each block's Copy button copies. */
export const codeBlocks = (text: string): string[] => codeFences(text).map((f) => f.content);

/**
 * The address of each image in an agent's text, as drawn (markdown-it's, normalised). Not an
 * image in another's words, which is text. None past the limit.
 */
export function markdownPictures(text: string): string[] {
  if (text.length > markdownLimit) return [];
  return md.parse(text, {}).flatMap((t) => (t.children ?? []).filter((c) => c.type === 'image').map((c) => String(c.attrGet('src') ?? '')));
}

/**
 * The HTML for an agent's text. Its formulas have one budget (`MathBudget`); a text drawn in
 * parts passes the same one to each, in order, to spend it as the whole would.
 */
export function agentHTML(text: string, budget: MathBudget = mathBudget(), o: DrawOptions = {}): string {
  if (text.length > markdownLimit) return `<pre class="c-plain">${escape(text)}</pre>`;
  return md.render(text, { math: budget, ...o } satisfies AgentEnv);
}

/**
 * A text still being written, as HTML: each settled part drawn once, when it settles, and the
 * rest drawn again each time. The formulas' budget goes from part to part in order, and the
 * rest has what the parts left, so the parts draw as the whole will when it is done.
 */
export class AgentDrawing {
  private drawn: { text: string; html: string; left: MathBudget }[] = [];

  /**
   * `o.picture` is the same each time for one drawing. A settled part's blocks have ended, so
   * they offer Code and Preview; the rest's don't yet.
   */
  draw(text: string, o: DrawOptions = {}): { parts: string[]; rest: string } {
    const { parts, rest } = settledParts(text);
    // A part that isn't the one drawn there (another text) is drawn again, with those after it.
    let same = 0;
    while (same < this.drawn.length && same < parts.length && this.drawn[same]?.text === parts[same]) same++;
    this.drawn.length = same;
    const left = (): MathBudget => ({ ...(this.drawn.at(-1)?.left ?? mathBudget()) });
    for (const part of parts.slice(same)) {
      const budget = left();
      this.drawn.push({ text: part, html: agentHTML(part, budget, { ...o, previews: true }), left: budget });
    }
    return { parts: this.drawn.slice(0, parts.length).map((d) => d.html), rest: agentHTML(rest, left(), { ...o, previews: false }) };
  }
}

/**
 * A text still being written, as the blocks that have ended for good and the rest. markdown-it
 * itself says where its top-level blocks start, so a part never ends inside a fence or a list
 * that the whole text's drawing would keep together. Only finished lines are read, and a part
 * ends only where a block starts after a blank line: what comes before is then settled, as
 * nothing later can join it. More text never changes a part, so each is drawn once and stays
 * (a selection in it stays too); only the rest is drawn again as words come. Past the limit,
 * where the whole is shown as it is, there are no parts.
 */
export function settledParts(text: string): { parts: string[]; rest: string } {
  if (text.length > markdownLimit) return { parts: [], rest: text };
  // Where each line starts, with markdown-it's line ends (\r\n, \r or \n).
  const starts = [0];
  for (const m of text.matchAll(/\r\n?|\n/g)) starts.push(m.index + m[0].length);
  // The last line may still grow ("2" becoming "2. b" continues a list): not read yet.
  const finished = starts.length - 1;
  if (finished < 2) return { parts: [], rest: text };
  const lines = text.slice(0, starts[finished]).replace(/\r\n?/g, '\n').replaceAll('\0', '\ufffd');
  const tokens: Token[] = [];
  md.block.parse(lines, md, {}, tokens);
  const blank = (n: number): boolean => /^[ \t]*(?:\r\n?|\n)?$/.test(text.slice(starts[n], starts[n + 1]));
  const parts: string[] = [];
  let from = 0;
  for (const t of tokens) {
    const line = t.map?.[0];
    if (t.level !== 0 || t.nesting === -1 || line === undefined || line === 0 || !blank(line - 1)) continue;
    const at = starts[line] ?? from;
    if (at > from) { parts.push(text.slice(from, at)); from = at; }
  }
  return { parts, rest: text.slice(from) };
}
