# PegLens demo video script v2

**Screen recording** · 2:45 target · Calm, neutral English voice-over in the author’s cloned voice

Record the deployed site with the browser wide enough to show every board column. Leave the site’s “Data by Coingecko API” credit in frame. Prepare a terminal in the PegLens checkout with dependencies installed and network access to GitHub and Solana devnet. Capture the actual verifier output.

## Screen and voice-over

| Time | Exact voice-over | Screen action | Caption |
| --- | --- | --- | --- |
| 00:00–00:11 | Do Solana liquid staking tokens trade at fair value? PegLens compares market quotes with on-chain reference rates. | Open `https://saylool.github.io/peglens/`. Hold on the headline and the first rows of the board. | Do Solana LSTs trade at fair value? |
| 00:11–00:25 | We read reference rates from Solana mainnet. For SPL pools, we divide the pool’s recorded lamports by its token supply. For Marinade, we read the stored rate. | Click **Method** to open `https://saylool.github.io/peglens/method.html`. Frame **Fair value**, its formula and the Marinade line. | On-chain reference rate · SOL per token |
| 00:25–00:46 | The board ranks qualifying direct SOL pool quotes by their gap to the reference rate. CoinGecko supplies the spot prices and pool reserves. The indicative group shows rates from thinner pools or USD ratios. | Click **Board** to open `https://saylool.github.io/peglens/index.html`. Point to **data age**, then sweep across **Deviation (bps)**, **Market rate (SOL)**, **Pool liquidity** and **Indicative rates**. Scroll just far enough to show the attribution under the table. | Fair rate · Market rate · Pool liquidity |
| 00:46–00:58 | On jitoSOL, the chart compares market history with fair value. Solid fair value marks come from on-chain samples. Dashed marks are estimates. | Click **jitoSOL** on the board to open `https://saylool.github.io/peglens/token.html?t=jitoSOL`. Scroll to **Deviation from fair value** and hold with the legend and chart note in frame. | Fair value · Sampled on-chain or modeled |
| 00:58–01:07 | The venue table puts each pool’s quote next to its reserve and reported trading volume. | On the same page, scroll to **Pools by reserve** and point across **Price (SOL)**, **Reserve** and **24h volume**. | Reserve and 24h volume by pool |
| 01:07–01:17 | The same chart fits inside an article. Copy the iframe here, or open the card by itself. | Scroll to **Share this card**, click **Copy iframe**, then click **Open card**. Hold on `https://saylool.github.io/peglens/embed/index.html?t=jitoSOL` in the new tab. | Embeddable jitoSOL chart |
| 01:17–01:42 | An early quote made BNSOL look about five and a half percent below fair value. We traced it to a pool with zero reported volume and fixed the selection rule before making a claim. The Method page shows how those pools are filtered out. | Cut to `https://saylool.github.io/peglens/method.html`. Scroll to **Market rate and discount** and point to the zero-volume rule. Then open `https://saylool.github.io/peglens/method.html#attest` and frame the correction above the transaction table. | BNSOL · Apparent 5.5% discount from a zero-volume pool |
| 01:42–01:57 | On December twelfth, bbSOL averaged about nineteen basis points below its on-chain reference rate across six direct pool observations over three point seven hours. | Open the [12 Dec bbSOL finding](https://saylool.github.io/peglens/reports.html#finding-2026-12-12-bbSOL). Frame the sample count, observation window and input links. | bbSOL · −18.61 bps on average · 6 observations |
| 01:57–02:21 | Each day PegLens records the data file’s hash in a Solana devnet memo. This command recomputes it and checks it against the memo. The match confirms the file still contains the exact data hashed that day. | Open `https://saylool.github.io/peglens/method.html#attest`. Click **Verify on Explorer (devnet)** in the **2026-12-12** row. Show the memo transaction, then cut to the terminal and run `npm run verify -- 2026-12-12 --published`. Hold on `MATCH` and the two hashes. | Dec 12, 2026 · Solana devnet · SHA-256 match |
| 02:21–02:31 | The Stablecoins page shows how far four Solana stablecoins trade from one dollar. | Switch back to PegLens. Click **Stablecoins** to open `https://saylool.github.io/peglens/stables.html`. Frame **Deviation**, then scroll to the charts. | Stablecoin deviation from $1 |
| 02:31–02:45 | The board puts every ranked observation beside its pool reserve. The token chart and daily report are available to embed or cite. | Click **Board** to open `https://saylool.github.io/peglens/index.html`. Hold on the board for the first sentence, then open **Reports** and end with the site URL on screen. | saylool.github.io/peglens/ |

The finding beat cites the dated published result. If the recording uses a newer finding, match its date, gap, observation window and sample count to the source shown.

## X post draft

Do Solana liquid staking tokens trade at fair value? PegLens compares CoinGecko API prices with on-chain reference rates. The board shows pool liquidity, offers embeddable charts and links to daily snapshots verified on Solana devnet. https://saylool.github.io/peglens/ @coingecko_api @superteam

## Submission description

PegLens tracks eight Solana liquid staking tokens. The board ranks qualifying direct SOL pool prices from CoinGecko API against on-chain reference rates and labels indicative rows separately. Token pages compare market history with sampled and modeled fair value, show pool quotes, reserves and volume, and provide embeddable charts. A separate page tracks four stablecoins against $1. A daily Solana devnet memo records the snapshot’s SHA-256 hash, which anyone can check with `npm run verify -- 2026-12-12 --published`. The live site includes a daily peg report, and the public repo provides a keyless fixture demo. [Live app](https://saylool.github.io/peglens/) · [Public repository](https://github.com/Saylool/peglens)
