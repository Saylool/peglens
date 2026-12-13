import { $, el, loadLatest, loadHistory, loadStableHistory, bps, num, deviationTone, thin, footer, ageText, staleAge, sampleBanner, methodLabel, chartKey, tokenLogo, sym as enc } from './lib';
import { deviationChart, stableChart, prepareHistory } from './chart';
import { stableMarketView } from '../../src/core/compute';

const app = $('#app');
const params = new URLSearchParams(location.search);
const sym = params.get('t') ?? params.get('symbol') ?? 'jitoSOL';
footer(null);

(async () => {
  const latest = await loadLatest().catch(() => null);
  const row = latest?.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase() && t.kind !== 'ref');
  if (!latest || !row) { app.replaceChildren(el('p', { class: 'error', role: 'alert' }, `No data for "${sym}".`)); return; }
  const tok = row.kind === 'stable' ? stableMarketView(row) : row;

  document.title = `PegLens | ${tok.symbol} embed`;
  const lst = tok.kind === 'lst';
  const full = new URL(lst ? `../token.html?t=${enc(tok.symbol)}` : '../stables.html', location.href);
  const canvas = el('canvas', { role: 'img',
    'aria-label': `${tok.symbol} deviation in basis points from ${lst ? 'fair value' : '$1.00'}` }) as HTMLCanvasElement;
  const rate = lst ? `Fair ${num(tok.fairRate, 6)} SOL · Market ${num(tok.marketRateInSol, 6)} SOL`
    : tok.marketPriceUsd === null ? 'Price n/a' : `Price $${num(tok.marketPriceUsd, 4)}`;
  const legend = el('div', { class: 'legend' });
  const holder = el('div', { class: 'chart chart-embed' }, canvas);
  app.replaceChildren(
    sampleBanner(latest) ?? '',
    el('div', { class: 'embed-brand' }, el('a', { class: 'brand', href: full.href, target: '_blank', rel: 'noopener' },
      el('span', { class: 'mark', 'aria-hidden': 'true' }), 'PegLens'), el('span', { class: 'meta' }, 'Solana')),
    el('div', { class: 'embed-heading' }, el('h1', { class: 'token-identity' }, tokenLogo(tok), tok.symbol),
      el('strong', { class: deviationTone(tok.discountPct) }, bps(tok.discountPct), tok.discountPct === null ? null : el('small', {}, ' bps'))),
    el('div', { class: 'embed-meta' },
      el('span', { title: lst ? methodLabel(tok.marketMethod) : 'USD price' }, rate),
      el('span', {}, ageText(latest.generatedAt).text),
      staleAge(latest.generatedAt),
      tok.stale ? el('span', { class: 'status' }, 'Stale source') : null,
      lst && thin(tok) ? el('span', { class: 'status' }, 'Thin liquidity') : null),
    el('p', { class: 'meta embed-basis' }, lst ? methodLabel(tok.marketMethod) : 'CoinGecko aggregate'),
    holder, legend);
  try {
    const h = await (lst ? loadHistory(tok.symbol) : loadStableHistory(tok.symbol));
    const prep = prepareHistory(h);
    if (!lst && h.points.some((point) => point.discountPct !== null)) {
      stableChart(canvas, h);
    } else if (prep.gaps.length) {
      deviationChart(canvas, prep, true);
      if (prep.gaps.some((p) => p.kind === 'sampled')) legend.append(chartKey('Sampled', 'sampled'));
      if (prep.gaps.some((p) => p.kind === 'modeled')) legend.append(chartKey('Modeled', 'modeled'), chartKey('Uncertainty', 'uncertainty'));
    } else holder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'No resolved deviation observations.'));
    if (lst && prep.hidden) legend.append(el('span', { class: 'meta', id: 'chart-note' }, `${prep.hidden} modeled hidden`));
  } catch { holder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'History unavailable.')); }
  holder.dataset.ready = '';
})();
