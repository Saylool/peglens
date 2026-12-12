import { $, el, loadLatest, loadAttest, nav, footer, sampleBanner } from './lib';
import { TOKENS } from '../../src/core/tokens';

nav('method');
const app = $('#app');

(async () => {
  const [latest, attest] = await Promise.all([loadLatest().catch(() => null), loadAttest()]);
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    el('h1', {}, 'Method'),
    el('p', { class: 'lede' }, 'Every number on PegLens comes from a public Solana account or a CoinGecko endpoint. Nothing is entered by hand.'),
    el('h2', {}, 'Fair value'),
    el('p', {}, 'For stake-pool LSTs the fair rate is the SOL each token redeems for:'),
    el('div', { class: 'formula' }, 'fair rate = total_lamports / pool_token_supply'),
    el('p', {}, 'Read from the pool account (SPL stake pool layout, also used by the Sanctum forks). Marinade mSOL uses its state account: msol_price / 2^32. If a pool has not updated this epoch the row is flagged stale.'),
    el('h2', {}, 'Market rate and discount'),
    el('div', { class: 'formula' }, 'discount = market LST/SOL / fair rate − 1'),
    el('p', {}, 'PegLens prefers the highest-reserve SOL pool above the $50k cutoff. It skips pools with zero 24-hour volume and checks pool quotes against CoinGecko’s aggregate LST/SOL rate when available. If the pool quote or on-chain USD ratio differs from the aggregate by over 1%, PegLens uses the next available pricing source. The board labels the source. Stablecoin deviation is price − 1.'),
    el('h2', {}, 'Modeled vs sampled history'),
    el('p', {}, 'Solana RPC has no historical account state, so the past 30 days of fair value are backfilled from the current rate and the previous-epoch rate, assuming constant per-epoch growth. These points are drawn dashed with an error band. From the first snapshot onward every run records the real on-chain rate; those points are solid (sampled). ' + (latest?.sample ? 'In this build the history files are SAMPLE data and do not come from CoinGecko; with live snapshots the market-side history is real CoinGecko data.' : 'Market-side history is always real CoinGecko data.')),
    el('h2', {}, 'CoinGecko call budget'),
    el('p', {}, latest ? `Today ${latest.budget.callsToday} of ${latest.budget.limit} calls used (Demo plan, 10,000 calls per month). A guard stops calls at the daily limit and serves the last cached value, flagged stale.` : 'A guard keeps usage under 250 calls per day and serves cached values, flagged stale, when exhausted.'),
    el('h2', {}, 'Accounts read'),
  );
  const rows = TOKENS.filter((t) => t.fairValueAccount && (!latest || latest.tokens.some((x) => x.mint === t.mint))).map((t) => el('tr', {},
    el('td', {}, t.symbol),
    el('td', {}, el('a', { href: `https://explorer.solana.com/address/${t.fairValueAccount}`, target: '_blank', rel: 'noopener' }, t.fairValueAccount!)),
    el('td', {}, t.program ?? ''),
  ));
  app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Token', 'Fair-value account (mainnet)', 'Program'].map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)))));

  app.append(el('h2', { id: 'attest' }, 'Verify (devnet attestations)'), el('p', {}, 'Once per UTC day the SHA-256 of the daily data file is written to Solana devnet as an SPL Memo. Recompute it with npm run verify <date> and compare.'));
  app.append(
    el('h3', {}, 'Known issues'),
    el('p', {}, 'The frozen 2026-12-12 daily data file and its devnet memo record the original BNSOL (−5.52%) and hSOL (−2.06%) discounts. The old selection logic accepted a zero-volume pool quote for BNSOL and an outlier trade price for hSOL. The “Fix venue selection” commit corrected the selection logic for later snapshots. The memo still verifies against the frozen file because it records that file’s SHA-256 hash.'),
  );
  if (attest.items.length === 0) app.append(el('p', { class: 'meta' }, 'No attestations published yet.'));
  else {
    const arows = attest.items.slice().reverse().map((a) => el('tr', {},
      el('td', {}, a.date),
      el('td', {}, el('span', { class: 'mono', title: a.sha256 }, `${a.sha256.slice(0, 10)}...${a.sha256.slice(-6)}`)),
      el('td', {}, a.explorerUrl.startsWith('https://') ? el('a', { href: a.explorerUrl, target: '_blank', rel: 'noopener' }, 'Verify on Explorer (devnet)') : 'invalid link'),
    ));
    app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, el('table', { id: 'attest-table' }, el('thead', {}, el('tr', {}, ...['Date', 'SHA-256', 'Memo'].map((h) => el('th', {}, h)))), el('tbody', {}, ...arows)))));
  }
  footer(latest);
})();
