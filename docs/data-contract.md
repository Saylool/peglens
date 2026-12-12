# PegLens data contract v1 (shared by all lanes; changes only via the manager)

All files are JSON, UTF-8, numbers as JSON numbers, timestamps ISO-8601 UTC. Written by `scripts/snapshot.ts` into `data/`; the web app reads only these files (relative `./data/...`). `data-fixtures/` holds the same shapes for `npm run demo`.

## TypeScript types (implemented once in `src/core/types.ts` by lane S0; others import, never redefine)
```ts
export type TokenKind = 'lst' | 'stable' | 'ref';
export interface TokenMeta { symbol: string; name: string; mint: string; kind: TokenKind; coingeckoId: string | null; fairValueAccount: string | null; program: 'spl' | 'sanctum-single' | 'sanctum-multi' | 'marinade' | null; }

// Lane A output (src/core/fairvalue.ts)
export interface FairRate { mint: string; rate: number; prevEpochRate: number | null; lastUpdateEpoch: number; currentEpoch: number; stale: boolean; source: string; /* account address */ }
// FairRate notes:
// - currentEpoch = epoch of the getMultipleAccounts context slot (not of the separate getEpochInfo bank).
// - SPL / Sanctum: lastUpdateEpoch = pool last_update_epoch; stale = lastUpdateEpoch < currentEpoch.
// - mSOL (Marinade): the State account stores no epoch for its msol_price update, so freshness is UNKNOWN:
//   lastUpdateEpoch = -1 (FRESHNESS_UNKNOWN_EPOCH) and stale = false. stale=false here means "not known to be
//   stale", not "verified fresh"; use isFreshnessKnown(fr) before claiming freshness. prevEpochRate = null,
//   so mSOL has no modeled history line (sampled points only). TokenSnapshot.stale carries only the boolean.
// Lane A functions (signatures):
//   getFairRatesWithContext(conn: Pick<Connection,'getMultipleAccountsInfoAndContext'|'getEpochInfo'>, tokens: TokenMeta[])
//     : Promise<{ rates: FairRate[]; slot: number; epoch: number; epochInfo: EpochInfo }>
//   getFairRates(conn, tokens): Promise<FairRate[]>
//   isFreshnessKnown(fr: Pick<FairRate,'lastUpdateEpoch'>): boolean
// Lane A backfill (src/core/backfill.ts):
//   loadBackfillTiming(conn: Pick<Connection,'getEpochSchedule'|'getBlockTime'>, epochInfo: {epoch, slotIndex, slotsInEpoch, absoluteSlot?},
//     nowMs: number, epochsBack = 17): Promise<EpochTiming>   // never throws on RPC failure; keeps epochInfo.epoch
//   backfillFairValue(fr: Pick<FairRate,'rate'|'prevEpochRate'|'lastUpdateEpoch'|'currentEpoch'>, timing: EpochTiming, epochsBack = 16)
//     : HistoryPoint[]   // kind 'modeled', oldest first, 16 epochs (~17 days at ~25.8 h/epoch), band k*0.01 %;
//                        // [] for mSOL, missing R1, or an anchor newer than timing.epoch.
//   Modeled point timestamps are epoch start times from observed block times; when unavailable they are
//   ESTIMATED (EpochTiming.epochStartEstimated, not serialized into HistoryPoint).

export interface VenueQuote { poolAddress: string; dex: string; priceInSol: number | null; priceUsd: number | null; reserveUsd: number | null; volume24hUsd: number | null; }

export interface TokenSnapshot {
  mint: string; symbol: string; kind: TokenKind;
  fairRate: number | null;              // LST: SOL per token from chain; stable: 1.0 (USD); ref: null
  marketPriceUsd: number | null;        // CoinGecko onchain token_price
  aggregatedPriceUsd: number | null;    // CoinGecko /simple/price (may be null if cut)
  marketRateInSol: number | null;       // LST only
  marketMethod: 'pool-sol-quote' | 'usd-ratio' | 'usd' | null;
  discountPct: number | null;           // LST: marketRateInSol/fairRate - 1 (×100); stable: (price - 1)×100
  topVenues: VenueQuote[];              // ≤3, sorted by reserveUsd desc; reserve < $50k flagged by UI
  stale: boolean;
}

export interface LatestFile { version: 1; generatedAt: string; currentEpoch: number; solUsd: number | null; tokens: TokenSnapshot[]; budget: { callsToday: number; limit: number }; attribution: 'Data by CoinGecko API'; }

// data/history/<symbol>.json  (one file per token, last 31 days, daily points + sampled points)
export interface HistoryPoint { t: string; fairRate: number | null; marketRate: number | null; discountPct: number | null; kind: 'modeled' | 'sampled'; errorBandPct: number | null; }
export interface HistoryFile { version: 1; mint: string; symbol: string; points: HistoryPoint[]; }

// data/attest.json (lane C)
export interface Attestation { date: string; sha256: string; memo: string; signature: string; cluster: 'devnet'; explorerUrl: string; }
export interface AttestFile { version: 1; items: Attestation[]; }

// data/report/<YYYY-MM-DD>.md — plain-text daily peg report (lane B writes, web shows)
```
