import { $, el, loadLatest, loadReport, nav, footer, pct, num, usd, ageText, tone, thin, attribution, showError, copyButton, staleAge, sym, sampleBadge, sampleBanner, pricingPool } from './lib';

nav('board');
const app = $('#app');

(async () => {
  const latest = await loadLatest().catch((e) => { showError(`Could not load data: ${e.message}`); return null; });
  if (!latest) return;
  // Nulls last, then widest discount first.
  const lsts = latest.tokens.filter((t) => t.kind === 'lst').sort((a, b) => (a.discountPct ?? Infinity) - (b.discountPct ?? Infinity));
  const age = ageText(latest.generatedAt);
  app.replaceChildren();
  app.append(
    sampleBanner(latest) ?? '',
    el('h1', {}, 'How far do Solana LSTs drift from fair value?'),
    el('p', { class: 'lede' }, 'Fair value is read straight from each stake pool account on Solana. Market price comes from CoinGecko pools. The board ranks the gap, widest discount first.'),
    el('p', { class: 'meta' }, `${lsts.length} liquid staking tokens · data age ${age.text} `, staleAge(latest.generatedAt), sampleBadge(latest)),
  );

  const rows = lsts.map((t) => {
    const top = pricingPool(t);
    const flags = el('span', {});
    if (t.stale) flags.append(el('span', { class: 'tag stale', title: 'Stake pool not yet updated this epoch, or market data stale' }, 'stale'));
    if (thin(t)) flags.append(el('span', { class: 'tag', title: 'Top pool reserve below $50k: discount may be a thin-pool artifact' }, 'thin liquidity'));
    const href = `./token.html?t=${sym(t.symbol)}`;
    const tr = el('tr', { class: 'click', tabindex: '0' },
      el('td', {}, el('a', { href }, t.symbol), flags),
      el('td', { class: `disc ${tone(t.discountPct)}` }, pct(t.discountPct), sampleBadge(latest)),
      el('td', { class: 'hm' }, num(t.fairRate, 6)),
      el('td', {}, num(t.marketRateInSol, 6)),
      el('td', {}, usd(top?.reserveUsd ?? null)),
      el('td', { class: 'hm' }, top?.dex ?? 'n/a'),
      el('td', { class: 'hm' }, t.marketMethod === 'pool-sol-quote' ? 'pool quote' : t.marketMethod === 'usd-ratio' ? 'USD ratio' : 'n/a'),
      el('td', { class: 'go' }, '→'),
    );
    tr.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('a')) location.href = href; });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') location.href = href; });
    return tr;
  });
  const heads: [string, string][] = [['Token', ''], ['Discount', ''], ['Fair rate (SOL)', 'hm'], ['Market rate (SOL)', ''], ['Pricing pool liquidity', ''], ['Pricing venue', 'hm'], ['Method', 'hm'], ['', '']];
  const table = el('table', { id: 'board' },
    el('thead', {}, el('tr', {}, ...heads.map(([h, c]) => el('th', { class: c }, h)))),
    el('tbody', {}, ...rows),
  );
  app.append(el('div', { class: 'card' }, el('div', { class: 'scroll' }, table), el('div', { class: 'cardfoot' }, attribution(),
    el('span', { class: 'links2' }, el('a', { class: 'attr', href: './method.html#attest' }, 'Verify (devnet)'), el('a', { class: 'attr', href: './method.html' }, 'How is this computed?')))));

  app.append(el('h2', {}, 'Reading the board'), el('ul', { class: 'plain meta' },
    el('li', {}, 'Discount = market LST/SOL ÷ fair rate − 1. Negative means the market pays less than the on-chain value.'),
    el('li', {}, el('b', {}, 'thin liquidity'), ': the pool that sets the price holds under $50k, so a large gap may be a thin-pool artifact.'),
    el('li', {}, el('b', {}, 'stale'), ': the stake pool has not updated this epoch, or the snapshot is older than 90 minutes.'),
    el('li', {}, 'Click a row for its chart, venues and an embeddable card.'),
  ));

  const rep = await loadReport(latest.generatedAt);
  if (rep) {
    const text = rep.trim();
    app.append(el('h2', {}, 'Daily peg report'), el('div', { class: 'card' }, el('pre', { class: 'report', id: 'report' }, text),
      el('div', { class: 'cardfoot' }, attribution(), copyButton('Copy report', () => text))));
  }
  footer(latest);
})();
