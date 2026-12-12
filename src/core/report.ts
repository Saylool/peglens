// Daily peg report (plain markdown) built only from a LatestFile, so every number in it comes from the pipeline.
import type { LatestFile, TokenSnapshot, VenueQuote } from './types';
import { MIN_RESERVE_USD } from './compute';

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const usd = (v: number | null) => v === null ? 'n/a' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1000)}k`;
const methodLabel = (m: TokenSnapshot['marketMethod']) => m === 'pool-sol-quote' ? 'pool SOL quote'
  : m === 'usd-ratio' ? 'on-chain USD ratio' : m === 'aggregate-usd-ratio' ? 'aggregate USD ratio' : m ?? 'n/a';

/** The venue whose SOL quote priced the discount (pool-sol-quote only). */
export function pricingVenue(t: TokenSnapshot): VenueQuote | null {
  if (t.marketMethod !== 'pool-sol-quote' || t.marketRateInSol === null) return null;
  return t.pricingVenue ?? t.topVenues.find((v) => v.priceInSol === t.marketRateInSol) ?? null;
}
/** Reserve behind the market price: the pricing pool for pool quotes, the deepest pool otherwise. */
const priceReserve = (t: TokenSnapshot) => (pricingVenue(t) ?? t.topVenues[0])?.reserveUsd ?? null;
const isThin = (t: TokenSnapshot) => (priceReserve(t) ?? 0) < MIN_RESERVE_USD;
const basis = (t: TokenSnapshot) => {
  const v = pricingVenue(t);
  return v ? `${v.dex} SOL pool, reserve ${usd(v.reserveUsd)}` : `${methodLabel(t.marketMethod)}, deepest pool reserve ${usd(t.topVenues[0]?.reserveUsd ?? null)}`;
};

export interface ReportOpts { sample?: boolean; }
/** Exact banner line of a sample report; snapshot.ts uses it to recognise sample reports. */
export const SAMPLE_REPORT_LINE = '**SAMPLE DATA: market-side prices are synthetic, not a real reading. On-chain fair rates are real.**';

export function buildReport(latest: Omit<LatestFile, 'reports'>, opts: ReportOpts = {}): string {
  const date = latest.generatedAt.slice(0, 10);
  const lst = latest.tokens.filter((t) => t.kind === 'lst' && t.discountPct !== null).sort((a, b) => (a.discountPct as number) - (b.discountPct as number));
  const stables = latest.tokens.filter((t) => t.kind === 'stable' && t.discountPct !== null);
  const lines: string[] = [];
  lines.push(`# PegLens peg report, ${date}`, '');
  if (opts.sample) lines.push(SAMPLE_REPORT_LINE, '');
  lines.push(`Snapshot ${latest.generatedAt} · Solana epoch ${latest.currentEpoch}${latest.solUsd !== null ? ` · SOL $${latest.solUsd.toFixed(2)}` : ''}`, '');

  if (lst.length > 0) {
    // Only negative values are discounts; zero and positive values are reported as par / premium.
    const discounts = lst.filter((t) => (t.discountPct as number) < 0);
    if (discounts.length > 0) {
      const widest = discounts[0];
      lines.push(`- Widest LST discount: **${widest.symbol} ${pct(widest.discountPct as number)}** (${basis(widest)}${isThin(widest) ? ', thin pool' : ''}).`);
      const liquid = discounts.find((t) => pricingVenue(t) && !isThin(t));
      if (liquid && liquid !== widest) lines.push(`- Deepest liquid discount: **${liquid.symbol} ${pct(liquid.discountPct as number)}** (${basis(liquid)}).`);
    } else {
      lines.push('- No LST trades below its on-chain fair value in this snapshot (all at par or at a premium).');
    }
    const premium = lst.filter((t) => (t.discountPct as number) > 0);
    if (premium.length) lines.push(`- Trading above fair value: ${premium.map((t) => `${t.symbol} ${pct(t.discountPct as number)}`).join(', ')}.`);
  }
  if (stables.length > 0) {
    const worst = [...stables].sort((a, b) => Math.abs(b.discountPct as number) - Math.abs(a.discountPct as number))[0];
    const maxAbs = Math.abs(worst.discountPct as number);
    lines.push(maxAbs < 0.1
      ? `- All ${stables.length} stablecoins within ${Math.max(0.01, Math.ceil(maxAbs * 100) / 100).toFixed(2)}% of $1 on Solana on-chain prices (largest: ${worst.symbol} ${pct(worst.discountPct as number)}).`
      : `- Largest stablecoin peg deviation (Solana on-chain price): **${worst.symbol} ${pct(worst.discountPct as number)}**.`);
  }
  const stale = latest.tokens.filter((t) => t.stale).map((t) => t.symbol);
  if (stale.length) lines.push(`- Stale inputs (pool not updated this epoch or cached CoinGecko value): ${stale.join(', ')}.`);
  lines.push('');

  lines.push('| Token | Fair (SOL) | Market (SOL) | Discount | Price basis | Reserve behind price |', '|---|---|---|---|---|---|');
  for (const t of lst) {
    const v = pricingVenue(t);
    lines.push(`| ${t.symbol} | ${t.fairRate?.toFixed(6) ?? 'n/a'} | ${t.marketRateInSol?.toFixed(6) ?? 'n/a'} | ${pct(t.discountPct as number)} | ${v ? `${v.dex} SOL pool` : methodLabel(t.marketMethod)} | ${usd(priceReserve(t))} |`);
  }
  for (const t of stables) {
    lines.push(`| ${t.symbol} | 1.00 USD | ${t.marketPriceUsd?.toFixed(4) ?? 'n/a'} USD | ${pct(t.discountPct as number)} | USD | ${usd(t.topVenues[0]?.reserveUsd ?? null)} |`);
  }
  lines.push('', 'Fair value comes from Solana mainnet stake pools. Market rates use CoinGecko DEX data or aggregated prices, as labeled.', '', `${latest.attribution} (https://www.coingecko.com/en/api)`, '');
  return lines.join('\n');
}
