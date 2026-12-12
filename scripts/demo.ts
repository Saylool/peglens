// No-key judge path: serve the site with Vite, with /data/ mapped straight to the committed fixtures.
// Usage: npm run demo                 (dev server on http://localhost:5173, Ctrl+C to stop)
//        npm run demo -- --check      (start, fetch the pages + data files once, stop; exit 1 on failure)
// Zero CoinGecko calls, zero keys, zero RPC calls. Nothing is written to data/, so demo data can never
// mix with live snapshots (fixtures are also flagged "sample": true; snapshot.ts purges any leftovers).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO_DATA = resolve(ROOT, 'data-fixtures');
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!existsSync(resolve(DEMO_DATA, 'latest.json'))) throw new Error('data-fixtures/latest.json missing');
  if (JSON.parse(readFileSync(resolve(DEMO_DATA, 'latest.json'), 'utf8')).sample !== true) throw new Error('data-fixtures/latest.json is not flagged sample');
  console.log('[demo] serving data-fixtures/ as /data/ - SAMPLE DATA: market-side prices are synthetic, on-chain fair rates are real. data/ is not touched.');
  const check = args.includes('--check');
  // vite.config.ts's peglens-data plugin serves PEGLENS_DATA_DIR at /data/ (default: root data/).
  process.env.PEGLENS_DATA_DIR = DEMO_DATA;
  const server = await createServer({
    configFile: resolve(ROOT, 'vite.config.ts'),
    server: { port: check ? 0 : 5173, host: '127.0.0.1', strictPort: !check, watch: check ? null : undefined },
    logLevel: check ? 'error' : 'info',
  });
  await server.listen();
  const addr = server.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : 5173;
  const base = `http://127.0.0.1:${port}`;
  if (!check) { server.printUrls(); return; }
  try {
    for (const p of ['/', '/token.html?t=jitoSOL', '/stables.html', '/reports.html', '/method.html', '/embed/?t=jitoSOL', '/data/latest.json', '/data/history/jitoSOL.json', '/embed/../data/latest.json']) {
      const r = await fetch(base + p);
      if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
    }
    for (const p of ['/data/coingecko/coin-ids.json', '/data/accounts/epoch-info.json']) {
      if ((await fetch(base + p)).status !== 404) throw new Error(`${p} must not be served`);
    }
    const latest = await (await fetch(`${base}/data/latest.json`)).json() as { tokens: unknown[]; attribution: string; sample?: boolean };
    if (latest.sample !== true) throw new Error('served latest.json is not flagged sample');
    const date = (latest as unknown as { generatedAt: string }).generatedAt.slice(0, 10);
    const reports = (latest as unknown as { reports?: { latest: string; daily: string } }).reports;
    for (const r of [`report/${date}.md`, reports?.latest, reports?.daily]) {
      if (!r || !(await fetch(`${base}/data/${r}`)).ok) throw new Error(`report missing: ${r}`);
    }
    if (latest.tokens.length < 12 || latest.attribution !== 'Data by CoinGecko API') throw new Error('latest.json content check failed');
    console.log(`[demo] check ok: pages + data served at ${base} (${latest.tokens.length} tokens)`);
  } finally {
    await server.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[demo] failed: ${(e as Error).message}`); process.exit(1); });
}
