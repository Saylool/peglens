import type { Chart } from 'chart.js';
import { $, el, loadLatest, loadHistory, nav, footer, pct, num, usd, ageText, tone, thin, attribution, showError, MIN_RESERVE_USD } from './lib';
import { heroChart } from './chart';

nav('board');
const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';
let chart: Chart | null = null;

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const tok = latest.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase() && t.kind === 'lst');
  app.replaceChildren();
  const pick = el('div', { class: 'pick' });
  for (const t of latest.tokens.filter((x) => x.kind === 'lst')) pick.append(el('a', { href: `./token.html?t=${t.symbol}`, ...(tok && t.symbol === tok.symbol ? { 'aria-current': 'page' } : {}) }, t.symbol));
  app.append(pick);
  if (!tok) { showError(`Unknown token "${sym}".`); return; }
  document.title = `PegLens | ${tok.symbol}`;

  app.append(
    el('h1', {}, `${tok.symbol} vs its on-chain value`),
    el('p', { class: 'lede' }, `One ${tok.symbol} is redeemable for ${num(tok.fairRate, 6)} SOL according to its stake pool. The market quotes ${num(tok.marketRateInSol, 6)} SOL.`),
  );
  const flags = el('p', { class: 'meta' }, `data age ${ageText(latest.generatedAt).text}`);
  if (tok.stale) flags.append(el('span', { class: 'tag stale' }, 'stale'));
  if (thin(tok)) flags.append(el('span', { class: 'tag' }, 'thin liquidity'));
  app.append(flags);
  app.append(el('div', { class: 'stats' },
    stat(pct(tok.discountPct), 'Discount to fair value', tone(tok.discountPct)),
    stat(num(tok.fairRate, 6), 'Fair rate (SOL)'),
    stat(num(tok.marketRateInSol, 6), 'Market rate (SOL)'),
    stat(usd(tok.topVenues[0]?.reserveUsd ?? null), 'Top pool reserve'),
  ));

  const canvas = el('canvas', { 'aria-label': `${tok.symbol} fair value vs market price, 31 days` }) as HTMLCanvasElement;
  const wrap = el('div', { class: 'chart' }, canvas);
  const legend = el('div', { class: 'legend' },
    el('span', {}, el('i', { class: 'sw', style: 'color:var(--accent)' }), 'Fair value, solid = sampled on-chain'),
    el('span', {}, el('i', { class: 'sw dash', style: 'color:var(--accent)' }), 'Fair value, dashed = modeled (backfilled)'),
    el('span', {}, el('i', { class: 'sw', style: 'color:var(--neg)' }), 'Market (CoinGecko), shaded = discount'),
  );
  app.append(el('h2', {}, 'Fair value vs market, 31 days'), el('div', { class: 'card' }, wrap, legend, el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: './method.html' }, 'Modeled vs sampled?'))));
  loadHistory(tok.symbol).then((h) => {
    const draw = () => { chart?.destroy(); chart = heroChart(canvas, h); };
    draw();
    document.addEventListener('themechange', draw);
  }).catch((e) => showError(`History unavailable: ${e.message}`));

  const rows = tok.topVenues.map((v) => el('tr', {},
    el('td', {}, v.dex),
    el('td', {}, num(v.priceInSol, 6)),
    el('td', {}, usd(v.reserveUsd), (v.reserveUsd ?? 0) < MIN_RESERVE_USD ? el('span', { class: 'tag' }, 'thin') : null),
    el('td', {}, usd(v.volume24hUsd)),
    el('td', {}, v.priceInSol !== null && tok.fairRate ? pct((v.priceInSol / tok.fairRate - 1) * 100) : 'n/a'),
  ));
  app.append(el('h2', {}, 'Top venues'), el('div', { class: 'card' },
    el('div', { class: 'scroll' }, el('table', { id: 'venues' },
      el('thead', {}, el('tr', {}, ...['Venue', 'Price (SOL)', 'Reserve', '24h volume', 'vs fair'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows))),
    el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: `./embed/index.html?t=${tok.symbol}` }, 'Embed card'))));
  footer(latest);
})();

function stat(value: string, label: string, cls = ''): HTMLElement {
  return el('div', { class: 'stat' }, el('b', { class: cls }, value), el('span', {}, label));
}
