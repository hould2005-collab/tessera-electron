// A conversation for the page's demo and its tests: every kind of item, Markdown with raw HTML
// and an image (both to be shown inert), formulas and an aligned table, a cut-off turn, a
// running one, and a question whose command hides a bidi override; the same with its last
// turn over; one of many turns; and one with pictures and previews.

import { makeItem, type Conversation } from '../../core/conversation';
import type { ConversationHead, FromPage, ToPage } from '../../core/conversation-page';

/** `window.__convDemo`: what the demo page asked, and messages as main would send them. */
export interface ConversationDemo {
  asked: FromPage[];
  /** The number of the last whole conversation sent: a patch after it is `seq + 1`. */
  seq: number;
  show(m: ToPage): void;
}

declare global {
  interface Window { __convDemo?: ConversationDemo }
}

export const demoHead: ConversationHead = {
  tab: 'demo-host\n~∕code∕api\n1', kind: 'codex', title: 'Fix the failing test', host: 'This Mac', folder: '~/code/api', link: null,
  words: null, startAgain: null,
};

export const demoMarkdown = [
  'The test fails because `parse` drops the last line. See [src/parse.ts](src/parse.ts:42) and [the docs](https://example.com/docs).',
  '',
  '<img src="x" onerror="window.__pwned = 1"> <script>window.__pwned = 2</script> <b>not bold</b>',
  '',
  '![the logo](https://example.com/logo.png)',
  '',
  '```ts',
  'const lines = text.split("\\n");',
  '```',
  '',
  'So a text with $n$ line ends has \\(n + 1\\) lines, the last one too:',
  '',
  '$$',
  'L(t) = 1 + \\sum_{i=1}^{|t|} [\\, t_i = \\text{LF} \\,] = \\boxed{n + 1}',
  '$$',
  '',
  '| Case | Lines |',
  '|:-----|------:|',
  '| empty | 0 |',
].join('\n');

export function demoConversation(): Conversation {
  return {
    turns: [
      {
        id: 't1', state: 'cutOff', error: null,
        items: [
          makeItem('u1', { kind: 'user', text: 'Run the tests' }, 'done'),
          makeItem('a1', { kind: 'agent', text: 'Running them now' }, 'failed'),
        ],
      },
      {
        id: 't2', state: 'done', error: null,
        items: [
          makeItem('u2', { kind: 'user', text: 'Why does parse fail?' }, 'done'),
          makeItem('l2a', { kind: 'command', command: 'sed -n 1,80p src/parse.ts', cwd: '/Users/me/code/api', output: 'export function parse(text: string) {\n', exitCode: 0, looks: [{ kind: 'read', name: '/Users/me/code/api/src/parse.ts' }] }, 'done'),
          makeItem('l2b', { kind: 'command', command: 'rg -n "slice\\(0, -1\\)" src', cwd: '/Users/me/code/api', output: 'src/parse.ts:41:  return lines.slice(0, -1);\n', exitCode: 0, looks: [{ kind: 'search', name: 'slice\\(0, -1\\)' }] }, 'done'),
          makeItem('r2', { kind: 'reasoning', text: 'Looking at parse.ts' }, 'done'),
          makeItem('c2', { kind: 'command', command: 'npm test', cwd: '/Users/me/code/api', output: 'FAIL parse.test.ts\n  expected 3 lines, got 2\n', exitCode: 1 }, 'failed'),
          makeItem('f2', { kind: 'fileChange', changes: [{ path: '/Users/me/code/api/src/parse.ts', change: 'update', movedTo: null, diff: '@@ -40,3 +40,3 @@\n-  return lines.slice(0, -1);\n+  return lines;\n' }] }, 'done'),
          makeItem('f2b', { kind: 'fileChange', changes: [
            { path: '/Users/me/code/api/src/parse.ts', change: 'update', movedTo: null, diff: '@@ -1,2 +1,3 @@\n import { split } from "./split";\n+// Keep the last line: a file may not end with one.\n export function parse(text: string) {\n' },
            { path: '/Users/me/code/api/test/parse.test.ts', change: 'add', movedTo: null, diff: '@@ -0,0 +1,2 @@\n+test("the last line", () => { expect(parse("a\\nb")).toHaveLength(2); });\n+test("an empty file", () => { expect(parse("")).toHaveLength(0); });\n' },
            { path: '/Users/me/code/api/src/parse-old.ts', change: 'delete', movedTo: null, diff: 'export const parse = (t: string) => t.split("\\n");\n' },
          ] }, 'done'),
          makeItem('p2', { kind: 'plan', text: '', steps: [{ step: 'Find the cause', status: 'completed' }, { step: 'Fix it', status: 'inProgress' }] }, 'done'),
          makeItem('a2', { kind: 'agent', text: demoMarkdown }, 'done'),
          makeItem('n2', { kind: 'note', text: 'Codex is 0.137.0 on This Mac; the app was made with 0.136.0.', error: false, app: true }, 'done'),
        ],
      },
      {
        id: 't3', state: 'running', error: null,
        items: [
          makeItem('u3', { kind: 'user', text: 'Now run them again' }, 'done'),
          makeItem('p3', { kind: 'plan', text: '', steps: [
            { step: 'Run the parser tests', status: 'completed' }, { step: 'Run the rest', status: 'inProgress' }, { step: 'Say which failed', status: 'pending' },
          ] }, 'done'),
          makeItem('c3', { kind: 'command', command: 'npm test', cwd: '/Users/me/code/api', output: '', exitCode: null }),
        ],
      },
    ],
    waiting: [{
      key: 'k1', turnId: 't3', itemId: 'c3', approve: 'accept', deny: 'decline',
      ask: { kind: 'command', command: 'rm -rf build ‮txt.exe', cwd: '/Users/me/code/api', reason: 'Clean the old build first', network: null },
    }],
    dropped: 0, droppedTurn: null, made: 1,
  };
}

/** The demo's conversation with its last turn over and nothing asked: Branch and Edit are offered. */
export function demoEndedConversation(): Conversation {
  const c = demoConversation();
  return {
    ...c,
    turns: c.turns.map((t) => (t.state === 'running' ? { ...t, state: 'done', items: t.items.map((i) => ({ ...i, status: 'done' })) } : t)),
    waiting: [],
  };
}

/**
 * Turns enough to be taller than the page, each a prompt and an answer with "parser" in both,
 * once in bold, and a block of code: for Jump to the End, moving by turns, and ⌘F.
 */
export function demoLongConversation(n = 12): Conversation {
  return {
    turns: Array.from({ length: n }, (_, i) => {
      const k = String(i + 1);
      return {
        id: `l${k}`, state: 'done' as const, error: null,
        items: [
          makeItem(`lu${k}`, { kind: 'user', text: `Step ${k}: check the parser` }, 'done'),
          makeItem(`la${k}`, { kind: 'agent', text: `Checked step ${k}.\n\nThe **parser** keeps the last line.\n\n\`\`\`sh\nnpm test -- parse\n\`\`\`` }, 'done'),
        ],
      };
    }),
    waiting: [], dropped: 0, droppedTurn: null, made: 0,
  };
}

/** A picture as data in the demo: a PNG of one pixel (the demo's own server draws a larger one). */
const demoPixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** The HTML block of `demoPicturesConversation`: it runs, and says so. */
export const demoPreviewHTML = [
  '<!doctype html>',
  '<style>body { font: 15px system-ui; margin: 16px } header { display: flex; gap: 12px; padding: 8px 12px; background: #2b6cb0; color: #fff; border-radius: 8px }</style>',
  '<header><b>Shop</b><span>Cart</span><span>Account</span></header>',
  '<p id="out">Not run.</p>',
  '<script>document.getElementById("out").textContent = "Ran in " + self.origin;</script>',
].join('\n');

export const demoPreviewSVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">',
  '  <rect width="200" height="120" rx="12" fill="#2b6cb0"/>',
  '  <circle cx="60" cy="60" r="34" fill="#f6ad55"/>',
  '  <text x="110" y="68" font-family="sans-serif" font-size="22" fill="#fff">SVG</text>',
  '</svg>',
].join('\n');

/**
 * Pictures and previews: a prompt with a screenshot attached (a file), one as data and one on
 * the web; an image looked at and one made; the agent's Markdown with an image of a file, one
 * of a file that is gone and one on the web, and a block of HTML and one of SVG; then a turn
 * running, its block of HTML not ended yet.
 */
export function demoPicturesConversation(): Conversation {
  const md = [
    'The menu is wider than the screen: ![the phone](shots/phone.png)',
    '',
    'Here is a header that fits, as a page and as a picture:',
    '',
    '```html', demoPreviewHTML, '```',
    '',
    '```svg', demoPreviewSVG, '```',
    '',
    'The mockup is on the web, ![the mockup](https://example.com/mock.png), and ![the old one](shots/gone.png) is gone.',
  ].join('\n');
  return {
    turns: [
      {
        id: 'p1', state: 'done', error: null,
        items: [
          makeItem('pu1', { kind: 'user', text: 'The header wraps on a phone. This is what I see:', pictures: [
            { kind: 'file', path: '/Users/me/code/api/shots/phone.png' },
            { kind: 'data', type: 'image/png', data: demoPixel, bytes: 70 },
            { kind: 'web', url: 'https://example.com/mock.png' },
          ] }, 'done'),
          makeItem('pv1', { kind: 'tool', name: 'view image', detail: '/Users/me/code/api/shots/phone.png', output: '', pictures: [{ kind: 'file', path: '/Users/me/code/api/shots/phone.png' }] }, 'done'),
          makeItem('pg1', { kind: 'tool', name: 'image', detail: 'A header that fits', output: '/Users/me/code/api/shots/fixed.png', pictures: [{ kind: 'file', path: '/Users/me/code/api/shots/fixed.png' }] }, 'done'),
          makeItem('pa1', { kind: 'agent', text: md }, 'done'),
        ],
      },
      {
        id: 'p2', state: 'running', error: null,
        items: [
          makeItem('pu2', { kind: 'user', text: 'And a dark one?' }, 'done'),
          makeItem('pa2', { kind: 'agent', text: 'Here:\n\n```html\n<header style="background: #111">Shop</header>\n' }, 'running'),
        ],
      },
    ],
    waiting: [], dropped: 0, droppedTurn: null, made: 0,
  };
}
