// Repeatable finding from live snapshots. Usage: npm run finding [-- <symbol>] [-- --near 0.1]
// Reads data/history/<symbol>.json (live sampled points only) + data/latest.json + daily files + attest.json,
// publishes a revision of the finding JSON and Markdown through index.json. With no symbol it picks the liquid LST with the most
// usable samples (ties: largest mean |gap|). Refuses SAMPLE or unsigned data.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareLstDiscounts, FINDING_WINDOW_MS, isFindingSample, isSplPeer, MIN_LST_VOLUME_USD, MIN_RESERVE_USD, pricingVenue, rankLstQuotes } from '../src/core/compute';
import { LIVE_PRODUCER, type AttestFile, type FindingFile, type FindingIndex, type FindingIndexItem, type HistoryFile, type HistoryPoint, type LatestFile } from '../src/core/types';
import { isLiveJson, isSampleJson, readJson } from './snapshot';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NEAR_FAIR_PCT = 0.1;

export class FindingError extends Error {}

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const fmt = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(2)}%`;
const meanGap = (points: { discountPct: number }[]) =>
  points.reduce((sum, point) => sum + point.discountPct, 0) / points.length;

function readLive<T>(path: string, what: string): T {
  if (!existsSync(path)) throw new FindingError(`${what} not found: ${path}`);
  const j = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (isSampleJson(j)) throw new FindingError(`${what} is SAMPLE data (sample: true); a finding needs live snapshots`);
  if (!isLiveJson(j)) throw new FindingError(`${what} is not a signed live snapshot (no producer ${LIVE_PRODUCER})`);
  return j as T;
}

/** Distinct liquid SOL pool samples within the trailing 24 hours of the latest snapshot. */
export function usableSamples(h: HistoryFile, snapshotAt: string) {
  const end = Date.parse(snapshotAt);
  const points = h.points.filter(isFindingSample)
    .filter((point) => {
      const time = Date.parse(point.t);
      return time >= end - FINDING_WINDOW_MS && time <= end;
    });
  return [...new Map(points.map((point) => [Date.parse(point.t), point])).entries()]
    .sort(([a], [b]) => a - b).map(([, point]) => point);
}

export interface FindingOpts { root?: string; symbol?: string; nearFairPct?: number; now?: Date; }

export function buildFinding(opts: FindingOpts = {}): { finding: FindingFile; markdown: string } {
  const root = opts.root ?? ROOT;
  const data = resolve(root, 'data');
  const near = opts.nearFairPct ?? NEAR_FAIR_PCT;
  if (!Number.isFinite(near) || near <= 0) throw new FindingError('near-fair threshold must be a positive percent');
  const latestPath = resolve(data, 'latest.json');
  const latest = readLive<LatestFile>(latestPath, 'data/latest.json');
  const lsts = latest.tokens.filter((t) => t.kind === 'lst');
  const histories = lsts.map((t) => {
    const path = resolve(data, 'history', `${t.symbol}.json`);
    if (!existsSync(path)) return null;
    const h = readLive<HistoryFile>(path, `data/history/${t.symbol}.json`);
    const s = usableSamples(h, latest.generatedAt);
    return { t, path, s, meanAbs: s.reduce((a, p) => a + Math.abs(p.discountPct), 0) / Math.max(1, s.length) };
  }).filter((c): c is NonNullable<typeof c> => c !== null);
  const candidates = opts.symbol ? histories.filter(({ t }) => t.symbol.toLowerCase() === opts.symbol!.toLowerCase()) : histories;
  if (opts.symbol && candidates.length === 0) throw new FindingError(`no LST history for ${opts.symbol}`);
  const ok = candidates.filter((c) => c.s.length >= 2).sort((a, b) => b.s.length - a.s.length || b.meanAbs - a.meanAbs);
  if (ok.length === 0) throw new FindingError(`need >= 2 live sampled points in the last 24 h from SOL pools with >= $${MIN_RESERVE_USD.toLocaleString('en-US')} reserve and >= $${MIN_LST_VOLUME_USD.toLocaleString('en-US')} in 24 h volume for ${opts.symbol ?? 'any LST'}; run npm run snapshot again later`);
  const { t, path: histPath, s } = ok[0];

  const gaps = s.map((p) => p.discountPct);
  const first = s[0], last = s[s.length - 1];
  const hours = (Date.parse(last.t) - Date.parse(first.t)) / 3_600_000;
  const mean = meanGap(s);
  const verdict: FindingFile['verdict'] = gaps.every((g) => Math.abs(g) < near) ? 'near-fair-value' : mean < 0 ? 'discount' : 'premium';
  const pv = last.t === latest.generatedAt && !t.stale ? pricingVenue(t) : null;

  // Inputs: history, latest, every daily file and frozen report covering the window.
  const days = [...new Set(s.map((p) => p.t.slice(0, 10)))];
  const inputs = [histPath, latestPath];
  for (const d of days) {
    const daily = resolve(data, 'history', `${d}.json`);
    if (existsSync(daily)) inputs.push(daily);
    const frozen = resolve(data, 'report', `${d}.md`);
    if (existsSync(frozen)) inputs.push(frozen);
  }
  const peers = histories.filter(({ t: peer }) => peer.symbol !== t.symbol && isSplPeer(peer.symbol))
    .map(({ t: peer, path, s: points }) => ({ symbol: peer.symbol, path, byTime: new Map(points.map((point) => [point.t, point])) }))
    .filter(({ byTime }) => s.filter((point) => byTime.has(point.t)).length >= 3);
  const paired = s.filter((point) => peers.every(({ byTime }) => byTime.has(point.t)));
  const peerComparison = paired.length >= 3
    ? compareLstDiscounts({ symbol: t.symbol, discountPct: meanGap(paired) }, peers.map(({ symbol, byTime }) =>
      ({ symbol, discountPct: meanGap(paired.map((point) => byTime.get(point.t)!)) }))) : null;
  const { ranked } = rankLstQuotes(latest.tokens);
  const endSnapshotComparison = !peerComparison && last.t === latest.generatedAt
    ? compareLstDiscounts(ranked.find((row) => row.symbol === t.symbol),
      ranked.filter((row) => row.symbol !== t.symbol && isSplPeer(row.symbol))) : null;
  const comparison = peerComparison
    ? `On ${paired.length} shared snapshot times in this window (mean discounts): ${peerComparison.focus} ${peerComparison.peers}`
    : endSnapshotComparison ? `At the final snapshot only: ${endSnapshotComparison.focus} ${endSnapshotComparison.peers}` : null;
  if (peerComparison) inputs.push(...peers.map(({ path }) => path));
  const window = `${first.t.slice(0, 16)}Z to ${last.t.slice(0, 16)}Z (${hours.toFixed(1)} h, ${s.length} snapshots)`;
  const headline = verdict === 'near-fair-value'
    ? `${t.symbol} was observed near its on-chain fair value: every sampled gap within ±${near.toFixed(2)}% over ${window}.`
    : `${t.symbol} averaged ${fmt(mean)} versus its on-chain fair value over ${window}.`;
  const finding: FindingFile = {
    version: 1, producer: LIVE_PRODUCER, generatedAt: (opts.now ?? new Date()).toISOString(), symbol: t.symbol, mint: t.mint,
    verdict, nearFairPct: near, samples: s.length,
    window: { from: first.t, to: last.t, hours: r4(hours) },
    gapPct: { first: first.discountPct, last: last.discountPct, changePp: r4(last.discountPct - first.discountPct), mean: r4(mean), min: Math.min(...gaps), max: Math.max(...gaps) },
    basis: { marketSource: 'onchain-pool', pool: pv?.poolAddress ?? null, dex: pv?.dex ?? null, reserveUsdMin: Math.min(...s.map((p) => p.reserveUsd)), reserveUsdLast: last.reserveUsd,
      volume24hUsdMin: Math.min(...s.map((p) => p.volume24hUsd)) },
    fairRate: { first: first.fairRate, last: last.fairRate },
    marketRate: { first: first.marketRate, last: last.marketRate },
    points: s.map(({ t, fairRate, marketRate, discountPct, reserveUsd, volume24hUsd }) => ({ t, fairRate, marketRate, discountPct, reserveUsd, volume24hUsd })),
    inputs: inputs.map((p) => ({ path: p.slice(root.length + 1), sha256: sha(p) })),
    attestations: [],
    headline,
    ...(comparison ? { comparison } : {}),
  };
  addAttestations(root, finding);
  return { finding, markdown: findingMarkdown(finding) };
}

function addAttestations(root: string, finding: FindingFile): void {
  const index = readJson<AttestFile>(resolve(root, 'data/attest.json'));
  if (!index) return;
  const days = new Set(finding.points.map((point) => point.t.slice(0, 10)));
  finding.attestations = [...new Map(index.items.filter((item) => days.has(item.date))
    .flatMap((item) => {
      const dailyHash = finding.inputs.find((input) => input.path === `data/history/${item.date}.json`)?.sha256;
      return [item, ...(item.previous ?? [])].map(({ signature, explorerUrl }) => [signature, {
        date: item.date, signature, explorerUrl, dailySha256Matches: dailyHash === item.sha256,
      }] as const);
    })).values()];
}

function findingMarkdown(finding: FindingFile): string {
  const { attestations, basis, headline, nearFairPct } = finding;
  return [
    `# ${headline}`, '',
    `- Gap = market LST/SOL price of a Solana pool / on-chain stake-pool rate - 1. First ${fmt(finding.gapPct.first)}, last ${fmt(finding.gapPct.last)}, change ${finding.gapPct.changePp > 0 ? '+' : ''}${finding.gapPct.changePp.toFixed(2)} pp, range ${fmt(finding.gapPct.min)} to ${fmt(finding.gapPct.max)}.`,
    `- Pricing basis: direct SOL pool quotes. Reserve was $${Math.round(basis.reserveUsdLast).toLocaleString('en-US')} at the last observation (minimum $${Math.round(basis.reserveUsdMin).toLocaleString('en-US')}).${basis.pool ? ` Last observation venue: ${basis.dex}, pool ${basis.pool}.` : ''}`,
    ...(basis.volume24hUsdMin === undefined ? [] : [`- Minimum reported 24 h pool volume across these observations: $${Math.round(basis.volume24hUsdMin).toLocaleString('en-US')}.`]),
    `- Fair rate ${finding.fairRate.first} -> ${finding.fairRate.last} SOL; market ${finding.marketRate.first} -> ${finding.marketRate.last} SOL.`,
    `- Verdict rule: "near fair value" when every |gap| < ${nearFairPct}% (otherwise the sign of the mean gap).`,
    ...(finding.comparison ? [`- ${finding.comparison}`] : []),
    '', `Each gap recomputes from the ${finding.samples} points stored in the JSON (marketRate / fairRate - 1); daily files and frozen reports below are immutable.`, '', '## Inputs (sha256 at finding time; history/latest change on later runs)', ...finding.inputs.map((i) => `- \`${i.path}\` sha256 \`${i.sha256}\``),
    '', '## Devnet attestation',
    ...(attestations.length ? attestations.map((a) => `- ${a.date}: ${a.explorerUrl} (daily file hash ${a.dailySha256Matches ? 'matches' : 'DOES NOT match'})`) : ['- none yet for these dates']),
    '', 'Data by CoinGecko API (https://www.coingecko.com/en/api). Fair value read from Solana mainnet.', '',
  ].join('\n');
}

/** Recompute every gap from the finding's own points (market / fair - 1); returns the points that disagree. */
export function recheckFinding(f: FindingFile): string[] {
  return f.points.filter((p) => Math.abs(r4((p.marketRate / p.fairRate - 1) * 100) - p.discountPct) > 1e-4).map((p) => p.t);
}

function put(path: string, content: string): void {
  writeFileSync(`${path}.${process.pid}.tmp`, content);
  renameSync(`${path}.${process.pid}.tmp`, path);
}

/** Write immutable revision files before exposing their pair through the index. */
function writeRevision(root: string, f: FindingFile): FindingIndexItem {
  const date = f.window.to.slice(0, 10);
  const json = JSON.stringify(f, null, 1) + '\n';
  const md = findingMarkdown(f);
  const revision = createHash('sha256').update(json).update(md).digest('hex');
  const name = `findings/${revision}/${date}-${f.symbol}`;
  const base = resolve(root, 'data', name);
  mkdirSync(dirname(base), { recursive: true });
  if (!existsSync(`${base}.json`)) put(`${base}.json`, json);
  if (!existsSync(`${base}.md`)) put(`${base}.md`, md);
  return {
    date, symbol: f.symbol, title: f.headline, json: `${name}.json`, md: `${name}.md`,
    memoSignature: f.attestations.find((a) => a.date === date && a.dailySha256Matches)?.signature ?? null,
    generatedAt: f.generatedAt, verdict: f.verdict, samples: f.samples, window: f.window, gapPct: f.gapPct,
    basis: f.basis, inputs: f.inputs, attestations: f.attestations, headline: f.headline,
    ...(f.comparison ? { comparison: f.comparison } : {}),
  };
}

function readFindingItems(root: string): FindingIndexItem[] {
  const path = resolve(root, 'data/findings/index.json');
  const prev = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as FindingIndex : null;
  return prev && isLiveJson(prev) && Array.isArray(prev.items) ? prev.items : [];
}

function writeIndex(root: string, items: FindingIndexItem[]): string {
  const path = resolve(root, 'data/findings/index.json');
  items.sort((a, b) => b.window.to.localeCompare(a.window.to) || a.symbol.localeCompare(b.symbol));
  const idx: FindingIndex = { version: 1, producer: LIVE_PRODUCER, items };
  put(path, JSON.stringify(idx, null, 1) + '\n');
  return path;
}

/** Repair legacy entries from their detailed JSON, preserving the original points and input hashes. */
function repairLegacy(root: string, item: FindingIndexItem): FindingIndexItem {
  if (!/^findings\/\d{4}-\d{2}-\d{2}-[A-Za-z0-9]+\.json$/.test(item.json)) return item;
  const finding = readLive<FindingFile>(resolve(root, 'data', item.json), item.json);
  addAttestations(root, finding);
  return writeRevision(root, finding);
}

export function repairFindingIndex(root: string): number {
  const old = readFindingItems(root);
  const items = old.map((item) => repairLegacy(root, item));
  const revised = items.filter((item, i) => item !== old[i]).length;
  if (revised) writeIndex(root, items);
  return revised;
}

export function writeFinding(opts: FindingOpts = {}): { jsonPath: string; mdPath: string; indexPath: string; finding: FindingFile } {
  const root = opts.root ?? ROOT;
  const { finding } = buildFinding(opts);
  const item = writeRevision(root, finding);
  const remaining = readFindingItems(root).filter((x) => x.date !== item.date || x.symbol !== item.symbol)
    .map((x) => repairLegacy(root, x));
  const indexPath = writeIndex(root, [item, ...remaining]);
  return { jsonPath: resolve(root, 'data', item.json), mdPath: resolve(root, 'data', item.md), indexPath, finding };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ni = args.indexOf('--near');
  const ri = args.indexOf('--root');
  const root = ri < 0 ? ROOT : resolve(args[ri + 1] ?? '.');
  const nearFairPct = ni >= 0 ? Number(args[ni + 1]) : undefined;
  const symbol = args.find((a, i) => !a.startsWith('--') && (ni < 0 || i !== ni + 1) && (ri < 0 || i !== ri + 1));
  try {
    if (args.includes('--repair-index')) {
      console.log(`[finding] repaired ${repairFindingIndex(root)} archived finding(s)`);
    } else {
      const w = writeFinding({ root, symbol, nearFairPct });
      console.log(`[finding] ${w.finding.headline}\n[finding] wrote ${w.jsonPath.slice(root.length + 1)} and .md`);
    }
  } catch (e) {
    console.error(`[finding] ${(e as Error).message}`);
    process.exit(e instanceof FindingError ? 2 : 1);
  }
}
