import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MarkdownIt from 'markdown-it';
import { describe, expect, test } from 'vitest';
import { drawMath, markdownMath, styleClasses } from '../../src/core/markdown-math';

// As the conversations and the viewer set it up.
const conversation = new MarkdownIt({ html: false, linkify: false });
markdownMath(conversation, { prefix: 'c-', inlineStyles: false, github: false, streaming: true });
const viewer = new MarkdownIt({ html: true });
markdownMath(viewer, { prefix: '', inlineStyles: true, github: true, streaming: false });
const c = (s: string): string => conversation.render(s);
const v = (s: string): string => viewer.render(s);
const formulas = (html: string): number => html.match(/<math[ >]/g)?.length ?? 0;

describe('delimiters', () => {
  test('$$…$$ and $…$, and in the conversations \\(…\\) and \\[…\\] too', () => {
    expect(c('a \\(x^2\\) b')).toBe('<p>a <math><msup><mi>x</mi><mn class="tml-sml-pad">2</mn></msup></math> b</p>\n');
    expect(c('a $x$ b')).toBe('<p>a <math><mi>x</mi></math> b</p>\n');
    expect(c('a \\[x\\] b')).toBe('<p>a <span class="c-math-display"><math display="block" class="tml-display"><mi>x</mi></math></span> b</p>\n');
    expect(c('a $$x$$ b')).toBe(c('a \\[x\\] b'));
    expect(formulas(c('$a$, $b$. ($c$) **$d$** 设$x$为整数，$y$为实数 "$z$"'))).toBe(7);
    expect(formulas(v('$a$ and $$b$$'))).toBe(2);
  });
  test("in a file, \\[ and \\( are Markdown's escapes, as Pandoc and HTML-to-Markdown tools write them", () => {
    expect(v('\\[1\\] Smith et al.')).toBe('<p>[1] Smith et al.</p>\n');
    expect(v('Escape as \\( and \\) in sed')).toBe('<p>Escape as ( and ) in sed</p>\n');
    expect(v('\\[\nx\n\\]')).toBe('<p>[\nx\n]</p>\n');
  });
  test('$ as Pandoc reads it: prices and shell variables stay text', () => {
    for (const text of ['$5 and $10', 'from $5 to $10', '$HOME and $PATH', '$HOME/$USER', 'echo $PATH$HOME', '$(CC)$(LD)', '${HOME}/${USER}',
      '$x $', '$ x$', '$x$5', 'the $n$th', 'US$5 or US$10', 'a lone $', 'pid $$ here', 'PID is $$ and parent $$ too',
      'foo$|bar$', '/^a$/ and /^b$/', 'sed s/a$/b/ and c$/', 'A$5 and C$6, or 5$–6$', '$a,$b', '{$a}{$b}', "'$1' and '$2'"]) {
      expect(c(text), text).toBe(`<p>${text}</p>\n`);
      expect(v(text), text).toBe(`<p>${text}</p>\n`);
    }
    for (const text of ['the "$" sign and the "$" prefix', '"$1" "$2"']) expect(c(text), text).toBe(`<p>${text.replaceAll('"', '&quot;')}</p>\n`);
    expect(c('cost $5.$ and $x$')).toBe('<p>cost $5.$ and <math><mi>x</mi></math></p>\n');
    expect(v('<kbd>$</kbd> and <kbd>$</kbd>')).toBe('<p><kbd>$</kbd> and <kbd>$</kbd></p>\n');
    // An escaped $ is a dollar, inside a formula too.
    expect(c('\\$x$')).toBe('<p>$x$</p>\n');
    expect(c('$\\$5$')).toContain('<mi>$</mi>');
  });
  test("code spans and fences are code: a formula holding a backtick isn't one", () => {
    expect(c('`$x$` and `\\(y\\)`')).toBe('<p><code>$x$</code> and <code>\\(y\\)</code></p>\n');
    expect(c('$a `b$` c$')).toBe('<p>$a <code>b$</code> c$</p>\n');
    expect(c('```\n$$\nx\n$$\n```')).toBe('<pre><code>$$\nx\n$$\n</code></pre>\n');
    expect(c('    $$x$$')).toBe('<pre><code>$$x$$\n</code></pre>\n');
  });
  test("read before markdown-it's escape, which would make \\( a (", () => {
    expect(formulas(c('\\(x\\)'))).toBe(1);
    // An escaped backslash isn't the start of one.
    expect(c('\\\\(x\\\\)')).toBe('<p>\\(x\\)</p>\n');
    expect(c('\\(a)')).toBe('<p>(a)</p>\n');
  });
});

describe('formulas of their own', () => {
  test('$$ or \\[ at the start of a line, to a line that ends with the closer, even after a line of text', () => {
    expect(c('Text\n$$\nE = mc^2\n$$\nmore')).toMatch(/^<p>Text<\/p>\n<div class="c-math-display"><math display="block" class="tml-display">.*<\/math><\/div>\n<p>more<\/p>\n$/s);
    expect(c('\\[\n\\frac12\n\\]')).toMatch(/^<div class="c-math-display"><math display="block" class="tml-display"><mfrac>/);
    expect(c('$$ x $$')).toBe('<div class="c-math-display"><math display="block" class="tml-display"><mi>x</mi></math></div>\n');
    // In a message, a blank line in one doesn't end it; in a file, there is none, as in TeX.
    expect(formulas(c('$$\na\n\nb\n$$'))).toBe(1);
    expect(v('$$\na\n\nb\n$$')).toBe('<p>$$\na</p>\n<p>b\n$$</p>\n');
  });
  test("a sentence's stop after one is drawn with it", () => {
    const x = '<math display="block" class="tml-display"><mi>x</mi></math>';
    for (const [text, html] of [['$$\nx\n$$.\n\nmore text', `<div class="c-math-display">${x}.</div>\n<p>more text</p>\n`], ['\\[\nx\n\\],', `<div class="c-math-display">${x},</div>\n`],
      ['$$ x $$.', `<div class="c-math-display">${x}.</div>\n`], ['see $$x$$, then \\[x\\]; and', `<p>see <span class="c-math-display">${x},</span> then <span class="c-math-display">${x};</span> and</p>\n`]]) {
      expect(c(text ?? ''), text).toBe(html);
    }
    expect(v('$$\nx\n$$.\n\nmore text')).toBe(`<div class="math-display">${x}.</div>\n<p>more text</p>\n`);
    expect(c('$$\nx\n$$ y')).toContain('No closing $$');
  });
  test("$$a$$ and $$b$$ on one line are a paragraph's", () => {
    expect(c('$$a$$ and $$b$$')).toMatch(/^<p><span class="c-math-display">.*<\/span> and <span class="c-math-display">.*<\/span><\/p>\n$/);
  });
  test('in a list item and a quote', () => {
    for (const [r, p] of [[c, 'c-'], [v, '']] as const) {
      expect(r('- one\n  $$\n  x\n  $$\n- two')).toMatch(new RegExp(`<li>one<div class="${p}math-display"><math .*</div>\n</li>\n<li>two</li>`, 's'));
      expect(r('> $$\n> y\n> $$')).toMatch(new RegExp(`^<blockquote>\n<div class="${p}math-display"><math .*<mi>y</mi>.*</blockquote>\n$`, 's'));
    }
    // Lines less indented end the item: they are its paragraph's, as text after "- " is.
    expect(v('- $$\nx\n$$')).toBe('<ul>\n<li><span class="math-display"><math display="block" class="tml-display"><mi>x</mi></math></span></li>\n</ul>\n');
  });
  test('in a message, one never closed runs to the end, as a fence does, shown as written', () => {
    expect(c('$$\nx\n\nmore text')).toBe('<pre class="c-math-error" title="No closing $$"><code>$$\nx\n\nmore text</code></pre>\n');
    expect(c('\\[\nx')).toBe('<pre class="c-math-error" title="No closing \\]"><code>\\[\nx</code></pre>\n');
  });
  test("in a file, one never closed is text, and the rest of the file is the file's", () => {
    expect(v('$$\nx\n\nmore text')).toBe('<p>$$\nx</p>\n<p>more text</p>\n');
    expect(v('$$ is the pid\n\nmore\n\n# heading')).toBe('<p>$$ is the pid</p>\n<p>more</p>\n<h1>heading</h1>\n');
    expect(v('a\n$$ b\n\n$$\nx\n$$')).toBe(`<p>a\n$$ b</p>\n<div class="math-display"><math display="block" class="tml-display"><mi>x</mi></math></div>\n`);
  });
});

describe("one that can't be drawn", () => {
  test('is its source as code, with why on hover, escaped', () => {
    expect(c('a $\\frac{1}{$ b')).toBe('<p>a <code class="c-math-error" title="Unexpected end of input in a macro argument, expected \'}\' at end of input: \\frac{1}{">$\\frac{1}{$</code> b</p>\n');
    expect(c('$a<b \\nope$')).toBe('<p><code class="c-math-error" title="Unsupported function name: \\nope">$a&lt;b \\nope$</code></p>\n');
    expect(c('$$\n\\frac{1}{\n$$')).toBe('<pre class="c-math-error" title="Unexpected end of input in a macro argument, expected \'}\' at end of input"><code>$$\n\\frac{1}{\n$$</code></pre>\n');
    // Temml failing in itself, not on the TeX.
    expect(drawMath('x^{^}', false, { prefix: '', inlineStyles: true })).toEqual({ error: "Can't draw this formula" });
  });
  test('no links, pictures or HTML of its own, and nothing that runs for ever or grows huge', () => {
    for (const tex of ['\\ref{a}', 'x \\eqref{a}']) expect(drawMath(tex, false, { prefix: '', inlineStyles: true })).toEqual({ error: "\\ref and \\eqref aren't drawn" });
    expect(c('$\\href{https://example.com}{x}$')).toContain('title="Unsupported function name: \\href"');
    expect(c('$\\includegraphics{x.png}$')).toContain('title="Function &quot;\\includegraphics&quot; is not trusted"');
    expect(c('$\\htmlStyle{color:red}{x}$')).toContain('c-math-error');
    expect(drawMath('\\iff'.repeat(300), false, { prefix: '', inlineStyles: true })).toEqual({ error: 'Too many expansions: infinite loop or need to increase maxExpand setting' });
    expect(v('$\\rule{100em}{100em}$')).toContain('width="10em" height="10em"');
  });
});

describe('what one may cost', () => {
  const o = { prefix: 'c-', inlineStyles: false };
  // Each case took seconds, or the heap, before these bounds.
  const quick = <T>(f: () => T): T => {
    const t0 = performance.now();
    const out = f();
    expect(performance.now() - t0).toBeLessThan(500);
    return out;
  };
  test("no command is defined, nor Temml's own called: \\def\\a{xx…}\\a\\a… would be megabytes", () => {
    for (const word of ['\\def', '\\gdef', '\\edef', '\\xdef', '\\let', '\\futurelet', '\\global', '\\long', '\\newcommand', '\\renewcommand', '\\providecommand']) {
      expect(drawMath(`${word}\\a{x}\\a`, false, o), word).toEqual({ error: `${word}: a formula can't define commands` });
    }
    expect(quick(() => drawMath(`\\def\\a{${'x'.repeat(2000)}}${'\\a'.repeat(900)}`, true, o))).toEqual({ error: "\\def: a formula can't define commands" });
    expect(drawMath(`\\tag{${'x'.repeat(100)}}${'\\df@tag'.repeat(100)}`, true, o)).toEqual({ error: "\\df@tag is Temml's own" });
    // \\ is a line break, and @ after it a character.
    expect(drawMath('\\begin{aligned}a\\\\@\\end{aligned}', true, o)).not.toHaveProperty('error');
  });
  test('one has a length', () => {
    expect(quick(() => drawMath(`\\def\\a{${'x'.repeat(20000)}}${'\\a'.repeat(900)}`, true, o))).toEqual({ error: 'Longer than 4,000 characters' });
    expect(drawMath('x+'.repeat(1999), true, o)).not.toHaveProperty('error');
    expect(drawMath('x+'.repeat(2001), true, o)).toEqual({ error: 'Longer than 4,000 characters' });
  });
  test("what Temml builds more than once can't be nested deep", () => {
    for (const [open, close] of [['\\llap{', '}'], ['\\mathllap{', '}'], ['\\cancelto{0}{', '}'], ['\\equilibriumLeft{', '}']]) {
      const deep = (n: number): string => `${(open ?? '').repeat(n)}x${(close ?? '').repeat(n)}`;
      expect(quick(() => drawMath(deep(25), true, o)), open).toEqual({ error: 'Too large to draw' });
      expect(drawMath(deep(3), true, o), open).not.toHaveProperty('error');
    }
  });
  test("a text full of openers is read once, not once for each", () => {
    expect(quick(() => c('\\('.repeat(50000)))).toBe(`<p>${'('.repeat(50000)}</p>\n`);
    quick(() => c('a \\['.repeat(20000)));
    quick(() => c('a $$'.repeat(20000)));
    quick(() => v('$`'.repeat(50000)));
    quick(() => v('$`` ` '.repeat(20000)));
    expect(quick(() => v('$$ a\n'.repeat(10000)))).toMatch(/^<p>\$\$ a\n/);
    expect(quick(() => v(`- a\n${'  $$ a\n'.repeat(5000)}b\n$$\n`))).toMatch(/^<ul>/);
  });
});

describe('styles', () => {
  const heavy = ['\\boxed{x}', '\\color{red}{x}', '\\colorbox{yellow}{x}', '\\fcolorbox{red}{blue}{x}', '\\rule{1em}{1em}', '\\hat{x}', '\\boldsymbol{+}',
    '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}', '\\begin{array}{c|c:c}\\hline\\hline 1&2&3\\\\ \\hline 4&5&6\\\\ \\hdashline 7&8&9\\end{array}',
    '\\begin{cases}1&x>0\\\\0&\\text{else}\\end{cases}', '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}', 'x\\tag{1}\\label{root}', '\\llap{x}\\raisebox{1em}{y}\\kern-1em z'];
  test("the conversation's carry none, nor colours or ids: what matters is a class", () => {
    const html = c(heavy.map((t) => `$$\n${t}\n$$`).join('\n\n'));
    expect(formulas(html)).toBe(heavy.length);
    // displaystyle="true" is MathML's, not a style.
    expect(html).not.toMatch(/\sstyle=|\sid=|mathcolor|mathbackground|c-math-error/);
    for (const cls of ['tml-fbox', 'c-math-depth0', 'c-math-bold', 'c-math-br-solid', 'c-math-br-dashed', 'c-math-bt-double', 'c-math-bb-solid', 'c-math-bb-dashed',
      'tml-left', 'tml-right', 'c-math-pl0', 'c-math-pl1', 'c-math-pr0', 'c-math-p0']) {
      expect(html, cls).toContain(cls);
    }
  });
  test("each class they carry is drawn by the pages' CSS, but Temml's for other browsers and for nothing", () => {
    const read = (f: string): string => readFileSync(join(import.meta.dirname, '../..', f), 'utf8');
    const tex = [...heavy, '\\cancel{a}\\bcancel{b}\\xcancel{c}\\sout{d}\\overline{e}\\underline{f}\\fbox{g}\\textcircled{h}',
      "f'(x)^2 \\mathscr{L} \\widehat{abc} \\widetilde{ab} \\vec{v} \\begin{smallmatrix}a\\end{smallmatrix} \\mathcal{C}"];
    const used = new Set([...c(tex.map((t) => `$$\n${t}\n$$`).join('\n\n')).matchAll(/class="([^"]+)"/g)].flatMap((m) => (m[1] ?? '').split(' ')));
    const nothing = new Set(['tml-display', 'tml-label', 'tml-tageqn', 'tml-tag', 'mathcal', 'tml-vec']);
    const conversationCSS = read('assets/math.css') + read('src/renderer/conversation.css');
    const viewerCSS = read('assets/math.css') + read('assets/viewer/page.css');
    for (const cls of used) {
      if (nothing.has(cls) || cls.startsWith('wbk-')) continue;
      expect(conversationCSS, cls).toMatch(new RegExp(`\\.${cls}[ ,:>{]`));
      if (!cls.startsWith('c-')) expect(viewerCSS, cls).toMatch(new RegExp(`\\.${cls}[ ,:>{]`));
    }
    expect(viewerCSS).toMatch(/\.math-display[ >{]/);
  });
  test("the viewer's keep Temml's, but where a formula of its own sits is the page's", () => {
    expect(v('$\\color{red}{x}$')).toContain('<mi style="color:#ff0000;">x</mi>');
    expect(v('$$\nx\n$$')).toBe('<div class="math-display"><math display="block" class="tml-display"><mi>x</mi></math></div>\n');
  });
  test('as classes, by name', () => {
    expect(styleClasses({ textAlign: 'left', paddingLeft: '0em', paddingRight: '5.9776pt', borderBottom: '0.06em solid', borderRight: '0.06em dashed' }, 'c-'))
      .toEqual(['tml-left', 'c-math-pl0', 'c-math-bb-solid', 'c-math-br-dashed']);
    expect(styleClasses({ padding: '3pt', border: '1px solid' }, '')).toEqual(['tml-fbox']);
    expect(styleClasses({ color: '#ff0000', width: '50%', marginLeft: '-1em', position: 'absolute', display: 'block math' }, 'c-')).toEqual([]);
  });
});

describe("GitHub's ways, in the viewer only", () => {
  test('```math fences and $`…`$', () => {
    expect(v('```math\n\\frac12\n```')).toMatch(/^<div class="math-display"><math display="block" class="tml-display"><mfrac>/);
    expect(v('$`\\sqrt{3}`$ and $``a`b``$')).toMatch(/^<p><math><msqrt><mn>3<\/mn><\/msqrt><\/math> and <math>.*<\/math><\/p>\n$/);
    expect(v('$`x` alone')).toBe('<p>$<code>x</code> alone</p>\n');
    expect(v('```math\n\\frac{1}{\n```')).toContain('<pre class="math-error" title="Unexpected end of input');
  });
  test('in the conversations they are code', () => {
    expect(c('```math\nx\n```')).toBe('<pre><code class="language-math">x\n</code></pre>\n');
    expect(c('$`x`$')).toBe('<p>$<code>x</code>$</p>\n');
  });
});

test('each formula is drawn once, and only so many are kept, none of them big', () => {
  const o = { prefix: 'c-', inlineStyles: false };
  const first = drawMath('a_0', false, o);
  expect(drawMath('a_0', false, o)).toBe(first);
  expect(drawMath('a_0', true, o)).not.toEqual(first);
  for (let i = 1; i <= 600; i++) drawMath(`a_{${String(i)}}`, false, o);
  expect(drawMath('a_0', false, o)).not.toBe(first);
  expect(drawMath('a_0', false, o)).toEqual(first);
  const big = drawMath('\\TeX'.repeat(300), true, o);
  expect('html' in big && big.html.length).toBeGreaterThan(50_000);
  expect(drawMath('\\TeX'.repeat(300), true, o)).not.toBe(big);
});
