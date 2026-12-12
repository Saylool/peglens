import type { TokenMeta } from './types';

export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

// TODO: fill coingeckoId for every token (Day-1: match mints via CoinGecko /coins/list?include_platform=true).
// Name labels are unverified (SPEC section 3).
export const TOKENS: TokenMeta[] = [
  { symbol: 'jitoSOL', name: 'Jito Staked SOL', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', kind: 'lst', coingeckoId: null, fairValueAccount: 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb', program: 'spl' },
  { symbol: 'BNSOL', name: 'Binance Staked SOL', mint: 'BNso1VUJnh4zcfpZa6986Ea66P6TCp59hvtNJ8b1X85', kind: 'lst', coingeckoId: null, fairValueAccount: 'Hr9pzexrBge3vgmBNRR8u42CNQgBXdHm4UkUN2DH4a7r', program: 'spl' },
  { symbol: 'bSOL', name: 'BlazeStake Staked SOL', mint: 'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1', kind: 'lst', coingeckoId: null, fairValueAccount: 'stk9ApL5HeVAwPLr3TLhDXdZS8ptVu7zp6ov8HFDuMi', program: 'spl' },
  { symbol: 'vSOL', name: 'The Vault Staked SOL', mint: 'vSoLxydx6akxyMD9XEcPvGYNGq6Nn66oqVb3UkGkei7', kind: 'lst', coingeckoId: null, fairValueAccount: 'Fu9BYC6tWBo1KMKaP3CFoKfRhqv9akmy3DuYwnCyWiyC', program: 'spl' },
  { symbol: 'JupSOL', name: 'Jupiter Staked SOL', mint: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', kind: 'lst', coingeckoId: null, fairValueAccount: '8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr', program: 'sanctum-single' },
  { symbol: 'hSOL', name: 'Helius Staked SOL', mint: 'he1iusmfkpAdwvxLNGV8Y1iSbj4rUy6yMhEA3fotn9A', kind: 'lst', coingeckoId: null, fairValueAccount: '3wK2g8ZdzAH8FJ7PKr2RcvGh7V9VYson5hrVsJM5Lmws', program: 'sanctum-multi' },
  { symbol: 'bbSOL', name: 'Bybit Staked SOL', mint: 'Bybit2vBJGhPF52GBdNaQfUJ6ZpThSgHBobjWZpLPb4B', kind: 'lst', coingeckoId: null, fairValueAccount: '2aMLkB5p5gVvCwKkdSo5eZAL1WwhZbxezQr1wxiynRhq', program: 'sanctum-multi' },
  { symbol: 'mSOL', name: 'Marinade Staked SOL', mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', kind: 'lst', coingeckoId: null, fairValueAccount: '8szGkuLTAux9XMgZ2vtY39jVSowEcpBfFfD8hXSEqdGC', program: 'marinade' },
  { symbol: 'USDC', name: 'USD Coin', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', kind: 'stable', coingeckoId: null, fairValueAccount: null, program: null },
  { symbol: 'USDT', name: 'Tether USD', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', kind: 'stable', coingeckoId: null, fairValueAccount: null, program: null },
  { symbol: 'PYUSD', name: 'PayPal USD', mint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', kind: 'stable', coingeckoId: null, fairValueAccount: null, program: null },
  { symbol: 'USDS', name: 'USDS', mint: 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', kind: 'stable', coingeckoId: null, fairValueAccount: null, program: null },
  { symbol: 'wSOL', name: 'Wrapped SOL', mint: WSOL_MINT, kind: 'ref', coingeckoId: null, fairValueAccount: null, program: null },
];
