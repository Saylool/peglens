import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBudget } from '../src/core/budget';
import { BudgetExceededError, createCoinGeckoClient, WSOL_MINT, type FetchFn } from '../src/core/coingecko';
import { decodeFairRate } from '../src/core/fairvalue';
import { buildReport } from '../src/core/report';
import { TOKENS } from '../src/core/tokens';
import type { LatestFile } from '../src/core/types';
import { fixturePath } from '../data-fixtures/coingecko/routes';
import { coinIdMap, collect, maybeAttest, writeOutputs, type CoinIdsFile } from '../scripts/snapshot';

const FIX = resolve(__dirname, '../data-fixtures');
const CG = join(FIX, 'coingecko');
const NOW = new Date('2026-12-12T13:27:52.376Z');
const KEY = 'test-key-not-real';

type Call = { url: string; headers: Record<string, string> };
function fixtureFetch(calls: Call[] = [], override?: (url: string, n: number) => { status: number; body?: unknown; retryAfter?: string } | null): FetchFn {
  return async (url, init) => {
    calls.push({ url, headers: init.headers });
    const o = override?.(url, calls.length);
    if (o) return { status: o.status, headers: { get: (h) => (h === 'retry-after' ? o.retryAfter ?? null : null) }, json: async () => o.body ?? {} };
    const rel = fixturePath(url.replace(/^https:\/\/[^/]+\/api\/v3/, ''));
    const body = rel && existsSync(join(CG, rel)) ? JSON.parse(readFileSync(join(CG, rel), 'utf8')) : null;
    return { status: body ? 200 : 404, headers: { get: () => null }, json: async () => body };
  };
}
const client = (o: Partial<Parameters<typeof createCoinGeckoClient>[0]> = {}) =>
  createCoinGeckoClient({ plan: 'demo', apiKey: KEY, fetchFn: fixtureFetch(), budget: createBudget({ file: null }), cacheDir: null, now: () => NOW, sleep: async () => {}, ...o });
const mints = TOKENS.map((t) => t.mint);
const jito = TOKENS[0];

describe('coingecko client: endpoints on fixtures', () => {
  it('#1 token_price: all 13 parsed, demo header, key never in URL', async () => {
    const calls: Call[] = [];
    const r = await client({ fetchFn: fixtureFetch(calls) }).tokenPrices(mints);
    expect(r.data.size).toBe(13);
    expect(r.data.get(WSOL_MINT)?.priceUsd).toBeCloseTo(142.37, 2);
    expect(calls[0].url.startsWith('https://api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/')).toBe(true);
    expect(calls[0].headers['x-cg-demo-api-key']).toBe(KEY);
    expect(calls[0].url).not.toContain(KEY);
  });
  it('pro plan switches host and header', async () => {
    const calls: Call[] = [];
    await client({ plan: 'pro', fetchFn: fixtureFetch(calls) }).tokenPrices([WSOL_MINT]);
    expect(calls[0].url.startsWith('https://pro-api.coingecko.com/api/v3/')).toBe(true);
    expect(calls[0].headers['x-cg-pro-api-key']).toBe(KEY);
    expect(calls[0].headers['x-cg-demo-api-key']).toBeUndefined();
  });
  it('refuses to start without a key unless keyless', () => {
    expect(() => createCoinGeckoClient({ plan: 'demo', apiKey: null, cacheDir: null })).toThrow(/COINGECKO_API_KEY/);
    expect(() => createCoinGeckoClient({ plan: 'keyless', apiKey: null, cacheDir: null, budget: createBudget({ file: null }) })).not.toThrow();
  });
  it('#1 unknown mint is dropped (CoinGecko omits it or returns null)', async () => {
    const unknown = '11111111111111111111111111111111';
    const body = { data: { id: 'x', type: 'simple_token_price', attributes: { token_prices: { [jito.mint]: '186.7', [WSOL_MINT]: null } } } };
    const r = await client({ fetchFn: fixtureFetch([], () => ({ status: 200, body })) }).tokenPrices([jito.mint, WSOL_MINT, unknown]);
    expect([...r.data.keys()]).toEqual([jito.mint]);
  });
  it('#2 simple/price', async () => {
    const r = await client().simplePrices(['jito-staked-sol', 'solana']);
    expect(r.data.get('solana')).toBeGreaterThan(100);
    expect(r.data.has('jito-staked-sol')).toBe(true);
  });
  it('#3 token pools normalized (dex, mints, SOL quote, reserve)', async () => {
    const r = await client().tokenPools(jito.mint);
    expect(r.data.length).toBe(3);
    expect(r.data[0]).toMatchObject({ dex: 'orca', baseMint: jito.mint, quoteMint: WSOL_MINT, reserveUsd: 4_200_000 });
    expect(r.data[0].basePriceInQuote).toBeGreaterThan(1.3);
  });
  it('#4 pools/multi', async () => {
    const pools = (await client().tokenPools(jito.mint)).data;
    const r = await client().poolsMulti(pools.map((p) => p.address));
    expect(r.data.length).toBeGreaterThanOrEqual(3);
  });
  it('#5 pool OHLCV is sorted oldest first and in SOL', async () => {
    const pool = (await client().tokenPools(jito.mint)).data[0].address;
    const r = await client().poolOhlcvDay(pool, jito.mint);
    expect(r.data.length).toBe(32);
    expect(r.data[0].t).toBeLessThan(r.data[31].t);
    expect(r.data[31].close).toBeCloseTo(1.311739, 5);
  });
  it('#6 market_chart', async () => {
    const r = await client().marketChart('usd-coin');
    expect(r.data.length).toBe(32);
    expect(r.data[0][1]).toBeGreaterThan(0.99);
  });
  it('#7 coins/list maps mints to ids', async () => {
    const r = await client().coinIdsForMints(mints);
    expect(r.data.get(jito.mint)).toBe('jito-staked-sol');
    expect(r.data.size).toBe(13);
  });
});

describe('coingecko client: failure paths', () => {
  it('429 -> backoff (Retry-After honoured) -> success', async () => {
    const sleeps: number[] = [];
    const calls: Call[] = [];
    const c = client({ fetchFn: fixtureFetch(calls, (_u, n) => (n <= 2 ? { status: 429, retryAfter: n === 1 ? '2' : undefined } : null)), sleep: async (ms) => { sleeps.push(ms); } });
    const r = await c.tokenPrices(mints);
    expect(r.stale).toBe(false);
    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([2000, 2000]);
    expect(c.budget.callsToday()).toBe(3);
  });
  it('persistent 429 -> stale cached value', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    let now = NOW;
    const ok = client({ cacheDir: dir, now: () => now });
    await ok.tokenPrices(mints);
    now = new Date(NOW.getTime() + 60 * 60_000); // cache expired
    const failing = client({ cacheDir: dir, now: () => now, fetchFn: fixtureFetch([], () => ({ status: 429 })) });
    const r = await failing.tokenPrices(mints);
    expect(r.stale).toBe(true);
    expect(r.fromCache).toBe(true);
    expect(r.data.size).toBe(13);
    expect(failing.stats.httpCalls).toBe(4); // 1 + 3 retries
  });
  it('fresh cache is served without an HTTP call; key is never written to cache', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    const calls: Call[] = [];
    await client({ cacheDir: dir, fetchFn: fixtureFetch(calls) }).simplePrices(['solana']);
    const c2 = client({ cacheDir: dir, fetchFn: fixtureFetch(calls) });
    const r = await c2.simplePrices(['solana']);
    expect(calls.length).toBe(1);
    expect(r.fromCache).toBe(true);
    const { readdirSync } = await import('node:fs');
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8')).not.toContain(KEY);
  });
  it('budget exhausted: call 251 is refused -> stale cache, or error when nothing is cached', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    const budget = createBudget({ file: null, now: () => NOW });
    let now = NOW;
    const c = client({ cacheDir: dir, budget, now: () => now });
    await c.tokenPrices(mints);
    for (let i = 1; i < 250; i++) expect(budget.tryConsume()).toBe(true);
    now = new Date(NOW.getTime() + 60 * 60_000);
    const calls: Call[] = [];
    const c2 = client({ cacheDir: dir, budget, now: () => now, fetchFn: fixtureFetch(calls) });
    const r = await c2.tokenPrices(mints);
    expect(calls.length).toBe(0);
    expect(r.stale).toBe(true);
    await expect(c2.simplePrices(['solana'])).rejects.toBeInstanceOf(BudgetExceededError);
  });
  it('zod rejects a malformed payload', async () => {
    const bad = client({ fetchFn: fixtureFetch([], () => ({ status: 200, body: { data: { attributes: { token_prices: 'nope' } } } })) });
    await expect(bad.tokenPrices(mints)).rejects.toThrow(/validation/);
    const badPools = client({ fetchFn: fixtureFetch([], () => ({ status: 200, body: { data: [{ id: 'x', type: 'pool', attributes: {} }] } })) });
    await expect(badPools.tokenPools(jito.mint)).rejects.toThrow(/validation/);
    const badChart = client({ fetchFn: fixtureFetch([], () => ({ status: 200, body: { prices: [[1, 'x']] } })) });
    await expect(badChart.marketChart('solana')).rejects.toThrow(/validation/);
  });
});

describe('snapshot pipeline on fixtures', () => {
  const epoch = JSON.parse(readFileSync(join(FIX, 'accounts/epoch-info.json'), 'utf8')).epochInfo;
  const fairRates = TOKENS.filter((t) => t.kind === 'lst').map((t) => decodeFairRate(t, Buffer.from(JSON.parse(readFileSync(join(FIX, 'accounts', `${t.symbol}.json`), 'utf8')).dataBase64, 'base64'), epoch.epoch));
  const coinIds = coinIdMap(TOKENS, JSON.parse(readFileSync(join(CG, 'coin-ids.json'), 'utf8')) as CoinIdsFile);
  const run = (cg = client()) => collect({ cg, tokens: TOKENS, coinIds, fairRates, now: NOW, currentEpoch: epoch.epoch, timing: { slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, nowMs: NOW.getTime() }, previousHistory: () => null });

  it('reproduces the committed data-fixtures/latest.json token rows (36 calls from an empty cache)', async () => {
    const cg = client();
    const out = await run(cg);
    const committed = JSON.parse(readFileSync(join(FIX, 'latest.json'), 'utf8')) as LatestFile;
    expect(out.latest.tokens).toEqual(committed.tokens);
    expect(cg.stats.httpCalls).toBe(36);
    expect(out.histories.map((h) => h.symbol).sort()).toEqual(TOKENS.filter((t) => t.kind !== 'ref').map((t) => t.symbol).sort());
    const hsol = out.latest.tokens.find((t) => t.symbol === 'hSOL')!;
    expect(hsol.marketMethod).toBe('usd-ratio');
    const jitoH = out.histories.find((h) => h.symbol === 'jitoSOL')!;
    expect(jitoH.points.filter((p) => p.kind === 'modeled').length).toBeGreaterThan(10);
    expect(jitoH.points.at(-1)).toMatchObject({ kind: 'sampled', t: NOW.toISOString() });
  });

  it('writes outputs; the daily file is written once per UTC day; report has attribution', async () => {
    const root = mkdtempSync(join(tmpdir(), 'peglens-root-'));
    const out = await run();
    const w1 = writeOutputs(root, out);
    expect(w1.dailyCreated).toBe(true);
    const daily = readFileSync(w1.dailyPath, 'utf8');
    const w2 = writeOutputs(root, { ...out, latest: { ...out.latest, solUsd: 1 } });
    expect(w2.dailyCreated).toBe(false);
    expect(readFileSync(w1.dailyPath, 'utf8')).toBe(daily);
    for (const f of ['data/latest.json', 'data/history/jitoSOL.json', 'data/history/USDC.json', `data/report/${w1.date}.md`]) expect(existsSync(join(root, f))).toBe(true);
    expect(readFileSync(join(root, 'data/report', `${w1.date}.md`), 'utf8')).toContain('Data by CoinGecko API');
  });

  it('keeps earlier sampled points and rebuilds modeled ones on the next run', async () => {
    const first = await run();
    const prev = new Map(first.histories.map((h) => [h.symbol, h]));
    const later = new Date(NOW.getTime() + 30 * 60_000);
    const out = await collect({ cg: client({ now: () => later }), tokens: TOKENS, coinIds, fairRates, now: later, currentEpoch: epoch.epoch, timing: { slotIndex: epoch.slotIndex + 4500, slotsInEpoch: epoch.slotsInEpoch, nowMs: later.getTime() }, previousHistory: (s) => prev.get(s) ?? null });
    const j0 = first.histories.find((h) => h.symbol === 'jitoSOL')!;
    const j1 = out.histories.find((h) => h.symbol === 'jitoSOL')!;
    expect(j1.points.filter((p) => p.kind === 'sampled').length).toBe(2);
    expect(j1.points.filter((p) => p.kind === 'modeled').length).toBe(j0.points.filter((p) => p.kind === 'modeled').length);
  });

  it('report lists the widest discount and the sample marker', async () => {
    const out = await run();
    const md = buildReport(out.latest, { sample: true });
    expect(md).toContain('SAMPLE DATA');
    expect(md).toContain('Widest LST discount: **hSOL -2.30%**');
  });

  it('attestation is skipped without DEVNET_ATTESTER_KEY', async () => {
    const saved = process.env.DEVNET_ATTESTER_KEY;
    delete process.env.DEVNET_ATTESTER_KEY;
    const logs: string[] = [];
    await maybeAttest('2026-12-12', mkdtempSync(join(tmpdir(), 'peglens-')), (m) => logs.push(m));
    expect(logs[0]).toMatch(/skipped/);
    if (saved !== undefined) process.env.DEVNET_ATTESTER_KEY = saved;
    writeFileSync(join(tmpdir(), 'peglens-noop'), '');
  });
});
