import { Chart, LineController, LineElement, PointElement, LinearScale, Filler, type ChartOptions, type Plugin } from 'chart.js';
import type { HistoryFile, HistoryPoint } from '../../src/core/types';
import { cssVar, el, inBps } from './lib';
import { describeReadout, hideReadout, historyReadout, showReadout } from './observation';

Chart.register(LineController, LineElement, PointElement, LinearScale, Filler);

const DAY = 24 * 3600_000;
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const ms = (p: HistoryPoint) => Date.parse(p.t);
export const fmtDay = (t: number) => date.format(t);
const ordered = (h: HistoryFile) => h.points.filter((p) => Number.isFinite(ms(p))).sort((a, b) => ms(a) - ms(b));

function rangeOf(points: HistoryPoint[]): string {
  if (!points.length) return 'no observations';
  if (points.length === 1) return `${fmtDay(ms(points[0]))} (1 observation)`;
  const first = ms(points[0]), last = ms(points[points.length - 1]);
  if (fmtDay(first) === fmtDay(last)) return `${fmtDay(first)}, ${time.format(first)} to ${time.format(last)} UTC`;
  return `${fmtDay(first)} to ${fmtDay(last)}`;
}

/** Suppress modeled gaps that are smaller than the model's uncertainty. */
export function prepareHistory(h: HistoryFile) {
  const all = ordered(h);
  const pts = all.filter((p) => !(p.kind === 'modeled' && (p.errorBandPct ?? 0) > Math.abs(p.discountPct ?? 0)));
  const anchors = pts.filter((p) => p.kind !== 'market');
  const gaps = anchors.filter((p) => p.discountPct !== null);
  return { pts, anchors, gaps, range: rangeOf(pts), gapRange: rangeOf(gaps), hidden: all.length - pts.length };
}

type Prepared = ReturnType<typeof prepareHistory>;
const isModeled = (p: HistoryPoint) => p.kind === 'modeled';
export const isAggregate = (p: HistoryPoint) => /aggregat|market_chart|coins|simple/i.test(p.marketSource ?? '');
const xy = (points: HistoryPoint[], y: (p: HistoryPoint) => number | null) => points.map((p) => ({ x: ms(p), y: y(p) }));
const gapBps = (p: HistoryPoint) => p.discountPct === null ? null : inBps(p.discountPct);

function chartOptions(points: HistoryPoint[], compact: boolean, deviation: boolean): ChartOptions<'line'> {
  const mute = cssVar('--mute'), line = cssVar('--line'), axis = cssVar('--axis');
  const font = { size: 11, family: cssVar('--sans') };
  const first = points.length ? ms(points[0]) : 0;
  const last = points.length ? ms(points[points.length - 1]) : 1;
  const pad = Math.max((last - first) * 0.016, first === last ? 20 * 60_000 : 0);
  const min = first - pad, max = last + pad;
  const dateLabel = (n: number) => fmtDay(min) === fmtDay(max) ? time.format(n)
    : max - min < DAY * 2 ? `${fmtDay(n)} ${time.format(n)}` : fmtDay(n);
  return {
    responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
    events: [],
    scales: {
      x: { type: 'linear', min, max, ticks: { color: mute, maxTicksLimit: compact ? 4 : 7, callback: (v) => dateLabel(Number(v)), font },
        grid: { display: false }, border: { color: line } },
      y: { ...(deviation ? { suggestedMin: -1, suggestedMax: 1 } : {}),
        ticks: { color: mute, maxTicksLimit: compact ? 5 : 7, font },
        grid: { color: (c) => deviation && c.tick.value === 0 ? axis : line,
          lineWidth: (c) => deviation && c.tick.value === 0 ? 1.5 : 1 },
        border: { display: false, dash: (c) => deviation && c.tick.value === 0 ? [] : [3, 4] } },
    },
  };
}

/** Pointer and keyboard use the same observation and crosshair. */
function chartInspector(points: HistoryPoint[], value: (p: HistoryPoint) => number | null, title: string,
  { stable = false, crosshair = false } = {}): Plugin<'line'> {
  const observations = points.filter((p) => value(p) !== null && Number.isFinite(value(p)));
  const axis = cssVar('--axis'), accent = cssVar('--accent');
  const listeners = new AbortController();
  const { signal } = listeners;
  const announcement = el('p', { class: 'visually-hidden', role: 'status' });
  let active: number | null = null;
  let cursor = observations.length - 1;
  const selected = () => active === null ? null : observations[active];

  return {
    id: 'observation-inspector',
    afterInit(chart) {
      if (!observations.length) return;
      const canvas = chart.canvas;
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Home End Escape');
      canvas.setAttribute('aria-description', 'Use the arrow keys to inspect observations.');
      canvas.parentElement?.after(announcement);
      const show = (i: number, announce = false) => {
        const point = observations[i];
        if (!point) return;
        cursor = i;
        active = i;
        const readout = historyReadout(point, stable);
        const { x, y } = chart.scales;
        if (!x || !y) return;
        showReadout(canvas, title, readout, { x: x.getPixelForValue(ms(point)), y: y.getPixelForValue(value(point)!) });
        if (announce) announcement.textContent = describeReadout(title, readout);
        chart.draw();
      };
      const clear = () => {
        active = null;
        hideReadout(canvas);
        chart.draw();
      };
      const pointer = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const bounds = chart.chartArea;
        if (x < bounds.left - 6 || x > bounds.right + 6 || y < bounds.top - 6 || y > bounds.bottom + 6) {
          if (active !== null) clear();
          return;
        }
        const time = chart.scales.x.getValueForPixel(x) ?? 0;
        const index = observations.reduce((nearest, p, i) =>
          Math.abs(ms(p) - time) < Math.abs(ms(observations[nearest]) - time) ? i : nearest, 0);
        if (active !== index) show(index);
      };
      canvas.addEventListener('pointermove', pointer, { signal });
      canvas.addEventListener('pointerdown', pointer, { signal });
      canvas.addEventListener('pointerleave', () => { if (!canvas.matches(':focus-visible')) clear(); }, { signal });
      canvas.addEventListener('focus', () => { if (canvas.matches(':focus-visible')) show(cursor, true); }, { signal });
      canvas.addEventListener('blur', clear, { signal });
      canvas.addEventListener('keydown', (event) => {
        const end = observations.length - 1;
        switch (event.key) {
          case 'ArrowLeft': show(Math.max(0, cursor - 1), true); break;
          case 'ArrowRight': show(Math.min(end, cursor + 1), true); break;
          case 'Home': show(0, true); break;
          case 'End': show(end, true); break;
          case 'Escape': clear(); break;
          default: return;
        }
        event.preventDefault();
      }, { signal });
    },
    afterDatasetsDraw(chart) {
      const point = selected();
      if (!point) return;
      const { ctx, chartArea, scales: { x, y } } = chart;
      const px = x.getPixelForValue(ms(point));
      const py = y.getPixelForValue(value(point)!);
      ctx.save();
      if (crosshair) {
        ctx.strokeStyle = axis;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(px, chartArea.top);
        ctx.lineTo(px, chartArea.bottom);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.fillStyle = accent;
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
    beforeDestroy(chart) {
      listeners.abort();
      hideReadout(chart.canvas);
      announcement.remove();
      chart.canvas.removeAttribute('tabindex');
    },
  };
}

function uncertainty(p: HistoryPoint, side: -1 | 1): number | null {
  if (p.kind !== 'modeled' || !p.errorBandPct || !p.fairRate || p.marketRate === null || p.discountPct === null) return null;
  const rate = p.fairRate * (1 + side * p.errorBandPct / 100);
  return rate > 0 ? (p.marketRate / rate - 1) * 10_000 : null;
}

export function deviationChart(canvas: HTMLCanvasElement, prep: Prepared, compact = false): Chart {
  const { anchors, gaps } = prep;
  const accent = cssVar('--accent'), modeled = cssVar('--modeled');
  const withinRange = gaps.length ? anchors.filter((p) => ms(p) >= ms(gaps[0]) && ms(p) <= ms(gaps[gaps.length - 1])) : [];
  const options = chartOptions(gaps, compact, true);
  const low = xy(withinRange, (p) => uncertainty(p, 1));
  const high = xy(withinRange, (p) => uncertainty(p, -1));
  const modeledSegment = (c: { p0DataIndex: number; p1DataIndex: number }) =>
    isModeled(withinRange[c.p0DataIndex]) || isModeled(withinRange[c.p1DataIndex]);
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [
      { label: 'Uncertainty lower bound', data: low, pointRadius: 0, borderWidth: 0, order: 2 },
      { label: 'Modeled uncertainty', data: high, pointRadius: 0, borderWidth: 0, order: 2, fill: '-1', backgroundColor: cssVar('--uncertainty') },
      { label: 'Deviation (bps)', data: xy(withinRange, gapBps), borderWidth: 2, borderColor: accent, order: 1,
        pointRadius: ({ dataIndex }) => {
          const p = withinRange[dataIndex];
          const previous = withinRange[dataIndex - 1], next = withinRange[dataIndex + 1];
          if (!p || p.discountPct === null) return 0;
          const isolated = (!previous || previous.discountPct === null) && (!next || next.discountPct === null);
          return isolated || dataIndex === withinRange.length - 1 ? 3 : 0;
        },
        pointBackgroundColor: ({ dataIndex }) => isModeled(withinRange[dataIndex]) ? modeled : accent,
        segment: { borderColor: (c) => modeledSegment(c) ? modeled : accent, borderDash: (c) => modeledSegment(c) ? [5, 4] : [] } },
    ] },
    plugins: [{
      id: 'single-modeled-interval',
      beforeDatasetsDraw(chart) {
        const { ctx, scales: { x, y } } = chart;
        ctx.save();
        ctx.strokeStyle = modeled;
        ctx.lineWidth = 1;
        for (const [i, p] of high.entries()) {
          const lower = low[i].y;
          if (p.y === null || lower === null || high[i - 1]?.y != null || high[i + 1]?.y != null) continue;
          const px = x.getPixelForValue(p.x);
          const top = y.getPixelForValue(p.y), bottom = y.getPixelForValue(lower);
          ctx.beginPath();
          ctx.moveTo(px, top); ctx.lineTo(px, bottom);
          ctx.moveTo(px - 3, top); ctx.lineTo(px + 3, top);
          ctx.moveTo(px - 3, bottom); ctx.lineTo(px + 3, bottom);
          ctx.stroke();
        }
        ctx.restore();
      },
    }, chartInspector(gaps, gapBps, 'Deviation from fair value', { crosshair: true })],
    options,
  });
}

export function rateChart(canvas: HTMLCanvasElement, { pts, anchors }: Prepared): Chart {
  const accent = cssVar('--accent'), modeled = cssVar('--modeled'), market = cssVar('--market');
  const options = chartOptions(pts, true, false);
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [
      { label: 'Fair rate', data: xy(anchors, (p) => p.fairRate), borderColor: accent, borderWidth: 1.7,
        pointRadius: anchors.filter((p) => p.fairRate !== null).length === 1 ? 3 : 0,
        segment: {
          borderDash: ({ p0DataIndex, p1DataIndex }) => isModeled(anchors[p0DataIndex]) || isModeled(anchors[p1DataIndex]) ? [5, 4] : [],
          borderColor: ({ p0DataIndex, p1DataIndex }) => isModeled(anchors[p0DataIndex]) || isModeled(anchors[p1DataIndex]) ? modeled : accent,
        } },
      { label: 'Market rate', data: xy(pts, (p) => p.marketRate), borderColor: market, borderWidth: 1.6,
        pointRadius: pts.filter((p) => p.marketRate !== null).length === 1 ? 3 : 0 },
    ] },
    plugins: [chartInspector(pts, (p) => p.marketRate ?? p.fairRate, 'Fair and market rates')],
    options,
  });
}

/** Stablecoin aggregate stretches are dashed and visually distinct from Solana pool observations. */
export function stableChart(canvas: HTMLCanvasElement, h: HistoryFile): Chart {
  const accent = cssVar('--accent'), modeled = cssVar('--modeled');
  const pts = ordered(h);
  const options = chartOptions(pts, true, true);
  const aggregateSegment = ({ p0DataIndex, p1DataIndex }: { p0DataIndex: number; p1DataIndex: number }) =>
    isAggregate(pts[p0DataIndex]) || isAggregate(pts[p1DataIndex]);
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ label: h.symbol, data: xy(pts, gapBps), borderColor: accent, borderWidth: 1.8,
      pointRadius: ({ dataIndex }) => dataIndex === pts.length - 1 ? 2.5 : 0,
      pointBackgroundColor: ({ dataIndex }) => isAggregate(pts[dataIndex]) ? modeled : accent,
      segment: { borderDash: (c) => aggregateSegment(c) ? [5, 4] : [], borderColor: (c) => aggregateSegment(c) ? modeled : accent } }] },
    plugins: [chartInspector(pts, gapBps, `${h.symbol} deviation from $1.00`, { stable: true, crosshair: true })],
    options,
  });
}
