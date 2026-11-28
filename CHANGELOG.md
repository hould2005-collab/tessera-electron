# Changelog

What changed in each version of Tessera, newest first. Every change that someone using the app
would notice gets a line under "Unreleased" in the same commit. How the parts work is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Versions before 1.0 were built in Swift. Their changes are in that repository's CHANGELOG.md
(`~/WorkSpace/tessera`). 1.0 keeps everything in the last version released from there.

## Unreleased

### Changed
- Tessera is built with Electron and TypeScript instead of Swift. It is not yet at parity with
  0.2 and is not for daily use.

### Fixed
- Esc reaches the program in the terminal: in vim or less it did nothing.
- Text from an input method can't be lost to the order its keys come in. 0.2 needed a fix for
  each case found (Squirrel's "（" on Shift+9).
- The hover preview of a file with Windows line endings (`\r\n`) shows its lines. 0.2 showed it
  as one long line.
- A `javascript:` link in a Markdown file shows as text, not as a link.
