import { $, el, loadLatest, loadHistory, bps, num, deviationTone, thin, footer, ageText, staleAge, sampleBanner, methodLabel, chartKey, tokenLogo, sym as enc } from './lib';
import { deviationChart, stableChart, prepareHistory } from './chart';

const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';
footer(null);

(async () => {
  const latest = await loadLatest().catch(() => null);
  const tok = latest?.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase() && t.kind !== 'ref');
  if (!latest || !tok) { app.replaceChildren(el('p', { class: 'error', role: 'alert' }, `No data for "${sym}".`)); return; }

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
      thin(tok) ? el('span', { class: 'status' }, 'Thin liquidity') : null),
    lst ? el('p', { class: 'meta embed-basis' }, methodLabel(tok.marketMethod)) : '',
    holder, legend);
  try {
    const h = await loadHistory(tok.symbol);
    const prep = prepareHistory(h);
    if (!lst) {
      stableChart(canvas, h);
      legend.append(chartKey('Solana pools', 'sampled'), chartKey('Aggregate', 'modeled'));
    } else if (prep.gaps.length) {
      deviationChart(canvas, prep, true);
      if (prep.gaps.some((p) => p.kind === 'sampled')) legend.append(chartKey('Sampled', 'sampled'));
      if (prep.gaps.some((p) => p.kind === 'modeled')) legend.append(chartKey('Modeled', 'modeled'), chartKey('Uncertainty', 'uncertainty'));
    } else holder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'No resolved deviation observations.'));
    if (lst && prep.hidden) legend.append(el('span', { class: 'meta', id: 'chart-note' }, `${prep.hidden} modeled hidden`));
  } catch { holder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'History unavailable.')); }
  holder.dataset.ready = '';
})();
