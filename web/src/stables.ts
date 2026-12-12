import type { Chart } from 'chart.js';
import { $, el, loadLatest, loadHistory, nav, footer, pct, num, usd, tone, attribution, showError } from './lib';
import { devChart } from './chart';

nav('stables');
const app = $('#app');
const charts: Chart[] = [];

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const st = latest.tokens.filter((t) => t.kind === 'stable').sort((a, b) => Math.abs(b.discountPct ?? 0) - Math.abs(a.discountPct ?? 0));
  app.replaceChildren(
    el('h1', {}, 'Stablecoin pegs on Solana'),
    el('p', { class: 'lede' }, 'Deviation from $1.00, from CoinGecko pool prices. Sorted by the current gap.'),
  );
  const rows = st.map((t) => el('tr', {},
    el('td', {}, t.symbol),
    el('td', {}, `$${num(t.marketPriceUsd, 4)}`),
    el('td', { class: `disc ${tone(t.discountPct === null ? null : Math.sign(t.discountPct) * (Math.abs(t.discountPct) * 2.5))}` }, pct(t.discountPct, 3)),
    el('td', {}, usd(t.topVenues[0]?.reserveUsd ?? null)),
    el('td', {}, t.topVenues[0]?.dex ?? 'n/a'),
  ));
  app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, el('table', { id: 'board' },
    el('thead', {}, el('tr', {}, ...['Token', 'Price', 'Deviation', 'Top pool liquidity', 'Venue'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...rows))), el('div', { class: 'cardfoot' }, attribution())));

  app.append(el('h2', {}, '30-day deviation'));
  const colors = ['--accent', '--neg', '--warn', '--ink'];
  const draws: (() => void)[] = [];
  for (const [i, t] of st.entries()) {
    const canvas = el('canvas', { 'aria-label': `${t.symbol} deviation from $1, 30 days` }) as HTMLCanvasElement;
    app.append(el('div', { class: 'card', style: 'margin-bottom:12px' }, el('b', {}, t.symbol), el('div', { class: 'chart sm' }, canvas), el('div', { class: 'cardfoot' }, attribution())));
    loadHistory(t.symbol).then((h) => {
      const draw = () => { const getComputed = getComputedStyle(document.documentElement).getPropertyValue(colors[i % 4]).trim(); charts[i]?.destroy(); charts[i] = devChart(canvas, h, getComputed); };
      draws.push(draw); draw();
    }).catch((e) => showError(`History unavailable for ${t.symbol}: ${e.message}`));
  }
  document.addEventListener('themechange', () => draws.forEach((d) => d()));
  footer(latest);
})();
