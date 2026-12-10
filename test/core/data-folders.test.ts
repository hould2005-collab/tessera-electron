import { describe, expect, test } from 'vitest';
import {
  dataStanding, importOwed, importData, importedText, readDataFolder, readImported, readStamp, replacedName, stampText,
  type DataFolder, type DataStep, type Imported,
} from '../../src/core/data-folders';
import { dataFolderName } from '../../src/core/profile';

describe('data folders by name', () => {
  test('data-v<n>, and one an import set aside', () => {
    expect(readDataFolder('data-v1')).toEqual({ name: 'data-v1', version: 1, replaced: false });
    expect(readDataFolder('data-v12')).toEqual({ name: 'data-v12', version: 12, replaced: false });
    const aside = replacedName(2, new Date(Date.UTC(2026, 11, 8, 10, 11, 12, 500)));
    expect(aside).toBe('data-v2 2026-12-08T10-11-12Z replaced');
    expect(readDataFolder(aside)).toEqual({ name: aside, version: 2, replaced: true });
    expect(dataFolderName(3)).toBe('data-v3');
  });
  test('anything else there is nobody\'s', () => {
    for (const name of ['data-v0', 'data-v01', 'data-v', 'data-v1.part', 'data-v1 copy', 'data-vx', 'Data-v1', 'Chromium', 'Previous', 'data-v1 replaced']) expect(readDataFolder(name)).toBeNull();
  });
});

describe('the stamp and what an import took', () => {
  test('the count, 0 for none or one that can\'t be read', () => {
    expect(readStamp(stampText(7))).toBe(7);
    for (const t of [null, '', '{', '{"count":-1}', '{"count":"2"}', '{"count":1.5}', '[]']) expect(readStamp(t)).toBe(0);
  });
  test('the version and its count then', () => {
    expect(readImported(importedText({ from: 1, count: 5 }))).toEqual({ from: 1, count: 5 });
    for (const t of [null, '', '{"from":1}', '{"count":1}', '[]']) expect(readImported(t)).toBeNull();
  });
});

describe('where the data stands', () => {
  const whole = (...versions: number[]): DataFolder[] => versions.map((v) => ({ name: dataFolderName(v), version: v, replaced: false }));
  const stand = (current: number, folders: DataFolder[], counts: Record<number, number> = {}, imported: Record<number, Imported> = {}) =>
    dataStanding({ current, folders, count: (v) => counts[v] ?? 0, importedOf: (v) => imported[v] ?? null });

  test('a first run: nothing older, nothing to import', () => {
    expect(stand(1, [])).toEqual({ newestOlder: null, source: null, importDue: false, madeFrom: null });
    expect(stand(1, whole(1))).toEqual({ newestOlder: null, source: null, importDue: false, madeFrom: null });
    // A newer build's folder is no source.
    expect(stand(1, whole(1, 2))).toEqual({ newestOlder: null, source: null, importDue: false, madeFrom: null });
  });
  test('no folder of the build\'s yet: made from the newest older one', () => {
    expect(stand(3, whole(1, 2), { 1: 4, 2: 9 }, { 2: { from: 1, count: 4 } })).toEqual({ newestOlder: 2, source: 2, importDue: true, madeFrom: null });
    // One set aside is never a source.
    expect(stand(2, [{ name: 'data-v1 x replaced', version: 1, replaced: true }])).toMatchObject({ newestOlder: null, importDue: false });
  });
  test('made from it and it hasn\'t changed: nothing due', () => {
    expect(stand(2, whole(1, 2), { 1: 5, 2: 3 }, { 2: { from: 1, count: 5 } })).toEqual({ newestOlder: 1, source: 1, importDue: false, madeFrom: 1 });
  });
  test('the older one was used since (a rollback): imported again', () => {
    expect(stand(2, whole(1, 2), { 1: 6, 2: 3 }, { 2: { from: 1, count: 5 } })).toEqual({ newestOlder: 1, source: 1, importDue: true, madeFrom: 1 });
  });
  test('a folder made by a first run has no source, whatever is beside it', () => {
    expect(stand(2, whole(1, 2), { 1: 6 })).toMatchObject({ importDue: false, madeFrom: null });
  });
  test('an import that failed is owed: due again, whatever was saved since, and its source kept', () => {
    expect(stand(2, whole(1, 2), { 1: 6, 2: 3 }, { 2: { from: 1, count: importOwed } })).toEqual({ newestOlder: 1, source: 1, importDue: true, madeFrom: 1 });
    expect(stand(2, whole(1, 2), { 1: 0 }, { 2: { from: 1, count: importOwed } })).toMatchObject({ importDue: true });
  });
  test('rolled back two versions: the one used last is the source, not the stale one between', () => {
    // 2 was made from 1 at count 5; 1 has been used since; 3 was made from 2.
    const s = stand(3, whole(1, 2, 3), { 1: 6, 2: 9 }, { 2: { from: 1, count: 5 }, 3: { from: 2, count: 9 } });
    expect(s).toEqual({ newestOlder: 2, source: 1, importDue: true, madeFrom: 2 });
    // Imported from 1: nothing more is due, and 1 is what it was made from.
    expect(stand(3, whole(1, 2, 3), { 1: 6, 2: 9 }, { 2: { from: 1, count: 5 }, 3: { from: 1, count: 6 } }))
      .toEqual({ newestOlder: 2, source: 1, importDue: false, madeFrom: 1 });
  });
  test('a folder a rolled-back build made counts only once that build saved in it', () => {
    // 3 was made from 1 (there was no 2); then a build at 2 ran, and made 2 from 1.
    const made = { 2: { from: 1, count: 6 }, 3: { from: 1, count: 6 } };
    expect(stand(3, whole(1, 2, 3), { 1: 6, 2: 0 }, made)).toMatchObject({ source: 2, importDue: false });
    expect(stand(3, whole(1, 2, 3), { 1: 6, 2: 1 }, made)).toMatchObject({ source: 2, importDue: true });
  });
});

describe('the import, a step a version', () => {
  const steps: Record<number, DataStep> = {
    1: (t) => ({ ...t, 'state.json': `${t['state.json'] ?? ''}+2` }),
    2: (t) => ({ 'state.json': `${t['state.json'] ?? ''}+3`, 'Setup Prompt.md': t['Setup Prompt.md'] }),
    3: () => { throw new Error('bad state'); },
  };
  test('each step in turn, from the version found to the build\'s', () => {
    expect(importData({ 'state.json': 'v1', 'usage.json': 'u', 'Setup Prompt.md': 'p' }, 1, 3, steps))
      .toEqual({ ok: true, value: { 'state.json': 'v1+2+3', 'Setup Prompt.md': 'p' } });
    expect(importData({ 'state.json': 'v2' }, 2, 3, steps)).toEqual({ ok: true, value: { 'state.json': 'v2+3' } });
  });
  test('the same version: as it is, and what was given isn\'t changed', () => {
    const given = { 'state.json': 'x' };
    const r = importData(given, 2, 2, steps);
    expect(r).toEqual({ ok: true, value: given });
    expect(r.ok && r.value).not.toBe(given);
  });
  test('a step that is missing or fails is a problem, not half an import', () => {
    expect(importData({}, 4, 5, steps)).toEqual({ ok: false, message: 'no import from data version 4 to 5' });
    expect(importData({}, 3, 4, steps)).toEqual({ ok: false, message: 'the import from data version 3 to 4 failed: bad state' });
  });
});
