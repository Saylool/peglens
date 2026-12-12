import type { Attestation, LatestFile, TokenSnapshot } from '../../src/core/types';
import { ageText, bps, deviationTone, el, findingHref, inBps, loadFindings, methodLabel, STALE_AGE_MIN, sym, tokenLogo, usd, utcTime } from './lib';

const TOLERANCE_BPS = 10;
const knownGap = (token: TokenSnapshot): token is TokenSnapshot & { discountPct: number } =>
  !token.stale && token.discountPct !== null && Number.isFinite(token.discountPct);

export function currentInsight(latest: LatestFile, tokens: TokenSnapshot[]) {
  const observed = tokens.filter(knownGap);
  const outliers = observed.filter((token) => Math.abs(inBps(token.discountPct)) >= TOLERANCE_BPS)
    .sort((a, b) => Math.abs(b.discountPct) - Math.abs(a.discountPct));
  // Prefer a quote with an identified pricing pool. USD ratios remain eligible when no such quote breaks the band.
  const lead = outliers.find((token) => token.marketMethod === 'pool-sol-quote' && token.pricingVenue) ?? outliers[0];
  const label = latest.sample ? 'Sample snapshot' : 'Snapshot insight';
  const timeLabel = ageText(latest.generatedAt).minutes > STALE_AGE_MIN ? 'Stale snapshot' : null;
  const links = el('div', { class: 'insight-links' },
    lead ? el('a', { href: `./token.html?t=${sym(lead.symbol)}` }, `${lead.symbol} details`) : null,
    el('a', { href: findingHref('latest.json')!, target: '_blank', rel: 'noopener' }, 'Raw JSON'));
  const pool = lead?.marketMethod === 'pool-sol-quote' ? lead.pricingVenue : null;
  let headline: (HTMLElement | string)[] = ['No comparable LST quotes in this snapshot.'];
  let basis = 'Waiting for matched market and on-chain fair rates.';
  if (lead) {
    const below = lead.discountPct < 0;
    headline = [`${lead.symbol} was `, el('em', { class: deviationTone(lead.discountPct) }, bps(Math.abs(lead.discountPct), 1).replace('+', ''), ' bps'),
      ` ${below ? 'below' : 'above'} on-chain fair value`,
      pool?.reserveUsd != null ? ` in a ${usd(pool.reserveUsd)} pool.` : '.'];
    basis = pool ? `${pool.dex} LST/SOL quote · Largest observed pool-quoted gap`
      : `${methodLabel(lead.marketMethod)} · Largest observed gap`;
  } else if (observed.length) {
    headline = [observed.length === tokens.length
      ? `All ${tokens.length} LSTs within ±${TOLERANCE_BPS} bps of fair value.`
      : `${observed.length} of ${tokens.length} LSTs had comparable quotes, all within ±${TOLERANCE_BPS} bps of fair value.`];
    basis = 'Market quotes and USD ratios compared with on-chain redemption rates.';
  }
  const finding = el('div', { class: 'insight-finding', hidden: '' });
  const card = el('section', { class: 'insight', 'aria-labelledby': 'insight-title', 'data-insight': '' },
    el('div', { class: 'insight-main' },
      el('div', { class: 'insight-kicker' }, lead ? tokenLogo(lead) : null, label,
        el('span', { class: 'meta' }, utcTime(latest.generatedAt)),
        timeLabel ? el('span', { class: 'status' }, timeLabel) : null),
      el('h2', { id: 'insight-title' }, ...headline),
      el('p', { class: 'meta' }, basis), links),
    finding);
  return { card, links, finding };
}

export function addInsightProof(links: HTMLElement, item: Attestation | null): void {
  if (!item) return;
  links.append(el('a', { href: item.explorerUrl, target: '_blank', rel: 'noopener', title: 'Memo for the frozen daily file' }, `Daily memo · ${item.date}`));
}

export function addInsightFinding(place: HTMLElement, latest: LatestFile, findings: Awaited<ReturnType<typeof loadFindings>>): void {
  const item = findings.find((entry) => entry.sample === Boolean(latest.sample));
  if (!item) return;
  const mean = bps(Math.abs(item.meanGap), 1).replace('+', '');
  const relation = Number(mean) === 0 ? 'at fair value' : `${mean} bps ${item.meanGap < 0 ? 'below' : 'above'} fair value`;
  place.append(el('span', { class: 'insight-kicker' }, item.sample ? '24 h finding · Sample' : '24 h finding'),
    el('p', {}, `${item.symbol} averaged ${relation} over ${item.hours.toFixed(1)} h.`),
    el('div', { class: 'meta' }, `${item.samples} ${item.sample ? 'sample' : 'live'} observations · Solana pool quotes`),
    el('div', { class: 'insight-links' },
      el('a', { href: item.permalink }, 'Open finding'),
      item.json ? el('a', { href: item.json, target: '_blank', rel: 'noopener' }, 'Finding JSON') : null));
  place.hidden = false;
}
