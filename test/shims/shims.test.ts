// The terminal preload as it ships: built, then run with a stand-in for electron. The shims it
// sends to the page are checked as the page gets them, their source alone.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fontSizes, terminalLook } from '../../src/core/terminal-look';
import { terminalChannels, terminalValues } from '../../src/core/terminal-page';

type Shim = (...args: unknown[]) => void;
interface Loaded {
  shims: { func: Shim; args: unknown[] }[];
  webkit: { messageHandlers: Record<string, { postMessage: (body: unknown) => unknown }> };
  sent: unknown[][];
  invoked: unknown[][];
}

const root = join(import.meta.dirname, '../..');
let out = '';
let bundle = '';
beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'zm-preload-'));
  execFileSync(join(root, 'node_modules/.bin/electron-vite'), ['build', '--outDir', out, '--logLevel', 'silent'], { cwd: root });
  bundle = readFileSync(join(out, 'preload/terminal.cjs'), 'utf8');
}, 60_000);
afterAll(() => { if (out) rmSync(out, { recursive: true, force: true }); });

/** Runs the built preload with a stand-in for electron whose `sendSync` answers `values`. */
function load(values: unknown): Loaded {
  const loaded: Loaded = { shims: [], webkit: { messageHandlers: {} }, sent: [], invoked: [] };
  const electron = {
    contextBridge: {
      exposeInMainWorld: (key: string, api: Loaded['webkit']) => { if (key === 'webkit') loaded.webkit = api; },
      executeInMainWorld: (o: { func: Shim; args?: unknown[] }) => { loaded.shims.push({ func: o.func, args: o.args ?? [] }); },
    },
    ipcRenderer: {
      sendSync: (channel: string) => (channel === terminalChannels.values ? values : undefined),
      send: (...a: unknown[]) => { loaded.sent.push(a); },
      invoke: (...a: unknown[]) => { loaded.invoked.push(a); return Promise.resolve('answer'); },
    },
  };
  // A sandboxed preload can require only electron.
  const require = (m: string) => { if (m === 'electron') return electron; throw new Error(`the preload requires ${m}`); };
  vm.runInNewContext(bundle, { require, console });
  return loaded;
}

describe('the terminal preload', () => {
  test('runs the shims in 0.2\'s order, with the current values', () => {
    const { shims } = load({ fontDelta: -2, previewMode: 'option' });
    expect(shims.map((s) => s.func.name)).toEqual(
      ['diagnostics', 'resizeGate', 'shiftedInput', 'previewMode', 'sessionName', 'bridge', 'terminalExtras']);
    expect(shims[3]?.args).toEqual(['option']);
    expect(shims[5]?.args).toEqual([terminalLook, -2, fontSizes.min, fontSizes.max]);
  });
  test('main\'s answer missing or wrong: the defaults', () => {
    expect(load(undefined).shims[5]?.args[1]).toBe(0);
    expect(terminalValues({ fontDelta: 1.5, previewMode: 'loud' })).toEqual({ fontDelta: 0, previewMode: 'automatic' });
    expect(terminalValues({ fontDelta: 3, previewMode: 'off' })).toEqual({ fontDelta: 3, previewMode: 'off' });
  });
  test('the page\'s message handlers go to main; those with an answer return it', async () => {
    const l = load({});
    const h = l.webkit.messageHandlers;
    expect(Object.keys(h)).toEqual(['zm', 'zmpath', 'zmpreview']);
    h.zm?.postMessage({ copy: 'x' });
    expect(l.sent).toEqual([[terminalChannels.message, { copy: 'x' }]]);
    await expect(h.zmpath?.postMessage({ row: 1, tokens: [] })).resolves.toBe('answer');
    await expect(h.zmpreview?.postMessage({ path: '/a', dir: false, line: 0 })).resolves.toBe('answer');
    expect(l.invoked).toEqual([[terminalChannels.paths, { row: 1, tokens: [] }], [terminalChannels.preview, { path: '/a', dir: false, line: 0 }]]);
  });
});

/** Names a function's source uses that neither it nor the page defines. */
function freeNames(sources: Record<string, string>): Record<string, string[]> {
  const options: ts.CompilerOptions = {
    allowJs: true, checkJs: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2024,
    lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  };
  const files = new Map(Object.entries(sources).map(([name, src]) => [`/${name}.js`, `void (${src});\n`]));
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) => {
    const text = files.get(name);
    return text === undefined ? read(name, version, ...rest) : ts.createSourceFile(name, text, version);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  const found: Record<string, string[]> = Object.fromEntries(Object.keys(sources).map((n) => [n, []]));
  for (const d of ts.getPreEmitDiagnostics(program)) {
    // "Cannot find name 'x'" (and "…Did you mean 'y'?")
    if (!d.file || (d.code !== 2304 && d.code !== 2552)) continue;
    found[d.file.fileName.slice(1, -3)]?.push(ts.flattenDiagnosticMessageText(d.messageText, ' '));
  }
  return found;
}

describe('each shim, as the page gets it', () => {
  test('compiles on its own and uses no name from outside itself', () => {
    const sources = Object.fromEntries(load({}).shims.map((s) => [s.func.name, s.func.toString()]));
    for (const [name, src] of Object.entries(sources)) expect(() => new vm.Script(`(${src})`), name).not.toThrow();
    expect(freeNames(sources)).toEqual(Object.fromEntries(Object.keys(sources).map((n) => [n, []])));
  }, 30_000);
  test('a name from outside is caught', () => {
    expect(freeNames({ f: 'function f() { return helper(window.term); }' }).f).toEqual(["Cannot find name 'helper'."]);
  }, 30_000);
});

/** Runs `script` with node in a folder of `files`, and returns what it printed. */
function inNode(files: Record<string, string>, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'zm-shim-'));
  try {
    for (const [name, text] of Object.entries({ ...files, 'run.js': script })) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    return execFileSync(process.execPath, [join(dir, 'run.js')], { encoding: 'utf8', timeout: 20_000 }).trim();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const shim = (name: string) => {
  const s = load({}).shims.find((x) => x.func.name === name);
  if (!s) throw new Error(`no ${name}`);
  return `(${s.func.toString()})();\n`;
};

// The client's resize handling (code in assets/app.js) runs once a burst of resizes has settled,
// not while a live resize is held, and once after it; listeners from elsewhere (xterm.js) still
// hear every resize.
test('the resize gate', () => {
  const run = `globalThis.window = new EventTarget();
window.visualViewport = new EventTarget();
require("./gate.js");
globalThis.elsewhere = 0;
window.addEventListener("resize", () => { elsewhere++; });
require("./assets/app.js");
`;
  const app = `const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { console.log("gate: " + m); process.exit(1); };
(async () => {
  let n = 0, removed = 0;
  window.addEventListener("resize", () => { n++; });
  const gone = () => { removed++; };
  window.addEventListener("resize", gone);
  window.removeEventListener("resize", gone);
  for (let i = 0; i < 10; i++) { window.dispatchEvent(new Event("resize")); await sleep(20); }
  if (n !== 0) fail("ran during a burst: " + n);
  if (elsewhere !== 10) fail("held back a listener from elsewhere: " + elsewhere);
  await sleep(300);
  if (n !== 1) fail("expected 1 run after a burst, got " + n);
  window.__zmResizeHold(true);
  for (let i = 0; i < 4; i++) { window.dispatchEvent(new Event("resize")); await sleep(120); }
  if (n !== 1) fail("ran while held: " + (n - 1));
  window.__zmResizeHold(false);
  await sleep(300);
  if (n !== 2) fail("expected 1 run after the hold, got " + (n - 1));
  window.__zmResizeSoon(); window.__zmResizeSoon();
  await sleep(300);
  if (n !== 3) fail("expected 1 run after a font change, got " + (n - 2));
  if (removed !== 0) fail("a removed listener ran");
  console.log("ok");
})();
`;
  expect(inNode({ 'gate.js': shim('resizeGate'), 'assets/app.js': app }, run)).toBe('ok');
}, 30_000);

// The orders of events WebKit gives (logged from Squirrel and the US layout). Only text committed
// while Shift is down, ahead of its key, is sent here; xterm.js sends the rest.
test('shifted input', () => {
  const run = `globalThis.window = new EventTarget();
let sent = [];
window.term = { textarea: window, input: (d) => sent.push(d) };
require("./shift.js");
const fire = (type, props) => window.dispatchEvent(Object.assign(new Event(type), props || {}));
const key = (type, k) => fire(type, { key: k });
const text = (data, isComposing) => fire("input", { inputType: "insertText", data, isComposing: !!isComposing });
const run = (name, steps, want) => {
  sent = [];
  steps();
  const got = JSON.stringify(sent);
  if (got !== JSON.stringify(want)) { console.log(name + ": sent " + got + ", want " + JSON.stringify(want)); process.exit(1); }
};
run("Squirrel Shift+9", () => {
  key("keydown", "Shift"); text("（"); key("keydown", "("); key("keyup", "("); key("keyup", "Shift");
}, ["（"]);
run("Shift held, second press left to xterm.js", () => {
  key("keydown", "Shift"); text("（"); key("keydown", "("); key("keyup", "(");
  text("（"); key("keydown", "("); key("keyup", "("); key("keyup", "Shift");
}, ["（"]);
run("US layout", () => {
  key("keydown", "Shift"); key("keydown", "("); text("("); key("keyup", "("); key("keyup", "Shift");
}, []);
run("no Shift", () => { text("，"); key("keydown", ","); key("keyup", ","); }, []);
run("composition committed by Shift", () => {
  key("keydown", "n"); fire("compositionstart"); text("n", true); key("keyup", "n");
  key("keydown", "Shift"); fire("compositionend"); text("n"); key("keyup", "Shift");
}, []);
console.log("ok");
`;
  expect(inNode({ 'shift.js': shim('shiftedInput') }, run)).toBe('ok');
}, 30_000);
