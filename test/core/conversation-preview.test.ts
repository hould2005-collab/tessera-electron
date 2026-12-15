// Code and Preview on an agent's blocks of HTML and SVG: which blocks offer it, and when; where
// a preview is served from and under what policy; what Open in Viewer writes.

import { describe, expect, test } from 'vitest';
import { previewSource, servedPreview } from '../../src/core/conversation-actions';
import { emptyConversation, makeItem, type Conversation, type Item } from '../../src/core/conversation';
import { AgentDrawing, agentHTML, codeBlocks, codeFences } from '../../src/core/conversation-markdown';
import { pageProxy, pageRequestAllowed, parseFromPage, webRTCPolicy } from '../../src/core/conversation-page';
import {
  parsePreviewURL, previewKind, previewLimit, previewPolicy, previewSandbox, previewURL, snippetFile, snippetPolicy, svgImage,
} from '../../src/core/conversation-preview';

const conv = (items: Item[]): Conversation => ({ ...emptyConversation, turns: [{ id: 't1', state: 'done', items, error: null }] });
const agent = (id: string, t: string) => makeItem(id, { kind: 'agent', text: t }, 'done');

const page = '<!doctype html>\n<p id="x">hi</p>\n<script>document.getElementById("x").textContent = "ran"</script>';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle r="5" cx="5" cy="5"/></svg>';
const md = `A page:\n\n\`\`\`html\n${page}\n\`\`\`\n\nA picture:\n\n\`\`\`SVG\n${svg}\n\`\`\`\n\nCode:\n\n\`\`\`ts\nlet a = 1;\n\`\`\`\n\n    indented <b>x</b>\n`;

describe('which blocks have a preview', () => {
  test('a fence of HTML (or htm) or SVG, by its first word, in any case', () => {
    expect(['html', 'HTML', 'htm', ' html title="x"', 'svg', 'Svg'].map(previewKind)).toEqual(['html', 'html', 'html', 'html', 'svg', 'svg']);
    expect(['', 'xml', 'html5', 'jsx', 'svgz', 'markdown', 'text html'].map(previewKind)).toEqual([null, null, null, null, null, null, null]);
  });
  test('the switch is the app\'s, with Code pressed; the block keeps its Copy, numbered as before', () => {
    const html = agentHTML(md, undefined, { previews: true });
    expect(html.split('class="c-block c-previewable"').length - 1).toBe(2);
    expect(html).toContain('<div class="c-block c-previewable" data-preview="html"><div class="c-block-bar"><div class="c-switch" role="group" aria-label="Code or preview">'
      + '<button type="button" class="c-switch-code" aria-pressed="true">Code</button><button type="button" class="c-switch-preview" aria-pressed="false">Preview</button></div>'
      + '<button type="button" class="c-copy-block" title="Copy the code">Copy</button></div><pre>');
    expect(html).toContain('data-preview="svg"');
    // Its source is code, never drawn.
    expect(html).not.toMatch(/<script|<svg|<p id/);
    expect(html.split('class="c-copy-block"').length - 1).toBe(codeBlocks(md).length);
    // An indented block is code, even of HTML.
    expect(codeFences(md).map((f) => f.info)).toEqual(['html', 'SVG', 'ts', '']);
  });
  test('none without previews (a block still being written), nor for a block too long', () => {
    expect(agentHTML(md)).not.toContain('c-previewable');
    expect(agentHTML(md, undefined, { previews: false })).not.toContain('c-switch');
    const long = `\`\`\`html\n${'x'.repeat(previewLimit + 1)}\n\`\`\``;
    expect(agentHTML(long, undefined, { previews: true })).not.toContain('c-previewable');
  });
  test("the agent's own switch is text", () => {
    expect(agentHTML('<div class="c-switch"><button class="c-switch-preview">Preview</button></div>', undefined, { previews: true })).not.toContain('<button');
  });
  test('while a message is written, a block offers its preview once it has ended for good', () => {
    const d = new AgentDrawing();
    const open = d.draw('Here:\n\n```html\n<p>a</p>\n');
    expect([...open.parts, open.rest].join('')).not.toContain('c-switch');
    // Closed, and a line after it: settled.
    const closed = d.draw('Here:\n\n```html\n<p>a</p>\n```\n\nAnd then\n');
    expect(closed.parts.join('')).toContain('c-previewable');
    expect(closed.rest).not.toContain('c-previewable');
  });
});

describe('what a preview shows, from the conversation main has', () => {
  const c = conv([makeItem('u1', { kind: 'user', text: '```html\n<p>mine</p>\n```' }, 'done'), agent('a1', md)]);
  test('a block of HTML or SVG of the agent\'s message, by its place as Copy names it', () => {
    expect(previewSource(c, 't1', 'a1', 0)).toEqual({ kind: 'html', text: page });
    expect(previewSource(c, 't1', 'a1', 1)).toEqual({ kind: 'svg', text: svg });
  });
  test("nothing for another block, another's message, or a place that isn't there", () => {
    expect([previewSource(c, 't1', 'a1', 2), previewSource(c, 't1', 'a1', 3), previewSource(c, 't1', 'a1', 4), previewSource(c, 't1', 'u1', 0), previewSource(c, 'tx', 'a1', 0)])
      .toEqual([null, null, null, null, null]);
    const long = conv([agent('a1', `\`\`\`html\n${'x'.repeat(previewLimit + 1)}\n\`\`\``)]);
    expect(previewSource(long, 't1', 'a1', 0)).toBeNull();
  });
  test('a frame is served only HTML, of the tab shown', () => {
    const at = { tab: 'h\n~/p\n1', turn: 't1', item: 'a1', block: 0 };
    expect(servedPreview(c, at, 'h\n~/p\n1')).toBe(page);
    expect(servedPreview(c, at, 'h\n~/p\n2')).toBeNull();
    expect(servedPreview(c, at, null)).toBeNull();
    expect(servedPreview(null, at, 'h\n~/p\n1')).toBeNull();
    expect(servedPreview(c, null, 'h\n~/p\n1')).toBeNull();
    // An SVG is drawn by the page as an image: never served as a page.
    expect(servedPreview(c, { ...at, block: 1 }, 'h\n~/p\n1')).toBeNull();
  });
});

describe('where a preview is served from', () => {
  test('its place, and back', () => {
    const p = { tab: 'host 1\n~/a b&c=d\n3', turn: 't/1?', item: 'i#2', block: 12 };
    const url = previewURL(p);
    expect(url.startsWith('zmpreview://preview/?tab=')).toBe(true);
    expect(url).not.toMatch(/[\s#]/);
    expect(parsePreviewURL(url)).toEqual(p);
  });
  test('anything else is no place', () => {
    for (const url of [
      'zmpreview://preview/?tab=a&turn=b&item=c', 'zmpreview://preview/?tab=a&turn=b&item=c&block=-1', 'zmpreview://preview/?tab=a&turn=b&item=c&block=01',
      'zmpreview://preview/?tab=a&turn=b&item=c&block=1.5', 'zmpreview://preview/?tab=%E0&turn=b&item=c&block=1', 'zmpreview://other/?tab=a&turn=b&item=c&block=1',
      'zmimage://preview/?tab=a&turn=b&item=c&block=1', 'zmpreview://preview/?=a&tab=a&turn=b&item=c&block=1',
    ]) expect(parsePreviewURL(url)).toBeNull();
  });
  test('the page may load a preview only as a frame, and a frame nothing else', () => {
    const dir = { dir: '/App/out/renderer' };
    const url = previewURL({ tab: 'a', turn: 'b', item: 'c', block: 0 });
    expect([pageRequestAllowed(url, dir, 'subFrame'), pageRequestAllowed(url, dir, 'mainFrame'), pageRequestAllowed(url, dir, 'script'), pageRequestAllowed(url, dir, 'image')])
      .toEqual([true, false, false, false]);
    expect([pageRequestAllowed('file:///App/out/renderer/c.html', dir, 'subFrame'), pageRequestAllowed('https://example.com/', dir, 'subFrame'), pageRequestAllowed('data:text/html,x', dir, 'subFrame')])
      .toEqual([false, false, false]);
    expect(pageRequestAllowed('http://localhost:5173/x.html', { origin: 'http://localhost:5173' }, 'subFrame')).toBe(false);
  });
  test('Open in Viewer is asked by place', () => {
    expect(parseFromPage({ kind: 'preview', tab: 'a', turn: 'b', item: 'c', block: 2 })).toEqual({ kind: 'preview', tab: 'a', turn: 'b', item: 'c', block: 2 });
    for (const block of [-1, 1.5, '2', null, Number.MAX_VALUE]) expect(parseFromPage({ kind: 'preview', tab: 'a', turn: 'b', item: 'c', block })).toBeNull();
    expect(parseFromPage({ kind: 'preview', tab: 'a', turn: 'b', block: 0 })).toBeNull();
  });
});

describe('the policy a preview runs under', () => {
  const rules = new Map(previewPolicy.split(';').map((r) => r.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  test('scripts only, in an origin of its own', () => {
    expect(rules.get('sandbox')).toEqual(['allow-scripts']);
    expect(previewSandbox).toBe('allow-scripts');
  });
  test('it loads nothing from anywhere: only what it holds', () => {
    expect(rules.get('default-src')).toEqual(["'none'"]);
    expect(rules.get('script-src')).toEqual(["'unsafe-inline'", "'unsafe-eval'"]);
    expect(rules.get('style-src')).toEqual(["'unsafe-inline'"]);
    for (const [k, v] of rules) {
      if (k === 'sandbox') continue;
      for (const s of v) expect(["'none'", "'unsafe-inline'", "'unsafe-eval'", 'data:', 'blob:']).toContain(s);
    }
    for (const k of ['base-uri', 'form-action', 'frame-src', 'worker-src', 'manifest-src']) expect(rules.get(k)).toEqual(["'none'"]);
    // connect-src falls back to default-src: no fetch, XHR or socket.
    expect(rules.has('connect-src')).toBe(false);
  });
});

describe('Open in Viewer', () => {
  test('HTML as it is; an SVG in a page that draws it as an image', () => {
    expect(snippetFile('html', page)).toEqual({ name: 'preview.html', body: page });
    const s = snippetFile('svg', svg);
    expect(s.name).toBe('preview.html');
    expect(s.body).toContain(`<img alt="" src="${svgImage(svg)}">`);
    expect(s.body).not.toContain('<svg');
  });
  test("an SVG as an image's address keeps nothing that ends the attribute", () => {
    const evil = '<svg>"><script>alert(1)</script></svg>';
    expect(svgImage(evil)).not.toMatch(/[<>"'\s]/);
    expect(decodeURIComponent(svgImage(evil).slice('data:image/svg+xml;charset=utf-8,'.length))).toBe(evil);
  });
  test("the viewer serves the app's own written pages with the policy, and no other file", () => {
    const folder = '/Users/me/Library/Caches/Tessera Dev/previews';
    expect(snippetPolicy(true, `${folder}/1f2e/preview.html`, folder)).toBe(previewPolicy);
    expect(snippetPolicy(true, `${folder}/1f2e/PREVIEW.HTML`, `${folder}/`)).toBe(previewPolicy);
    expect(snippetPolicy(false, `${folder}/1f2e/preview.html`, folder)).toBeNull();
    expect(snippetPolicy(true, `${folder}/1f2e/image.png`, folder)).toBeNull();
    expect(snippetPolicy(true, `${folder}-x/preview.html`, folder)).toBeNull();
    expect(snippetPolicy(true, `${folder}/../x/preview.html`, folder)).toBeNull();
    expect(snippetPolicy(true, '/Users/me/page.html', folder)).toBeNull();
  });
});

describe("a preview's WebRTC, which no policy covers", () => {
  test('no UDP but through a proxy, and a proxy that goes nowhere, this Mac included', () => {
    expect(webRTCPolicy).toBe('disable_non_proxied_udp');
    expect(pageProxy({ dir: '/App/out/renderer' })).toEqual({ mode: 'fixed_servers', proxyRules: 'http://nowhere.invalid:1', proxyBypassRules: '<-loopback>' });
  });
  test("in `npm run dev`, all but the dev server's own", () => {
    expect(pageProxy({ origin: 'http://localhost:5173' })).toMatchObject({ proxyBypassRules: '<-loopback>;localhost:5173' });
  });
});
