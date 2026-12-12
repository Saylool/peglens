// Request path -> fixture file name (relative to data-fixtures/coingecko/). Shared by build-fixtures.ts and tests.
/** Maps a request path to the fixture file (also used by tests/coingecko.test.ts). */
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

