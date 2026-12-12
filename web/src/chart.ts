import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler, Legend } from 'chart.js';
import type { HistoryFile, HistoryPoint } from '../../src/core/types';
import { cssVar } from './lib';

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler, Legend);

const day = (p: HistoryPoint) => p.t.slice(5, 10);

/** Hero chart: fair value (dashed when modeled, solid when sampled) with error band, market line, discount band. */
export function heroChart(canvas: HTMLCanvasElement, h: HistoryFile, compact = false): Chart {
  const pts = h.points;
  const labels = pts.map(day);
  const accent = cssVar('--accent'), neg = cssVar('--neg'), mute = cssVar('--mute'), ink = cssVar('--ink'), line = cssVar('--line');
  const fair = pts.map((p) => p.fairRate);
  const market = pts.map((p) => p.marketRate);
  const lo = pts.map((p) => (p.fairRate === null ? null : p.fairRate * (1 - (p.errorBandPct ?? 0) / 100)));
  const hi = pts.map((p) => (p.fairRate === null ? null : p.fairRate * (1 + (p.errorBandPct ?? 0) / 100)));
  // Segment styling: a segment ending on a modeled point is dashed.
  const dashModeled = { borderDash: (c: { p1DataIndex: number }) => (pts[c.p1DataIndex]?.kind === 'modeled' ? [6, 4] : undefined) };
  const hasBand = pts.some((p) => (p.errorBandPct ?? 0) > 0);
  const hex = (c: string, a: number) => (c.startsWith('#') && c.length === 7 ? c + Math.round(a * 255).toString(16).padStart(2, '0') : c);
  return new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Error band (modeled)', data: lo, borderWidth: 0, pointRadius: 0, backgroundColor: 'transparent', fill: false, order: 5 },
        { label: 'Error band', data: hi, borderWidth: 0, pointRadius: 0, backgroundColor: hex(accent, 0.14), fill: '-1', order: 5, hidden: !hasBand },
        { label: 'Fair value (on-chain)', data: fair, borderColor: accent, borderWidth: 2.2, pointRadius: 0, tension: 0.15, segment: dashModeled, order: 2 },
        { label: 'Market (CoinGecko)', data: market, borderColor: neg, borderWidth: 1.8, pointRadius: 0, tension: 0.15, fill: '-1', backgroundColor: hex(neg, 0.12), order: 3 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (i) => i.datasetIndex >= 2,
          callbacks: {
            title: (i) => { const p = pts[i[0].dataIndex]; return `${p.t.slice(0, 10)} · ${p.kind}`; },
            afterBody: (i) => { const p = pts[i[0].dataIndex]; return p.discountPct === null ? '' : `Discount ${p.discountPct.toFixed(2)}%`; },
          },
        },
      },
      scales: {
        x: { ticks: { color: mute, maxTicksLimit: compact ? 5 : 8, font: { size: 11 } }, grid: { display: false } },
        y: { ticks: { color: mute, font: { size: 11, family: 'monospace' }, maxTicksLimit: 6 }, grid: { color: line }, border: { display: false } },
      },
    },
  });
}

/** Deviation chart for stables (percent from $1). */
export function devChart(canvas: HTMLCanvasElement, h: HistoryFile, color: string): Chart {
  const mute = cssVar('--mute'), line = cssVar('--line');
  return new Chart(canvas, {
    type: 'line',
    data: { labels: h.points.map(day), datasets: [{ label: h.symbol, data: h.points.map((p) => p.discountPct), borderColor: color, borderWidth: 1.8, pointRadius: 0, tension: 0.2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${h.symbol} ${(c.parsed.y ?? 0).toFixed(3)}%` } } },
      scales: {
        x: { ticks: { color: mute, maxTicksLimit: 6, font: { size: 11 } }, grid: { display: false } },
        y: { ticks: { color: mute, font: { size: 11 }, callback: (v) => `${v}%` }, grid: { color: line }, border: { display: false } },
      },
    },
  });
}
