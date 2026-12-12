import type { Chart } from 'chart.js';
import { $, el, loadLatest, loadHistory, pct, num, tone, stableTone, thin, attribution, applyThemeFromUrl, ageText, staleAge, sampleBadge, methodLabel, cssVar, sym as enc } from './lib';
import { heroChart, devChart, prepareHistory } from './chart';

applyThemeFromUrl();
const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';
let chart: Chart | null = null;

(async () => {
  const latest = await loadLatest().catch(() => null);
  const tok = latest?.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase() && t.kind !== 'ref');
  if (!latest || !tok) { app.replaceChildren(el('p', { class: 'error' }, `No data for "${sym}".`)); return; }
  const lst = tok.kind === 'lst';
  const canvas = el('canvas', { 'aria-label': `${tok.symbol} ${lst ? 'fair value vs market' : 'deviation from $1'}` }) as HTMLCanvasElement;
  const full = new URL(lst ? `../token.html?t=${enc(tok.symbol)}` : '../stables.html', location.href);
  const subText = lst ? `fair ${num(tok.fairRate, 4)} SOL · market ${num(tok.marketRateInSol, 4)} SOL`
    : tok.marketPriceUsd === null ? 'price n/a' : `price $${num(tok.marketPriceUsd, 4)}`;
  const sub = el('div', { class: 'emb-sub' }, subText + (lst ? ` \u00B7 ${methodLabel(tok.marketMethod)}` : ''));
  const flags = el('div', { class: 'emb-flags' });
  if (tok.stale) flags.append(el('span', { class: 'tag stale' }, 'stale'));
  if (thin(tok)) flags.append(el('span', { class: 'tag' }, 'thin liquidity'));
  const sd = staleAge(latest.generatedAt);
  if (sd) flags.append(sd);
  const sb = sampleBadge(latest);
  if (sb) flags.prepend(sb);
  flags.append(el('span', { class: 'meta' }, `data ${ageText(latest.generatedAt).text}`));
  app.replaceChildren(el('div', { class: 'card' },
    el('div', { class: 'emb-head' }, el('b', {}, tok.symbol), el('span', { class: `big ${lst ? tone(tok.discountPct) : stableTone(tok.discountPct)}` }, pct(tok.discountPct, lst ? 2 : 3))),
    sub,
    flags,
    el('div', { class: 'chart sm' }, canvas),
    lst ? el('div', { class: 'legend sm' }, el('span', {}, el('i', { class: 'sw', style: 'color:var(--accent)' }), 'sampled'), el('span', {}, el('i', { class: 'sw dash', style: 'color:var(--accent)' }), 'modeled'), el('span', {}, el('i', { class: 'sw', style: 'color:var(--neg)' }), 'market')) : null,
    el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: full.href, target: '_blank', rel: 'noopener' }, 'PegLens')),
  ));
  loadHistory(tok.symbol).then((h) => { if (lst) { const prep = prepareHistory(h); chart = heroChart(canvas, prep, true); if (prep.hidden) sub.after(el('div', { class: 'emb-sub', id: 'chart-note' }, `${prep.hidden} modeled points hidden (band wider than gap)`)); } else chart = devChart(canvas, h, cssVar('--accent')); }).catch(() => {});
  void chart;
})();
