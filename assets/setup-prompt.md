My Mac app Tessera shows terminals on my hosts through zellij's web client. Please set up the shell on {{HOST}} ({{SYSTEM}}) to match my standard setup below. I'm here to answer questions.

How to work
{{REACH}}

Ground rules
- My zsh files on {{HOST}} (`~/.zshrc`, `~/.zshenv`, `~/.zprofile`, `~/.p10k.zsh`) are yours to change without asking me: rewrite, reorder, or delete whatever conflicts with the standard or no longer does anything. Carry over what is clearly this host's own (module, conda or spack setup, PATH entries for tools installed there, work settings).
- Before changing a file, copy it next to itself as `<file>.before-zm-setup-<date>-<time>` (for example `~/.zshrc.before-zm-setup-20261126-1530`). That backup is all I need.
- Ask me before anything that needs sudo or a password (package installs, `chsh`). Those are mine to run: give me the exact command, and I'll type it in {{HOST}}'s terminal in Tessera.
- Never copy, print or create secrets, tokens or proxy settings. Don't open the files on this Mac that hold them (such as `~/.secrets`), and don't copy my `~/.zshrc` as a whole: it has Mac-only parts and loads secrets. Write the items below instead.
- Leave `{{CONFIG}}` and `~/.config/zellij` on {{HOST}} alone: Tessera rewrites its zellij config on every connect.

The standard
1. zsh. {{ZSH}} Tessera already starts zsh in its sessions. If my login shell there isn't zsh, give me the `chsh -s` command to run.
2. Oh My Zsh in `~/.oh-my-zsh`: a clone of https://github.com/ohmyzsh/ohmyzsh (`git clone --depth=1`). Don't use its installer: it changes the login shell and replaces ~/.zshrc.
3. Theme and plugins in ~/.zshrc:
   `ZSH_THEME="powerlevel10k/powerlevel10k"`
   `plugins=(fzf-tab git zsh-autosuggestions zsh-syntax-highlighting z sudo extract web-search docker docker-compose)`
   The ones Oh My Zsh doesn't ship are clones (`git clone --depth=1`) in `~/.oh-my-zsh/custom`:
   - themes/powerlevel10k: https://github.com/romkatv/powerlevel10k
   - plugins/fzf-tab: https://github.com/Aloxaf/fzf-tab
   - plugins/zsh-autosuggestions: https://github.com/zsh-users/zsh-autosuggestions
   - plugins/zsh-syntax-highlighting: https://github.com/zsh-users/zsh-syntax-highlighting
4. Atuin for shell history (https://github.com/atuinsh/atuin): from the package manager if it has a recent one, else the release build for {{SYSTEM}} in `~/.local/bin` (on Linux, a musl build if there is one: it runs on old systems too). Don't use its install script: it edits shell files itself.
   - ~/.zshrc starts it after Oh My Zsh: `eval "$(atuin init zsh --disable-up-arrow)"`. Ctrl-R opens Atuin; the Up arrow keeps stepping through history.
   - Import the existing history once: `atuin import auto`.
   - Keep it on the host: don't register, log in or turn on sync.
   fzf stays only because fzf-tab runs on it: a recent one from the package manager, or the release build for {{SYSTEM}} from https://github.com/junegunn/fzf/releases in `~/.local/bin`. Don't load fzf's own key bindings or completion (`~/.fzf.zsh`, `fzf --zsh`): Ctrl-R belongs to Atuin.
5. Powerlevel10k with my prompt. {{P10K}}
   ~/.zshrc starts with p10k's instant-prompt block (before anything that prints):
   ```
   if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
     source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
   fi
   ```
   and sources the config after Oh My Zsh: `[[ ! -f ~/.p10k.zsh ]] || source ~/.p10k.zsh`.
   Keep `newline` as the first item of `POWERLEVEL9K_RIGHT_PROMPT_ELEMENTS`, so the right-hand items sit on the second prompt line: items on the first line leave a broken copy of the prompt when a window gets narrower. The icons come from the font on my Mac; nothing to install for them.
6. The rest of ~/.zshrc:
   - `export PATH="$HOME/.local/bin:$PATH"` (zellij, Atuin, fzf, Claude Code, Codex and Antigravity go there)
   - `export EDITOR=nvim` (item 7 installs it; Tessera's Open in Editor runs it)
   - aliases: `ll='ls -alF'`, `la='ls -A'`, `py='python3'`, `sz="source ~/.zshrc && echo 'Zsh config reloaded!'"`
   - `ZSH_THEME_TERM_TITLE_IDLE="%1~"` somewhere after Oh My Zsh is sourced (Oh My Zsh sets it while loading). zellij shows the shell's title as the tab's name, and this makes it just the folder's name instead of `user@host:/full/path`.
7. neovim with LazyVim (https://www.lazyvim.org):
   - neovim 0.11.2 or newer, built with LuaJIT: from the package manager if it has one that new, else the release build for {{SYSTEM}} from https://github.com/neovim/neovim/releases unpacked under `~/.local`, with `nvim` linked into `~/.local/bin`. LazyVim also needs git 2.19 or newer, curl, a C compiler and the `tree-sitter` CLI (for its parsers); if one is missing, give me the command to install it.
   - If `~/.config/nvim` has a `lazyvim.json`, LazyVim is already set up: keep it, and only check the block below. If `~/.config/nvim` is there otherwise, ask me first; if I say no, leave neovim as it is and skip the rest of this item. Then move it aside (the starter needs the folder empty), with nvim's `~/.local/share/nvim`, `~/.local/state/nvim` and `~/.cache/nvim`, each to its backup name (`<folder>.before-zm-setup-<date>-<time>`).
   - LazyVim's starter: `git clone --depth=1 https://github.com/LazyVim/starter ~/.config/nvim`, then delete its `.git` folder.
   - Install the plugins once: `nvim --headless "+Lazy! sync" +qa`. If {{HOST}} is offline, run the same on this Mac instead, with `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` pointing into the temporary folder (and the starter in its `nvim` folder), so nothing of this Mac's own nvim is touched; then copy only `<XDG_DATA_HOME>/nvim/lazy` to `~/.local/share/nvim/lazy` on {{HOST}}, without `blink.cmp/target` (a build for this Mac). Parsers and Mason's tools are built or downloaded for {{HOST}} when nvim first opens there, so offline they won't be: tell me.
   - Only when you reach {{HOST}} over ssh: copies in nvim should reach my Mac's clipboard. Add this to the end of `~/.config/nvim/lua/config/options.lua`, writing it in a file in the temporary folder and copying that over, so no shell touches its quotes:
     ```
     -- Tessera: copies go to the Mac's clipboard as OSC 52. zellij doesn't answer a request to
     -- read the clipboard, so a paste gives what nvim copied last; ⌘V pastes the Mac's clipboard.
     local osc52 = require("vim.ui.clipboard.osc52")
     local last = { {}, "v" }
     local function copy(reg)
       local send = osc52.copy(reg)
       return function(lines, regtype) last = { lines, regtype }; send(lines, regtype) end
     end
     local function paste() return last end
     vim.opt.clipboard = "unnamedplus"
     vim.g.clipboard = {
       name = "OSC 52",
       copy = { ["+"] = copy("+"), ["*"] = copy("*") },
       paste = { ["+"] = paste, ["*"] = paste },
     }
     ```
8. A UTF-8 locale: `locale` should show UTF-8 (for example `LANG=en_US.UTF-8` or `C.UTF-8`). If none is installed, tell me what to run.
9. zellij started by hand should use the same config as Tessera: `export ZELLIJ_CONFIG_FILE="$HOME/.config/zellij-manager/config.kdl"` in `~/.zshenv`.

When you're done
- Check on {{HOST}} that `zsh -ic exit` prints no errors, that `zsh -ic 'echo $ZSH_THEME; print -l $plugins'` shows the theme and plugins above, that `zsh -ic 'bindkey "^R"'` names Atuin, and that `nvim --headless +qa` prints no errors (a message that something is installing is fine).
- Tell me what you changed, where the backups are, and what's left for me to do. I'll open a new tab in Tessera to see the new prompt.