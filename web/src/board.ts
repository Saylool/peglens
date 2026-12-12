import { $, el, loadLatest, nav, footer, bps, num, usd, ageText, deviationTone, thin, sym, sampleBanner, pricingPool, methodLabel, isUsdRatio, loadFindings, footnote, pageHeading, scrollTable, tableHead, STALE_AGE_MIN, snapshotUnavailable, tokenLogo } from './lib';
import { microBar, pegStrip, recentHistory, tokenHistories, sparkline } from './peg';
import { heatmap } from './heatmap';
import { addInsightFinding, addInsightProof, currentInsight } from './insight';
import { headerProof, loadProof } from './proof';

nav('board');
footer(null);
const app = $('#app');

(async () => {
  const latestPromise = loadLatest().catch(snapshotUnavailable);
  const findings = loadFindings();
  const latest = await latestPromise;
  if (!latest) return;
  const lsts = latest.tokens.filter((t) => t.kind === 'lst').sort((a, b) => (a.discountPct ?? Infinity) - (b.discountPct ?? Infinity));
  const age = ageText(latest.generatedAt);
  const { card, links, finding } = currentInsight(latest, lsts);
  const overview = el('div', { class: 'board-overview' },
    el('p', { id: 'peg', class: 'meta', role: 'status' }, 'Loading deviation history…'));
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    pageHeading('Solana LST board', 'Solana liquid staking tokens measured against on-chain redemption value.'),
    card, overview);
  footer(latest);
  const proof = loadProof(latest);
  void headerProof(latest, proof);
  void proof.then((item) => addInsightProof(links, item));
  void findings.then((items) => addInsightFinding(finding, latest, items));
  if (!lsts.length) {
    overview.replaceChildren(el('p', { class: 'chart-empty meta' }, 'No liquid staking tokens in this snapshot.'));
    return;
  }

  const histories = await tokenHistories(lsts);
  const history = recentHistory(histories, latest.generatedAt);
  const limit = pegStrip(lsts, history, latest.generatedAt);
  overview.append(heatmap(lsts, histories, latest.generatedAt));
  const heatScroll = overview.querySelector('.heat-scroll');
  if (heatScroll) heatScroll.scrollLeft = heatScroll.scrollWidth;
  const rows = lsts.map((t, index) => {
    const top = pricingPool(t);
    const ratio = isUsdRatio(t.marketMethod);
    const href = `./token.html?t=${sym(t.symbol)}`;
    const basis = ratio ? footnote('basis-ratio', '2', methodLabel(t.marketMethod))
      : t.marketMethod === 'pool-sol-quote' ? footnote('basis-pool', '1', methodLabel(t.marketMethod)) : '—';
    const stale = t.stale || age.minutes > STALE_AGE_MIN;
    const tr = el('tr', { class: 'click' },
      el('td', { class: 'rank' }, String(index + 1)),
      el('th', { scope: 'row' }, el('a', { href, class: 'token-link token-identity' }, tokenLogo(t), t.symbol)),
      el('td', {}, el('div', { class: 'deviation-cell' }, microBar(t.discountPct, limit),
        el('span', { class: `disc ${deviationTone(t.discountPct)}`, title: `${t.symbol} deviation in basis points` }, bps(t.discountPct)))),
      el('td', { class: 'trend' }, sparkline(history.get(t.symbol) ?? [])),
      el('td', {}, num(t.fairRate, 6)),
      el('td', {}, num(t.marketRateInSol, 6), basis),
      el('td', {}, usd(top?.reserveUsd ?? null),
        top ? el('small', { class: 'cell-detail' }, top.dex, thin(t) ? ' · Thin' : '') : null),
      el('td', { class: stale ? 'status' : 'meta' }, t.stale ? 'Stale' : age.text),
    );
    tr.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('a')) location.href = href; });
    return tr;
  });
  const table = el('table', { id: 'board', class: 'market-table' },
    tableHead('Rank', 'Token', 'Deviation (bps)', '24h', 'Fair rate (SOL)', 'Market rate (SOL)', 'Pool liquidity', 'Freshness'),
    el('tbody', {}, ...rows));
  app.append(
    el('div', { class: 'section-heading' }, el('h2', {}, 'Market quotes'),
      el('span', { class: 'meta' }, `${lsts.length} liquid staking tokens`)),
    el('p', { class: 'table-hint meta' }, 'Scroll for rates and liquidity →'),
    scrollTable(table, 'LST market quotes'),
    el('div', { class: 'table-notes' },
      el('span', { id: 'basis-pool' }, el('sup', {}, '1'), ' Pool LST/SOL quote.'),
      el('span', { id: 'basis-ratio' }, el('sup', {}, '2'), ' USD ratio (on-chain LST/wSOL or aggregate LST/SOL). Reserve shows the deepest pool for context.'),
      el('span', {}, 'Thin: pool reserve below $50k. Freshness shows snapshot age or a source flagged stale.')),
    el('div', { class: 'cardfoot' }, el('a', { class: 'attr', href: './method.html' }, 'How this is computed'),
      el('a', { class: 'attr', href: './reports.html' }, 'Reports and daily archive →')));

})();
