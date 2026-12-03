import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as A from '../../src/core/appearance';
import { themeScript } from '../../src/core/host-scripts';
import { configText, nightOnlyConfig, standardConfig } from '../../src/core/host-setup';
import * as M from '../../src/core/menus';
import * as P from '../../src/core/palette';
import { terminalLook } from '../../src/core/terminal-look';
import { shSyntaxError } from './sh-syntax';
import { snapshot } from './snapshot-fixture';

const root = join(import.meta.dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/** A CSS block's custom properties: the first `:root { … }`, or the one inside the light query. */
function vars(css: string, light: boolean): Record<string, string> {
  const at = light ? css.indexOf('@media (prefers-color-scheme: light)') : 0;
  const block = /:root \{([^}]*)\}/.exec(css.slice(at))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]));
}

describe('the setting', () => {
  test('follows macOS unless it says Day or Night', () => {
    expect(A.parseAppearance('day')).toBe('day');
    expect(A.parseAppearance('night')).toBe('night');
    expect(A.parseAppearance('')).toBe('system');
    expect(A.parseAppearance(undefined)).toBe('system');
    expect(A.parseAppearance('dark')).toBe('system');
  });
  test("is Electron's theme source", () => {
    expect(A.appearances.map(A.themeSource)).toEqual(['system', 'light', 'dark']);
  });
  test('View ▸ Appearance, one ticked', () => {
    const s = snapshot();
    s.settings.appearance = 'day';
    const view = M.menuBar(s).find((m) => m.id === 'view');
    const sub = M.allItems(view?.items ?? []).find((i) => i.id === 'view.appearance')?.submenu ?? [];
    const items = M.allItems(sub);
    expect(items.map((i) => [i.title, i.checked])).toEqual([['Follow macOS', false], ['Day', true], ['Night', false]]);
    expect(items[2]?.intent).toEqual({ kind: 'appearance', value: 'night' });
  });
  test('⌘K: :appearance, or :theme', () => {
    const s = snapshot();
    expect(P.resolve('theme', P.paletteCommands('codex'))?.name).toBe('appearance');
    expect(P.paletteRun(s, 'appearance', 'day')).toEqual({ kind: 'intent', intent: { kind: 'appearance', value: 'day' } });
    expect(P.paletteRun(s, 'appearance', 'system')).toEqual({ kind: 'intent', intent: { kind: 'appearance', value: 'system' } });
    expect(P.paletteRun(s, 'appearance', 'light')).toEqual({ kind: 'problem', text: P.problems.appearance });
  });
});

describe("the colours: one palette each, the same everywhere it's written", () => {
  const roles = ['background', 'raised', 'comment', 'dim', 'text', 'purple', 'orange', 'green', 'red', 'cyan'] as const;
  test.each([['night', false], ['day', true]] as const)("the app's pages (velvet.css), %s", (name, light) => {
    const v = vars(read('src/renderer/velvet.css'), light);
    const p = A.palettes[name];
    for (const r of roles) expect(v[r], r).toBe(p[r]);
    expect(v.sidebar).toBe(p.sunk);
  });
  test.each([['night', false], ['day', true]] as const)("the viewer's pages (page.css), %s", (name, light) => {
    const v = vars(read('assets/viewer/page.css'), light);
    const p = A.palettes[name];
    expect([v.bg, v.sunk, v.raised, v.comment, v.dim, v.text, v.purple, v.orange, v.green, v.red, v.cyan])
      .toEqual([p.background, p.sunk, p.raised, p.comment, p.dim, p.text, p.purple, p.orange, p.green, p.red, p.cyan]);
  });
  test("the terminal's own colours", () => {
    expect([terminalLook.theme.background, terminalLook.theme.foreground]).toEqual([A.palettes.night.background, A.palettes.night.text]);
    expect([terminalLook.light.background, terminalLook.light.foreground]).toEqual([A.palettes.day.background, A.palettes.day.text]);
    expect(Object.keys(terminalLook.light).sort()).toEqual(Object.keys(terminalLook.theme).sort());
  });
  test.each([['dracula-velvet', 'theme'], ['alucard-velvet', 'light']] as const)("the 16 ANSI colours: zellij's %s and the terminal's", (theme, look) => {
    const at = standardConfig.indexOf(`\n    ${theme} {`);
    const block = /terminal_colors \{([^}]*)\}/.exec(standardConfig.slice(at))?.[1] ?? '';
    const kdl = Object.fromEntries([...block.matchAll(/(\w+) "(#\w+)"/g)].map((m) => [(m[1] ?? '').replace(/_(\w)/, (_s, c: string) => c.toUpperCase()), m[2]]));
    expect(Object.keys(kdl)).toHaveLength(16);
    const ours = terminalLook[look];
    for (const [name, colour] of Object.entries(kdl)) expect(ours[name], name).toBe(colour);
  });
  test("zellij's: Dracula Velvet for Night, Alucard Velvet for Day, and nothing pins one", () => {
    expect(standardConfig).toContain('\ntheme_dark "dracula-velvet"\ntheme_light "alucard-velvet"\n');
    expect(standardConfig).not.toMatch(/\ntheme "/);
    const text = (theme: string) => new RegExp(`\\n {4}${theme} \\{\\n {8}text_unselected \\{\\n {12}base "(#\\w+)"\\n {12}background "(#\\w+)"`).exec(standardConfig)?.slice(1);
    expect(text('dracula-velvet')).toEqual([A.palettes.night.text, A.palettes.night.background]);
    expect(text('alucard-velvet')).toEqual([A.palettes.day.text, A.palettes.day.background]);
  });
  test('a host whose zellij is older than the one the app installs: Night only, as 0.2 had it', () => {
    expect(nightOnlyConfig).toContain('\ntheme "dracula-velvet"\n');
    expect(nightOnlyConfig).not.toMatch(/theme_(dark|light)/);
    const rest = (c: string) => c.split('\n').filter((l) => !/^(theme|theme_dark|theme_light) |^\/\/ (Night|Until)/.test(l)).join('\n');
    expect(rest(nightOnlyConfig)).toBe(rest(standardConfig));
    const side = { folder: '.config/x', webPort: null, writtenBy: 't' };
    expect(configText({ ...side, nightOnly: true })).toBe(nightOnlyConfig);
    expect(configText(side)).toBe(standardConfig);
  });
  test('each view is behind the same background its page draws', () => {
    expect([A.viewBackground(true), A.viewBackground(false)]).toEqual([A.palettes.night.background, A.palettes.day.background]);
  });
});

describe("a session's zellij", () => {
  const last = (s: string) => s.trimEnd().split('\n').pop();
  test('one command, attached or not: the theme is the session\'s', () => {
    const s = themeScript('/z', '~∕code∕api', false);
    expect(s).toBe("'/z' --session '~∕code∕api' action set-light-theme 2>&1");
    expect(last(themeScript('/z', 's', true))).toBe("'/z' --session 's' action set-dark-theme 2>&1");
  });
  test('quoted, and sh and dash', () => {
    const s = themeScript("/opt/it's/zellij", "~∕it's; rm -rf ∕", true);
    expect(s).toContain(`--session '~∕it'\\''s; rm -rf ∕'`);
    expect(shSyntaxError(s)).toBeNull();
  });
});
