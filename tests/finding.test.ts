import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBudget } from '../src/core/budget';
import { createCoinGeckoClient, type FetchFn } from '../src/core/coingecko';
import type { FindingFile, FindingIndex, HistoryFile } from '../src/core/types';
import { decodeFairRate } from '../src/core/fairvalue';
import { TOKENS } from '../src/core/tokens';
import { fixtureReply } from '../data-fixtures/coingecko/routes';
import { coinIdMap, collect, isLiveJson, writeOutputs, type CoinIdsFile } from '../scripts/snapshot';
import { buildFinding, FindingError, recheckFinding, repairFindingIndex, usableSamples, writeFinding } from '../scripts/finding';

const FIX = resolve(__dirname, '../data-fixtures');
const CG = join(FIX, 'coingecko');
const T0 = new Date('2026-12-12T13:27:52.376Z');
const readFixture = (rel: string) => (existsSync(join(CG, rel)) ? JSON.parse(readFileSync(join(CG, rel), 'utf8')) : null);
const fetchFn: FetchFn = async (url) => { const r = fixtureReply(url, readFixture); return { status: r.status, headers: { get: () => null }, json: async () => r.body }; };
const epoch = JSON.parse(readFileSync(join(FIX, 'accounts/epoch-info.json'), 'utf8')).epochInfo;
const fairRates = TOKENS.filter((t) => t.kind === 'lst').map((t) => decodeFairRate(t, Buffer.from(JSON.parse(readFileSync(join(FIX, 'accounts', `${t.symbol}.json`), 'utf8')).dataBase64, 'base64'), epoch.epoch));
const coinIds = coinIdMap(TOKENS, JSON.parse(readFileSync(join(CG, 'coin-ids.json'), 'utf8')) as CoinIdsFile);
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** n live runs, 30 min apart, written exactly like npm run snapshot (signed). */
async function liveRoot(n: number, start = T0) {
  const root = mkdtempSync(join(tmpdir(), 'peglens-finding-'));
  const results = [];
  for (let k = 0; k < n; k++) {
    const now = new Date(start.getTime() + k * 30 * 60_000);
    const cg = createCoinGeckoClient({ plan: 'demo', apiKey: 'test-key-not-real', fetchFn, budget: createBudget({ file: null }), cacheDir: null, now: () => now, sleep: async () => {} });
    const out = await collect({
      cg, tokens: TOKENS, coinIds, fairRates, now, currentEpoch: epoch.epoch,
      timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex + k * 4500, slotsInEpoch: epoch.slotsInEpoch, nowMs: now.getTime() },
      previousHistory: (s) => { const p = join(root, 'data/history', `${s}.json`); const h = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; return isLiveJson(h) ? h : null; },
    });
    results.push(writeOutputs(root, out));
  }
  return { root, results };
}

describe('history coverage and market source labels', () => {
  it('every token keeps daily market observations; sources say on-chain pool vs aggregate', async () => {
    const { root } = await liveRoot(1);
    const h = (s: string) => JSON.parse(readFileSync(join(root, 'data/history', `${s}.json`), 'utf8')) as HistoryFile;
    const msol = h('mSOL');
    expect(msol.points.filter((p) => p.kind === 'modeled')).toHaveLength(0);          // no fair anchor
    expect(msol.points.filter((p) => p.kind === 'market').length).toBeGreaterThanOrEqual(30);
    expect(msol.points.filter((p) => p.kind === 'market').every((p) => p.fairRate === null && p.discountPct === null && p.marketSource === 'onchain-pool')).toBe(true);
    const usdc = h('USDC');
    expect(usdc.points.filter((p) => p.kind === 'market').every((p) => p.marketSource === 'aggregate')).toBe(true);
    expect(usdc.points.at(-1)).toMatchObject({ kind: 'sampled', marketSource: 'aggregate', reserveUsd: null });
    const jito = h('jitoSOL').points.at(-1)!;
    expect(jito).toMatchObject({ kind: 'sampled', marketSource: 'onchain-pool', reserveUsd: 4_200_000 });
    expect(jito.volume24hUsd).toBeGreaterThanOrEqual(10_000);
    expect(h('hSOL').points.at(-1)).toMatchObject({ marketSource: 'usd-ratio', reserveUsd: null });
    // the current, partial UTC day is never a 'market' point
    expect(msol.points.some((p) => p.kind === 'market' && p.t.startsWith('2026-12-12'))).toBe(false);
  });
});

describe('report immutability', () => {
  it('timestamped report per run; frozen daily report written once and bound by the daily file hash', async () => {
    const { root, results } = await liveRoot(2);
    const rep = readdirSync(join(root, 'data/report')).sort();
    expect(rep).toEqual(['2026-12-12.md', '2026-12-12T1327Z.md', '2026-12-12T1357Z.md']);
    expect(results[0].dailyCreated).toBe(true);
    expect(results[1].dailyCreated).toBe(false);
    const daily = JSON.parse(readFileSync(results[0].dailyPath, 'utf8'));
    expect(daily.frozenReport).toEqual({ path: 'report/2026-12-12.md', sha256: sha(join(root, 'data/report/2026-12-12.md')) });
    // the frozen report equals the first run's report, not the second
    expect(readFileSync(join(root, 'data/report/2026-12-12.md'), 'utf8')).toBe(readFileSync(join(root, 'data/report/2026-12-12T1327Z.md'), 'utf8'));
    const latest = JSON.parse(readFileSync(join(root, 'data/latest.json'), 'utf8'));
    expect(latest.reports).toEqual({ latest: 'report/2026-12-12T1357Z.md', daily: 'report/2026-12-12.md' });
  });
});

describe('finding generator', () => {
  it('writes JSON + md + index for a liquid LST from >= 2 live samples; gaps recompute from stored points', async () => {
    const { root } = await liveRoot(3);
    const w = writeFinding({ root, symbol: 'jitoSOL', now: new Date('2026-12-12T15:00:00Z') });
    const f = w.finding;
    expect(f).toMatchObject({ symbol: 'jitoSOL', verdict: 'discount', samples: 3, window: { from: T0.toISOString(), hours: 1 } });
    expect(f.gapPct.first).toBeCloseTo(-0.35, 2);
    expect(f.basis).toMatchObject({ marketSource: 'onchain-pool', dex: 'orca', reserveUsdLast: 4_200_000 });
    expect(f.inputs.map((i) => i.path)).toEqual(['data/history/jitoSOL.json', 'data/latest.json', 'data/history/2026-12-12.json', 'data/report/2026-12-12.md']);
    expect(f.inputs.every((i) => i.sha256 === sha(join(root, i.path)))).toBe(true);
    expect(recheckFinding(f)).toEqual([]);
    expect(recheckFinding({ ...f, points: [{ ...f.points[0], discountPct: -9 }] })).toHaveLength(1);
    expect(f.attestations).toEqual([]);
    expect(readFileSync(w.mdPath, 'utf8').split('\n')[0]).toBe(`# ${f.headline}`);
    const idx = JSON.parse(readFileSync(w.indexPath, 'utf8')) as FindingIndex;
    expect(idx.items).toHaveLength(1);
    expect(idx.items[0]).toMatchObject({ date: '2026-12-12', symbol: 'jitoSOL', memoSignature: null, title: f.headline });
    expect(join(root, 'data', idx.items[0].json)).toBe(w.jsonPath);
    expect(join(root, 'data', idx.items[0].md)).toBe(w.mdPath);

    // A matching devnet attestation is picked up; rerun replaces the index entry instead of duplicating it.
    writeFileSync(join(root, 'data/attest.json'), JSON.stringify({ version: 1, items: [{ date: '2026-12-12', sha256: sha(join(root, 'data/history/2026-12-12.json')), memo: 'm', signature: 'SIG1', cluster: 'devnet', explorerUrl: 'https://explorer.solana.com/tx/SIG1?cluster=devnet' }] }));
    const w2 = writeFinding({ root, symbol: 'jitoSOL' });
    expect(w2.finding.attestations).toEqual([{ date: '2026-12-12', signature: 'SIG1', explorerUrl: 'https://explorer.solana.com/tx/SIG1?cluster=devnet', dailySha256Matches: true }]);
    writeFinding({ root, symbol: 'bSOL' });
    const idx2 = JSON.parse(readFileSync(w2.indexPath, 'utf8')) as FindingIndex;
    expect(idx2.items.map((i) => [i.symbol, i.memoSignature])).toEqual([['bSOL', 'SIG1'], ['jitoSOL', 'SIG1']]);
  });

  it('uses the memo for the window end date and keeps both versions of a same-day update internally consistent', async () => {
    const { root } = await liveRoot(3, new Date('2026-12-12T23:30:00Z'));
    const memo = (signature: string) => ({ memo: 'm', signature, explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet` });
    const proof = (date: string, signature: string) => ({ ...memo(signature), date, cluster: 'devnet',
      sha256: sha(join(root, `data/history/${date}.json`)) });
    const older = { ...proof('2026-12-12', 'OLDER'), previous: [memo('OLDER2')] };
    const own = proof('2026-12-13', 'OWN');
    const attPath = join(root, 'data/attest.json');
    writeFileSync(attPath, JSON.stringify({ version: 1, items: [older] }));
    const first = writeFinding({ root, symbol: 'jitoSOL' });
    const oldIndex = (JSON.parse(readFileSync(first.indexPath, 'utf8')) as FindingIndex).items[0];
    expect(oldIndex.memoSignature).toBeNull();
    const cachedJson = readFileSync(first.jsonPath, 'utf8');
    const cachedMd = readFileSync(first.mdPath, 'utf8');
    const histPath = join(root, 'data/history/jitoSOL.json');
    const history = JSON.parse(readFileSync(histPath, 'utf8')) as HistoryFile;
    history.points = history.points.filter((point) => point.t !== '2026-12-13T00:00:00.000Z');
    writeFileSync(histPath, JSON.stringify(history));
    writeFileSync(attPath, JSON.stringify({ version: 1, items: [older, own] }));
    const revised = writeFinding({ root, symbol: 'jitoSOL' });
    const item = (JSON.parse(readFileSync(revised.indexPath, 'utf8')) as FindingIndex).items[0];
    const json = JSON.parse(readFileSync(join(root, 'data', item.json), 'utf8')) as FindingFile;
    const markdown = readFileSync(join(root, 'data', item.md), 'utf8');
    expect(item).toMatchObject({ memoSignature: 'OWN', samples: 2, inputs: json.inputs, window: json.window });
    expect(item.attestations.map((a) => [a.date, a.signature])).toEqual([
      ['2026-12-12', 'OLDER'], ['2026-12-12', 'OLDER2'], ['2026-12-13', 'OWN'],
    ]);
    expect(markdown).toContain(item.headline);
    expect(markdown).toContain(sha(histPath));
    expect(markdown).toContain('2026-12-13: https://explorer.solana.com/tx/OWN');
    expect(readFileSync(first.jsonPath, 'utf8')).toBe(cachedJson);
    expect(readFileSync(first.mdPath, 'utf8')).toBe(cachedMd);

    const legacyPath = 'findings/2026-12-13-jitoSOL';
    writeFileSync(join(root, 'data', `${legacyPath}.json`), JSON.stringify(json));
    writeFileSync(join(root, 'data', `${legacyPath}.md`), 'Out-of-sync text');
    writeFileSync(revised.indexPath, JSON.stringify({ version: 1, producer: json.producer, items: [
      { ...item, json: `${legacyPath}.json`, md: `${legacyPath}.md`, memoSignature: 'OLDER', samples: 3 },
    ] }));
    expect(repairFindingIndex(root)).toBe(1);
    const repaired = (JSON.parse(readFileSync(revised.indexPath, 'utf8')) as FindingIndex).items[0];
    expect(repaired).toEqual(item);
    expect(readFileSync(join(root, 'data', repaired.md), 'utf8')).toBe(markdown);
    expect(repairFindingIndex(root)).toBe(0);
  });

  it('reports "near fair value" honestly', async () => {
    const { root } = await liveRoot(2);
    const { finding, markdown } = buildFinding({ root, symbol: 'BNSOL' });
    expect(finding.verdict).toBe('near-fair-value');
    expect(markdown).toMatch(/observed near its on-chain fair value/);
  });

  it('auto-picks a liquid LST; refuses thin/usd-ratio tokens and a single sample', async () => {
    const { root } = await liveRoot(2);
    expect(['jitoSOL', 'bSOL', 'JupSOL', 'bbSOL', 'mSOL', 'vSOL', 'BNSOL']).toContain(buildFinding({ root }).finding.symbol);
    expect(() => buildFinding({ root, symbol: 'hSOL' })).toThrow(FindingError);
    const one = await liveRoot(1);
    expect(() => buildFinding({ root: one.root, symbol: 'jitoSOL' })).toThrow(/>= 2 live sampled points/);
  });

  it('uses distinct direct samples inside the trailing window and ignores modeled or USD-derived prices', async () => {
    const { root } = await liveRoot(2);
    const h = JSON.parse(readFileSync(join(root, 'data/history/jitoSOL.json'), 'utf8')) as HistoryFile;
    const [a, b] = h.points.filter((p) => p.kind === 'sampled');
    h.points.push(a, { ...a, t: '2026-12-11T12:00:00Z' }, { ...b, t: '2026-12-12T18:00:00Z' },
      { ...a, t: '2026-12-12T13:00:00Z', marketSource: 'usd-ratio' },
      { ...a, t: '2026-12-12T13:01:00Z', marketSource: 'aggregate' });
    expect(usableSamples(h, b.t).map((p) => p.t)).toEqual([a.t, b.t]);
  });

  it('requires recorded 24 h volume on each finding observation', async () => {
    const { root } = await liveRoot(3);
    const path = join(root, 'data/history/jitoSOL.json');
    const history = JSON.parse(readFileSync(path, 'utf8')) as HistoryFile;
    const [a, b, c] = history.points.filter((p) => p.kind === 'sampled');
    expect(buildFinding({ root, symbol: 'jitoSOL' }).finding.basis.volume24hUsdMin).toBeGreaterThanOrEqual(10_000);
    a.volume24hUsd = 1_098.73;
    delete b.volume24hUsd;
    writeFileSync(path, JSON.stringify(history));
    expect(usableSamples(history, c.t).map((point) => point.t)).toEqual([c.t]);
    expect(() => buildFinding({ root, symbol: 'jitoSOL' })).toThrow(/\$10,000 in 24 h volume/);
  });

  it('refuses sample: true data and unsigned (legacy) data', () => {
    const root = mkdtempSync(join(tmpdir(), 'peglens-finding-'));
    mkdirSync(join(root, 'data'), { recursive: true });
    for (const f of ['latest.json', 'history']) cpSync(join(FIX, f), join(root, 'data', f), { recursive: true });
    expect(() => buildFinding({ root, symbol: 'jitoSOL' })).toThrow(/SAMPLE data/);
    const legacy = mkdtempSync(join(tmpdir(), 'peglens-finding-'));
    mkdirSync(join(legacy, 'data/history'), { recursive: true });
    cpSync(join(CG, 'legacy-0cac6fe/latest.json'), join(legacy, 'data/latest.json'));
    expect(() => buildFinding({ root: legacy })).toThrow(/not a signed live snapshot/);
  });
});

describe('vite data plugin (npm run dev)', () => {
  it('serves PEGLENS_DATA_DIR at /data/ and hides run state', async () => {
    const { root } = await liveRoot(1);
    writeFileSync(join(root, 'data/budget.json'), '{}');
    const prev = process.env.PEGLENS_DATA_DIR;
    process.env.PEGLENS_DATA_DIR = join(root, 'data');
    const { createServer } = await import('vite');
    const server = await createServer({ configFile: resolve(__dirname, '../vite.config.ts'), server: { port: 0, host: '127.0.0.1', watch: null }, logLevel: 'silent' });
    await server.listen();
    try {
      const a = server.httpServer!.address() as { port: number };
      const base = `http://127.0.0.1:${a.port}`;
      const r = await fetch(`${base}/data/latest.json`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('application/json');
      expect(isLiveJson(await r.json())).toBe(true);
      expect((await fetch(`${base}/embed/../data/history/jitoSOL.json`)).status).toBe(200);
      expect((await fetch(`${base}/data/budget.json`)).status).toBe(404);
      expect(await (await fetch(`${base}/data/%2e%2e/package.json`)).text()).not.toContain('"peglens"'); // traversal never reaches repo files
    } finally {
      await server.close();
      if (prev === undefined) delete process.env.PEGLENS_DATA_DIR; else process.env.PEGLENS_DATA_DIR = prev;
    }
  }, 30_000);
});
