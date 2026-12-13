import type { Chart } from 'chart.js';
import type { HistoryPoint } from '../../src/core/types';
import { $, el, loadLatest, nav, footer, bps, num, usd, deviationTone, sampleBanner, pageHeading, snapshotMeta, scrollTable, tableHead, snapshotUnavailable, tokenLogo, inBps } from './lib';
import { stableChart } from './chart';
import { microBar, pegStrip, recentHistory, tokenHistories } from './peg';
import { headerProof } from './proof';
import { stableMarketView } from '../../src/core/compute';

nav('stables');
footer(null);
const app = $('#app');

(async () => {
  const latest = await loadLatest().catch(snapshotUnavailable);
  if (!latest) return;
  const tokens = latest.tokens.filter((t) => t.kind === 'stable').map(stableMarketView)
    .sort((a, b) => Math.abs(b.discountPct ?? 0) - Math.abs(a.discountPct ?? 0));
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    pageHeading('Stablecoins', 'The price of Solana stablecoins relative to their $1.00 peg.', snapshotMeta(latest)),
    el('div', { id: 'peg', class: 'meta', role: 'status' }, 'Loading peg strip…'),
  );
  footer(latest);
  void headerProof(latest);
  const histories = await tokenHistories(tokens);
  const history = recentHistory(histories, latest.generatedAt);
  const limit = pegStrip(tokens, history, latest.generatedAt, true);
  const rows = tokens.map((t) => el('tr', {},
    el('th', { scope: 'row' }, el('span', { class: 'token-identity' }, tokenLogo(t), t.symbol),
      t.stale ? el('small', { class: 'cell-detail status' }, 'Price unavailable') : null),
    el('td', {}, el('div', { class: 'deviation-cell' }, microBar(t.discountPct, limit),
      el('span', { class: `disc ${deviationTone(t.discountPct)}` }, bps(t.discountPct)))),
    el('td', {}, t.marketPriceUsd === null ? 'n/a' : `$${num(t.marketPriceUsd, 4)}`),
    el('td', {}, t.topVenues[0] ? usd(t.topVenues[0].reserveUsd) : 'No qualifying pool',
      t.topVenues[0] ? el('small', { class: 'cell-detail' }, t.topVenues[0].dex) : null),
  ));
  app.append(
    el('div', { class: 'section-heading' }, el('h2', {}, 'Market quotes'), el('span', { class: 'meta' }, `${tokens.length} stablecoins`)),
    el('p', { class: 'meta' }, 'Prices use CoinGecko’s aggregate USD quotes. Reserves show the deepest screened Solana pool.'),
    scrollTable(el('table', { id: 'board', class: 'stable-table' },
      tableHead('Token', 'Deviation (bps)', 'USD price', 'Screened pool reserve'), el('tbody', {}, ...rows)), 'Stablecoin market quotes'));
  const grid = el('div', { class: 'history-grid' });
  app.append(el('div', { class: 'section-heading' }, el('h2', {}, 'Deviation history'),
    el('span', { class: 'meta' }, 'CoinGecko aggregate')), grid);
  for (const t of tokens) {
    const canvas = el('canvas', { role: 'img', 'aria-label': `${t.symbol} deviation from $1 in basis points` }) as HTMLCanvasElement;
    const wobble = el('span', { class: 'meta' });
    const h = histories.get(t.symbol);
    const points = h?.points.filter((p) => p.discountPct !== null) ?? [];
    grid.append(el('section', { class: 'chart-panel' },
      el('div', { class: 'chart-header' }, el('h3', {}, t.symbol), el('span', { class: 'meta' }, 'Basis points')),
      el('div', { class: 'chart chart-secondary' }, points.length ? canvas :
        el('p', { class: 'chart-empty meta' }, h ? 'No deviation observations.' : 'History unavailable.')), wobble));
    if (h && points.length) {
      const max = (xs: HistoryPoint[]) => `${inBps(Math.max(0, ...xs.map((p) => Math.abs(p.discountPct ?? 0)))).toFixed(2)} bps`;
      wobble.textContent = `Max deviation · ${max(points)}`;
      let chart: Chart | undefined;
      const draw = () => { chart?.destroy(); chart = stableChart(canvas, h); };
      draw();
      document.addEventListener('themechange', draw);
    }
  }
  grid.dataset.ready = '';
})();
