import type { HistoryFile, TokenSnapshot } from '../../src/core/types';
import { bps, cssVar, deviationTone, el, inBps, loadHistory, loadStableHistory, methodLabel, num, pricingPool, sym, timestamp, tokenLogo, usd } from './lib';
import { inspectPoint } from './observation';
import { FINDING_WINDOW_MS, isDirectPoolSample } from '../../src/core/compute';

interface RecentPoint { time: number; gap: number }

export async function tokenHistories(tokens: TokenSnapshot[]): Promise<Map<string, HistoryFile>> {
  const entries = await Promise.all(tokens.map(({ symbol, kind }) =>
    (kind === 'stable' ? loadStableHistory(symbol) : loadHistory(symbol))
      .then((history) => [[symbol, history] as const]).catch(() => [])));
  return new Map(entries.flat());
}

export function recentHistory(histories: Map<string, HistoryFile>, generatedAt: string, directPoolsOnly = false): Map<string, RecentPoint[]> {
  const end = Date.parse(generatedAt);
  const recent = (h: HistoryFile): RecentPoint[] => h.points
    .flatMap((p) => p.kind === 'sampled' && p.discountPct !== null && Number.isFinite(p.discountPct) && (!directPoolsOnly || isDirectPoolSample(p))
      ? [{ time: Date.parse(p.t), gap: p.discountPct }] : [])
    .filter((p) => p.time > end - FINDING_WINDOW_MS && p.time <= end)
    .sort((a, b) => a.time - b.time);
  return new Map(Array.from(histories, ([symbol, history]) => [symbol, recent(history)]));
}

function domain(values: number[]): number {
  const gap = Math.max(1, ...values.map((v) => Math.abs(inBps(v))));
  const rawStep = gap * 1.06 / 2;
  const base = 10 ** Math.floor(Math.log10(rawStep));
  return 2 * base * ([1, 2, 2.5, 5, 10].find((step) => step * base >= rawStep) ?? 10);
}

function bounds(points: RecentPoint[]): [number, number] {
  const gaps = points.map((p) => p.gap);
  return [Math.min(...gaps), Math.max(...gaps)];
}

export function pegStrip(tokens: TokenSnapshot[], history: Map<string, RecentPoint[]>, generatedAt: string, stable = false): number {
  const plottedGaps = tokens.flatMap((token) => {
    const points = history.get(token.symbol) ?? [];
    return [...(token.discountPct === null ? [] : [token.discountPct]), ...(points.length > 1 ? bounds(points) : [])];
  });
  const limit = domain(plottedGaps);
  const position = (gap: number) => 50 + inBps(gap) / limit * 50;
  const tick = (value: number) => bps(value / 100, Number.isInteger(value) ? 0 : 1);
  const center = stable ? '$1.00' : 'Fair value';
  const axis = el('div', { class: 'peg-axis', 'aria-hidden': 'true' },
    el('span', { class: 'axis-left' }, tick(-limit)),
    el('span', { class: 'axis-quarter' }, tick(-limit / 2)),
    el('span', { class: 'axis-zero' }, el('b', {}, '0'), el('span', {}, center)),
    el('span', { class: 'axis-three-quarters' }, tick(limit / 2)),
    el('span', { class: 'axis-right' }, tick(limit)));
  const lines = el('div', { class: 'peg-grid', 'aria-hidden': 'true' },
    ...['0%', '25%', '50%', '75%', '100%'].map((x) => el('i', { style: `left:${x}` })));
  const sizes = tokens.map((t) => stable || t.marketMethod === 'pool-sol-quote' ? pricingPool(t)?.reserveUsd ?? null : null);
  const maxReserve = Math.max(1, ...sizes.map((v) => v ?? 0));
  const rangePresent = tokens.some((t) => (history.get(t.symbol)?.length ?? 0) >= 2);
  const rows = tokens.map((t, index) => {
    const name = stable ? el('span', { class: 'peg-name token-identity' }, tokenLogo(t), t.symbol)
      : el('a', { class: 'peg-name token-identity', href: `./token.html?t=${sym(t.symbol)}` }, tokenLogo(t), t.symbol);
    const gap = t.discountPct;
    const tone = deviationTone(gap);
    const track = el('div', { class: 'peg-track' });
    const points = history.get(t.symbol) ?? [];
    if (points.length > 1) {
      const [low, high] = bounds(points);
      track.append(el('span', { class: 'peg-range', style: `left:${position(low)}%;width:${position(high) - position(low)}%`,
        role: 'img', 'aria-label': `24-hour sampled range ${bps(low)} to ${bps(high)} bps`,
        title: `24-hour sampled range ${bps(low)} to ${bps(high)} bps` }));
    }
    if (gap !== null) {
      const reserve = sizes[index];
      const diameter = 6 + 11 * Math.sqrt((reserve ?? 0) / maxReserve);
      const dot = el('button', { class: `peg-dot ${tone}${reserve === null ? ' hollow' : ''}`,
        type: 'button', style: `left:${position(gap)}%;--diameter:${diameter}px` });
      const pool = reserve !== null ? pricingPool(t) : null;
      inspectPoint(dot, t.symbol, [
        ['Time', timestamp(generatedAt)],
        ['Fair rate', stable ? '$1.00' : `${num(t.fairRate, 6)} SOL`],
        ['Market rate', stable ? `$${num(t.marketPriceUsd, 6)}` : `${num(t.marketRateInSol, 6)} SOL`],
        ['Deviation', `${bps(gap)} bps`],
        [stable ? 'Deepest screened pool' : 'Pricing pool', pool ? `${pool.dex} · ${usd(reserve)}` : 'Unavailable'],
        ['Basis', methodLabel(t.marketMethod)],
      ]);
      track.append(dot);
    }
    return el('li', { class: 'peg-lane', 'data-symbol': t.symbol }, name, track, el('span', { class: `peg-value ${tone}` }, bps(gap)));
  });
  const strip = el('section', { class: 'peg-strip', 'data-peg-strip': '', 'aria-labelledby': 'peg-title' },
    el('div', { class: 'peg-heading' }, el('h2', { id: 'peg-title' }, stable ? 'Distance from $1.00' : 'Distance from fair value'),
      el('span', { class: 'meta' }, 'Basis points')),
    tokens.length ? el('div', { class: 'peg-frame' }, axis, lines,
      el('ol', { class: 'peg-lanes', 'aria-label': 'Tokens and deviations in basis points' }, ...rows))
      : el('p', { class: 'chart-empty meta' }, 'No qualifying SOL pool quotes in this snapshot.'),
    tokens.length ? el('div', { class: 'peg-key' },
      el('span', {}, el('i', { class: 'key-dot neg' }), 'Discount'),
      el('span', {}, el('i', { class: 'key-dot pos' }), 'Premium'),
      el('span', {}, el('i', { class: 'key-dot sizing' }), stable ? 'Size = screened pool reserve' : 'Size = pool reserve'),
      sizes.some((size) => size === null) ? el('span', {}, el('i', { class: 'key-dot open' }), stable ? 'No qualifying pool' : 'No pricing pool') : null,
      rangePresent ? el('span', {}, el('i', { class: 'key-range' }), '24h sampled range') : null,
      stable ? null : el('span', {}, 'Ranked SOL pool quotes')) : null);
  document.querySelector('#peg')?.replaceWith(strip);
  return limit;
}

export function microBar(gap: number | null, limit: number): HTMLElement {
  const bar = el('span', { class: 'micro-bar', 'aria-hidden': 'true' });
  if (gap !== null && gap !== 0) {
    const width = Math.abs(inBps(gap)) / limit * 50;
    bar.append(el('i', { class: deviationTone(gap), style: `left:${gap < 0 ? 50 - width : 50}%;width:${width}%` }));
  }
  return bar;
}

export function sparkline(points: RecentPoint[]): Node | string {
  if (points.length < 2) return '—';
  const [min, max] = bounds(points);
  const caption = `24-hour sampled deviation: ${bps(min)} to ${bps(max)} bps`;
  const canvas = el('canvas', { class: 'sparkline', width: '128', height: '40', role: 'img',
    'aria-label': caption, title: caption }, caption) as HTMLCanvasElement;
  const start = points[0].time;
  const duration = points[points.length - 1].time - start || 1;
  const span = Math.max(max - min, 0.01);
  const middle = (min + max) / 2;
  const draw = () => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 128, 40);
    ctx.beginPath();
    for (const [i, p] of points.entries()) {
      const x = 3 + 122 * (p.time - start) / duration;
      const y = 20 - 28 * (p.gap - middle) / span;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineWidth = 2.7;
    ctx.strokeStyle = cssVar('--accent');
    ctx.stroke();
  };
  draw();
  document.addEventListener('themechange', draw);
  return canvas;
}
