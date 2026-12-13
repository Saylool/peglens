# PegLens data contract v1 (shared by all lanes; changes only via the manager)

All files are JSON, UTF-8, numbers as JSON numbers, timestamps ISO-8601 UTC. Written by `scripts/snapshot.ts` into `data/`; the web app reads only these files (relative `./data/...`). `data-fixtures/` holds the same shapes for `npm run demo`.

## TypeScript types (implemented once in `src/core/types.ts` by lane S0; others import, never redefine)
```ts
export type TokenKind = 'lst' | 'stable' | 'ref';
export interface TokenMeta { symbol: string; name: string; mint: string; kind: TokenKind; coingeckoId: string | null; fairValueAccount: string | null; program: 'spl' | 'sanctum-single' | 'sanctum-multi' | 'marinade' | null; image?: string | null; }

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
  image?: string | null;               // optional TokenMeta field, published on latest.json tokens[]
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
export interface AttestationMemo { signature: string; memo: string; explorerUrl: string; }
export interface Attestation extends AttestationMemo {
  date: string;
  sha256: string;
  cluster: 'devnet';
  previous?: AttestationMemo[];
}
export interface AttestFile { version: 1; items: Attestation[]; }

// data/report/<YYYY-MM-DD>.md — plain-text daily peg report (lane B writes, web shows)
```

`data/attest.json` retains one entry per UTC date. The `date` and `sha256` fields identify the frozen snapshot for retry and verification. The top-level `signature`, `memo` and `explorerUrl` identify the earliest devnet transaction for that date and hash. When additional transactions attest the same bytes, `previous` retains their distinct signatures, on-chain memo text and explorer URLs. Older entries without `previous` represent a single proof. The board links to the primary transaction, and `npm run verify` can check any recorded signature for the date. A replacement hash starts a new entry for that date.

To restore the known 2026-12-12 history, run `npx tsx scripts/attest-backfill-history.ts <path-to-attest.json>` on a working copy of the index. The script checks both on-chain memos against the entry’s date and SHA-256 before writing the merged index.

## v1.1 additions (lane B, 2026-12-12 improvement round; all additive, old readers keep working)

Fields written by `scripts/snapshot.ts` (live) and `data-fixtures/coingecko/build-fixtures.ts` (sample).

```ts
// --- every JSON file a LIVE run writes (latest.json, history/<symbol>.json, history/<date>.json, findings/*.json)
producer?: 'peglens-snapshot/v1';   // live-run signature; absent in fixtures. Files without it are never read
                                    // as history or attested (snapshot.ts moves them to data/.legacy-<ts>/).
// --- fixture files only
sample?: true; sampleNote?: string; // synthetic market side; sampleNote has no "SAMPLE DATA" prefix (UI adds it)

// --- TokenSnapshot (latest.json tokens[]), added in fix round 2
pricingVenue: VenueQuote | null;    // the pool whose SOL quote priced discountPct (pool-sol-quote only);
                                    // null for usd-ratio, stables, ref. topVenues stays the 3 largest pools.

// --- LatestFile, new
reports: {
  latest: string;                   // 'report/<YYYY-MM-DD>T<HHMM>Z.md' written by THIS run (immutable, one per run)
  daily: string;                    // 'report/<YYYY-MM-DD>.md' frozen daily report, written once with the daily file
};

// --- data/history/<YYYY-MM-DD>.json (daily file, the one the devnet memo hashes) = LatestFile + producer + :
frozenReport: { path: string; sha256: string };  // 'report/<date>.md' and its sha256 -> the memo binds the
                                                 // daily JSON, which binds the frozen report text.

// --- HistoryPoint
kind: 'modeled' | 'sampled' | 'market';
//   modeled = backfilled fair value (lane A) at an epoch start, with errorBandPct; marketRate = same-UTC-day
//             CoinGecko close when available (marketSource says which), discountPct vs the modeled fair value.
//   sampled = one live snapshot run: on-chain fairRate read at t + the market quote of that run.
//   market  = NEW: daily CoinGecko market close with no on-chain fair value at that time. LST: fairRate null,
//             discountPct null (marketRate in SOL). Stablecoins: fairRate 1, discountPct = (price - 1) x 100.
//             Kept even when a token has no modeled line (e.g. mSOL), so every token has ~30 daily points.
//             Rebuilt every run from the last 31 days; the current (partial) UTC day is excluded.
marketSource: 'onchain-pool' | 'usd-ratio' | 'aggregate' | null;
//   onchain-pool = GeckoTerminal on-chain pool data (LST: SOL-quoted pool / OHLCV in SOL; stable: on-chain token_price)
//   usd-ratio    = LST USD / wSOL USD from one on-chain token_price response (no liquid SOL pool)
//   aggregate    = CoinGecko aggregated CEX+DEX prices (/simple/price for samples, /coins/{id}/market_chart for daily closes)
//   null         = no market value in this point (marketRate null)
reserveUsd: number | null;          // reserve of the sampled SOL venue, null for other observations
volume24hUsd?: number | null;       // reported 24 h volume of that venue, absent in older history

// A live TokenSnapshot may also use marketMethod 'aggregate-usd-ratio' for a fallback LST/SOL ratio
// from the LST and SOL USD prices in the same /simple/price response. pricingVenue is null.

// --- data/findings/<revision>/<YYYY-MM-DD>-<symbol>.json (+ .md), written by `npm run finding`
interface FindingFile {
  version: 1; producer: 'peglens-snapshot/v1'; generatedAt: string; symbol: string; mint: string;
  verdict: 'discount' | 'premium' | 'near-fair-value';   // near-fair-value when every |gap| < nearFairPct
  nearFairPct: number;                                   // threshold used (default 0.10 %)
  samples: number;                                       // live sampled points used (>= 2)
  window: { from: string; to: string; hours: number };
  gapPct: { first: number; last: number; changePp: number; mean: number; min: number; max: number };
  basis: { marketSource: 'onchain-pool'; pool: string | null; dex: string | null; reserveUsdMin: number; reserveUsdLast: number; volume24hUsdMin?: number };
  fairRate: { first: number; last: number }; marketRate: { first: number; last: number };
  points: Array<{ t: string; fairRate: number; marketRate: number; discountPct: number; reserveUsd: number; volume24hUsd?: number }>; // exact samples used; each gap recomputes as marketRate/fairRate-1
  inputs: Array<{ path: string; sha256: string }>;       // history file, latest.json, daily file(s), frozen report(s); sha at finding time
  attestations: Array<{ date: string; signature: string; explorerUrl: string; dailySha256Matches: boolean }>;
  headline: string;                                      // one plain sentence, same text as the .md title line
  comparison?: string;                                  // from paired timestamps with peer history hashes, or the final snapshot only
}
```
```ts
// --- data/findings/index.json (written/updated by `npm run finding`; newest date first, one entry per date+symbol)
interface FindingIndex { version: 1; producer: 'peglens-snapshot/v1'; items: FindingIndexItem[]; }
interface FindingIndexItem {
  date: string;                 // UTC day of the last sample (window.to)
  symbol: string;
  title: string;                // = headline
  json: string; md: string;     // immutable paths relative to data/, with the same revision directory
  memoSignature: string | null; // matching memo for the UTC day in date, else null
  // summary copied from the FindingFile (same field names as web/dev-sample/findings/index.json items):
  generatedAt: string; verdict: 'discount' | 'premium' | 'near-fair-value'; samples: number;
  window: FindingFile['window']; gapPct: FindingFile['gapPct']; basis: FindingFile['basis'];
  inputs: FindingFile['inputs']; attestations: FindingFile['attestations']; headline: string; comparison?: string;
}
```
- Served paths: `npm run dev` and `vite build` expose the root `data/` folder at `/data/` (dist/data on build), excluding `cache/`, `budget.json*` and `.legacy-*`. `npm run demo` serves `data-fixtures/` there instead.
- Finding revisions are written before the index is replaced. Follow the index for the matching JSON and Markdown. Older revisions remain available to readers with a cached index.
- `data/archive.json` lists the UTC dates with both a frozen daily JSON and report.
- Stablecoin `marketMethod: 'aggregate-usd'` identifies the CoinGecko aggregate used for `marketPriceUsd` and the deviation. A missing aggregate gives a null market price and deviation. Stablecoin `topVenues` contains screened reserve context. Stablecoin history uses aggregate points.
- Ranked LST quotes and every observation in a new finding require at least $50,000 reported reserve and $10,000 reported 24 h pool volume. Earlier samples may lack volume measurements. Stablecoin reserve context requires at least $50,000 reported reserve, 24 h volume of at least $100 and 0.5% of reserve, and a pool price within 25 bps of the aggregate when available.

`image` is the HTTPS token image URL from CoinGecko's included token resources, matched by exact mint. It reuses the cached `tokenPools` and `poolsMulti` results and adds zero calls. A new snapshot writes `null` when no image is available. Older or sample files may omit the field. The web UI falls back to initials when the URL is unavailable or fails to load.
