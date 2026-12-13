import type { HistoryFile, HistoryPoint, TokenSnapshot } from '../../src/core/types';
import { bps, el, inBps, sym, tokenLogo } from './lib';
import { historyReadout, inspectPoint } from './observation';
import { isDirectPoolSample } from '../../src/core/compute';

const DAY = 86_400_000;
const DAYS = 30;
const LIMIT = 30;
const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const usable = (p: HistoryPoint) => p.discountPct !== null && Number.isFinite(p.discountPct)
  && p.fairRate !== null && p.marketRate !== null;

function dailyPairs(history: HistoryFile | undefined): Map<string, HistoryPoint> {
  const days = new Map<string, HistoryPoint>();
  for (const point of history?.points ?? []) {
    const modeledPool = point.kind === 'modeled' && point.marketSource === 'onchain-pool' && usable(point);
    if (!modeledPool && !isDirectPoolSample(point)) continue;
    const day = point.t.slice(0, 10);
    const current = days.get(day);
    if (!current || (current.kind === point.kind && point.t > current.t)
      || (current.kind === 'modeled' && point.kind === 'sampled')) days.set(day, point);
  }
  return days;
}

function cellStyle(gap: number): { tone: string; style: string } {
  const distance = Math.min(1, Math.abs(inBps(gap)) / LIMIT);
  const tone = gap < 0 ? 'discount' : gap > 0 ? 'premium' : 'near';
  return { tone, style: `--heat-strength:${Math.round(12 + 79 * distance)}%` };
}

export function heatmap(tokens: TokenSnapshot[], history: Map<string, HistoryFile>, generatedAt: string): HTMLElement {
  const end = Date.parse(`${generatedAt.slice(0, 10)}T00:00:00Z`);
  const pairs = tokens.map((token) => dailyPairs(history.get(token.symbol)));
  const dates = Array.from({ length: DAYS }, (_, i) => new Date(end - (DAYS - 1 - i) * DAY));
  const allDays = dates.map((d) => d.toISOString().slice(0, 10));
  const start = allDays.findIndex((day) => pairs.some((row) => row.has(day)));
  const hasPairs = start >= 0;
  const days = hasPairs ? allDays.slice(start) : [];
  const columns = days.length;
  const dayLabel = `${columns} UTC ${columns === 1 ? 'day' : 'days'}`;
  const columnHeads = dates.slice(start).map((d, i) => {
    const label = monthDay.format(d);
    const showLabel = i === columns - 1 || (i % 5 === 0 && columns - 1 - i >= 4);
    return el('th', { scope: 'col', 'aria-label': days[i] }, showLabel ? el('span', {}, label) : null);
  });
  const buttons = new Map<number, HTMLButtonElement>();
  const rows = tokens.map((token, row) => el('tr', { 'data-symbol': token.symbol },
    el('th', { scope: 'row' }, el('a', { href: `./token.html?t=${sym(token.symbol)}` }, tokenLogo(token), token.symbol)),
    ...days.map((day, col) => {
      const point = pairs[row].get(day);
      if (!point || point.discountPct === null) return el('td', { class: 'heat-missing' });
      const { tone, style } = cellStyle(point.discountPct);
      const button = el('button', { type: 'button', tabindex: buttons.size ? '-1' : '0',
        class: `heat-cell ${tone} ${point.kind}`, style, 'data-gap': String(point.discountPct) }) as HTMLButtonElement;
      const coordinates = row * columns + col;
      buttons.set(coordinates, button);
      inspectPoint(button, `${token.symbol} · ${day}`, historyReadout(point));
      button.addEventListener('focus', () => {
        for (const entry of buttons.values()) entry.tabIndex = entry === button ? 0 : -1;
      });
      button.addEventListener('keydown', (event) => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1
          : event.key === 'ArrowDown' ? columns : event.key === 'ArrowUp' ? -columns : 0;
        if (!step) return;
        event.preventDefault();
        const max = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? (row + 1) * columns : tokens.length * columns;
        const min = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? row * columns : 0;
        for (let next = coordinates + step; next >= min && next < max; next += step) {
          const target = buttons.get(next);
          if (target) { target.focus(); break; }
        }
      });
      return el('td', {}, button);
    })));
  const legend = el('div', { class: 'heat-legend' },
    el('div', { class: 'heat-scale', 'aria-label': 'Deviation color scale in basis points' },
      el('span', {}, `≤ ${bps(-LIMIT / 100, 0)}`),
      el('i', { class: 'heat-ramp', 'aria-hidden': 'true' }),
      el('span', {}, `≥ ${bps(LIMIT / 100, 0)} bps`)),
    el('span', {}, el('i', { class: 'heat-swatch modeled' }), 'Modeled fair rate'),
    el('span', {}, el('i', { class: 'heat-swatch heat-missing' }), 'Missing pair'));
  const scroll = el('div', { class: 'heat-scroll', tabindex: '0', role: 'region', 'aria-label': `Deviation heatmap · ${dayLabel}` },
    el('table', { 'aria-describedby': 'heat-basis', style: `--heat-columns:${columns}` },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Token'), ...columnHeads)),
      el('tbody', {}, ...rows)));
  const hint = el('p', { class: 'meta', hidden: '' }, `Scroll to see all ${columns} days ↔`);
  if (hasPairs) new ResizeObserver(() => { hint.hidden = scroll.scrollWidth <= scroll.clientWidth; }).observe(scroll);
  return el('section', { class: 'heatmap', 'data-heatmap': '', 'aria-labelledby': 'heat-title' },
    el('div', { class: 'section-heading' }, el('h2', { id: 'heat-title' }, 'Deviation heatmap'),
      hasPairs ? el('span', { class: 'meta' }, dayLabel) : null),
    hasPairs ? el('div', { class: 'heat-panel' },
      legend, hint, scroll,
      el('p', { class: 'meta', id: 'heat-basis' }, 'Each UTC day shows a SOL pool sample or a pool close paired with a modeled fair rate. Use arrow keys to move between observations.'))
      : el('p', { class: 'chart-empty meta' }, 'No matched market and fair rates in this window.'));
}
