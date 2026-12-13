// One PegLens snapshot run (SPEC section 4). Usage: npm run snapshot   (needs COINGECKO_API_KEY in env or .env)
// Solana mainnet read-only RPC -> fair rates; CoinGecko (cached, budgeted) -> market side;
// writes data/latest.json, data/history/<symbol>.json, data/history/<YYYY-MM-DD>.json (daily file, once per UTC day),
// data/report/<YYYY-MM-DD>.md, and attests the daily file on devnet when DEVNET_ATTESTER_KEY is set.
import { Connection } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBudget } from '../src/core/budget';
import { createCoinGeckoClient, TTL, WSOL_MINT, type CoinGeckoClient, type Candle, type Pool } from '../src/core/coingecko';
import { allVenues, buildToken, discountPct, marketRateLst, selectPoolsForMulti, stableDeviationPct, round4 } from '../src/core/compute';
import { buildReport, SAMPLE_REPORT_LINE } from '../src/core/report';
import { getFairRatesWithContext } from '../src/core/fairvalue';
import { backfillFairValue, loadBackfillTiming, type EpochTiming } from '../src/core/backfill';
import { TOKENS } from '../src/core/tokens';
import { LIVE_PRODUCER, type DailyFile, type FairRate, type HistoryFile, type HistoryPoint, type LatestFile, type MarketSource, type TokenMeta } from '../src/core/types';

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

/** Fixture files carry `"sample": true` (synthetic market side). Live pipeline files never do. */
export function isSampleJson(j: unknown): boolean {
  return !!j && typeof j === 'object' && (j as { sample?: unknown }).sample === true;
}
function isSampleFile(path: string): boolean {
  if (path.endsWith('.md')) { try { return readFileSync(path, 'utf8').split('\n').includes(SAMPLE_REPORT_LINE); } catch { return false; } }
  return isSampleJson(readJson<unknown>(path));
}

/** Signature on every JSON this script writes; files without it were not produced by a live run. */
export function isLiveJson(j: unknown): boolean {
  return !!j && typeof j === 'object' && (j as { producer?: unknown }).producer === LIVE_PRODUCER && !isSampleJson(j);
}
/** Entries of data/ that are run state, not published data; they are never moved. */
const KEEP_IN_DATA = new Set(['budget.json', 'budget.json.lock', 'cache', '.gitkeep']);

/** Why data/ cannot be trusted as live history (null = every published file is a signed live file). */
export function legacyReason(root: string): string | null {
  const data = resolve(root, 'data');
  if (!existsSync(data)) return null;
  if (existsSync(resolve(data, '.demo'))) return 'demo marker data/.demo present';
  const latest = resolve(data, 'latest.json');
  if (existsSync(latest) && !isLiveJson(readJson<unknown>(latest))) return 'data/latest.json has no live-snapshot signature';
  const hist = resolve(data, 'history');
  if (existsSync(hist)) for (const f of readdirSync(hist)) {
    if (f.endsWith('.json') && !isLiveJson(readJson<unknown>(resolve(hist, f)))) return `data/history/${f} has no live-snapshot signature`;
  }
  const rep = resolve(data, 'report');
  if (existsSync(rep)) for (const f of readdirSync(rep)) {
    if (isSampleFile(resolve(rep, f))) return `data/report/${f} is a SAMPLE report`;
  }
  return null;
}

/**
 * Before a live run: if data/ holds anything not provably written by a live run (demo marker, unsigned
 * or sample JSON, sample report), move ALL published contents (latest, history, report, attest, anything
 * else except budget/cache) to data/.legacy-<timestamp>/ and start live data fresh. Nothing is deleted
 * and nothing old can be read as history or attested. Returns the quarantine folder and moved entries.
 */
export function quarantineLegacyData(root: string, now = new Date()): { dir: string | null; moved: string[]; reason: string | null } {
  const reason = legacyReason(root);
  if (!reason) return { dir: null, moved: [], reason: null };
  const data = resolve(root, 'data');
  const dir = resolve(data, `.legacy-${now.toISOString().replace(/[:.]/g, '-')}`);
  mkdirSync(dir, { recursive: true });
  const moved: string[] = [];
  for (const f of readdirSync(data)) {
    if (KEEP_IN_DATA.has(f) || f.startsWith('.legacy-')) continue;
    renameSync(resolve(data, f), resolve(dir, f));
    moved.push(f);
  }
  return { dir, moved, reason };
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

export interface CollectOutput { latest: Omit<LatestFile, 'reports'>; histories: HistoryFile[]; }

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
    try {
      const r = note(await cg.simplePrices(ids));
      // A stale aggregated price is not published (the column is optional in the contract).
      if (!r.stale) agg = r.data; else log('simple/price stale: aggregated column left empty');
    } catch (e) { log(`simple/price skipped: ${(e as Error).message}`); }
  }

  // #3 pool discovery per LST/stable, then #4 one pools/multi refresh for the chosen venues.
  const tracked = tokens.filter((t) => t.kind !== 'ref');
  const poolsByMint = new Map<string, Pool[]>();
  const images = new Map<string, string>();
  // Provenance of every pool quote: a quote is stale if its response came from stale cache or is older
  // than the pools/multi refresh cadence (daily discovery data must not pass as a current price).
  const poolAge = new Map<string, { stale: boolean; fetchedAt: string }>();
  const quoteIsStale = (r: { stale: boolean; fetchedAt: string }) => r.stale || nowMs - Date.parse(r.fetchedAt) > TTL.poolsMulti;
  for (const t of tracked) {
    try {
      const r = note(await cg.tokenPools(t.mint));
      poolsByMint.set(t.mint, r.data);
      for (const [mint, image] of r.images) images.set(mint, image);
      for (const p of r.data) poolAge.set(p.address, { stale: quoteIsStale(r), fetchedAt: r.fetchedAt });
    } catch (e) { log(`pools for ${t.symbol} skipped: ${(e as Error).message}`); poolsByMint.set(t.mint, []); }
  }
  const chosen = selectPoolsForMulti(poolsByMint, tracked);
  let fresh: Pool[] = [];
  if (chosen.length) {
    try {
      const r = note(await cg.poolsMulti(chosen));
      fresh = r.data.filter((p) => chosen.includes(p.address));
      for (const [mint, image] of r.images) images.set(mint, image);
      for (const p of fresh) poolAge.set(p.address, { stale: quoteIsStale(r), fetchedAt: r.fetchedAt });
    } catch (e) { log(`pools/multi skipped: ${(e as Error).message}`); }
  }
  const freshByAddr = new Map(fresh.map((p) => [p.address, p]));
  const poolStale = (a: string) => poolAge.get(a)?.stale ?? true;

  const fairByMint = new Map(i.fairRates.map((f) => [f.mint, f]));
  const results = tokens.map((t) => {
    // Use the fresh pools/multi copy where available, discovery data otherwise (flagged stale by poolAge).
    const pools = (poolsByMint.get(t.mint) ?? []).map((p) => freshByAddr.get(p.address) ?? p);
    return buildToken({
      token: t,
      fair: fairByMint.get(t.mint) ?? null,
      price: prices.data.get(t.mint) ?? null,
      solUsd,
      aggregatedUsd: i.coinIds.has(t.mint) ? agg.get(i.coinIds.get(t.mint) as string) ?? null : null,
      aggregatedSolUsd: agg.get('solana') ?? null,
      pools,
      priceStale: prices.stale,
      poolStale,
    });
  });
  const snaps = results.map(({ snapshot }) => ({ ...snapshot, image: images.get(snapshot.mint) ?? null }));
  const marketStale = new Map(results.map((r) => [r.snapshot.mint, r.marketStale]));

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
    // Live samples are kept (31 days); modeled and market points are rebuilt every run.
    const prevSampled = (prev?.points ?? []).filter((p) => p.kind === 'sampled' && Date.parse(p.t) >= cutoff)
      .map((p) => ({ ...p, marketSource: p.marketSource ?? null, reserveUsd: p.reserveUsd ?? null }));
    const id = i.coinIds.get(t.mint);
    const usdByDay = id ? chart.get(id) : undefined;
    const today = i.now.toISOString().slice(0, 10);
    const inWindow = (d: string) => Date.parse(`${d}T00:00:00Z`) >= cutoff && d !== today;
    // Preserve each fresh side, but emit a gap only when both sides are usable.
    const mStale = marketStale.get(t.mint) ?? true;
    const fStale = t.kind === 'lst' && (fairByMint.get(t.mint)?.stale ?? true);
    const pv = snap.pricingVenue;
    const lstMarketSource: MarketSource | null = snap.marketMethod === 'pool-sol-quote' ? 'onchain-pool'
      : snap.marketMethod === 'aggregate-usd-ratio' ? 'aggregate'
      : snap.marketMethod === 'usd-ratio' ? 'usd-ratio' : null;
    const curSource: MarketSource | null = mStale ? null
      : t.kind === 'lst' ? lstMarketSource
      : snap.marketPriceUsd !== null ? 'aggregate' : null;
    const curMarket = mStale ? null : t.kind === 'lst' ? snap.marketRateInSol : snap.marketPriceUsd;
    const current: HistoryPoint = {
      t: i.now.toISOString(), fairRate: fStale ? null : snap.fairRate, marketRate: curMarket,
      discountPct: mStale || fStale ? null : snap.discountPct, kind: 'sampled', errorBandPct: null,
      marketSource: curMarket === null ? null : curSource,
      reserveUsd: curMarket !== null && curSource === 'onchain-pool' && t.kind === 'lst' ? pv?.reserveUsd ?? null : null,
      volume24hUsd: curSource === 'onchain-pool' ? pv?.volume24hUsd ?? null : null,
    };
    let points: HistoryPoint[];
    if (t.kind === 'lst') {
      const fair = fairByMint.get(t.mint);
      let sol: Map<string, number> | undefined;
      const solMarket = marketRateLst(allVenues(poolsByMint.get(t.mint) ?? [], t.mint), null, null);
      const solPool = solMarket.thin ? null : solMarket.poolAddress;
      if (solPool) {
        try { sol = closesByDay(note(await cg.poolOhlcvDay(solPool, t.mint, HISTORY_DAYS)).data); } catch (e) { log(`ohlcv ${t.symbol} skipped: ${(e as Error).message}`); }
      }
      /** Daily market close in SOL: on-chain pool OHLCV first, else aggregated USD ratio (market_chart). */
      const marketOn = (d: string): { rate: number; source: MarketSource } | null => {
        const fromPool = sol?.get(d);
        if (fromPool !== undefined) return { rate: fromPool, source: 'onchain-pool' };
        const u = usdByDay?.get(d); const s2 = solChart?.get(d);
        return u !== undefined && s2 !== undefined && s2 > 0 ? { rate: u / s2, source: 'aggregate' } : null;
      };
      const modeled: HistoryPoint[] = fair ? backfillFairValue(fair, i.timing).filter((p) => Date.parse(p.t) >= cutoff).map((p) => {
        const m = marketOn(p.t.slice(0, 10));
        return { ...p, kind: 'modeled' as const, fairRate: p.fairRate === null ? null : Number(p.fairRate.toFixed(9)), marketRate: m?.rate ?? null, discountPct: discountPct(m?.rate ?? null, p.fairRate), errorBandPct: p.errorBandPct === null ? null : round4(p.errorBandPct), marketSource: m?.source ?? null, reserveUsd: null };
      }) : [];
      // Daily market observations are kept even when there is no fair-value anchor (e.g. mSOL).
      const days = new Set([...(sol?.keys() ?? []), ...(usdByDay?.keys() ?? [])]);
      const market: HistoryPoint[] = [...days].filter(inWindow).sort().flatMap((d) => {
        const m = marketOn(d);
        return m ? [{ t: `${d}T00:00:00.000Z`, fairRate: null, marketRate: m.rate, discountPct: null, kind: 'market' as const, errorBandPct: null, marketSource: m.source, reserveUsd: null }] : [];
      });
      points = [...modeled, ...market, ...prevSampled, current];
    } else {
      // Stablecoins: daily CoinGecko aggregated closes (fair value is $1 by definition), labelled 'aggregate'
      // so they are not mistaken for Solana on-chain observations.
      const market: HistoryPoint[] = [...(usdByDay ?? new Map<string, number>()).entries()].filter(([d]) => inWindow(d))
        .map(([d, p]) => ({ t: `${d}T00:00:00.000Z`, fairRate: 1, marketRate: p, discountPct: stableDeviationPct(p), kind: 'market' as const, errorBandPct: null, marketSource: 'aggregate' as const, reserveUsd: null }));
      points = [...market, ...prevSampled.filter((point) => point.marketSource === 'aggregate'), current];
    }
    points.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    histories.push({ version: 1, mint: t.mint, symbol: t.symbol, points });
  }

  const latest: CollectOutput['latest'] = {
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

export interface WriteOpts {
  /** Live runs sign every JSON with `producer`; fixtures are written unsigned. Default true. */
  sign?: boolean;
  /** Extra top-level fields merged into every JSON (fixtures: sample + sampleNote). */
  extra?: Record<string, unknown>;
  /** Build reports with the SAMPLE banner. */
  sampleReport?: boolean;
}
export interface WriteResult { date: string; dailyPath: string; dailyCreated: boolean; reportPath: string; frozenReportPath: string; }

/** 'report/2026-12-12T1327Z.md' for a run at 2026-12-12T13:27:52Z. */
export function runReportName(generatedAt: string): string {
  return `${generatedAt.slice(0, 10)}T${generatedAt.slice(11, 13)}${generatedAt.slice(14, 16)}Z.md`;
}

/**
 * Write all outputs under root/data.
 * - latest.json + history/<symbol>.json every run; report/<date>T<HHMM>Z.md every run (never rewritten).
 * - Once per UTC day, together: the frozen report/<date>.md and the daily file history/<date>.json, which
 *   carries frozenReport {path, sha256}. The devnet memo hashes the daily file, so it binds the frozen report.
 *   A signed live daily file (and its frozen report) is never rewritten.
 */
export function writeOutputs(root: string, out: CollectOutput, opts: WriteOpts = {}): WriteResult {
  const data = resolve(root, 'data');
  const sign = opts.sign ?? true;
  const date = out.latest.generatedAt.slice(0, 10);
  const json = (x: object) => JSON.stringify({ ...(sign ? { producer: LIVE_PRODUCER } : {}), ...(opts.extra ?? {}), ...x }, null, 1) + '\n';
  const runReport = `report/${runReportName(out.latest.generatedAt)}`;
  const dailyReport = `report/${date}.md`;
  const reportText = buildReport(out.latest, { sample: opts.sampleReport });
  const latest: LatestFile = { ...out.latest, reports: { latest: runReport, daily: dailyReport } };

  const dailyPath = resolve(data, 'history', `${date}.json`);
  const frozenReportPath = resolve(data, dailyReport);
  // An unsigned daily file (demo/legacy) is replaced; a signed live daily file is never rewritten.
  const dailyCreated = !existsSync(dailyPath) || (sign ? !isLiveJson(readJson<unknown>(dailyPath)) : true);
  if (dailyCreated) {
    writeAtomic(frozenReportPath, reportText);
    const sha256 = createHash('sha256').update(reportText).digest('hex');
    const daily: DailyFile = { ...latest, frozenReport: { path: dailyReport, sha256 } };
    writeAtomic(dailyPath, json(daily));
  }
  const reportPath = resolve(data, runReport);
  if (!existsSync(reportPath)) writeAtomic(reportPath, reportText);
  writeAtomic(resolve(data, 'latest.json'), json(latest));
  for (const h of out.histories) writeAtomic(resolve(data, 'history', `${h.symbol}.json`), json(h));
  const dates = readdirSync(resolve(data, 'history'))
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.slice(0, -5))
    .filter((day) => existsSync(resolve(data, 'report', `${day}.md`)))
    .sort().reverse();
  writeAtomic(resolve(data, 'archive.json'), json({ version: 1, dates }));
  return { date, dailyPath, dailyCreated, reportPath, frozenReportPath };
}

/** Attest the daily file via lane C's exported attestDaily (dynamic import; skipped without a key). */
export async function maybeAttest(date: string, root: string, log: (m: string) => void): Promise<void> {
  if (!process.env.DEVNET_ATTESTER_KEY) { log('attest: DEVNET_ATTESTER_KEY not set, skipped'); return; }
  const daily = resolve(root, 'data/history', `${date}.json`);
  if (!existsSync(daily) || !isLiveJson(readJson<unknown>(daily))) { log('attest: daily file missing or not a signed live snapshot (SAMPLE/legacy), skipped'); return; }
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
  catch (e) { log(`epoch timing RPC failed, using slot-time estimate: ${(e as Error).message}`); timing = { epoch: fr.epochInfo.epoch, slotIndex: fr.epochInfo.slotIndex, slotsInEpoch: fr.epochInfo.slotsInEpoch, nowMs: now.getTime() }; }
  log(`fair rates: ${fairRates.length}/${TOKENS.filter((t) => t.kind === 'lst').length} LSTs, epoch ${fr.epoch}`);

  const budget = createBudget({ file: resolve(ROOT, 'data/budget.json') });
  const cg = createCoinGeckoClient({ budget, cacheDir: resolve(ROOT, 'data/cache') });
  // Only after the client exists (key present): a run that cannot fetch never touches data/.
  const q = quarantineLegacyData(ROOT, now);
  if (q.dir) log(`${q.reason}: moved ${q.moved.length} entries to ${q.dir.slice(ROOT.length + 1)}; live data starts fresh`);
  const coinIds = coinIdMap(TOKENS, readJson<CoinIdsFile>(resolve(ROOT, COIN_IDS_FILE)));

  const out = await collect({
    cg, tokens: TOKENS, coinIds, fairRates, now, log,
    timing,
    currentEpoch: fr.epoch,
    previousHistory: (s) => { const h = readJson<HistoryFile>(resolve(ROOT, 'data/history', `${s}.json`)); return isLiveJson(h) ? h : null; },
  });
  const w = writeOutputs(ROOT, out);
  log(`wrote data/latest.json, ${out.histories.length} history files, report ${w.date}; CoinGecko http=${cg.stats.httpCalls} cache=${cg.stats.cacheHits} stale=${cg.stats.staleServed}; budget ${out.latest.budget.callsToday}/${out.latest.budget.limit}`);
  await maybeAttest(w.date, ROOT, log);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[snapshot] failed: ${(e as Error).message}`); process.exit(1); });
}
