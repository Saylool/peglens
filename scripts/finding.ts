// Repeatable finding from live snapshots. Usage: npm run finding [-- <symbol>] [-- --near 0.1]
// Reads data/history/<symbol>.json (live sampled points only) + data/latest.json + daily files + attest.json,
// writes data/findings/<date>-<symbol>.json and .md. With no symbol it picks the liquid LST with the most
// usable samples (ties: largest mean |gap|). Refuses SAMPLE or unsigned data.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_RESERVE_USD, type HistoryFileV11, type HistoryPointV11, type LatestFileV11 } from '../src/core/compute';
import type { AttestFile } from '../src/core/types';
import { isLiveJson, isSampleJson, LIVE_PRODUCER } from './snapshot';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NEAR_FAIR_PCT = 0.1;

export interface FindingFile {
  version: 1; producer: typeof LIVE_PRODUCER; generatedAt: string; symbol: string; mint: string;
  verdict: 'discount' | 'premium' | 'near-fair-value'; nearFairPct: number; samples: number;
  window: { from: string; to: string; hours: number };
  gapPct: { first: number; last: number; changePp: number; mean: number; min: number; max: number };
  basis: { marketSource: 'onchain-pool'; pool: string | null; dex: string | null; reserveUsdMin: number; reserveUsdLast: number };
  fairRate: { first: number; last: number }; marketRate: { first: number; last: number };
  points: Array<{ t: string; fairRate: number; marketRate: number; discountPct: number; reserveUsd: number }>; // the exact samples used
  inputs: Array<{ path: string; sha256: string }>;
  attestations: Array<{ date: string; signature: string; explorerUrl: string; dailySha256Matches: boolean }>;
  headline: string;
}

export class FindingError extends Error {}

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const fmt = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(2)}%`;

function readLive<T>(path: string, what: string): T {
  if (!existsSync(path)) throw new FindingError(`${what} not found: ${path}`);
  const j = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (isSampleJson(j)) throw new FindingError(`${what} is SAMPLE data (sample: true); a finding needs live snapshots`);
  if (!isLiveJson(j)) throw new FindingError(`${what} is not a signed live snapshot (no producer ${LIVE_PRODUCER})`);
  return j as T;
}

/** Sampled live points with an on-chain pool quote of a liquid pool and both rates present. */
export function usableSamples(h: HistoryFileV11, minReserve = MIN_RESERVE_USD): HistoryPointV11[] {
  return h.points
    .filter((p) => p.kind === 'sampled' && p.marketSource === 'onchain-pool' && p.fairRate !== null && p.marketRate !== null && p.discountPct !== null && (p.reserveUsd ?? 0) >= minReserve)
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}

export interface FindingOpts { root?: string; symbol?: string; nearFairPct?: number; now?: Date; }

export function buildFinding(opts: FindingOpts = {}): { finding: FindingFile; markdown: string } {
  const root = opts.root ?? ROOT;
  const data = resolve(root, 'data');
  const near = opts.nearFairPct ?? NEAR_FAIR_PCT;
  const latestPath = resolve(data, 'latest.json');
  const latest = readLive<LatestFileV11>(latestPath, 'data/latest.json');
  const lsts = latest.tokens.filter((t) => t.kind === 'lst');
  const candidates = (opts.symbol ? lsts.filter((t) => t.symbol.toLowerCase() === opts.symbol!.toLowerCase()) : lsts).map((t) => {
    const path = resolve(data, 'history', `${t.symbol}.json`);
    if (!existsSync(path)) return null;
    const h = readLive<HistoryFileV11>(path, `data/history/${t.symbol}.json`);
    const s = usableSamples(h);
    return { t, path, s, meanAbs: s.reduce((a, p) => a + Math.abs(p.discountPct as number), 0) / Math.max(1, s.length) };
  }).filter((c): c is NonNullable<typeof c> => c !== null);
  if (opts.symbol && candidates.length === 0) throw new FindingError(`no LST history for ${opts.symbol}`);
  const ok = candidates.filter((c) => c.s.length >= 2).sort((a, b) => b.s.length - a.s.length || b.meanAbs - a.meanAbs);
  if (ok.length === 0) throw new FindingError(`need >= 2 live sampled points from a liquid pool (reserve >= $${MIN_RESERVE_USD.toLocaleString('en-US')}) for ${opts.symbol ?? 'any LST'}; run npm run snapshot again later`);
  const { t, path: histPath, s } = ok[0];

  const gaps = s.map((p) => p.discountPct as number);
  const first = s[0], last = s[s.length - 1];
  const hours = (Date.parse(last.t) - Date.parse(first.t)) / 3_600_000;
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const verdict: FindingFile['verdict'] = gaps.every((g) => Math.abs(g) < near) ? 'near-fair-value' : mean < 0 ? 'discount' : 'premium';
  const pv = (t as { pricingVenue?: { poolAddress: string; dex: string } | null }).pricingVenue ?? null;

  // Inputs: history, latest, every daily file and frozen report covering the window.
  const days = [...new Set(s.map((p) => p.t.slice(0, 10)))];
  const inputs = [histPath, latestPath];
  for (const d of days) {
    const daily = resolve(data, 'history', `${d}.json`);
    if (existsSync(daily)) inputs.push(daily);
    const frozen = resolve(data, 'report', `${d}.md`);
    if (existsSync(frozen)) inputs.push(frozen);
  }
  const attestPath = resolve(data, 'attest.json');
  const att: AttestFile | null = existsSync(attestPath) ? JSON.parse(readFileSync(attestPath, 'utf8')) : null;
  const attestations = (att?.items ?? []).filter((a) => days.includes(a.date)).map((a) => {
    const daily = resolve(data, 'history', `${a.date}.json`);
    return { date: a.date, signature: a.signature, explorerUrl: a.explorerUrl, dailySha256Matches: existsSync(daily) && sha(daily) === a.sha256 };
  });

  const window = `${first.t.slice(0, 16)}Z to ${last.t.slice(0, 16)}Z (${hours.toFixed(1)} h, ${s.length} snapshots)`;
  const headline = verdict === 'near-fair-value'
    ? `${t.symbol} traded near its on-chain fair value: every gap within ±${near.toFixed(2)}% over ${window}.`
    : `${t.symbol} traded at a ${verdict} to its on-chain fair value: ${fmt(first.discountPct as number)} -> ${fmt(last.discountPct as number)} (mean ${fmt(mean)}) over ${window}.`;
  const finding: FindingFile = {
    version: 1, producer: LIVE_PRODUCER, generatedAt: (opts.now ?? new Date()).toISOString(), symbol: t.symbol, mint: t.mint,
    verdict, nearFairPct: near, samples: s.length,
    window: { from: first.t, to: last.t, hours: r4(hours) },
    gapPct: { first: first.discountPct as number, last: last.discountPct as number, changePp: r4((last.discountPct as number) - (first.discountPct as number)), mean: r4(mean), min: Math.min(...gaps), max: Math.max(...gaps) },
    basis: { marketSource: 'onchain-pool', pool: pv?.poolAddress ?? null, dex: pv?.dex ?? null, reserveUsdMin: Math.min(...s.map((p) => p.reserveUsd as number)), reserveUsdLast: last.reserveUsd as number },
    fairRate: { first: first.fairRate as number, last: last.fairRate as number },
    marketRate: { first: first.marketRate as number, last: last.marketRate as number },
    points: s.map((p) => ({ t: p.t, fairRate: p.fairRate as number, marketRate: p.marketRate as number, discountPct: p.discountPct as number, reserveUsd: p.reserveUsd as number })),
    inputs: inputs.map((p) => ({ path: p.slice(root.length + 1), sha256: sha(p) })),
    attestations,
    headline,
  };
  const md = [
    `# ${headline}`, '',
    `- Gap = market LST/SOL price of a Solana pool / on-chain stake-pool rate - 1. First ${fmt(finding.gapPct.first)}, last ${fmt(finding.gapPct.last)}, change ${finding.gapPct.changePp > 0 ? '+' : ''}${finding.gapPct.changePp.toFixed(2)} pp, range ${fmt(finding.gapPct.min)} to ${fmt(finding.gapPct.max)}.`,
    `- Pricing basis: on-chain ${finding.basis.dex ?? 'SOL'} pool ${finding.basis.pool ?? '(see history)'}; reserve behind the price $${Math.round(finding.basis.reserveUsdLast).toLocaleString('en-US')} at the last snapshot (min $${Math.round(finding.basis.reserveUsdMin).toLocaleString('en-US')}).`,
    `- Fair rate ${finding.fairRate.first} -> ${finding.fairRate.last} SOL; market ${finding.marketRate.first} -> ${finding.marketRate.last} SOL.`,
    `- Verdict rule: "near fair value" when every |gap| < ${near}% (otherwise the sign of the mean gap).`,
    '', `Each gap recomputes from the ${s.length} points stored in the JSON (marketRate / fairRate - 1); daily files and frozen reports below are immutable.`, '', '## Inputs (sha256 at finding time; history/latest change on later runs)', ...finding.inputs.map((i) => `- \`${i.path}\` sha256 \`${i.sha256}\``),
    '', '## Devnet attestation',
    ...(attestations.length ? attestations.map((a) => `- ${a.date}: ${a.explorerUrl} (daily file hash ${a.dailySha256Matches ? 'matches' : 'DOES NOT match'})`) : ['- none yet for these dates']),
    '', 'Data by CoinGecko API (https://www.coingecko.com/en/api). Fair value read from Solana mainnet.', '',
  ].join('\n');
  return { finding, markdown: md };
}

/** Recompute every gap from the finding's own points (market / fair - 1); returns the points that disagree. */
export function recheckFinding(f: FindingFile): string[] {
  return f.points.filter((p) => Math.abs(r4((p.marketRate / p.fairRate - 1) * 100) - p.discountPct) > 1e-4).map((p) => p.t);
}

/** One entry of data/findings/index.json: link fields for the list + the summary fields the UI shows. */
export interface FindingIndexItem {
  date: string; symbol: string; title: string; json: string; md: string; memoSignature: string | null;
  generatedAt: string; verdict: FindingFile['verdict']; samples: number; window: FindingFile['window'];
  gapPct: FindingFile['gapPct']; basis: FindingFile['basis']; inputs: FindingFile['inputs'];
  attestations: FindingFile['attestations']; headline: string;
}
export interface FindingIndex { version: 1; producer: typeof LIVE_PRODUCER; items: FindingIndexItem[]; }

/** Insert or replace the entry for (date, symbol); newest first. Unsigned/sample index files are not merged. */
export function updateFindingIndex(root: string, f: FindingFile): string {
  const path = resolve(root, 'data/findings/index.json');
  const prev = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as FindingIndex) : null;
  const keep = prev && isLiveJson(prev) && Array.isArray(prev.items) ? prev.items : [];
  const date = f.window.to.slice(0, 10);
  const name = `findings/${date}-${f.symbol}`;
  const item: FindingIndexItem = {
    date, symbol: f.symbol, title: f.headline, json: `${name}.json`, md: `${name}.md`,
    memoSignature: f.attestations.find((a) => a.dailySha256Matches)?.signature ?? null,
    generatedAt: f.generatedAt, verdict: f.verdict, samples: f.samples, window: f.window, gapPct: f.gapPct,
    basis: f.basis, inputs: f.inputs, attestations: f.attestations, headline: f.headline,
  };
  const items = [item, ...keep.filter((x) => !(x.date === date && x.symbol === f.symbol))]
    .sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
  const idx: FindingIndex = { version: 1, producer: LIVE_PRODUCER, items };
  writeFileSync(`${path}.tmp`, JSON.stringify(idx, null, 1) + '\n'); renameSync(`${path}.tmp`, path);
  return path;
}

export function writeFinding(opts: FindingOpts = {}): { jsonPath: string; mdPath: string; indexPath: string; finding: FindingFile } {
  const root = opts.root ?? ROOT;
  const { finding, markdown } = buildFinding(opts);
  const base = resolve(root, 'data/findings', `${finding.window.to.slice(0, 10)}-${finding.symbol}`);
  mkdirSync(dirname(base), { recursive: true });
  const put = (p: string, text: string) => { writeFileSync(`${p}.tmp`, text); renameSync(`${p}.tmp`, p); };
  put(`${base}.json`, JSON.stringify(finding, null, 1) + '\n');
  put(`${base}.md`, markdown);
  const indexPath = updateFindingIndex(root, finding);
  return { jsonPath: `${base}.json`, mdPath: `${base}.md`, indexPath, finding };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ni = args.indexOf('--near');
  const nearFairPct = ni >= 0 ? Number(args[ni + 1]) : undefined;
  const symbol = args.find((a, i) => !a.startsWith('--') && (ni < 0 || i !== ni + 1));
  try {
    const w = writeFinding({ symbol, nearFairPct });
    console.log(`[finding] ${w.finding.headline}\n[finding] wrote ${w.jsonPath.slice(ROOT.length + 1)} and .md`);
  } catch (e) {
    console.error(`[finding] ${(e as Error).message}`);
    process.exit(e instanceof FindingError ? 2 : 1);
  }
}
