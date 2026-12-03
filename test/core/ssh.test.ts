import { describe, expect, test } from 'vitest';
import * as ssh from '../../src/core/ssh';

const user: ssh.SSHSetup = { target: 'server', controlPath: '/t/ZellijManager/ssh/1a2b3c4d', isolated: null };
const tests: ssh.SSHSetup = { ...user, isolated: { config: '/r/ssh/config', knownHosts: '/r/ssh/known', identity: '/r/ssh/key' } };
const opts = (args: string[]) => args.flatMap((a, i) => (args[i - 1] === '-o' ? [a] : []));

describe('ssh arguments', () => {
  const runs: ssh.SSHRun[] = [
    { kind: 'master' }, { kind: 'control', op: 'check' },
    { kind: 'forward', op: 'forward', direction: 'R', spec: '/h/s.sock:/m/s.sock' },
    { kind: 'script', script: 'echo hi' }, { kind: 'client', command: 'exec zellij attach x' }, { kind: 'once', script: 'true' },
  ];
  test.each(runs)('agent and X11 forwarding are off: $kind', (run) => {
    const o = opts(ssh.sshArgs(user, run));
    expect(o).toContain('ForwardAgent=no');
    expect(o).toContain('ForwardX11=no');
    expect(o).toContain('BatchMode=yes');
  });
  test('the master', () => {
    expect(ssh.sshArgs(user, { kind: 'master' }).slice(-9)).toEqual([
      '-S', '/t/ZellijManager/ssh/1a2b3c4d', '-N', '-M', '-o', 'ControlPersist=no', '-o', 'ExitOnForwardFailure=yes', 'server',
    ]);
  });
  test('a forward and its cancel go through the master', () => {
    expect(ssh.sshArgs(user, { kind: 'forward', op: 'cancel', direction: 'R', spec: '/h/s.sock:/m/s.sock' }).slice(-7))
      .toEqual(['-S', '/t/ZellijManager/ssh/1a2b3c4d', '-O', 'cancel', '-R', '/h/s.sock:/m/s.sock', 'server']);
  });
  test("a script: quoted for the host's shell, and never a master itself", () => {
    const a = ssh.sshArgs(user, { kind: 'script', script: "echo 'hi'" });
    expect(a.slice(-3)).toEqual(['-T', 'server', "sh -c 'echo '\\''hi'\\'''"]);
    expect(opts(a)).toContain('ControlMaster=no');
  });
  test.each<ssh.SSHRun>([{ kind: 'script', script: 'true' }, { kind: 'client', command: 'x' }])(
    'a run on the master never connects by itself, even when the master is gone or full: $kind', (run) => {
      expect(opts(ssh.sshArgs(user, run))).toEqual(expect.arrayContaining(['ControlMaster=no', 'ProxyCommand=/usr/bin/false']));
    });
  test('the master and Add Host\'s run do connect', () => {
    expect(opts(ssh.sshArgs(user, { kind: 'master' }))).not.toContain('ProxyCommand=/usr/bin/false');
    expect(opts(ssh.sshArgs(user, { kind: 'once', script: 'true' }))).not.toContain('ProxyCommand=/usr/bin/false');
  });
  test('the hidden client gets a tty', () => {
    expect(ssh.sshArgs(user, { kind: 'client', command: 'exec z attach x' }).slice(-3)).toEqual(['-tt', 'server', 'exec z attach x']);
  });
  test('once: no master', () => { expect(ssh.sshArgs(user, { kind: 'once', script: 'true' })).not.toContain('-S'); });
  test("the test profile never reads the user's ssh files", () => {
    for (const run of runs) {
      const a = ssh.sshArgs(tests, run);
      expect(a.slice(0, 2)).toEqual(['-F', '/r/ssh/config']);
      expect(opts(a)).toEqual(expect.arrayContaining(['UserKnownHostsFile=/r/ssh/known', 'IdentitiesOnly=yes', 'IdentityAgent=none']));
      expect(a[a.indexOf('-i') + 1]).toBe('/r/ssh/key');
    }
    expect(ssh.sshArgs(user, { kind: 'master' })).not.toContain('-F');
  });
  test("the isolation test's own agent stands in for none", () => {
    const i = tests.isolated;
    const a = opts(ssh.sshArgs({ ...tests, isolated: i === null ? null : { ...i, agent: '/r/agent.sock' } }, { kind: 'master' }));
    expect(a).toEqual(expect.arrayContaining(['IdentityAgent=/r/agent.sock', 'ForwardAgent=no']));
    expect(a).not.toContain('IdentityAgent=none');
  });
});

describe("explaining ssh's failures", () => {
  test.each([
    ['Host key verification failed.\n', 'The host key of server is not trusted yet. Run `ssh server` once in a terminal to accept it.'],
    ['zm@server: Permission denied (publickey).\n', 'server refused key-based login. This app signs in with your ssh keys or agent only.'],
    ['ssh: Could not resolve hostname server: nodename nor servname provided\n', 'Unknown host server. Use an alias from ~/.ssh/config or user@host.'],
    ['ssh: connect to host 10.0.0.1 port 22: Connection refused\n', 'Cannot reach server: ssh: connect to host 10.0.0.1 port 22: Connection refused'],
    ['', 'ssh could not connect to server.'],
    ['Warning: x\nsomething else\n', 'ssh: something else'],
  ])('%j', (log, want) => { expect(ssh.explainSSHFailure(log, 'server')).toBe(want); });

  test("a refused forward is in the master's stderr only (Alpine's sshd, step 0)", () => {
    expect(ssh.forwardRefused('channel 1: open failed: administratively prohibited: open failed\n')).toBe(true);
    expect(ssh.forwardRefused("Warning: Permanently added '[127.0.0.1]:32773' (ED25519) to the list of known hosts.\n")).toBe(false);
    expect(ssh.forwardRefusedMessage('server')).toContain('AllowTcpForwarding yes');
  });
});

describe("the host's zellij", () => {
  test.each([
    [{}, "zellij isn't installed on server."],
    [{ zellij: '/usr/bin/zellij', version: 'zellij 0.42.2', web: 'yes' }, 'zellij 0.42.2 on server is too old for the web client; it needs 0.43 or newer.'],
    [{ zellij: '/usr/bin/zellij', version: 'weird', web: 'yes' }, 'The zellij on server is too old for the web client; it needs 0.43 or newer.'],
    [{ zellij: '/usr/bin/zellij', version: 'zellij 0.46.1', web: 'no' }, 'The zellij on server was built without web server support.'],
    [{ zellij: '/usr/bin/zellij', version: 'zellij 0.46.1', web: 'yes' }, null],
    [{ zellij: '/usr/bin/zellij', version: 'zellij 1.0.0', web: 'yes' }, null],
  ])('%j', (kv, want) => { expect(ssh.zellijProblem(kv, 'server')).toBe(want); });
});

describe("the master's sessions", () => {
  test('ten in all, three channels and three watches at most; others wait', () => {
    const b = new ssh.SessionBudget();
    for (let i = 0; i < 3; i++) expect(b.take('channel')).toBe(true);
    expect(b.check('channel')).toBe('limit');
    for (let i = 0; i < 3; i++) expect(b.take('watch')).toBe(true);
    expect(b.check('watch')).toBe('limit');
    for (let i = 0; i < 4; i++) expect(b.take('transfer')).toBe(true);
    expect(b.inUse()).toBe(10);
    expect(b.check('direct')).toBe('wait');
    expect(b.take('client')).toBe(false);
    b.release('transfer');
    expect(b.take('client')).toBe(true);
  });
  test('a host with a lower MaxSessions', () => {
    const b = new ssh.SessionBudget(4);
    for (let i = 0; i < 3; i++) b.take('channel');
    expect(b.take('direct')).toBe(true);
    expect(b.check('watch')).toBe('wait');
  });
  test('a refused session teaches the limit: the next one waits', () => {
    const b = new ssh.SessionBudget();
    b.take('channel'); b.take('channel'); b.take('direct');
    b.refusedAt(b.inUse());
    expect(b.limit).toBe(2);
    b.release('direct');
    expect(b.check('direct')).toBe('wait');
    b.release('channel');
    expect(b.check('direct')).toBe('ok');
    b.refusedAt(1);
    expect(b.limit).toBe(1);
  });
  test('on a host with few sessions, channels leave one for the rest', () => {
    const two = new ssh.SessionBudget(2);
    expect(two.take('channel')).toBe(true);
    expect(two.check('channel')).toBe('limit');
    expect(two.take('direct')).toBe(true);
    const one = new ssh.SessionBudget(1);
    expect(one.take('channel')).toBe(true);
    expect(one.check('direct')).toBe('wait');
  });
  test('two agents at most, always leaving a session for the rest; none on a host with one', () => {
    const b = new ssh.SessionBudget();
    expect([b.take('agent'), b.take('agent'), b.check('agent')]).toEqual([true, true, 'limit']);
    const two = new ssh.SessionBudget(2);
    expect([two.take('agent'), two.check('agent'), two.check('direct')]).toEqual([true, 'limit', 'ok']);
    expect(new ssh.SessionBudget(1).check('agent')).toBe('limit');
  });
  test('a refusal that leaves the agents holding every session: the newest beyond what is left give way', () => {
    const b = new ssh.SessionBudget();
    b.take('agent'); b.take('agent'); b.take('direct');
    expect(b.agentsOver()).toBe(0);
    // MaxSessions 2: sshd refused a third with three open.
    b.refusedAt(3);
    expect([b.limit, b.agentsOver(), b.check('direct')]).toEqual([2, 1, 'wait']);
    b.release('agent');
    expect([b.agentsOver(), b.check('agent')]).toEqual([0, 'limit']);
    // MaxSessions 1: no agent at all.
    b.refusedAt(2);
    expect([b.limit, b.agentsOver()]).toEqual([1, 1]);
  });
  test("hold's link: one a host, counted with the rest, and none on a host with a single session", () => {
    const b = new ssh.SessionBudget();
    expect([b.check('holder'), b.take('holder'), b.check('holder'), b.inUse('holder'), b.inUse()]).toEqual(['ok', true, 'limit', 1, 1]);
    // With it the app's own uses come to nine of the ten: one is always left for a direct run.
    for (let i = 0; i < 3; i++) b.take('channel');
    for (let i = 0; i < 3; i++) b.take('watch');
    b.take('agent'); b.take('agent');
    expect([b.inUse(), b.check('direct'), b.check('agent')]).toEqual([9, 'ok', 'limit']);
    b.release('holder');
    expect(b.check('holder')).toBe('ok');
    expect(new ssh.SessionBudget(1).check('holder')).toBe('limit');
    expect(new ssh.SessionBudget(2).take('holder')).toBe(true);
  });
  test('the link waits for a free session like any run, and takes it when one is', () => {
    const b = new ssh.SessionBudget(3);
    for (let i = 0; i < 2; i++) b.take('channel');
    b.take('direct');
    expect([b.check('holder'), b.take('holder')]).toEqual(['wait', false]);
    b.release('direct');
    expect(b.take('holder')).toBe(true);
  });
  test('the link and the agents keep their sessions, so together they leave one for the rest: the agents give way', () => {
    const three = new ssh.SessionBudget(3);
    expect([three.take('holder'), three.take('agent'), three.check('agent'), three.check('direct')]).toEqual([true, true, 'limit', 'ok']);
    const two = new ssh.SessionBudget(2);
    expect([two.take('holder'), two.check('agent'), two.check('direct')]).toEqual([true, 'limit', 'ok']);
    // Agents were there first: the link still starts, and one of them is over.
    const late = new ssh.SessionBudget(3);
    late.take('agent'); late.take('agent');
    expect([late.agentsOver(), late.take('holder'), late.agentsOver(), late.check('direct')]).toEqual([0, true, 1, 'wait']);
    late.release('agent');
    expect([late.agentsOver(), late.check('direct')]).toEqual([0, 'ok']);
    // A refusal that lowers the total counts the link too.
    const b = new ssh.SessionBudget();
    b.take('holder'); b.take('agent'); b.take('agent'); b.take('direct');
    b.refusedAt(4);
    expect([b.limit, b.agentsOver()]).toEqual([3, 1]);
  });
  test('releasing what was never taken does nothing', () => {
    const b = new ssh.SessionBudget();
    b.release('watch');
    expect(b.inUse()).toBe(0);
  });
});
