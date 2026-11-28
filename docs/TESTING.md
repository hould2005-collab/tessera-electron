# Testing

0.2's notes on what was checked, and how, are in [0.2/TESTING.md](0.2/TESTING.md). As parts are
ported, their checks move here.

## Automatic checks

`npm run check`:
- **typecheck:** each `src` folder and `test/`, each with its own settings. A `node:` import or
  `document` in `src/core` fails here.
- **lint:** typescript-eslint, strict and type-aware, plus the import boundaries between
  folders.
- **Vitest (`test/`):**
  - `shq` and `localEnvironment`;
  - `sh -n` and `dash -n` on host scripts (`test/core/sh-syntax.ts`).

Also checked once, by hand: node-pty spawns a pty of a given size under both the system Node (26)
and Electron's (24). Its npm tarball drops `spawn-helper`'s exec bit, which
`scripts/postinstall.mjs` puts back.

## Spikes (M0)

Not run yet.

## Not yet checked by hand

Everything in the app; it has no features yet.
