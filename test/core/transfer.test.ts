import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { standardizingPath } from '../../src/core/ns-path';
import * as T from '../../src/core/transfer';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import { shSyntaxError } from './sh-syntax';

const text = (b: Uint8Array | undefined) => (b ? utf8Decode(b) : null);

describe('the shell channel', () => {
  test('the parser waits for a whole answer, then gives them in order, split anywhere', () => {
    const p = new T.ChannelParser();
    const a = p.feed(utf8Encode('motd line\nZMREADY\nZMR 0 3 0\nab'));
    const b = p.feed(utf8Encode('cZMR 2 0 4\nerr!ZMR 0 0 0\n'));
    expect(a.length).toBe(0);
    expect(b.map((x) => x.status)).toEqual([0, 2, 0]);
    expect(text(b[0]?.out)).toBe('abc');
    expect(text(b[1]?.err)).toBe('err!');
  });
  test('nothing before the ready line counts', () => {
    const p = new T.ChannelParser();
    expect(p.feed(utf8Encode('ZMR 0 0 0\n'))).toEqual([]);
    expect(p.isReady).toBe(false);
  });
  test('a request is the script in base64 on one line', () => {
    expect(text(T.channelRequest("printf 'é'\n"))).toBe('cHJpbnRmICfDqScK\n');
  });

  const loopTmp = mkdtempSync(join(tmpdir(), 'zm-loop-'));
  afterAll(() => { rmSync(loopTmp, { recursive: true, force: true }); });
  const leftovers = () => readdirSync(loopTmp).filter((f) => f.startsWith('zm-chan.'));
  // Listens for the end from the start: the loop may be gone before the test asks.
  const startLoop = () => {
    const sh = spawn('/bin/sh', ['-c', T.channelLoop], { env: { ...process.env, TMPDIR: loopTmp } });
    const ended = new Promise<number | null>((r) => { sh.on('close', r); });
    return Object.assign(sh, { ended });
  };

  test('the loop under sh answers every request exactly, and cleans up at end of input', async () => {
    const sh = startLoop();
    const scripts = [
      "printf 'a\\000b'",
      'echo oops >&2; exit 3',
      'true',
      '(sleep 0.3; echo late) & echo started',
      'sleep 0.5; echo next',
      "head -c 200000 /dev/zero | tr '\\000' x",
    ];
    for (const s of scripts) sh.stdin.write(T.channelRequest(s));
    const parser = new T.ChannelParser();
    const answers: T.ChannelAnswer[] = [];
    await new Promise<void>((resolve) => {
      sh.stdout.on('data', (d: Buffer) => {
        answers.push(...parser.feed(new Uint8Array(d)));
        if (answers.length >= scripts.length) resolve();
      });
      void sh.ended.then(() => { resolve(); });
    });
    sh.stdin.end();
    expect(await sh.ended).toBe(0);
    expect(answers.length).toBe(scripts.length);
    expect([...answers[0]?.out ?? []]).toEqual([0x61, 0, 0x62]);
    expect(answers[1]?.status).toBe(3);
    expect(text(answers[1]?.err)).toBe('oops\n');
    expect((answers[2]?.out.length ?? -1) + (answers[2]?.err.length ?? -1)).toBe(0);
    expect(text(answers[4]?.out)).toBe('next\n');   // the background job's late output stays out
    expect(answers[5]?.out.length).toBe(200000);
    expect(leftovers()).toEqual([]);
  });

  test('the loop cleans up when the app closes the channel mid-request', async () => {
    const sh = startLoop();
    await new Promise<void>((r) => { sh.stdout.once('data', () => { r(); }); });   // ZMREADY
    sh.stdin.write(T.channelRequest('sleep 0.3; echo done'));
    sh.stdout.destroy();
    await new Promise((r) => setTimeout(r, 600));
    sh.stdin.end();
    expect(await sh.ended).toBe(1);
    expect(leftovers()).toEqual([]);
  });
});

describe('placing pasted items', () => {
  const root = mkdtempSync(join(tmpdir(), 'zm-place-'));
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });
  const src = join(root, 'src'), stage = join(root, 'stage'), dest = join(root, 'dest'), home = join(root, 'home');
  for (const d of [join(src, 'folder/inner'), join(stage, '0'), join(stage, '1'), join(stage, '2'), dest, home]) mkdirSync(d, { recursive: true });
  writeFileSync(join(src, 'notes.md'), 'new');
  writeFileSync(join(src, 'folder/inner/x.txt'), 'x');
  writeFileSync(join(dest, 'notes.md'), 'old');
  writeFileSync(join(stage, '2/my shot.png'), 'img');
  symlinkSync(join(src, 'notes.md'), join(stage, '0/notes.md'));
  symlinkSync(join(src, 'folder'), join(stage, '1/folder'));

  // The app sends items as a tar stream of "0/NAME", "1/NAME", …, links followed.
  const place = (where: T.Place, env: Record<string, string> = {}) => {
    const tar = spawnSync('/usr/bin/tar', ['-c', '-f', '-', '-H', '--no-mac-metadata', '--no-xattrs', '-C', stage, '0/notes.md', '1/folder', '2/my shot.png'],
      { env: { COPYFILE_DISABLE: '1' } });
    const sh = spawnSync('/bin/sh', ['-c', T.placeScript(where)], { input: tar.stdout, env: { ...process.env, ...env } });
    return { status: sh.status, paths: sh.stdout.toString().split('\n').filter((l) => l !== '') };
  };

  test('into a folder: a taken name gets -2, nothing is overwritten, folders arrive whole', () => {
    const { status, paths } = place({ kind: 'folder', path: dest });
    expect(status).toBe(0);
    expect(paths.map((p) => basename(p))).toEqual(['notes-2.md', 'folder', 'my shot.png']);
    expect(readFileSync(join(dest, 'notes.md'), 'utf8')).toBe('old');
    expect(readFileSync(join(dest, 'notes-2.md'), 'utf8')).toBe('new');
    expect(existsSync(join(dest, 'folder/inner/x.txt'))).toBe(true);
    expect(readdirSync(dest).filter((f) => f.startsWith('.tessera'))).toEqual([]);
  });
  test('into a temporary folder under ~/.cache/tessera/paste', () => {
    const { status, paths } = place({ kind: 'temporary' }, { HOME: home });
    expect(status).toBe(0);
    expect(paths.length === 3 && paths.every((p) => p.startsWith(`${home}/.cache/tessera/paste/`))).toBe(true);
  });
  test.each([
    ['folder', T.placeScript({ kind: 'folder', path: "/a b/it's" })],
    ['temporary', T.placeScript({ kind: 'temporary' })],
    ['loop', T.channelLoop],
    ['tar', T.tarScript('/a/b c')],
    ['focused pane', T.focusedPaneScript('/z z', "it's")],
  ])('the %s script parses as sh and dash', (_l, s) => { expect(shSyntaxError(s)).toBeNull(); });
});

describe('names and typed paths', () => {
  test('free name, Finder style', () => { expect(T.freeName('a.png', (n) => ['a.png', 'a 2.png'].includes(n))).toBe('a 3.png'); });
  test('a dot file keeps its name whole', () => { expect(T.freeName('.env', (n) => n === '.env')).toBe('.env 2'); });
  test('no extension', () => { expect(T.freeName('README', (n) => n === 'README')).toBe('README 2'); });
  test('typed paths escaped', () => { expect(T.typedPaths(['/tmp/my shot (1).png', 'a&b'])).toBe('/tmp/my\\ shot\\ \\(1\\).png a\\&b '); });
  test('a leading tilde escaped', () => { expect(T.escapedPath('~/x')).toBe('\\~/x'); });
  test.each([
    ['.', '.'], ['./.', '.'], ['./', '.'], ['./a', 'a'], ['a/.', 'a'], ['a/./b', 'a/b'], ['.//a', 'a'], ['..', '..'],
    ['../a', '../a'], ['a/..', 'a/..'], ['/.', '/.'], ['/./', '/.'], ['x//', 'x'], ['/a/.', '/a'], ['./..', '..'],
    ['/..', '/'], ['/../a', '/a'], ['//', '/'], ['/a/b/../..', '/'], ['/nonexist/x/..', '/nonexist'],
  ])('standardizing %j as NSString does: %j', (path, want) => { expect(standardizingPath(path)).toBe(want); });
});

describe('the focused pane', () => {
  const pane = (id: number, x: number, running: string | null, cwd = '/w', local = true, title = 'zsh') => JSON.stringify({
    id, is_plugin: false, is_focused: true, title, terminal_command: null,
    pane_content_x: x, pane_content_y: 1, pane_content_columns: 40, pane_content_rows: 20,
    tab_id: 0, tab_position: 0, tab_name: 't', pane_cwd: cwd,
    command_state: { phase: 'Running', running: running === null ? null : { command: { text: running, source: 'Process' } }, cwd: { path: cwd, is_local: local } },
  });
  const panes = `[${[pane(1, 0, null), pane(2, 40, 'vim notes.md'), pane(3, 80, 'claude', '/w', true, '✳ Fix rows'),
    pane(4, 120, 'ssh other', '/remote', false)].join(',')}]`;
  const clients1 = 'CLIENT_ID  ZELLIJ_PANE_ID RUNNING_COMMAND\n7  terminal_1  zsh\n';
  const focus = (clients: string, cursor: { x: number; y: number } | null = null) => T.parseFocusedPane(`${clients}\u001e\n${panes}`, 's', cursor);
  const on = (id: number) => clients1.replace('terminal_1', `terminal_${String(id)}`);

  test('one client: its pane, a shell', () => { expect(focus(clients1)).toEqual({ id: 1, kind: 'shell', cwd: '/w', command: null }); });
  test('a shell: paste into its folder', () => { expect(T.placeFor(focus(clients1))).toEqual({ kind: 'folder', path: '/w' }); });
  test('vim: a program', () => { expect(focus(on(2))?.kind).toBe('program'); });
  test('claude: an agent', () => { expect(focus(on(3))?.kind).toBe('agent'); });
  test('an agent: temporary copies', () => { expect(T.placeFor(focus(on(3)))).toEqual({ kind: 'temporary' }); });
  test('ssh to elsewhere: a program whose folder isn\'t here', () => { expect(focus(on(4))).toMatchObject({ kind: 'program', cwd: null }); });
  const clients2 = `${clients1}8  terminal_2  vim\n`;
  test('two clients: the one whose pane holds the cursor', () => { expect(focus(clients2, { x: 45, y: 5 })?.id).toBe(2); });
  test('two clients, no cursor: can\'t tell', () => { expect(focus(clients2)).toBeNull(); });
  test('an unknown pane: temporary copies', () => { expect(T.placeFor(null)).toEqual({ kind: 'temporary' }); });
});

describe('sizes', () => {
  test.each([['12\t/h/x\n', 12 * 1024], ['0 /h/x', 0], ['', null], ['du: cannot access\n', null]])('du -sk %j', (out, want) => {
    expect(T.sizeInBytes(out)).toBe(want);
  });
});
