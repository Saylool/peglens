// No-key judge path: copy the committed fixtures into data/ and serve the site with Vite.
// Usage: npm run demo                 (dev server on http://localhost:5173, Ctrl+C to stop)
//        npm run demo -- --check      (start, fetch the board + data files once, stop; exit 1 on failure)
//        npm run demo -- --force      (overwrite a data/ folder that holds real snapshots)
// Zero CoinGecko calls, zero keys, zero RPC calls.
import { cpSync, createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type Plugin } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = resolve(ROOT, 'data-fixtures');
const DATA = resolve(ROOT, 'data');
const MARK = resolve(DATA, '.demo');
const MIME: Record<string, string> = { '.json': 'application/json', '.md': 'text/plain; charset=utf-8' };

/** Copy fixtures into data/. Refuses to clobber real snapshot data unless forced. */
export function installFixtures(opts: { force?: boolean; fixtures?: string; data?: string } = {}): void {
  const fix = opts.fixtures ?? FIX;
  const data = opts.data ?? DATA;
  const mark = join(data, '.demo');
  if (!existsSync(join(fix, 'latest.json'))) throw new Error('data-fixtures/latest.json missing');
  if (existsSync(join(data, 'latest.json')) && !existsSync(mark) && !opts.force) {
    throw new Error('data/ already holds real snapshot data; run with --force to replace it with the demo fixtures');
  }
  mkdirSync(data, { recursive: true });
  for (const d of ['history', 'report']) rmSync(join(data, d), { recursive: true, force: true });
  cpSync(join(fix, 'latest.json'), join(data, 'latest.json'));
  cpSync(join(fix, 'history'), join(data, 'history'), { recursive: true });
  cpSync(join(fix, 'report'), join(data, 'report'), { recursive: true });
  if (existsSync(join(fix, 'attest.json'))) cpSync(join(fix, 'attest.json'), join(data, 'attest.json'));
  writeFileSync(mark, 'data/ was filled by npm run demo from data-fixtures/ (SYNTHETIC market data)\n');
}

/** Serves /data/* (and /embed/../data/*) from the repo's data/ folder; Vite's root is web/. */
function dataPlugin(): Plugin {
  return {
    name: 'peglens-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0]);
        const i = url.indexOf('/data/');
        if (i < 0) return next();
        const file = resolve(DATA, url.slice(i + 6));
        if (!file.startsWith(DATA + sep) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; res.end('not found'); return; }
        res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  installFixtures({ force: args.includes('--force') });
  console.log('[demo] fixtures copied to data/ (SYNTHETIC market data, real on-chain fair rates)');
  const check = args.includes('--check');
  const server = await createServer({
    configFile: resolve(ROOT, 'vite.config.ts'),
    plugins: [dataPlugin()],
    server: { port: check ? 0 : 5173, host: '127.0.0.1', strictPort: !check },
    logLevel: check ? 'error' : 'info',
  });
  await server.listen();
  const addr = server.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 5173;
  const base = `http://127.0.0.1:${port}`;
  if (!check) { server.printUrls(); return; }
  try {
    for (const p of ['/', '/token.html?t=jitoSOL', '/stables.html', '/embed/?t=jitoSOL', '/data/latest.json', '/data/history/jitoSOL.json', '/embed/../data/latest.json']) {
      const r = await fetch(base + p);
      if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
    }
    const latest = await (await fetch(`${base}/data/latest.json`)).json() as { tokens: unknown[]; attribution: string };
    const date = (latest as unknown as { generatedAt: string }).generatedAt.slice(0, 10);
    const rep = await fetch(`${base}/data/report/${date}.md`);
    if (!rep.ok) throw new Error('report missing');
    if (latest.tokens.length < 12 || latest.attribution !== 'Data by CoinGecko API') throw new Error('latest.json content check failed');
    console.log(`[demo] check ok: pages + data served at ${base} (${latest.tokens.length} tokens)`);
  } finally {
    await server.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[demo] failed: ${(e as Error).message}`); process.exit(1); });
}
export { MARK };
