// On-chain fair value (SOL per LST token) for the LSTs in TOKENS (SPEC sections 3 and 6).
import { PublicKey, type Connection } from '@solana/web3.js';
import type { FairRate, TokenMeta } from './types';
import { MARINADE_PRICE_DENOMINATOR, decodeMarinadeState, decodeStakePool, ratio } from './stakepool-decode';

/** The two RPC methods we use; lets tests pass a fixture-backed fake. */
export type FairValueConnection = Pick<Connection, 'getMultipleAccountsInfo' | 'getEpochInfo'>;

/** Decode one fair-value account into a FairRate. Throws if the account does not match the token. */
export function decodeFairRate(token: TokenMeta, data: Uint8Array, currentEpoch: number): FairRate {
  if (!token.fairValueAccount || !token.program) throw new Error(`${token.symbol}: no fair-value account`);
  if (token.program === 'marinade') {
    const s = decodeMarinadeState(data);
    if (s.msolMint !== token.mint) throw new Error(`${token.symbol}: marinade msol_mint mismatch (${s.msolMint})`);
    // Marinade State stores no price-update epoch; msol_price is refreshed by the update cranks
    // every epoch, so it is reported as current and prevEpochRate is unknown.
    return {
      mint: token.mint,
      rate: ratio(s.msolPrice, MARINADE_PRICE_DENOMINATOR),
      prevEpochRate: null,
      lastUpdateEpoch: currentEpoch,
      currentEpoch,
      stale: false,
      source: token.fairValueAccount,
    };
  }
  const p = decodeStakePool(data);
  if (p.accountType !== 1) throw new Error(`${token.symbol}: not a stake pool account (type ${p.accountType})`);
  if (p.poolMint !== token.mint) throw new Error(`${token.symbol}: pool mint mismatch (${p.poolMint})`);
  const lastUpdateEpoch = Number(p.lastUpdateEpoch);
  return {
    mint: token.mint,
    rate: ratio(p.totalLamports, p.poolTokenSupply),
    prevEpochRate: p.lastEpochPoolTokenSupply > 0n ? ratio(p.lastEpochTotalLamports, p.lastEpochPoolTokenSupply) : null,
    lastUpdateEpoch,
    currentEpoch,
    stale: lastUpdateEpoch < currentEpoch,
    source: token.fairValueAccount,
  };
}

/**
 * Fetch fair rates for every token that has a fair-value account, using one getMultipleAccounts
 * call plus one getEpochInfo call. Tokens whose account is missing or fails to decode are skipped
 * (a warning is logged) so one broken pool does not break the snapshot.
 */
export async function getFairRates(conn: FairValueConnection, tokens: TokenMeta[]): Promise<FairRate[]> {
  const targets = tokens.filter((t) => t.kind === 'lst' && t.fairValueAccount && t.program);
  if (targets.length === 0) return [];
  const keys = targets.map((t) => new PublicKey(t.fairValueAccount as string));
  const [accounts, epochInfo] = await Promise.all([conn.getMultipleAccountsInfo(keys, 'confirmed'), conn.getEpochInfo('confirmed')]);
  const out: FairRate[] = [];
  targets.forEach((t, i) => {
    const acc = accounts[i];
    if (!acc) { console.warn(`fairvalue: ${t.symbol} account not found`); return; }
    try {
      out.push(decodeFairRate(t, acc.data, epochInfo.epoch));
    } catch (e) {
      console.warn(`fairvalue: ${t.symbol} decode failed: ${(e as Error).message}`);
    }
  });
  return out;
}
