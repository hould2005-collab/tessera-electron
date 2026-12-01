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
  s.set('List', ['a']);
  const got = s.get('List') as string[];
  got.push('b');
  expect(s.get('List')).toEqual(['a']);
  s.flush();
});

test('a file it can\'t read is set aside', () => {
  const path = join(dir, 'c.json');
  writeFileSync(path, '[1,');
  const s = new FileSettings(path);
  expect(s.problem).toMatch(/couldn't be read/);
  expect(existsSync(`${path}.unreadable`)).toBe(true);
  expect(s.get('x')).toBeUndefined();
});
