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
  test('neovim with LazyVim: its version, an existing config asked about and moved aside, kept when it is LazyVim already, the plugins once, and checked', () => {
    expect(prompt).toContain('neovim 0.11.2 or newer, built with LuaJIT');
    expect(prompt).toContain('git clone --depth=1 https://github.com/LazyVim/starter ~/.config/nvim');
    expect(prompt).toContain('If `~/.config/nvim` has a `lazyvim.json`, LazyVim is already set up: keep it');
    expect(prompt).toMatch(/is there otherwise, ask me first; if I say no, leave neovim as it is[^\n]*move it aside[^\n]*`~\/\.local\/share\/nvim`, `~\/\.local\/state\/nvim` and `~\/\.cache\/nvim`/);
    expect(prompt).toContain('nvim --headless "+Lazy! sync" +qa');
    expect(prompt).toContain('`nvim --headless +qa` prints no errors');
    // Open in Editor runs $EDITOR.
    expect(prompt).toContain('`export EDITOR=nvim`');
  });
  test("offline, the plugins are fetched on this Mac in the temporary folder, and only they are copied", () => {
    expect(prompt).toContain('If gpu is offline, run the same on this Mac instead, with `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` pointing into the temporary folder');
    expect(prompt).toContain('copy only `<XDG_DATA_HOME>/nvim/lazy` to `~/.local/share/nvim/lazy` on gpu, without `blink.cmp/target`');
  });
  test("over ssh, nvim copies with OSC 52 and pastes its own last copy, as zellij doesn't answer reads; the block is copied over, not typed", () => {
    expect(prompt).toContain('Only when you reach gpu over ssh');
    expect(prompt).toContain('writing it in a file in the temporary folder and copying that over');
    expect(prompt).toContain('return function(lines, regtype) last = { lines, regtype }; send(lines, regtype) end');
    expect(prompt).toContain('paste = { ["+"] = paste, ["*"] = paste }');
    expect(prompt).not.toContain('osc52").paste');
  });
  test('for this Mac, no ssh', () => {
    const local = fillSetupPrompt(defaultTemplate, { host: 'This Mac', ssh: null, system: 'Darwin arm64', zsh: '/bin/zsh' });
    expect(local).not.toContain('{{');
    expect(local).not.toContain('ssh -o');
    expect(local).toContain('This Mac is this Mac, where you run');
    expect(local).toContain('Only when you reach This Mac over ssh');
  });
  test('names the profile\'s config', () => {
    expect(fillSetupPrompt(defaultTemplate, { host: 'gpu', ssh: 'gpu', system: '', zsh: '' }, '.config/zellij-manager-dev/config.kdl'))
      .toContain('~/.config/zellij-manager-dev/config.kdl');
  });
  test('odd ssh destinations are quoted', () => { expect(sshCommand('a b;c')).toBe("ssh -o BatchMode=yes 'a b;c'"); });
});
