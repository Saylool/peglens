import type { Chart } from 'chart.js';
import type { VenueQuote } from '../../src/core/types';
import { isUsableSolQuote } from '../../src/core/compute';
import { $, el, loadLatest, loadHistory, nav, footer, bps, pct, num, usd, deviationTone, tone, thin, showError, MIN_RESERVE_USD, copyButton, sym as enc, sampleBanner, pricingPool, methodLabel, isUsdRatio, footnote, pageHeading, snapshotMeta, scrollTable, tableHead, chartKey, tokenLogo, snapshotUnavailable } from './lib';
import { deviationChart, rateChart, prepareHistory } from './chart';
import { erratumNote, loadErrata } from './errata';
import { headerProof } from './proof';

nav('board');
footer(null);
const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';

/** Cheapest liquid venue (deepest buy discount); falls back to cheapest overall when every pool is thin. */
function bestVenue(vs: VenueQuote[], marketRate: number | null): VenueQuote | null {
  const priced = vs.filter((v) => isUsableSolQuote(v, marketRate));
  const liquid = priced.filter((v) => (v.reserveUsd ?? 0) >= MIN_RESERVE_USD);
  const pool = liquid.length ? liquid : priced;
  return pool.reduce<VenueQuote | null>((b, v) => (b === null || v.priceInSol! < b.priceInSol! ? v : b), null);
}

(async () => {
  const latest = await loadLatest().catch(snapshotUnavailable);
  if (!latest) return;
  footer(latest);
  void headerProof(latest);
  const tokens = latest.tokens.filter((t) => t.kind === 'lst');
  const tok = tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase());
  const pick = el('nav', { class: 'pick', 'aria-label': 'Liquid staking tokens' });
  for (const t of tokens) pick.append(el('a', { href: `./token.html?t=${enc(t.symbol)}`, class: 'token-identity',
    ...(t.symbol === tok?.symbol ? { 'aria-current': 'page' } : {}) }, tokenLogo(t), t.symbol));
  app.replaceChildren(sampleBanner(latest) ?? '', pick);
  if (!tok) { showError(`Unknown token "${sym}".`); return; }
  document.title = `PegLens | ${tok.symbol}`;

  const ratio = isUsdRatio(tok.marketMethod);
  const pp = pricingPool(tok);
  const subtitle = 'Market deviation from on-chain redemption value.';
  const meta = snapshotMeta(latest);
  if (tok.stale) meta.append(el('span', { class: 'status' }, 'Stale source'));
  if (thin(tok)) meta.append(el('span', { class: 'status' }, 'Thin liquidity'));
  app.append(pageHeading(tok.symbol, subtitle, meta));

  const stats = [
    metric('Deviation', el('span', { class: `metric-lead ${deviationTone(tok.discountPct)}` }, bps(tok.discountPct),
      tok.discountPct === null ? null : el('small', {}, ' bps')), 'Fair value = 0 bps'),
    metric('Fair rate (SOL)', num(tok.fairRate, 6)),
    metric('Market rate (SOL)', num(tok.marketRateInSol, 6), methodLabel(tok.marketMethod)),
    metric(ratio ? 'Deepest pool reserve' : 'Pricing pool reserve', usd(pp?.reserveUsd ?? null), pp?.dex),
  ];
  if (tok.aggregatedPriceUsd !== null && tok.marketPriceUsd !== null && tok.marketPriceUsd > 0) {
    const gap = (tok.aggregatedPriceUsd / tok.marketPriceUsd - 1) * 100;
    stats.push(metric('Aggregate price', `$${num(tok.aggregatedPriceUsd, 2)}`, `CEX + DEX · ${pct(gap)} vs pools`));
  }
  app.append(el('dl', { class: 'metrics' }, ...stats));

  const canvas = el('canvas', { role: 'img', 'aria-label': `${tok.symbol} deviation from fair value in basis points` }) as HTMLCanvasElement;
  const rateCanvas = el('canvas', { role: 'img', 'aria-label': `${tok.symbol} fair and market rates in SOL` }) as HTMLCanvasElement;
  const title = el('h2', { id: 'chart-title' }, 'Deviation from fair value');
  const chartRange = el('span', { class: 'meta', id: 'chart-range' });
  const chartHolder = el('div', { class: 'chart chart-primary', 'data-deviation-chart': '' }, canvas);
  const legends = el('div', { class: 'legend' });
  const note = el('p', { class: 'meta chart-note', id: 'chart-note' });
  const corrections = el('div', { class: 'token-corrections' });
  if (!latest.sample) void loadErrata().then((entries) => corrections.append(
    ...entries.filter((entry) => entry.tokens.includes(tok.symbol)).map(erratumNote)));
  const ratesRange = el('span', { class: 'meta', id: 'rates-range' });
  const rateHolder = el('div', { class: 'chart chart-secondary' }, rateCanvas);
  app.append(
    corrections,
    el('section', { class: 'chart-panel', 'aria-labelledby': 'chart-title' },
      el('div', { class: 'chart-header' }, title, chartRange),
      el('span', { class: 'chart-unit meta' }, 'Basis points'), chartHolder,
      legends, note),
    el('section', { class: 'chart-panel rate-panel', 'aria-labelledby': 'rates-title' },
      el('div', { class: 'chart-header' }, el('h2', { id: 'rates-title' }, 'Fair and market rates'), ratesRange),
      el('span', { class: 'chart-unit meta' }, 'SOL per token'),
      rateHolder,
      el('div', { class: 'legend' }, chartKey('Fair value', 'sampled'), chartKey('Market', 'market'))));
  loadHistory(tok.symbol).then((h) => {
    const prep = prepareHistory(h);
    chartRange.textContent = prep.gapRange;
    ratesRange.textContent = prep.range;
    canvas.setAttribute('aria-label', `${tok.symbol} deviation in basis points, ${prep.gapRange}. Zero is fair value.`);
    if (prep.gaps.some((p) => p.kind === 'sampled')) legends.append(chartKey('Sampled', 'sampled'));
    if (prep.gaps.some((p) => p.kind === 'modeled')) {
      legends.append(chartKey('Modeled', 'modeled'), chartKey('Model uncertainty', 'uncertainty'));
    }
    legends.append(el('a', { class: 'attr', href: './method.html#history' }, 'History method'));
    if (!prep.gaps.length) chartHolder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'No resolved deviation observations.'));
    if (!prep.pts.length) rateHolder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'No rate observations.'));
    note.textContent = prep.hidden ? `${prep.hidden} modeled point${prep.hidden > 1 ? 's' : ''} hidden because uncertainty exceeds the gap.` : '';
    let gapChart: Chart | undefined, rates: Chart | undefined;
    const draw = () => {
      gapChart?.destroy();
      rates?.destroy();
      if (prep.gaps.length) gapChart = deviationChart(canvas, prep);
      if (prep.pts.length) rates = rateChart(rateCanvas, prep);
    };
    draw();
    document.addEventListener('themechange', draw);
    chartHolder.dataset.ready = '';
  }).catch(() => {
    chartHolder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'Deviation history unavailable.'));
    rateHolder.replaceChildren(el('p', { class: 'chart-empty meta' }, 'Rate history unavailable.'));
  });

  const best = bestVenue(tok.topVenues, tok.marketRateInSol);
  const bestThin = (tok.pricingVenue ? (pp?.reserveUsd ?? 0) : (best?.reserveUsd ?? 0)) < MIN_RESERVE_USD;
  const rows = tok.topVenues.map((v) => {
    const vs = v.priceInSol !== null && tok.fairRate ? (v.priceInSol / tok.fairRate - 1) * 100 : null;
    return el('tr', {},
      el('th', { scope: 'row' }, v.dex,
        pp && v.poolAddress === pp.poolAddress ? footnote('venue-pricing', '1', ratio ? 'Deepest pool for liquidity context' : 'Pool behind the discount') : null,
        best && v.poolAddress === best.poolAddress ? footnote('venue-best', '2', bestThin ? 'Cheapest quote with thin liquidity' : 'Cheapest liquid quote') : null),
      el('td', {}, num(v.priceInSol, 6)),
      el('td', {}, usd(v.reserveUsd), (v.reserveUsd ?? 0) < MIN_RESERVE_USD ? footnote('venue-thin', '3', 'Reserve below $50,000') : null),
      el('td', {}, usd(v.volume24hUsd)),
      el('td', { class: `disc ${tone(vs)}` }, bps(vs)),
    );
  });
  app.append(el('h2', {}, 'Top venues'), el('p', { class: 'table-hint meta' }, 'Scroll for volume and deviation →'),
    scrollTable(el('table', { id: 'venues' },
      tableHead('Venue', 'Price (SOL)', 'Reserve', '24h volume', 'vs fair (bps)'), el('tbody', {}, ...rows)), 'Top venues'),
    el('div', { class: 'table-notes' },
      pp ? el('span', { id: 'venue-pricing' }, el('sup', {}, '1'), ratio ? ' Deepest pool for liquidity context.' : ' Pricing pool.') : null,
      best ? el('span', { id: 'venue-best' }, el('sup', {}, '2'), bestThin ? ' Cheapest quote with thin liquidity.' : ' Cheapest liquid quote.') : null,
      tok.topVenues.some((v) => (v.reserveUsd ?? 0) < MIN_RESERVE_USD) ? el('span', { id: 'venue-thin' }, el('sup', {}, '3'), ' Reserve below $50k.') : null),
    el('h2', {}, 'Share this card'), shareCard(tok.symbol));
})();

function metric(label: string, value: Node | string, detail?: string): HTMLElement {
  return el('div', {}, el('dt', {}, label), el('dd', {}, value, detail ? el('small', {}, detail) : null));
}

function shareCard(symbol: string): HTMLElement {
  let theme: 'auto' | 'light' | 'dark' = 'auto';
  const url = () => { const u = new URL(`./embed/index.html?t=${enc(symbol)}${theme === 'auto' ? '' : `&theme=${theme}`}`, location.href); return u.href; };
  const snippet = () => `<iframe src="${url()}" width="420" height="350" loading="lazy" style="border:0" title="PegLens ${symbol}"></iframe>`;
  const code = el('textarea', { id: 'embed-code', class: 'code', readonly: '', rows: '3', 'aria-label': 'Embed code' }) as HTMLTextAreaElement;
  const preview = el('iframe', { id: 'embed-preview', width: '420', height: '350', style: 'border:0;max-width:100%', title: `PegLens ${symbol} preview` }) as HTMLIFrameElement;
  const open = el('a', { class: 'attr', href: url(), id: 'embed-open', target: '_blank', rel: 'noopener' }, 'Open card') as HTMLAnchorElement;
  const refresh = () => { code.value = snippet(); preview.src = url(); open.href = url(); };
  const seg = el('div', { class: 'seg' });
  for (const t of ['auto', 'light', 'dark'] as const) {
    const b = el('button', { type: 'button', class: 'btn sm', ...(t === theme ? { 'aria-pressed': 'true' } : { 'aria-pressed': 'false' }) }, t);
    b.addEventListener('click', () => { theme = t; seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); refresh(); });
    seg.append(b);
  }
  refresh();
  return el('div', { class: 'share' },
    el('div', { class: 'sharecol' },
      el('p', { class: 'meta' }, 'Paste this into any page that allows iframes. The card updates with the data.'),
      el('div', { class: 'row' }, el('span', { class: 'meta' }, 'Theme'), seg),
      code,
      el('div', { class: 'row' }, copyButton('Copy iframe', () => code.value), copyButton('Copy link', () => url()),
        open),
    ),
    el('div', { class: 'sharecol' }, preview),
  );
}
