// Pure math for PegLens (data contract v1). No I/O.
// LST discount = market LST/SOL rate / fair rate - 1 (in %); stablecoin deviation = price - 1 (in %).
import type { FairRate, HistoryPoint, LatestFile, TokenMeta, TokenSnapshot, VenueQuote } from './types';

// Contract v1.1 additions (docs/data-contract.md). Kept here until src/core/types.ts adopts them.
export type MarketSource = 'onchain-pool' | 'usd-ratio' | 'aggregate';
export type HistoryPointV11 = Omit<HistoryPoint, 'kind'> & { kind: 'modeled' | 'sampled' | 'market'; marketSource: MarketSource | null; reserveUsd: number | null };
export interface HistoryFileV11 { version: 1; mint: string; symbol: string; points: HistoryPointV11[]; }
export interface ReportPaths { latest: string; daily: string; }
export type LatestFileV11 = LatestFile & { reports?: ReportPaths };
import type { Pool, TokenPrice } from './coingecko';
import { WSOL_MINT } from './coingecko';

/** Below this pool reserve the SOL quote is treated as thin (UI flags it; see SPEC risk 2). */
export const MIN_RESERVE_USD = 50_000;
export const MAX_VENUES = 3;

/** Round to 4 decimals of a percent (0.01 bp) so tiny float noise does not change the JSON. */
export function round4(x: number): number { return Math.round(x * 1e4) / 1e4; }

export function discountPct(marketRateInSol: number | null, fairRate: number | null): number | null {
  if (marketRateInSol === null || fairRate === null || !(fairRate > 0) || !Number.isFinite(marketRateInSol)) return null;
  return round4((marketRateInSol / fairRate - 1) * 100);
}

export function stableDeviationPct(priceUsd: number | null): number | null {
  if (priceUsd === null || !Number.isFinite(priceUsd)) return null;
  return round4((priceUsd - 1) * 100);
}

/** Price of `mint` in SOL from a pool that pairs it with wSOL (either orientation); null for other pairs. */
export function poolPriceInSol(pool: Pool, mint: string): number | null {
  if (pool.baseMint === mint && pool.quoteMint === WSOL_MINT) return pool.basePriceInQuote;
  if (pool.quoteMint === mint && pool.baseMint === WSOL_MINT) return pool.quotePriceInBase;
  return null;
}

/** USD price of the `mint` side of a pool. */
export function poolPriceUsd(pool: Pool, mint: string): number | null {
  if (pool.baseMint === mint) return pool.basePriceUsd;
  if (pool.quoteMint === mint) return pool.quotePriceUsd;
  return null;
}

export function involves(pool: Pool, mint: string): boolean {
  return pool.baseMint === mint || pool.quoteMint === mint;
}

export function toVenue(pool: Pool, mint: string): VenueQuote {
  return {
    poolAddress: pool.address,
    dex: pool.dex,
    priceInSol: poolPriceInSol(pool, mint),
    priceUsd: poolPriceUsd(pool, mint),
    reserveUsd: pool.reserveUsd,
    volume24hUsd: pool.volume24hUsd,
  };
}

const byReserveDesc = (a: { reserveUsd: number | null }, b: { reserveUsd: number | null }) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1);

/** Every pool that contains the token, deduplicated by address, as venues sorted by reserve desc. */
export function allVenues(pools: Pool[], mint: string): VenueQuote[] {
  const dedup = [...new Map(pools.filter((p) => involves(p, mint)).map((p) => [p.address, p])).values()];
  return dedup.map((p) => toVenue(p, mint)).sort(byReserveDesc);
}

/** Contract topVenues: the (at most) 3 highest-reserve pools containing the token, sorted by reserve desc. */
export function topVenues(venues: VenueQuote[]): VenueQuote[] {
  return [...venues].sort(byReserveDesc).slice(0, MAX_VENUES);
}

export interface MarketRate { rate: number | null; method: TokenSnapshot['marketMethod']; thin: boolean; poolAddress: string | null; }

/**
 * Market LST/SOL rate, chosen independently of the reserve ranking:
 * 1. Deepest SOL-quoted pool with reserve >= MIN_RESERVE_USD -> 'pool-sol-quote'.
 * 2. Else LST USD / wSOL USD from the same token_price response (same timestamp) -> 'usd-ratio'.
 * 3. Else the deepest thin SOL pool -> 'pool-sol-quote' with thin=true.
 */
export function marketRateLst(venues: VenueQuote[], lstUsd: number | null, solUsd: number | null): MarketRate {
  const sol = venues.filter((v) => v.priceInSol !== null && v.priceInSol > 0).sort(byReserveDesc);
  const liquid = sol.find((v) => (v.reserveUsd ?? 0) >= MIN_RESERVE_USD);
  if (liquid) return { rate: liquid.priceInSol, method: 'pool-sol-quote', thin: false, poolAddress: liquid.poolAddress };
  if (lstUsd !== null && solUsd !== null && solUsd > 0) return { rate: lstUsd / solUsd, method: 'usd-ratio', thin: sol.length > 0, poolAddress: null };
  if (sol[0]) return { rate: sol[0].priceInSol, method: 'pool-sol-quote', thin: true, poolAddress: sol[0].poolAddress };
  return { rate: null, method: null, thin: false, poolAddress: null };
}

export interface SnapshotInputs {
  token: TokenMeta;
  fair: FairRate | null;
  price: TokenPrice | null;           // #1
  solUsd: number | null;              // #1 wSOL
  aggregatedUsd: number | null;       // #2 (pass null when that response was stale)
  pools: Pool[];                      // #4 (or #3 when #4 is unavailable)
  priceStale: boolean;                // #1 response came from stale cache
  poolStale: (address: string) => boolean; // pool quote is older than its refresh cadence or from stale cache
}

/**
 * Contract row plus `pricingVenue`: the pool whose SOL quote priced the discount (null for usd-ratio,
 * stables and ref), carried separately from the reserve-ranked topVenues so both stay complete.
 * Extra JSON field until the shared contract adds it (see out file, CHANGES NEEDED).
 */
export type TokenRow = TokenSnapshot & { pricingVenue: VenueQuote | null };

export interface TokenResult { snapshot: TokenRow; pricingPool: string | null; marketStale: boolean; }

/** Build one contract row. `marketStale` tells the caller the market side must not be recorded as a new sample. */
export function buildToken(i: SnapshotInputs): TokenResult {
  const { token } = i;
  const venues = allVenues(i.pools, token.mint);
  const marketPriceUsd = i.price?.priceUsd ?? null;
  const base = { mint: token.mint, symbol: token.symbol, kind: token.kind, marketPriceUsd, aggregatedPriceUsd: i.aggregatedUsd };
  if (token.kind === 'lst') {
    const m = marketRateLst(venues, marketPriceUsd, i.solUsd);
    const fairRate = i.fair?.rate ?? null;
    const marketStale = m.method === 'pool-sol-quote' && m.poolAddress ? i.poolStale(m.poolAddress) : i.priceStale;
    return {
      snapshot: {
        ...base,
        topVenues: topVenues(venues),
        pricingVenue: m.poolAddress ? venues.find((v) => v.poolAddress === m.poolAddress) ?? null : null,
        fairRate,
        marketRateInSol: m.rate,
        marketMethod: m.method,
        discountPct: discountPct(m.rate, fairRate),
        stale: marketStale || (i.fair?.stale ?? true),
      },
      pricingPool: m.poolAddress,
      marketStale,
    };
  }
  const tv = topVenues(venues);
  if (token.kind === 'stable') {
    return { snapshot: { ...base, topVenues: tv, pricingVenue: null, fairRate: 1, marketRateInSol: null, marketMethod: marketPriceUsd === null ? null : 'usd', discountPct: stableDeviationPct(marketPriceUsd), stale: i.priceStale }, pricingPool: null, marketStale: i.priceStale };
  }
  return { snapshot: { ...base, topVenues: tv, pricingVenue: null, fairRate: null, marketRateInSol: null, marketMethod: marketPriceUsd === null ? null : 'usd', discountPct: null, stale: i.priceStale }, pricingPool: null, marketStale: i.priceStale };
}

export function buildTokenSnapshot(i: SnapshotInputs): TokenRow { return buildToken(i).snapshot; }

/** Pick pools for pools/multi: per token its top `perToken` pools by reserve plus, for LSTs, the pool that would price it. Max 30. */
export function selectPoolsForMulti(poolsByMint: Map<string, Pool[]>, tokens: TokenMeta[], perToken = 2): string[] {
  const out: string[] = [];
  const add = (a: string | null) => { if (a && !out.includes(a)) out.push(a); };
  for (const t of tokens) {
    const v = allVenues(poolsByMint.get(t.mint) ?? [], t.mint);
    if (t.kind === 'lst') add(marketRateLst(v, null, null).poolAddress);
    for (const x of v.slice(0, perToken)) add(x.poolAddress);
  }
  return out.slice(0, 30);
}
