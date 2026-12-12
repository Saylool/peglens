// One PegLens snapshot run (SPEC section 4). Usage: npm run snapshot   (needs COINGECKO_API_KEY in env or .env)
// Solana mainnet read-only RPC -> fair rates; CoinGecko (cached, budgeted) -> market side;
// writes data/latest.json, data/history/<symbol>.json, data/history/<YYYY-MM-DD>.json (daily file, once per UTC day),
// data/report/<YYYY-MM-DD>.md, and attests the daily file on devnet when DEVNET_ATTESTER_KEY is set.
import { Connection } from '@solana/web3.js';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBudget } from '../src/core/budget';
import { createCoinGeckoClient, WSOL_MINT, type CoinGeckoClient, type Candle, type Pool } from '../src/core/coingecko';
import { buildTokenSnapshot, discountPct, selectPoolsForMulti, stableDeviationPct, topVenues, round4 } from '../src/core/compute';
import { buildReport } from '../src/core/report';
import { getFairRatesWithContext } from '../src/core/fairvalue';
import { backfillFairValue, loadBackfillTiming, type EpochTiming } from '../src/core/backfill';
import { TOKENS } from '../src/core/tokens';
import type { FairRate, HistoryFile, HistoryPoint, LatestFile, TokenMeta } from '../src/core/types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86_400_000;
export const HISTORY_DAYS = 31;
export const COIN_IDS_FILE = 'data-fixtures/coingecko/coin-ids.json';

export interface CoinIdsFile { version: 1; source: string; resolvedAt: string; ids: Record<string, string>; }

/** mint -> CoinGecko coin id: tokens.ts first, then the committed resolve-ids output. wSOL maps to 'solana' (SOL price/history). */
export function coinIdMap(tokens: TokenMeta[], file: CoinIdsFile | null): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of tokens) {
    const id = t.mint === WSOL_MINT ? 'solana' : t.coingeckoId ?? file?.ids[t.mint] ?? null;
    if (id) m.set(t.mint, id);
  }
  return m;
}

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; }
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Daily close per UTC day from pool OHLCV (already in SOL when requested with currency=token). */
function closesByDay(candles: Candle[]): Map<string, number> {
  return new Map(candles.map((c) => [dayKey(c.t * 1000), c.close]));
}
function pricesByDay(series: Array<[number, number]>): Map<string, number> {
  return new Map(series.map(([t, p]) => [dayKey(t), p]));
}

export interface CollectInputs {
  cg: CoinGeckoClient;
  tokens: TokenMeta[];
  coinIds: Map<string, string>;
  fairRates: FairRate[];
  timing: EpochTiming;
  currentEpoch: number;
  now: Date;
  previousHistory: (symbol: string) => HistoryFile | null;
  log?: (msg: string) => void;
}

export interface CollectOutput { latest: LatestFile; histories: HistoryFile[]; }

/** Fetch the market side and build every output object (no file writes). */
export async function collect(i: CollectInputs): Promise<CollectOutput> {
  const log = i.log ?? (() => {});
  const { cg, tokens } = i;
  const nowMs = i.now.getTime();
  let anyStale = false;
  const note = <T extends { stale: boolean }>(r: T): T => { if (r.stale) anyStale = true; return r; };

  // #1 one batched price call for all 13 addresses.
  const prices = note(await cg.tokenPrices(tokens.map((t) => t.mint)));
  const solUsd = prices.data.get(WSOL_MINT)?.priceUsd ?? null;

  // #2 aggregated prices (optional: failure only nulls the column).
  const ids = [...new Set(i.coinIds.values())];
  let agg = new Map<string, number>();
  if (ids.length) {
    try { agg = note(await cg.simplePrices(ids)).data; } catch (e) { log(`simple/price skipped: ${(e as Error).message}`); }
  }

  // #3 pool discovery per LST/stable, then #4 one pools/multi refresh for the chosen venues.
  const tracked = tokens.filter((t) => t.kind !== 'ref');
  const poolsByMint = new Map<string, Pool[]>();
  const poolStale = new Set<string>();
  for (const t of tracked) {
    try {
      const r = note(await cg.tokenPools(t.mint));
      poolsByMint.set(t.mint, r.data);
      if (r.stale) poolStale.add(t.mint);
    } catch (e) { log(`pools for ${t.symbol} skipped: ${(e as Error).message}`); poolsByMint.set(t.mint, []); }
  }
  const chosen = selectPoolsForMulti(poolsByMint, tracked);
  let fresh: Pool[] = [];
  if (chosen.length) {
    try { fresh = note(await cg.poolsMulti(chosen)).data; } catch (e) { log(`pools/multi skipped: ${(e as Error).message}`); }
  }
  const freshByAddr = new Map(fresh.map((p) => [p.address, p]));

  const fairByMint = new Map(i.fairRates.map((f) => [f.mint, f]));
  const snaps = tokens.map((t) => {
    // Use the fresh pools/multi copy where available, discovery data otherwise.
    const pools = (poolsByMint.get(t.mint) ?? []).map((p) => freshByAddr.get(p.address) ?? p);
    return buildTokenSnapshot({
      token: t,
      fair: fairByMint.get(t.mint) ?? null,
      price: prices.data.get(t.mint) ?? null,
      solUsd,
      aggregatedUsd: i.coinIds.has(t.mint) ? agg.get(i.coinIds.get(t.mint) as string) ?? null : null,
      pools,
      cgStale: prices.stale || poolStale.has(t.mint),
    });
  });

  // History: #6 market_chart per coin id (USD), #5 pool OHLCV per LST top SOL pool (in SOL).
  const chart = new Map<string, Map<string, number>>();
  for (const id of ids) {
    try { chart.set(id, pricesByDay(note(await cg.marketChart(id, HISTORY_DAYS)).data)); } catch (e) { log(`market_chart ${id} skipped: ${(e as Error).message}`); }
  }
  const solChart = chart.get('solana');
  const cutoff = nowMs - HISTORY_DAYS * DAY;
  const histories: HistoryFile[] = [];

  for (const t of tracked) {
    const snap = snaps.find((s) => s.mint === t.mint)!;
    const prev = i.previousHistory(t.symbol);
    const prevSampled = (prev?.points ?? []).filter((p) => p.kind === 'sampled' && Date.parse(p.t) >= cutoff);
    const id = i.coinIds.get(t.mint);
    const usdByDay = id ? chart.get(id) : undefined;
    const current: HistoryPoint = {
      t: i.now.toISOString(), fairRate: snap.fairRate, marketRate: t.kind === 'lst' ? snap.marketRateInSol : snap.marketPriceUsd,
      discountPct: snap.discountPct, kind: 'sampled', errorBandPct: null,
    };
    let points: HistoryPoint[];
    if (t.kind === 'lst') {
      const fair = fairByMint.get(t.mint);
      let sol: Map<string, number> | undefined;
      const top = topVenues(poolsByMint.get(t.mint) ?? [], t.mint, 'lst').find((v) => v.priceInSol !== null);
      if (top) {
        try { sol = closesByDay(note(await cg.poolOhlcvDay(top.poolAddress, t.mint, HISTORY_DAYS)).data); } catch (e) { log(`ohlcv ${t.symbol} skipped: ${(e as Error).message}`); }
      }
      const marketOn = (iso: string): number | null => {
        const d = iso.slice(0, 10);
        const fromPool = sol?.get(d);
        if (fromPool !== undefined) return fromPool;
        const u = usdByDay?.get(d); const s = solChart?.get(d);
        return u !== undefined && s !== undefined && s > 0 ? u / s : null;
      };
      // Modeled points are rebuilt from the current anchors each run; earlier modeled points are dropped.
      const modeled = fair ? backfillFairValue(fair, i.timing).filter((p) => Date.parse(p.t) >= cutoff).map((p) => {
        const m = marketOn(p.t);
        return { ...p, fairRate: p.fairRate === null ? null : Number(p.fairRate.toFixed(9)), marketRate: m, discountPct: discountPct(m, p.fairRate), errorBandPct: p.errorBandPct === null ? null : round4(p.errorBandPct) };
      }) : [];
      points = [...modeled, ...prevSampled, current];
    } else {
      // Stablecoins: daily CoinGecko closes are real samples (fair value is $1 by definition).
      const daily: HistoryPoint[] = [...(usdByDay ?? new Map()).entries()]
        .filter(([d]) => Date.parse(`${d}T00:00:00Z`) >= cutoff && d !== i.now.toISOString().slice(0, 10))
        .map(([d, p]) => ({ t: `${d}T00:00:00.000Z`, fairRate: 1, marketRate: p, discountPct: stableDeviationPct(p), kind: 'sampled' as const, errorBandPct: null }));
      const merged = new Map<string, HistoryPoint>();
      for (const p of [...prevSampled, ...daily, current]) merged.set(p.t, p);
      points = [...merged.values()];
    }
    points.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    histories.push({ version: 1, mint: t.mint, symbol: t.symbol, points });
  }

  const latest: LatestFile = {
    version: 1,
    generatedAt: i.now.toISOString(),
    currentEpoch: i.currentEpoch,
    solUsd,
    tokens: snaps,
    budget: { callsToday: cg.budget.callsToday(), limit: cg.budget.limit },
    attribution: 'Data by CoinGecko API',
  };
  if (anyStale) log('some CoinGecko inputs were served from stale cache');
  return { latest, histories };
}

/** Write all outputs under root/data. The daily file is written once per UTC day (it is what gets attested). */
export function writeOutputs(root: string, out: CollectOutput): { date: string; dailyPath: string; dailyCreated: boolean } {
  const data = resolve(root, 'data');
  const date = out.latest.generatedAt.slice(0, 10);
  const json = (x: unknown) => JSON.stringify(x, null, 1) + '\n';
  writeAtomic(resolve(data, 'latest.json'), json(out.latest));
  for (const h of out.histories) writeAtomic(resolve(data, 'history', `${h.symbol}.json`), json(h));
  const dailyPath = resolve(data, 'history', `${date}.json`);
  const dailyCreated = !existsSync(dailyPath);
  if (dailyCreated) writeAtomic(dailyPath, json(out.latest));
  writeAtomic(resolve(data, 'report', `${date}.md`), buildReport(out.latest));
  return { date, dailyPath, dailyCreated };
}

/** Attest the daily file via lane C's exported attestDaily (dynamic import; skipped without a key). */
export async function maybeAttest(date: string, root: string, log: (m: string) => void): Promise<void> {
  if (!process.env.DEVNET_ATTESTER_KEY) { log('attest: DEVNET_ATTESTER_KEY not set, skipped'); return; }
  let mod: { attestDaily?: (dateFile: string, opts?: { root?: string }) => Promise<{ signature: string; explorerUrl: string }> };
  try { mod = await import('./attest'); } catch { log('attest: scripts/attest.ts not available, skipped'); return; }
  if (typeof mod.attestDaily !== 'function') { log('attest: attestDaily export missing, skipped'); return; }
  try {
    const a = await mod.attestDaily(date, { root });
    log(`attest: ${date} -> ${a.explorerUrl}`);
  } catch (e) { log(`attest failed (snapshot kept): ${(e as Error).message}`); }
}

async function main(): Promise<void> {
  const envFile = resolve(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const log = (m: string) => console.log(`[snapshot] ${m}`);
  const now = new Date();
  const rpc = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  const conn = new Connection(rpc, 'confirmed');

  // Solana mainnet, read-only: 1 getMultipleAccounts + 1 getEpochInfo (lane A), then epoch start times for the modeled line.
  const fr = await getFairRatesWithContext(conn, TOKENS);
  const fairRates = fr.rates;
  let timing: EpochTiming;
  try { timing = await loadBackfillTiming(conn, fr.epochInfo, now.getTime()); }
  catch (e) { log(`epoch timing RPC failed, using slot-time estimate: ${(e as Error).message}`); timing = { slotIndex: fr.epochInfo.slotIndex, slotsInEpoch: fr.epochInfo.slotsInEpoch, nowMs: now.getTime() }; }
  log(`fair rates: ${fairRates.length}/${TOKENS.filter((t) => t.kind === 'lst').length} LSTs, epoch ${fr.epoch}`);

  const budget = createBudget({ file: resolve(ROOT, 'data/budget.json') });
  const cg = createCoinGeckoClient({ budget, cacheDir: resolve(ROOT, 'data/cache') });
  const coinIds = coinIdMap(TOKENS, readJson<CoinIdsFile>(resolve(ROOT, COIN_IDS_FILE)));

  const out = await collect({
    cg, tokens: TOKENS, coinIds, fairRates, now, log,
    timing,
    currentEpoch: fr.epoch,
    previousHistory: (s) => readJson<HistoryFile>(resolve(ROOT, 'data/history', `${s}.json`)),
  });
  const w = writeOutputs(ROOT, out);
  log(`wrote data/latest.json, ${out.histories.length} history files, report ${w.date}; CoinGecko http=${cg.stats.httpCalls} cache=${cg.stats.cacheHits} stale=${cg.stats.staleServed}; budget ${out.latest.budget.callsToday}/${out.latest.budget.limit}`);
  await maybeAttest(w.date, ROOT, log);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[snapshot] failed: ${(e as Error).message}`); process.exit(1); });
}
