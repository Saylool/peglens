# PegLens demo script (3:00, English voice-over)

| Time | Shot | Voice-over |
|---|---|---|
| 0:00-0:20 | Board, top row highlighted (use the real number of the day) | "Your hSOL is worth `<X>` SOL on chain. The market pays `<Y>`. This is the gap, live. PegLens compares what a Solana liquid staking token is provably worth with what it trades for, using CoinGecko data." |
| 0:20-0:45 | Board ranked by discount; hover liquidity column | "The board ranks every token by its discount to fair value. Fair value is not a market number. It comes straight from the stake pool account on Solana mainnet: total lamports divided by pool token supply. The market side comes from CoinGecko's onchain price endpoint, one batched call every thirty minutes." |
| 0:45-1:10 | Open one token page; show hero chart, then best-venue table | "Open a token. The solid line is fair value sampled from the chain. The dashed line is a modeled backfill, with its error band, so you can see what is measured and what is estimated. The market line is CoinGecko pool history. Below, the best venue: the pool with the cheapest price, with its reserve and volume from CoinGecko pools data." |
| 1:10-1:40 | Stablecoins tab, biggest wobble of the month | "The same view works for stablecoins. Fair value is one dollar. Here is the largest deviation this month for USDC, USDT, PYUSD and USDS, from CoinGecko history." |
| 1:40-2:15 | Blank HTML page with the embed iframe; then the daily report text | "To share it, copy the embed snippet and paste it into any page. Attribution travels with it. There is also a daily peg report in plain text that a holder can read in one minute." |
| 2:15-2:45 | Method page; click Verify; Explorer memo; terminal `npm run verify` | "Every day the data file is hashed and written to a Solana devnet memo. Click Verify to open the transaction on Explorer. The verify command recomputes the hash and matches it. The method page states the limits: the early history is modeled, thin pools can mislead." |
| 2:45-3:00 | Slide: number to source map; README line | "Each number maps to one source: market prices from CoinGecko endpoints, fair value from Solana accounts. Run it yourself: npm ci, then npm run demo. No key needed." |

## Notes
- Use live-site recordings; show "Data by CoinGecko API" in three shots.
- Every number on screen comes from the pipeline.
