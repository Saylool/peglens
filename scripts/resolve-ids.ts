// One-time: map every token mint to its CoinGecko coin id via /coins/list?include_platform=true (endpoint #7).
// Usage: npm exec tsx scripts/resolve-ids.ts   (uses COINGECKO_API_KEY if set, else the public keyless API; 1 call)
// Output: data-fixtures/coingecko/coin-ids.json (committed; snapshot.ts reads it when tokens.ts has no id).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBudget } from '../src/core/budget';
import { createCoinGeckoClient, planFromEnv } from '../src/core/coingecko';
import { TOKENS } from '../src/core/tokens';
import { COIN_IDS_FILE, type CoinIdsFile } from './snapshot';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main(): Promise<void> {
  const envFile = resolve(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const plan = process.env.COINGECKO_API_KEY ? planFromEnv() : 'keyless';
  const cg = createCoinGeckoClient({ plan, budget: createBudget({ file: resolve(ROOT, 'data/budget.json') }), cacheDir: resolve(ROOT, 'data/cache') });
  const r = await cg.coinIdsForMints(TOKENS.map((t) => t.mint));
  const ids: Record<string, string> = {};
  for (const t of TOKENS) {
    const id = r.data.get(t.mint);
    if (id) ids[t.mint] = id;
    console.log(`${t.symbol.padEnd(8)} ${id ?? 'NOT FOUND'}`);
  }
  const out: CoinIdsFile = { version: 1, source: `GET /coins/list?include_platform=true (${plan})`, resolvedAt: r.fetchedAt, ids };
  const path = resolve(ROOT, COIN_IDS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
  console.log(`wrote ${COIN_IDS_FILE} (${Object.keys(ids).length}/${TOKENS.length})`);
}

main().catch((e) => { console.error(`[resolve-ids] failed: ${(e as Error).message}`); process.exit(1); });
