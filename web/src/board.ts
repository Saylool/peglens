import { $, el, loadLatest, nav, footer, bps, num, usd, ageText, deviationTone, thin, sym, sampleBanner, pricingPool, methodLabel, isUsdRatio, loadFindings, footnote, pageHeading, scrollTable, tableHead, STALE_AGE_MIN, snapshotUnavailable, tokenLogo } from './lib';
import { microBar, pegStrip, recentHistory, tokenHistories, sparkline } from './peg';
import { heatmap } from './heatmap';
import { addInsightFinding, addInsightProof, currentInsight } from './insight';
import { headerProof, loadProof } from './proof';
import { pricingVenue, rankLstQuotes } from '../../src/core/compute';
import type { TokenSnapshot } from '../../src/core/types';

nav('board');
footer(null);
const app = $('#app');

(async () => {
  const latestPromise = loadLatest().catch(snapshotUnavailable);
  const findings = loadFindings();
  const latest = await latestPromise;
  if (!latest) return;
  const { ranked, indicative, unavailable } = rankLstQuotes(latest.tokens);
  const lsts = [...ranked, ...indicative, ...unavailable];
  const age = ageText(latest.generatedAt);
  const { card, links, finding } = currentInsight(latest, ranked);
  const overview = el('div', { class: 'board-overview' },
    el('p', { id: 'peg', class: 'meta', role: 'status' }, 'Loading deviation history…'));
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    pageHeading('Solana LST board', 'Solana liquid staking tokens measured against on-chain reference rates.'),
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
  const history = recentHistory(histories, latest.generatedAt, true);
  const limit = pegStrip(ranked, history, latest.generatedAt);
  overview.append(heatmap(lsts, histories, latest.generatedAt));
  const heatScroll = overview.querySelector('.heat-scroll');
  if (heatScroll) heatScroll.scrollLeft = heatScroll.scrollWidth;
  const row = (t: TokenSnapshot, rank?: number) => {
    const top = pricingVenue(t) ?? pricingPool(t);
    const ratio = isUsdRatio(t.marketMethod);
    const href = `./token.html?t=${sym(t.symbol)}`;
    const basis = ratio ? footnote('basis-ratio', '2', methodLabel(t.marketMethod))
      : t.marketMethod === 'pool-sol-quote' ? footnote('basis-pool', '1', methodLabel(t.marketMethod)) : '—';
    const stale = t.stale || age.minutes > STALE_AGE_MIN;
    const tr = el('tr', { class: 'click', 'data-symbol': t.symbol },
      el('td', { class: 'rank' }, rank === undefined ? '—' : String(rank)),
      el('th', { scope: 'row' }, el('a', { href, class: 'token-link token-identity' }, tokenLogo(t), t.symbol)),
      el('td', {}, el('div', { class: 'deviation-cell' }, rank === undefined ? null : microBar(t.discountPct, limit),
        el('span', { class: `disc ${deviationTone(t.discountPct)}`, title: `${t.symbol} deviation in basis points` }, bps(t.discountPct)))),
      el('td', { class: 'trend' }, rank === undefined ? '—' : sparkline(history.get(t.symbol) ?? [])),
      el('td', {}, num(t.fairRate, 6)),
      el('td', {}, num(t.marketRateInSol, 6), basis),
      el('td', {}, usd(top?.reserveUsd ?? null),
        top ? el('small', { class: 'cell-detail' }, top.dex, thin(t) ? ' · Thin' : '') : null),
      el('td', { class: stale ? 'status' : 'meta' }, t.stale ? 'Stale' : age.text),
    );
    tr.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('a')) location.href = href; });
    return tr;
  };
  const group = (id: string, label: string, tokens: TokenSnapshot[]) => tokens.length
    ? el('tbody', { 'data-quote-group': id },
      el('tr', { class: 'quote-group' }, el('th', { colspan: '8', scope: 'rowgroup' }, label)),
      ...tokens.map((t, i) => row(t, id === 'ranked' ? i + 1 : undefined))) : null;
  const table = el('table', { id: 'board', class: 'market-table' },
    tableHead('Rank', 'Token', 'Deviation (bps)', '24h', 'Fair rate (SOL)', 'Market rate (SOL)', 'Pool liquidity', 'Freshness'),
    group('ranked', 'Ranked SOL pool quotes', ranked),
    group('indicative', 'Indicative rates · unranked', indicative),
    group('unavailable', 'Stale or unavailable · unranked', unavailable));
  app.append(
    el('div', { class: 'section-heading' }, el('h2', {}, 'Market quotes'),
      el('span', { class: 'meta' }, `${lsts.length} liquid staking tokens`)),
    el('p', { class: 'table-hint meta' }, 'Scroll for rates and liquidity →'),
    scrollTable(table, 'LST market quotes'),
    el('div', { class: 'table-notes' },
      el('span', { id: 'basis-pool' }, el('sup', {}, '1'), ' Pool LST/SOL quote.'),
      el('span', { id: 'basis-ratio' }, el('sup', {}, '2'), ' Indicative USD ratio (on-chain LST/wSOL or aggregate LST/SOL). Reserve shows the deepest pool for context.'),
      el('span', {}, 'Thin: pool reserve below $50k. Freshness shows snapshot age or a source flagged stale.')),
    el('div', { class: 'cardfoot' }, el('a', { class: 'attr', href: './method.html' }, 'How this is computed'),
      el('a', { class: 'attr', href: './reports.html' }, 'Reports and daily archive →')));

})();
