import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { FileSettings } from '../../src/app/file-settings';

const dir = mkdtempSync(join(tmpdir(), 'zm-settings-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('kept in a file, written a moment after a change or at once on flush', async () => {
  const path = join(dir, 'a', 'settings.json');
  const s = new FileSettings(path, 20);
  expect(s.get('SidebarWidth')).toBeUndefined();
  s.set('SidebarWidth', 300);
  s.set('RecentSessions', ['x']);
  expect(existsSync(path)).toBe(false);
  await new Promise((r) => setTimeout(r, 60));
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ SidebarWidth: 300, RecentSessions: ['x'] });
  s.set('SidebarWidth', undefined);
  s.flush();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ RecentSessions: ['x'] });
  expect(new FileSettings(path).get('RecentSessions')).toEqual(['x']);
});

test('a copy goes out, so changing it changes nothing', () => {
  const s = new FileSettings(join(dir, 'b.json'));
  s.set('SessionOrder', ['a']);
  const got = s.get('SessionOrder') as string[];
  got.push('b');
  expect(s.get('SessionOrder')).toEqual(['a']);
  s.flush();
});

test("only the app's settings are kept, each of its kind", () => {
  const path = join(dir, 'd.json');
  writeFileSync(path, JSON.stringify({ SidebarWidth: '300', SidebarHidden: true, Unknown: 1, WindowFrame: { x: 1, y: 2, width: 900 } }));
  const s = new FileSettings(path);
  expect([s.get('SidebarWidth'), s.get('SidebarHidden'), s.get('WindowFrame'), s.problem]).toEqual([undefined, true, undefined, null]);
  expect(() => s.get('Unknown')).toThrow("Unknown isn't a setting");
  expect(() => { s.set('Unknown', 1); }).toThrow("Unknown isn't a setting");
  // A value of another kind isn't kept, and what was there stays.
  s.set('SidebarHidden', 'yes');
  s.set('TerminalFontDelta', 1.5);
  s.set('WindowFrame', { x: 1, y: 2, width: 900, height: 600 });
  s.flush();
  expect(readFileSync(path, 'utf8')).toBe('{\n  "SidebarHidden": true,\n  "WindowFrame": {\n    "x": 1,\n    "y": 2,\n    "width": 900,\n    "height": 600\n  }\n}\n');
});

test('the file is read when first asked, and the writer is told before each write', () => {
  const path = join(dir, 'e.json');
  let told = 0;
  const s = new FileSettings(path, 200, () => { told += 1; });
  // Written after it was made, before it was asked: the data folder is made ready in between.
  writeFileSync(path, JSON.stringify({ LastAgent: 'codex' }));
  expect(s.get('LastAgent')).toBe('codex');
  s.flush();
  expect(told).toBe(0);
  s.set('LastAgent', 'agy');
  s.flush();
  expect(told).toBe(1);
});

test('a file it can\'t read is set aside', () => {
  const path = join(dir, 'c.json');
  writeFileSync(path, '[1,');
  const s = new FileSettings(path);
  expect(s.problem).toMatch(/couldn't be read/);
  expect(existsSync(`${path}.unreadable`)).toBe(true);
  expect(s.get('LastAgent')).toBeUndefined();
});

test("a write that fails is said, not thrown, so the quit that flushes still ends; the next change tries again", () => {
  const blocked = join(dir, 'blocked');
  writeFileSync(blocked, 'a file where the folder should be');
  const lines: string[] = [];
  const s = new FileSettings(join(blocked, 'settings.json'), 200, undefined, (l) => { lines.push(l); });
  s.set('LastAgent', 'codex');
  expect(() => { s.flush(); }).not.toThrow();
  expect(lines).toEqual([expect.stringMatching(/^The settings couldn't be saved: /) as string]);
  expect(s.get('LastAgent')).toBe('codex');
  s.set('LastAgent', 'agy');
  s.flush();
  expect(lines).toHaveLength(2);
});

test("a change a failed write didn't save is written by the quit's flush, with no change since", () => {
  const blocked = join(dir, 'blocked-then-free');
  writeFileSync(blocked, 'a file where the folder should be');
  const s = new FileSettings(join(blocked, 'settings.json'), 200, undefined, () => undefined);
  s.set('LastAgent', 'codex');
  s.flush();
  rmSync(blocked);
  s.flush();
  expect(JSON.parse(readFileSync(join(blocked, 'settings.json'), 'utf8'))).toMatchObject({ LastAgent: 'codex' });
});

test('a value of another kind is refused, and said', () => {
  const lines: string[] = [];
  const s = new FileSettings(join(dir, 'd.json'), 200, undefined, (l) => { lines.push(l); });
  s.set('LastAgent', 42);
  expect(s.get('LastAgent')).toBeUndefined();
  expect(lines).toEqual(['Setting LastAgent: a value of another kind was refused.']);
});
