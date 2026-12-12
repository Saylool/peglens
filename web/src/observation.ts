import type { HistoryPoint } from '../../src/core/types';
import { bps, el, num, timestamp, usd } from './lib';

export type Readout = ReadonlyArray<readonly [label: string, value: string]>;
type Pixel = { x: number; y: number };

const tooltip = el('div', { class: 'observation-tooltip', 'data-observation-tooltip': '', 'aria-hidden': 'true', hidden: '' });
let anchor: HTMLElement | undefined;
let offset: Pixel | undefined;

function position(): void {
  if (!anchor || tooltip.hidden) return;
  const rect = anchor.getBoundingClientRect();
  const x = rect.left + (offset?.x ?? rect.width / 2);
  const y = rect.top + (offset?.y ?? rect.height / 2);
  const { innerWidth: width, innerHeight: height } = window;
  if (x < 0 || y < 0 || x > width || y > height) {
    tooltip.style.visibility = 'hidden';
    return;
  }
  tooltip.style.visibility = '';
  const left = Math.max(8, Math.min(width - tooltip.offsetWidth - 8, x - tooltip.offsetWidth / 2));
  const top = y - tooltip.offsetHeight - 13 >= 8 ? y - tooltip.offsetHeight - 13 : Math.min(y + 13, height - tooltip.offsetHeight - 8);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${Math.max(8, top)}px`;
}
window.addEventListener('scroll', position, { passive: true, capture: true });
window.addEventListener('resize', position);

export function showReadout(target: HTMLElement, title: string, rows: Readout, point?: Pixel): void {
  anchor = target;
  offset = point;
  tooltip.replaceChildren(el('strong', {}, title),
    el('dl', {}, ...rows.map(([key, value]) => el('div', {}, el('dt', {}, key), el('dd', {}, value)))));
  if (!tooltip.isConnected) document.body.append(tooltip);
  tooltip.hidden = false;
  position();
}

export function hideReadout(target: HTMLElement): void {
  if (anchor !== target) return;
  tooltip.hidden = true;
  anchor = undefined;
}

export const describeReadout = (title: string, rows: Readout) => [title, ...rows.map(([key, value]) => `${key} ${value}`)].join('. ');

export function inspectPoint(target: HTMLElement, title: string, rows: Readout): void {
  target.setAttribute('aria-label', describeReadout(title, rows));
  const show = () => showReadout(target, title, rows);
  target.addEventListener('pointerenter', show);
  target.addEventListener('pointerleave', () => { if (!target.matches(':focus')) hideReadout(target); });
  target.addEventListener('focus', show);
  target.addEventListener('blur', () => hideReadout(target));
  target.addEventListener('click', show);
  target.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideReadout(target);
  });
}

export function historyReadout(point: HistoryPoint, stable = false): Readout {
  const rate = (v: number | null) => v === null ? 'Unavailable' : stable ? `$${num(v, 6)}` : `${num(v, 6)} SOL`;
  const source = point.marketSource === 'onchain-pool' ? 'CoinGecko on-chain pool'
    : point.marketSource === 'usd-ratio' ? 'CoinGecko on-chain USD ratio'
    : point.marketSource === 'aggregate' ? 'CoinGecko aggregate' : 'Unavailable';
  const kind = point.kind === 'modeled' ? 'Modeled fair rate + daily close'
    : point.kind === 'market' ? 'Daily market close' : 'Snapshot observation';
  return [
    ['Time', timestamp(point.t)],
    ['Fair rate', rate(point.fairRate)],
    ['Market rate', rate(point.marketRate)],
    ['Deviation', point.discountPct === null ? 'Unavailable' : `${bps(point.discountPct)} bps`],
    ['Pool reserve', point.reserveUsd == null ? 'Unavailable' : usd(point.reserveUsd)],
    ['Basis', `${kind} · ${source}`],
    ...(point.errorBandPct == null ? [] : [['Fair-rate band', `±${bps(point.errorBandPct).replace('+', '')} bps`] as const]),
  ];
}
