import type { Chart } from 'chart.js';
import { $, el, loadLatest, loadHistory, nav, footer, pct, num, usd, attribution, showError, cssVar, stableTone, thin, ageText, staleAge, sampleBadge, sampleBanner, pricingPool } from './lib';
import { devChart } from './chart';

nav('stables');
const app = $('#app');
const charts: Chart[] = [];

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const st = latest.tokens.filter((t) => t.kind === 'stable').sort((a, b) => Math.abs(b.discountPct ?? 0) - Math.abs(a.discountPct ?? 0));
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    el('h1', {}, 'Stablecoin pegs on Solana'),
    el('p', { class: 'lede' }, 'Deviation from $1.00, from CoinGecko pool prices. Sorted by the current gap.'),
    el('p', { class: 'meta' }, `data age ${ageText(latest.generatedAt).text} `, staleAge(latest.generatedAt), sampleBadge(latest)),
  );
  const rows = st.map((t) => el('tr', {},
    el('td', {}, t.symbol, t.stale ? el('span', { class: 'tag stale' }, 'stale') : null, thin(t) ? el('span', { class: 'tag' }, 'thin liquidity') : null),
    el('td', {}, t.marketPriceUsd === null ? 'n/a' : `$${num(t.marketPriceUsd, 4)}`, sampleBadge(latest)),
    el('td', { class: `disc ${stableTone(t.discountPct)}` }, pct(t.discountPct, 3)),
    el('td', {}, usd(pricingPool(t)?.reserveUsd ?? null)),
    el('td', {}, pricingPool(t)?.dex ?? 'n/a'),
  ));
  app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, el('table', { id: 'board' },
    el('thead', {}, el('tr', {}, ...['Token', 'Price', 'Deviation', 'Pricing pool liquidity', 'Venue'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...rows))), el('div', { class: 'cardfoot' }, attribution())));

  app.append(el('h2', {}, '30-day deviation'));
  const colors = ['--accent', '--neg', '--warn', '--mute'];
  const draws: (() => void)[] = [];
  const grid = el('div', { class: 'grid2' });
  app.append(grid);
  for (const [i, t] of st.entries()) {
    const canvas = el('canvas', { 'aria-label': `${t.symbol} deviation from $1, 30 days` }) as HTMLCanvasElement;
    const wobble = el('span', { class: 'meta' }, '');
    grid.append(el('div', { class: 'card' }, el('div', { class: 'emb-head' }, el('b', {}, t.symbol), wobble), el('div', { class: 'chart sm' }, canvas), el('div', { class: 'cardfoot' }, attribution())));
    loadHistory(t.symbol).then((h) => {
      const w = Math.max(0, ...h.points.map((p) => Math.abs(p.discountPct ?? 0)));
      wobble.textContent = `30d max wobble ${w.toFixed(3)}%`;
      const draw = () => { charts[i]?.destroy(); charts[i] = devChart(canvas, h, cssVar(colors[i % 4])); };
      draws.push(draw); draw();
    }).catch((e) => showError(`History unavailable for ${t.symbol}: ${e.message}`));
  }
  document.addEventListener('themechange', () => draws.forEach((d) => d()));
  footer(latest);
})();
