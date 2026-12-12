# Superteam Earn submission draft (Long Tail, Analytics, Data & Media)

Field names follow the listing's form. Placeholders in angle brackets are filled by the owner before submitting.

**Track:** Long Tail: Analytics, Data & Media with Coingecko Data (one track only).

**Public GitHub repository:** `<REPO_URL>`

**Demo video (up to 3 minutes, link viewable by anyone):** `<VIDEO_URL>`

**Live app:** `<LIVE_URL>`

**Project name and one-line pitch:**
PegLens: every Solana liquid staking token has a provable on-chain value; PegLens shows how far the market price drifts from it, and where stablecoins drift from $1.

**What role does Coingecko API play in your project?**
CoinGecko provides every market number. Batched onchain token prices drive the board. Pool data per token gives the best-venue table with reserve and 24 h volume. Pool OHLCV and coin market charts give 30 days of market history. Aggregated simple prices are compared with onchain prices. The call budget is about 129 calls per day on the Demo plan, with a guard that serves cached values when the limit nears. The browser never calls the API; a scheduled job writes JSON files and the site reads them. "Data by CoinGecko API" is shown on every view and embed.

**How does your project use Solana?**
Fair value is computed from raw mainnet stake pool accounts (SPL stake pool programs and the Marinade state) read over RPC: total lamports divided by pool token supply. The market discount is measured against that value. Each day the data file's sha256 is written in an SPL Memo transaction on devnet and linked to Solana Explorer; `npm run verify <date>` checks it. Mainnet access is read-only.

**Description (for the project page):**
PegLens is a static data product. A board ranks eight Solana LSTs (jitoSOL, bSOL, JupSOL, mSOL, bbSOL, hSOL, vSOL, BNSOL) by their discount to fair value, with liquidity next to each number. A token page shows fair value against market price over 30 days and the cheapest venue. A stablecoin page shows USDC, USDT, PYUSD and USDS against $1. An embeddable chart and a daily plain-text peg report make the data easy to share. The method page separates modeled history from sampled history and lists the limits. New project, built from 1 Dec 2026.

**Team members' X handles:** `<X_HANDLE>`

**Feedback on building with Coingecko API (optional):**
`<FEEDBACK placeholder: e.g. the Demo plan monthly cap was not visible in the docs; cache lifetime per endpoint was not documented>`

## Checks before submit
- Repo is public, README placeholders replaced, `.env.example` has no values.
- Live URL loads and `latest.json` is under 60 minutes old.
- Video is 3:00 or shorter and plays without sign-in.
- One track only.
