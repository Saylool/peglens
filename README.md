# PegLens

Every Solana liquid staking token (LST) has a value you can read from the chain. PegLens shows, from CoinGecko market data, how far the market price drifts from that value, and where stablecoins drift from $1.

Built for the Long Tail Hackathon (Superteam x CoinGecko), track Analytics, Data & Media.

- Repository: [github.com/Saylool/peglens](https://github.com/Saylool/peglens)
- Live site: [saylool.github.io/peglens](https://saylool.github.io/peglens/)
- Demo video (3 min): TODO-SAMET (video URL)
- Team X handle: TODO-SAMET
- Data: refreshed every 30 minutes by GitHub Actions, history in the `data` branch of this repo.

## New project, built from 1 Dec 2026

PegLens is a new project. The first commit was made during the hackathon window (from 1 Dec 2026); there is no earlier code. It is not a reskin of a Builder Kit recipe.

## Screenshots

| Board | Token page |
|---|---|
| ![Board](docs/img/board.png) | ![Token page](docs/img/token.png) |
| **Embed in a blank page** | **Devnet memo on Explorer** |
| ![Embed](docs/img/embed.png) | ![Memo on Explorer](docs/img/memo.png) |

## Finding

Placeholder: the dated finding of the day is generated into `data/findings/` (one file per date) and shown on the board. Latest: `data/findings/` (on the `data` branch; see "Verify a devnet attestation" for how to fetch it).

## Quick start (judge path, no key needed)

Requires Node 22 or newer.

```bash
npm ci && npm run demo
```

`npm run demo` serves the site from committed fixtures in `data-fixtures/`. It makes zero CoinGecko calls and needs no key. The command prints the local address; with the default Vite settings it is http://localhost:5173/. Pages to open:

| Route | What it shows |
|---|---|
| `/` | Board of LSTs ranked by discount to fair value |
| `/token.html?t=jitosol` | Fair value vs market line, best-venue table (any LST symbol works) |
| `/stables.html` | Stablecoin deviation from $1 |
| `/embed/?t=jitosol` | Embeddable chart widget |
| `/method.html` | Method, modeled vs sampled history, limits |

The demo board banner should show **SAMPLE DATA.** exactly once. To verify it with the headless smoke test, run:

```bash
npm run build
npx tsx tests/web/smoke.spec.ts
```

## Run with your own key

Get a free CoinGecko Demo key at https://www.coingecko.com/en/api, then:

```bash
cp .env.example .env      # set COINGECKO_API_KEY
npm run snapshot          # one full run, about 40 CoinGecko calls, writes data/
npm run dev               # view the site with the fresh data (http://localhost:5173/)
```

`npm run attest` writes the devnet memo for a daily data file. It needs `DEVNET_ATTESTER_KEY` (a funded devnet keypair); `npm run snapshot` calls it once per UTC day when that variable is set.

## Verify a devnet attestation (no CoinGecko key needed)

Published data lives on the `data` branch of this repo. Fetch it, pick a date listed in `data/attest.json`, and verify:

```bash
git fetch origin data && git checkout origin/data -- data
npm run verify <YYYY-MM-DD>     # use any date listed in data/attest.json
```

The command recomputes the sha256 of that day's data file and compares it with the memo stored on devnet. It needs network access to devnet RPC only.

Environment variables (see `.env.example`, all values empty by default):

| Variable | Meaning |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko API key. Read only from the environment, never logged. |
| `CG_PLAN` | `demo` (default) or `pro`. `pro` switches to the pro host and header. |
| `SOLANA_RPC_URL` | Mainnet RPC. Empty means the public endpoint. |
| `DEVNET_ATTESTER_KEY` | Devnet-only keypair that signs the daily memo. Optional locally. |

Other scripts: `npm test`, `npm run typecheck`, `npm run build`.

## Tracked tokens (13 addresses, one batched price call)

- 8 liquid staking tokens: jitoSOL, BNSOL, bSOL, vSOL, JupSOL, hSOL, bbSOL, mSOL
- 4 stablecoins: USDC, USDT, PYUSD, USDS
- 1 reference: wSOL

Mints and fair-value accounts are in `src/core/tokens.ts`.

## How CoinGecko API is used

CoinGecko is the source of every market number. The browser never calls CoinGecko; a scheduled job does, and the site reads the resulting JSON files.

| Endpoint | Used for | Cadence |
|---|---|---|
| `/onchain/simple/networks/solana/token_price/{addresses}` | Live USD price of all 13 tracked tokens in one batched call | 30 min |
| `/simple/price` | Aggregated (CEX and DEX) price to compare with the onchain price | 60 min |
| `/onchain/networks/solana/tokens/{mint}/pools` | Find the top SOL-quoted pools per token | daily |
| `/onchain/networks/solana/pools/multi/{pools}` | Per-venue price, reserve and 24 h volume, used for the best-venue table | 60 min |
| `/onchain/networks/solana/pools/{pool}/ohlcv/day` | 30-day market-side history per LST | daily |
| `/coins/{id}/market_chart` | 30-day aggregated history | daily |
| `/coins/list?include_platform=true` | Map mint to coin id (cached in the repo) | once |

Call budget: about 129 calls per day, about 3,900 per month, which stays well below the 10,000 per month figure we planned against. CoinGecko documents 100 calls per minute for the Demo plan; the monthly cap could not be confirmed from the pricing page, so the guard is the safety net. A budget guard (`data/budget.json`) counts calls, refuses to pass 250 per day and serves the last cached value, marked stale in the UI.

## How Solana is used

- **Fair value from mainnet accounts.** For each LST, the job reads the stake pool account over RPC (`getMultipleAccounts`). Fair value = `total_lamports / pool_token_supply`. Three SPL stake-pool program IDs share one layout (pool mint at offset 162, total lamports at 258, token supply at 266, last update epoch at 274). mSOL uses the Marinade state account (`msol_price / 2^32`). A rate whose `last_update_epoch` is older than the current epoch is flagged stale.
- **Discount.** `discount = market LST/SOL price / fair value - 1`. PegLens prefers the highest-reserve SOL pool above the $50k cutoff. It skips pools with zero reported 24-hour volume and quotes more than 1% from CoinGecko's aggregated LST/SOL ratio when available. The fallback uses the two on-chain USD prices from one response if they pass the same check, followed by the aggregate ratio. The board labels the pricing method.
- **Devnet attestation.** Once per UTC day, the job hashes the daily data file (sha256) and writes it in an SPL Memo transaction on devnet (`peglens:v1:<date>:<hash>:<top 3 discounts>`). The UI links each memo to Solana Explorer. `npm run verify <date>` recomputes the hash and checks it against the memo.
- Mainnet access is read-only. No wallet connection, no mainnet transaction.

## Method and limitations

- Fair value is read from the chain at every run. The 30-day fair-value history before the first snapshot cannot be read from the chain (RPC has no historical account state), so it is a **model**: the current rate is stepped back using the growth between the last two epochs. It is drawn as a dashed line with an error band. From the first snapshot onward the line is **sampled** (solid): real values recorded at each run.
- Modeled and sampled points are never mixed in one style. If the error band is larger than the discount, the page shows only market-side history and sampled points.
- Thin pools can show large apparent discounts. Every discount is shown next to the pool liquidity; pools under $50k reserve are flagged.
- The GitHub Actions scheduler can delay or skip runs, so the page shows the data age.
- The CoinGecko cache lifetime per endpoint was not confirmed in the docs; the 30-minute cadence assumes at least a 30 second cache.
- Token names come from the mint addresses in `src/core/tokens.ts`. mSOL is read from the Marinade state account, whose price field uses a different layout from the SPL pools and is covered by tests.
- Not built, needs a paid plan: holder distribution (`top_holders`), megafilter pool discovery, WebSocket streaming, history over 365 days.

## Known issues

The frozen 2026-12-12 daily data file and its devnet memo record the original BNSOL (−5.52%) and hSOL (−2.06%) discounts. The old selection logic accepted a zero-volume pool quote for BNSOL and an outlier trade price for hSOL. The fix applies to later snapshots. The memo still verifies against the frozen file because it records that file's SHA-256 hash. [Fix venue selection](https://github.com/Saylool/peglens/commit/10f2ab41dde038c361209f2eb0aa6a68c90ca3a4)

## Attribution

[Data by CoinGecko API](https://www.coingecko.com/en/api). The wording "Data by CoinGecko API", linked to the API page, appears on the board, every chart and table, the token and stablecoin pages, the method page and the embed widget.

## Repository layout

```
src/core/        types, token list, fair-value decoder, CoinGecko client, budget guard, compute
scripts/         snapshot, attest, verify, demo, secret-scan.sh
web/             static site (Vite + TypeScript + Chart.js)
data-fixtures/   recorded inputs for npm run demo
docs/            data contract, demo script, submission text
tests/           unit and mock tests
.github/         ci.yml (typecheck, test, build, secret scan), snapshot.yml (30 min job)
```

## CI and secrets

`ci.yml` runs `npm ci`, typecheck, tests, build and `scripts/secret-scan.sh`, which fails if a CoinGecko key pattern or a base58 64-byte secret appears in the repo or in `dist/`. `snapshot.yml` uses the secrets `COINGECKO_API_KEY` and `DEVNET_ATTESTER_KEY`; neither reaches the browser bundle.

## License

MIT. See the `LICENSE` file.
