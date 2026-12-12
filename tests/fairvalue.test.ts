import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PublicKey } from '@solana/web3.js';
import { StakePoolLayout } from '@solana/spl-stake-pool';
import { TOKENS } from '../src/core/tokens';
import { decodeFairRate, getFairRates, type FairValueConnection } from '../src/core/fairvalue';
import { SPL_OFFSETS, decodeMarinadeState, decodeStakePool } from '../src/core/stakepool-decode';

interface AccountFixture { symbol: string; mint: string; address: string; owner: string; slot: number; epoch: number; dataBase64: string; }
const dir = join(__dirname, '..', 'data-fixtures', 'accounts');
const load = (symbol: string): AccountFixture => JSON.parse(readFileSync(join(dir, `${symbol}.json`), 'utf8'));
const bytes = (f: AccountFixture): Buffer => Buffer.from(f.dataBase64, 'base64');
const LSTS = TOKENS.filter((t) => t.kind === 'lst');
const STAKE_POOLS = LSTS.filter((t) => t.program !== 'marinade');

// Expected rates from the real mainnet fixtures (captured 2026-12-12, epoch 1112); SPEC section 3 values.
const EXPECTED: Record<string, number> = {
  jitoSOL: 1.316346, BNSOL: 1.144275, bSOL: 1.330718, vSOL: 1.184777,
  JupSOL: 1.224262, hSOL: 1.200661, bbSOL: 1.183825, mSOL: 1.423495,
};

describe('stake-pool decoder vs @solana/spl-stake-pool StakePoolLayout', () => {
  test.each(STAKE_POOLS.map((t) => t.symbol))('%s', (symbol) => {
    const f = load(symbol);
    const data = bytes(f);
    expect(data.length).toBe(611);
    const ours = decodeStakePool(data);
    const ref = StakePoolLayout.decode(data);
    expect(ours.accountType).toBe(ref.accountType);
    expect(ours.poolMint).toBe(ref.poolMint.toBase58());
    expect(ours.totalLamports.toString()).toBe(ref.totalLamports.toString());
    expect(ours.poolTokenSupply.toString()).toBe(ref.poolTokenSupply.toString());
    expect(ours.lastUpdateEpoch.toString()).toBe(ref.lastUpdateEpoch.toString());
    expect(ours.lastEpochTotalLamports.toString()).toBe(ref.lastEpochTotalLamports.toString());
    expect(ours.lastEpochPoolTokenSupply.toString()).toBe(ref.lastEpochPoolTokenSupply.toString());
    // fixed offsets from SPEC section 3
    expect(new PublicKey(data.subarray(SPL_OFFSETS.poolMint, SPL_OFFSETS.poolMint + 32)).toBase58()).toBe(f.mint);
    expect(data.readBigUInt64LE(SPL_OFFSETS.totalLamports)).toBe(ours.totalLamports);
    expect(data.readBigUInt64LE(SPL_OFFSETS.poolTokenSupply)).toBe(ours.poolTokenSupply);
    expect(data.readBigUInt64LE(SPL_OFFSETS.lastUpdateEpoch)).toBe(ours.lastUpdateEpoch);
  });
});

describe('fair rates from real fixtures', () => {
  test.each(LSTS.map((t) => t.symbol))('%s rate', (symbol) => {
    const f = load(symbol);
    const token = LSTS.find((t) => t.symbol === symbol)!;
    expect(f.owner).not.toBe('');
    const fr = decodeFairRate(token, bytes(f), f.epoch);
    expect(fr.rate).toBeCloseTo(EXPECTED[symbol], 6);
    expect(fr.mint).toBe(token.mint);
    expect(fr.source).toBe(token.fairValueAccount);
    expect(fr.currentEpoch).toBe(1112);
    if (token.program === 'marinade') {
      expect(fr.prevEpochRate).toBeNull();
    } else {
      expect(fr.prevEpochRate).not.toBeNull();
      // one epoch of staking yield: small positive growth
      const g = fr.rate / (fr.prevEpochRate as number) - 1;
      expect(g).toBeGreaterThan(0);
      expect(g).toBeLessThan(0.001);
    }
  });

  test('marinade msol_mint at offset 8 matches the mSOL mint', () => {
    expect(decodeMarinadeState(bytes(load('mSOL'))).msolMint).toBe('mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So');
  });

  test('stale flag when the pool was last updated before the current epoch', () => {
    const token = LSTS.find((t) => t.symbol === 'jitoSOL')!;
    const f = load('jitoSOL');
    expect(decodeFairRate(token, bytes(f), f.epoch).stale).toBe(false);
    const fr = decodeFairRate(token, bytes(f), f.epoch + 1);
    expect(fr.stale).toBe(true);
    expect(fr.lastUpdateEpoch).toBe(f.epoch);
  });

  test('rejects an account whose mint does not match the token', () => {
    const jito = LSTS.find((t) => t.symbol === 'jitoSOL')!;
    expect(() => decodeFairRate(jito, bytes(load('bSOL')), 1112)).toThrow(/mint mismatch/);
    const msol = LSTS.find((t) => t.symbol === 'mSOL')!;
    expect(() => decodeFairRate(msol, bytes(load('jitoSOL')), 1112)).toThrow();
  });
});

describe('getFairRates', () => {
  const byAddress = new Map(LSTS.map((t) => [t.fairValueAccount as string, load(t.symbol)]));
  let calls = { accounts: 0, epoch: 0 };
  const fake = (missing: string[] = []): FairValueConnection => ({
    getMultipleAccountsInfo: (async (keys: PublicKey[]) => {
      calls.accounts++;
      return keys.map((k) => {
        const f = byAddress.get(k.toBase58());
        if (!f || missing.includes(f.symbol)) return null;
        return { data: bytes(f), executable: false, lamports: 0, owner: new PublicKey(f.owner), rentEpoch: 0 };
      });
    }) as FairValueConnection['getMultipleAccountsInfo'],
    getEpochInfo: (async () => { calls.epoch++; return { epoch: 1112, slotIndex: 0, slotsInEpoch: 432000, absoluteSlot: 0 }; }) as FairValueConnection['getEpochInfo'],
  });

  test('one getMultipleAccounts + one getEpochInfo, all 8 LSTs, non-LSTs ignored', async () => {
    calls = { accounts: 0, epoch: 0 };
    const rates = await getFairRates(fake(), TOKENS);
    expect(calls).toEqual({ accounts: 1, epoch: 1 });
    expect(rates).toHaveLength(8);
    for (const fr of rates) {
      const sym = LSTS.find((t) => t.mint === fr.mint)!.symbol;
      expect(fr.rate).toBeCloseTo(EXPECTED[sym], 6);
      expect(fr.stale).toBe(false);
    }
  });

  test('missing account is skipped, others still returned', async () => {
    const rates = await getFairRates(fake(['hSOL']), TOKENS);
    expect(rates).toHaveLength(7);
    expect(rates.find((r) => r.mint === LSTS.find((t) => t.symbol === 'hSOL')!.mint)).toBeUndefined();
  });
});
