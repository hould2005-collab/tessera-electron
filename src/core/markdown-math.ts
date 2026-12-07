// Formulas in Markdown: TeX between math delimiters, drawn as MathML by Temml, which Chromium
// lays out itself (MathML Core) in STIX Two Math. One markdown-it plugin for the viewer
// (viewer-page.ts) and the conversations (conversation-markdown.ts).
//
// Delimiters: \(…\), \[…\] and $$…$$ always; $…$ only as Pandoc reads it, so prices and shell
// variables stay text. A line starting with $$ or \[ opens a block that runs to its closer or
// the end, as a fence does, so a message still arriving never has a part end inside one
// (`settledParts`). The viewer also reads GitHub's ```math fences and $`…`$.

import type { MarkdownIt, StateBlock, StateInline, Token } from 'markdown-it';
import temml from 'temml';

export interface MathOptions {
  /** How the plugin's own classes start: the conversation's page starts its own with "c-". */
  prefix: string;
  /**
   * Temml's style attributes kept (the viewer's policy allows them), or the ones that matter
   * made classes and the rest dropped, colours and ids too (the conversation's refuses them).
   */
  inlineStyles: boolean;
  /** GitHub's ```math fences and $`…`$. */
  github: boolean;
}

/** A formula as MathML, or why it couldn't be drawn. */
export type Drawn = { html: string } | { error: string };

/** Temml's tree (`__renderToMathMLTree`), as far as it is changed here. */
interface MathTree {
  type?: string;
  /** An <a>: \ref and \eqref. */
  href?: string;
  attributes?: Record<string, unknown>;
  classes?: string[];
  style?: Record<string, unknown>;
  children?: MathTree[];
  toMarkup(): string;
}

// A message still arriving is drawn again with every word: each formula is drawn once.
const drawn = new Map<string, Drawn>();
const kept = 500;

/** `tex` as MathML, drawn by Temml: never a link, a picture or anything it must trust. */
export function drawMath(tex: string, display: boolean, o: Pick<MathOptions, 'prefix' | 'inlineStyles'>): Drawn {
  const key = `${o.prefix}\0${o.inlineStyles ? 's' : 'c'}${display ? 'd' : 'i'}${tex}`;
  const had = drawn.get(key);
  if (had !== undefined) {
    drawn.delete(key);
    drawn.set(key, had);
    return had;
  }
  let out: Drawn;
  try {
    const tree = temml.__renderToMathMLTree(tex, {
      displayMode: display, throwOnError: true, trust: false, strict: false,
      // No giant rules or spaces, and no macro that expands for ever.
      maxSize: [10, 100], maxExpand: 1000,
      // An inline formula may break after a relation or an operator, in a narrow pane.
      wrap: display ? 'none' : 'tex',
    }) as MathTree;
    tidy(tree, true, o);
    out = { html: tree.toMarkup() };
  } catch (e) {
    out = { error: reason(e) };
  }
  drawn.set(key, out);
  if (drawn.size > kept) drawn.delete(drawn.keys().next().value ?? '');
  return out;
}

/** What Temml draws but the pages shouldn't have. */
class Refused extends Error {}

/** Temml's words for a formula it can't read, its first line; anything else, plainly. */
function reason(e: unknown): string {
  if (e instanceof Refused) return e.message;
  const first = e instanceof Error && e.name === 'ParseError' ? (e.message.trim().split('\n')[0] ?? '').trim() : '';
  return first.replace(/ at position \d+:?$/, '').replace(/:$/, '') || "Can't draw this formula";
}

function tidy(node: MathTree, root: boolean, o: Pick<MathOptions, 'prefix' | 'inlineStyles'>): void {
  // \ref and \eqref: a link to an equation, which neither page has.
  if (node.href !== undefined || (root && node.type !== 'math')) throw new Refused("\\ref and \\eqref aren't drawn");
  // Where a formula of its own sits is the page's: its CSS centres it and scrolls it if wide.
  if (root) delete node.style?.display;
  if (!o.inlineStyles) {
    if (node.style !== undefined) {
      node.classes?.push(...styleClasses(node.style, o.prefix));
      node.style = {};
    }
    // Colours stay the theme's, and no id can clash with the page's.
    if (node.attributes !== undefined) {
      delete node.attributes.id;
      delete node.attributes.mathcolor;
      delete node.attributes.mathbackground;
    }
  }
  for (const c of node.children ?? []) tidy(c, false, o);
}

const zero = /^0(?:em|pt|px)?$/;
const sides: Readonly<Record<string, string>> = { borderTop: 't', borderBottom: 'b', borderLeft: 'l', borderRight: 'r' };

/**
 * The styles of Temml's that change how a formula reads, as classes the page's CSS draws:
 * an array's rules and column gaps, cases' and aligned's sides, \boxed, \boldsymbol and an
 * accent's size. Colours, offsets and widths go.
 */
export function styleClasses(style: Readonly<Record<string, unknown>>, prefix: string): string[] {
  const out = new Set<string>();
  for (const [name, raw] of Object.entries(style)) {
    const v = String(raw).trim();
    const p = `${prefix}math-`;
    if (name === 'textAlign' && (v === 'left' || v === 'right')) out.add(`tml-${v}`);
    else if (name === 'paddingLeft' && zero.test(v)) out.add(`${p}pl0`);
    else if (name === 'paddingLeft' && v === '1em') out.add(`${p}pl1`);
    else if (name === 'paddingRight' && zero.test(v)) out.add(`${p}pr0`);
    else if (name === 'padding' && zero.test(v)) out.add(`${p}p0`);
    else if (name === 'border' && / solid\b/.test(v)) out.add('tml-fbox');
    else if (name === 'fontWeight' && v === 'bold') out.add(`${p}bold`);
    else if ((name === 'mathDepth' || name === 'math-depth') && v === '0') out.add(`${p}depth0`);
    else {
      const side = sides[name];
      const kind = /^[\d.]+em (solid|dashed|double)$/.exec(v)?.[1];
      if (side !== undefined && kind !== undefined) out.add(`${p}b${side}-${kind}`);
    }
  }
  return [...out];
}

/** Backslashes just before `i`: an odd number escapes what is there. */
function escapedAt(s: string, i: number): boolean {
  let n = 0;
  while (i - n - 1 >= 0 && s[i - n - 1] === '\\') n++;
  return n % 2 === 1;
}

/** Where `close` is next in `s` from `from`, not escaped, ending by `max`; -1 if nowhere. */
function closerAt(s: string, close: string, from: number, max: number): number {
  for (let i = s.indexOf(close, from); i >= 0 && i + close.length <= max; i = s.indexOf(close, i + 1)) {
    if (!escapedAt(s, i)) return i;
  }
  return -1;
}

const space = (c: string | undefined): boolean => c === undefined || /\s/.test(c);

/** An inline formula at `start`: its TeX, whether it is displayed, and where it ends. */
function inlineAt(src: string, start: number, max: number, github: boolean): { tex: string; display: boolean; end: number } | null {
  const pair = src.slice(start, start + 2);
  const between = (close: string, display: boolean) => {
    const at = closerAt(src, close, start + 2, max);
    if (at < 0) return null;
    const tex = src.slice(start + 2, at);
    // A code span is read before a formula: one that holds a backtick isn't one.
    return tex.trim() === '' || tex.includes('`') ? null : { tex, display, end: at + close.length };
  };
  if (pair === '\\(') return between('\\)', false);
  if (pair === '\\[') return between('\\]', true);
  if (src[start] !== '$') return null;
  if (pair === '$$') return between('$$', true);
  if (github && pair === '$`') return githubAt(src, start, max);
  // Pandoc's $…$: no space just inside either $, and no digit just after the closing one, so
  // "$5 and $10" is text. Nor a letter, _, { or ( after it, so "$HOME/$USER" and
  // "$(CC)$(LD)" are too. The first $ after the opening one decides.
  if (start + 1 >= max || space(src[start + 1]) || src[start - 1] === '$') return null;
  for (let i = start + 1; i < max; i++) {
    const c = src[i];
    if (c === '`') return null;
    if (c !== '$' || escapedAt(src, i)) continue;
    if (space(src[i - 1]) || /^[0-9A-Za-z_{(]$/.test(src[i + 1] ?? '')) return null;
    return { tex: src.slice(start + 1, i), display: false, end: i + 1 };
  }
  return null;
}

/** GitHub's $`…`$: a code span between dollars. */
function githubAt(src: string, start: number, max: number): { tex: string; display: boolean; end: number } | null {
  let n = 0;
  while (src[start + 1 + n] === '`') n++;
  const from = start + 1 + n;
  for (let i = src.indexOf('`', from); i >= 0 && i < max; i = src.indexOf('`', i + 1)) {
    let run = 0;
    while (src[i + run] === '`') run++;
    if (run === n) return src[i + n] === '$' && i + n < max ? { tex: src.slice(from, i), display: false, end: i + n + 1 } : null;
    i += run - 1;
  }
  return null;
}

function mathInline(github: boolean) {
  return (state: StateInline, silent: boolean): boolean => {
    const found = inlineAt(state.src, state.pos, state.posMax, github);
    if (found === null) return false;
    if (!silent) {
      const t = state.push(found.display ? 'math_display' : 'math_inline', 'math', 0);
      t.content = found.tex;
      t.info = state.src.slice(state.pos, found.end);
    }
    state.pos = found.end;
    return true;
  };
}

interface BlockMeta {
  /** The closer a block never had: it runs to the end, and is shown as written. */
  unclosed: string | null;
}

/** $$ or \[ at a line's start, to its closer at a line's end; with neither, to the end. */
function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const n = (a: number[], i: number): number => a[i] ?? 0;
  if (n(state.sCount, startLine) - state.blkIndent >= 4) return false;
  const line = state.src.slice(n(state.bMarks, startLine) + n(state.tShift, startLine), n(state.eMarks, startLine));
  const open = line.startsWith('$$') ? '$$' : line.startsWith('\\[') ? '\\[' : '';
  if (open === '') return false;
  const close = open === '$$' ? '$$' : '\\]';
  const first = line.slice(2);
  const at = closerAt(first, close, 0, first.length);
  // "$$ x $$" is a block; "$$a$$ and $$b$$" is a paragraph's two formulas.
  if (at >= 0 && (first.slice(at + 2).trim() !== '' || first.slice(0, at).trim() === '')) return false;
  if (silent) return true;
  let last = startLine;
  let closed = at >= 0;
  for (let l = startLine + 1; !closed && l < endLine; l++) {
    const s = n(state.bMarks, l) + n(state.tShift, l), e = n(state.eMarks, l);
    // A line less indented than a list item's ends the item, and the formula with it.
    if (s < e && n(state.sCount, l) < state.blkIndent) break;
    last = l;
    const text = state.src.slice(s, e).trimEnd();
    closed = text.endsWith(close) && !escapedAt(text, text.length - 2);
  }
  const rest = last > startLine ? state.getLines(startLine + 1, last + 1, n(state.sCount, startLine), false) : '';
  const body = last > startLine ? `${first}\n${rest}` : first;
  const t = state.push('math_block', 'math', 0);
  t.block = true;
  t.content = at >= 0 ? first.slice(0, at) : closed ? body.trimEnd().slice(0, -2) : body;
  t.info = last > startLine ? `${line}\n${rest}` : line;
  t.markup = open;
  t.meta = { unclosed: closed ? null : close } satisfies BlockMeta;
  t.map = [startLine, last + 1];
  state.line = last + 1;
  return true;
}

export function markdownMath(md: MarkdownIt, o: MathOptions): void {
  const escape = md.utils.escapeHtml;
  const cls = (name: string): string => `${o.prefix}${name}`;
  // Before markdown-it's escape, which reads "\(" as "(".
  md.inline.ruler.before('escape', 'math_inline', mathInline(o.github));
  md.block.ruler.after('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

  // One that can't be drawn shows as it was written, as code, saying why on hover.
  const inline = (t: Token | undefined, display: boolean): string => {
    const d = drawMath(t?.content ?? '', display, o);
    if ('error' in d) return `<code class="${cls('math-error')}" title="${escape(d.error)}">${escape(t?.info ?? '')}</code>`;
    return display ? `<span class="${cls('math-display')}">${d.html}</span>` : d.html;
  };
  // One never closed is the rest of a text: shown as code until it is, as a fence is, rather
  // than drawing words as one long formula.
  const block = (tex: string, source: string, unclosed: string | null): string => {
    const d: Drawn = unclosed === null ? drawMath(tex, true, o) : { error: `No closing ${unclosed}` };
    if ('error' in d) return `<pre class="${cls('math-error')}" title="${escape(d.error)}"><code>${escape(source)}</code></pre>\n`;
    return `<div class="${cls('math-display')}">${d.html}</div>\n`;
  };
  md.renderer.rules.math_inline = (tokens, i) => inline(tokens[i], false);
  md.renderer.rules.math_display = (tokens, i) => inline(tokens[i], true);
  md.renderer.rules.math_block = (tokens, i) => {
    const t = tokens[i];
    return block(t?.content ?? '', t?.info ?? '', (t?.meta as BlockMeta | null | undefined)?.unclosed ?? null);
  };
  if (!o.github) return;
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, i, options, env, self) => {
    const t = tokens[i];
    if (t !== undefined && /^math(?:\s|$)/i.test(t.info.trim())) return block(t.content, t.content, null);
    return fence ? fence(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
  };
}
