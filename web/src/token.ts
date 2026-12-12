import type { Chart } from 'chart.js';
import type { VenueQuote } from '../../src/core/types';
import { isUsableSolQuote } from '../../src/core/compute';
import { $, el, loadLatest, loadHistory, nav, footer, pct, num, usd, ageText, tone, thin, attribution, showError, MIN_RESERVE_USD, copyButton, staleAge, sym as enc, sampleBadge, sampleBanner, pricingPool, methodLabel, isUsdRatio } from './lib';
import { heroChart, prepareHistory } from './chart';
import { erratumNote, loadErrata } from './errata';

nav('board');
const app = $('#app');
const sym = new URLSearchParams(location.search).get('t') ?? 'jitoSOL';
let chart: Chart | null = null;

/** Cheapest liquid venue (deepest buy discount); falls back to cheapest overall when every pool is thin. */
function bestVenue(vs: VenueQuote[], marketRate: number | null): VenueQuote | null {
  const priced = vs.filter((v) => isUsableSolQuote(v, marketRate));
  const liquid = priced.filter((v) => (v.reserveUsd ?? 0) >= MIN_RESERVE_USD);
  const pool = liquid.length ? liquid : priced;
  return pool.reduce<VenueQuote | null>((b, v) => (b === null || v.priceInSol! < b.priceInSol! ? v : b), null);
}

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const tok = latest.tokens.find((t) => t.symbol.toLowerCase() === sym.toLowerCase() && t.kind === 'lst');
  app.replaceChildren();
  const pick = el('div', { class: 'pick' });
  for (const t of latest.tokens.filter((x) => x.kind === 'lst')) pick.append(el('a', { href: `./token.html?t=${enc(t.symbol)}`, ...(tok && t.symbol === tok.symbol ? { 'aria-current': 'page' } : {}) }, t.symbol));
  app.append(pick);
  if (!tok) { showError(`Unknown token "${sym}".`); return; }
  document.title = `PegLens | ${tok.symbol}`;

  app.append(
    sampleBanner(latest) ?? '',
    el('h1', {}, `${tok.symbol} vs its on-chain value`),
    el('p', { class: 'lede' }, `One ${tok.symbol} is redeemable for ${num(tok.fairRate, 6)} SOL according to its stake pool. The market quotes ${num(tok.marketRateInSol, 6)} SOL.`),
  );
  const flags = el('p', { class: 'meta' }, `data age ${ageText(latest.generatedAt).text} `, staleAge(latest.generatedAt));
  flags.append(sampleBadge(latest) ?? '');
  if (tok.stale) flags.append(el('span', { class: 'tag stale' }, 'stale'));
  if (thin(tok)) flags.append(el('span', { class: 'tag' }, 'thin liquidity'));
  app.append(flags);

  const stats = [
    stat(pct(tok.discountPct), 'Discount to fair value', tone(tok.discountPct), latest.sample),
    stat(num(tok.fairRate, 6), 'Fair rate (SOL)'),
    stat(num(tok.marketRateInSol, 6), `Market rate (SOL), ${methodLabel(tok.marketMethod)}`, '', latest.sample),
    stat(usd(pricingPool(tok)?.reserveUsd ?? null), isUsdRatio(tok.marketMethod) ? 'Deepest pool reserve (liquidity context)' : 'Pricing pool reserve'),
  ];
  // CoinGecko /simple/price (CEX+DEX aggregate) vs the on-chain pool price, when both exist.
  if (tok.aggregatedPriceUsd !== null && tok.marketPriceUsd !== null && tok.marketPriceUsd > 0) {
    const gap = (tok.aggregatedPriceUsd / tok.marketPriceUsd - 1) * 100;
    stats.push(stat(`$${num(tok.aggregatedPriceUsd, 2)}`, `Aggregated price (CEX+DEX), ${pct(gap)} vs pools`));
  }
  app.append(el('div', { class: 'stats' }, ...stats));

  const canvas = el('canvas', { 'aria-label': `${tok.symbol} fair value vs market price, 31 days` }) as HTMLCanvasElement;
  const legend = el('div', { class: 'legend' },
    el('span', {}, el('i', { class: 'sw', style: 'color:var(--accent)' }), 'Fair value, solid = sampled on-chain'),
    el('span', {}, el('i', { class: 'sw dash', style: 'color:var(--accent)' }), 'Fair value, dashed = modeled (backfilled)'),
    el('span', {}, el('i', { class: 'sw', style: 'color:var(--neg)' }), 'Market (CoinGecko); shading: red = discount, green = premium'),
  );
  const title = el('h2', { id: 'chart-title' }, 'Fair value vs market');
  const note = el('p', { class: 'meta', id: 'chart-note' }, '');
  const corrections = el('div', {});
  app.append(title, el('div', { class: 'card' }, el('div', { class: 'chart' }, canvas), note, legend, corrections,
    el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: './method.html' }, 'Modeled vs sampled?'))));
  Promise.all([loadHistory(tok.symbol), latest.sample ? [] : loadErrata()]).then(([h, errata]) => {
    const prep = prepareHistory(h);
    title.textContent = `Fair value vs market, ${prep.range}`;
    note.textContent = prep.hidden ? `${prep.hidden} modeled point${prep.hidden > 1 ? 's' : ''} hidden: their error band is wider than the gap they would show.` : '';
    if (!h.sample) {
      const affected = errata.filter((entry) => entry.tokens.includes(tok.symbol) && entry.affected.includes(`daily ${entry.date}`) &&
        h.points.some((point) => point.kind === 'sampled' && point.t.slice(0, 10) === entry.date));
      corrections.append(...affected.map(erratumNote));
    }
    const draw = () => { chart?.destroy(); chart = heroChart(canvas, prep); };
    draw();
    document.addEventListener('themechange', draw);
  }).catch((e) => showError(`History unavailable: ${e.message}`));

  const best = bestVenue(tok.topVenues, tok.marketRateInSol);
  const pp = pricingPool(tok);
  // When a pricingVenue exists, 'thin' is judged on the pool behind the discount; otherwise on the cheapest pool itself.
  const bestThin = (tok.pricingVenue ? (pp?.reserveUsd ?? 0) : (best?.reserveUsd ?? 0)) < MIN_RESERVE_USD;
  const rows = tok.topVenues.map((v) => {
    const vs = v.priceInSol !== null && tok.fairRate ? (v.priceInSol / tok.fairRate - 1) * 100 : null;
    return el('tr', {},
      el('td', {}, v.dex, pp && v.poolAddress === pp.poolAddress ? (isUsdRatio(tok.marketMethod) ? el('span', { class: 'tag info', title: 'The market rate uses USD prices. The deepest pool is shown for liquidity context.' }, 'liquidity context') : el('span', { class: 'tag info', title: 'Pool behind the discount' }, 'pricing pool')) : null, best && v.poolAddress === best.poolAddress
        ? (!bestThin
          ? el('span', { class: 'tag good', title: 'Cheapest liquid pool: biggest discount to fair value' }, 'best buy')
          : el('span', { class: 'tag', title: 'The pool behind this discount is below $50k reserve: not a reliable buy venue' }, 'cheapest (thin)'))
        : null),
      el('td', {}, num(v.priceInSol, 6)),
      el('td', {}, usd(v.reserveUsd), (v.reserveUsd ?? 0) < MIN_RESERVE_USD ? el('span', { class: 'tag' }, 'thin') : null),
      el('td', {}, usd(v.volume24hUsd)),
      el('td', { class: `disc ${tone(vs)}` }, pct(vs)),
    );
  });
  app.append(el('h2', {}, 'Top venues'), el('div', { class: 'card' },
    el('div', { class: 'scroll' }, el('table', { id: 'venues' },
      el('thead', {}, el('tr', {}, ...['Venue', 'Price (SOL)', 'Reserve', '24h volume', 'vs fair'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows))),
    el('div', { class: 'cardfoot' }, attribution())));

  app.append(el('h2', {}, 'Share this card'), shareCard(tok.symbol));
  footer(latest);
})();

function shareCard(symbol: string): HTMLElement {
  let theme: 'auto' | 'light' | 'dark' = 'auto';
  const url = () => { const u = new URL(`./embed/index.html?t=${enc(symbol)}${theme === 'auto' ? '' : `&theme=${theme}`}`, location.href); return u.href; };
  const snippet = () => `<iframe src="${url()}" width="420" height="390" loading="lazy" style="border:0" title="PegLens ${symbol}"></iframe>`;
  const code = el('textarea', { id: 'embed-code', class: 'code', readonly: '', rows: '3', 'aria-label': 'Embed code' }) as HTMLTextAreaElement;
  const preview = el('iframe', { id: 'embed-preview', width: '420', height: '390', style: 'border:0;max-width:100%', title: `PegLens ${symbol} preview` }) as HTMLIFrameElement;
  const open = el('a', { class: 'attr', href: url(), id: 'embed-open', target: '_blank', rel: 'noopener' }, 'Open card') as HTMLAnchorElement;
  const refresh = () => { code.value = snippet(); preview.src = url(); open.href = url(); };
  const seg = el('div', { class: 'seg' });
  for (const t of ['auto', 'light', 'dark'] as const) {
    const b = el('button', { type: 'button', class: 'btn sm', ...(t === theme ? { 'aria-pressed': 'true' } : { 'aria-pressed': 'false' }) }, t);
    b.addEventListener('click', () => { theme = t; seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); refresh(); });
    seg.append(b);
  }
  refresh();
  return el('div', { class: 'card share' },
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

function stat(value: string, label: string, cls = '', sample = false): HTMLElement {
  return el('div', { class: 'stat' }, el('b', { class: cls }, value), el('span', {}, label), sample ? el('span', { class: 'tag sample' }, 'SAMPLE') : null);
}
