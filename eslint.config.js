import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// Which folder may import what. tsconfig already keeps Node, DOM and Electron types out of
// the folders that shouldn't have them; these rules also stop imports across folders.
const folders = ['core', 'host', 'app', 'main', 'preload', 'shims', 'renderer'];
function boundary(folder, { allow, modules = [], types = [] }) {
  const banned = folders.filter((f) => f !== folder && !allow.includes(f));
  return {
    files: [`src/${folder}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': ['error', {
        patterns: [
          // Relative paths into src/<f>, so assets/host and the like stay allowed.
          ...banned.map((f) => ({ regex: `^(\\.\\./)+(src/)?${f}(/|$)`, message: `src/${folder} may not import src/${f}.` })),
          ...modules.map((m) => ({ group: [m, ...types.map((t) => `!${t}`)], message: `src/${folder} may not import ${m}.` })),
          // Types only: they're gone once compiled.
          ...types.map((t) => ({ group: [t], allowTypeImports: true, message: `src/${folder} may import only types from ${t}.` })),
        ],
      }],
    },
  };
}

export default defineConfig(
  { ignores: ['.claude/', 'out/', 'dist/', 'hold/', 'node_modules/', 'test-results/', 'playwright-report/', 'coverage/'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { process: 'readonly', console: 'readonly' } },
  },
  {
    // The spike's and the e2e tests' Electron files: plain JS for main, a sandboxed preload
    // and the page.
    files: ['test/spikes/electron/**', 'test/spikes/m3/**', 'test/spikes/m7/**', 'test/e2e/**/*.mjs'],
    languageOptions: {
      globals: Object.fromEntries(['window', 'document', 'WebSocket', 'Response', 'location', 'require', 'Buffer',
        'fetch', 'setTimeout', 'performance', 'URLSearchParams'].map((g) => [g, 'readonly'])),
    },
  },
  {
    // The viewer pages' inline script: a classic script in a page.
    files: ['assets/viewer/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { document: 'readonly', window: 'readonly' } },
  },
  { files: ['src/renderer/**/*.tsx', 'src/renderer/**/*.ts'], extends: [reactHooks.configs.flat.recommended] },
  {
    // zellij's workings stay behind the holder (src/core/holder.ts): the store and main ask a
    // host what a SessionHolder answers, not for zellij's path, its commands or its port. It
    // catches `x.zellijPath` and the like, not every way round (`h.run` takes any script).
    files: ['src/app/**/*.ts', 'src/main/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...['zellijPath', 'runZellij', 'localPort'].map((name) => ({
        selector: `MemberExpression[property.name='${name}']`,
        message: `${name} is zellij's: ask the host what a SessionHolder answers (src/core/holder.ts).`,
      }))],
    },
  },
  boundary('core', { allow: [], modules: ['node:*', 'electron', 'react', 'react-dom', 'react-dom/*'] }),
  boundary('host', { allow: ['core'], modules: ['electron', 'react', 'react-dom'] }),
  boundary('app', { allow: ['core', 'host'], modules: ['electron', 'react', 'react-dom'] }),
  boundary('main', { allow: ['core', 'host', 'app'], modules: ['react', 'react-dom'] }),
  boundary('preload', { allow: ['core', 'shims'], modules: ['react', 'react-dom'] }),
  boundary('shims', { allow: [], modules: ['*'], types: ['./page'] }),
  boundary('renderer', { allow: ['core'], modules: ['node:*', 'electron'] }),
);
