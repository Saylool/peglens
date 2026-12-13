// Pure math for PegLens (data contract v1). No I/O.
// LST discount = market LST/SOL rate / fair rate - 1 (in %); stablecoin deviation = price - 1 (in %).
import type { FairRate, HistoryPoint, TokenMeta, TokenSnapshot, VenueQuote } from './types';
import type { Pool, TokenPrice } from './coingecko';
import { TOKENS, WSOL_MINT } from './tokens';

/** Below this pool reserve the SOL quote is treated as thin (UI flags it; see SPEC risk 2). */
export const MIN_RESERVE_USD = 50_000;
export const MIN_LST_VOLUME_USD = 10_000;
export const MIN_STABLE_TURNOVER = 0.005;
export const MAX_VENUES = 3;
const MAX_MARKET_REFERENCE_DRIFT = 0.01;
export const FINDING_WINDOW_MS = 24 * 3600_000;

export function hasDeviation<T extends { discountPct: number | null }>(row: T): row is T & { discountPct: number } {
  return row.discountPct !== null && Number.isFinite(row.discountPct);
}

/** Resolve the actual SOL pricing venue, including older snapshots that only have topVenues. */
export function pricingVenue(token: TokenSnapshot): VenueQuote | null {
  if (token.marketMethod !== 'pool-sol-quote' || token.marketRateInSol === null) return null;
  return token.pricingVenue ?? token.topVenues.find((v) => v.priceInSol === token.marketRateInSol) ?? null;
}

function meetsPoolFloors({ reserveUsd, volume24hUsd }: {
  reserveUsd: number | null; volume24hUsd?: number | null;
}, minVolume: number, minTurnover = 0): boolean {
  return reserveUsd !== null && Number.isFinite(reserveUsd) && reserveUsd >= MIN_RESERVE_USD
    && typeof volume24hUsd === 'number' && Number.isFinite(volume24hUsd)
    && volume24hUsd >= Math.max(minVolume, reserveUsd * minTurnover);
}

export function rankLstQuotes(tokens: TokenSnapshot[]) {
  const ranked: (TokenSnapshot & { discountPct: number })[] = [];
  const indicative: TokenSnapshot[] = [];
  const unavailable: TokenSnapshot[] = [];
  for (const token of tokens) {
    if (token.kind !== 'lst') continue;
    const venue = pricingVenue(token);
    if (!token.stale && hasDeviation(token) && venue && meetsPoolFloors(venue, MIN_LST_VOLUME_USD)) {
      ranked.push(token);
    } else if (!token.stale && hasDeviation(token)) {
      indicative.push(token);
    } else {
      unavailable.push(token);
    }
  }
  return { ranked: ranked.sort((a, b) => a.discountPct - b.discountPct), indicative, unavailable };
}

export function isSplPeer(symbol: string): boolean {
  const program = TOKENS.find((token) => token.symbol === symbol)?.program;
  return program === 'spl' || program === 'sanctum-single' || program === 'sanctum-multi';
}

/** Require a cluster of at least three peers and a gap of at least 5 bps past its widest discount. */
export function compareLstDiscounts(
  focus: { symbol: string; discountPct: number } | undefined,
  peers: { symbol: string; discountPct: number }[],
) {
  if (!focus || peers.length < 3) return null;
  const discounts = peers.map((peer) => -peer.discountPct * 100);
  const low = Math.min(...discounts);
  const high = Math.max(...discounts);
  const gap = -focus.discountPct * 100;
  if (low <= 0 || high - low > 10 || gap - high < 5) return null;
  return {
    focus: `${focus.symbol} was ${gap.toFixed(1)} bps below its on-chain rate.`,
    peers: `The SPL/Sanctum peers (${peers.map((peer) => peer.symbol).join(', ')}) were ${low.toFixed(1)}–${high.toFixed(1)} bps below their on-chain rates.`,
  };
}

export function snapshotComparison(ranked: ReturnType<typeof rankLstQuotes>['ranked']) {
  return compareLstDiscounts(ranked.find((token) => token.symbol === 'mSOL'), ranked.filter((token) => isSplPeer(token.symbol)));
}

export function isDirectPoolSample(point: HistoryPoint): point is HistoryPoint & {
  fairRate: number; marketRate: number; discountPct: number; reserveUsd: number;
} {
  return point.kind === 'sampled' && point.marketSource === 'onchain-pool' && hasDeviation(point)
    && point.fairRate !== null && point.fairRate > 0 && Number.isFinite(point.fairRate)
    && point.marketRate !== null && point.marketRate > 0 && Number.isFinite(point.marketRate)
    && (point.volume24hUsd === undefined
      ? point.reserveUsd !== null && Number.isFinite(point.reserveUsd) && point.reserveUsd >= MIN_RESERVE_USD
      : meetsPoolFloors(point, MIN_LST_VOLUME_USD));
}

/** Older samples remain readable in charts. New findings require recorded volume for every point. */
export function isFindingSample(point: HistoryPoint): point is HistoryPoint & {
  fairRate: number; marketRate: number; discountPct: number; reserveUsd: number; volume24hUsd: number;
} {
  return isDirectPoolSample(point) && typeof point.volume24hUsd === 'number';
}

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

export function isScreenedStablePool(venue: VenueQuote, aggregateUsd: number | null): boolean {
  const { priceUsd } = venue;
  return meetsPoolFloors(venue, 100, MIN_STABLE_TURNOVER)
    && priceUsd !== null && Number.isFinite(priceUsd) && priceUsd > 0
    && (aggregateUsd === null || Math.abs(priceUsd / aggregateUsd - 1) <= 0.0025);
}

/** Stablecoin cards and reports can also use this on data published before the aggregate pricing policy. */
export function stableMarketView(token: TokenSnapshot): TokenSnapshot {
  const aggregate = token.aggregatedPriceUsd;
  const price = aggregate !== null && Number.isFinite(aggregate) && aggregate > 0 ? aggregate : null;
  return {
    ...token,
    marketPriceUsd: price,
    marketMethod: price === null ? null : 'aggregate-usd',
    discountPct: stableDeviationPct(price),
    topVenues: topVenues(token.topVenues.filter((venue) => isScreenedStablePool(venue, price))),
    stale: price === null,
  };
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

function agreesWithReference(rate: number, reference: number | null): boolean {
  return reference === null || Math.abs(rate / reference - 1) <= MAX_MARKET_REFERENCE_DRIFT;
}

export function isUsableSolQuote(venue: VenueQuote, reference: number | null): boolean {
  const rate = venue.priceInSol;
  return rate !== null && Number.isFinite(rate) && rate > 0
    && (venue.volume24hUsd ?? 0) > 0 && agreesWithReference(rate, reference);
}

function usdRatio(lstUsd: number | null, solUsd: number | null): number | null {
  return lstUsd !== null && lstUsd > 0 && solUsd !== null && solUsd > 0 ? lstUsd / solUsd : null;
}

/**
 * Prefer a liquid SOL pool with a usable quote, then a same-response on-chain USD ratio.
 * Use the aggregate USD ratio when the on-chain inputs are missing or disagree with it.
 * A thin SOL pool is the last resort when neither USD ratio is available.
 */
export function marketRateLst(venues: VenueQuote[], lstUsd: number | null, solUsd: number | null, aggregateRate: number | null = null): MarketRate {
  const sol = venues.filter((v) => isUsableSolQuote(v, aggregateRate)).sort(byReserveDesc);
  const liquid = sol.find((v) => meetsPoolFloors(v, MIN_LST_VOLUME_USD));
  if (liquid) return { rate: liquid.priceInSol, method: 'pool-sol-quote', thin: false, poolAddress: liquid.poolAddress };
  const onchainRate = usdRatio(lstUsd, solUsd);
  if (onchainRate !== null && agreesWithReference(onchainRate, aggregateRate)) return { rate: onchainRate, method: 'usd-ratio', thin: sol.length > 0, poolAddress: null };
  if (aggregateRate !== null) return { rate: aggregateRate, method: 'aggregate-usd-ratio', thin: sol.length > 0, poolAddress: null };
  if (sol[0]) return { rate: sol[0].priceInSol, method: 'pool-sol-quote', thin: true, poolAddress: sol[0].poolAddress };
  return { rate: null, method: null, thin: false, poolAddress: null };
}

export interface SnapshotInputs {
  token: TokenMeta;
  fair: FairRate | null;
  price: TokenPrice | null;           // #1
  solUsd: number | null;              // #1 wSOL
  aggregatedUsd: number | null;       // #2 (pass null when that response was stale)
  aggregatedSolUsd: number | null;    // #2 SOL from the same response
  pools: Pool[];                      // #4 (or #3 when #4 is unavailable)
  priceStale: boolean;                // #1 response came from stale cache
  poolStale: (address: string) => boolean; // pool quote is older than its refresh cadence or from stale cache
}

export interface TokenResult { snapshot: TokenSnapshot; pricingPool: string | null; marketStale: boolean; }

/** Build one contract row. `marketStale` tells the caller the market side must not be recorded as a new sample. */
export function buildToken(i: SnapshotInputs): TokenResult {
  const { token } = i;
  const venues = allVenues(i.pools, token.mint);
  const marketPriceUsd = i.price?.priceUsd ?? null;
  const base = { mint: token.mint, symbol: token.symbol, kind: token.kind, marketPriceUsd, aggregatedPriceUsd: i.aggregatedUsd };
  if (token.kind === 'lst') {
    const aggregateRate = usdRatio(i.aggregatedUsd, i.aggregatedSolUsd);
    const m = marketRateLst(venues, marketPriceUsd, i.solUsd, aggregateRate);
    const fairRate = i.fair?.rate ?? null;
    const marketStale = m.poolAddress ? i.poolStale(m.poolAddress) : m.method !== 'aggregate-usd-ratio' && i.priceStale;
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
  if (token.kind === 'stable') {
    const snapshot = stableMarketView({ ...base, topVenues: venues, pricingVenue: null, fairRate: 1,
      marketRateInSol: null, marketMethod: null, discountPct: null, stale: true });
    return { snapshot, pricingPool: null, marketStale: snapshot.stale };
  }
  return { snapshot: { ...base, topVenues: topVenues(venues), pricingVenue: null, fairRate: null, marketRateInSol: null, marketMethod: marketPriceUsd === null ? null : 'usd', discountPct: null, stale: i.priceStale }, pricingPool: null, marketStale: i.priceStale };
}

export function buildTokenSnapshot(i: SnapshotInputs): TokenSnapshot { return buildToken(i).snapshot; }

/** Pick pools for pools/multi: per token its top `perToken` pools by reserve plus, for LSTs, the pool that would price it. Max 30. */
export function selectPoolsForMulti(poolsByMint: Map<string, Pool[]>, tokens: TokenMeta[], perToken = 2): string[] {
  const out: string[] = [];
  const add = (a: string | null) => { if (a && !out.includes(a)) out.push(a); };
  for (const t of tokens) {
    const v = allVenues(poolsByMint.get(t.mint) ?? [], t.mint);
    if (t.kind === 'lst') add(marketRateLst(v, null, null).poolAddress);
    const eligible = t.kind === 'stable' ? v.filter((venue) => isScreenedStablePool(venue, null)) : v;
    for (const x of eligible.slice(0, perToken)) add(x.poolAddress);
  }
  return out.slice(0, 30);
}
