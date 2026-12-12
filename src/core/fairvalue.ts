// On-chain fair value (SOL per LST token) for the LSTs in TOKENS (SPEC sections 3 and 6).
import { PublicKey, type Connection, type EpochInfo } from '@solana/web3.js';
import type { FairRate, TokenMeta } from './types';
import { MARINADE_PRICE_DENOMINATOR, decodeMarinadeState, decodeStakePool, ratio } from './stakepool-decode';

/** The two RPC methods we use; lets tests pass a fixture-backed fake. */
export type FairValueConnection = Pick<Connection, 'getMultipleAccountsInfoAndContext' | 'getEpochInfo'>;

/** Expected owner program per TokenMeta.program (verified 12-12 by mainnet RPC). */
export const PROGRAM_IDS: Record<NonNullable<TokenMeta['program']>, string> = {
  spl: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy',
  'sanctum-single': 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn',
  'sanctum-multi': 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY',
  marinade: 'MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD',
};

/**
 * Sentinel for `FairRate.lastUpdateEpoch` when the account stores no update epoch (Marinade).
 * Freshness is 'unknown', not 'stale': such rates carry `stale: false` (no false warning) and
 * consumers must check `isFreshnessKnown()` before claiming the rate is current. Contract v1 has
 * no 'unknown' state, so the sentinel encodes it; see out file.
 */
export const FRESHNESS_UNKNOWN_EPOCH = -1;

export function isFreshnessKnown(fr: Pick<FairRate, 'lastUpdateEpoch'>): boolean {
  return fr.lastUpdateEpoch !== FRESHNESS_UNKNOWN_EPOCH;
}

/**
 * Epoch that contains `slot`, derived from an epoch-info reading (mainnet has no warmup, so
 * every epoch has `slotsInEpoch` slots). Used to tie the account read to its own bank's epoch.
 */
export function epochForSlot(epochInfo: Pick<EpochInfo, 'epoch' | 'slotIndex' | 'slotsInEpoch' | 'absoluteSlot'>, slot: number): number {
  const start = epochInfo.absoluteSlot - epochInfo.slotIndex;
  return epochInfo.epoch + Math.floor((slot - start) / epochInfo.slotsInEpoch);
}

/**
 * Decode one fair-value account into a FairRate. Throws if the account does not match the token
 * (wrong owner when `owner` is given, wrong account type, discriminator or mint).
 */
export function decodeFairRate(token: TokenMeta, data: Uint8Array, currentEpoch: number, owner?: string): FairRate {
  if (!token.fairValueAccount || !token.program) throw new Error(`${token.symbol}: no fair-value account`);
  if (owner !== undefined && owner !== PROGRAM_IDS[token.program]) throw new Error(`${token.symbol}: owner mismatch (${owner})`);
  if (token.program === 'marinade') {
    const s = decodeMarinadeState(data);
    if (s.msolMint !== token.mint) throw new Error(`${token.symbol}: marinade msol_mint mismatch (${s.msolMint})`);
    // Marinade State stores no epoch for the msol_price update (StakeSystem.last_update_epoch is
    // commented out in the source) and no previous-epoch rate: freshness unknown, not stale.
    return {
      mint: token.mint,
      rate: ratio(s.msolPrice, MARINADE_PRICE_DENOMINATOR),
      prevEpochRate: null,
      lastUpdateEpoch: FRESHNESS_UNKNOWN_EPOCH,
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

export interface FairRatesResult {
  rates: FairRate[];
  /** Context slot of the getMultipleAccounts read. */
  slot: number;
  /** Epoch containing `slot` (what every FairRate.currentEpoch is set to). */
  epoch: number;
  /** Raw getEpochInfo reading; may be from a slightly different bank than `slot`. */
  epochInfo: EpochInfo;
}

/**
 * Fetch fair rates with one getMultipleAccounts + one getEpochInfo call. The current epoch is the
 * epoch of the account read's context slot (not of the separate epoch-info bank), so a read that
 * straddles an epoch boundary is still flagged correctly. Missing, foreign or undecodable accounts
 * are skipped with a warning so one broken pool does not break the snapshot.
 */
export async function getFairRatesWithContext(conn: FairValueConnection, tokens: TokenMeta[]): Promise<FairRatesResult> {
  const targets = tokens.filter((t) => t.kind === 'lst' && t.fairValueAccount && t.program);
  const keys = targets.map((t) => new PublicKey(t.fairValueAccount as string));
  const [res, epochInfo] = await Promise.all([conn.getMultipleAccountsInfoAndContext(keys, 'confirmed'), conn.getEpochInfo('confirmed')]);
  const slot = res.context.slot;
  const epoch = epochForSlot(epochInfo, slot);
  if (epoch !== epochInfo.epoch) console.warn(`fairvalue: account slot ${slot} is in epoch ${epoch}, epoch info said ${epochInfo.epoch}; using ${epoch}`);
  const rates: FairRate[] = [];
  targets.forEach((t, i) => {
    const acc = res.value[i];
    if (!acc) { console.warn(`fairvalue: ${t.symbol} account not found`); return; }
    try {
      rates.push(decodeFairRate(t, acc.data, epoch, acc.owner.toBase58()));
    } catch (e) {
      console.warn(`fairvalue: ${t.symbol} decode failed: ${(e as Error).message}`);
    }
  });
  return { rates, slot, epoch, epochInfo };
}

export async function getFairRates(conn: FairValueConnection, tokens: TokenMeta[]): Promise<FairRate[]> {
  return (await getFairRatesWithContext(conn, tokens)).rates;
}
