import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PublicKey } from '@solana/web3.js';
import { StakePoolLayout } from '@solana/spl-stake-pool';
import { TOKENS } from '../src/core/tokens';
import { FRESHNESS_UNKNOWN_EPOCH, PROGRAM_IDS, decodeFairRate, epochForSlot, getFairRates, getFairRatesWithContext, isFreshnessKnown, type FairValueConnection } from '../src/core/fairvalue';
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

// Literal expected identity per fixture (independent of TOKENS / PROGRAM_IDS).
const IDENTITY: Record<string, { address: string; owner: string }> = {
  jitoSOL: { address: 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb', owner: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy' },
  BNSOL: { address: 'Hr9pzexrBge3vgmBNRR8u42CNQgBXdHm4UkUN2DH4a7r', owner: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy' },
  bSOL: { address: 'stk9ApL5HeVAwPLr3TLhDXdZS8ptVu7zp6ov8HFDuMi', owner: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy' },
  vSOL: { address: 'Fu9BYC6tWBo1KMKaP3CFoKfRhqv9akmy3DuYwnCyWiyC', owner: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy' },
  JupSOL: { address: '8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr', owner: 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn' },
  hSOL: { address: '3wK2g8ZdzAH8FJ7PKr2RcvGh7V9VYson5hrVsJM5Lmws', owner: 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY' },
  bbSOL: { address: '2aMLkB5p5gVvCwKkdSo5eZAL1WwhZbxezQr1wxiynRhq', owner: 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY' },
  mSOL: { address: '8szGkuLTAux9XMgZ2vtY39jVSowEcpBfFfD8hXSEqdGC', owner: 'MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD' },
};

describe('fixture identity', () => {
  test.each(LSTS.map((t) => t.symbol))('%s address + owner', (symbol) => {
    const f = load(symbol);
    const token = LSTS.find((t) => t.symbol === symbol)!;
    expect(f.address).toBe(IDENTITY[symbol].address);
    expect(f.owner).toBe(IDENTITY[symbol].owner);
    expect(token.fairValueAccount).toBe(IDENTITY[symbol].address);
    expect(PROGRAM_IDS[token.program!]).toBe(IDENTITY[symbol].owner);
    // owner-checked decode succeeds with the real owner
    expect(() => decodeFairRate(token, bytes(f), f.epoch, f.owner)).not.toThrow();
  });
});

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
    const fr = decodeFairRate(token, bytes(f), f.epoch);
    expect(fr.rate).toBeCloseTo(EXPECTED[symbol], 6);
    expect(fr.mint).toBe(token.mint);
    expect(fr.source).toBe(token.fairValueAccount);
    expect(fr.currentEpoch).toBe(1112);
    if (token.program === 'marinade') {
      expect(fr.prevEpochRate).toBeNull();
      expect(fr.lastUpdateEpoch).toBe(FRESHNESS_UNKNOWN_EPOCH);
      expect(fr.stale).toBe(false); // unknown, not stale
      expect(isFreshnessKnown(fr)).toBe(false);
    } else {
      expect(fr.lastUpdateEpoch).toBe(1112);
      expect(fr.stale).toBe(false);
      expect(isFreshnessKnown(fr)).toBe(true);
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

  test('marinade freshness stays unknown (not stale, not RPC-derived) at any epoch', () => {
    const msol = LSTS.find((t) => t.symbol === 'mSOL')!;
    const data = bytes(load('mSOL'));
    for (const e of [1112, 1113, 2000]) {
      const fr = decodeFairRate(msol, data, e);
      expect(fr.lastUpdateEpoch).toBe(-1);
      expect(isFreshnessKnown(fr)).toBe(false);
      expect(fr.stale).toBe(false);
      expect(fr.rate).toBeCloseTo(1.423495, 6);
    }
  });

  test('marinade discriminator is checked', () => {
    const msol = LSTS.find((t) => t.symbol === 'mSOL')!;
    const data = Buffer.from(bytes(load('mSOL')));
    data[0] ^= 0xff;
    expect(() => decodeFairRate(msol, data, 1112)).toThrow(/discriminator/);
  });

  test('owner mismatch is rejected', () => {
    const jup = LSTS.find((t) => t.symbol === 'JupSOL')!;
    expect(() => decodeFairRate(jup, bytes(load('JupSOL')), 1112, IDENTITY.jitoSOL.owner)).toThrow(/owner mismatch/);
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
  // Epoch 1112 started at slot 480384000 (432000 slots per epoch); fixture read at slot 480621920.
  const EPOCH_START = 480384000;
  interface FakeOpts { missing?: string[]; corrupt?: string[]; wrongOwner?: string[]; accountSlot?: number; epochInfoSlot?: number; }
  const fake = (o: FakeOpts = {}): FairValueConnection => ({
    getMultipleAccountsInfoAndContext: (async (keys: PublicKey[]) => {
      calls.accounts++;
      return {
        context: { slot: o.accountSlot ?? 480621920 },
        value: keys.map((k) => {
          const f = byAddress.get(k.toBase58());
          if (!f || o.missing?.includes(f.symbol)) return null;
          const data = Buffer.from(bytes(f));
          if (o.corrupt?.includes(f.symbol)) data.fill(0, 0, 200);
          const owner = o.wrongOwner?.includes(f.symbol) ? '11111111111111111111111111111111' : f.owner;
          return { data, executable: false, lamports: 0, owner: new PublicKey(owner), rentEpoch: 0 };
        }),
      };
    }) as FairValueConnection['getMultipleAccountsInfoAndContext'],
    getEpochInfo: (async () => {
      calls.epoch++;
      const abs = o.epochInfoSlot ?? 480621920;
      const epoch = 1112 + Math.floor((abs - EPOCH_START) / 432000);
      return { epoch, slotIndex: (abs - EPOCH_START) % 432000, slotsInEpoch: 432000, absoluteSlot: abs };
    }) as FairValueConnection['getEpochInfo'],
  });

  test('one getMultipleAccounts + one getEpochInfo, all 8 LSTs, non-LSTs ignored', async () => {
    calls = { accounts: 0, epoch: 0 };
    const res = await getFairRatesWithContext(fake(), TOKENS);
    expect(calls).toEqual({ accounts: 1, epoch: 1 });
    expect(res.slot).toBe(480621920);
    expect(res.epoch).toBe(1112);
    expect(res.rates).toHaveLength(8);
    for (const fr of res.rates) {
      const sym = LSTS.find((t) => t.mint === fr.mint)!.symbol;
      expect(fr.rate).toBeCloseTo(EXPECTED[sym], 6);
      expect(fr.stale).toBe(false);
      expect(isFreshnessKnown(fr)).toBe(sym !== 'mSOL');
    }
  });

  test('missing, corrupt and foreign-owner accounts are skipped, good ones still returned', async () => {
    const rates = await getFairRates(fake({ missing: ['hSOL'], corrupt: ['bSOL'], wrongOwner: ['JupSOL'] }), TOKENS);
    const syms = rates.map((r) => LSTS.find((t) => t.mint === r.mint)!.symbol).sort();
    expect(syms).toEqual(['BNSOL', 'bbSOL', 'jitoSOL', 'mSOL', 'vSOL']);
  });

  test('epoch comes from the account read slot when the epoch-info bank is across a boundary', async () => {
    // accounts read in epoch 1113 (first slot), epoch info answered from the last slot of 1112
    const res = await getFairRatesWithContext(fake({ accountSlot: EPOCH_START + 432000, epochInfoSlot: EPOCH_START + 431999 }), TOKENS);
    expect(res.epochInfo.epoch).toBe(1112);
    expect(res.epoch).toBe(1113);
    const jito = res.rates.find((r) => r.mint === LSTS[0].mint)!;
    expect(jito.currentEpoch).toBe(1113);
    expect(jito.stale).toBe(true);
    // and the reverse direction
    const back = await getFairRatesWithContext(fake({ accountSlot: EPOCH_START + 431999, epochInfoSlot: EPOCH_START + 432000 }), TOKENS);
    expect(back.epoch).toBe(1112);
    expect(back.rates.find((r) => r.mint === LSTS[0].mint)!.stale).toBe(false);
  });

  test('epochForSlot', () => {
    const info = { epoch: 1112, slotIndex: 237920, slotsInEpoch: 432000, absoluteSlot: 480621920 };
    expect(epochForSlot(info, 480384000)).toBe(1112);
    expect(epochForSlot(info, 480383999)).toBe(1111);
    expect(epochForSlot(info, 480816000)).toBe(1113);
  });
});
