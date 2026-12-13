import { describe, expect, it } from 'vitest';
import { allVenues, buildToken, buildTokenSnapshot, discountPct, marketRateLst, poolPriceInSol, rankLstQuotes, selectPoolsForMulti, stableDeviationPct, topVenues, type SnapshotInputs } from '../src/core/compute';
import { WSOL_MINT, type Pool } from '../src/core/coingecko';
import { buildReport } from '../src/core/report';
import { TOKENS } from '../src/core/tokens';
import type { FairRate, LatestFile, TokenSnapshot } from '../src/core/types';

const JITO = TOKENS.find((t) => t.symbol === 'jitoSOL')!;
const USDC = TOKENS.find((t) => t.symbol === 'USDC')!;
const pool = (p: Partial<Pool>): Pool => ({ address: 'P', dex: 'orca', baseMint: JITO.mint, quoteMint: WSOL_MINT, basePriceUsd: null, quotePriceUsd: null, basePriceInQuote: null, quotePriceInBase: null, reserveUsd: null, volume24hUsd: 10_000, ...p });
const fair: FairRate = { mint: JITO.mint, rate: 1.316346, prevEpochRate: 1.3159, lastUpdateEpoch: 1112, currentEpoch: 1112, stale: false, source: JITO.fairValueAccount! };
const inputs = (o: Partial<SnapshotInputs>): SnapshotInputs => ({ token: JITO, fair, price: null, solUsd: 142.37, aggregatedUsd: null, aggregatedSolUsd: null, pools: [], priceStale: false, poolStale: () => false, ...o });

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

  it('prefers a liquid SOL pool (>= $50k inclusive), else USD ratio, else a thin SOL pool', () => {
    const liquid = allVenues([pool({ address: 'A', basePriceInQuote: 1.3117, reserveUsd: 50_000 }), pool({ address: 'B', basePriceInQuote: 1.30, reserveUsd: 2e4 })], JITO.mint);
    expect(marketRateLst(liquid, 186, 142)).toEqual({ rate: 1.3117, method: 'pool-sol-quote', thin: false, poolAddress: 'A' });
    const thin = allVenues([pool({ address: 'B', basePriceInQuote: 1.30, reserveUsd: 2e4 })], JITO.mint);
    const r = marketRateLst(thin, 170.5, 142);
    expect(r.method).toBe('usd-ratio');
    expect(r.poolAddress).toBeNull();
    expect(r.rate).toBeCloseTo(170.5 / 142, 10);
    expect(marketRateLst(thin, null, 142)).toEqual({ rate: 1.30, method: 'pool-sol-quote', thin: true, poolAddress: 'B' });
    expect(marketRateLst([], null, null)).toEqual({ rate: null, method: null, thin: false, poolAddress: null });
  });

  it('ignores the high-reserve BNSOL quote with zero volume and keeps the same-response on-chain ratio', () => {
    const bnsol = TOKENS.find((t) => t.symbol === 'BNSOL')!;
    const inactive = [pool({ baseMint: bnsol.mint, basePriceInQuote: 1.0811473649, reserveUsd: 621123.2699, volume24hUsd: 0 })];
    const venues = allVenues(inactive, bnsol.mint);
    const r = marketRateLst(venues, 66.47326037220677, 58.01452962585754, 66.34 / 57.98);
    expect(r).toMatchObject({ method: 'usd-ratio', rate: 66.47326037220677 / 58.01452962585754, poolAddress: null });
    expect(marketRateLst(venues, null, null).rate).toBeNull();
  });

  it('selects the deepest qualifying SOL quote and keeps the legacy low-volume quote out of the rank', () => {
    const thinActivity = pool({ address: 'byreal', basePriceInQuote: 1.1828, reserveUsd: 1_505_229, volume24hUsd: 1_098.73 });
    const active = pool({ address: 'active', basePriceInQuote: 1.183, reserveUsd: 75_000, volume24hUsd: 10_000 });
    const { snapshot } = buildToken(inputs({ pools: [thinActivity, active] }));
    expect(snapshot.pricingVenue?.poolAddress).toBe('active');
    expect(rankLstQuotes([snapshot]).ranked).toHaveLength(1);
    const legacy = { ...snapshot, marketRateInSol: thinActivity.basePriceInQuote, pricingVenue: snapshot.topVenues[0] };
    expect(rankLstQuotes([legacy]).indicative).toEqual([legacy]);
    expect(rankLstQuotes([{ ...legacy, pricingVenue: { ...legacy.pricingVenue, volume24hUsd: null } }]).ranked).toHaveLength(0);
  });

  it('falls back to the aggregate when the active hSOL pool and on-chain USD ratio both diverge', () => {
    const hsol = TOKENS.find((t) => t.symbol === 'hSOL')!;
    const r = buildToken(inputs({
      token: hsol,
      fair: { ...fair, mint: hsol.mint, rate: 1.200660583767 },
      pools: [pool({ baseMint: hsol.mint, basePriceInQuote: 1.1758725839, reserveUsd: 1108093.0653, volume24hUsd: 171500.667304386 })],
      price: { mint: hsol.mint, priceUsd: 68.30327168993615, reserveUsd: null, volume24hUsd: null },
      solUsd: 58.01452962585754,
      aggregatedUsd: 69.66,
      aggregatedSolUsd: 57.98,
      priceStale: true,
    }));
    expect(r.snapshot).toMatchObject({
      marketRateInSol: 69.66 / 57.98, marketMethod: 'aggregate-usd-ratio', pricingVenue: null,
      discountPct: 0.0656, stale: false,
    });
    expect(r.snapshot.topVenues).toHaveLength(1);
    expect(r.marketStale).toBe(false);
  });
});

describe('top venues keep the contract reserve order (fix 6)', () => {
  const mixed = [
    pool({ address: 'U', quoteMint: USDC.mint, reserveUsd: 9e6, basePriceUsd: 187 }),
    pool({ address: 'A', basePriceInQuote: 1.31, reserveUsd: 1e6 }),
    pool({ address: 'B', basePriceInQuote: 1.311, reserveUsd: 3e6 }),
    pool({ address: 'B', basePriceInQuote: 1.311, reserveUsd: 3e6 }),
    pool({ address: 'C', basePriceInQuote: 1.31, reserveUsd: 2e6 }),
    pool({ address: 'X', baseMint: 'other', quoteMint: WSOL_MINT, reserveUsd: 1e9 }),
  ];
  it('highest-reserve venue (a USDC pool) stays first; pricing pool chosen separately', () => {
    const s = buildTokenSnapshot(inputs({ pools: mixed }));
    expect(s.topVenues.map((v) => v.poolAddress)).toEqual(['U', 'B', 'C']);
    expect(s.marketRateInSol).toBe(1.311); // deepest SOL pool B, not the USDC pool
  });
  it('pricing pool outside the top 3: topVenues keeps the 3 real reserves, pricingVenue is carried separately (round 2 fix 3)', () => {
    const pools = [
      pool({ address: 'U1', quoteMint: USDC.mint, reserveUsd: 9e6 }),
      pool({ address: 'U2', quoteMint: USDC.mint, reserveUsd: 6e6 }),
      pool({ address: 'U3', quoteMint: USDC.mint, reserveUsd: 3e6 }),
      pool({ address: 'S', basePriceInQuote: 1.312, reserveUsd: 6e4 }),
    ];
    const r = buildToken(inputs({ pools }));
    expect(r.pricingPool).toBe('S');
    expect(r.snapshot.topVenues.map((v) => v.reserveUsd)).toEqual([9e6, 6e6, 3e6]);
    expect(r.snapshot.pricingVenue).toMatchObject({ poolAddress: 'S', reserveUsd: 6e4, priceInSol: 1.312 });
    expect(r.snapshot.marketRateInSol).toBe(1.312);
    expect(topVenues(allVenues(pools, JITO.mint)).map((v) => v.poolAddress)).toEqual(['U1', 'U2', 'U3']);
    const md = buildReport({ version: 1, generatedAt: '2026-12-12T00:00:00Z', currentEpoch: 1, solUsd: 140, tokens: [{ ...r.snapshot, fairRate: 1.32, discountPct: -0.6 }], budget: { callsToday: 0, limit: 250 }, attribution: 'Data by CoinGecko API' });
    expect(md).toContain('Ranked · orca SOL pool | $60k');
  });
  it('usd-ratio and stablecoin rows have pricingVenue null', () => {
    expect(buildToken(inputs({ price: { mint: JITO.mint, priceUsd: 186, reserveUsd: null, volume24hUsd: null } })).snapshot.pricingVenue).toBeNull();
    expect(buildToken(inputs({ token: USDC })).snapshot.pricingVenue).toBeNull();
  });
  it('pools/multi selection includes the pricing pool and the top reserves', () => {
    expect(selectPoolsForMulti(new Map([[JITO.mint, mixed]]), [JITO], 2)).toEqual(['B', 'U']);
  });
});

describe('token snapshot staleness (fix 3)', () => {
  const p = [pool({ address: 'A', basePriceInQuote: 1.311739, basePriceUsd: 186.75, reserveUsd: 4.2e6 })];
  it('fresh pool quote -> not stale', () => {
    const r = buildToken(inputs({ pools: p }));
    expect(r.snapshot.marketMethod).toBe('pool-sol-quote');
    expect(r.snapshot.discountPct).toBeCloseTo(-0.35, 2);
    expect(r.snapshot.topVenues[0].priceUsd).toBe(186.75);
    expect(r.snapshot.stale).toBe(false);
    expect(r.marketStale).toBe(false);
  });
  it('stale pricing pool -> row stale and market side flagged', () => {
    const r = buildToken(inputs({ pools: p, poolStale: (a) => a === 'A' }));
    expect(r.snapshot.stale).toBe(true);
    expect(r.marketStale).toBe(true);
  });
  it('usd-ratio follows the token_price staleness', () => {
    const r = buildToken(inputs({ price: { mint: JITO.mint, priceUsd: 186, reserveUsd: null, volume24hUsd: null }, priceStale: true }));
    expect(r.snapshot.marketMethod).toBe('usd-ratio');
    expect(r.marketStale).toBe(true);
  });
  it('missing fair rate -> null discount and stale', () => {
    const s = buildTokenSnapshot(inputs({ fair: null }));
    expect(s.discountPct).toBeNull();
    expect(s.stale).toBe(true);
  });
  it('stablecoin snapshot uses the aggregate price and removes phantom reserves and outlier pool prints', () => {
    const market = inputs({ token: USDC, fair: null, aggregatedUsd: 0.9998,
      price: { mint: USDC.mint, priceUsd: 0.99, reserveUsd: null, volume24hUsd: null }, priceStale: true,
      pools: [
        pool({ address: 'good', baseMint: USDC.mint, basePriceUsd: 0.9997, reserveUsd: 1e6, volume24hUsd: 5000 }),
        pool({ address: 'phantom', baseMint: USDC.mint, basePriceUsd: 0.9982949552, reserveUsd: 3_059_677_970, volume24hUsd: 400_692 }),
        pool({ address: 'outlier', baseMint: USDC.mint, basePriceUsd: 0.99, reserveUsd: 1e6, volume24hUsd: 5000 }),
      ] });
    const s = buildTokenSnapshot(market);
    expect(s).toMatchObject({ fairRate: 1, marketMethod: 'aggregate-usd', marketPriceUsd: 0.9998, marketRateInSol: null, stale: false });
    expect(s.discountPct).toBeCloseTo(-0.02, 6);
    expect(s.topVenues.map(({ poolAddress }) => poolAddress)).toEqual(['good']);
    const older = { ...s, topVenues: allVenues(market.pools, USDC.mint) };
    const snapshot: Omit<LatestFile, 'reports'> = { version: 1, generatedAt: '2026-12-13T10:02:00Z', currentEpoch: 1113,
      solUsd: 58, tokens: [older], budget: { callsToday: 0, limit: 250 }, attribution: 'Data by CoinGecko API' };
    const report = buildReport(snapshot);
    expect(report).toContain('CoinGecko aggregate USD | $1.0M (screened pool context)');
    expect(report).not.toMatch(/\$3059|\$3\.06B/);
    const large = { ...s, topVenues: [{ ...s.topVenues[0], reserveUsd: 1.2e9, volume24hUsd: 6e6 }] };
    expect(buildReport({ ...snapshot, tokens: [large] })).toContain('$1.20B (screened pool context)');
    expect(buildTokenSnapshot({ ...market, aggregatedUsd: null })).toMatchObject({
      marketPriceUsd: null, marketMethod: null, discountPct: null,
    });
  });
});

describe('daily report discount sign (fix 9)', () => {
  const row = (symbol: string, d: number, reserve = 1e6): TokenSnapshot => {
    const rate = 1.2 * (1 + d / 100);
    const venue = { poolAddress: symbol, dex: 'orca', priceInSol: rate, priceUsd: null, reserveUsd: reserve, volume24hUsd: 10_000 };
    return { mint: symbol, symbol, kind: 'lst', fairRate: 1.2, marketPriceUsd: null, aggregatedPriceUsd: null, marketRateInSol: rate, marketMethod: 'pool-sol-quote', discountPct: d, pricingVenue: venue, topVenues: [venue], stale: false };
  };
  const latest = (tokens: TokenSnapshot[]): Omit<LatestFile, 'reports'> => ({ version: 1, generatedAt: '2026-12-12T00:00:00Z', currentEpoch: 1, solUsd: 140, tokens, budget: { callsToday: 0, limit: 250 }, attribution: 'Data by CoinGecko API' });
  it('ranks direct pool quotes and excludes larger USD ratios, thin, inactive and stale quotes', () => {
    const valid = row('B', -0.3);
    const legacy = { ...row('legacy', -0.2), pricingVenue: null };
    const zero = row('inactive', -2);
    zero.pricingVenue!.volume24hUsd = 0;
    const ratio = { ...row('fallback', -3), marketMethod: 'usd-ratio' as const, pricingVenue: null };
    const tokens = [row('A', 0.4), ratio, valid, row('thin', -1.2, 2e4), zero, { ...row('stale', -4), stale: true }, legacy];
    const { ranked, indicative, unavailable } = rankLstQuotes(tokens);
    expect(ranked.map((item) => item.symbol)).toEqual(['B', 'legacy', 'A']);
    expect(indicative.map((item) => item.symbol)).toEqual(['fallback', 'thin', 'inactive']);
    expect(unavailable.map((item) => item.symbol)).toEqual(['stale']);
    const md = buildReport(latest(tokens));
    expect(md).toContain('Widest ranked SOL pool discount: **B -0.30%**');
    expect(md).toContain('Indicative · on-chain USD ratio');
    expect(md).toContain('Quoted above fair value: A +0.40%');
  });
  it('all at par or premium: no discount headline', () => {
    const md = buildReport(latest([row('A', 0.4), row('B', 0.1), row('C', 0)]));
    expect(md).not.toContain('Widest ranked SOL pool discount');
    expect(md).toContain('All ranked SOL pool quotes were at or above');
    expect(md).toContain('Quoted above fair value: B +0.10%, A +0.40%');
  });
});
