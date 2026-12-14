# PegLens

PegLens compares Solana liquid staking token (LST) market prices with on-chain reference rates and measures four stablecoins against $1.

[Open the live board](https://saylool.github.io/peglens/) · [Method](https://saylool.github.io/peglens/method.html) · [Latest findings](https://saylool.github.io/peglens/reports.html#findings)

<!-- readme-finding:start -->
- **Latest qualifying finding.** mSOL averaged 20.59 bps below its on-chain fair value from 2026-12-14 15:22 UTC to 2026-12-14 19:07 UTC (3.7 h, 10 direct SOL pool observations). [Finding](https://saylool.github.io/peglens/reports.html#finding-2026-12-14-mSOL) · [Observations](https://saylool.github.io/peglens/data/findings/39357ffa34a3be66a07e6a067271df3badae99a0d42433e5915a798558d4f856/2026-12-14-mSOL.json)
<!-- readme-finding:end -->
- **Recorded mSOL baseline · 13 Dec 2026.** mSOL averaged **18.82 bps below** its on-chain fair value from 15:17 UTC on 12 Dec to 10:07 UTC on 13 Dec (18.8 h, 15 direct SOL pool observations). The final Meteora pool reported $21.9k in 24 h volume. Earlier observations predate per-sample volume recording. [mSOL observations](https://github.com/Saylool/peglens/blob/56cc87a00bb25225084f5e65fbfca7f10deed9e5/data/findings/e6700b937954258c64e56e7385ec99cb769f82a886ed01f49d7b67810e537774/2026-12-13-mSOL.json)
- **Historical finding · 12 Dec 2026.** bbSOL averaged **18.61 bps below** its on-chain fair value over 4.5 h (8 observations). Low-volume pool, below current floor. The pool reported about $1.1k of 24 h volume in the 13 Dec review snapshot. [bbSOL observations](https://github.com/Saylool/peglens/blob/56cc87a00bb25225084f5e65fbfca7f10deed9e5/data/findings/3534b6ce495ae08cd442aa924e2d66cca14fcbc7fb186dfc722e10655abf3a5a/2026-12-12-bbSOL.json)
- **On-network proof.** [12 and 13 Dec 2026 SPL Memos on Solana devnet](#on-network-proof)

PegLens is an original project built for the Superteam × CoinGecko Long Tail Hackathon, Analytics, Data & Media track. Its first commit was on 12 Dec 2026, within the build window that opened on 1 Dec 2026. [First commit](https://github.com/Saylool/peglens/commit/7d60a43) · [Track rules](https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data)

## On-network proof

The public `attest.json` index is the source of truth for recorded daily proofs. [Published attestation index](https://github.com/Saylool/peglens/blob/data/data/attest.json)

| UTC date | Solana devnet transactions |
|---|---|
| 2026-12-12 | [Original memo](https://explorer.solana.com/tx/4BuiwX4go4S4BiRrhsa7msazyuwzmMwQnjUHwGjhu8yANsPxEAmTuwRxh8kRJVVXDfBuLxnb3v77oKUVRqhbDPXd?cluster=devnet) · [Second memo](https://explorer.solana.com/tx/4nQ5NcXD242DbW4WLdvVSExZoN6G9DXeasfwGERTZTTSsnmKWKNUZVMQojRhi4atiUfyWacBM5ga4fcQb8mupfDb?cluster=devnet) |
| 2026-12-13 | [Daily memo](https://explorer.solana.com/tx/m9tFs7XF7ViPefzUeSc1vi4onxh9myRWSF9U6bZQThMMCsfWjMEAxAcUaZWByFkyqpwGa252bCsspNupGksSAtK?cluster=devnet) |

A ranking-policy change altered the top-three preview, and the old retry check sent a second memo for the same frozen file and SHA-256.

Devnet attester public key: `6YjvA5REe2DBB6rkqcaEh59WXPoMJ4krpzT6YmvQpc5g`. From this checkout, run:

```bash
npm ci && npm run verify -- 2026-12-13 --published
```

This downloads the daily file and attestation index from the public `data` branch and checks the file’s SHA-256, date and transaction signer against a recorded memo on devnet. Pass `--signature <signature>` to check a specific signature from the index. The daily file also contains the frozen report’s SHA-256. The memo records the frozen daily file. The findings above use a series of direct pool observations. [12 Dec correction](#known-issues)

## Screenshots

<!-- readme-screenshots:start -->
Captured from the live site with the 2026-12-14 19:07 UTC snapshot.

| Board | Token page |
|---|---|
| ![Board showing ranked SOL pool quotes and indicative USD ratios](docs/img/board.png) | ![jitoSOL deviation and rate history](docs/img/token.png) |
| **Embeddable chart** | **On-network proof** |
| ![Embeddable jitoSOL chart](docs/img/embed.png) | ![PegLens devnet attestation on the Method page](docs/img/memo.png) |
<!-- readme-screenshots:end -->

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

## How CoinGecko API is used

GitHub Actions schedules snapshots every 30 minutes at :07 and :37 UTC, with manual workflow dispatch as a fallback. Actual publication times are recorded in the data branch commits. JSON is served through GitHub Pages. [Data branch commits](https://github.com/Saylool/peglens/commits/data/) API credentials stay with the snapshot job. The app’s call budget caps requests at 250 per UTC day and can serve cached data with a stale flag.

| API data | Use |
|---|---|
| On-chain token prices | Batched USD prices for 8 LSTs, 4 stablecoins and wSOL |
| Token pools and multi-pool data | LST/SOL spot observations, pool reserves and reported 24 h volume |
| Simple Price | Stablecoin peg prices, LST/SOL cross-rate check and fallback |
| Pool OHLCV and coin Market Chart | Up to 30 days of daily market data, by pool or aggregate pricing basis |
| Coins List | Map mints to CoinGecko coin IDs |

[<img src="web/public/coingecko-symbol.png" alt="" width="18" height="18"> Data powered by CoinGecko API](https://www.coingecko.com/en/api)

## How Solana is used

- **Mainnet reference rates.** Seven LSTs use `total_lamports / pool_token_supply` from SPL stake-pool accounts or Sanctum forks with the same layout. mSOL uses Marinade’s Q32 `msol_price / 2^32`. PegLens flags SPL accounts awaiting their epoch update. The Marinade state field has no equivalent epoch marker. [SPL stake-pool state](https://github.com/solana-program/stake-pool/blob/main/program/src/state.rs) · [Marinade state](https://github.com/marinade-finance/liquid-staking-program/blob/main/programs/marinade-finance/src/state/mod.rs)
- **Market deviations.** The gap is market LST/SOL ÷ reference rate − 1. The board ranks fresh direct SOL pool quotes with at least $50k reported reserve and $10k reported 24 h volume, subject to the price check described in the method. Thin quotes and USD ratios are indicative and unranked. A pooled SOL rate of 1.1988 against 1.2000 on chain gives −10 bps. Withdrawal fees, stake cooldown, swap spreads and liquidity can explain negative gaps. [Pricing and exit costs](https://saylool.github.io/peglens/method.html#discount)
- **Devnet proof.** An SPL Memo records the SHA-256 of each frozen daily file. The dashboard reads mainnet accounts. Memo transactions are on devnet. [On-network proof](#on-network-proof)

The token chart identifies sampled fair rates and modeled earlier rates separately. SPL backfill extends up to 16 epochs under a constant-growth assumption and uses an illustrative uncertainty band. mSOL fair rates are sampled only. DEX pool prices are spot observations. Execution depends on trade size, route, fees and liquidity. [History method](https://saylool.github.io/peglens/method.html#history)

## Known issues

The first frozen daily file on 12 Dec 2026 captured BNSOL at −5.52% from a zero-volume pool and hSOL at −2.06% from an outlier pool print. Both values were erroneous. Later snapshots apply the corrected selection rules. The devnet memo continues to verify against the original frozen bytes. [Venue-selection fix](https://github.com/Saylool/peglens/commit/10f2ab41dde038c361209f2eb0aa6a68c90ca3a4)

## Checks and license

Run `npm test`, `npm run typecheck`, `npm run build` and `bash scripts/secret-scan.sh`. After building, run `npx tsx tests/web/smoke.spec.ts` for headless UI checks. MIT. [License](LICENSE)
