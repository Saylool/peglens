import { $, el, loadLatest, loadAttest, nav, footer, sampleBanner, pageHeading, scrollTable, tableHead, followFragment } from './lib';
import { TOKENS } from '../../src/core/tokens';
import { erratumBadge, erratumNote, loadErrata } from './errata';
import { headerProof, loadProof } from './proof';
import { MIN_LST_VOLUME_USD, MIN_RESERVE_USD, MIN_STABLE_TURNOVER } from '../../src/core/compute';

const dollars = (value: number) => `$${value.toLocaleString('en-US')}`;

nav('method');
footer(null);
const app = $('#app');

(async () => {
  const attestations = loadAttest();
  const [latest, attest, errata] = await Promise.all([loadLatest().catch(() => null), attestations, loadErrata()]);
  const sections = [
    ['fair', 'Fair value'], ['market', 'Market rate and discount'], ['discount', 'Why a discount exists'], ['history', 'Modeled vs sampled history'],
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
    el('p', {}, 'For the tracked SPL stake pools and Sanctum forks, fair value is the pool’s accounting rate in SOL per token before exit costs.'),
    formula('Fair rate', 'Total lamports', 'Pool token supply'),
    el('p', {}, 'An SPL pool update rolls staking rewards into the account after the epoch changes. PegLens flags a pool whose last_update_epoch is older than the epoch of the read. Marinade’s bot updates its stored mSOL price. PegLens reads the State price but has no matching epoch marker for that field.'),
    formula('mSOL fair rate', 'msol_price', el('span', {}, '2', el('sup', {}, '32'))),
    el('h2', { id: 'market' }, 'Market rate and discount'),
    formula('Discount', 'Market LST/SOL', 'Fair rate', '− 1'),
    el('p', {}, `PegLens prefers the highest-reserve direct LST/SOL pool with at least ${dollars(MIN_RESERVE_USD)} in reported reserve and ${dollars(MIN_LST_VOLUME_USD)} in reported 24 h volume. It rejects rates over 1% away from CoinGecko’s aggregate LST/SOL cross-rate when available. The next sources are the on-chain LST/wSOL USD ratio, the aggregate LST/SOL USD ratio, and finally an active pool below either threshold. The USD legs may reflect different venues or update times, even in one response.`),
    el('p', {}, 'The rank, peg strip and snapshot insight use fresh qualifying SOL pool quotes. Indicative USD ratios and thinner quotes are unranked. One basis point equals 0.01 percentage points.'),
    el('p', {}, `Stablecoin deviation measures CoinGecko’s aggregate USD price against $1. If that quote is unavailable, the deviation is left blank. The displayed Solana reserve requires at least ${dollars(MIN_RESERVE_USD)} in reported reserve and 24 h volume of at least $100 or ${MIN_STABLE_TURNOVER * 100}% of reserve, whichever is higher. The pool quote must also be within 25 bps of the aggregate when available. The screened reserve provides venue context for a separate aggregate price.`),
    el('p', {}, 'For example, a 1.1988 SOL market observation against a 1.2000 SOL on-chain reference rate is −10 bps. Pool reserve gives liquidity context. Execution depends on trade size, direction, route, fees and price impact.'),
    el('h2', { id: 'discount' }, 'Why a discount exists'),
    el('p', {}, 'A small negative gap can be expected. A pool withdrawal can charge a fee or return active stake that has to cool down before it becomes liquid SOL. Instant routes use available pool or reserve liquidity and may include swap fees, spread and price impact. A few basis points below the accounting rate can reflect those costs and timing.'),
    el('ul', {},
      el('li', {}, 'SPL stake pools may charge separate stake and SOL withdrawal fees. Jito’s documented direct unstake charges 10 bps and involves stake deactivation. Its instant path uses a routed swap. ', source('SPL stake-pool fees', 'https://www.solana-program.com/docs/stake-pool/fees'), ' · ', source('Jito unstaking', 'https://www.jito.network/docs/jitosol/get-started/unstaking-jitosol-flow/unstaking-overview/')),
      el('li', {}, 'Sanctum Infinity is a shared pool that prices LST swaps from on-chain valuations with asset-specific fees and available reserves. The Sanctum Router can use underlying stake accounts or reserve liquidity, so its output depends on the route. ', source('Infinity', 'https://learn.sanctum.so/docs/technical-documentation/infinity'), ' · ', source('Sanctum Router', 'https://learn.sanctum.so/docs/technical-documentation')),
      el('li', {}, 'Marinade documents a 20 bps protocol fee and an epoch-based wait for delayed mSOL unstaking. Its instant routes use a DEX swap or Marinade liquidity pool, with costs specific to the route. ', source('Marinade mSOL exits', 'https://docs.marinade.finance/marinade-protocol/protocol-overview/marinade-liquid/what-is-msol/'))),
    el('h2', { id: 'history' }, 'Modeled vs sampled history'),
    el('p', {}, 'Where an SPL pool exposes current and previous epoch rates, PegLens models up to 16 earlier epochs using constant per-epoch growth. A dashed line and an illustrative uncertainty band distinguish modeled points. The token chart hides modeled gaps smaller than that band. mSOL has sampled fair rates only. The secondary chart also shows market closes from dates with no fair rate. ' + (latest?.sample ? 'In the sample build, market prices are illustrative.' : 'Live market history comes from CoinGecko pool closes or aggregate USD history.')),
    el('p', {}, 'The heatmap uses direct SOL pool data. Each UTC day shows the last qualifying sample or a pool close paired with a modeled fair rate. Older chart samples may lack volume records. Hatched cells mark modeled rates. New findings require reported volume at every observation, use samples from the trailing 24 hours, and state the actual span.'),
    el('p', {}, 'Cross-token comparisons require at least three SPL/Sanctum peers whose discounts span no more than 10 bps, with the featured token at least 5 bps below the widest peer discount. Finding comparisons average at least three timestamps shared by all displayed tokens, or are labelled as comparisons of the final snapshot only.'),
    el('h2', { id: 'budget' }, 'CoinGecko call budget'),
    el('p', {}, latest ? `This snapshot used ${latest.budget.callsToday} of the app’s ${latest.budget.limit} calls for its UTC day. At the limit, cached responses may be used and flagged stale.` : 'A daily call guard can serve cached responses, flagged stale, when the limit is reached.'),
    el('p', {}, 'GitHub Actions schedules snapshots every 30 minutes at :07 and :37 UTC, with manual workflow dispatch as a fallback. The data branch shows actual publication times. The Actions log shows how each run was triggered and records a gap between the runs that began at 19:48 UTC on 12 Dec and 06:35 UTC on 13 Dec 2026. ',
      source('Data branch commits', 'https://github.com/Saylool/peglens/commits/data/'), ' · ', source('Snapshot runs', 'https://github.com/Saylool/peglens/actions/workflows/snapshot.yml')),
    el('h2', { id: 'accounts' }, 'Accounts read'),
  );
  const rows = TOKENS.filter((t) => t.fairValueAccount && (!latest || latest.tokens.some((x) => x.mint === t.mint))).map((t) => el('tr', {},
    el('td', {}, t.symbol),
    el('td', {}, el('a', { class: 'mono', href: `https://explorer.solana.com/address/${t.fairValueAccount}`, target: '_blank', rel: 'noopener', title: t.fairValueAccount!, 'aria-label': t.fairValueAccount! }, t.fairValueAccount!)),
    el('td', {}, t.program ?? ''),
  ));
  article.append(scrollTable(el('table', { class: 'accounts' }, tableHead('Token', 'Fair-value account (mainnet)', 'Program'), el('tbody', {}, ...rows)), 'Mainnet accounts'));

  article.append(el('h2', { id: 'attest' }, 'Verify (devnet attestations)'), el('p', {}, 'PegLens writes the SHA-256 hash of each frozen daily file to Solana devnet as an SPL Memo. From the repository, run ', el('code', {}, 'npm run verify -- 2026-12-13 --published'), ' to fetch the public file and verify its hash and signer. You can supply any date listed in the archive. The memo verifies file integrity. Market accuracy is evaluated separately.'));
  const affected = latest?.sample ? [] : errata.filter((entry) => entry.affected.includes(`daily ${entry.date}`));
  article.append(...affected.map((entry) => erratumNote(entry)));
  if (attest.items.length === 0) article.append(el('p', { class: 'meta' }, 'No attestations published yet.'));
  else {
    const arows = attest.items.slice().reverse().map((a) => el('tr', {},
      el('td', {}, a.date, affected.some((entry) => entry.date === a.date) ? erratumBadge() : null),
      el('td', {}, el('span', { class: 'mono', title: a.sha256 }, `${a.sha256.slice(0, 10)}...${a.sha256.slice(-6)}`)),
      el('td', {}, el('div', { class: 'memo-links' }, ...[a, ...(a.previous ?? [])].map((memo, i) =>
        memo.explorerUrl.startsWith('https://') ? source(i === 0 ? 'Verify on Explorer (devnet)' : `Additional memo ${i + 1} (devnet)`, memo.explorerUrl) : 'Invalid link'))),
    ));
    article.append(scrollTable(el('table', { id: 'attest-table' }, tableHead('Date', 'SHA-256', 'Memo'), el('tbody', {}, ...arows)), 'Devnet attestations'));
  }
  footer(latest);
  followFragment();
  if (latest) void headerProof(latest, loadProof(latest, attestations)).then(followFragment);
})();

function source(label: string, href: string): HTMLElement {
  return el('a', { href, rel: 'noopener', target: '_blank' }, label);
}

function formula(label: string, numerator: string, denominator: Node | string, tail = ''): HTMLElement {
  return el('div', { class: 'formula' }, el('span', {}, label + ' ='),
    el('span', { class: 'fraction' }, el('span', {}, numerator), el('span', { class: 'visually-hidden' }, 'divided by'), el('span', {}, denominator)),
    tail);
}
