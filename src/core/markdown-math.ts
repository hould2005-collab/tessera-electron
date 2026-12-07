// Formulas in Markdown: TeX between math delimiters, drawn as MathML by Temml, which Chromium
// lays out itself (MathML Core) in STIX Two Math. One markdown-it plugin for the viewer
// (viewer-page.ts) and the conversations (conversation-markdown.ts).
//
// Delimiters: $$…$$, and $…$ only as Pandoc reads it, so prices and shell variables stay text.
// The conversations also read \(…\) and \[…\], which models write. The viewer reads GitHub's
// set instead, ```math fences and $`…`$ as well: in a file, "\[1\]" and "\(" are Markdown's
// escapes, which Pandoc and HTML-to-Markdown tools write. A line starting with $$ (or \[)
// opens a block. In a conversation it runs to its closer or the end, as a fence does, so a
// message still arriving never has a part end inside one (`settledParts`); in the viewer, one
// with no closer before a blank line is text.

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
  /**
   * GitHub's delimiters, the viewer's: $…$, $$…$$, ```math fences and $`…`$. Without them, the
   * conversation's: $…$, $$…$$, \(…\) and \[…\].
   */
  github: boolean;
  /**
   * Text still arriving: a block with no closer yet runs to the end, shown as written. Without
   * it, a $$ with no closer before a blank line is text ("$$ is the shell's pid").
   */
  streaming: boolean;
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

// What one formula may cost. Temml's time and output grow with its TeX, so it has a length. A
// command that defines another could make a short one megabytes (\def\a{xx…}\a\a…), so none is
// read, and neither is \verb, in which Temml's lexer can hide one. mhchem's \ce and \pu take
// time that grows faster than their text, so theirs has a length of its own. And Temml builds
// \llap's and \cancelto's insides more than once, so nesting them grows as a power: the parsed
// tree's weight bounds that before anything is built. Within these, one takes up to some tens
// of milliseconds and 300 kB of MathML.
const longest = 4000;
const chemLongest = 500;
const heaviest = 10_000;
const largest = 300_000;
const defining = new Set(['\\def', '\\gdef', '\\edef', '\\xdef', '\\let', '\\futurelet', '\\global', '\\long',
  '\\newcommand', '\\renewcommand', '\\providecommand']);
/** What a character of \ce's or \pu's weighs: mhchem takes about as long for one as Temml for this many nodes. */
const chemWeight = 4;

/**
 * What one text's formulas may cost in all, as weight (`weight`), characters of MathML and
 * milliseconds; past it the rest show as written. A page of formulas each within bounds is
 * still bounded: the viewer draws in main. Weight and characters are spent the same way each
 * time, so a text drawn in parts spends as it would drawn whole; time is the backstop, for
 * what is slow for its weight.
 */
export interface MathBudget { weight: number; chars: number; ms: number }
export const mathBudget = (): MathBudget => ({ weight: 60_000, chars: 2_000_000, ms: 300 });
const over = { error: 'Not drawn: too many formulas here' } as const;

// A message still arriving is drawn again with every word: each formula is drawn once. A big one
// is drawn each time instead, and what is kept has a size.
interface Kept { drawn: Drawn; weight: number }
const drawn = new Map<string, Kept>();
const kept = 500;
const keptChars = 2_000_000;
const bigChars = 50_000;
let keptNow = 0;
const sizeOf = (key: string, d: Drawn): number => key.length + ('html' in d ? d.html.length : d.error.length);

const clock = (globalThis as { performance?: { now(): number } }).performance ?? Date;

const settings = (display: boolean) => ({
  displayMode: display, throwOnError: true, trust: false, strict: false,
  // No giant rules or spaces, and no macro that expands for ever.
  maxSize: [10, 100] as [number, number], maxExpand: 1000,
  // An inline formula may break after a relation or an operator, in a narrow pane.
  wrap: display ? ('none' as const) : ('tex' as const),
});

/**
 * `tex` as MathML, drawn by Temml: never a link, a picture or anything it must trust. With a
 * budget, what it costs is spent from it, and once that is spent it isn't drawn.
 */
export function drawMath(tex: string, display: boolean, o: Pick<MathOptions, 'prefix' | 'inlineStyles'>, budget?: MathBudget): Drawn {
  const key = `${o.prefix}\0${o.inlineStyles ? 's' : 'c'}${display ? 'd' : 'i'}${tex}`;
  const had = drawn.get(key);
  if (had !== undefined) {
    drawn.delete(key);
    drawn.set(key, had);
    return spend(budget, had.drawn, had.weight, 0) ? had.drawn : over;
  }
  if (budget !== undefined && (budget.weight <= 0 || budget.chars <= 0 || budget.ms <= 0)) return over;
  const t0 = clock.now();
  const out = draw(tex, display, o, budget);
  const ms = clock.now() - t0;
  if (out === null) {
    if (budget !== undefined) spent(budget);
    return over;
  }
  const size = sizeOf(key, out.drawn);
  if (size <= bigChars) {
    drawn.set(key, out);
    keptNow += size;
    for (const [k, v] of drawn) {
      if (drawn.size <= kept && keptNow <= keptChars) break;
      drawn.delete(k);
      keptNow -= sizeOf(k, v.drawn);
    }
  }
  return spend(budget, out.drawn, out.weight, ms) ? out.drawn : over;
}

/** Whether there is enough left for a formula, and if so, what it cost spent. */
function spend(budget: MathBudget | undefined, d: Drawn, weight: number, ms: number): boolean {
  if (budget === undefined) return true;
  const chars = 'html' in d ? d.html.length : 0;
  budget.ms -= ms;
  if (weight > budget.weight || chars > budget.chars || budget.ms <= 0) {
    spent(budget);
    return false;
  }
  budget.weight -= weight;
  budget.chars -= chars;
  return true;
}

/** Past the budget, no formula after is drawn, a smaller one either: each would be read first. */
function spent(budget: MathBudget): void {
  budget.weight = 0;
}

/** The formula and what it weighs; null if there wasn't budget enough to finish it. */
function draw(tex: string, display: boolean, o: Pick<MathOptions, 'prefix' | 'inlineStyles'>, budget?: MathBudget): Kept | null {
  const read = lexed(tex);
  if ('error' in read) return { drawn: read, weight: 0 };
  const chem = read.chem * chemWeight;
  if (budget !== undefined && chem > budget.weight) return null;
  // A formula Temml can't read still costs reading: about a node for each two characters.
  let weight = chem + Math.ceil(tex.length / 2);
  try {
    weight = chem + weighed(temml.__parse(tex, settings(display)));
    // Refused before it is built: reading it may have cost as much as one this heavy.
    if (weight - chem > heaviest) return { drawn: { error: 'Too large to draw' }, weight: chem + heaviest };
    if (budget !== undefined && weight > budget.weight) return null;
    const tree = temml.__renderToMathMLTree(tex, settings(display)) as MathTree;
    tidy(tree, true, o);
    const html = tree.toMarkup();
    return { drawn: html.length > largest ? { error: 'Too large to draw' } : { html }, weight };
  } catch (e) {
    return { drawn: { error: reason(e) }, weight };
  }
}

// Temml's lexer's tokens (its tokenRegexString, less \verb, which isn't read), so a command is
// found here as Temml finds it. Comments aren't skipped: what one hides is read here too.
const lexer = /[ \r\n\t]+|\\(?:\n|[ \r\t]+\n?)[ \r\t]*|(\\[a-zA-Z@]+)[ \r\n\t]*|\\[^\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF][\u0300-\u036f]*|[^\\][\u0300-\u036f]*/gy;

/** Why `tex` isn't read, or how long its \ce and \pu are in all. */
function lexed(tex: string): { error: string } | { chem: number } {
  if (tex.length > longest) return { error: `Longer than ${longest.toLocaleString('en')} characters` };
  if (tex.includes('\\verb')) return { error: "\\verb isn't drawn" };
  let chem = 0;
  let depth = 0;
  let wanted = false;
  // The \ce and \pu arguments still open: where each starts, and at what depth it ends.
  const open: { from: number; depth: number }[] = [];
  lexer.lastIndex = 0;
  for (let m = lexer.exec(tex); m !== null && m[0] !== ''; m = lexer.exec(tex)) {
    const text = m[0];
    if (/^[ \r\n\t]/.test(text)) continue;
    const word = m[1];
    if (wanted) {
      wanted = false;
      if (text === '{') open.push({ from: m.index, depth });
      else chem += text.length;
    }
    if (text === '{') depth++;
    else if (text === '}') {
      depth--;
      const top = open.at(-1);
      if (top?.depth === depth) {
        open.pop();
        const length = lexer.lastIndex - top.from;
        if (length > chemLongest + 2) return { error: `\\ce and \\pu take up to ${String(chemLongest)} characters` };
        chem += length;
      }
    }
    if (word === undefined) continue;
    if (defining.has(word)) return { error: `${word}: a formula can't define commands` };
    // Temml's own (\df@tag is what \tag defines), which nothing should call.
    if (word.includes('@')) return { error: `${word} is Temml's own` };
    if (word === '\\ce' || word === '\\pu') wanted = true;
  }
  for (const top of open) {
    if (tex.length - top.from > chemLongest + 2) return { error: `\\ce and \\pu take up to ${String(chemLongest)} characters` };
    chem += tex.length - top.from;
  }
  return { chem };
}

/**
 * About how many nodes Temml builds for a parsed formula: a part the tree holds twice (as
 * \equilibriumLeft's arrows do) counts twice, \llap's inside twice and \cancelto's three times,
 * as Temml builds them. Each node is weighed once, however often it is held.
 */
function weighed(tree: unknown): number {
  const seen = new Map<object, number>();
  const of = (v: unknown): number => {
    if (typeof v !== 'object' || v === null) return 0;
    const had = seen.get(v);
    if (had !== undefined) return had;
    seen.set(v, 0);
    let w = Array.isArray(v) ? 0 : 1;
    const type = (v as { type?: unknown }).type;
    const times = type === 'lap' ? 2 : type === 'cancelto' ? 3 : 1;
    for (const [k, x] of Object.entries(v)) if (k !== 'loc') w += (k === 'body' ? times : 1) * of(x);
    seen.set(v, w);
    return w;
  };
  return of(tree);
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
    if (node.attributes !== undefined) {
      // Some of Temml's styles are attributes: \pmb's bold, \sideset's alignment.
      const style = node.attributes.style;
      if (typeof style === 'string') (node.classes ??= []).push(...styleClasses(declarations(style), o.prefix));
      delete node.attributes.style;
      // Colours stay the theme's, and no id can clash with the page's.
      delete node.attributes.id;
      delete node.attributes.mathcolor;
      delete node.attributes.mathbackground;
    }
  }
  for (const c of node.children ?? []) tidy(c, false, o);
}

/** "font-weight:bold; text-align: left" as { fontWeight: 'bold', textAlign: 'left' }. */
function declarations(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of style.split(';')) {
    const at = d.indexOf(':');
    if (at > 0) out[d.slice(0, at).trim().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = d.slice(at + 1).trim();
  }
  return out;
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

/** Where `close` is next in `s` from `from`, not escaped; -1 if nowhere. */
function closerAt(s: string, close: string, from: number): number {
  for (let i = s.indexOf(close, from); i >= 0; i = s.indexOf(close, i + 1)) {
    if (!escapedAt(s, i)) return i;
  }
  return -1;
}

/** Where something was next from a place, for each text: so it is looked for once, not for each opener. */
type Next = Map<string, { from: number; at: number }>;
const nexts = new WeakMap<StateInline | StateBlock, Next>();

/**
 * `find(from)`, remembered for the state's text: what is next from one place is next from any
 * after it, up to it. A paragraph of ten thousand "\(" with no "\)" is read once.
 */
function nextAt(state: StateInline | StateBlock, key: string, from: number, find: (from: number) => number): number {
  let next = nexts.get(state);
  if (next === undefined) {
    next = new Map();
    nexts.set(state, next);
  }
  const had = next.get(key);
  if (had !== undefined && had.from <= from && (had.at < 0 || had.at >= from)) return had.at;
  const at = find(from);
  next.set(key, { from, at });
  return at;
}

const space = (c: string): boolean => c === '' || /\s/.test(c);
/** A letter or digit of a script that spaces its words: "US$5" and "/^a$/" aren't formulas, "设$x$为" is. */
const word = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}]$/u;
/** What ends a sentence: after a formula of its own, it goes with the formula, not on a line of its own. */
const stops = '.,;:!?。，、；：！？';

interface Found { tex: string; display: boolean; end: number; after: string }

/** An inline formula at `state.pos`: its TeX, whether it is displayed, and where it ends. */
function inlineAt(state: StateInline, github: boolean): Found | null {
  const { src, pos: start, posMax: max } = state;
  const pair = src.slice(start, start + 2);
  const between = (close: string, display: boolean): Found | null => {
    const at = nextAt(state, close, start + 2, (from) => closerAt(src, close, from));
    if (at < 0 || at + close.length > max) return null;
    const tex = src.slice(start + 2, at);
    // A code span is read before a formula: one that holds a backtick isn't one.
    if (tex.trim() === '' || tex.includes('`')) return null;
    // "PID is $$ and its parent's $$": no space just inside $$.
    if (close === '$$' && /^[ \t]|[ \t]$/.test(tex)) return null;
    let end = at + close.length;
    while (end < max && stops.includes(src.charAt(end))) end++;
    return { tex, display, end, after: src.slice(at + close.length, end) };
  };
  if (!github && pair === '\\(') return between('\\)', false);
  if (!github && pair === '\\[') return between('\\]', true);
  if (src[start] !== '$') return null;
  if (pair === '$$') return between('$$', true);
  if (github && pair === '$`') return githubAt(state);
  // Pandoc's $…$: no space just inside either $, and no digit just after the closing one, so
  // "$5 and $10" is text. And more, each for text that isn't a formula:
  // - no letter, digit or backslash just before the opening $ ("US$5", "/^a$/", "foo$|bar$"),
  //   unless the formula starts with _, ^ or \ ("H$_2$O", "km$^2$", "3$\sigma$");
  // - no letter or digit just after the closing one ("$HOME/$USER", "echo $a,$b"), unless the
  //   formula starts with _ or ^; no { ("${HOME}/${USER}"); no ( after one that starts with (
  //   ("$(CC)$(LD)"), though "$f$($x$)" is two formulas;
  // - no ', ), ] or } just inside the opening $ ("'$' and '$'"), and no quote just inside either
  //   with a space on its other side ('the "$" sign', '"$5" "$10"'), though "$"a"$" is one;
  // - no price ("$5.$") and no closing tag ("<kbd>$</kbd> and <kbd>$</kbd>").
  // The next $ decides.
  if (start + 1 >= max) return null;
  const before = src.charAt(start - 1);
  const first = src.charAt(start + 1);
  const script = first === '_' || first === '^';
  if (space(first) || "')]}".includes(first) || (first === '"' && space(src.charAt(start + 2)))) return null;
  if (before === '$' || before === '\\' || (word.test(before) && !script && first !== '\\')) return null;
  for (let i = start + 1; i < max; i++) {
    const c = src[i];
    if (c === '`') return null;
    if (c !== '$' || escapedAt(src, i)) continue;
    const last = src.charAt(i - 1);
    const next = src.charAt(i + 1);
    if (space(last) || (last === '"' && (i - 2 <= start || space(src.charAt(i - 2))))) return null;
    if ((word.test(next) && !script) || next === '{' || (next === '(' && first === '(')) return null;
    const tex = src.slice(start + 1, i);
    if (/^\d[\d.,]*[.,]$/.test(tex) || /<\/[A-Za-z]/.test(tex)) return null;
    return { tex, display: false, end: i + 1, after: '' };
  }
  return null;
}

/** Where each run of backticks in a text starts, by its length: found once for each text. */
const backticks = new WeakMap<StateInline, Map<number, number[]>>();

/** GitHub's $`…`$: a code span between dollars, closed by the next run of as many backticks. */
function githubAt(state: StateInline): Found | null {
  const { src, pos: start, posMax: max } = state;
  let runs = backticks.get(state);
  if (runs === undefined) {
    runs = new Map();
    for (let i = src.indexOf('`'); i >= 0;) {
      let run = 0;
      while (src[i + run] === '`') run++;
      const at = runs.get(run);
      if (at === undefined) runs.set(run, [i]);
      else at.push(i);
      i = src.indexOf('`', i + run);
    }
    backticks.set(state, runs);
  }
  let n = 0;
  while (src[start + 1 + n] === '`') n++;
  const from = start + 1 + n;
  const at = runs.get(n) ?? [];
  let lo = 0;
  for (let hi = at.length; lo < hi;) {
    const mid = (lo + hi) >> 1;
    if ((at[mid] ?? 0) < from) lo = mid + 1;
    else hi = mid;
  }
  const close = at[lo] ?? -1;
  if (close < 0 || close + n >= max || src[close + n] !== '$') return null;
  return { tex: src.slice(from, close), display: false, end: close + n + 1, after: '' };
}

function mathInline(github: boolean) {
  return (state: StateInline, silent: boolean): boolean => {
    const found = inlineAt(state, github);
    if (found === null) return false;
    if (!silent) {
      const t = state.push(found.display ? 'math_display' : 'math_inline', 'math', 0);
      t.content = found.tex;
      t.info = state.src.slice(state.pos, found.end - found.after.length);
      t.meta = { after: found.after } satisfies MathMeta;
    }
    state.pos = found.end;
    return true;
  };
}

interface MathMeta {
  /** The stops after a formula of its own, drawn with it. */
  after: string;
  /** The closer a block never had: it runs to the end, and is shown as written. */
  unclosed?: string;
}

/** The stops after `close` at the end of `text`, or null if it doesn't end with one. */
function closing(text: string, close: string): string | null {
  let end = text.length;
  while (end > 0 && stops.includes(text.charAt(end - 1))) end--;
  const at = end - close.length;
  return at >= 0 && text.startsWith(close, at) && !escapedAt(text, at) ? text.slice(end) : null;
}

/** $$ (or \[) at a line's start, to its closer at a line's end. */
function mathBlock(o: Pick<MathOptions, 'github' | 'streaming'>) {
  return (state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean => {
    const n = (a: number[], i: number): number => a[i] ?? 0;
    if (n(state.sCount, startLine) - state.blkIndent >= 4) return false;
    const line = state.src.slice(n(state.bMarks, startLine) + n(state.tShift, startLine), n(state.eMarks, startLine));
    const open = line.startsWith('$$') ? '$$' : !o.github && line.startsWith('\\[') ? '\\[' : '';
    if (open === '') return false;
    const close = open === '$$' ? '$$' : '\\]';
    const first = line.slice(2);
    const at = closerAt(first, close, 0);
    let last = startLine;
    let after: string | null = null;
    if (at >= 0) {
      // "$$ x $$" is a block, "$$ x $$." too; "$$a$$ and $$b$$" is a paragraph's two formulas.
      after = first.slice(at + close.length).trim();
      if (/[^.,;:!?。，、；：！？]/.test(after) || first.slice(0, at).trim() === '') return false;
    } else if (o.streaming) {
      // To its closer or the end, as a fence: lines still to come never change it.
      if (silent) return true;
      for (let l = startLine + 1; after === null && l < endLine; l++) {
        const s = n(state.bMarks, l) + n(state.tShift, l), e = n(state.eMarks, l);
        // A line less indented than a list item's ends the item, and the formula with it.
        if (s < e && n(state.sCount, l) < state.blkIndent) break;
        last = l;
        after = closing(state.src.slice(s, e).trimEnd(), close);
      }
    } else {
      // Lines as written, quote marks and all, so what is next from a line is the same wherever
      // it is read from: each line is looked at once, however many $$ there are.
      const text = (l: number): string => state.src.slice(l === 0 ? 0 : n(state.eMarks, l - 1) + 1, n(state.eMarks, l));
      const end = nextAt(state, close, startLine + 1, (from) => {
        for (let l = from; l < state.lineMax; l++) if (/^[\s>]*$/.test(text(l)) || closing(text(l).trimEnd(), close) !== null) return l;
        return -1;
      });
      if (end < 0 || end >= endLine) return false;
      // A line less indented than a list item's ends the item: the $$ before it is the item's
      // text ("- $$" with "x" and "$$" under it, as a paragraph reads it).
      const indent = state.blkIndent;
      const out = indent === 0 ? -1 : nextAt(state, `<${String(indent)}`, startLine + 1, (from) => {
        for (let l = from; l < state.lineMax; l++) {
          if (n(state.bMarks, l) + n(state.tShift, l) < n(state.eMarks, l) && n(state.sCount, l) < indent) return l;
        }
        return -1;
      });
      if (out >= 0 && out <= end) return false;
      // No closer before a blank line: text.
      after = closing(text(end).trimEnd(), close);
      if (after === null) return false;
      last = end;
    }
    if (silent) return true;
    const rest = last > startLine ? state.getLines(startLine + 1, last + 1, n(state.sCount, startLine), false) : '';
    const body = (last > startLine ? `${first}\n${rest}` : first).trimEnd();
    const t = state.push('math_block', 'math', 0);
    t.block = true;
    t.content = at >= 0 ? first.slice(0, at) : after !== null ? body.slice(0, body.length - after.length - close.length) : body;
    t.info = last > startLine ? `${line}\n${rest}` : line;
    t.markup = open;
    t.meta = (after === null ? { after: '', unclosed: close } : { after }) satisfies MathMeta;
    t.map = [startLine, last + 1];
    state.line = last + 1;
    return true;
  };
}

/**
 * A render's budget, kept in markdown-it's env as `math`: one for each text drawn, unless the
 * caller gives one to carry over from text to text (`MathEnv`).
 */
export interface MathEnv { math?: MathBudget }
function budgetOf(env: unknown): MathBudget {
  if (typeof env !== 'object' || env === null) return mathBudget();
  const e = env as MathEnv;
  e.math ??= mathBudget();
  return e.math;
}

export function markdownMath(md: MarkdownIt, o: MathOptions): void {
  const escape = md.utils.escapeHtml;
  const cls = (name: string): string => `${o.prefix}${name}`;
  // Before markdown-it's escape, which reads "\(" as "(".
  md.inline.ruler.before('escape', 'math_inline', mathInline(o.github));
  md.block.ruler.after('fence', 'math_block', mathBlock(o), { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

  // One that can't be drawn shows as it was written, as code, saying why on hover.
  const inline = (t: Token | undefined, display: boolean, budget: MathBudget): string => {
    const d = drawMath(t?.content ?? '', display, o, budget);
    const after = escape((t?.meta as MathMeta | null | undefined)?.after ?? '');
    if ('error' in d) return `<code class="${cls('math-error')}" title="${escape(d.error)}">${escape(t?.info ?? '')}</code>${after}`;
    return display ? `<span class="${cls('math-display')}">${d.html}${after}</span>` : d.html;
  };
  // One never closed is the rest of a text: shown as code until it is, as a fence is, rather
  // than drawing words as one long formula.
  const block = (tex: string, source: string, meta: MathMeta | null | undefined, budget: MathBudget): string => {
    const d: Drawn = meta?.unclosed === undefined ? drawMath(tex, true, o, budget) : { error: `No closing ${meta.unclosed}` };
    if ('error' in d) return `<pre class="${cls('math-error')}" title="${escape(d.error)}"><code>${escape(source)}</code></pre>\n`;
    return `<div class="${cls('math-display')}">${d.html}${escape(meta?.after ?? '')}</div>\n`;
  };
  md.renderer.rules.math_inline = (tokens, i, _options, env) => inline(tokens[i], false, budgetOf(env));
  md.renderer.rules.math_display = (tokens, i, _options, env) => inline(tokens[i], true, budgetOf(env));
  md.renderer.rules.math_block = (tokens, i, _options, env) => {
    const t = tokens[i];
    return block(t?.content ?? '', t?.info ?? '', t?.meta as MathMeta | null | undefined, budgetOf(env));
  };
  if (!o.github) return;
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, i, options, env, self) => {
    const t = tokens[i];
    if (t !== undefined && /^math(?:\s|$)/i.test(t.info.trim())) return block(t.content, t.content, null, budgetOf(env));
    return fence ? fence(tokens, i, options, env, self) : self.renderToken(tokens, i, options);
  };
}
