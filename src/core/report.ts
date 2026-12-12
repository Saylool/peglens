// Daily peg report (plain markdown) built only from a LatestFile, so every number in it comes from the pipeline.
import type { LatestFile, TokenSnapshot } from './types';
import { hasDeviation, pricingVenue, rankLstQuotes } from './compute';

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const usd = (v: number | null) => v === null ? 'n/a' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1000)}k`;
const methodLabel = (m: TokenSnapshot['marketMethod']) => m === 'pool-sol-quote' ? 'pool SOL quote'
  : m === 'usd-ratio' ? 'on-chain USD ratio' : m === 'aggregate-usd-ratio' ? 'aggregate USD ratio' : m ?? 'n/a';

export interface ReportOpts { sample?: boolean; }
/** Exact banner line of a sample report; snapshot.ts uses it to recognise sample reports. */
export const SAMPLE_REPORT_LINE = '**SAMPLE DATA: market-side prices are synthetic, not a real reading. On-chain fair rates are real.**';

export function buildReport(latest: Omit<LatestFile, 'reports'>, opts: ReportOpts = {}): string {
  const date = latest.generatedAt.slice(0, 10);
  const { ranked, indicative, unavailable } = rankLstQuotes(latest.tokens);
  const stables = latest.tokens.filter((t) => t.kind === 'stable' && t.discountPct !== null);
  const lines: string[] = [];
  lines.push(`# PegLens peg report, ${date}`, '');
  if (opts.sample) lines.push(SAMPLE_REPORT_LINE, '');
  lines.push(`Snapshot ${latest.generatedAt} · Solana epoch ${latest.currentEpoch}${latest.solUsd !== null ? ` · SOL $${latest.solUsd.toFixed(2)}` : ''}`, '');

  if (ranked.length > 0) {
    const widest = ranked[0];
    if (widest.discountPct < 0) {
      const v = pricingVenue(widest)!;
      lines.push(`- Widest ranked SOL pool discount: **${widest.symbol} ${pct(widest.discountPct)}** (${v.dex}, reserve ${usd(v.reserveUsd)}).`);
    } else {
      lines.push('- All ranked SOL pool quotes were at or above the on-chain reference rate.');
    }
    const premium = ranked.filter((t) => t.discountPct > 0);
    if (premium.length) lines.push(`- Quoted above fair value: ${premium.map((t) => `${t.symbol} ${pct(t.discountPct)}`).join(', ')}.`);
  } else lines.push('- No qualifying SOL pool quotes in this snapshot.');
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

  lines.push('| Token | Fair rate | Market rate | Deviation | Price basis | Pricing pool reserve |', '|---|---|---|---|---|---|');
  for (const [label, rows] of [['Ranked', ranked], ['Indicative', indicative], ['Stale or unavailable', unavailable]] as const) {
    for (const t of rows) {
      const v = pricingVenue(t);
      lines.push(`| ${t.symbol} | ${t.fairRate?.toFixed(6) ?? 'n/a'} | ${t.marketRateInSol?.toFixed(6) ?? 'n/a'} | ${hasDeviation(t) ? pct(t.discountPct) : 'n/a'} | ${label} · ${v ? `${v.dex} SOL pool` : methodLabel(t.marketMethod)} | ${usd(v?.reserveUsd ?? null)} |`);
    }
  }
  for (const t of stables) {
    lines.push(`| ${t.symbol} | 1.00 USD | ${t.marketPriceUsd?.toFixed(4) ?? 'n/a'} USD | ${pct(t.discountPct as number)} | USD | ${usd(t.topVenues[0]?.reserveUsd ?? null)} |`);
  }
  lines.push('', 'On-chain reference rates come from Solana mainnet stake-pool and Marinade accounts. Market rates are CoinGecko observations.', '', `${latest.attribution} (https://www.coingecko.com/en/api)`, '');
  return lines.join('\n');
}
