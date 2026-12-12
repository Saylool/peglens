export type TokenKind = 'lst' | 'stable' | 'ref';
export interface TokenMeta { symbol: string; name: string; mint: string; kind: TokenKind; coingeckoId: string | null; fairValueAccount: string | null; program: 'spl' | 'sanctum-single' | 'sanctum-multi' | 'marinade' | null; }

// Lane A output (src/core/fairvalue.ts)
export interface FairRate { mint: string; rate: number; prevEpochRate: number | null; lastUpdateEpoch: number; currentEpoch: number; stale: boolean; source: string; /* account address */ }

export interface VenueQuote { poolAddress: string; dex: string; priceInSol: number | null; priceUsd: number | null; reserveUsd: number | null; volume24hUsd: number | null; }

export interface TokenSnapshot {
  mint: string; symbol: string; kind: TokenKind;
  fairRate: number | null;              // LST: SOL per token from chain; stable: 1.0 (USD); ref: null
  marketPriceUsd: number | null;        // CoinGecko onchain token_price
  aggregatedPriceUsd: number | null;    // CoinGecko /simple/price (may be null if cut)
  marketRateInSol: number | null;       // LST only
  marketMethod: 'pool-sol-quote' | 'usd-ratio' | 'usd' | null;
  discountPct: number | null;           // LST: marketRateInSol/fairRate - 1 (x100); stable: (price - 1)x100
  pricingVenue?: VenueQuote | null;     // the pool behind the discount (may differ from the 3 largest pools)
  topVenues: VenueQuote[];              // <=3, sorted by reserveUsd desc; reserve < $50k flagged by UI
  stale: boolean;
}

export interface LatestFile { version: 1; generatedAt: string; currentEpoch: number; solUsd: number | null; tokens: TokenSnapshot[]; budget: { callsToday: number; limit: number }; attribution: 'Data by CoinGecko API'; sample?: boolean; sampleNote?: string; }

// data/history/<symbol>.json  (one file per token, last 31 days, daily points + sampled points)
export interface HistoryPoint { t: string; fairRate: number | null; marketRate: number | null; discountPct: number | null; kind: 'modeled' | 'sampled'; errorBandPct: number | null; }
export interface HistoryFile { version: 1; mint: string; symbol: string; points: HistoryPoint[]; sample?: boolean; sampleNote?: string; }

// data/attest.json (lane C)
export interface Attestation { date: string; sha256: string; memo: string; signature: string; cluster: 'devnet'; explorerUrl: string; }
export interface AttestFile { version: 1; items: Attestation[]; }
