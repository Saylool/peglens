# PegLens

PegLens compares Solana liquid staking token (LST) market prices with on-chain reference rates and measures four stablecoins against $1.

[Open the live board](https://saylool.github.io/peglens/) · [Method](https://saylool.github.io/peglens/method.html) · [Latest findings](https://saylool.github.io/peglens/reports.html#findings)

- **Finding, 12 Dec 2026.** bbSOL averaged **18.61 bps below** its on-chain reference rate in six direct SOL pool observations over 3.7 hours (15:17–18:58 UTC). Pool reserve was $1.49M at the last observation. [Finding](https://saylool.github.io/peglens/reports.html#finding-2026-12-12-bbSOL) · [Observation data](https://raw.githubusercontent.com/Saylool/peglens/298b703d4d25c3802eebb277e83b8e4b143271a6/data/findings/2026-12-12-bbSOL.json)
- **On-network proof.** [12 Dec 2026 SPL Memos on Solana devnet](#on-network-proof)

PegLens is an original project built for the Superteam × CoinGecko Long Tail Hackathon, Analytics, Data & Media track. Its first commit was on 12 Dec 2026, within the build window that opened on 1 Dec 2026. [First commit](https://github.com/Saylool/peglens/commit/7d60a43) · [Track rules](https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data)

- **Samet gate · Demo video (up to 3 min)** — add the public video URL before submission.
- **Samet gate · X post** — add the published post URL before submission.

## On-network proof

The public `attest.json` index is the source of truth for recorded daily proofs. [Published attestation index](https://github.com/Saylool/peglens/blob/data/data/attest.json)

| UTC date | Solana devnet transactions |
|---|---|
| 2026-12-12 | [Original memo](https://explorer.solana.com/tx/4BuiwX4go4S4BiRrhsa7msazyuwzmMwQnjUHwGjhu8yANsPxEAmTuwRxh8kRJVVXDfBuLxnb3v&#55;7oKUVRqhbDPXd?cluster=devnet) · [Second memo](https://explorer.solana.com/tx/4nQ5NcXD242DbW4WLdvVSExZoN6G&#57;DXeasfwGERTZTTSsnmKWKNUZVMQojRhi4atiUfyWacBM5ga4fcQb8mupfDb?cluster=devnet) |

A ranking-policy change altered the top-three preview, and the old retry check sent a second memo for the same frozen file and SHA-256.

Devnet attester public key: `6YjvA5REe2DBB6rkqcaEh59WXPoMJ4krpzT6YmvQpc5g`. From this checkout, run:

```bash
npm ci && npm run verify -- 2026-12-12 --published
```

This downloads the daily file and attestation index from the public `data` branch and checks the file’s SHA-256, date and transaction signer against a recorded memo on devnet. Pass `--signature <signature>` to check a specific signature from the index. The daily file also contains the frozen report’s SHA-256. The memo proves which file was recorded. The finding above uses later direct pool observations. See the pricing correction for the frozen file. [12 Dec correction](#known-issues)

## Screenshots

| Board | Token page |
|---|---|
| ![Board showing ranked SOL pool quotes and indicative USD ratios](docs/img/board.png) | ![jitoSOL deviation and rate history](docs/img/token.png) |
| **Embeddable chart** | **On-network proof** |
| ![Embeddable jitoSOL chart](docs/img/embed.png) | ![PegLens devnet attestation on the Method page](docs/img/memo.png) |

## Run locally

Requires Node 22 or newer. The fixture demo needs no API key and makes zero CoinGecko API calls.

```bash
npm ci && npm run demo
```

Open the local URL printed by the command. The demo shows a **Sample data** banner.

| Page | What it shows |
|---|---|
| Board | Direct SOL pool quotes ranked by deviation, plus an indicative group |
| Token pages | Observed and modeled history, pool reserves and volume, embeddable chart |
| Stablecoins | USDC, USDT, PYUSD and USDS compared with $1 |
| Reports | Recent findings, snapshot text and frozen daily reports |
| Method | Pricing rules, limitations, source accounts and memo links |

To collect data with your own [CoinGecko API key](https://www.coingecko.com/en/api), copy `.env.example` to `.env` and set `COINGECKO_API_KEY`. Set `CG_PLAN=pro` for a Pro key. Run `npm run snapshot`, then `npm run dev`. `SOLANA_RPC_URL` defaults to the public mainnet RPC. `DEVNET_ATTESTER_KEY` is optional and is only needed to publish a new memo from your own funded devnet account.

## How Coingecko API is used

GitHub Actions targets a 30-minute snapshot cadence and publishes the resulting JSON on the `data` branch. Pages reads the public files. API credentials stay with the snapshot job. The app’s call budget caps requests at 250 per UTC day and can serve cached data with a stale flag.

| API data | Use |
|---|---|
| On-chain token prices | Batched USD prices for 8 LSTs, 4 stablecoins and wSOL |
| Token pools and multi-pool data | LST/SOL spot observations, pool reserves and reported 24 h volume |
| Simple Price | Coin-level aggregate USD prices, cross-rate check and fallback |
| Pool OHLCV and coin Market Chart | Up to 30 days of daily market data, by pool or aggregate pricing basis |
| Coins List | Map mints to CoinGecko coin IDs |

[Data by Coingecko API](https://www.coingecko.com/en/api). The same linked credit appears in the footer of each app page and embed.

## How Solana is used

- **Mainnet reference rates.** Seven LSTs use `total_lamports / pool_token_supply` from SPL stake-pool accounts or Sanctum forks with the same layout. mSOL uses Marinade’s Q32 `msol_price / 2^32`. PegLens flags SPL accounts awaiting their epoch update. The Marinade state field has no equivalent epoch marker. [SPL stake-pool state](https://github.com/solana-program/stake-pool/blob/main/program/src/state.rs) · [Marinade state](https://github.com/marinade-finance/liquid-staking-program/blob/main/programs/marinade-finance/src/state/mod.rs)
- **Market deviations.** The gap is market LST/SOL ÷ reference rate − 1. The board ranks fresh direct SOL pool quotes with at least $50k reported reserve after the activity and sanity checks described in the method. Thin quotes and USD ratios are indicative and unranked. A pooled SOL rate of 1.1988 against 1.2000 on chain gives −10 bps. Withdrawal fees, stake cooldown, swap spreads and liquidity can explain negative gaps. [Pricing and exit costs](https://saylool.github.io/peglens/method.html#discount)
- **Devnet proof.** An SPL Memo records the SHA-256 of each frozen daily file. The dashboard reads mainnet accounts. Memo transactions are on devnet. [On-network proof](#on-network-proof)

The token chart identifies sampled fair rates and modeled earlier rates separately. SPL backfill extends up to 16 epochs under a constant-growth assumption and uses an illustrative uncertainty band. mSOL fair rates are sampled only. DEX pool prices are spot observations. Execution depends on trade size, route, fees and liquidity. [History method](https://saylool.github.io/peglens/method.html#history)

## Known issues

The first frozen daily file on 12 Dec 2026 captured BNSOL at −5.52% from a zero-volume pool and hSOL at −2.06% from an outlier pool print. Both values were erroneous. Later snapshots apply the corrected selection rules. The devnet memo continues to verify against the original frozen bytes. [Venue-selection fix](https://github.com/Saylool/peglens/commit/10f2ab41dde038c361209f2eb0aa6a68c90ca3a4)

## Checks and license

Run `npm test`, `npm run typecheck`, `npm run build` and `bash scripts/secret-scan.sh`. After building, run `npx tsx tests/web/smoke.spec.ts` for headless UI checks. MIT. [License](LICENSE)
