import { describe, expect, it } from 'vitest';
import { buildTokenSnapshot, discountPct, marketRateLst, poolPriceInSol, selectPoolsForMulti, stableDeviationPct, topVenues } from '../src/core/compute';
import { WSOL_MINT, type Pool } from '../src/core/coingecko';
import { TOKENS } from '../src/core/tokens';
import type { FairRate } from '../src/core/types';

const JITO = TOKENS.find((t) => t.symbol === 'jitoSOL')!;
const USDC = TOKENS.find((t) => t.symbol === 'USDC')!;
const pool = (p: Partial<Pool>): Pool => ({ address: 'P', dex: 'orca', baseMint: JITO.mint, quoteMint: WSOL_MINT, basePriceUsd: null, quotePriceUsd: null, basePriceInQuote: null, quotePriceInBase: null, reserveUsd: null, volume24hUsd: null, ...p });
const fair: FairRate = { mint: JITO.mint, rate: 1.316346, prevEpochRate: 1.3159, lastUpdateEpoch: 1112, currentEpoch: 1112, stale: false, source: JITO.fairValueAccount! };

describe('discount math', () => {
  it('known in/out pairs', () => {
    expect(discountPct(1.311739, 1.316346)).toBeCloseTo(-0.35, 2);
    expect(discountPct(1.186317, 1.184777)).toBeCloseTo(0.13, 2);
    expect(discountPct(1.2, 1.2)).toBe(0);
    expect(discountPct(0.99, 1)).toBe(-1);
    expect(discountPct(null, 1.2)).toBeNull();
    expect(discountPct(1.2, null)).toBeNull();
    expect(discountPct(1.2, 0)).toBeNull();
  });
  it('rounds to 0.0001 percent', () => {
    expect(discountPct(1.0000001234, 1)).toBe(0);
    expect(discountPct(1.000012345, 1)).toBe(0.0012);
  });
  it('stable deviation', () => {
    expect(stableDeviationPct(0.9997)).toBeCloseTo(-0.03, 6);
    expect(stableDeviationPct(1.0018)).toBeCloseTo(0.18, 6);
    expect(stableDeviationPct(null)).toBeNull();
  });
});

describe('pool SOL quote', () => {
  it('handles both orientations and ignores non-SOL pairs', () => {
    expect(poolPriceInSol(pool({ basePriceInQuote: 1.31 }), JITO.mint)).toBe(1.31);
    expect(poolPriceInSol(pool({ baseMint: WSOL_MINT, quoteMint: JITO.mint, quotePriceInBase: 1.32 }), JITO.mint)).toBe(1.32);
    expect(poolPriceInSol(pool({ quoteMint: USDC.mint, basePriceInQuote: 187 }), JITO.mint)).toBeNull();
  });

  it('prefers a liquid SOL pool, else USD ratio, else a thin SOL pool', () => {
    const liquid = topVenues([pool({ address: 'A', basePriceInQuote: 1.3117, reserveUsd: 4e6 }), pool({ address: 'B', basePriceInQuote: 1.30, reserveUsd: 2e4 })], JITO.mint, 'lst');
    expect(marketRateLst(liquid, 186, 142)).toEqual({ rate: 1.3117, method: 'pool-sol-quote', thin: false });
    const thin = topVenues([pool({ address: 'B', basePriceInQuote: 1.30, reserveUsd: 2e4 })], JITO.mint, 'lst');
    const r = marketRateLst(thin, 170.5, 142);
    expect(r.method).toBe('usd-ratio');
    expect(r.rate).toBeCloseTo(170.5 / 142, 10);
    expect(marketRateLst(thin, null, 142)).toEqual({ rate: 1.30, method: 'pool-sol-quote', thin: true });
    expect(marketRateLst([], null, null)).toEqual({ rate: null, method: null, thin: false });
  });

  it('top venues: <=3, SOL pools first for LSTs, sorted by reserve, deduped', () => {
    const pools = [
      pool({ address: 'U', quoteMint: USDC.mint, reserveUsd: 9e6 }),
      pool({ address: 'A', basePriceInQuote: 1.31, reserveUsd: 1e6 }),
      pool({ address: 'B', basePriceInQuote: 1.31, reserveUsd: 3e6 }),
      pool({ address: 'B', basePriceInQuote: 1.31, reserveUsd: 3e6 }),
      pool({ address: 'C', basePriceInQuote: 1.31, reserveUsd: 2e6 }),
      pool({ address: 'X', baseMint: 'other', quoteMint: WSOL_MINT, reserveUsd: 1e9 }),
    ];
    expect(topVenues(pools, JITO.mint, 'lst').map((v) => v.poolAddress)).toEqual(['B', 'C', 'A']);
    expect(selectPoolsForMulti(new Map([[JITO.mint, pools]]), [JITO], 2)).toEqual(['B', 'C']);
  });
});

describe('token snapshot', () => {
  it('LST snapshot uses fair rate and pool quote', () => {
    const s = buildTokenSnapshot({ token: JITO, fair, price: { mint: JITO.mint, priceUsd: 186.75, reserveUsd: null, volume24hUsd: null }, solUsd: 142.37, aggregatedUsd: 186.8, pools: [pool({ basePriceInQuote: 1.311739, basePriceUsd: 186.75, reserveUsd: 4.2e6 })], cgStale: false });
    expect(s.marketMethod).toBe('pool-sol-quote');
    expect(s.discountPct).toBeCloseTo(-0.35, 2);
    expect(s.topVenues[0].priceUsd).toBe(186.75);
    expect(s.stale).toBe(false);
  });
  it('missing fair rate -> null discount and stale', () => {
    const s = buildTokenSnapshot({ token: JITO, fair: null, price: null, solUsd: null, aggregatedUsd: null, pools: [], cgStale: false });
    expect(s.discountPct).toBeNull();
    expect(s.stale).toBe(true);
  });
  it('stablecoin snapshot: fair 1, deviation, method usd', () => {
    const s = buildTokenSnapshot({ token: USDC, fair: null, price: { mint: USDC.mint, priceUsd: 0.9991, reserveUsd: null, volume24hUsd: null }, solUsd: 142, aggregatedUsd: null, pools: [], cgStale: true });
    expect(s).toMatchObject({ fairRate: 1, marketMethod: 'usd', marketRateInSol: null, stale: true });
    expect(s.discountPct).toBeCloseTo(-0.09, 6);
  });
});
