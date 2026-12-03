// What a turn changed (src/core/turn-changes.ts): the counts, Codex's turn diff split by file,
// and the files of a turn put together.

import { describe, expect, test } from 'vitest';
import { acpDiff } from '../../src/core/acp-events';
import { applyEvents, emptyConversation, makeItem, type ConversationEvent, type FileChange, type ItemStatus } from '../../src/core/conversation';
import { changesLine, diffCounts, editCounts, splitDiff, turnChanges, turnWork } from '../../src/core/turn-changes';

const started = (turnId: string): ConversationEvent => ({ kind: 'turnStarted', turnId });
const ended = (turnId: string): ConversationEvent => ({ kind: 'turnEnded', turnId, state: 'done', error: null });
const change = (path: string, diff: string, kind: FileChange['change'] = 'update', movedTo: string | null = null): FileChange => ({ path, change: kind, movedTo, diff });
const edit = (turnId: string, id: string, changes: FileChange[], status: ItemStatus = 'done'): ConversationEvent =>
  ({ kind: 'item', turnId, item: makeItem(id, { kind: 'fileChange', changes }, status) });
const whole = (turnId: string, changes: FileChange[]): ConversationEvent =>
  ({ kind: 'item', turnId, item: makeItem(`diff-${turnId}`, { kind: 'turnDiff', changes }, 'done') });
const turn = (...events: ConversationEvent[]) => {
  const t = applyEvents(emptyConversation, events).turns.at(-1);
  if (t === undefined) throw new Error('no turn');
  return t;
};
const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${String(i)}`);

describe('editCounts', () => {
  test('the fewest lines removed and added', () => {
    expect(editCounts([], [])).toEqual({ removed: 0, added: 0 });
    expect(editCounts(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual({ removed: 0, added: 0 });
    expect(editCounts(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual({ removed: 1, added: 1 });
    expect(editCounts([], ['a', 'b'])).toEqual({ removed: 0, added: 2 });
    expect(editCounts(['a', 'b'], [])).toEqual({ removed: 2, added: 0 });
    // A line moved is one removed and one added, not the lines it went past.
    expect(editCounts(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a'])).toEqual({ removed: 1, added: 1 });
    expect(editCounts(['a', 'b', 'c', 'a', 'b', 'b', 'a'], ['c', 'b', 'a', 'b', 'a', 'c'])).toEqual({ removed: 3, added: 2 });
  });

  test('past the most edits, none', () => {
    expect(editCounts(lines(5, 'a'), lines(5, 'b'), 9)).toBeNull();
    expect(editCounts(lines(5, 'a'), lines(5, 'b'), 10)).toEqual({ removed: 5, added: 5 });
  });
});

describe('diffCounts', () => {
  test("agy's one hunk from the first change to the last counts only what changed", () => {
    const old = lines(20);
    const now = [...old];
    now[2] = 'two';
    now[17] = 'seventeen';
    const diff = acpDiff(old.join('\n'), now.join('\n'));
    // Its marks say 16 lines went and 16 came; two lines changed.
    expect(diff.split('\n').filter((l) => l.startsWith('-')).length).toBe(16);
    expect(diffCounts(diff)).toEqual({ added: 2, removed: 2 });
  });

  test('hunks each, with context and "no newline" lines left out', () => {
    const diff = ['@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', '@@ -10,2 +10,3 @@', ' j', '+k', ' l', '\\ No newline at end of file', ''].join('\n');
    expect(diffCounts(diff)).toEqual({ added: 2, removed: 1 });
    // A context line whose space was taken off is context still.
    expect(diffCounts(['@@ -1,3 +1,3 @@', ' a', '', '-b', '+c'].join('\n'))).toEqual({ added: 1, removed: 1 });
  });

  test("a file added whole is its lines, though one looks like a hunk's header; an update's names aren't lines", () => {
    expect(diffCounts('line1\n@@ -1 +1 @@\nline3\n', 'add')).toEqual({ added: 3, removed: 0 });
    expect(diffCounts('--- a\n+++ b\n-x\n+y')).toEqual({ added: 1, removed: 1 });
    expect(diffCounts('--- /dev/null\n+++ b/x\n@@ -0,0 +1,2 @@\n+a\n+b', 'add')).toEqual({ added: 2, removed: 0 });
    // A line whose "\r" went has changed.
    expect(diffCounts('@@ -1 +1 @@\n-a\r\n+a')).toEqual({ added: 1, removed: 1 });
  });

  test('with no hunk header: an update is one hunk; a file added or deleted whole is its lines', () => {
    expect(diffCounts('-a\n+b\n c')).toEqual({ added: 1, removed: 1 });
    expect(diffCounts('one\n-two\n+three\n', 'add')).toEqual({ added: 3, removed: 0 });
    expect(diffCounts('one\ntwo', 'delete')).toEqual({ added: 0, removed: 2 });
    expect(diffCounts('', 'add')).toEqual({ added: 0, removed: 0 });
    expect(diffCounts(acpDiff('', 'x\ny'), 'add')).toEqual({ added: 2, removed: 0 });
  });

  test('a hunk too long to diff is counted by its marks', () => {
    const big = ['@@ -1,5001 +1,5001 @@', ...lines(5001).map((l) => `-${l}`), ...lines(5001).map((l) => `+${l}`)].join('\n');
    expect(diffCounts(big)).toEqual({ added: 5001, removed: 5001 });
    const many = ['@@ -1,2001 +1,2001 @@', ...lines(2001, 'a').map((l) => `-${l}`), ...lines(2001, 'b').map((l) => `+${l}`)].join('\n');
    expect(diffCounts(many)).toEqual({ added: 2001, removed: 2001 });
  });
});

describe('splitDiff', () => {
  test("git's form: each file, how it changed, and its hunks", () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@',
      '-old',
      '+new',
      ' same',
      'diff --git a/new.txt b/new.txt',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1 @@',
      '+hello',
      'diff --git a/gone.txt b/gone.txt',
      'deleted file mode 100644',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bye',
      '',
    ].join('\n');
    expect(splitDiff(diff)).toEqual([
      { path: 'src/a.ts', change: 'update', movedTo: null, diff: '@@ -1,2 +1,2 @@\n-old\n+new\n same' },
      { path: 'new.txt', change: 'add', movedTo: null, diff: '@@ -0,0 +1 @@\n+hello' },
      { path: 'gone.txt', change: 'delete', movedTo: null, diff: '@@ -1 +0,0 @@\n-bye' },
    ]);
  });

  test('a removed line that reads like a header stays in its hunk', () => {
    const diff = [
      'diff --git a/x.md b/x.md', '--- a/x.md', '+++ b/x.md', '@@ -1,3 +1,2 @@', '--- a/y', '+++ b/y', ' keep', '-gone',
      'diff --git a/z b/z', '--- a/z', '+++ b/z', '@@ -1 +1 @@', '-p', '+q',
    ].join('\n');
    const files = splitDiff(diff);
    expect(files.map((f) => f.path)).toEqual(['x.md', 'z']);
    expect(files[0]?.diff).toBe('@@ -1,3 +1,2 @@\n--- a/y\n+++ b/y\n keep\n-gone');
    expect(diffCounts(files[0]?.diff ?? '')).toEqual({ added: 1, removed: 2 });
    // Not git's form: the same.
    expect(splitDiff(['--- x.md', '+++ x.md', '@@ -1,2 +1 @@', '--- y', ' keep', '--- z', '+++ z', '@@ -1 +1 @@', '-p', '+q'].join('\n')).map((f) => f.path)).toEqual(['x.md', 'z']);
  });

  test("a hunk whose counts say more than it has ends at the next file's line", () => {
    const diff = ['diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1,5 +1,5 @@', '-x', '+y', 'diff --git a/b b/b', '--- a/b', '+++ b/b', '@@ -1 +1 @@', '-p', '+q'].join('\n');
    expect(splitDiff(diff).map((f) => [f.path, f.diff])).toEqual([['a', '@@ -1,5 +1,5 @@\n-x\n+y'], ['b', '@@ -1 +1 @@\n-p\n+q']]);
  });

  test("git's quoted names, and a line's \"\\r\" kept", () => {
    const diff = ['diff --git "a/\\303\\274ber.txt" "b/\\303\\274ber.txt"', '--- "a/\\303\\274ber.txt"', '+++ "b/\\303\\274ber.txt"', '@@ -1 +1 @@', '-a\r', '+a'].join('\n');
    expect(splitDiff(diff)).toEqual([{ path: '\u00fcber.txt', change: 'update', movedTo: null, diff: '@@ -1 +1 @@\n-a\r\n+a' }]);
    expect(splitDiff(['diff --git a/x b/y', 'rename from "s p\\"q"', 'rename to "t\\tq"'].join('\n'))[0]).toMatchObject({ path: 's p"q', movedTo: 't\tq' });
  });

  test('renamed, absolute, plain and binary', () => {
    const renamed = ['diff --git a/old.ts b/new.ts', 'similarity index 90%', 'rename from old.ts', 'rename to new.ts', '--- a/old.ts', '+++ b/new.ts', '@@ -1 +1 @@', '-a', '+b'].join('\n');
    expect(splitDiff(renamed)).toEqual([{ path: 'old.ts', change: 'update', movedTo: 'new.ts', diff: '@@ -1 +1 @@\n-a\n+b' }]);
    expect(splitDiff(['diff --git a/old.ts b/new.ts', 'similarity index 100%', 'rename from old.ts', 'rename to new.ts'].join('\n')))
      .toEqual([{ path: 'old.ts', change: 'update', movedTo: 'new.ts', diff: '' }]);
    // Outside a repository Codex names a file by its whole path.
    expect(splitDiff(['diff --git a//tmp/x b//tmp/x', '--- a//tmp/x', '+++ b//tmp/x', '@@ -1 +1 @@', '-a', '+b'].join('\n'))[0]?.path).toBe('/tmp/x');
    // Not git's: the names as they are, a date after a tab left out.
    expect(splitDiff(['--- a/x.ts\t2026-01-01', '+++ b/x.ts\t2026-01-02', '@@ -1 +1 @@', '-a', '+b'].join('\n'))).toEqual([
      { path: 'a/x.ts', change: 'update', movedTo: 'b/x.ts', diff: '@@ -1 +1 @@\n-a\n+b' },
    ]);
    expect(splitDiff(['diff --git a/i.png b/i.png', 'index 1..2 100644', 'Binary files a/i.png and b/i.png differ'].join('\n')))
      .toEqual([{ path: 'i.png', change: 'update', movedTo: null, diff: '' }]);
    expect(splitDiff('')).toEqual([]);
    expect(splitDiff('nothing here\n')).toEqual([]);
  });
});

describe('turnChanges', () => {
  test('none while the turn runs, or when it changed nothing', () => {
    expect(turnChanges(turn(started('u'), edit('u', 'f', [change('/p/a.ts', '-a\n+b')])))).toBeNull();
    expect(turnChanges(turn(started('u'), ended('u')))).toBeNull();
  });

  test('its file changes by path: a file changed twice is one, its counts summed', () => {
    const t = turn(
      started('u'),
      edit('u', 'f1', [change('/p/a.ts', '-a\n+b'), change('/p/new.ts', 'x\ny', 'add')]),
      edit('u', 'f2', [change('/p/a.ts', '-c\n+d\n+e')]),
      edit('u', 'f3', [change('/p/skipped.ts', '-a\n+b')], 'declined'),
      edit('u', 'f4', [change('/p/failed.ts', '-a\n+b')], 'failed'),
      ended('u'),
    );
    const c = turnChanges(t);
    expect(c?.files.map((f) => [f.path, f.change, f.added, f.removed, f.diffs.length])).toEqual([
      ['/p/a.ts', 'update', 3, 2, 2],
      ['/p/new.ts', 'add', 2, 0, 1],
    ]);
    expect(c === null ? null : changesLine(c)).toBe('2 files changed +5 −2');
  });

  test('deleted last, it is gone; made again, it is there; moved, where it went last', () => {
    const gone = turnChanges(turn(started('u'), edit('u', 'f1', [change('/p/a', '-a\n+b')]), edit('u', 'f2', [change('/p/a', 'b', 'delete')]), ended('u')));
    expect(gone?.files[0]?.change).toBe('delete');
    const back = turnChanges(turn(started('u'), edit('u', 'f1', [change('/p/a', 'b', 'delete')]), edit('u', 'f2', [change('/p/a', 'c', 'add')]), ended('u')));
    expect(back?.files[0]?.change).toBe('update');
    const moved = turnChanges(turn(started('u'), edit('u', 'f1', [change('/p/a', '-a\n+b', 'update', '/p/b')]), edit('u', 'f2', [change('/p/a', '-b\n+c', 'update', '/p/c')]), ended('u')));
    expect(moved?.files[0]?.movedTo).toBe('/p/c');
  });

  test("Codex's turn diff in place of its file changes, its paths named as those name them", () => {
    const t = turn(
      started('u'),
      edit('u', 'f1', [change('/repo/src/a.ts', '-a\n+b')]),
      edit('u', 'f2', [change('/repo/src/a.ts', '-b\n+c')]),
      whole('u', [change('src/a.ts', '@@ -1 +1 @@\n-a\n+c'), change('docs/b.md', '@@ -0,0 +1 @@\n+b', 'add'), change('x', '@@ -1 +1 @@\n-x\n+y', 'update', 'src/y')]),
      ended('u'),
    );
    // All in the repository the file changes say: those they don't name too.
    expect(turnChanges(t)?.files.map((f) => [f.path, f.movedTo, f.added, f.removed, f.diffs])).toEqual([
      ['/repo/src/a.ts', null, 1, 1, ['@@ -1 +1 @@\n-a\n+c']],
      ['/repo/docs/b.md', null, 1, 0, ['@@ -0,0 +1 @@\n+b']],
      ['/repo/x', '/repo/src/y', 1, 1, ['@@ -1 +1 @@\n-x\n+y']],
    ]);
    // With no file changes to say where it is, a path stays as Codex says it: a link takes it in the tab's folder.
    const alone = turn(started('u'), whole('u', [change('docs/b.md', '@@ -0,0 +1 @@\n+b', 'add')]), ended('u'));
    expect(turnChanges(alone)?.files.map((f) => f.path)).toEqual(['docs/b.md']);
    // An empty turn diff (all it did undone) is no reason to drop what its file changes say.
    const undone = turn(started('u'), edit('u', 'f1', [change('/p/a', '-a\n+b')]), whole('u', []), ended('u'));
    expect(turnChanges(undone)?.files.length).toBe(1);
  });

  test('files of one name in two folders stay two, whichever the file changes name first', () => {
    const t = turn(
      started('u'),
      edit('u', 'f1', [change('/repo/sub/index.ts', '-a\n+b')]),
      edit('u', 'f2', [change('/repo/index.ts', '-c\n+d')]),
      whole('u', [change('index.ts', '@@ -1 +1 @@\n-c\n+d'), change('sub/index.ts', '@@ -1 +1 @@\n-a\n+b')]),
      ended('u'),
    );
    expect(turnChanges(t)?.files.map((f) => [f.path, f.diffs[0]])).toEqual([
      ['/repo/index.ts', '@@ -1 +1 @@\n-c\n+d'],
      ['/repo/sub/index.ts', '@@ -1 +1 @@\n-a\n+b'],
    ]);
    // Renamed: where it went is in the repository too, though the file changes name it only as moved.
    const moved = turn(started('u'), edit('u', 'f1', [change('/repo/a.ts', '', 'update', '/repo/lib/b.ts')]), whole('u', [change('a.ts', '', 'update', 'lib/b.ts')]), ended('u'));
    expect(turnChanges(moved)?.files.map((f) => [f.path, f.movedTo])).toEqual([['/repo/a.ts', '/repo/lib/b.ts']]);
    // Two of the turn diff's paths the same once whole: one file.
    const twice = turn(started('u'), edit('u', 'f1', [change('/repo/a.ts', '-a\n+b')]), whole('u', [change('a.ts', '@@ -1 +1 @@\n-a\n+b'), change('/repo/a.ts', '@@ -2 +2 @@\n-c\n+d')]), ended('u'));
    expect(turnChanges(twice)?.files.map((f) => [f.path, f.added, f.diffs.length])).toEqual([['/repo/a.ts', 2, 2]]);
  });

  test("what was left out for size is said; a turn's line diffs stop at their work, then count marks", () => {
    const big = turn(started('u'), edit('u', 'f', [change('/p/a', '-a\n+b')]), ended('u'));
    expect(turnChanges(big)?.cut).toBe(0);
    // Each hunk 1,000 lines out and 1,000 in, none the same: past the work, marks, and quickly.
    const hunk = ['@@ -1,1000 +1,1000 @@', ...lines(1000, 'a').map((l) => `-${l}`), ...lines(1000, 'b').map((l) => `+${l}`)].join('\n');
    const many = turn(started('u'), edit('u', 'f', Array.from({ length: 200 }, (_, i) => change(`/p/${String(i)}`, hunk))), ended('u'));
    const at = performance.now();
    expect(turnChanges(many)?.added).toBe(200_000);
    expect(performance.now() - at).toBeLessThan(2000);
    expect(turnWork).toBeGreaterThan(0);
  });

  test('a stopped turn, or one cut off, shows what it changed too', () => {
    const t = applyEvents(emptyConversation, [started('u'), edit('u', 'f', [change('/p/a', '-a\n+b')]), { kind: 'turnEnded', turnId: 'u', state: 'interrupted', error: null }]).turns.at(-1);
    expect(t === undefined ? null : turnChanges(t)?.added).toBe(1);
    const cut = applyEvents(emptyConversation, [started('u'), edit('u', 'f', [change('/p/a', '-a\n+b')]), { kind: 'dropped' }]).turns.at(-1);
    expect(cut === undefined ? null : turnChanges(cut)?.added).toBe(1);
  });

  test('one file, one changed line', () => {
    expect(changesLine({ files: [{ path: 'a', change: 'update', movedTo: null, diffs: [], added: 0, removed: 1 }], added: 0, removed: 1, cut: 0 })).toBe('1 file changed +0 −1');
  });
});
