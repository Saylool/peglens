export type TokenKind = 'lst' | 'stable' | 'ref';
export interface TokenMeta { symbol: string; name: string; mint: string; kind: TokenKind; coingeckoId: string | null; fairValueAccount: string | null; program: 'spl' | 'sanctum-single' | 'sanctum-multi' | 'marinade' | null; image?: string | null; }

export const LIVE_PRODUCER = 'peglens-snapshot/v1';

interface SnapshotMetadata {
  producer?: typeof LIVE_PRODUCER;
  sample?: true;
  sampleNote?: string;
}

// Lane A output (src/core/fairvalue.ts)
export interface FairRate { mint: string; rate: number; prevEpochRate: number | null; lastUpdateEpoch: number; currentEpoch: number; stale: boolean; source: string; /* account address */ }

export interface VenueQuote { poolAddress: string; dex: string; priceInSol: number | null; priceUsd: number | null; reserveUsd: number | null; volume24hUsd: number | null; }

export interface TokenSnapshot extends Pick<TokenMeta, 'image'> {
  mint: string; symbol: string; kind: TokenKind;
  fairRate: number | null;              // LST: SOL per token from chain; stable: 1.0 (USD); ref: null
  marketPriceUsd: number | null;        // Stable: CoinGecko aggregate; LST/ref: on-chain token_price
  aggregatedPriceUsd: number | null;    // CoinGecko /simple/price (may be null if cut)
  marketRateInSol: number | null;       // LST only
  marketMethod: 'pool-sol-quote' | 'usd-ratio' | 'aggregate-usd-ratio' | 'aggregate-usd' | 'usd' | null;
  discountPct: number | null;           // LST: marketRateInSol/fairRate - 1 (x100); stable: (price - 1)x100
  pricingVenue: VenueQuote | null;      // the pool behind the SOL quote, which may be outside topVenues
  topVenues: VenueQuote[];              // <=3, sorted by reserveUsd desc; reserve < $50k flagged by UI
  stale: boolean;
}

export interface LatestFile extends SnapshotMetadata {
  version: 1;
  generatedAt: string;
  currentEpoch: number;
  solUsd: number | null;
  tokens: TokenSnapshot[];
  budget: { callsToday: number; limit: number };
  attribution: 'Data by CoinGecko API';
  reports: { latest: string; daily: string };
}

export interface DailyFile extends LatestFile {
  frozenReport: { path: string; sha256: string };
}

export interface DailyArchive {
  version: 1;
  dates: string[];
}

// data/history/<symbol>.json  (one file per token, last 31 days, daily points + sampled points)
export type MarketSource = 'onchain-pool' | 'usd-ratio' | 'aggregate';
export interface HistoryPoint {
  t: string;
  fairRate: number | null;
  marketRate: number | null;
  discountPct: number | null;
  kind: 'modeled' | 'sampled' | 'market';
  errorBandPct: number | null;
  marketSource: MarketSource | null;
  reserveUsd: number | null;
  volume24hUsd?: number | null; // sampled SOL venue volume. Absent in pre-screening history.
}
export interface HistoryFile extends SnapshotMetadata { version: 1; mint: string; symbol: string; points: HistoryPoint[]; }

// data/findings/<revision>/<YYYY-MM-DD>-<symbol>.json
export interface FindingFile {
  version: 1;
  producer: typeof LIVE_PRODUCER;
  generatedAt: string;
  symbol: string;
  mint: string;
  verdict: 'discount' | 'premium' | 'near-fair-value';
  nearFairPct: number;
  samples: number;
  window: { from: string; to: string; hours: number };
  gapPct: { first: number; last: number; changePp: number; mean: number; min: number; max: number };
  basis: { marketSource: 'onchain-pool'; pool: string | null; dex: string | null; reserveUsdMin: number; reserveUsdLast: number; volume24hUsdMin?: number };
  fairRate: { first: number; last: number };
  marketRate: { first: number; last: number };
  points: Array<{ t: string; fairRate: number; marketRate: number; discountPct: number; reserveUsd: number; volume24hUsd?: number }>;
  inputs: Array<{ path: string; sha256: string }>;
  attestations: Array<{ date: string; signature: string; explorerUrl: string; dailySha256Matches: boolean }>;
  headline: string;
  comparison?: string;
}

// data/findings/index.json
export interface FindingIndexItem extends Pick<FindingFile, 'symbol' | 'generatedAt' | 'verdict' | 'samples' | 'window' | 'gapPct' | 'basis' | 'inputs' | 'attestations' | 'headline' | 'comparison'> {
  date: string;
  title: string;
  json: string;
  md: string;
  memoSignature: string | null;
}
export interface FindingIndex { version: 1; producer: typeof LIVE_PRODUCER; items: FindingIndexItem[]; }
export interface SampleFindingIndex extends Omit<FindingIndex, 'producer'> {
  producer: 'peglens-dev-sample/v1';
  sample: true;
  sampleNote?: string;
}

// data/attest.json (lane C)
export interface AttestationMemo { signature: string; memo: string; explorerUrl: string; }
export interface Attestation extends AttestationMemo {
  date: string;
  sha256: string;
  cluster: 'devnet';
  previous?: AttestationMemo[];
}
export interface AttestFile { version: 1; items: Attestation[]; }
