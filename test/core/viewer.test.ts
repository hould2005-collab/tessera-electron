import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import * as V from '../../src/core/viewer';
import { markdownBody } from '../../src/core/viewer-page';

describe('paths written in terminals', () => {
  test('with line and column', () => { expect(V.pathToken('src/app.ts:42:7')).toEqual({ path: 'src/app.ts', line: 42, column: 7 }); });
  test('without a line', () => { expect(V.pathToken('README.md').line).toBeNull(); });
  test('with #L', () => { expect(V.pathToken('a/b.swift#L12')).toEqual({ path: 'a/b.swift', line: 12, column: null }); });
  test('absolute, with a line', () => { expect(V.pathToken('/etc/hosts:3').path).toBe('/etc/hosts'); });
});

describe('the file an OSC 8 link names', () => {
  test('its path, unescaped, with no line: a colon in it is part of the name', () => {
    expect(V.pathTokenFromFileURL('file:///docs/user%20guide%3A42.html')).toEqual({ path: '/docs/user guide:42.html', line: null, column: null });
  });
  test("a host part is left out, and so are a query and a fragment; it's trimmed", () => {
    expect(V.pathTokenFromFileURL(' FILE://gpu.local/etc/hosts#L3 ')?.path).toBe('/etc/hosts');
    expect(V.pathTokenFromFileURL('file:/tmp/a?x=1')?.path).toBe('/tmp/a');
  });
  test('a web link, a relative one, or a broken escape is no file', () => {
    for (const uri of ['https://example.test/docs/notes.md', 'file:notes.md', 'file:///a%ZZ', 'notes.md']) {
      expect(V.pathTokenFromFileURL(uri)).toBeNull();
    }
  });
});

describe('file kinds', () => {
  test.each<[string, V.FileKind]>([
    ['~/x/notes.md', { kind: 'markdown' }],
    ['a.PNG', { kind: 'image' }],
    ['/srv/Makefile', { kind: 'code', lang: 'shell' }],
    ['a.tsx', { kind: 'code', lang: 'ts' }],
    ['blob.bin', { kind: 'binary' }],
    ['LICENSE', { kind: 'code', lang: 'text' }],
    ['x.constructor', { kind: 'binary' }],
  ])('%s', (path, want) => { expect(V.fileKind(path)).toEqual(want); });
});

describe('Markdown', () => {
  const md = markdownBody([
    '# T', '', '*e* **s** `c` [l](b.md) <kbd>x</kbd> ~~d~~ ![p](p.png)', '',
    '| a | b |', '|---|--:|', '| 1 | 2 |', '',
    '```swift', 'let x = 1 < 2', '```', '',
    '- [ ] todo', '- [x] done', '- plain',
  ].join('\n'));
  test.each([
    '<h1>T</h1>', '<em>e</em>', '<strong>s</strong>', '<code>c</code>', '<a href="b.md">l</a>', '<kbd>x</kbd>',
    '<th>a</th>', '<td style="text-align:right">2</td>', '<code class="language-swift">let x = 1 &lt; 2',
    '<del>d</del>', '<img src="p.png" alt="p" loading="lazy">',
    '<li class="task"><input type="checkbox" disabled> todo</li>', '<li class="task"><input type="checkbox" disabled checked> done</li>',
    '<li>plain</li>',
  ])('has %s', (part) => { expect(md).toContain(part); });
  test('after raw HTML', () => { expect(markdownBody('<script>x</script>\n\nhi')).toContain('<p>hi</p>'); });
  test('front matter as a quiet block', () => {
    expect(markdownBody('---\ntitle: <x>\n---\n# H')).toBe('<pre class="front-matter">title: &lt;x&gt;</pre>\n<h1>H</h1>\n');
  });
  test('no javascript: links', () => { expect(markdownBody('[j](javascript:alert(1))')).not.toContain('<a'); });
  test("formulas, GitHub's ways too, with Temml's styles (markdown-math.test.ts has the rest)", () => {
    const html = markdownBody('Euler: $e^{i\\pi} + 1 = 0$, costs $5 and $10.\n\n$$\n\\color{red}{x}\n$$\n\n```math\n\\sqrt{2}\n```\n\n$`a_1`$');
    expect(html.match(/<math[ >]/g)).toHaveLength(4);
    expect(html).toContain('costs $5 and $10.');
    expect(html).toContain('<div class="math-display"><math display="block" class="tml-display"><mrow><mi style="color:#ff0000;">x</mi></mrow></math></div>');
    expect(html).not.toContain('language-math');
  });
});

describe('pane spots', () => {
  const spots = V.parsePaneSpots(`[{"is_plugin":true,"pane_x":0,"pane_y":0,"pane_columns":200,"pane_rows":1},
    {"is_plugin":false,"pane_x":0,"pane_y":1,"pane_columns":100,"pane_rows":40,"is_focused":false,"command_state":{"cwd":{"path":"/h/a"}}},
    {"is_plugin":false,"pane_x":100,"pane_y":1,"pane_columns":100,"pane_rows":40,"is_focused":true,"command_state":{"cwd":{"path":"/h/b"}}}]`);
  test('without plugins', () => { expect(spots.length).toBe(2); });
  test('folders, the pane clicked in first', () => { expect(V.foldersAt(10, 5, spots)).toEqual(['/h/a', '/h/b']); });
  test('folders, the right pane', () => { expect(V.foldersAt(150, 5, spots)).toEqual(['/h/b', '/h/a']); });
  // A host without zellij's shell integration: only `pane_cwd`, command_state unknown.
  const plain = V.parsePaneSpots(`[{"is_plugin":false,"pane_x":0,"pane_y":1,"pane_columns":100,"pane_rows":40,"is_focused":true,
      "pane_cwd":"/h/w","command_state":{"phase":"Unknown","running":null,"last":null}},
    {"is_plugin":false,"pane_x":100,"pane_y":1,"pane_columns":100,"pane_rows":40,"pane_cwd":"/h/x",
      "command_state":{"cwd":{"path":"/far/away","is_local":false}}}]`);
  test('folders from pane_cwd, not one another machine reported', () => { expect(V.foldersAt(10, 5, plain)).toEqual(['/h/w']); });
});

describe('what an HTML page may load', () => {
  test.each([
    ['/r/docs/a.css', true, 'a file inside the page folder'],
    ['/r/../etc/passwd', false, 'climbing out of the page folder'],
    ['/r/.env', false, 'a hidden file in the page folder'],
    ['/r/a/.git/config', false, 'a hidden folder in the page folder'],
    ['/rx/a', false, 'a folder with the same start'],
  ])('%s: %s (%s)', (path, want) => { expect(V.isWithin(path, '/r')).toBe(want); });
});

describe('what the file scripts print', () => {
  test.each([
    ['d\n', { isDirectory: true, size: 0, stamp: '' }],
    ['f 1234 1764400000\n', { isDirectory: false, size: 1234, stamp: '1234 1764400000' }],
    ['f\n', { isDirectory: false, size: 0, stamp: '' }],
    ['none\n', null],
    ['', null],
  ])('stat %j', (out, want) => { expect(V.parseStat(out)).toEqual(want); });
  test('a folder list, hidden entries and tabs in names too', () => {
    expect(V.parseList('d\tsrc\nf\t.env\nf\ta\tb\n\nbad\n')).toEqual([
      { name: 'src', isDirectory: true }, { name: '.env', isDirectory: false }, { name: 'a\tb', isDirectory: false },
    ]);
  });
});

describe('what an HTML page may load, run by sh', () => {
  const root = mkdtempSync(join(tmpdir(), 'zm-within-'));
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });
  const page = join(root, 'page'), bin = join(root, 'bin');
  mkdirSync(join(page, 'img'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(page, 'img/a.png'), 'png');
  writeFileSync(join(page, '.env'), 'secret');
  writeFileSync(join(root, 'outside'), 'no');
  symlinkSync(join(root, 'outside'), join(page, 'out'));
  // busybox's realpath: `--` is a file to it, so it prints the path and fails.
  writeFileSync(join(bin, 'realpath'), `#!/bin/sh
st=0
for a; do
  if [ "$a" = -- ]; then echo "realpath: --: No such file or directory" >&2; st=1; continue; fi
  d=$(cd "$(dirname "$a")" 2>/dev/null && pwd -P) || { st=1; continue; }
  f="$d/$(basename "$a")"
  if [ -L "$f" ]; then f=$(readlink "$f"); fi
  printf '%s\\n' "$f"
done
exit $st
`, { mode: 0o755 });
  const read = (path: string, busybox: boolean) => {
    const r = spawnSync('/bin/sh', ['-c', V.readWithinScript(path, page, 100)], {
      encoding: 'utf8', env: { ...process.env, PATH: busybox ? `${bin}:${process.env.PATH ?? ''}` : process.env.PATH },
    });
    return r.status === 0 ? r.stdout : r.status;
  };
  test.each([true, false])('a file inside, links out and hidden files refused (busybox: %s)', (busybox) => {
    expect(read(join(page, 'img/a.png'), busybox)).toBe('png');
    expect(read(join(page, 'out'), busybox)).toBe(4);
    expect(read(join(page, '.env'), busybox)).toBe(4);
    expect(read(join(page, 'nope'), busybox)).toBe(3);
  });
});
