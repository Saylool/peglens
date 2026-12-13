import { describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBudget } from '../src/core/budget';
import { BudgetExceededError, createCoinGeckoClient, WSOL_MINT, type FetchFn } from '../src/core/coingecko';
import { decodeFairRate } from '../src/core/fairvalue';
import { stableMarketView } from '../src/core/compute';
import { buildReport } from '../src/core/report';
import { TOKENS } from '../src/core/tokens';
import { LIVE_PRODUCER, type LatestFile } from '../src/core/types';
import { fixtureReply } from '../data-fixtures/coingecko/routes';
import { coinIdMap, collect, isLiveJson, isSampleJson, maybeAttest, quarantineLegacyData, writeOutputs, type CoinIdsFile } from '../scripts/snapshot';

const FIX = resolve(__dirname, '../data-fixtures');
const CG = join(FIX, 'coingecko');
const NOW = new Date('2026-12-12T13:27:52.376Z');
const KEY = 'test-key-not-real';

type Call = { url: string; headers: Record<string, string> };
const readFixture = (rel: string) => (existsSync(join(CG, rel)) ? JSON.parse(readFileSync(join(CG, rel), 'utf8')) : null);
const rejected: string[] = [];
/** Strict mock: the fixture server validates every request (params, units, direction, batch) and 400s otherwise. */
function fixtureFetch(calls: Call[] = [], override?: (url: string, n: number) => { status: number; body?: unknown; retryAfter?: string; badJson?: boolean } | null): FetchFn {
  return async (url, init) => {
    calls.push({ url, headers: init.headers });
    const o = override?.(url, calls.length);
    if (o) return { status: o.status, headers: { get: (h) => (h === 'retry-after' ? o.retryAfter ?? null : null) }, json: async () => { if (o.badJson) throw new SyntaxError('Unexpected token <'); return o.body ?? {}; } };
    const r = fixtureReply(url, readFixture);
    if (r.status === 400) rejected.push(`${url} -> ${r.reason}`);
    return { status: r.status, headers: { get: () => null }, json: async () => r.body };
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
  it('#1 mints match exactly; a case-variant key is not mapped onto another mint (fix 7)', async () => {
    const a = 'AbcDEFghijkLMNopqrsTUVwxyz123456789ABCDEFGH';
    const b = 'abcdefghijklmnopqrstuvwxyz123456789abcdefgh';
    const body = { data: { id: 'x', type: 'simple_token_price', attributes: { token_prices: { [b]: '2.5' } } } };
    const r = await client({ fetchFn: fixtureFetch([], () => ({ status: 200, body })) }).tokenPrices([a, b]);
    expect(r.data.has(a)).toBe(false);
    expect(r.data.get(b)?.priceUsd).toBe(2.5);
    const r2 = await client({ fetchFn: fixtureFetch([], () => ({ status: 200, body: { data: { id: 'x', type: 't', attributes: { token_prices: { [b.toUpperCase()]: '9' } } } } })) }).tokenPrices([a, b]);
    expect(r2.data.size).toBe(0);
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
    const r = await client().poolsMulti(pools.slice(0, 2).map((p) => p.address));
    expect(r.data.map((p) => p.address)).toEqual(pools.slice(0, 2).map((p) => p.address)); // only requested pools
  });
  it('#5 pool OHLCV is sorted oldest first and in SOL', async () => {
    const pool = (await client().tokenPools(jito.mint)).data[0].address;
    const r = await client().poolOhlcvDay(pool, jito.mint);
    expect(r.data.length).toBe(31); // limit=31 honoured by the strict mock
    expect(r.data[0].t).toBeLessThan(r.data[30].t);
    expect(r.data[30].close).toBeCloseTo(1.311739, 5); // priced in SOL (currency=token), LST side
  });
  it('the strict mock rejects a request that drops currency=token or flips the direction (fix 8)', async () => {
    const c = client();
    const pool = (await c.tokenPools(jito.mint)).data[0].address;
    const { OhlcvSchema } = await import('../src/core/coingecko');
    const path = `/onchain/networks/solana/pools/${pool}/ohlcv/day?aggregate=1&limit=31&token=${jito.mint}`;
    await expect(c.request(path, OhlcvSchema, 1)).rejects.toThrow(/HTTP 400/);
    await expect(c.request(`/onchain/networks/solana/pools/${pool}/ohlcv/day?aggregate=1&limit=31&currency=token&token=${WSOL_MINT}`, OhlcvSchema, 1)).rejects.toThrow(/HTTP 400/);
    expect(fixtureReply(`${path}&currency=usd`, readFixture).reason).toMatch(/currency must be token/);
    expect(fixtureReply('/coins/solana/market_chart?vs_currency=usd&days=30&interval=daily', readFixture).reason).toMatch(/days must be 31/);
    expect(fixtureReply(`/onchain/simple/networks/solana/token_price/${jito.mint}`, readFixture).reason).toMatch(/include_total_reserve_in_usd/);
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
  it('unreadable 200 body -> stale cache, or a body-free error without cache (fix 5)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    let now = NOW;
    await client({ cacheDir: dir, now: () => now }).simplePrices(['solana']);
    now = new Date(NOW.getTime() + 2 * 3600_000);
    const broken = fixtureFetch([], () => ({ status: 200, badJson: true }));
    const r = await client({ cacheDir: dir, now: () => now, fetchFn: broken }).simplePrices(['solana']);
    expect(r.stale).toBe(true);
    const err = await client({ fetchFn: broken }).simplePrices(['solana']).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/\/simple\/price.*not valid JSON/);
    expect((err as Error).message).not.toContain('Unexpected token');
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
  const run = (cg = client()) => collect({ cg, tokens: TOKENS, coinIds, fairRates, now: NOW, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, nowMs: NOW.getTime() }, previousHistory: () => null });

  it('reproduces fixture token rows with the current stablecoin policy (35 calls from an empty cache)', async () => {
    const cg = client();
    const out = await run(cg);
    const committed = JSON.parse(readFileSync(join(FIX, 'latest.json'), 'utf8')) as LatestFile;
    expect(out.latest.tokens).toEqual(committed.tokens.map((t) => ({
      ...(t.kind === 'stable' ? stableMarketView(t) : t), image: t.image ?? null,
    })));
    expect(cg.stats.httpCalls).toBe(35);
    expect(out.histories.map((h) => h.symbol).sort()).toEqual(TOKENS.filter((t) => t.kind !== 'ref').map((t) => t.symbol).sort());
    const hsol = out.latest.tokens.find((t) => t.symbol === 'hSOL')!;
    expect(hsol.marketMethod).toBe('usd-ratio');
    const jitoH = out.histories.find((h) => h.symbol === 'jitoSOL')!;
    expect(jitoH.points.filter((p) => p.kind === 'modeled').length).toBeGreaterThan(10);
    expect(jitoH.points.at(-1)).toMatchObject({ kind: 'sampled', t: NOW.toISOString() });
  });

  it('publishes HTTPS token images from the existing pool requests without consuming another call', async () => {
    const logo = 'https://coin-images.coingecko.com/jitosol.png';
    const wsolLogo = 'https://coin-images.coingecko.com/solana.png';
    const cg = client({ fetchFn: fixtureFetch([], (url) => {
      if (!url.includes(`/tokens/${jito.mint}/pools?`)) return null;
      const reply = fixtureReply(url, readFixture);
      const poolList = reply.body as { data: unknown[] };
      const included = [
        { type: 'token', id: `solana_${jito.mint}`, attributes: { image_url: logo } },
        { type: 'token', id: `solana_${WSOL_MINT}`, attributes: { image_url: wsolLogo } },
        { type: 'token', id: `solana_${jito.mint}`, attributes: { image_url: 'http://invalid.example/logo.png' } },
      ];
      return { status: reply.status, body: { ...poolList, included } };
    }) });
    const out = await run(cg);
    const root = mkdtempSync(join(tmpdir(), 'peglens-logos-'));
    writeOutputs(root, out);
    const latest = JSON.parse(readFileSync(join(root, 'data/latest.json'), 'utf8')) as LatestFile;
    expect(latest.tokens.find((t) => t.mint === jito.mint)?.image).toBe(logo);
    expect(latest.tokens.find((t) => t.mint === WSOL_MINT)?.image).toBe(wsolLogo);
    expect(cg.stats.httpCalls).toBe(35);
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
    const out = await collect({ cg: client({ now: () => later }), tokens: TOKENS, coinIds, fairRates, now: later, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex + 4500, slotsInEpoch: epoch.slotsInEpoch, nowMs: later.getTime() }, previousHistory: (s) => prev.get(s) ?? null });
    const j0 = first.histories.find((h) => h.symbol === 'jitoSOL')!;
    const j1 = out.histories.find((h) => h.symbol === 'jitoSOL')!;
    expect(j1.points.filter((p) => p.kind === 'sampled').length).toBe(2);
    expect(j1.points.filter((p) => p.kind === 'modeled').length).toBe(j0.points.filter((p) => p.kind === 'modeled').length);
  });

  it('report lists the widest discount and the sample marker', async () => {
    const out = await run();
    const md = buildReport(out.latest, { sample: true });
    expect(md).toContain('SAMPLE DATA');
    expect(md).toMatch(/Widest ranked SOL pool discount: \*\*(?!hSOL)/);
    expect(md).toContain('Indicative · on-chain USD ratio');
  });

  it('attestation is skipped without DEVNET_ATTESTER_KEY', async () => {
    const saved = process.env.DEVNET_ATTESTER_KEY;
    delete process.env.DEVNET_ATTESTER_KEY;
    const logs: string[] = [];
    await maybeAttest('2026-12-12', mkdtempSync(join(tmpdir(), 'peglens-')), (m) => logs.push(m));
    expect(logs[0]).toMatch(/skipped/);
    if (saved !== undefined) process.env.DEVNET_ATTESTER_KEY = saved;
  });

  it('a full pipeline run sends no request the strict mock rejects', async () => {
    rejected.length = 0;
    await run();
    expect(rejected).toEqual([]);
  });

  it('stale pools/multi (429 + expired cache): rows stale, no market value recorded as a new sample (fix 3)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    let now = NOW;
    await run(client({ cacheDir: dir, now: () => now }));
    now = new Date(NOW.getTime() + 2 * 3600_000); // token_price, simple/price and pools/multi expired; daily ones fresh
    const cg = client({ cacheDir: dir, now: () => now, fetchFn: fixtureFetch([], (u) => (u.includes('/pools/multi/') || u.includes('/simple/price') ? { status: 429 } : null)) });
    const out = await collect({ cg, tokens: TOKENS, coinIds, fairRates, now, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, nowMs: now.getTime() }, previousHistory: () => null });
    const jitoRow = out.latest.tokens.find((t) => t.symbol === 'jitoSOL')!;
    expect(jitoRow.marketMethod).toBe('pool-sol-quote');
    expect(jitoRow.stale).toBe(true);
    expect(jitoRow.aggregatedPriceUsd).toBeNull();
    const last = out.histories.find((h) => h.symbol === 'jitoSOL')!.points.at(-1)!;
    expect(last).toMatchObject({ kind: 'sampled', marketRate: null, discountPct: null });
    expect(last.fairRate).toBeCloseTo(1.316346, 6);
    // A fresh on-chain token_price cannot replace an expired aggregate stablecoin price.
    expect(out.latest.tokens.find((t) => t.symbol === 'USDC')).toMatchObject({
      stale: true, marketPriceUsd: null, discountPct: null,
    });
  });

  it('pools/multi failing entirely: daily discovery quotes are flagged stale, not current', async () => {
    const later = new Date(NOW.getTime() + 2 * 3600_000);
    // Discovery responses fetched 2 h before "now" are older than the 55-min pools/multi cadence.
    const dir = mkdtempSync(join(tmpdir(), 'peglens-cache-'));
    await client({ cacheDir: dir }).tokenPools(jito.mint);
    const cg2 = client({ cacheDir: dir, now: () => later, fetchFn: fixtureFetch([], (u) => (u.includes('/pools/multi/') ? { status: 500 } : null)) });
    const out = await collect({ cg: cg2, tokens: [jito, TOKENS.find((t) => t.symbol === 'wSOL')!], coinIds, fairRates, now: later, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, nowMs: later.getTime() }, previousHistory: () => null });
    expect(out.latest.tokens[0].marketMethod).toBe('pool-sol-quote');
    expect(out.latest.tokens[0].stale).toBe(true);
  });

  it('every fixture JSON carries the machine-readable SAMPLE flag; the report says SAMPLE (fix 2)', () => {
    const latestFix = JSON.parse(readFileSync(join(FIX, 'latest.json'), 'utf8'));
    expect(isSampleJson(latestFix)).toBe(true);
    // The web banner prefixes "SAMPLE DATA." itself, so the note must not repeat it.
    expect(latestFix.sampleNote).not.toMatch(/SAMPLE DATA/i);
    for (const f of readdirSync(join(FIX, 'history'))) expect(isSampleJson(JSON.parse(readFileSync(join(FIX, 'history', f), 'utf8')))).toBe(true);
    for (const f of readdirSync(join(FIX, 'report'))) expect(readFileSync(join(FIX, 'report', f), 'utf8')).toContain('SAMPLE DATA');
  });

  // Round 3: the real unlabeled demo files from commit 0cac6fe (no `sample` field), copied verbatim.
  const LEGACY = join(CG, 'legacy-0cac6fe');
  const legacyRoot = (marker: boolean) => {
    const root = mkdtempSync(join(tmpdir(), 'peglens-legacy-'));
    const data = join(root, 'data');
    for (const d of ['history', 'report']) cpSync(join(LEGACY, d), join(data, d), { recursive: true });
    cpSync(join(LEGACY, 'latest.json'), join(data, 'latest.json'));
    writeFileSync(join(data, 'budget.json'), JSON.stringify({ version: 1, day: '2026-12-12', callsToday: 7, month: '2026-12', callsMonth: 7, limit: 250 }));
    if (marker) writeFileSync(join(data, '.demo'), 'data/ was filled by npm run demo\n');
    return { root, data };
  };
  const snapshotFiles = (dir: string) => Object.fromEntries(['latest.json', 'history/2026-12-12.json', 'history/jitoSOL.json', 'report/2026-12-12.md'].map((f) => [f, readFileSync(join(dir, f))]));

  it('legacy unlabeled demo dir (0cac6fe) is quarantined: old data kept byte-for-byte, never read or attested (round 3)', async () => {
    const { root, data } = legacyRoot(true);
    expect(isSampleJson(JSON.parse(readFileSync(join(data, 'latest.json'), 'utf8')))).toBe(false); // truly unlabeled
    const before = snapshotFiles(data);
    const q = quarantineLegacyData(root, NOW);
    expect(q.reason).toMatch(/\.demo/);
    expect(q.moved.sort()).toEqual(['.demo', 'history', 'latest.json', 'report']);
    expect(snapshotFiles(q.dir!)).toEqual(before);                       // preserved byte-for-byte
    expect(readdirSync(data).sort()).toEqual([q.dir!.split('/').pop(), 'budget.json'].sort()); // budget kept

    // Live run on the same day with a distinctive SOL price: everything published is the live run's.
    const prevRead = (sym: string) => { const p = join(data, 'history', `${sym}.json`); const h = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; return isLiveJson(h) ? h : null; };
    const out1 = await collect({ cg: client(), tokens: TOKENS, coinIds, fairRates, now: NOW, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, nowMs: NOW.getTime() }, previousHistory: prevRead });
    const w1 = writeOutputs(root, { ...out1, latest: { ...out1.latest, solUsd: 999 } });
    expect(w1.dailyCreated).toBe(true);
    const daily1 = readFileSync(w1.dailyPath);
    expect(JSON.parse(daily1.toString())).toMatchObject({ producer: LIVE_PRODUCER, solUsd: 999 });
    expect(JSON.parse(readFileSync(join(data, 'latest.json'), 'utf8')).solUsd).toBe(999);
    // The old synthetic sampled points of jitoSOL did not enter the new history: only this run's sample.
    const legacySampled = JSON.parse(readFileSync(join(q.dir!, 'history/jitoSOL.json'), 'utf8')).points.filter((p: { kind: string }) => p.kind === 'sampled').map((p: { t: string }) => p.t);
    expect(legacySampled.length).toBeGreaterThan(0);
    const live1 = JSON.parse(readFileSync(join(data, 'history/jitoSOL.json'), 'utf8'));
    expect(live1.points.filter((p: { kind: string }) => p.kind === 'sampled').map((p: { t: string }) => p.t)).toEqual([NOW.toISOString()]);

    // Second live run 30 min later: no new quarantine, first daily kept byte-for-byte, live samples accumulate.
    const later = new Date(NOW.getTime() + 30 * 60_000);
    expect(quarantineLegacyData(root, later).dir).toBeNull();
    const out2 = await collect({ cg: client({ now: () => later }), tokens: TOKENS, coinIds, fairRates, now: later, currentEpoch: epoch.epoch, timing: { epoch: epoch.epoch, slotIndex: epoch.slotIndex + 4500, slotsInEpoch: epoch.slotsInEpoch, nowMs: later.getTime() }, previousHistory: prevRead });
    const w2 = writeOutputs(root, out2);
    expect(w2.dailyCreated).toBe(false);
    expect(readFileSync(w2.dailyPath)).toEqual(daily1);
    expect(JSON.parse(readFileSync(join(data, 'history/jitoSOL.json'), 'utf8')).points.filter((p: { kind: string }) => p.kind === 'sampled').length).toBe(2);

    // Attest candidate: the signed live daily file goes on to lane C's attestDaily (here it stops at the
    // fake key, before any network call); the legacy daily file is refused.
    const saved = process.env.DEVNET_ATTESTER_KEY;
    process.env.DEVNET_ATTESTER_KEY = '[1,2,3]';
    const logs: string[] = [];
    await maybeAttest('2026-12-12', root, (m) => logs.push(m));
    const legacyOnly = legacyRoot(false);
    await maybeAttest('2026-12-12', legacyOnly.root, (m) => logs.push(m));
    if (saved === undefined) delete process.env.DEVNET_ATTESTER_KEY; else process.env.DEVNET_ATTESTER_KEY = saved;
    expect(logs[0]).toMatch(/attest failed/);           // reached attestDaily with the live file
    expect(logs[1]).toMatch(/not a signed live snapshot/);
  });

  it('unsigned or sample files trigger quarantine even without the .demo marker; signed live data does not', async () => {
    const { root } = legacyRoot(false);
    expect(quarantineLegacyData(root, NOW).reason).toMatch(/no live-snapshot signature/);

    const fresh = mkdtempSync(join(tmpdir(), 'peglens-live-'));
    writeOutputs(fresh, await run());
    expect(quarantineLegacyData(fresh, NOW).dir).toBeNull();
    cpSync(join(FIX, 'history', 'USDC.json'), join(fresh, 'data/history/PYUSD.json')); // current SAMPLE-flagged fixture
    const q = quarantineLegacyData(fresh, NOW);
    expect(q.reason).toMatch(/PYUSD\.json/);
    expect(existsSync(join(q.dir!, 'history/jitoSOL.json'))).toBe(true);
    expect(existsSync(join(fresh, 'data/history'))).toBe(false);
  });

  it('a sample daily file is never attested', async () => {
    const root3 = mkdtempSync(join(tmpdir(), 'peglens-root-'));
    mkdirSync(join(root3, 'data/history'), { recursive: true });
    cpSync(join(FIX, 'history', '2026-12-12.json'), join(root3, 'data/history/2026-12-12.json'));
    const saved = process.env.DEVNET_ATTESTER_KEY;
    process.env.DEVNET_ATTESTER_KEY = '[1,2,3]';
    const logs: string[] = [];
    await maybeAttest('2026-12-12', root3, (m) => logs.push(m));
    if (saved === undefined) delete process.env.DEVNET_ATTESTER_KEY; else process.env.DEVNET_ATTESTER_KEY = saved;
    expect(logs[0]).toMatch(/not a signed live snapshot/);
  });
});
