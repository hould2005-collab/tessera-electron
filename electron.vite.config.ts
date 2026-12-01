import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      rolldownOptions: { input: { index: resolve('src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      // Sandboxed preloads can only require('electron'): each one is a single CommonJS
      // file. Not minified, because the shims are sent to the page as their own source.
      externalizeDeps: false,
      isolatedEntries: true,
      minify: false,
      rolldownOptions: {
        input: { app: resolve('src/preload/app.ts'), terminal: resolve('src/preload/terminal.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react()],
    build: {
      // demo.html: the window's page with 0.2's demo data and no main, for the renderer's tests.
      rolldownOptions: { input: { index: resolve('src/renderer/index.html'), demo: resolve('src/renderer/demo.html') } },
    },
  },
});
