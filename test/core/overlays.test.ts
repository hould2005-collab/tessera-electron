import { describe, expect, test } from 'vitest';
import { zellijInstallNote } from '../../src/core/detail';
import * as O from '../../src/core/overlays';
import { GPU, MAC, host, snapshot, some, world } from './snapshot-fixture';

describe('when the views show', () => {
  test('the overlay: a palette, a sheet, or any question', () => {
    expect(O.overlayShown(world())).toBe(false);
    expect(O.overlayShown(world({ overlay: { kind: 'palette', seed: '', nonce: 1 } }))).toBe(true);
    expect(O.overlayShown(world({ overlay: { kind: 'addHost' } }))).toBe(true);
    expect(O.overlayShown(world({ alert: 'x' }))).toBe(true);
    expect(O.overlayShown(world({ confirm: { kind: 'removeHost', host: GPU } }))).toBe(true);
    expect(O.overlayShown(world({ confirmInstall: { host: GPU, agent: null } }))).toBe(true);
  });
  test('the corner: while a transfer has something to say, at the size its page measured', () => {
    const item = { id: 'a', title: 'Sending', detail: '', total: 10, done: 1, state: 'running' as const, reveal: null };
    expect(O.cornerShown(world())).toBe(false);
    expect(O.cornerSize(world(), { width: 300, height: 80 })).toBeNull();
    const s = world({ transfers: [item] });
    // Shown before its page has measured, so it can.
    expect(O.cornerSize(s, null)).toEqual({ width: O.cornerWidth, height: O.cornerFirstHeight });
    expect(O.cornerSize(s, { width: 300, height: 0 })).toEqual({ width: O.cornerWidth, height: O.cornerFirstHeight });
    expect(O.cornerSize(s, { width: 300, height: 80 })).toEqual({ width: 300, height: 80 });
    expect(O.cornerSize(s, { width: 900, height: 2000 })).toEqual({ width: O.cornerWidth, height: O.cornerMaxHeight });
  });
});

describe('the question on top', () => {
  test('none', () => { expect(O.question(world())).toBeNull(); });

  test('an alert: OK only, and above anything else', () => {
    const q = some(O.question(world({ alert: 'Couldn’t start it.', confirm: { kind: 'removeHost', host: GPU } })));
    expect(q).toEqual({ title: 'Tessera', message: 'Couldn’t start it.', yes: { label: 'OK', intent: { kind: 'dismissAlert' }, destructive: false }, no: null });
  });

  test('installing zellij, or updating it, as 0.2 asked', () => {
    const missing = snapshot({ hosts: [host(GPU, 'gpu', [], { zellijProblem: 'zellij isn’t installed on gpu.' })], confirmInstall: { host: GPU, agent: null } });
    const q = some(O.question(missing));
    expect([q.title, q.message, q.yes.label, q.no?.label]).toEqual(['Install zellij 0.46.1 on gpu?', zellijInstallNote(false), 'Install', 'Cancel']);
    expect([q.yes.intent, q.no?.intent]).toEqual([{ kind: 'confirmInstall', yes: true }, { kind: 'confirmInstall', yes: false }]);
    const outdated = snapshot({ hosts: [host(GPU, 'gpu', [])], confirmInstall: { host: GPU, agent: null } });
    const u = some(O.question(outdated));
    expect([u.title, u.message, u.yes.label]).toEqual(['Update zellij on gpu to 0.46.1?', zellijInstallNote(true), 'Update']);
  });

  test('installing an agent names its installer and the log', () => {
    const q = some(O.question(world({ confirmInstall: { host: GPU, agent: 'codex' } })));
    expect(q.title).toBe('Install Codex on gpu?');
    expect(q.message).toBe('Runs the installer from https://chatgpt.com/codex/install.sh in your home folder there, without sudo. Its output goes to ~/Library/Logs/ZellijManager/install.log.');
  });

  test('an install for a host that has gone asks nothing', () => {
    expect(O.question(world({ confirmInstall: { host: 'gone', agent: null } }))).toBeNull();
  });

  test('Remove Host and full access are destructive; a paste says what it copies, a download offer why', () => {
    const r = some(O.question(world({ confirm: { kind: 'removeHost', host: GPU } })));
    expect([r.title, r.yes.label, r.yes.destructive]).toEqual(['Remove gpu?', 'Remove Host', true]);
    expect(r.message).toBe('Its sessions keep running on the host. The folders remembered for it are forgotten.');
    expect([r.yes.intent, r.no?.intent]).toEqual([{ kind: 'confirm', yes: true }, { kind: 'confirm', yes: false }]);
    const f = some(O.question(world({ confirm: { kind: 'fullAccess', host: MAC } })));
    expect([f.title, f.yes.label, f.yes.destructive]).toEqual(['Give This Mac full access?', 'Give Full Access', true]);
    const p = some(O.question(world({ confirm: { kind: 'paste', id: 'x', title: 'Paste “a.bin” (120 MB) into gpu?', message: 'They are copied into ~/data.' } })));
    expect([p.title, p.message, p.yes.label, p.yes.destructive]).toEqual(['Paste “a.bin” (120 MB) into gpu?', 'They are copied into ~/data.', 'Paste', false]);
    const d = some(O.question(world({ confirm: { kind: 'download', id: 'y', title: '“big.iso” is 4.7 GB', message: 'Download it instead?' } })));
    expect([d.title, d.message, d.yes.label, d.yes.destructive, d.no?.label]).toEqual(['“big.iso” is 4.7 GB', 'Download it instead?', 'Download', false, 'Cancel']);
  });
});
