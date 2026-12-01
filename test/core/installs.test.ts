import { describe, expect, test } from 'vitest';
import { commandResult } from '../../src/core/command-result';
import { agents, cantDownloadStatus, releaseBase } from '../../src/core/host-setup';
import * as I from '../../src/core/installs';
import * as L from '../../src/core/logs';

const ran = (status: number | null, stdout = '', stderr = '') => commandResult({ status, stdout, stderr });

describe('the relay', () => {
  test("the release's files and the folder they are kept in", () => {
    expect(I.relayFileNames('x86_64-unknown-linux-musl')).toEqual({
      archive: 'zellij-x86_64-unknown-linux-musl.tar.gz', sum: 'zellij-x86_64-unknown-linux-musl.sha256sum',
    });
    expect(I.relayFolder('/u/Library/Caches/ZellijManager')).toBe('/u/Library/Caches/ZellijManager/zellij-0.46.1');
  });
  test.each([
    [`${'A'.repeat(64)}  zellij\n`, 'a'.repeat(64)],
    [`  ${'0f'.repeat(32)}\n`, '0f'.repeat(32)],
    ['abc  zellij\n', null],
    ['', null],
    [`${'g'.repeat(64)} zellij`, null],
  ])('a .sha256sum file: %j', (text, want) => { expect(I.releaseSum(text)).toBe(want); });
});

describe('installing zellij', () => {
  const done = ran(0, 'Checksum matches the release\nzellij 0.46.1\ninstalled=/h/.local/bin/zellij\n');
  test('the host got it itself', () => { expect(I.afterHostInstall(done, 'Linux x86_64', 'srv')).toEqual({ kind: 'installed' }); });
  test("the host can't download it: this Mac brings its build", () => {
    expect(I.afterHostInstall(ran(cantDownloadStatus, '', "This host couldn't download x\n"), 'Linux aarch64', 'srv'))
      .toEqual({ kind: 'relay', build: 'aarch64-unknown-linux-musl' });
  });
  test('no build for the system: failed, and trying again won\'t help', () => {
    expect(I.afterHostInstall(ran(9, '', 'zellij has no ready-made build for Linux riscv64.\n'), 'Linux riscv64', 'srv')).toEqual({
      kind: 'failed', canRetry: false, message: "Couldn't install zellij on srv: zellij has no ready-made build for Linux riscv64.",
    });
  });
  test('a failed check is not brought from the Mac', () => {
    expect(I.afterHostInstall(ran(6, '', "zellij doesn't match the release's checksum.\n"), 'Linux x86_64', 'srv')).toMatchObject({ kind: 'failed', canRetry: true });
  });
  test("exit 0 without `installed=` isn't an install", () => {
    expect(I.afterRelayInstall(ran(0, 'something\n'), 'srv')).toMatchObject({ kind: 'failed' });
    expect(I.afterRelayInstall(done, 'srv')).toEqual({ kind: 'installed' });
  });
  test('neither the host nor this Mac could get it: where to put the files by hand', () => {
    const out = I.relayUnavailable('srv', ran(7, '', "This host couldn't download it\n"), 'GitHub answered 404 for zellij-x.sha256sum',
      'x86_64-unknown-linux-musl', '~/Library/Caches/ZellijManager/zellij-0.46.1');
    expect(out).toEqual({
      kind: 'failed', canRetry: true,
      message: "srv can't download zellij (This host couldn't download it), and neither can this Mac: GitHub answered 404 for zellij-x.sha256sum.\n\n"
        + `To install it anyway, put zellij-x86_64-unknown-linux-musl.tar.gz and zellij-x86_64-unknown-linux-musl.sha256sum from ${releaseBase} `
        + 'in ~/Library/Caches/ZellijManager/zellij-0.46.1 on this Mac, then try again.',
    });
  });
  test.each([['zellij 0.43.1', true], ['zellij 0.46.0', true], ['zellij 0.46.1', false], ['zellij 0.47.0', false], ['zellij 1.0.0', false], ['', false]])(
    'outdated: %s', (v, want) => { expect(I.zellijOutdated(v)).toBe(want); });
});

describe('installing an agent', () => {
  const claude = agents[0];
  if (claude === undefined) throw new Error('no agents');
  const log = '~/Library/Logs/ZellijManager/install.log';
  test('found by the shell', () => {
    expect(I.agentInstalled(claude, 'srv', ran(0), { kind: 'onPath' }, '/h', log)).toBe('Claude Code is installed on srv. Session ▸ New Agent Tab starts it.');
  });
  test('installed off the PATH', () => {
    expect(I.agentInstalled(claude, 'srv', ran(0), { kind: 'offPath', path: '/h/.local/bin/claude' }, '/h', log))
      .toBe("Claude Code is installed on srv (~/.local/bin/claude), but its shell doesn't find it: that folder isn't on its PATH. Copy Shell Setup Prompt has an agent fix that.");
  });
  test('not where installers put it', () => {
    expect(I.agentInstalled(claude, 'srv', ran(0), { kind: 'missing' }, '/h', log)).toBe(`The Claude Code installer finished, but claude isn't where it usually goes. Its output is in ${log}.`);
  });
  test('the installer failed', () => {
    expect(I.agentInstalled(claude, 'srv', ran(6, '', "Couldn't download https://claude.ai/install.sh\n"), undefined, '/h', log))
      .toBe(`Couldn't install Claude Code on srv: Couldn't download https://claude.ai/install.sh\n\nThe installer's output is in ${log}.`);
  });
});

describe('the logs', () => {
  const d = new Date('2026-11-29T12:34:56.789Z');
  test('whole seconds, as Swift writes them', () => { expect(L.isoSeconds(d)).toBe('2026-11-29T12:34:56Z'); });
  test('web.log keeps milliseconds', () => { expect(L.webLogLine(d, '[nav] x')).toBe('2026-11-29T12:34:56.789Z [nav] x\n'); });
  test('commands.log', () => { expect(L.noteLine(d, 'srv: tessera sessions → 200')).toBe('2026-11-29T12:34:56Z srv: tessera sessions → 200\n'); });
  test("install.log: a header, the output, stderr when there's any", () => {
    expect(L.installEntry(d, 'srv', 'zellij 0.46.1', ran(7, 'Downloading\n', 'no internet\n')))
      .toBe('==== 2026-11-29T12:34:56Z zellij 0.46.1 on srv: exit 7\nDownloading\n\n-- stderr --\nno internet\n\n');
    expect(L.installEntry(d, 'srv', 'Codex', ran(0, 'ok\n'))).toBe('==== 2026-11-29T12:34:56Z Codex on srv: exit 0\nok\n\n');
    expect(L.installEntry(d, 'srv', 'Codex', commandResult({ status: null, timedOut: true }))).toBe('==== 2026-11-29T12:34:56Z Codex on srv: exit -1\n\n');
  });
  test('the files', () => { expect(L.logFile('/u/Library/Logs/ZellijManager', 'install')).toBe('/u/Library/Logs/ZellijManager/install.log'); });
});
