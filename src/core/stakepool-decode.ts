// Minimal decoders for on-chain fair-value accounts.
// - SPL stake-pool layout (also used by the Sanctum single/multi validator forks), 611 bytes.
//   Field order follows @solana/spl-stake-pool StakePoolLayout (clients/js-legacy/src/layouts.ts);
//   the tail contains borsh Option / FutureEpoch fields, so it is read sequentially.
// - Marinade State account (Anchor, 8-byte discriminator). msol_price is at a fixed offset
//   because every field before it is fixed-size (see MARINADE_MSOL_PRICE_OFFSET).
import { PublicKey } from '@solana/web3.js';

export interface DecodedStakePool {
  accountType: number;
  poolMint: string;
  totalLamports: bigint;
  poolTokenSupply: bigint;
  lastUpdateEpoch: bigint;
  lastEpochPoolTokenSupply: bigint;
  lastEpochTotalLamports: bigint;
}

export interface DecodedMarinadeState {
  msolMint: string;
  msolSupply: bigint;
  msolPrice: bigint;
}

/** Fixed offsets verified against the SPL layout (SPEC section 3). */
export const SPL_OFFSETS = { poolMint: 162, totalLamports: 258, poolTokenSupply: 266, lastUpdateEpoch: 274 } as const;

/**
 * Marinade State offsets (liquid-staking-program, programs/marinade-finance/src/state/mod.rs):
 * 8 discriminator + 4 pubkeys (128) + 2 u8 bumps + u64 rent_exempt + Fee(u32) = 150;
 * StakeSystem 114 -> 264; ValidatorSystem 121 -> 385; LiqPool 111 -> 496;
 * available_reserve_balance u64 @496, msol_supply u64 @504, msol_price u64 @512.
 */
export const MARINADE_MSOL_MINT_OFFSET = 8;
/** Anchor account discriminator: sha256("account:State")[0..8]. */
export const MARINADE_STATE_DISCRIMINATOR = Uint8Array.from([0xd8, 0x92, 0x6b, 0x5e, 0x68, 0x4b, 0xb6, 0xb1]);
export const MARINADE_MSOL_SUPPLY_OFFSET = 504;
export const MARINADE_MSOL_PRICE_OFFSET = 512;
/** State::PRICE_DENOMINATOR = 0x1_0000_0000 */
export const MARINADE_PRICE_DENOMINATOR = 2n ** 32n;

class Reader {
  private view: DataView;
  constructor(private bytes: Uint8Array, public pos = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private need(n: number): void {
    if (this.pos + n > this.bytes.length) throw new Error(`stake pool decode: out of bounds at ${this.pos}+${n}`);
  }
  u8(): number { this.need(1); return this.bytes[this.pos++]; }
  u64(): bigint { this.need(8); const v = this.view.getBigUint64(this.pos, true); this.pos += 8; return v; }
  pubkey(): string { this.need(32); const k = new PublicKey(this.bytes.subarray(this.pos, this.pos + 32)); this.pos += 32; return k.toBase58(); }
  skip(n: number): void { this.need(n); this.pos += n; }
  fee(): void { this.skip(16); } // { denominator u64, numerator u64 }
  /** borsh Option<Pubkey>: u8 tag (0 = None, 1 = Some) + pubkey. */
  optionPubkey(): void { const tag = this.u8(); if (tag === 1) this.skip(32); else if (tag !== 0) throw new Error(`bad option tag ${tag}`); }
  /** FutureEpoch<Fee>: u8 tag (0 = None, 1 = One, 2 = Two) + fee when non-zero. */
  futureEpochFee(): void { const tag = this.u8(); if (tag === 1 || tag === 2) this.fee(); else if (tag !== 0) throw new Error(`bad future-epoch tag ${tag}`); }
}

export function decodeStakePool(data: Uint8Array): DecodedStakePool {
  const r = new Reader(data);
  const accountType = r.u8();
  r.skip(32 * 3); // manager, staker, stakeDepositAuthority
  r.skip(1); // stakeWithdrawBumpSeed
  r.skip(32 * 2); // validatorList, reserveStake
  const poolMint = r.pubkey();
  r.skip(32 * 2); // managerFeeAccount, tokenProgramId
  const totalLamports = r.u64();
  const poolTokenSupply = r.u64();
  const lastUpdateEpoch = r.u64();
  r.skip(8 + 8 + 32); // lockup
  r.fee(); // epochFee
  r.futureEpochFee(); // nextEpochFee
  r.optionPubkey(); // preferredDepositValidatorVoteAddress
  r.optionPubkey(); // preferredWithdrawValidatorVoteAddress
  r.fee(); // stakeDepositFee
  r.fee(); // stakeWithdrawalFee
  r.futureEpochFee(); // nextStakeWithdrawalFee
  r.u8(); // stakeReferralFee
  r.optionPubkey(); // solDepositAuthority
  r.fee(); // solDepositFee
  r.u8(); // solReferralFee
  r.optionPubkey(); // solWithdrawAuthority
  r.fee(); // solWithdrawalFee
  r.futureEpochFee(); // nextSolWithdrawalFee
  const lastEpochPoolTokenSupply = r.u64();
  const lastEpochTotalLamports = r.u64();
  return { accountType, poolMint, totalLamports, poolTokenSupply, lastUpdateEpoch, lastEpochPoolTokenSupply, lastEpochTotalLamports };
}

export function decodeMarinadeState(data: Uint8Array): DecodedMarinadeState {
  if (data.length < MARINADE_MSOL_PRICE_OFFSET + 8) throw new Error('marinade decode: account too short');
  if (!MARINADE_STATE_DISCRIMINATOR.every((b, i) => data[i] === b)) throw new Error('marinade decode: not a Marinade State account (discriminator mismatch)');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    msolMint: new PublicKey(data.subarray(MARINADE_MSOL_MINT_OFFSET, MARINADE_MSOL_MINT_OFFSET + 32)).toBase58(),
    msolSupply: view.getBigUint64(MARINADE_MSOL_SUPPLY_OFFSET, true),
    msolPrice: view.getBigUint64(MARINADE_MSOL_PRICE_OFFSET, true),
  };
}

/** Exact-ish ratio of two u64 values as a float (12 decimal digits kept before converting). */
export function ratio(num: bigint, den: bigint): number {
  if (den === 0n) throw new Error('ratio: zero denominator');
  const SCALE = 10n ** 12n;
  return Number((num * SCALE) / den) / 1e12;
}
