// Daily peg report (plain markdown) built only from a LatestFile, so every number in it comes from the pipeline.
import type { LatestFile, TokenSnapshot } from './types';
import { MIN_RESERVE_USD } from './compute';

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const usd = (v: number | null) => v === null ? 'n/a' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1000)}k`;
const topReserve = (t: TokenSnapshot) => t.topVenues[0]?.reserveUsd ?? null;
const isThin = (t: TokenSnapshot) => (topReserve(t) ?? 0) < MIN_RESERVE_USD;
const methodLabel = (m: TokenSnapshot['marketMethod']) => m === 'pool-sol-quote' ? 'pool SOL quote' : m === 'usd-ratio' ? 'USD ratio' : m ?? 'n/a';

export interface ReportOpts { sample?: boolean; }

export function buildReport(latest: LatestFile, opts: ReportOpts = {}): string {
  const date = latest.generatedAt.slice(0, 10);
  const lst = latest.tokens.filter((t) => t.kind === 'lst' && t.discountPct !== null).sort((a, b) => (a.discountPct as number) - (b.discountPct as number));
  const stables = latest.tokens.filter((t) => t.kind === 'stable' && t.discountPct !== null);
  const lines: string[] = [];
  lines.push(`# PegLens peg report, ${date}`, '');
  if (opts.sample) lines.push('**SAMPLE DATA (synthetic market side), not a real reading.**', '');
  lines.push(`Snapshot ${latest.generatedAt} · Solana epoch ${latest.currentEpoch}${latest.solUsd !== null ? ` · SOL $${latest.solUsd.toFixed(2)}` : ''}`, '');

  if (lst.length > 0) {
    const widest = lst[0];
    lines.push(`- Widest LST discount: **${widest.symbol} ${pct(widest.discountPct as number)}** (${methodLabel(widest.marketMethod)}, top pool reserve ${usd(topReserve(widest))}${isThin(widest) ? ', thin pool' : ''}).`);
    const liquid = lst.find((t) => !isThin(t));
    if (liquid && liquid !== widest) lines.push(`- Deepest liquid discount: **${liquid.symbol} ${pct(liquid.discountPct as number)}**.`);
    const premium = lst.filter((t) => (t.discountPct as number) > 0);
    if (premium.length) lines.push(`- Trading above fair value: ${premium.map((t) => `${t.symbol} ${pct(t.discountPct as number)}`).join(', ')}.`);
  }
  if (stables.length > 0) {
    const worst = [...stables].sort((a, b) => Math.abs(b.discountPct as number) - Math.abs(a.discountPct as number))[0];
    const maxAbs = Math.abs(worst.discountPct as number);
    lines.push(maxAbs < 0.1
      ? `- All ${stables.length} stablecoins within ${Math.max(0.01, Math.ceil(maxAbs * 100) / 100).toFixed(2)}% of $1 (largest: ${worst.symbol} ${pct(worst.discountPct as number)}).`
      : `- Largest stablecoin peg deviation: **${worst.symbol} ${pct(worst.discountPct as number)}**.`);
  }
  const stale = latest.tokens.filter((t) => t.stale).map((t) => t.symbol);
  if (stale.length) lines.push(`- Stale inputs (pool not updated this epoch or cached CoinGecko value): ${stale.join(', ')}.`);
  lines.push('');

  lines.push('| Token | Fair (SOL) | Market (SOL) | Discount | Method | Top pool reserve |', '|---|---|---|---|---|---|');
  for (const t of lst) {
    lines.push(`| ${t.symbol} | ${t.fairRate?.toFixed(6) ?? 'n/a'} | ${t.marketRateInSol?.toFixed(6) ?? 'n/a'} | ${pct(t.discountPct as number)} | ${methodLabel(t.marketMethod)} | ${usd(topReserve(t))} |`);
  }
  for (const t of stables) {
    lines.push(`| ${t.symbol} | 1.00 USD | ${t.marketPriceUsd?.toFixed(4) ?? 'n/a'} USD | ${pct(t.discountPct as number)} | USD | ${usd(topReserve(t))} |`);
  }
  lines.push('', 'Fair value: on-chain stake-pool rate (total_lamports / pool_token_supply) read from Solana mainnet. Market: CoinGecko on-chain DEX data.', '', `${latest.attribution} (https://www.coingecko.com/en/api)`, '');
  return lines.join('\n');
}
