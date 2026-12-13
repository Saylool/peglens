import type { Attestation, LatestFile, TokenSnapshot } from '../../src/core/types';
import { ageText, bps, deviationTone, el, findingHref, inBps, loadFindings, STALE_AGE_MIN, sym, tokenLogo, usd, utcTime } from './lib';
import { pricingVenue, snapshotComparison } from '../../src/core/compute';

const TOLERANCE_BPS = 10;

export function exitCosts() {
  return el('p', { class: 'meta exit-costs' },
    'For scale, delayed unstaking costs 20 bps for mSOL and 10 bps for jitoSOL, plus an epoch-based wait. ',
    el('a', { href: './method.html#discount' }, 'Exit routes and fees'));
}

export function currentInsight(latest: LatestFile, ranked: (TokenSnapshot & { discountPct: number })[]) {
  const lead = [...ranked].sort((a, b) => Math.abs(b.discountPct) - Math.abs(a.discountPct))
    .find((token) => Math.abs(inBps(token.discountPct)) >= TOLERANCE_BPS);
  const label = latest.sample ? 'Sample snapshot' : 'Snapshot insight';
  const timeLabel = ageText(latest.generatedAt).minutes > STALE_AGE_MIN ? 'Stale snapshot' : null;
  const links = el('div', { class: 'insight-links' },
    lead ? el('a', { href: `./token.html?t=${sym(lead.symbol)}` }, `${lead.symbol} details`) : null,
    el('a', { href: findingHref('latest.json')!, target: '_blank', rel: 'noopener' }, 'Raw JSON'));
  const pool = lead ? pricingVenue(lead) : null;
  let headline: (HTMLElement | string)[] = ['No qualifying SOL pool quotes in this snapshot.'];
  let basis = 'Indicative rates are available in the market table when reported.';
  if (lead && pool) {
    const below = lead.discountPct < 0;
    headline = [`${lead.symbol} was `, el('em', { class: deviationTone(lead.discountPct) }, bps(Math.abs(lead.discountPct), 1).replace('+', ''), ' bps'),
      ` ${below ? 'below' : 'above'} on-chain fair value`,
      pool?.reserveUsd != null ? ` in a ${usd(pool.reserveUsd)} pool.` : '.'];
    basis = `${pool.dex} LST/SOL quote · Largest observed pool-quoted gap`;
  } else if (ranked.length) {
    headline = [`${ranked.length} qualifying SOL pool ${ranked.length === 1 ? 'quote' : 'quotes'} within ±${TOLERANCE_BPS} bps of fair value.`];
    basis = 'Direct SOL pool quotes compared with on-chain reference rates.';
  }
  const finding = el('div', { class: 'insight-finding', hidden: '' });
  const pair = snapshotComparison(ranked);
  const comparison = pair ? (lead?.symbol === 'mSOL' ? pair.peers : `${pair.focus} ${pair.peers}`) : null;
  const card = el('section', { class: 'insight', 'aria-labelledby': 'insight-title', 'data-insight': '' },
    el('div', { class: 'insight-main' },
      el('div', { class: 'insight-kicker' }, lead ? tokenLogo(lead) : null, label,
        el('span', { class: 'meta' }, utcTime(latest.generatedAt)),
        timeLabel ? el('span', { class: 'status' }, timeLabel) : null),
      el('h2', { id: 'insight-title' }, ...headline),
      el('p', { class: 'meta' }, basis), comparison ? el('p', { class: 'meta' }, comparison) : null,
      comparison || lead?.symbol === 'mSOL' ? exitCosts() : null, links),
    finding);
  return { card, links, finding };
}

export function addInsightProof(links: HTMLElement, item: Attestation | null): void {
  if (!item) return;
  links.append(el('a', { href: item.explorerUrl, target: '_blank', rel: 'noopener', title: 'Memo for the frozen daily file' }, `Daily memo · ${item.date}`));
}

export function addInsightFinding(place: HTMLElement, latest: LatestFile, findings: Awaited<ReturnType<typeof loadFindings>>): void {
  const item = findings.find((entry) => latest.sample ? entry.sample : !entry.sample && entry.qualifies);
  if (!item) return;
  const mean = bps(Math.abs(item.meanGap), 1).replace('+', '');
  const relation = Number(mean) === 0 ? 'at fair value' : `${mean} bps ${item.meanGap < 0 ? 'below' : 'above'} fair value`;
  place.append(el('span', { class: 'insight-kicker' }, item.sample ? 'Recent finding · Sample' : 'Recent finding'),
    el('p', {}, `${item.symbol} averaged ${relation} over ${item.hours.toFixed(1)} h.`),
    el('div', { class: 'meta' }, `${item.samples} ${item.sample ? 'sample' : 'live'} observations · Solana pool quotes`),
    el('div', { class: 'insight-links' },
      el('a', { href: item.permalink }, 'Open finding'),
      item.json ? el('a', { href: item.json, target: '_blank', rel: 'noopener' }, 'Finding JSON') : null));
  place.hidden = false;
  place.dataset.findingId = item.id;
}
