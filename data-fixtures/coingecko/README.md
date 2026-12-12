# CoinGecko fixtures (SYNTHETIC SAMPLE)

Every market-side number here is **invented** (no CoinGecko key existed on 2026-12-12). Shapes follow the official
OpenAPI response examples; pool addresses are deterministic fake keys. On-chain fair rates in `../latest.json` and
`../history/` are REAL (decoded from `../accounts/`, slot 480621920, epoch 1112). Regenerate everything with
`npx tsx data-fixtures/coingecko/build-fixtures.ts`.

| File | Endpoint | Shape source (fetched 2026-12-12) |
|---|---|---|
| onchain-token-price.json | #1 `/onchain/simple/networks/solana/token_price/{addresses}` | https://docs.coingecko.com/demo/reference/onchain-simple-price.md |
| simple-price.json | #2 `/simple/price` | https://docs.coingecko.com/demo/reference/simple-price.md |
| token-pools/<mint>.json | #3 `/onchain/networks/solana/tokens/{mint}/pools` | https://docs.coingecko.com/demo/reference/top-pools-contract-address.md |
| pools-multi.json | #4 `/onchain/networks/solana/pools/multi/{addresses}` | https://docs.coingecko.com/demo/reference/pools-addresses.md |
| ohlcv/<pool>.json | #5 `/onchain/networks/solana/pools/{pool}/ohlcv/day` | https://docs.coingecko.com/demo/reference/pool-ohlcv-contract-address.md |
| market-chart/<id>.json | #6 `/coins/{id}/market_chart` | https://docs.coingecko.com/demo/reference/coins-id-market-chart.md |
| coins-list.json | #7 `/coins/list?include_platform=true` (13 tokens + 2 distractors) | https://docs.coingecko.com/demo/reference/coins-list.md |
| coin-ids.json | REAL: output of `scripts/resolve-ids.ts`, one keyless `/coins/list` call 2026-12-12 | live API |

`routes.ts` maps a request path to its fixture file (used by the generator and tests).
