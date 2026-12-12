// Shared helpers for all PegLens pages. Reads only ./data/*.json (see docs/data-contract.md).
import { LIVE_PRODUCER, type AttestFile, type FindingIndex, type HistoryFile, type LatestFile, type SampleFindingIndex, type TokenSnapshot } from '../../src/core/types';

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
export const loadAttest = () => getJson<AttestFile>('attest.json').catch(() => ({ version: 1, items: [] }) as AttestFile);
export async function loadReport(latest: LatestFile): Promise<{ href: string; text: string } | null> {
  const href = base() + (latest.reports?.daily ?? `report/${latest.generatedAt.slice(0, 10)}.md`);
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

export function pct(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
}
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
  const a = el('a', { href: CG_URL, target: '_blank', rel: 'noopener' }, 'Data by CoinGecko API');
  a.className = 'attr';
  return a;
}

/** Copy text to the clipboard; falls back to execCommand when the async API is unavailable. */
export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall through */ }
  const ta = el('textarea', { style: 'position:fixed;opacity:0' }) as HTMLTextAreaElement;
  ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
}
export function copyButton(label: string, getText: () => string): HTMLButtonElement {
  const b = el('button', { type: 'button', class: 'btn' }, label) as HTMLButtonElement;
  b.addEventListener('click', async () => { await copyText(getText()); b.textContent = 'Copied!'; b.classList.add('done'); setTimeout(() => { b.textContent = label; b.classList.remove('done'); }, 1600); });
  return b;
}
/** Red "stale" tag when the snapshot is older than STALE_AGE_MIN. */
export function staleAge(iso: string): HTMLElement | null {
  return ageText(iso).minutes > STALE_AGE_MIN ? el('span', { class: 'tag stale', title: `Snapshot older than ${STALE_AGE_MIN} min` }, 'stale data') : null;
}
export const sym = (s: string) => encodeURIComponent(s);

export function nav(active: string): void {
  const items: [string, string, string][] = [['board', './index.html', 'Board'], ['stables', './stables.html', 'Stablecoins'], ['method', './method.html', 'Method']];
  const n = $('#nav');
  if (!n) return;
  n.append(el('a', { href: './index.html', class: 'brand' }, el('span', { class: 'mark' }), 'PegLens'));
  const links = el('div', { class: 'links' });
  for (const [k, h, l] of items) links.append(el('a', { href: h, ...(k === active ? { 'aria-current': 'page' } : {}) }, l));
  const btn = el('button', { class: 'theme', type: 'button', title: 'Toggle theme', 'aria-label': 'Toggle light or dark theme' }, '◐');
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('peglens-theme', next);
    document.dispatchEvent(new Event('themechange'));
  });
  links.append(btn);
  n.append(links);
}

export function footer(latest: LatestFile | null): void {
  const f = $('#foot');
  if (!f) return;
  f.append(attribution());
  if (latest) {
    const a = ageText(latest.generatedAt);
    f.append(el('span', {}, `Snapshot ${latest.generatedAt.replace('T', ' ').slice(0, 16)} UTC (${a.text}) · epoch ${latest.currentEpoch}`));
  }
}

export function showError(msg: string): void {
  const m = $('main') ?? document.body;
  m.prepend(el('p', { class: 'error', role: 'alert' }, msg));
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function applyThemeFromUrl(): void {
  const q = new URLSearchParams(location.search).get('theme');
  const saved = localStorage.getItem('peglens-theme');
  const t = q === 'dark' || q === 'light' ? q : saved ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = t;
}

/** Stablecoin tone: beyond +/-0.02% from $1 is colored. */
export const stableTone = (v: number | null): string => (v === null ? 'flat' : v <= -0.02 ? 'neg' : v >= 0.02 ? 'pos' : 'flat');

/** Amber SAMPLE badge, shown only when a data file is flagged `sample: true`. */
export function sampleBadge(d: LatestFile): HTMLElement | null {
  return d?.sample ? el('span', { class: 'tag sample', title: d.sampleNote ?? 'Sample data, not real market prices' }, 'SAMPLE') : null;
}
export function sampleBanner(d: LatestFile | null): HTMLElement | null {
  return d?.sample ? el('p', { class: 'sample-banner', role: 'note' }, el('b', {}, 'SAMPLE DATA. '), d.sampleNote ?? 'These numbers are illustrative, not live market prices.') : null;
}

export const methodLabel = (m: string | null): string =>
  m === 'pool-sol-quote' ? 'pool LST/SOL quote' : m === 'usd-ratio' ? 'LST/wSOL USD ratio'
    : m === 'aggregate-usd-ratio' ? 'aggregate LST/SOL USD ratio' : m === 'usd' ? 'USD price' : 'n/a';

export const isUsdRatio = (m: TokenSnapshot['marketMethod']): boolean => m === 'usd-ratio' || m === 'aggregate-usd-ratio';

/** An absent or empty findings index hides the findings section. */
export async function loadFindings() {
  const index = await getJson<FindingIndex | SampleFindingIndex>('findings/index.json').catch(() => null);
  if (index?.version !== 1 || !Array.isArray(index.items)) return [];
  const sample = index.producer === 'peglens-dev-sample/v1' && index.sample === true;
  if (!sample && index.producer !== LIVE_PRODUCER) return [];
  return index.items.map((item) => {
    const { basis, gapPct, window } = item;
    const summary = [
      item.verdict.replace(/-/g, ' '),
      `gap ${gapPct.first.toFixed(2)}% to ${gapPct.last.toFixed(2)}%`,
      `${item.samples} ${sample ? 'sample observations' : 'live samples'} over ${window.hours.toFixed(1)} h`,
      `basis: Solana pool SOL quote${basis.dex ? ` (${basis.dex})` : ''}`,
      `reserve ${usd(basis.reserveUsdMin)} min, ${usd(basis.reserveUsdLast)} last`,
    ].join(' · ');
    const inputs = item.inputs.flatMap(({ path }) => {
      const href = findingHref(path);
      return href ? [{ label: path, href }] : [];
    });
    const attestation = item.attestations.find((attest) => attest.signature === item.memoSignature && attest.dailySha256Matches);
    return {
      date: item.date, title: item.title, summary, inputs, sample,
      report: sample ? null : findingHref(item.md),
      memo: attestation?.explorerUrl.startsWith('https://') ? attestation.explorerUrl : null,
    };
  });
}
/** Resolve a finding link: absolute URLs only when https, otherwise relative to the data folder. */
export function findingHref(v: string | undefined): string | null {
  if (!v) return null;
  if (/^https:\/\//.test(v)) return v;
  if (/^[a-z]+:/i.test(v) || v.startsWith('//')) return null;
  return base() + v.replace(/^\.?\/?(data\/)?/, '');
}
