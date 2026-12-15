import { describe, expect, test } from 'vitest';
import pageJs from '../../assets/viewer/page.js?raw';
import * as P from '../../src/core/viewer-page';

const nonce = '0123abcd';
/** The text of each <script> element, as the browser would split them. */
const scripts = (html: string) => html.split('<script').slice(1).map((s) => s.slice(s.indexOf('>') + 1).split('</script>')[0] ?? '');

describe('viewer pages', () => {
  const md = P.markdownPage('<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>', nonce);
  test('a Markdown page has a script policy with its nonce', () => {
    expect(md).toContain(`script-src 'nonce-${nonce}'`);
    expect(md.match(/<script nonce="/g)?.length).toBe(1);
  });
  test('the Markdown page\'s raw script has no nonce, so it doesn\'t run', () => { expect(md).toContain('<script>alert(1)</script>'); });

  test('code that holds "</script>" stays inside the page\'s script', () => {
    const page = P.codePage('a</script><script>alert(1)</script>', 'js', 3, nonce);
    expect(page.match(/<\/script>/g)?.length).toBe(1);
    expect(page).toContain('renderCode("a\\u003c/script>\\u003cscript>alert(1)\\u003c/script>", "js", 3);');
  });

  test.each([
    ['markdown', P.markdownPage('# x', nonce)],
    ['code', P.codePage('let x = 1', 'swift', 1, nonce)],
    ['image', P.imagePage('zmfile://h/a.png', 'a', nonce)],
    ['message', P.messagePage('Not a file: <x>', nonce)],
    ['folder', P.folderPage({ parent: 'zmfile://t/', entries: [{ name: 'a', isDirectory: false, href: 'zmfile://t/w/a' }], empty: 'Empty folder' }, nonce)],
    ['note', P.notePage({ title: 'a', detail: 'b', action: { title: 'Try Again', href: 'zmfile://t/a' } }, nonce)],
  ])('the %s page\'s script compiles', (_l, html) => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- compiled, never run
    for (const s of scripts(html)) expect(() => new Function(s)).not.toThrow();
  });
  test('a message is escaped', () => { expect(P.messagePage('<x> & y', nonce)).toContain('<div class="message">&lt;x&gt; &amp; y</div>'); });
  test("a formula is MathML, under the page's own policy (math.css is checked in markdown-math.test.ts)", () => {
    const page = P.markdownPage('$$\n\\cancel{x}\n$$', nonce);
    expect(page).toContain('<div class="math-display"><math display="block" class="tml-display"><menclose notation="updiagonalstrike">');
    expect(page).toContain(P.viewerPolicy(nonce));
    expect(page.match(/<script/g)).toHaveLength(1);
  });
});

describe('the highlighter', () => {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the page's own script, run as the page runs it
  const load = new Function(`${pageJs}; return { tokenize, toLines };`) as () => {
    tokenize: (code: string, lang: string) => [string, string][];
    toLines: (tokens: [string, string][]) => string[];
  };
  const h = load();
  test('keywords, strings, comments, numbers, calls, types', () => {
    const classes = h.tokenize('let s = "a" // note\nfoo(42, Bar)', 'swift').filter(([c]) => c !== '').map(([c, t]) => `${c}:${t}`);
    expect(classes).toEqual(['k:let', 's:"a"', 'c:// note', 'f:foo', 'n:42', 't:Bar']);
  });
  test('# comments in shell', () => { expect(h.tokenize('echo x # y', 'sh')).toContainEqual(['c', '# y']); });
  test('diff lines', () => { expect(h.tokenize('+a\n-b\n', 'diff').map(([c]) => c)).toEqual(['da', 'dd']); });
  test('lines escaped, a token across lines split', () => {
    expect(h.toLines([['c', '/* a\n<b> */'], ['', ' x']])).toEqual(['<span class="c">/* a</span>', '<span class="c">&lt;b&gt; */</span> x']);
  });
});
