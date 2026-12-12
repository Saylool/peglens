// Pure math for PegLens (data contract v1). No I/O.
// LST discount = market LST/SOL rate / fair rate - 1 (in %); stablecoin deviation = price - 1 (in %).
import type { FairRate, TokenMeta, TokenSnapshot, VenueQuote } from './types';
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

/** Top venues for a token: pools containing it, sorted by reserve desc, at most 3. LSTs prefer SOL-quoted pools. */
export function topVenues(pools: Pool[], mint: string, kind: TokenMeta['kind']): VenueQuote[] {
  const mine = pools.filter((p) => involves(p, mint));
  const dedup = [...new Map(mine.map((p) => [p.address, p])).values()];
  const venues = dedup.map((p) => toVenue(p, mint)).sort(byReserveDesc);
  if (kind !== 'lst') return venues.slice(0, MAX_VENUES);
  const sol = venues.filter((v) => v.priceInSol !== null);
  const rest = venues.filter((v) => v.priceInSol === null);
  return [...sol, ...rest].slice(0, MAX_VENUES);
}

export interface MarketRate { rate: number | null; method: TokenSnapshot['marketMethod']; thin: boolean; }

/**
 * Market LST/SOL rate.
 * 1. Deepest SOL-quoted pool with reserve >= MIN_RESERVE_USD -> 'pool-sol-quote'.
 * 2. Else LST USD / wSOL USD from the same token_price response (same timestamp) -> 'usd-ratio'.
 * 3. Else the deepest thin SOL pool -> 'pool-sol-quote' with thin=true.
 */
export function marketRateLst(venues: VenueQuote[], lstUsd: number | null, solUsd: number | null): MarketRate {
  const sol = venues.filter((v) => v.priceInSol !== null && v.priceInSol > 0).sort(byReserveDesc);
  const liquid = sol.find((v) => (v.reserveUsd ?? 0) >= MIN_RESERVE_USD);
  if (liquid) return { rate: liquid.priceInSol, method: 'pool-sol-quote', thin: false };
  if (lstUsd !== null && solUsd !== null && solUsd > 0) return { rate: lstUsd / solUsd, method: 'usd-ratio', thin: sol.length > 0 };
  if (sol[0]) return { rate: sol[0].priceInSol, method: 'pool-sol-quote', thin: true };
  return { rate: null, method: null, thin: false };
}

export interface SnapshotInputs {
  token: TokenMeta;
  fair: FairRate | null;
  price: TokenPrice | null;           // #1
  solUsd: number | null;              // #1 wSOL
  aggregatedUsd: number | null;       // #2
  pools: Pool[];                      // #4 (or #3 when #4 is unavailable)
  cgStale: boolean;                   // any CoinGecko input served from stale cache
}

export function buildTokenSnapshot(i: SnapshotInputs): TokenSnapshot {
  const { token } = i;
  const venues = topVenues(i.pools, token.mint, token.kind);
  const marketPriceUsd = i.price?.priceUsd ?? null;
  const base = { mint: token.mint, symbol: token.symbol, kind: token.kind, marketPriceUsd, aggregatedPriceUsd: i.aggregatedUsd, topVenues: venues };
  if (token.kind === 'lst') {
    const m = marketRateLst(venues, marketPriceUsd, i.solUsd);
    const fairRate = i.fair?.rate ?? null;
    return {
      ...base,
      fairRate,
      marketRateInSol: m.rate,
      marketMethod: m.method,
      discountPct: discountPct(m.rate, fairRate),
      stale: i.cgStale || (i.fair?.stale ?? true),
    };
  }
  if (token.kind === 'stable') {
    return { ...base, fairRate: 1, marketRateInSol: null, marketMethod: marketPriceUsd === null ? null : 'usd', discountPct: stableDeviationPct(marketPriceUsd), stale: i.cgStale };
  }
  return { ...base, fairRate: null, marketRateInSol: null, marketMethod: marketPriceUsd === null ? null : 'usd', discountPct: null, stale: i.cgStale };
}

/** Pick pools for pools/multi: per token the top `perToken` pools (LSTs: SOL-quoted first). Max 30 total. */
export function selectPoolsForMulti(poolsByMint: Map<string, Pool[]>, tokens: TokenMeta[], perToken = 2): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    const v = topVenues(poolsByMint.get(t.mint) ?? [], t.mint, t.kind).slice(0, perToken);
    for (const x of v) if (!out.includes(x.poolAddress)) out.push(x.poolAddress);
  }
  return out.slice(0, 30);
}
