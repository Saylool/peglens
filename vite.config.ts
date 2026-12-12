import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// TODO: copy ../data (relative to web/) into dist/data at build time (publicDir or a small plugin).
export default defineConfig({
  root: 'web',
  base: './',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'web/index.html'),
        token: resolve(__dirname, 'web/token.html'),
        stables: resolve(__dirname, 'web/stables.html'),
        method: resolve(__dirname, 'web/method.html'),
        embed: resolve(__dirname, 'web/embed/index.html'),
      },
    },
  },
});
