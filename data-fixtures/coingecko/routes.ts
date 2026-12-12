// Strict fixture server for the CoinGecko endpoints we use. Shared by build-fixtures.ts and the tests.
// It enforces the request contract (path, required query params, units, direction, batch limits) and
// answers only what was asked (requested addresses/ids, newest `limit` candles). A wrong request gets
// HTTP 400 with the reason, so a client change such as dropping currency=token fails the tests.

export interface FixtureReply { status: number; body: unknown; reason?: string }
type Read = (rel: string) => unknown | null;

const bad = (reason: string): FixtureReply => ({ status: 400, body: { error: reason }, reason });
const need = (q: URLSearchParams, k: string, v: string): string | null => (q.get(k) === v ? null : `${k} must be ${v} (got ${q.get(k)})`);

/** Path (without query) -> fixture file. */
export function fixturePath(path: string): string | null {
  const p = path.split('?')[0];
  let m: RegExpMatchArray | null;
  if (p.startsWith('/onchain/simple/networks/solana/token_price/')) return 'onchain-token-price.json';
  if (p === '/simple/price') return 'simple-price.json';
  if (p.startsWith('/onchain/networks/solana/pools/multi/')) return 'pools-multi.json';
  if ((m = p.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)\/pools$/))) return `token-pools/${m[1]}.json`;
  if ((m = p.match(/^\/onchain\/networks\/solana\/pools\/([^/]+)\/ohlcv\/day$/))) return `ohlcv/${m[1]}.json`;
  if ((m = p.match(/^\/coins\/([^/]+)\/market_chart$/))) return `market-chart/${m[1]}.json`;
  if (p === '/coins/list') return 'coins-list.json';
  return null;
}

/** Full request URL or path -> validated fixture reply. */
export function fixtureReply(urlOrPath: string, read: Read): FixtureReply {
  const u = new URL(urlOrPath.replace(/^https:\/\/[^/]+\/api\/v3/, ''), 'http://x');
  const p = decodeURIComponent(u.pathname);
  const q = u.searchParams;
  const rel = fixturePath(p);
  if (!rel) return { status: 404, body: { error: 'unknown endpoint' }, reason: 'unknown endpoint' };
  const body = read(rel) as any;
  if (body === null || body === undefined) return { status: 404, body: { error: 'no fixture' }, reason: `no fixture ${rel}` };
  let err: string | null = null;

  if (rel === 'onchain-token-price.json') {
    const addrs = p.split('/').pop()!.split(',');
    if (addrs.length < 1 || addrs.length > 30) return bad('token_price takes 1..30 addresses');
    if ((err = need(q, 'include_total_reserve_in_usd', 'true') ?? need(q, 'include_24hr_vol', 'true'))) return bad(err);
    const pick = (m: Record<string, unknown> | undefined) => m && Object.fromEntries(Object.entries(m).filter(([k]) => addrs.includes(k)));
    const a = body.data.attributes;
    return { status: 200, body: { data: { ...body.data, attributes: { ...a, token_prices: pick(a.token_prices), total_reserve_in_usd: pick(a.total_reserve_in_usd), h24_volume_usd: pick(a.h24_volume_usd) } } } };
  }
  if (rel === 'simple-price.json') {
    if ((err = need(q, 'vs_currencies', 'usd'))) return bad(err);
    const ids = (q.get('ids') ?? '').split(',').filter(Boolean);
    if (!ids.length) return bad('ids required');
    return { status: 200, body: Object.fromEntries(Object.entries(body).filter(([k]) => ids.includes(k))) };
  }
  if (rel.startsWith('token-pools/')) {
    if ((err = need(q, 'include', 'base_token,quote_token,dex') ?? need(q, 'page', '1'))) return bad(err);
    return { status: 200, body };
  }
  if (rel === 'pools-multi.json') {
    const addrs = p.split('/').pop()!.split(',');
    if (addrs.length < 1 || addrs.length > 30) return bad('pools/multi takes 1..30 addresses');
    if ((err = need(q, 'include', 'base_token,quote_token,dex'))) return bad(err);
    return { status: 200, body: { ...body, data: body.data.filter((x: { attributes: { address: string } }) => addrs.includes(x.attributes.address)) } };
  }
  if (rel.startsWith('ohlcv/')) {
    if ((err = need(q, 'aggregate', '1') ?? need(q, 'currency', 'token'))) return bad(err);
    const token = q.get('token');
    const sides = [body.meta?.base?.address, body.meta?.quote?.address];
    if (!token || !sides.includes(token)) return bad(`token must be one of the pool's token addresses (got ${token})`);
    if (token !== body.meta.base.address) return bad('fixture only holds the base-token direction');
    const limit = Number(q.get('limit') ?? 100);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return bad('limit must be 1..1000');
    const list = body.data.attributes.ohlcv_list as number[][]; // newest first, like the API
    return { status: 200, body: { ...body, data: { ...body.data, attributes: { ohlcv_list: list.slice(0, limit) } } } };
  }
  if (rel.startsWith('market-chart/')) {
    if ((err = need(q, 'vs_currency', 'usd') ?? need(q, 'days', '31') ?? need(q, 'interval', 'daily'))) return bad(err);
    return { status: 200, body };
  }
  if (rel === 'coins-list.json') {
    if ((err = need(q, 'include_platform', 'true'))) return bad(err);
    return { status: 200, body };
  }
  return { status: 200, body };
}
