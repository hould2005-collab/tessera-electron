import { describe, expect, test } from 'vitest';
import { shq } from '../../src/core/shell';
import { agentPollSupported, agentsDue, attachCommand, attachScript, clientCount, hiddenClientCommand } from '../../src/core/host-sessions';
import { shSyntaxError } from './sh-syntax';

const prelude = 'ZELLIJ_SOCKET_DIR=/tmp/zm-dev-$(id -u); export ZELLIJ_SOCKET_DIR\n';

describe("a host's sessions", () => {
  // 0.2 bug 5: the poll asked any zellij, and stopped for good after three answers it couldn't read.
  test.each([['zellij 0.46.1', true], ['zellij 0.47.0', true], ['zellij 1.0.0', true], ['zellij 0.45.0', false], ['', false]])(
    'the agent poll runs on %j: %s', (v, want) => { expect(agentPollSupported(v)).toBe(want); });

  test('sessions with an agent are asked every time, the others every 5th', () => {
    const has = (s: string) => s === 'b';
    expect(agentsDue(0, ['a', 'b'], has)).toEqual(['a', 'b']);
    expect(agentsDue(1, ['a', 'b'], has)).toEqual(['b']);
    expect(agentsDue(5, ['a'], has)).toEqual(['a']);
  });

  test.each([['CLIENT_ID ZELLIJ_PANE_ID RUNNING_COMMAND\n', 0], ['CLIENT_ID\n1 terminal_1 zsh\n2 terminal_3 vim\n', 2], ['', 0], ['\n\n', 0]])(
    'clients in %j: %i', (out, n) => { expect(clientCount(out)).toBe(n); });

  test("the hidden client's command: 0.2's, or through sh with the profile's socket folder", () => {
    expect(hiddenClientCommand('/u/zellij', "it's", '')).toBe("exec '/u/zellij' attach 'it'\\''s'");
    const c = hiddenClientCommand('/u/zellij', 'x', prelude);
    expect(c.startsWith('exec sh -c ')).toBe(true);
    expect(shSyntaxError(c)).toBeNull();
  });
});

describe('Open in Terminal', () => {
  const mac = { local: true, target: 'localhost', socketDir: null, prelude: '' };
  test.each([
    [{ ...mac, zellijPath: '/opt/homebrew/bin/zellij' }, "zellij attach 'a b'"],
    [{ ...mac, zellijPath: '' }, "zellij attach 'a b'"],
    [{ ...mac, zellijPath: '/Users/x/.local/bin/zellij' }, "'/Users/x/.local/bin/zellij' attach 'a b'"],
    [{ ...mac, zellijPath: '/opt/homebrew/bin/zellij', socketDir: '/tmp/zm dev' }, "ZELLIJ_SOCKET_DIR='/tmp/zm dev' zellij attach 'a b'"],
    [{ local: false, target: 'gpu', zellijPath: '/usr/bin/zellij', socketDir: null, prelude: '' }, `ssh -t 'gpu' ''\\''/usr/bin/zellij'\\'' attach '\\''a b'\\'''`],
  ])('%j', (place, want) => { expect(attachCommand(place, 'a b')).toBe(want); });

  test("an ssh host with the profile's socket folder runs it through sh", () => {
    const c = attachCommand({ local: false, target: 'gpu', zellijPath: '/z', socketDir: null, prelude }, 'a');
    expect(c.startsWith("ssh -t 'gpu' 'sh -c ")).toBe(true);
    expect(shSyntaxError(c)).toBeNull();
  });

  test("once connected, in the web server's environment, through sh", () => {
    const environment = "export ZELLIJ_SOCKET_DIR='/tmp/a b'\nunset TMPDIR\n";
    const local = attachCommand({ ...mac, zellijPath: '/opt/homebrew/bin/zellij', socketDir: '/tmp/zm dev', environment }, 'a b');
    expect(local).toBe(`sh -c ${shq(`${environment}exec zellij attach 'a b'`)}`);
    const remote = attachCommand({ local: false, target: 'gpu', zellijPath: '/z', socketDir: null, prelude, environment }, 'a');
    expect(remote).toBe(`ssh -t 'gpu' ${shq(`sh -c ${shq(`${environment}exec '/z' attach 'a'`)}`)}`);
    for (const c of [local, remote]) expect(shSyntaxError(c)).toBeNull();
  });

  test('the .command file', () => {
    const s = attachScript('~/x', 'gpu', "zellij attach 'x'");
    expect(s.startsWith('#!/bin/sh\nrm -f "$0"\n')).toBe(true);
    expect(s.endsWith("exec zellij attach 'x'\n")).toBe(true);
    expect(shSyntaxError(s)).toBeNull();
  });
});
