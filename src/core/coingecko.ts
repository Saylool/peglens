// CoinGecko client for the 7 endpoint families in SPEC section 5.
// - Demo key (x-cg-demo-api-key, api.coingecko.com) by default; CG_PLAN=pro switches to the Pro host/header;
//   CG_PLAN=keyless uses the public keyless API (no header; only for one-off tools like resolve-ids).
// - Every HTTP attempt goes through the budget guard; 429/5xx are retried with backoff.
// - Responses are validated with zod and cached on disk (data/cache/) with a per-endpoint TTL.
//   When the budget is exhausted or the API fails, the last cached value is returned with stale=true.
// The API key is read from process.env only and never logged, cached or put in an error message.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { createBudget, type Budget } from './budget';
export { WSOL_MINT } from './tokens';

export type CgPlan = 'demo' | 'pro' | 'keyless';
export const NETWORK = 'solana';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Cache TTL per endpoint, a bit below the SPEC cadence so a 30-min cron always refreshes on schedule. */
export const TTL = {
  tokenPrice: 25 * MIN,       // #1 every 30 min
  simplePrice: 55 * MIN,      // #2 every 60 min
  tokenPools: 23 * HOUR,      // #3 daily
  poolsMulti: 55 * MIN,       // #4 every 60 min
  poolOhlcv: 23 * HOUR,       // #5 daily
  marketChart: 23 * HOUR,     // #6 daily
  coinsList: 30 * 24 * HOUR,  // #7 one-time
} as const;

export class BudgetExceededError extends Error {
  constructor(path: string) { super(`CoinGecko daily call budget reached; no cached value for ${path}`); }
}
export class CoinGeckoHttpError extends Error {
  constructor(public status: number, path: string) { super(`CoinGecko HTTP ${status} for ${path}`); }
}

export interface CgResult<T> { data: T; stale: boolean; fromCache: boolean; fetchedAt: string; }

// ---------- zod schemas (shapes from the official OpenAPI examples, docs.coingecko.com/demo/reference/*) ----------
const numStr = z.union([z.string(), z.number()]).nullable().optional();
const strMap = z.record(z.string(), numStr).nullable().optional();

/** #1 /onchain/simple/networks/{network}/token_price/{addresses} */
export const OnchainTokenPriceSchema = z.object({
  data: z.object({
    id: z.string(),
    type: z.string(),
    attributes: z.object({
      token_prices: z.record(z.string(), numStr),
      market_cap_usd: strMap,
      h24_volume_usd: strMap,
      h24_price_change_percentage: strMap,
      total_reserve_in_usd: strMap,
      last_trade_timestamp: strMap,
    }),
  }),
});

/** #2 /simple/price */
export const SimplePriceSchema = z.record(z.string(), z.object({
  usd: z.number().optional(),
  usd_market_cap: z.number().nullable().optional(),
  usd_24h_vol: z.number().nullable().optional(),
  usd_24h_change: z.number().nullable().optional(),
  last_updated_at: z.number().nullable().optional(),
}));

const relId = z.object({ data: z.object({ id: z.string(), type: z.string() }).nullable() }).optional();
const PoolSchema = z.object({
  id: z.string(),
  type: z.literal('pool'),
  attributes: z.object({
    address: z.string(),
    name: z.string().optional(),
    base_token_price_usd: numStr,
    base_token_price_native_currency: numStr,
    quote_token_price_usd: numStr,
    quote_token_price_native_currency: numStr,
    base_token_price_quote_token: numStr,
    quote_token_price_base_token: numStr,
    reserve_in_usd: numStr,
    volume_usd: z.object({ h24: numStr }).partial().nullable().optional(),
  }),
  relationships: z.object({ base_token: relId, quote_token: relId, dex: relId }),
});
/** #3 /onchain/networks/{network}/tokens/{token_address}/pools and #4 /onchain/networks/{network}/pools/multi/{addresses} */
export const PoolListSchema = z.object({ data: z.array(PoolSchema), included: z.unknown().optional() });
const IncludedToken = z.object({
  id: z.string().startsWith(`${NETWORK}_`),
  type: z.literal('token'),
  attributes: z.object({ image_url: z.url({ protocol: /^https$/ }) }),
});

/** Logos are optional enrichment from the same included token records as the pool response. */
export function poolTokenImages(raw: z.infer<typeof PoolListSchema>): Map<string, string> {
  const images = new Map<string, string>();
  const included = Array.isArray(raw.included) ? raw.included : [];
  for (const resource of included) {
    const token = IncludedToken.safeParse(resource);
    if (token.success) images.set(token.data.id.slice(NETWORK.length + 1), token.data.attributes.image_url);
  }
  return images;
}

/** #5 /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe} */
export const OhlcvSchema = z.object({
  data: z.object({
    id: z.string().optional(),
    type: z.string().optional(),
    attributes: z.object({ ohlcv_list: z.array(z.array(z.number()).min(6)) }),
  }),
  meta: z.unknown().optional(),
});

/** #6 /coins/{id}/market_chart */
export const MarketChartSchema = z.object({
  prices: z.array(z.tuple([z.number(), z.number()])),
  market_caps: z.array(z.tuple([z.number(), z.number()])).optional(),
  total_volumes: z.array(z.tuple([z.number(), z.number()])).optional(),
});

/** #7 /coins/list?include_platform=true */
export const CoinsListSchema = z.array(z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  platforms: z.record(z.string(), z.string().nullable()).optional(),
}));

// ---------- normalized outputs ----------
export interface TokenPrice { mint: string; priceUsd: number; reserveUsd: number | null; volume24hUsd: number | null; }
export interface Pool {
  address: string; dex: string; baseMint: string | null; quoteMint: string | null;
  basePriceUsd: number | null; quotePriceUsd: number | null;
  basePriceInQuote: number | null; quotePriceInBase: number | null;
  reserveUsd: number | null; volume24hUsd: number | null;
}
type PoolResult = CgResult<Pool[]> & { images: Map<string, string> };
export interface Candle { t: number; open: number; high: number; low: number; close: number; volume: number; }

export function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
/** GeckoTerminal ids look like "solana_<address>"; strip the network prefix. */
function stripNet(id: string | undefined | null): string | null {
  if (!id) return null;
  return id.startsWith(`${NETWORK}_`) ? id.slice(NETWORK.length + 1) : id;
}

export function normalizePools(raw: z.infer<typeof PoolListSchema>): Pool[] {
  return raw.data.map((p) => {
    const a = p.attributes;
    return {
      address: a.address,
      dex: stripNet(p.relationships.dex?.data?.id) ?? 'unknown',
      baseMint: stripNet(p.relationships.base_token?.data?.id),
      quoteMint: stripNet(p.relationships.quote_token?.data?.id),
      basePriceUsd: toNum(a.base_token_price_usd),
      quotePriceUsd: toNum(a.quote_token_price_usd),
      basePriceInQuote: toNum(a.base_token_price_quote_token),
      quotePriceInBase: toNum(a.quote_token_price_base_token),
      reserveUsd: toNum(a.reserve_in_usd),
      volume24hUsd: toNum(a.volume_usd?.h24),
    };
  });
}

// ---------- client ----------
export type FetchFn = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>;

export interface ClientOpts {
  plan?: CgPlan;
  apiKey?: string | null;
  fetchFn?: FetchFn;
  budget?: Budget;
  cacheDir?: string | null;      // null disables the disk cache
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export function planFromEnv(env: NodeJS.ProcessEnv = process.env): CgPlan {
  const p = (env.CG_PLAN ?? 'demo').toLowerCase();
  return p === 'pro' ? 'pro' : p === 'keyless' ? 'keyless' : 'demo';
}

export function baseUrl(plan: CgPlan): string {
  return plan === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
}
export function authHeader(plan: CgPlan, key: string | null): Record<string, string> {
  if (plan === 'keyless' || !key) return {};
  return plan === 'pro' ? { 'x-cg-pro-api-key': key } : { 'x-cg-demo-api-key': key };
}

interface CacheEntry { fetchedAt: string; path: string; body: unknown; }

export function createCoinGeckoClient(opts: ClientOpts = {}) {
  const plan = opts.plan ?? planFromEnv();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : (process.env.COINGECKO_API_KEY ?? null);
  if (plan !== 'keyless' && !apiKey) throw new Error('COINGECKO_API_KEY is not set (use npm run demo for the no-key path, or CG_PLAN=keyless)');
  const fetchFn: FetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
  const budget = opts.budget ?? createBudget();
  const cacheDir = opts.cacheDir === undefined ? 'data/cache' : opts.cacheDir;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 3;
  const baseBackoff = opts.baseBackoffMs ?? 1000;
  const headers = { accept: 'application/json', ...authHeader(plan, apiKey) };
  const stats = { httpCalls: 0, cacheHits: 0, staleServed: 0 };

  const cacheFile = (path: string) => cacheDir ? join(cacheDir, createHash('sha1').update(path).digest('hex').slice(0, 20) + '.json') : null;
  const readCache = (path: string): CacheEntry | null => {
    const f = cacheFile(path);
    if (!f || !existsSync(f)) return null;
    try { return JSON.parse(readFileSync(f, 'utf8')) as CacheEntry; } catch { return null; }
  };
  const writeCache = (path: string, body: unknown): string => {
    const fetchedAt = now().toISOString();
    const f = cacheFile(path);
    if (f && cacheDir) {
      mkdirSync(cacheDir, { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      // Only the key-free path and the body are stored; headers (with the key) never touch disk.
      writeFileSync(tmp, JSON.stringify({ fetchedAt, path, body } satisfies CacheEntry));
      renameSync(tmp, f);
    }
    return fetchedAt;
  };

  async function request<S extends z.ZodTypeAny>(path: string, schema: S, ttlMs: number): Promise<CgResult<z.infer<S>>> {
    const cached = readCache(path);
    const cachedParsed = cached ? schema.safeParse(cached.body) : null;
    const staleFallback = (err: Error): CgResult<z.infer<S>> => {
      if (cached && cachedParsed?.success) { stats.staleServed++; return { data: cachedParsed.data, stale: true, fromCache: true, fetchedAt: cached.fetchedAt }; }
      throw err;
    };
    if (cached && cachedParsed?.success && now().getTime() - Date.parse(cached.fetchedAt) < ttlMs) {
      stats.cacheHits++;
      return { data: cachedParsed.data, stale: false, fromCache: true, fetchedAt: cached.fetchedAt };
    }
    for (let attempt = 0; ; attempt++) {
      if (!budget.tryConsume()) return staleFallback(new BudgetExceededError(path));
      stats.httpCalls++;
      let res;
      try {
        res = await fetchFn(baseUrl(plan) + path, { headers });
      } catch {
        if (attempt < maxRetries) { await sleep(baseBackoff * 2 ** attempt); continue; }
        return staleFallback(new Error(`CoinGecko network error for ${path}`));
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt < maxRetries) {
          const ra = toNum(res.headers.get('retry-after'));
          await sleep(ra !== null ? Math.min(ra * 1000, 60_000) : baseBackoff * 2 ** attempt);
          continue;
        }
        return staleFallback(new CoinGeckoHttpError(res.status, path));
      }
      if (res.status !== 200) return staleFallback(new CoinGeckoHttpError(res.status, path));
      let body: unknown;
      // A 200 with an unreadable body is treated like any other failed fetch (stale cache or a body-free error).
      try { body = await res.json(); } catch { return staleFallback(new Error(`CoinGecko response for ${path} is not valid JSON`)); }
      const parsed = schema.safeParse(body);
      if (!parsed.success) return staleFallback(new Error(`CoinGecko response for ${path} failed validation: ${parsed.error.issues[0]?.message ?? 'invalid'}`));
      const fetchedAt = writeCache(path, body);
      return { data: parsed.data, stale: false, fromCache: false, fetchedAt };
    }
  }

  return {
    plan,
    budget,
    stats,
    request,

    /** #1 batched onchain USD price. Unknown/unpriced mints are dropped (CoinGecko omits them or returns null). */
    async tokenPrices(mints: string[]): Promise<CgResult<Map<string, TokenPrice>>> {
      if (mints.length === 0 || mints.length > 30) throw new Error('token_price takes 1..30 addresses');
      const path = `/onchain/simple/networks/${NETWORK}/token_price/${mints.join(',')}?include_total_reserve_in_usd=true&include_24hr_vol=true`;
      const r = await request(path, OnchainTokenPriceSchema, TTL.tokenPrice);
      const a = r.data.data.attributes;
      // Base58 is case-sensitive: only exact address matches are accepted.
      const wanted = new Set(mints);
      const out = new Map<string, TokenPrice>();
      for (const [k, v] of Object.entries(a.token_prices)) {
        const mint = wanted.has(k) ? k : undefined;
        const priceUsd = toNum(v);
        if (!mint || priceUsd === null) continue;
        out.set(mint, { mint, priceUsd, reserveUsd: toNum(a.total_reserve_in_usd?.[k]), volume24hUsd: toNum(a.h24_volume_usd?.[k]) });
      }
      return { ...r, data: out };
    },

    /** #2 aggregated USD price by coin id. */
    async simplePrices(ids: string[]): Promise<CgResult<Map<string, number>>> {
      const path = `/simple/price?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=usd`;
      const r = await request(path, SimplePriceSchema, TTL.simplePrice);
      const out = new Map<string, number>();
      for (const [id, v] of Object.entries(r.data)) if (typeof v.usd === 'number') out.set(id, v.usd);
      return { ...r, data: out };
    },

    /** #3 top pools for a token (page 1 = top 20). */
    async tokenPools(mint: string): Promise<PoolResult> {
      const path = `/onchain/networks/${NETWORK}/tokens/${mint}/pools?include=base_token,quote_token,dex&page=1`;
      const r = await request(path, PoolListSchema, TTL.tokenPools);
      return { ...r, data: normalizePools(r.data), images: poolTokenImages(r.data) };
    },

    /** #4 several pools in one call (max 30 addresses). */
    async poolsMulti(addresses: string[]): Promise<PoolResult> {
      if (addresses.length === 0 || addresses.length > 30) throw new Error('pools/multi takes 1..30 addresses');
      const path = `/onchain/networks/${NETWORK}/pools/multi/${addresses.join(',')}?include=base_token,quote_token,dex`;
      const r = await request(path, PoolListSchema, TTL.poolsMulti);
      return { ...r, data: normalizePools(r.data), images: poolTokenImages(r.data) };
    },

    /** #5 daily OHLCV of a pool, priced in the quote token (currency=token) for the given token side. */
    async poolOhlcvDay(pool: string, tokenMint: string, limit = 31): Promise<CgResult<Candle[]>> {
      const path = `/onchain/networks/${NETWORK}/pools/${pool}/ohlcv/day?aggregate=1&limit=${limit}&currency=token&token=${tokenMint}`;
      const r = await request(path, OhlcvSchema, TTL.poolOhlcv);
      const candles = r.data.data.attributes.ohlcv_list
        .map((c) => ({ t: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] }))
        .sort((x, y) => x.t - y.t);
      return { ...r, data: candles };
    },

    /** #6 daily USD history of a coin. Returns [ms, usd] pairs. */
    async marketChart(id: string, days = 31): Promise<CgResult<Array<[number, number]>>> {
      const path = `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
      const r = await request(path, MarketChartSchema, TTL.marketChart);
      return { ...r, data: r.data.prices };
    },

    /** #7 coin list with platforms; returns solana mint -> coin id for the requested mints. */
    async coinIdsForMints(mints: string[]): Promise<CgResult<Map<string, string>>> {
      const r = await request('/coins/list?include_platform=true', CoinsListSchema, TTL.coinsList);
      const want = new Set(mints);
      const out = new Map<string, string>();
      for (const c of r.data) {
        const m = c.platforms?.[NETWORK];
        if (m && want.has(m) && !out.has(m)) out.set(m, c.id);
      }
      return { ...r, data: out };
    },
  };
}

export type CoinGeckoClient = ReturnType<typeof createCoinGeckoClient>;
