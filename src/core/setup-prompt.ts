import defaultTemplate from '../../assets/setup-prompt.md?raw';
import { shq } from './shell';

// The prompt Host ▸ Copy Shell Setup Prompt puts on the clipboard, for the user to paste into
// an agent (Claude Code, Codex, Antigravity) running on this Mac. The agent sets up the host's
// shell over ssh, using this Mac's own setup as the reference. That works for every host,
// including clusters without internet: the Mac downloads what they can't.
//
// A file "Setup Prompt.md" in the app's Application Support folder replaces the built-in text.
// Both may use the {{…}} fields `fillSetupPrompt` knows.
export { defaultTemplate };

export interface SetupFacts {
  /** The host's name in the app. */
  host: string;
  /** Its ssh destination, or null when the host is this Mac. */
  ssh: string | null;
  /** `uname -sm`, e.g. "Linux x86_64". */
  system: string;
  /** The zsh sessions run, or "" when the host has none. */
  zsh: string;
}

// Character.isLetter || isNumber, judged by each Character's first scalar as Swift does.
function eachChar(s: string, extra: string): boolean {
  for (const ch of s) {
    if (extra.includes(ch)) continue;
    if (!/^[\p{Alphabetic}\p{N}]/u.test(ch)) return false;
  }
  return true;
}

/** The command that runs something on the host: `ssh -o BatchMode=yes server`. */
export function sshCommand(destination: string): string {
  return `ssh -o BatchMode=yes ${eachChar(destination, '@._:/-[]') ? destination : shq(destination)}`;
}

export function fillSetupPrompt(template: string, f: SetupFacts, configFile = '.config/zellij-manager/config.kdl'): string {
  const system = f.system === '' ? 'unknown system' : f.system;
  const zshState = f.zsh === ''
    ? `${f.host} has no zsh yet: it comes from the system's package manager, which needs sudo, so ask me first.`
    : `zsh is installed on ${f.host} at \`${f.zsh}\`.`;
  let reach: string, p10k: string, ssh: string;
  if (f.ssh !== null) {
    const dest = f.ssh;
    ssh = sshCommand(dest);
    const target = eachChar(dest, '@._-') ? dest : shq(dest);
    reach = [
      `- You run on my Mac; ${f.host} is another machine. Run each command for it over ssh, as \`${ssh} '<command>'\`, and copy files to it with \`scp\` or \`rsync\` (destination \`${target}:\`). My key logs in without a password.`,
      '- This Mac is only the reference: read what you need here (my `~/.p10k.zsh`, how my `~/.zshrc` does things), but change nothing on it. Anything you download or clone here goes in a temporary folder you delete at the end.',
      `- ${f.host} may have no internet (clusters often don't). Check first: \`${ssh} 'curl -fsI --connect-timeout 5 https://github.com >/dev/null 2>&1 && echo online || echo offline'\`. If it's offline, do each download and \`git clone\` below on this Mac and copy the result over. Programs must be the builds for ${system}, not this Mac's.`,
    ].join('\n');
    p10k = `Copy this Mac's \`~/.p10k.zsh\` to \`~/.p10k.zsh\` on ${f.host}.`;
  } else {
    ssh = `(none: ${f.host} is this Mac)`;
    reach = `- ${f.host} is this Mac, where you run: its files are both the reference and what you set up. Bring them to the standard below; where this Mac already does something its own way to the same effect, leave it.`;
    p10k = '`~/.p10k.zsh` is my prompt; keep it.';
  }
  return template
    .replaceAll('{{REACH}}', () => reach)
    .replaceAll('{{SSH}}', () => ssh)
    .replaceAll('{{HOST}}', () => f.host)
    .replaceAll('{{SYSTEM}}', () => system)
    .replaceAll('{{ZSH}}', () => zshState)
    .replaceAll('{{P10K}}', () => p10k)
    .replaceAll('{{CONFIG}}', () => `~/${configFile}`);
}
