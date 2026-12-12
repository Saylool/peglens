import { $, el, loadLatest, loadAttest, nav, footer, sampleBanner, pageHeading, scrollTable, tableHead, followFragment } from './lib';
import { TOKENS } from '../../src/core/tokens';
import { erratumBadge, erratumNote, loadErrata } from './errata';
import { headerProof, loadProof } from './proof';

nav('method');
footer(null);
const app = $('#app');

(async () => {
  const attestations = loadAttest();
  const [latest, attest, errata] = await Promise.all([loadLatest().catch(() => null), attestations, loadErrata()]);
  const sections = [
    ['fair', 'Fair value'], ['market', 'Market rate and discount'], ['history', 'Modeled vs sampled history'],
    ['budget', 'CoinGecko call budget'], ['accounts', 'Accounts read'], ['attest', 'Devnet attestations'],
  ];
  const article = el('article', { class: 'method-copy' });
  const toc = el('nav', { class: 'method-toc', 'aria-label': 'On this page' },
    el('p', { class: 'meta' }, 'On this page'),
    ...sections.map(([id, label]) => el('a', { href: '#' + id }, label)));
  app.replaceChildren(sampleBanner(latest) ?? '',
    pageHeading('Method', 'How PegLens measures deviation and verifies its daily snapshots.'),
    el('div', { class: 'method-layout' }, toc, article));
  article.append(
    el('h2', { id: 'fair' }, 'Fair value'),
    el('p', {}, 'For stake-pool LSTs the fair rate is the SOL each token redeems for:'),
    formula('Fair rate', 'Total lamports', 'Pool token supply'),
    el('p', {}, 'Read from the pool account (SPL stake pool layout, also used by the Sanctum forks). Marinade mSOL uses the price in its state account. If a pool has not updated this epoch the row is flagged stale.'),
    formula('mSOL fair rate', 'msol_price', el('span', {}, '2', el('sup', {}, '32'))),
    el('h2', { id: 'market' }, 'Market rate and discount'),
    formula('Discount', 'Market LST/SOL', 'Fair rate', '− 1'),
    el('p', {}, 'PegLens prefers the highest-reserve SOL pool above the $50k cutoff. It skips pools with zero 24-hour volume and checks pool quotes against CoinGecko’s aggregate LST/SOL rate when available. If the pool quote or on-chain USD ratio differs from the aggregate by over 1%, PegLens uses the next available pricing source. The board labels the source. Stablecoin deviation is price − 1. A basis point is 0.01 percentage points.'),
    el('h2', { id: 'history' }, 'Modeled vs sampled history'),
    el('p', {}, 'PegLens models earlier fair rates using the current and previous epoch rates, assuming constant growth per epoch. A dashed line and band show modeled deviations and their uncertainty. The chart hides modeled gaps smaller than their uncertainty. Solid lines show rates sampled on-chain by PegLens. The secondary rate chart also includes market closes from dates with no fair rate. ' + (latest?.sample ? 'In the sample build, market history uses illustrative prices. With live snapshots, market history comes from CoinGecko.' : 'Market-side history is always real CoinGecko data.')),
    el('p', {}, 'The heatmap uses the latest matched observation each UTC day, followed by a market close paired with a modeled fair rate when available. Hatched cells mark modeled rates and expose their uncertainty. Days with either rate missing have empty cells.'),
    el('h2', { id: 'budget' }, 'CoinGecko call budget'),
    el('p', {}, latest ? `Today ${latest.budget.callsToday} of ${latest.budget.limit} calls used (Demo plan, 10,000 calls per month). A guard stops calls at the daily limit and serves the last cached value, flagged stale.` : 'A guard keeps usage under 250 calls per day and serves cached values, flagged stale, when exhausted.'),
    el('h2', { id: 'accounts' }, 'Accounts read'),
  );
  const rows = TOKENS.filter((t) => t.fairValueAccount && (!latest || latest.tokens.some((x) => x.mint === t.mint))).map((t) => el('tr', {},
    el('td', {}, t.symbol),
    el('td', {}, el('a', { class: 'mono', href: `https://explorer.solana.com/address/${t.fairValueAccount}`, target: '_blank', rel: 'noopener', title: t.fairValueAccount!, 'aria-label': t.fairValueAccount! }, t.fairValueAccount!)),
    el('td', {}, t.program ?? ''),
  ));
  article.append(scrollTable(el('table', { class: 'accounts' }, tableHead('Token', 'Fair-value account (mainnet)', 'Program'), el('tbody', {}, ...rows)), 'Mainnet accounts'));

  article.append(el('h2', { id: 'attest' }, 'Verify (devnet attestations)'), el('p', {}, 'Once per UTC day, PegLens writes the SHA-256 hash of the daily data file to Solana devnet as an SPL Memo. Recompute it with ', el('code', {}, 'npm run verify <date>'), ' and compare.'));
  const affected = latest?.sample ? [] : errata.filter((entry) => entry.affected.includes(`daily ${entry.date}`));
  article.append(...affected.map(erratumNote));
  if (attest.items.length === 0) article.append(el('p', { class: 'meta' }, 'No attestations published yet.'));
  else {
    const arows = attest.items.slice().reverse().map((a) => el('tr', {},
      el('td', {}, a.date, affected.some((entry) => entry.date === a.date) ? erratumBadge() : null),
      el('td', {}, el('span', { class: 'mono', title: a.sha256 }, `${a.sha256.slice(0, 10)}...${a.sha256.slice(-6)}`)),
      el('td', {}, a.explorerUrl.startsWith('https://') ? el('a', { href: a.explorerUrl, target: '_blank', rel: 'noopener' }, 'Verify on Explorer (devnet)') : 'invalid link'),
    ));
    article.append(scrollTable(el('table', { id: 'attest-table' }, tableHead('Date', 'SHA-256', 'Memo'), el('tbody', {}, ...arows)), 'Devnet attestations'));
  }
  footer(latest);
  followFragment();
  if (latest) void headerProof(latest, loadProof(latest, attestations)).then(followFragment);
})();

function formula(label: string, numerator: string, denominator: Node | string, tail = ''): HTMLElement {
  return el('div', { class: 'formula' }, el('span', {}, label + ' ='),
    el('span', { class: 'fraction' }, el('span', {}, numerator), el('span', { class: 'visually-hidden' }, 'divided by'), el('span', {}, denominator)),
    tail);
}
