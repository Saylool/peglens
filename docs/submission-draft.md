# Superteam Earn submission draft

**Track** · Long Tail: Analytics, Data & Media with Coingecko Data

**Project** · PegLens

**Public repository** · [github.com/Saylool/peglens](https://github.com/Saylool/peglens)

**Live app** · [saylool.github.io/peglens](https://saylool.github.io/peglens/)

**Samet gate · Demo video** · Add the public, sign-in-free video URL (three minutes or less).

**Samet gate · X post** · Publish the post, tag @coingecko_api and @superteam, and add its URL. Enter the posting handle if the form asks for it.

## What role does Coingecko API play?

CoinGecko supplies the market data. Direct LST/SOL pool observations, reported reserves and volume drive the ranked board. Batched on-chain USD prices and coin-level aggregate prices provide indicative ratios and a cross-rate check. Pool OHLCV and daily coin price history supply up to 30 days of market data. A scheduled job publishes the data as JSON for the browser to read. Each app view and embed links the credit “Data by Coingecko API.”

## How does PegLens use Solana?

PegLens reads mainnet accounts to compute reference rates for seven SPL stake-pool LSTs and forks, using total lamports divided by pool token supply. It reads mSOL’s separately encoded Q32 price from Marinade’s state. A devnet SPL Memo records the daily snapshot’s SHA-256 hash. After `npm ci`, run `npm run verify -- 2026-12-12 --published` to check the published daily file against the memo and its signer. [12 Dec 2026 devnet transaction](https://explorer.solana.com/tx/4BuiwX4go4S4BiRrhsa7msazyuwzmMwQnjUHwGjhu8yANsPxEAmTuwRxh8kRJVVXDfBuLxnb3v&#55;7oKUVRqhbDPXd?cluster=devnet)

## Project description

PegLens compares the market with the on-chain reference rate for eight Solana LSTs: jitoSOL, BNSOL, bSOL, vSOL, JupSOL, hSOL, bbSOL and mSOL. It ranks qualifying direct SOL pool quotes and lists USD cross-rates separately as indicative. Token pages distinguish sampled rates from modeled earlier history and show each pool’s reserves and reported volume. The Stablecoins page tracks USDC, USDT, PYUSD and USDS against $1. Findings, embeddable charts and text reports make the observations shareable.

On 12 Dec 2026, bbSOL averaged 18.61 bps below its on-chain reference rate across six direct SOL pool observations over 3.7 hours. Withdrawal costs, liquidity and epoch timing can produce small gaps. [Observation data](https://raw.githubusercontent.com/Saylool/peglens/298b703d4d25c3802eebb277e83b8e4b143271a6/data/findings/2026-12-12-bbSOL.json) · [Method](https://saylool.github.io/peglens/method.html)

PegLens is an original project first committed on 12 Dec 2026 during the Long Tail build window.

## Feedback on building with Coingecko API

An example showing how constituent timestamps and pricing pools vary across tokens in a single batched on-chain USD response would help builders decide when USD cross-rates are comparable.
