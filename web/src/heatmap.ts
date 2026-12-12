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
  const dates = Array.from({ length: DAYS }, (_, i) => new Date(end - (DAYS - 1 - i) * DAY));
  const days = dates.map((d) => d.toISOString().slice(0, 10));
  const pairs = tokens.map((token) => dailyPairs(history.get(token.symbol)));
  const hasPairs = pairs.some((row) => days.some((day) => row.has(day)));
  const columnHeads = dates.map((d, i) => {
    const label = monthDay.format(d);
    return el('th', { scope: 'col', 'aria-label': days[i] }, i % 5 === 0 || i === DAYS - 1 ? el('span', {}, label) : null);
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
      const coordinates = row * DAYS + col;
      buttons.set(coordinates, button);
      inspectPoint(button, `${token.symbol} · ${day}`, historyReadout(point));
      button.addEventListener('focus', () => {
        for (const entry of buttons.values()) entry.tabIndex = entry === button ? 0 : -1;
      });
      button.addEventListener('keydown', (event) => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1
          : event.key === 'ArrowDown' ? DAYS : event.key === 'ArrowUp' ? -DAYS : 0;
        if (!step) return;
        event.preventDefault();
        const min = Math.abs(step) === 1 ? row * DAYS : 0;
        const max = Math.abs(step) === 1 ? min + DAYS : tokens.length * DAYS;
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
  return el('section', { class: 'heatmap', 'data-heatmap': '', 'aria-labelledby': 'heat-title' },
    el('div', { class: 'section-heading' }, el('h2', { id: 'heat-title' }, 'Deviation heatmap'), el('span', { class: 'meta' }, '30 UTC days')),
    hasPairs ? el('div', { class: 'heat-panel' },
      legend,
      el('div', { class: 'heat-scroll', tabindex: '0', role: 'region', 'aria-label': '30-day deviation heatmap' },
        el('table', { 'aria-describedby': 'heat-basis' },
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Token'), ...columnHeads)),
          el('tbody', {}, ...rows))),
      el('p', { class: 'meta', id: 'heat-basis' }, 'SOL pool data only. Each UTC day shows the latest qualifying sample or a pool close paired with a modeled fair rate. Use arrow keys to move between observations.'))
      : el('p', { class: 'chart-empty meta' }, 'No matched market and fair rates in this window.'));
}
