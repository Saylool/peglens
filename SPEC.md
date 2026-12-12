# PegLens | SPEC

- Project / type / version: Long Tail Hackathon (Superteam x CoinGecko), track **Analytics, Data & Media** · web data product · v1 · Status: **Onay bekliyor** (waiting for Samet's approval of scope + gate G1)
- Written 2026-12-12 16:30 TRT from: `ekip/out-fikir-adaylari.md` (Candidate 1), `ekip/out-arastirma-kurallar.md` ([K]), `ekip/juri/arastirma-longtail/tur1-gemini.md` (jury R1 fixes 1, 2, 3, 5, 6b resolved below), live mainnet RPC + GeckoTerminal reads done today (marked "verified 12-12").
- Deadline: **2026-12-16 02:59 TRT** (Earn). Internal submit target: **2026-12-15 23:00 TRT**. Results 2026-12-22 15:00 TRT.
- Solo entry, owned by Samet. Code built by AI agents (Codex first per routing rule; Claude subagents as fallback). Mainnet **read-only**, devnet for writes. No mainnet spend.

## 1. Goal and one-line idea
- One line: **"Every Solana LST has a provable on-chain value. PegLens shows, live, how far the market price drifts from it, and where stablecoins drift from $1."**
- User: LST holders deciding where/when to exit or buy, LP managers, crypto writers who embed charts. They read a ranked board, open a token page, copy an embed or the daily peg report.
- Insight seed (verified 12-12 16:20, one snapshot, not yet a finding): market LST/SOL vs on-chain rate was jitoSOL −0.35 %, bSOL −0.31 %, JupSOL −0.32 %, mSOL −0.45 %, bbSOL −0.40 %, hSOL **−2.3 %**, vSOL +0.13 %, BNSOL −0.02 %. Must be re-measured from pool SOL quotes before any claim is published.

## 2. Judging criteria → feature that proves it
| Criterion ([K] Q1) | Proof in PegLens |
|---|---|
| Usefulness | Ranked "discount to fair value" board + "best venue" per LST (cheapest pool to buy below fair value); daily peg report text a holder can act on next week |
| CoinGecko data at work | 6 endpoint families (table §5) drive every market number: batched onchain token price, pools per token, pools/multi, pool OHLCV, coin market_chart, simple price. Attribution "Data by CoinGecko API" on every view/embed |
| Execution | Judge path: `npm ci && npm run demo` works **with no key** from committed fixtures; `npm run snapshot` works with their own Demo key; live site on GitHub Pages; CI runs tests |
| Solana integration | Fair value computed from raw mainnet stake-pool accounts (3 SPL stake-pool program IDs + Marinade state) via RPC; every daily snapshot hash attested on **devnet via SPL Memo**, linked to Explorer from the UI |
| Design and demo | One hero chart (fair-value line vs market line, discount band), 3-min script §11 |
| Analytics lens: "original and accurate, would people share it?" | Original: the fair-value number is not on CoinGecko. Accurate: fixture-tested math, method page, modeled vs sampled data visibly separated, on-chain attestations. Shareable: `/embed/?t=jitosol` iframe widget + copyable report card |

## 3. Token list (exact; all addresses verified 12-12 by mainnet RPC owner + account decode unless marked)
LSTs (fair value = `total_lamports / pool_token_supply` from the pool account; SPL layout offsets 162 pool_mint, 258 total_lamports, 266 pool_token_supply, 274 last_update_epoch; epoch 1112 at check):

| Token | Mint | Fair-value account | Owner program | Rate 12-12 | CG onchain price 12-12 |
|---|---|---|---|---|---|
| jitoSOL | J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn | Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb | SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy (SPL) | 1.316346 | yes |
| BNSOL | BNso1VUJnh4zcfpZa6986Ea66P6TCp59hvtNJ8b1X85 | Hr9pzexrBge3vgmBNRR8u42CNQgBXdHm4UkUN2DH4a7r | SPoo1… (SPL) | 1.144275 | yes |
| bSOL | bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1 | stk9ApL5HeVAwPLr3TLhDXdZS8ptVu7zp6ov8HFDuMi | SPoo1… (SPL) | 1.330718 | yes |
| vSOL | vSoLxydx6akxyMD9XEcPvGYNGq6Nn66oqVb3UkGkei7 | Fu9BYC6tWBo1KMKaP3CFoKfRhqv9akmy3DuYwnCyWiyC | SPoo1… (SPL) | 1.184777 | yes |
| JupSOL | jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v | 8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr | SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn (Sanctum single-validator fork) | 1.224262 | yes |
| hSOL | he1iusmfkpAdwvxLNGV8Y1iSbj4rUy6yMhEA3fotn9A | 3wK2g8ZdzAH8FJ7PKr2RcvGh7V9VYson5hrVsJM5Lmws | SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY (Sanctum multi fork) | 1.200661 | yes |
| bbSOL | Bybit2vBJGhPF52GBdNaQfUJ6ZpThSgHBobjWZpLPb4B | 2aMLkB5p5gVvCwKkdSo5eZAL1WwhZbxezQr1wxiynRhq | SP12… (Sanctum multi fork) | 1.183825 | yes |
| mSOL | mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So | 8szGkuLTAux9XMgZ2vtY39jVSowEcpBfFfD8hXSEqdGC (Marinade State) | MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD | 1.423495 | yes |

- Same 611-byte layout for all three stake-pool program IDs (verified: decode returns the right mint for each). Brand names for the mints are from the mint prefixes + common knowledge: **name labels doğrulanmadı**, Day-1 task: confirm each name via CoinGecko `/coins/list?include_platform=true` match on the mint.
- mSOL: `msol_mint` at offset 8 verified; fair value = `msol_price / 2^32`, field found at **offset 512 by value scan (doğrulanmadı)**. Day-1: confirm against Marinade IDL/SDK `mSolPrice`; if not confirmed by M1, cut mSOL.
- Dropped: dSOL (Drift, Dso1bD…): GeckoTerminal returned no price 12-12. Sanctum INF: not a stake pool (basket), out of scope.
- Stablecoins (fair value = $1.00): USDC EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v · USDT Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB · PYUSD 2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo (Token-2022) · USDS USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA. All 4 mints verified on RPC; all priced by GeckoTerminal 12-12. Plus wSOL So11111111111111111111111111111111111111112 as the SOL reference.
- Total = 13 addresses → fits one `token_price` call (Demo max **30** per request, docs read 12-12).

## 4. Data flow (no server, no key in the browser)
```
GitHub Actions cron (every 30 min, secrets: COINGECKO_API_KEY, DEVNET_ATTESTER_KEY)
  └─ scripts/snapshot.ts
       ├─ Solana mainnet RPC: getMultipleAccounts(8 fair-value accounts) + getEpochInfo  → fair rates
       ├─ CoinGecko (tiered cache, budget guard)                                         → market prices, pools, history
       ├─ compute: discount = market_LST_in_SOL / fair_rate − 1 ; stable dev = price − 1
       ├─ write data/latest.json, data/history/YYYY-MM-DD.json, data/report/YYYY-MM-DD.md
       └─ once per UTC day: sha256(daily file) → SPL Memo tx on devnet → data/attest.json
  └─ commit data/ to branch `data` (persistent, free, auditable git history)
  └─ build Vite site + copy data/ → deploy GitHub Pages
Browser: static HTML/JS reads ./data/*.json only. Zero API calls, zero keys.
Local judge: `npm run demo` (fixtures in data-fixtures/) or `npm run snapshot` (own .env key).
```
- Resolves jury fix 6b (static site vs no-key-leak): the key lives only in Actions secrets / local `.env`; the browser never calls CoinGecko (also avoids the CORS error, [K] Q4).
- Resolves jury fix 3 (persistence): snapshots persist in git branch `data` + Pages; no ephemeral free-host disk, no DB account. Pre-seeded 30-day history committed at M2.
- Market ratio: prefer the LST/SOL quote price of the LST's top pool (`base_token_price_quote_token` from pools data, SOL-quoted pools only); fallback = (LST USD / wSOL USD) from the **same** `token_price` response, so both legs share a timestamp. UI shows which method was used.

## 5. CoinGecko endpoints and call budget (Demo: 100 calls/min, **10,000 calls/month**, 365-day history)
| # | Endpoint | Use | Cadence / cache TTL | Calls/day |
|---|---|---|---|---|
| 1 | `/onchain/simple/networks/solana/token_price/{13 addresses}` | live USD price, all tokens, 1 batched call | every 30 min | 48 |
| 2 | `/simple/price?ids=solana,<LST ids>,<stable ids>&vs_currencies=usd` | aggregated (CEX+DEX) price vs onchain price | every 60 min | 24 |
| 3 | `/onchain/networks/solana/tokens/{mint}/pools` | pool discovery per LST/stable (top 20) → pick top 2 SOL-quoted pools | daily | 12 |
| 4 | `/onchain/networks/solana/pools/multi/{≤30 pools}` | per-venue price, reserve, 24h volume → "best venue" | every 60 min | 24 |
| 5 | `/onchain/networks/solana/pools/{pool}/ohlcv/day?limit=31` | 30-day market-side history per LST top pool | daily | 8 |
| 6 | `/coins/{id}/market_chart?vs_currency=usd&days=31&interval=daily` | 30-day aggregated history per token (LST/SOL ratio uses solana series) | daily | 13 |
| 7 | `/coins/list?include_platform=true` | map mint → coin id (one-time, cached in repo) | once | ~0 |
| | **Total** | | | **≈129/day ≈ 3,900/month** |
- Under the jury's <300/day and the 10k/month cap with 2.5x headroom. A `budget.ts` guard counts calls in `data/budget.json`, refuses to exceed 250/day, and serves last cached value (stale flag in UI).
- One-time backfill at M2: #5 + #6 with `days=31` (~21 calls). Local judge run: `npm run snapshot` = 1 full run ≈ 40 calls; `npm run demo` = 0 calls.
- Key: Demo key header `x-cg-demo-api-key` on `api.coingecko.com/api/v3`; optional `CG_PLAN=pro` switches to `x-cg-pro-api-key` on `pro-api.coingecko.com` (Analyst key, local dev only; expires 31 Dec). Live site uses the Demo key so it survives judging and after.
- Analyst-only upgrades (mention in README, not built): `top_holders`/`holders_chart` (who holds discounted supply), megafilter (auto-discover new LST pools), WebSocket live board, history >365 days.
- Cache/update frequency per endpoint: docs page did not render the values → **doğrulanmadı**; assume ≥30 s server cache.

## 6. Solana on-chain reads and fair value
- RPC: `SOLANA_RPC_URL` (default public `https://api.mainnet-beta.solana.com`, verified working 12-12 incl. `getProgramAccounts`); 2 calls per run (`getMultipleAccounts`, `getEpochInfo`).
- SPL / Sanctum forks: decode own minimal borsh reader for offsets above; cross-check with `@solana/spl-stake-pool` `StakePoolLayout` (fields `totalLamports`, `poolTokenSupply`, `lastUpdateEpoch`, `lastEpochTotalLamports`, `lastEpochPoolTokenSupply`, verified in `solana-program/stake-pool` `clients/js-legacy/src/layouts.ts` 12-12). If `last_update_epoch < current epoch`, mark rate "stale (pool not yet updated this epoch)".
- Marinade: `msol_price / 2^32` (see §3 caveat).
- **30-day historical fair-value line (jury fix 2), method decided:**
  1. Anchors on-chain: current rate R0 (epoch E) and previous-epoch rate R1 = `lastEpochTotalLamports / lastEpochPoolTokenSupply` (epoch E−1) → per-epoch growth g = R0/R1 − 1.
  2. Backfill: for epoch E−k, R(E−k) = R0 / (1+g)^k, k = 1..16 (~17 days: live epochs measured ~25.8 h on 12-12, decision 12-12: keep 16 so the band stays ≤0.16 %, below typical discounts; the market line still shows 30 days; epoch boundaries from `getEpochSchedule` + slot times). Drawn as a **dashed "modeled" line** with an error band of ±k·0.01 % (bound to be re-derived at M1 from 2 forward epochs; if the band exceeds the median discount, show only the market-side history + sampled points).
  3. Forward sampling: every run records the real on-chain rate; from 12-13 onward the line is **solid "sampled"**. Committed seed file `data/history/seed-2026-12-13.json`.
  4. Rejected: rebuilding from past transactions (tx meta holds no stake-pool account data or mint supply); historical `getAccountInfo` (RPC has no historical state).
  Method page in the site + README states this plainly (guards against "fabricated results", [K] Q1).
- **Meaningful Solana use, decision: devnet SPL Memo attestation, not an Anchor program.** Once per UTC day the job sends a devnet tx to Memo program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` with `peglens:v1:<date>:<sha256 of daily file>:<top3 discounts>`. UI "Verify" links to Solana Explorer (devnet). Why: same verifiability (timestamped, immutable, hash-checkable by `npm run verify <date>`), zero program-deploy risk in 2.5 days; an Anchor PDA adds build/deploy/test time without changing what a judge can verify. Devnet keypair generated by the job, only in Actions secret/local `.env`, funded by devnet airdrop (zero value).

## 7. Tech stack (simple, free)
- TypeScript, Node 22, npm. `@solana/web3.js` (RPC + memo tx), `@solana/spl-stake-pool` (cross-check only), `zod` (validate API responses), `vitest` (tests), `msw` or fetch mocks.
- Frontend: Vite + vanilla TS + Chart.js; pages `/` (board), `/token.html?t=`, `/stables.html`, `/embed/?t=`, `/method.html`. Light/dark, mobile-readable.
- Hosting: GitHub Pages from the public repo; scheduler: GitHub Actions cron. No other accounts.
- Repo layout: `src/core/` (fairvalue, coingecko client, budget, compute), `scripts/` (snapshot, attest, verify, demo), `web/`, `data-fixtures/`, `tests/`.

## 8. README requirements ([K] Q3; checklist for "done")
- Setup steps; `.env.example` with `COINGECKO_API_KEY=`, `CG_PLAN=demo`, `SOLANA_RPC_URL=`, `DEVNET_ATTESTER_KEY=` (no real values); `npm run demo` (no key) and `npm run snapshot` paths.
- "How CoinGecko API is used" (table §5 condensed + budget), "How Solana is used" (§6: accounts, formula, memo attestation, Explorer link).
- 2–4 screenshots/GIFs (board, token chart, embed in a blank page, Explorer memo).
- "Data by CoinGecko API" attribution note + where it appears; method + limitations (modeled vs sampled); statement "built from 1 Dec 2026, new project"; live URL; no AI framing in the pitch.
- Attribution guide page was Cloudflare-blocked → exact logo rules **doğrulanmadı**; use the Kit wording "Data by CoinGecko API" with a link to coingecko.com/en/api on every chart, table and embed.

## 9. Test plan
- Unit (vitest): stake-pool decoder against **committed real account fixtures** captured 12-12 (raw base64 of Jito4AP…, stk9Ap…, 8VpRhu…, 3wK2g8…, 8szGku…) with expected rates (1.316346…, 1.330718…, 1.224262…, 1.200661…, 1.423495…); discount math (known in/out pairs, sign, bps rounding); stablecoin deviation; backfill formula (k=0 returns R0, monotonic); stale-epoch flag.
- API mock tests: recorded CoinGecko JSON fixtures for endpoints 1–6 (recorded once with the key, key stripped); tests for 429 → backoff + cached fallback, missing address ignored (CG drops unknown mints), budget guard blocks call 251, zod rejects malformed payload.
- Secret checks: CI step greps built `dist/` and repo for the key pattern and fails if found; `.env` in `.gitignore`; pre-commit `gitleaks` (or grep) run before every push.
- E2E smoke (in README, also CI): `npm ci && npm run demo` → serves site on localhost, Playwright headless opens `/`, asserts board has ≥8 rows, a chart canvas, and the text "Data by CoinGecko API"; `npm run verify <date>` recomputes the hash and matches the devnet memo.
- Live check after deploy: Pages URL loads, `latest.json` age < 60 min, `budget.json` < 250/day.

## 10. Milestones (TRT) and cut list
| When | Milestone | Owner |
|---|---|---|
| 12-12 23:59 | G1: Samet OKs this SPEC; Analyst form filled (closes 13-12 02:59); Demo key in local `.env` | Samet |
| 13-12 14:00 | M1: core lib + decoder fixtures + CG client/budget/mocks green; mSOL offset confirmed or cut; names confirmed | Codex |
| 13-12 23:00 | M2: public repo + Actions secrets set (G2); first live snapshots + 30-day seed committed; first devnet memo | Codex + Samet gate |
| 14-12 20:00 | M3: board, token page, stables, embed, method page, daily report on Pages | Codex |
| 15-12 12:00 | M4: README + screenshots + E2E smoke green; independent jury R1 (other family) | Claude manages |
| 15-12 19:00 | M5: fixes from jury; demo video recorded and checked by Neon with audio | Samet voice + AI edit |
| 15-12 23:00 | M6: Samet submits on Earn (4 h buffer) | Samet |
- Cut order if behind (first to go): (1) report card image (keep text report) → (2) `/simple/price` aggregated comparison → (3) mSOL → (4) per-pool best venue (keep top pool only) → (5) stablecoin tab → (6) embed route. **Never cut:** fair-value decode + tests, CoinGecko-driven board + hero chart, devnet memo, README judge path, attribution.

## 11. 3-minute demo video outline
1. 0:00–0:20 Hook: "Your hSOL is worth X SOL on-chain. The market pays Y. Here is the gap, live." (use the real number of the day).
2. 0:20–1:10 Board ranked by discount → open one LST: fair-value line (Solana RPC, dashed modeled / solid sampled) vs market line (CoinGecko); best-venue table.
3. 1:10–1:40 Stablecoin tab: biggest peg wobble of the month from CoinGecko history.
4. 1:40–2:15 Share: paste the embed into a blank page; copy the daily peg report.
5. 2:15–2:45 Trust: method page, click "Verify" → devnet memo on Explorer, `npm run verify` matches.
6. 2:45–3:00 "How it works" slide: which number comes from which CoinGecko endpoint / which Solana account; README one-liner.

## 12. Risks
1. **Modeled history error ≈ size of the discounts** (most LSTs −0.3 % range): hero chart could look like noise or be called fabricated. Mitigation: error band, modeled/sampled split, fall back to market-side history + sampled points.
2. Market ratio noise: USD/USD ratio across pools can show fake gaps (e.g. hSOL −2.3 % may be a thin-pool artifact). Mitigation: SOL-quoted top pool price, min-liquidity filter (e.g. reserve ≥ $50k), show liquidity next to every discount.
3. GitHub Actions cron delays/skips (common up to tens of minutes) → stale board. Mitigation: show data age; acceptable for a 30-min product.
4. Public RPC rate limits / devnet airdrop faucet limits. Mitigation: 2 RPC calls/run, retry; `SOLANA_RPC_URL` override; airdrop once, ~0.000005 SOL per memo.
5. Token-name or mint mapping error → "numbers wrong". Mitigation: Day-1 verification via `/coins/list` + decoder tests.
6. Overlap with other Analytics entries (no survey of submitted projects) → doğrulanmadı.

## 13. Defaults (applied, no re-approval)
English UI and README; Analytics track only; read-only mainnet, devnet writes; no wallet connect, no accounts, no alerts, no trading, no LLM/AI framing; Claude manages and verifies, production goes to the team (Codex code, independent jury from another family, dot gets research side-tasks e.g. LST name checks); key never printed or logged, never in vault or repo.

## 14. Hard bans
Real keys in repo, logs, prompts, browser bundle or vault; any mainnet transaction; publishing numbers not produced by the pipeline; reskinning the Builder Kit `rwa-analytics` recipe; entering the project in a second track.

## 15. Done definition
Live Pages URL with ≥24 h of sampled data; all §9 tests green in CI; README §8 checklist complete; ≥2 devnet memos verifiable; demo video ≤3:00 passes Neon full watch with audio; independent jury average ≥8, no criterion <6 (max 3 rounds, then back to Samet).

## 16. Samet's gates
| Gate | What | When |
|---|---|---|
| G1 | Approve SPEC; fill Analyst form; create CoinGecko Demo key, paste it into local `.env` only (AI never prints it) | 12-12 |
| G2 | Public GitHub repo creation under his account; add Actions secrets (`COINGECKO_API_KEY`, `DEVNET_ATTESTER_KEY`); enable Pages | 13-12 evening |
| G3 | Hosting = GitHub Pages (no new hosting account) | with G2 |
| G4 | X handle for the form; any X build-in-public post (draft by AI, Samet approves) | 15-12 |
| G5 | Demo voice/record; video upload (YouTube unlisted or Loom) | 15-12 |
| G6 | Final submit on Superteam Earn | 15-12 23:00 |

## 17. Open questions for Samet
1. Repo/hosting: OK to use your main GitHub account with a public repo `peglens` + GitHub Pages (no other hosting account)? (Recommendation: yes.)
2. Demo voice: your own voice in English, your ElevenLabs clone in English, or captions + music only? (Recommendation: ElevenLabs clone, English, you approve the script.)
3. X: which handle goes in the form, and do you want 1–2 build-in-public posts tagging `@coingecko_api` and `@superteam` (drafts by AI, you post)? (Recommendation: one post at submit.)
4. Snapshot commits: OK that the public repo's `data` branch gets an automated commit every 30 min until 31 Dec (then the cron is switched to daily)? (Recommendation: yes.)
