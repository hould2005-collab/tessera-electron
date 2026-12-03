import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

/**
 * `npm run dev` only: Vite's dev server puts a page's styles in <style> elements and reloads
 * it over a web socket to itself, which the conversation page's and the panes page's policies forbid. The built page
 * keeps its policy as written. (React's inline reload script comes before the policy's <meta>,
 * which binds only what follows it.)
 */
const devPolicy = {
  name: 'tessera-dev-policy',
  apply: 'serve' as const,
  transformIndexHtml: (html: string): string => {
    if (!html.includes("default-src 'none'")) return html;
    // The panes page lets inline styles in already (xterm.js's own).
    const loose = html.replace(/style-src 'self'(?: 'unsafe-inline')?;/, "style-src 'self' 'unsafe-inline'; connect-src 'self';");
    // Reworded, the policy would quietly break the page in `npm run dev` only.
    if (loose === html) throw new Error("tessera-dev-policy: a page's policy changed; change this with it");
    return loose;
  },
};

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
        input: { app: resolve('src/preload/app.ts'), terminal: resolve('src/preload/terminal.ts'), conversation: resolve('src/preload/conversation.ts'), panes: resolve('src/preload/panes.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react(), devPolicy],
    build: {
      // demo.html: the window's page with 0.2's demo data and no main, for the renderer's tests;
      // conversation-demo.html the same for an agent tab's page. panes.html: a hold pane's terminal.
      rolldownOptions: {
        input: {
          index: resolve('src/renderer/index.html'), demo: resolve('src/renderer/demo.html'),
          conversation: resolve('src/renderer/conversation.html'), 'conversation-demo': resolve('src/renderer/conversation-demo.html'),
          panes: resolve('src/renderer/panes.html'),
        },
      },
    },
  },
});
