// One suite for a host's files and transfers, run against This Mac (test:host) and the Docker
// hosts (check:hosts): reading for the viewer, what an HTML page may load, the paths on screen,
// and sending and fetching files.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { Host } from '../../src/host/host';
import { TransferJob } from '../../src/host/transfers';
import { isState } from './host-kit';
import type { Place } from './sessions-suite';

const setup = `mkdir -p "$HOME/zm-files/sub" "$HOME/zm-files/.git" "$HOME/outside" && cd "$HOME/zm-files" &&
printf 'hello world\\n' > a.txt && printf '# Notes\\n' > notes.md && printf 'in\\n' > sub/inner.txt &&
printf 'secret\\n' > .env && printf 'x' > .git/config && ln -sf /etc/hosts out && ln -sf sub/inner.txt in-link &&
printf 'no\\n' > "$HOME/outside/o.txt"`;

const text = (b: Uint8Array | null) => (b === null ? null : new TextDecoder().decode(b));

export function filesSuite(label: string, open: () => Promise<Place>, o: { overSSH: boolean }): void {
  describe(label, () => {
    let p: Place, h: Host, home: string, root: string;
    const session = nameForDisplayPath('~/zm-files');
    // This Mac's side of the transfers.
    const mac = mkdtempSync('/tmp/zmW.');
    beforeAll(async () => {
      p = await open();
      h = p.kit.host;
      h.connect();
      await p.kit.until(() => isState(h, 'ready'), 60_000);
      expect(p.sh(setup).ok).toBe(true);
      home = h.home;
      root = `${home}/zm-files`;
    });
    afterAll(async () => {
      p.sh(`zellij kill-session ${session}; zellij delete-session --force ${session}`);
      await p.stop();
      rmSync(mac, { recursive: true, force: true });
    });

    test('a file and a folder: what they are, the start of a file, and a folder list', async () => {
      expect(await h.fileInfo(`${root}/a.txt`)).toEqual({ isDirectory: false, size: 12, stamp: expect.stringMatching(/^12 \d+$/) as unknown });
      expect(await h.fileInfo(`${root}/sub`)).toEqual({ isDirectory: true, size: 0, stamp: '' });
      expect(await h.fileInfo(`${root}/nope`)).toBeNull();
      expect(text(await h.readFile(`${root}/a.txt`, 5))).toBe('hello');
      expect(await h.readFile(`${root}/nope`, 5)).toBeNull();
      const list = await h.listFolder(root);
      expect(list?.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
        { name: '.env', isDirectory: false }, { name: '.git', isDirectory: true }, { name: 'a.txt', isDirectory: false },
        { name: 'in-link', isDirectory: false }, { name: 'notes.md', isDirectory: false }, { name: 'out', isDirectory: false },
        { name: 'sub', isDirectory: true },
      ]);
      expect(await h.listFolder(`${root}/nope`)).toBeNull();
      expect(await h.diskSize(root)).toBeGreaterThan(0);
    });

    test('lines of a file, for a hover preview', async () => {
      expect(text(await h.readLines(`${root}/a.txt`, [1, 14]))).toBe('hello world\n');
      expect(text(await h.readLines(`${root}/a.txt`, [2, 15]))).toBe('');
    });

    test('what an HTML page may load: inside its folder once links are followed, and nothing hidden', async () => {
      expect(text(await h.readFileWithin(`${root}/sub/inner.txt`, 100, root))).toBe('in\n');
      expect(text(await h.readFileWithin(`${root}/in-link`, 100, root))).toBe('in\n');
      expect(await h.readFileWithin(`${root}/out`, 100, root)).toBeNull();
      expect(await h.readFileWithin(`${root}/.env`, 100, root)).toBeNull();
      expect(await h.readFileWithin(`${root}/.git/config`, 100, root)).toBeNull();
      expect(await h.readFileWithin(`${root}/../outside/o.txt`, 100, root)).toBeNull();
    });

    test("the words on screen that are paths: in the session's folder, under ~, and absolute; OSC 8 links to files", async () => {
      expect(await h.startSession('~/zm-files')).toBeNull();
      const rows = [{ row: 3, tokens: [
        { text: 'a.txt:3', column: 0 }, { text: 'sub', column: 10 }, { text: 'nope.txt', column: 20 },
        { text: '~/outside/o.txt', column: 30 }, { text: '/etc/hosts', column: 50 },
        // Links name their file as a URI, escaped; a web link is no file.
        { text: `file://${encodeURI(root)}/%61.txt`, column: 60, fileLink: true },
        { text: 'https://example.test/a.txt', column: 70, fileLink: true },
      ] }];
      expect(await h.resolvePaths(session, rows)).toEqual([
        { row: 3, index: 0, path: `${root}/a.txt`, dir: false, display: '~/zm-files/a.txt', line: 3 },
        { row: 3, index: 1, path: `${root}/sub`, dir: true, display: '~/zm-files/sub' },
        { row: 3, index: 3, path: `${home}/outside/o.txt`, dir: false, display: '~/outside/o.txt' },
        { row: 3, index: 4, path: '/etc/hosts', dir: false, display: '/etc/hosts' },
        { row: 3, index: 5, path: `${root}/a.txt`, dir: false, display: '~/zm-files/a.txt' },
      ]);
    });

    // The Mac packs with macOS's own tar (bsdtar: -H, --no-mac-metadata). CI's Docker hosts run on
    // Linux, whose GNU tar has neither, so there it is checked only on a Mac.
    test.skipIf(process.platform !== 'darwin')('sending files, a folder and bytes into a folder, a taken name, then to the temporary place', async () => {
      mkdirSync(join(mac, 'dir'));
      writeFileSync(join(mac, 'report.txt'), 'report');
      writeFileSync(join(mac, 'dir/x.txt'), 'x');
      const seen: number[] = [];
      const items = [
        { kind: 'file' as const, path: join(mac, 'report.txt') }, { kind: 'file' as const, path: join(mac, 'dir') },
        { kind: 'data' as const, data: new TextEncoder().encode('png'), name: 'shot.png' },
      ];
      const drop = `${home}/zm-drop`;
      expect(await h.sendFiles(items, { kind: 'folder', path: drop }, new TransferJob(), (n) => seen.push(n)))
        .toEqual({ ok: true, value: [`${drop}/report.txt`, `${drop}/dir`, `${drop}/shot.png`] });
      expect(seen.at(-1)).toBeGreaterThan(0);
      expect(p.sh('cat "$HOME/zm-drop/dir/x.txt" "$HOME/zm-drop/shot.png"').out).toBe('xpng');
      expect(await h.sendFiles(items.slice(0, 1), { kind: 'folder', path: drop }, new TransferJob(), () => undefined))
        .toEqual({ ok: true, value: [`${drop}/report-2.txt`] });
      const temp = await h.sendFiles(items.slice(0, 1), { kind: 'temporary' }, new TransferJob(), () => undefined);
      expect(temp.ok && temp.value.length === 1 && temp.value[0]?.startsWith(`${home}/.cache/tessera/paste/`)).toBe(true);
    });

    test('fetching a file and a folder back to this Mac', async () => {
      const file = join(mac, 'got-a.txt'), folder = join(mac, 'got-sub');
      expect(await h.fetchFile(`${root}/a.txt`, false, file, new TransferJob(), () => undefined)).toBeNull();
      expect(readFileSync(file, 'utf8')).toBe('hello world\n');
      expect(await h.fetchFile(`${root}/sub`, true, folder, new TransferJob(), () => undefined)).toBeNull();
      expect(readFileSync(join(folder, 'inner.txt'), 'utf8')).toBe('in\n');
      expect(await h.fetchFile(`${root}/a.txt`, false, file, new TransferJob(), () => undefined)).not.toBeNull();
    });

    if (o.overSSH) {
      test('a fetch cancelled midway: nothing is left here, and nothing keeps running there', async () => {
        const to = join(mac, 'zero');
        const job = new TransferJob();
        const r = await h.fetchFile('/dev/zero', false, to, job, (n) => { if (n > 1_000_000) job.cancel(); });
        expect(r).toBe('Cancelled');
        expect(existsSync(to)).toBe(false);
        await p.kit.until(() => p.sh("pgrep -f '/dev/[z]ero' || true").out === '', 10_000);
        expect((await h.run('echo still')).stdout).toBe('still\n');
      });
    }
  });
}
