import { $, el, loadLatest, loadReport, nav, footer, pct, num, usd, ageText, tone, thin, attribution, showError } from './lib';

nav('board');
const app = $('#app');

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  const lsts = latest.tokens.filter((t) => t.kind === 'lst').sort((a, b) => (a.discountPct ?? 0) - (b.discountPct ?? 0));
  const age = ageText(latest.generatedAt);
  app.replaceChildren();
  app.append(
    el('h1', {}, 'How far do Solana LSTs drift from fair value?'),
    el('p', { class: 'lede' }, 'Fair value is read straight from each stake pool account on Solana. Market price comes from CoinGecko pools. The board ranks the gap, widest discount first.'),
    el('p', { class: 'meta' }, `${lsts.length} liquid staking tokens · data age ${age.text}${age.minutes > 90 ? ' (stale)' : ''}`),
  );

  const rows = lsts.map((t) => {
    const top = t.topVenues[0];
    const flags = el('span', {});
    if (t.stale) flags.append(el('span', { class: 'tag stale', title: 'Stake pool not yet updated this epoch or market data stale' }, 'stale'));
    if (thin(t)) flags.append(el('span', { class: 'tag', title: 'Top pool reserve below $50k: discount may be a thin-pool artifact' }, 'thin liquidity'));
    const link = el('a', { href: `./token.html?t=${encodeURIComponent(t.symbol)}` }, t.symbol);
    return el('tr', {},
      el('td', {}, link, flags),
      el('td', {}, num(t.fairRate, 6)),
      el('td', {}, num(t.marketRateInSol, 6)),
      el('td', { class: `disc ${tone(t.discountPct)}` }, pct(t.discountPct)),
      el('td', {}, usd(top?.reserveUsd ?? null)),
      el('td', {}, top?.dex ?? 'n/a'),
      el('td', {}, t.marketMethod === 'pool-sol-quote' ? 'pool quote' : t.marketMethod === 'usd-ratio' ? 'USD ratio' : 'n/a'),
    );
  });
  const table = el('table', { id: 'board' },
    el('thead', {}, el('tr', {}, ...['Token', 'Fair rate (SOL)', 'Market rate (SOL)', 'Discount', 'Top pool liquidity', 'Venue', 'Method'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...rows),
  );
  app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, table), el('div', { class: 'cardfoot' }, attribution(), el('a', { class: 'attr', href: './method.html' }, 'How is this computed?'))));

  const notes = el('ul', { class: 'plain meta' },
    el('li', {}, 'Discount = market LST/SOL ÷ fair rate − 1. Negative means the market pays less than the on-chain value.'),
    el('li', {}, 'Flagged rows have thin pools; treat a large gap there with care.'),
  );
  app.append(el('h2', {}, 'Reading the board'), notes);

  const rep = await loadReport(latest.generatedAt);
  if (rep) {
    const pre = el('pre', { class: 'report' }, rep.trim());
    app.append(el('h2', {}, 'Daily peg report'), el('div', { class: 'card' }, pre, el('div', { class: 'cardfoot' }, attribution())));
  }
  footer(latest);
})();
