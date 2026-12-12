# PegLens demo script (3:00, English voice-over)

| Time | Shot | Voice-over |
|---|---|---|
| 0:00-0:20 | Board, snapshot insight and pricing groups | "PegLens compares Solana staking token prices with reference rates read from chain. It shows the measured gap in basis points, together with the pool and the snapshot time." |
| 0:20-0:45 | Board ranked by discount; hover liquidity column | "The board ranks qualifying direct SOL pool quotes against on-chain reference rates. SPL stake pools use total lamports divided by pool token supply. Marinade has its own state price. The lower table group shows indicative USD ratios." |
| 0:45-1:10 | Open one token page; show hero chart, then pool reserve table | "Open a token. The solid line is fair value sampled from the chain. The dashed line is a modeled backfill, with its error band, so you can see what is measured and what is estimated. The market line uses CoinGecko pool or aggregate history. Below are the reported price, reserve and volume for each listed pool." |
| 1:10-1:40 | Stablecoins tab, biggest wobble of the month | "The same view works for stablecoins. Fair value is one dollar. This page shows deviations for USDC, USDT, PYUSD and USDS. A scheduled job publishes the market data that the browser displays." |
| 1:40-2:15 | Blank HTML page with the embed iframe; then the daily report text | "To share it, copy the embed snippet and paste it into any page. There is also a daily peg report in plain text." |
| 2:15-2:45 | Method page; click Verify; Explorer memo; terminal `npm run verify -- 2026-12-12 --published` | "Every day the data file is hashed and written to a Solana devnet memo. Click Verify to open the transaction on Explorer. The verify command checks the recorded hash and signer. The method page explains which history is modeled and how exit fees and liquidity can affect observed prices." |
| 2:45-3:00 | Slide: number to source map; README line | "Each number maps to one source: market prices from CoinGecko endpoints, fair value from Solana accounts. Run it yourself: npm ci, then npm run demo. No key needed." |

## Notes
- Use live-site recordings; show "Data by Coingecko API" in three shots.
- Every number on screen comes from the pipeline.
