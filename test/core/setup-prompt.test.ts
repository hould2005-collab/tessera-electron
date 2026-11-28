import { describe, expect, test } from 'vitest';
import { defaultTemplate, fillSetupPrompt, sshCommand } from '../../src/core/setup-prompt';

describe('the setup prompt', () => {
  const prompt = fillSetupPrompt(defaultTemplate, { host: 'gpu', ssh: 'me@gpu', system: 'Linux x86_64', zsh: '' });
  test('every field filled', () => { expect(prompt).not.toContain('{{'); });
  test('says zsh is missing', () => { expect(prompt).toContain('no zsh yet'); });
  test('names the standard config', () => { expect(prompt).toContain('~/.config/zellij-manager/config.kdl'); });
  test('runs host commands over ssh', () => { expect(prompt).toContain("`ssh -o BatchMode=yes me@gpu '<command>'`"); });
  test('checks whether the host is online', () => { expect(prompt).toContain('echo offline'); });
  test("sets up Atuin, without fzf's key bindings", () => {
    expect(prompt).toContain('atuin init zsh --disable-up-arrow');
    expect(prompt).not.toContain('source ~/.fzf.zsh');
  });
  test('for this Mac, no ssh', () => {
    const local = fillSetupPrompt(defaultTemplate, { host: 'This Mac', ssh: null, system: 'Darwin arm64', zsh: '/bin/zsh' });
    expect(local).not.toContain('{{');
    expect(local).not.toContain('ssh -o');
  });
  test('names the profile\'s config', () => {
    expect(fillSetupPrompt(defaultTemplate, { host: 'gpu', ssh: 'gpu', system: '', zsh: '' }, '.config/zellij-manager-dev/config.kdl'))
      .toContain('~/.config/zellij-manager-dev/config.kdl');
  });
  test('odd ssh destinations are quoted', () => { expect(sshCommand('a b;c')).toBe("ssh -o BatchMode=yes 'a b;c'"); });
});
