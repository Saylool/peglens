import { defineConfig, type Plugin } from 'vite';
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

// Published data folder: root data/ (live snapshots) by default; `npm run demo` sets PEGLENS_DATA_DIR to data-fixtures/.
// Run state and non-published entries are never served or copied.
const HIDDEN = /^(cache|budget\.json.*|\.legacy-.*|\.demo|coingecko|accounts)$/;
const dataDir = () => resolve(__dirname, process.env.PEGLENS_DATA_DIR ?? 'data');
const MIME: Record<string, string> = { '.json': 'application/json', '.md': 'text/plain; charset=utf-8' };

/** Dev: serve <dataDir>/ at /data/ (also /embed/../data/). Build: copy it into dist/data when it has latest.json. */
export function peglensData(): Plugin {
  let building = false;
  return {
    name: 'peglens-data',
    configResolved(config) { building = config.command === 'build'; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0]);
        const i = url.indexOf('/data/');
        if (i < 0) return next();
        const dir = dataDir();
        const rel = url.slice(i + 6);
        const file = resolve(dir, rel);
        if (HIDDEN.test(rel.split('/')[0]) || !file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; res.end('not found'); return; }
        res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
        res.setHeader('cache-control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const dir = dataDir();
      if (!building || !existsSync(resolve(dir, 'latest.json'))) return;
      cpSync(dir, resolve(__dirname, 'dist/data'), { recursive: true, filter: (src) => !HIDDEN.test(src.slice(dir.length + 1).split(sep)[0] ?? '') });
    },
  };
}

export default defineConfig({
  root: 'web',
  base: './',
  plugins: [peglensData()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'web/index.html'),
        token: resolve(__dirname, 'web/token.html'),
        stables: resolve(__dirname, 'web/stables.html'),
        method: resolve(__dirname, 'web/method.html'),
        reports: resolve(__dirname, 'web/reports.html'),
        embedAlias: resolve(__dirname, 'web/embed.html'),
        embed: resolve(__dirname, 'web/embed/index.html'),
      },
    },
  },
});
