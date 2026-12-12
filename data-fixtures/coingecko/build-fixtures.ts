// Builds the SYNTHETIC CoinGecko fixtures (raw API JSON in the official response shapes) and then runs the real
// snapshot pipeline (scripts/snapshot.ts collect()) against them with the REAL on-chain fair rates decoded from
// data-fixtures/accounts/ (lane A capture, slot 480621920, epoch 1112). Output: data-fixtures/latest.json,
// data-fixtures/history/*.json, data-fixtures/report/<date>.md.
// Usage: npx tsx data-fixtures/coingecko/build-fixtures.ts
//
// Market-side numbers (prices, pools, reserves, OHLCV, charts) are invented: no CoinGecko key existed when this
// was written. Pool addresses are deterministic fake 32-byte keys. Re-record from the real API once a key exists.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { createBudget } from '../../src/core/budget';
import { createCoinGeckoClient, WSOL_MINT, type FetchFn } from '../../src/core/coingecko';
import { decodeFairRate } from '../../src/core/fairvalue';
import { TOKENS } from '../../src/core/tokens';
import type { FairRate } from '../../src/core/types';
import { coinIdMap, collect, writeOutputs, type CoinIdsFile } from '../../scripts/snapshot';
import { fixtureReply } from './routes';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = resolve(HERE, '..');
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const DAY = 86_400_000;

// ---------- deterministic helpers ----------
let seed = 20261212;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const noise = (amp: number) => (rand() * 2 - 1) * amp;
const fakeAddr = (label: string) => new PublicKey(createHash('sha256').update(`peglens-fixture:${label}`).digest()).toBase58();
const s = (n: number, d = 12) => n.toFixed(d).replace(/0+$/, '').replace(/\.$/, '');

// ---------- inputs ----------
const epochInfo = JSON.parse(readFileSync(join(FIX, 'accounts/epoch-info.json'), 'utf8'));
const NOW = new Date(epochInfo.capturedAt);
const fairRates: FairRate[] = [];
for (const t of TOKENS.filter((x) => x.kind === 'lst')) {
  const acc = JSON.parse(readFileSync(join(FIX, 'accounts', `${t.symbol}.json`), 'utf8'));
  fairRates.push(decodeFairRate(t, Buffer.from(acc.dataBase64, 'base64'), epochInfo.epochInfo.epoch));
}
const fairBy = new Map(fairRates.map((f) => [f.mint, f]));
const coinIdsFile = JSON.parse(readFileSync(join(HERE, 'coin-ids.json'), 'utf8')) as CoinIdsFile;
const coinIds = coinIdMap(TOKENS, coinIdsFile);

// Market assumptions (SPEC section 1 insight seed, 12-12; not a measurement).
const SOL_USD = 142.37;
const DISC: Record<string, number> = { jitoSOL: -0.35, BNSOL: -0.02, bSOL: -0.31, vSOL: 0.13, JupSOL: -0.32, hSOL: -2.3, bbSOL: -0.4, mSOL: -0.45 };
const STABLE: Record<string, number> = { USDC: 0.99991, USDT: 1.00018, PYUSD: 0.99968, USDS: 1.00027 };
// Per LST: [dex, reserveUsd, quote] pools; hSOL has only a thin SOL pool so the pipeline falls back to usd-ratio.
const POOLS: Record<string, Array<[string, number, 'sol' | 'usdc']>> = {
  jitoSOL: [['orca', 4_200_000, 'sol'], ['raydium-clmm', 1_555_000, 'sol'], ['meteora', 954_000, 'usdc']],
  BNSOL: [['orca', 910_000, 'sol'], ['meteora', 402_000, 'sol']],
  bSOL: [['orca', 1_310_000, 'sol'], ['raydium', 288_000, 'sol']],
  vSOL: [['orca', 233_000, 'sol'], ['meteora', 96_000, 'sol']],
  JupSOL: [['meteora', 2_870_000, 'sol'], ['orca', 640_000, 'sol']],
  hSOL: [['orca', 31_000, 'sol'], ['meteora', 18_500, 'usdc']],
  bbSOL: [['orca', 520_000, 'sol'], ['raydium-clmm', 147_000, 'sol']],
  mSOL: [['orca', 3_050_000, 'sol'], ['raydium', 1_120_000, 'sol'], ['meteora', 410_000, 'usdc']],
  USDC: [['raydium-clmm', 25_400_000, 'sol'], ['orca', 18_900_000, 'sol']],
  USDT: [['orca', 6_200_000, 'usdc'], ['raydium-clmm', 3_100_000, 'sol']],
  PYUSD: [['orca', 4_800_000, 'usdc'], ['meteora', 1_250_000, 'usdc']],
  USDS: [['orca', 2_150_000, 'usdc'], ['meteora', 640_000, 'usdc']],
};

// ---------- histories (USD daily, 32 days) ----------
const days = 32;
const t0 = Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate()) - (days - 1) * DAY;
const dayTs = Array.from({ length: days }, (_, i) => t0 + i * DAY);
const solSeries = (() => { const out: number[] = []; let p = SOL_USD; for (let i = days - 1; i >= 0; i--) { out[i] = p; p = p * (1 + noise(0.035)); } return out; })();
/** fair rate k days back, from the real per-epoch growth (epoch ~= 2 days); mSOL uses a typical 0.026 %/epoch. */
const fairAt = (mint: string, dBack: number) => { const f = fairBy.get(mint)!; const g = f.prevEpochRate ? f.rate / f.prevEpochRate - 1 : 0.00026; return f.rate / Math.pow(1 + g, dBack / 2); };
const lstRateSeries = (sym: string, mint: string) => dayTs.map((_, i) => { const back = days - 1 - i; const d = back === 0 ? DISC[sym] : DISC[sym] + noise(Math.abs(DISC[sym]) * 0.5 + 0.08); return fairAt(mint, back) * (1 + d / 100); });

// ---------- raw fixture builders (shapes from docs.coingecko.com/demo/reference/*) ----------
function poolJson(addr: string, dex: string, base: string, quote: string, basePriceQuote: number, baseUsd: number, quoteUsd: number, reserve: number, name: string) {
  const vol = reserve * (0.25 + rand() * 0.5);
  return {
    id: `solana_${addr}`, type: 'pool',
    attributes: {
      base_token_price_usd: s(baseUsd), base_token_price_native_currency: s(baseUsd / SOL_USD),
      quote_token_price_usd: s(quoteUsd), quote_token_price_native_currency: s(quoteUsd / SOL_USD),
      base_token_price_quote_token: s(basePriceQuote), quote_token_price_base_token: s(1 / basePriceQuote),
      address: addr, name, pool_name: name, pool_fee_percentage: null, pool_created_at: '2025-03-01T00:00:00Z',
      fdv_usd: null, market_cap_usd: null,
      price_change_percentage: { m5: '0.01', m15: '0.02', m30: '0.01', h1: '0.03', h6: '0.05', h24: s(noise(0.4), 3) },
      volume_usd: { m5: s(vol / 288, 2), m15: s(vol / 96, 2), m30: s(vol / 48, 2), h1: s(vol / 24, 2), h6: s(vol / 4, 2), h24: s(vol, 2) },
      reserve_in_usd: s(reserve, 4), locked_liquidity_percentage: null,
    },
    relationships: { base_token: { data: { id: `solana_${base}`, type: 'token' } }, quote_token: { data: { id: `solana_${quote}`, type: 'token' } }, dex: { data: { id: dex, type: 'dex' } } },
  };
}

const files = new Map<string, unknown>();   // relative path -> JSON
const ohlcvByPool = new Map<string, string>();
const tokenPrices: Record<string, string> = {}; const reserves: Record<string, string> = {}; const vols: Record<string, string> = {};
const allPools: unknown[] = [];
const simple: Record<string, unknown> = {};

tokenPrices[WSOL_MINT] = s(SOL_USD); reserves[WSOL_MINT] = '412000000.1'; vols[WSOL_MINT] = '1830000000.2';
for (const t of TOKENS.filter((x) => x.kind !== 'ref')) {
  const isLst = t.kind === 'lst';
  const rate = isLst ? fairBy.get(t.mint)!.rate * (1 + DISC[t.symbol] / 100) : STABLE[t.symbol];
  const usd = isLst ? rate * SOL_USD : rate;
  tokenPrices[t.mint] = s(usd); reserves[t.mint] = s(POOLS[t.symbol].reduce((a, p) => a + p[1], 0), 4); vols[t.mint] = s(POOLS[t.symbol].reduce((a, p) => a + p[1], 0) * 0.4, 2);
  const pools = POOLS[t.symbol].map(([dex, reserve, q], k) => {
    const addr = fakeAddr(`${t.symbol}:${dex}:${k}`);
    const jitter = k === 0 ? 0 : noise(0.0012);
    if (q === 'sol') {
      // Stablecoin/SOL pools are listed with SOL as base (as on most Solana DEXes); LST/SOL pools with the LST as base.
      if (!isLst) return poolJson(addr, dex, WSOL_MINT, t.mint, SOL_USD / usd, SOL_USD, usd, reserve, `SOL / ${t.symbol}`);
      const r = rate * (1 + jitter);
      if (k === 0) ohlcvByPool.set(addr, t.symbol);
      return poolJson(addr, dex, t.mint, WSOL_MINT, r, r * SOL_USD, SOL_USD, reserve, `${t.symbol} / SOL`);
    }
    return poolJson(addr, dex, t.mint, USDC, usd * (1 + jitter), usd * (1 + jitter), 1, reserve, `${t.symbol} / USDC`);
  });
  files.set(`token-pools/${t.mint}.json`, { data: pools, included: [] });
  allPools.push(...pools);
  // OHLCV (daily, newest first like the docs example) for the LST's top SOL pool, priced in SOL.
  if (isLst) {
    const series = lstRateSeries(t.symbol, t.mint);
    const pool = [...ohlcvByPool.entries()].find(([, sym]) => sym === t.symbol)![0];
    const list = dayTs.map((ts, i) => { const c = series[i]; const o = i ? series[i - 1] : c; return [ts / 1000, +o.toFixed(9), +(Math.max(o, c) * 1.0008).toFixed(9), +(Math.min(o, c) * 0.9992).toFixed(9), +c.toFixed(9), +(POOLS[t.symbol][0][1] * 0.3 / SOL_USD).toFixed(4)]; }).reverse();
    files.set(`ohlcv/${pool}.json`, { data: { id: `fixture-${t.symbol}`, type: 'ohlcv_request_response', attributes: { ohlcv_list: list } }, meta: { base: { name: t.name, symbol: t.symbol, coingecko_coin_id: coinIds.get(t.mint), address: t.mint }, quote: { name: 'Wrapped SOL', symbol: 'SOL', coingecko_coin_id: 'wrapped-solana', address: WSOL_MINT } } });
    const usdSeries = series.map((r, i) => r * solSeries[i]);
    files.set(`market-chart/${coinIds.get(t.mint)}.json`, chartJson(usdSeries, 4e8));
  } else {
    const series = dayTs.map((_, i) => i === days - 1 ? STABLE[t.symbol] : 1 + noise(t.symbol === 'USDS' ? 0.0015 : 0.0006));
    files.set(`market-chart/${coinIds.get(t.mint)}.json`, chartJson(series, 3e9));
  }
  simple[coinIds.get(t.mint)!] = { usd: +(usd * (1 + noise(0.0004))).toFixed(isLst ? 3 : 5) };
}
simple.solana = { usd: +(SOL_USD * 1.0002).toFixed(2) };
files.set('market-chart/solana.json', chartJson(solSeries, 7.5e10));
function chartJson(series: number[], cap: number) {
  const ts = [...dayTs]; ts[ts.length - 1] = NOW.getTime(); // last point = "now" like the live API
  return { prices: series.map((p, i) => [ts[i], +p.toFixed(8)]), market_caps: series.map((p, i) => [ts[i], +(p * cap).toFixed(2)]), total_volumes: series.map((_, i) => [ts[i], +(cap * 0.04 * (0.7 + rand() * 0.6)).toFixed(2)]) };
}

files.set('onchain-token-price.json', { data: { id: '8f3c2a10-5e1b-4c7d-9a2e-0b6d4f1e7c33', type: 'simple_token_price', attributes: { token_prices: tokenPrices, total_reserve_in_usd: reserves, h24_volume_usd: vols } } });
files.set('simple-price.json', simple);
files.set('pools-multi.json', { data: allPools, included: [] });
files.set('coins-list.json', [
  ...TOKENS.map((t) => ({ id: coinIds.get(t.mint) === 'solana' ? 'wrapped-solana' : coinIds.get(t.mint), symbol: t.symbol.toLowerCase(), name: t.name, platforms: { solana: t.mint } })),
  { id: 'solana', symbol: 'sol', name: 'Solana', platforms: {} },
  { id: 'official-trump', symbol: 'trump', name: 'Official Trump', platforms: { solana: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN' } },
]);

// ---------- write raw fixtures ----------
for (const d of ['token-pools', 'ohlcv', 'market-chart']) rmSync(join(HERE, d), { recursive: true, force: true });
for (const [rel, body] of files) { const p = join(HERE, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(body, null, 1) + '\n'); }

// ---------- run the real pipeline on the fixtures ----------
const fixtureFetch: FetchFn = async (url) => {
  const r = fixtureReply(url, (rel) => JSON.parse(readFileSync(join(HERE, rel), 'utf8')));
  if (r.status !== 200) throw new Error(`fixture request rejected: ${r.reason}`);
  return { status: r.status, headers: { get: () => null }, json: async () => r.body };
};
const cg = createCoinGeckoClient({ plan: 'demo', apiKey: 'fixture-no-key', fetchFn: fixtureFetch, budget: createBudget({ file: null }), cacheDir: null, now: () => NOW });
const out = await collect({
  cg, tokens: TOKENS, coinIds, fairRates, now: NOW,
  timing: { epoch: epochInfo.epochInfo.epoch, slotIndex: epochInfo.epochInfo.slotIndex, slotsInEpoch: epochInfo.epochInfo.slotsInEpoch, nowMs: NOW.getTime() },
  currentEpoch: epochInfo.epochInfo.epoch,
  previousHistory: () => null,
  log: (m) => console.log(`[fixtures] ${m}`),
});
// Budget in the sample reflects one full run from an empty cache.
out.latest.budget = { callsToday: cg.stats.httpCalls, limit: 250 };
for (const d of ['history', 'report']) rmSync(join(FIX, d), { recursive: true, force: true });
mkdirSync(join(FIX, 'history'), { recursive: true }); mkdirSync(join(FIX, 'report'), { recursive: true });
// Machine-readable SAMPLE flag on every published JSON (snapshot.ts and the demo key off `sample: true`).
const SAMPLE = {
  sample: true,
  // No 'SAMPLE DATA' prefix: the web banner adds it.
  sampleNote: 'CoinGecko market-side numbers (prices, pools, reserves, history) are synthetic fixtures. On-chain fair rates are real (mainnet slot 480621920, epoch 1112); fair-value history before that point is modeled.',
};
// Same writer as a live run (scripts/snapshot.ts writeOutputs), unsigned and flagged sample.
const tmpRoot = mkdtempSync(join(tmpdir(), 'peglens-fixtures-'));
writeOutputs(tmpRoot, out, { sign: false, extra: SAMPLE, sampleReport: true });
rmSync(join(FIX, 'latest.json'), { force: true });
for (const f of ['latest.json', 'history', 'report']) cpSync(join(tmpRoot, 'data', f), join(FIX, f), { recursive: true });
rmSync(tmpRoot, { recursive: true, force: true });
console.log(`[fixtures] ${files.size} raw files, ${out.histories.length} histories, http calls ${cg.stats.httpCalls}, files in history/: ${readdirSync(join(FIX, 'history')).length}`);
for (const t of out.latest.tokens) console.log(`  ${t.symbol.padEnd(8)} fair=${t.fairRate} mkt=${t.marketRateInSol ?? t.marketPriceUsd} disc=${t.discountPct} ${t.marketMethod}`);
