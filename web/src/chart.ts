import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler, Legend } from 'chart.js';
import type { HistoryFile, HistoryPoint } from '../../src/core/types';
import { cssVar } from './lib';

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler, Legend);

const day = (p: HistoryPoint) => p.t.slice(5, 10);
const hex = (c: string, a: number) => (c.startsWith('#') && c.length === 7 ? c + Math.round(a * 255).toString(16).padStart(2, '0') : c);

/** Hero chart: fair value (dashed when modeled, solid when sampled) with error band, market line, discount/premium shading. */
export function heroChart(canvas: HTMLCanvasElement, h: HistoryFile, compact = false): Chart {
  const pts = h.points;
  const accent = cssVar('--accent'), neg = cssVar('--neg'), pos = cssVar('--pos'), mute = cssVar('--mute'), line = cssVar('--line');
  const fair = pts.map((p) => p.fairRate);
  const lo = pts.map((p) => (p.fairRate === null ? null : p.fairRate * (1 - (p.errorBandPct ?? 0) / 100)));
  const hi = pts.map((p) => (p.fairRate === null ? null : p.fairRate * (1 + (p.errorBandPct ?? 0) / 100)));
  // A segment is dashed when either endpoint is modeled, so the modeled->sampled hop stays dashed.
  const dashModeled = { borderDash: (c: { p0DataIndex: number; p1DataIndex: number }) => (pts[c.p0DataIndex]?.kind === 'modeled' || pts[c.p1DataIndex]?.kind === 'modeled' ? [6, 4] : undefined) };
  const hasBand = pts.some((p) => (p.errorBandPct ?? 0) > 0);
  const sampledDot = (c: { dataIndex: number }) => (pts[c.dataIndex]?.kind === 'sampled' ? 3 : 0);
  return new Chart(canvas, {
    type: 'line',
    data: {
      labels: pts.map(day),
      datasets: [
        { label: 'Band low', data: lo, borderWidth: 0, pointRadius: 0, backgroundColor: 'transparent', fill: false, order: 6 },
        { label: 'Error band', data: hi, borderWidth: 0, pointRadius: 0, backgroundColor: hex(accent, 0.14), fill: '-1', order: 6, hidden: !hasBand },
        // Invisible, unsegmented copy of fair value: the market line fills against this one, which avoids a fill seam at the dash change.
        { label: 'Fair fill helper', data: fair, borderWidth: 0, pointRadius: 0, backgroundColor: 'transparent', fill: false, order: 7 },
        { label: 'Fair value (on-chain)', data: fair, borderColor: accent, borderWidth: 2.2, pointRadius: sampledDot, pointBackgroundColor: accent, tension: 0, segment: dashModeled, order: 2 },
        { label: 'Market (CoinGecko)', data: pts.map((p) => p.marketRate), borderColor: neg, borderWidth: 1.8, pointRadius: 0, tension: 0, fill: { target: 2, above: hex(pos, 0.14), below: hex(neg, 0.14) }, order: 3 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (i) => i.datasetIndex >= 3,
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

/** Deviation chart for stables (percent from $1) with an emphasized 0% = $1.00 line. */
export function devChart(canvas: HTMLCanvasElement, h: HistoryFile, color: string): Chart {
  const mute = cssVar('--mute'), line = cssVar('--line'), ink = cssVar('--ink');
  return new Chart(canvas, {
    type: 'line',
    data: { labels: h.points.map(day), datasets: [{ label: h.symbol, data: h.points.map((p) => p.discountPct), borderColor: color, borderWidth: 1.8, pointRadius: 0, tension: 0.2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${h.symbol} ${(c.parsed.y ?? 0).toFixed(3)}%` } } },
      scales: {
        x: { ticks: { color: mute, maxTicksLimit: 6, font: { size: 11 } }, grid: { display: false } },
        y: {
          ticks: { color: mute, font: { size: 11 }, callback: (v) => (Number(v) === 0 ? '$1.00' : `${v}%`) },
          grid: { color: (c) => (c.tick.value === 0 ? ink : line), lineWidth: (c) => (c.tick.value === 0 ? 1.5 : 1) },
          border: { display: false },
        },
      },
    },
  });
}
