// Shared helpers for all PegLens pages. Reads only ./data/*.json (see docs/data-contract.md).
import { LIVE_PRODUCER, type AttestFile, type DailyArchive, type FindingIndex, type HistoryFile, type LatestFile, type SampleFindingIndex, type TokenMeta, type TokenSnapshot } from '../../src/core/types';
import { MIN_LST_VOLUME_USD } from '../../src/core/compute';

export const CG_URL = 'https://www.coingecko.com/en/api';
export const MIN_RESERVE_USD = 50_000;
export const STALE_AGE_MIN = 90;

const base = (): string => document.body.dataset.data ?? './data/';

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(base() + path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}
export const loadLatest = () => getJson<LatestFile>('latest.json');
export const loadHistory = (symbol: string) => getJson<HistoryFile>(`history/${encodeURIComponent(symbol)}.json`);
export async function loadStableHistory(symbol: string): Promise<HistoryFile> {
  const history = await loadHistory(symbol);
  return { ...history, points: history.points.filter((point) => point.marketSource === 'aggregate') };
}
export const loadAttest = () => getJson<AttestFile>('attest.json').catch(() => ({ version: 1, items: [] }) as AttestFile);
export async function loadArchive(): Promise<string[]> {
  const archive = await getJson<DailyArchive>('archive.json').catch(() => null);
  return archive?.version === 1 && Array.isArray(archive.dates)
    ? archive.dates.filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)) : [];
}
export async function loadReport(path: string | undefined): Promise<{ href: string; text: string } | null> {
  const href = findingHref(path);
  if (!href) return null;
  const r = await fetch(href, { cache: 'no-cache' }).catch(() => null);
  return r?.ok ? { href, text: await r.text() } : null;
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

export function el(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]): HTMLElement {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const k of kids) if (k !== null) n.append(k);
  return n;
}

export function tokenLogo({ symbol, image }: Pick<TokenMeta, 'symbol' | 'image'>): HTMLElement {
  const fallback = el('span', { class: 'token-initials' }, symbol.slice(0, 2).toUpperCase());
  const badge = el('span', { class: 'token-logo', 'aria-hidden': 'true' }, fallback);
  if (!image?.startsWith('https://')) return badge;
  const img = el('img', { alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  img.addEventListener('load', () => { fallback.hidden = true; badge.dataset.imageReady = ''; }, { once: true });
  img.addEventListener('error', () => img.remove(), { once: true });
  img.setAttribute('src', image);
  badge.append(img);
  return badge;
}

export function pct(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
}
export const inBps = (pct: number) => pct * 100;
export function bps(percent: number | null, digits = 2): string {
  if (percent === null || !Number.isFinite(percent)) return 'n/a';
  const magnitude = Math.abs(inBps(percent)).toFixed(digits);
  const sign = Number(magnitude) === 0 ? '' : percent < 0 ? '−' : '+';
  return sign + magnitude;
}
export const deviationTone = (v: number | null) => v === null || v === 0 ? 'flat' : v < 0 ? 'neg' : 'pos';
export function num(v: number | null, digits = 4): string {
  return v === null || !Number.isFinite(v) ? 'n/a' : v.toFixed(digits);
}
export function usd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}
export function ageText(iso: string): { text: string; minutes: number } {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  const text = minutes < 90 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
  return { text, minutes };
}
export const tone = (v: number | null): string => (v === null ? 'flat' : v <= -0.05 ? 'neg' : v >= 0.05 ? 'pos' : 'flat');

/** The pool that actually prices the token: pricingVenue when present, else the largest pool. */
export const pricingPool = (t: TokenSnapshot) => t.pricingVenue ?? t.topVenues[0] ?? null;

export function thin(t: TokenSnapshot): boolean {
  const top = pricingPool(t);
  return !top || top.reserveUsd === null || top.reserveUsd < MIN_RESERVE_USD;
}

export function attribution(): HTMLElement {
  const logo = new URL('../coingecko-symbol.png', new URL(base(), document.baseURI));
  return el('a', { href: CG_URL, class: 'attr attribution', target: '_blank', rel: 'noopener' },
    el('img', { src: logo.href, alt: '', width: '16', height: '16' }), 'Data powered by CoinGecko API');
}

/** Copy text to the clipboard; falls back to execCommand when the async API is unavailable. */
export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall through */ }
  const ta = el('textarea', { style: 'position:fixed;opacity:0' }) as HTMLTextAreaElement;
  ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
}
export function copyButton(label: string, getText: () => string | null | Promise<string | null>): HTMLButtonElement {
  const b = el('button', { type: 'button', class: 'btn' }, label) as HTMLButtonElement;
  b.addEventListener('click', async () => {
    const content = await getText();
    if (content !== null) await copyText(content);
    b.textContent = content === null ? 'Report unavailable' : 'Copied!';
    b.classList.toggle('done', content !== null);
    setTimeout(() => { b.textContent = label; b.classList.remove('done'); }, 1600);
  });
  return b;
}
/** Mark snapshots older than STALE_AGE_MIN. */
export function staleAge(iso: string): HTMLElement | null {
  return ageText(iso).minutes > STALE_AGE_MIN ? el('span', { class: 'status', title: `Snapshot older than ${STALE_AGE_MIN} min` }, 'Stale snapshot') : null;
}
export const sym = (s: string) => encodeURIComponent(s);

export function snapshotMeta(latest: LatestFile): HTMLElement {
  return el('div', { class: 'snapshot-meta' },
    utcTime(latest.generatedAt),
    staleAge(latest.generatedAt));
}

export const timestamp = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
export const utcTime = (iso: string) => el('time', { datetime: iso }, timestamp(iso));

export function pageHeading(title: string, subtitle: string, aside: HTMLElement | null = null): HTMLElement {
  return el('div', { class: 'page-heading' },
    el('div', {}, el('h1', {}, title), el('p', { class: 'lede' }, subtitle)), aside);
}

export function nav(active: string): void {
  const items = [
    ['board', './index.html', 'Board'], ['stables', './stables.html', 'Stablecoins'],
    ['reports', './reports.html', 'Reports'], ['method', './method.html', 'Method'],
  ];
  const n = $('#nav');
  if (!n) return;
  n.append(el('a', { href: './index.html', class: 'brand' }, el('span', { class: 'mark' }), 'PegLens'));
  const links = el('nav', { class: 'links', 'aria-label': 'Primary' });
  for (const [k, h, l] of items) links.append(el('a', { href: h, ...(k === active ? { 'aria-current': 'page' } : {}) }, l));
  const label = el('span');
  const btn = el('button', { class: 'theme', type: 'button' }, el('span', { class: 'theme-icon', 'aria-hidden': 'true' }), label);
  const update = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'Dark' : 'Light';
    label.textContent = next;
    btn.setAttribute('aria-label', `Switch to ${next.toLowerCase()} theme`);
  };
  update();
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('peglens-theme', next); } catch { /* Theme switching still works without storage. */ }
    update();
    document.dispatchEvent(new Event('themechange'));
  });
  n.append(el('div', { class: 'nav-actions' }, links, btn));
}

export function footer(latest: LatestFile | null): void {
  const f = $('#foot');
  if (!f) return;
  f.replaceChildren(el('div', { class: 'sources' }, attribution(), el('span', {}, 'On-chain data: Solana mainnet'),
    el('a', { class: 'attr', href: 'https://github.com/Saylool/peglens', target: '_blank', rel: 'noopener' }, 'GitHub')));
  if (latest) {
    const a = ageText(latest.generatedAt);
    f.append(el('span', {}, `Snapshot ${latest.generatedAt.replace('T', ' ').slice(0, 16)} UTC (${a.text}) · epoch ${latest.currentEpoch}`));
  }
}

export function showError(msg: string): void {
  const m = $('main') ?? document.body;
  m.prepend(el('p', { class: 'error', role: 'alert' }, msg));
}

export function snapshotUnavailable(): null {
  $('#app').replaceChildren(el('p', { class: 'error', role: 'alert' },
    'Snapshot unavailable. Reload the page to try again.'));
  return null;
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function sampleBanner(d: LatestFile | null): HTMLElement | null {
  return d?.sample ? el('p', { class: 'sample-banner', role: 'note' }, el('b', {}, 'Sample data. '), d.sampleNote ?? 'These numbers are illustrative, not live market prices.') : null;
}

export const methodLabel = (m: string | null): string =>
  m === 'pool-sol-quote' ? 'pool LST/SOL quote' : m === 'usd-ratio' ? 'LST/wSOL USD ratio'
    : m === 'aggregate-usd-ratio' ? 'aggregate LST/SOL USD ratio' : m === 'aggregate-usd' ? 'CoinGecko aggregate USD' : m === 'usd' ? 'USD price' : 'n/a';

export const isUsdRatio = (m: TokenSnapshot['marketMethod']): boolean => m === 'usd-ratio' || m === 'aggregate-usd-ratio';

export function footnote(id: string, marker: string, label: string): HTMLElement {
  return el('sup', { class: 'footnote' }, el('a', { href: '#' + id, 'aria-label': label, title: label }, marker));
}

export function scrollTable(table: HTMLElement, label: string): HTMLElement {
  return el('div', { class: 'scroll', role: 'region', 'aria-label': label, tabindex: '0' }, table);
}

export function tableHead(...labels: string[]): HTMLElement {
  return el('thead', {}, el('tr', {}, ...labels.map((label) => el('th', { scope: 'col' }, label))));
}

/** An absent or empty findings index hides the findings section. */
export async function loadFindings() {
  const index = await getJson<FindingIndex | SampleFindingIndex>('findings/index.json').catch(() => null);
  if (index?.version !== 1 || !Array.isArray(index.items)) return [];
  const sample = index.producer === 'peglens-dev-sample/v1' && index.sample === true;
  if (!sample && index.producer !== LIVE_PRODUCER) return [];
  return [...index.items].sort((a, b) => b.window.to.localeCompare(a.window.to)).map((item) => {
    const { basis, gapPct, window } = item;
    const lowVolume = item.date === '2026-12-12' && item.symbol === 'bbSOL'
      && basis.pool === '87pbGHxigtjdMovzkAAFEe8XFVTETjDomoEFfpSFd2yD';
    const qualifies = !lowVolume && (basis.volume24hUsdMin ?? 0) >= MIN_LST_VOLUME_USD;
    const summary = [
      item.verdict.replace(/-/g, ' '),
      `gap ${bps(gapPct.first)} to ${bps(gapPct.last)} bps`,
      `${item.samples} ${sample ? 'sample observations' : 'live samples'} over ${window.hours.toFixed(1)} h`,
      `basis: direct SOL pool quotes${basis.dex ? ` (last venue: ${basis.dex})` : ''}`,
      `reserve ${usd(basis.reserveUsdMin)} min, ${usd(basis.reserveUsdLast)} last`,
    ].join(' · ');
    const frozenSources = new Set([`data/history/${item.date}.json`, `data/report/${item.date}.md`]);
    const inputs = item.inputs.filter(({ path }) => frozenSources.has(path)).flatMap(({ path }) => {
      const href = findingHref(path);
      return href ? [{ label: path, href }] : [];
    });
    // Cached indexes can still carry the previous day's memoSignature.
    const attestations = item.attestations.filter((proof) => proof.explorerUrl.startsWith('https://'));
    const ownDay = attestations.filter((proof) => proof.date === item.date && proof.dailySha256Matches);
    const primary = ownDay.find((proof) => proof.signature === item.memoSignature) ?? ownDay[0];
    return {
      date: item.date, symbol: item.symbol, meanGap: gapPct.mean, hours: window.hours, samples: item.samples,
      id: `finding-${item.date}-${item.symbol}`,
      title: item.title, summary, comparison: item.comparison, inputs, sample, lowVolume, qualifies,
      permalink: `./reports.html#${sym(`finding-${item.date}-${item.symbol}`)}`,
      json: sample ? null : findingHref(item.json),
      report: sample ? null : findingHref(item.md),
      attestations: primary ? [primary, ...attestations.filter((proof) => proof !== primary)] : attestations,
      primarySignature: primary?.signature,
    };
  });
}

export function followFragment(): void {
  if (!location.hash) return;
  try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView(); } catch { /* Invalid fragment. */ }
}
/** Resolve a finding link: absolute URLs only when https, otherwise relative to the data folder. */
export function findingHref(v: string | undefined): string | null {
  if (!v) return null;
  if (/^https:\/\//.test(v)) return v;
  if (/^[a-z]+:/i.test(v) || v.startsWith('//')) return null;
  return base() + v.replace(/^\.?\/?(data\/)?/, '');
}

export function chartKey(label: string, type: 'sampled' | 'modeled' | 'uncertainty' | 'market'): HTMLElement {
  return el('span', {}, el('i', { class: `sw ${type}`, 'aria-hidden': 'true' }), label);
}
