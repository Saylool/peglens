import { Chart, LineController, LineElement, PointElement, LinearScale, Tooltip, Filler, Legend } from 'chart.js';
import type { HistoryFile, HistoryPoint } from '../../src/core/types';
import { cssVar } from './lib';

Chart.register(LineController, LineElement, PointElement, LinearScale, Tooltip, Filler, Legend);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ms = (p: { t: string }) => Date.parse(p.t);
export const fmtDay = (t: number) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const hex = (c: string, a: number) => (c.startsWith('#') && c.length === 7 ? c + Math.round(a * 255).toString(16).padStart(2, '0') : c);

export interface Prepared { pts: HistoryPoint[]; hidden: number; range: string; }

/** A modeled point is hidden when its error band is wider than |discount|: the gap cannot be told from extrapolation noise. */
export function prepareHistory(h: HistoryFile): Prepared {
  const all = h.points.filter((p) => Number.isFinite(ms(p))).sort((a, b) => ms(a) - ms(b));
  const pts = all.filter((p) => !(p.kind === 'modeled' && (p.errorBandPct ?? 0) > Math.abs(p.discountPct ?? 0)));
  let range = 'no data';
  if (pts.length === 1) range = `${fmtDay(ms(pts[0]))} (1 observation)`;
  else if (pts.length > 1) range = `${fmtDay(ms(pts[0]))} to ${fmtDay(ms(pts[pts.length - 1]))}`;
  return { pts, hidden: all.length - pts.length, range };
}

/** Hero chart on an elapsed-time x axis: fair value (dashed when modeled, solid when sampled), error band, market line, discount/premium shading. */
export function heroChart(canvas: HTMLCanvasElement, prep: Prepared, compact = false): Chart {
  const { pts } = prep;
  const accent = cssVar('--accent'), neg = cssVar('--neg'), pos = cssVar('--pos'), mute = cssVar('--mute'), line = cssVar('--line');
  const anchors = pts.filter((p) => p.kind !== 'market');
  const xy = (f: (p: HistoryPoint) => number | null, points = anchors) => points.map((p) => ({ x: ms(p), y: f(p) }));
  const fair = xy((p) => p.fairRate);
  const lo = xy((p) => (p.fairRate === null ? null : p.fairRate * (1 - (p.errorBandPct ?? 0) / 100)));
  const hi = xy((p) => (p.fairRate === null ? null : p.fairRate * (1 + (p.errorBandPct ?? 0) / 100)));
  // A segment is dashed when either endpoint is modeled, so the modeled->sampled hop stays dashed.
  const dashModeled = { borderDash: (c: { p0DataIndex: number; p1DataIndex: number }) => (anchors[c.p0DataIndex]?.kind === 'modeled' || anchors[c.p1DataIndex]?.kind === 'modeled' ? [6, 4] : undefined) };
  const hasBand = anchors.some((p) => (p.errorBandPct ?? 0) > 0);
  const fairDot = (c: { dataIndex: number }) => (anchors[c.dataIndex]?.kind === 'sampled' ? 3 : 0);
  const marketDot = (c: { dataIndex: number }) => {
    const kind = pts[c.dataIndex]?.kind;
    return kind === 'sampled' ? 3 : kind === 'market' ? 2 : 0;
  };
  const tooltipPoint = (i: { datasetIndex: number; dataIndex: number }) => (i.datasetIndex === 4 ? pts : anchors)[i.dataIndex];
  // Pad the x range so a lone observation is still visible.
  const t0 = pts.length ? ms(pts[0]) : 0, t1 = pts.length ? ms(pts[pts.length - 1]) : 1;
  const pad = t1 === t0 ? 12 * 3600e3 : 0;
  return new Chart(canvas, {
    type: 'line',
    data: {
      datasets: [
        { label: 'Band low', data: lo, borderWidth: 0, pointRadius: 0, backgroundColor: 'transparent', fill: false, order: 6 },
        { label: 'Error band', data: hi, borderWidth: 0, pointRadius: 0, backgroundColor: hex(accent, 0.14), fill: '-1', order: 6, hidden: !hasBand },
        // Use unsegmented anchors for the discount fill so daily closes do not interrupt the band.
        { label: 'Fair fill helper', data: fair, borderWidth: 0, pointRadius: 0, backgroundColor: 'transparent', fill: false, order: 7 },
        { label: 'Fair value (on-chain)', data: fair, borderColor: accent, borderWidth: 2.2, pointRadius: fairDot, pointBackgroundColor: accent, tension: 0, segment: dashModeled, order: 2 },
        { label: 'Market (CoinGecko)', data: xy((p) => p.marketRate, pts), borderColor: neg, borderWidth: 1.8, pointRadius: marketDot, pointBackgroundColor: neg, tension: 0, fill: false, order: 3 },
        { label: 'Discount fill', data: xy((p) => p.marketRate), borderWidth: 0, pointRadius: 0, fill: { target: 2, above: hex(pos, 0.14), below: hex(neg, 0.14) }, order: 4 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (i) => i.datasetIndex === 3 || i.datasetIndex === 4,
          callbacks: {
            title: (i) => { const p = tooltipPoint(i[0]); return `${p.t.slice(0, 16).replace('T', ' ')} UTC · ${p.kind}`; },
            afterBody: (i) => { const p = tooltipPoint(i[0]); return p.discountPct === null ? '' : `Discount ${p.discountPct.toFixed(2)}%`; },
          },
        },
      },
      scales: {
        x: { type: 'linear', min: t0 - pad, max: t1 + pad, ticks: { color: mute, maxTicksLimit: compact ? 4 : 7, font: { size: 11 }, callback: (v) => fmtDay(Number(v)) }, grid: { display: false } },
        y: { ticks: { color: mute, font: { size: 11, family: 'monospace' }, maxTicksLimit: 6 }, grid: { color: line }, border: { display: false } },
      },
    },
  });
}

/** True when the point came from an aggregate (non on-chain) price source. Unknown/missing source counts as on-chain. */
export const isAggregate = (p: HistoryPoint): boolean => /aggregat|market_chart|coins|simple/i.test(p.marketSource ?? '');

/** Deviation chart for stables (percent from $1); aggregate-source stretches are dashed, Solana observations solid. */
export function devChart(canvas: HTMLCanvasElement, h: HistoryFile, color: string): Chart {
  const mute = cssVar('--mute'), line = cssVar('--line'), ink = cssVar('--ink');
  const pts = h.points.filter((p) => Number.isFinite(ms(p))).sort((a, b) => ms(a) - ms(b));
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ label: h.symbol, data: pts.map((p) => ({ x: ms(p), y: p.discountPct })), borderColor: color, borderWidth: 1.8, pointRadius: 0, tension: 0.2,
      segment: { borderDash: (c: { p0DataIndex: number; p1DataIndex: number }) => (isAggregate(pts[c.p0DataIndex]) || isAggregate(pts[c.p1DataIndex]) ? [5, 4] : undefined) } }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: (i) => { const p = pts[i[0].dataIndex]; return `${p.t.slice(0, 16).replace('T', ' ')} UTC`; },
        label: (c) => { const p = pts[c.dataIndex]; return `${h.symbol} ${(c.parsed.y ?? 0).toFixed(3)}% · ${p.marketSource ? (isAggregate(p) ? 'aggregate (CoinGecko)' : 'Solana pools') : 'source not labeled'}`; },
      } } },
      scales: {
        x: { type: 'linear', ticks: { color: mute, maxTicksLimit: 5, font: { size: 11 }, callback: (v) => fmtDay(Number(v)) }, grid: { display: false } },
        y: {
          ticks: { color: mute, font: { size: 11 }, callback: (v) => (Number(v) === 0 ? '$1.00' : `${v}%`) },
          grid: { color: (c) => (c.tick.value === 0 ? ink : line), lineWidth: (c) => (c.tick.value === 0 ? 1.5 : 1) },
          border: { display: false },
        },
      },
    },
  });
}
