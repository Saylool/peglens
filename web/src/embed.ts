import type { Chart } from 'chart.js';
import { $, el, loadLatest, loadHistory, pct, num, tone, attribution, applyThemeFromUrl } from './lib';
import { heroChart } from './chart';

applyThemeFromUrl();
const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';
let chart: Chart | null = null;

(async () => {
  const latest = await loadLatest().catch(() => null);
  const tok = latest?.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase());
  if (!latest || !tok) { app.replaceChildren(el('p', { class: 'error' }, `No data for "${sym}".`)); return; }
  const canvas = el('canvas', { 'aria-label': `${tok.symbol} fair value vs market` }) as HTMLCanvasElement;
  const full = new URL('../token.html', location.href);
  full.search = `?t=${tok.symbol}`;
  app.replaceChildren(el('div', { class: 'card' },
    el('div', { class: 'emb-head' }, el('b', {}, tok.symbol), el('span', { class: `big ${tone(tok.discountPct)}` }, pct(tok.discountPct))),
    el('div', { class: 'emb-sub' }, tok.kind === 'lst' ? `fair ${num(tok.fairRate, 4)} SOL · market ${num(tok.marketRateInSol, 4)} SOL` : `price $${num(tok.marketPriceUsd, 4)}`),
    el('div', { class: 'chart sm' }, canvas),
    el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: full.href, target: '_blank', rel: 'noopener' }, 'PegLens')),
  ));
  loadHistory(tok.symbol).then((h) => { chart = heroChart(canvas, h, true); }).catch(() => {});
  void chart;
})();
