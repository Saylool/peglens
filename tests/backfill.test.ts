import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { EpochSchedule } from '@solana/web3.js';
import { backfillFairValue, epochGrowth, epochStartMs, loadBackfillTiming, type BackfillConnection, type EpochTiming } from '../src/core/backfill';
import { decodeFairRate } from '../src/core/fairvalue';
import { TOKENS } from '../src/core/tokens';

const DAY = 86_400_000;
// Independently supplied epoch boundary times: epoch 1112 started 2026-12-11T00:00Z, epochs last
// exactly 25 h (not derived from any slot-time constant in production code).
const E = 1112;
const T1112 = Date.parse('2026-12-11T00:00:00Z');
const EPOCH_MS = 25 * 3_600_000;
const starts = Array.from({ length: 18 }, (_, k) => T1112 - k * EPOCH_MS); // index k = epoch 1112-k
const timing: EpochTiming = { epoch: E, slotIndex: 216000, slotsInEpoch: 432000, nowMs: T1112 + 12 * 3_600_000, epochStartsMs: starts };

// jitoSOL anchors from the 2026-12-12 fixture
const jito = { rate: 1.316346320771, prevEpochRate: 1.31615851864, lastUpdateEpoch: E, currentEpoch: E };

describe('backfillFairValue (fresh anchor)', () => {
  const pts = backfillFairValue(jito, timing);

  test('17 points; k = 0 returns R0 with zero band at the start of its epoch', () => {
    expect(pts).toHaveLength(17);
    const last = pts[pts.length - 1];
    expect(last.fairRate).toBe(jito.rate);
    expect(last.errorBandPct).toBe(0);
    expect(last.t).toBe('2026-12-11T00:00:00.000Z');
  });

  test('k = 1 reproduces the on-chain previous-epoch rate R1', () => {
    expect(pts[pts.length - 2].fairRate).toBeCloseTo(jito.prevEpochRate, 12);
  });

  test('dates come from the supplied boundary times', () => {
    expect(pts.map((p) => Date.parse(p.t))).toEqual(starts.slice(0, 17).reverse());
    expect(pts[0].t).toBe('2026-11-24T08:00:00.000Z'); // 1112 start minus 16 x 25 h
  });

  test('monotonic: fair rate rises and time advances oldest -> newest', () => {
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].fairRate as number).toBeGreaterThan(pts[i - 1].fairRate as number);
      expect(Date.parse(pts[i].t)).toBeGreaterThan(Date.parse(pts[i - 1].t));
    }
  });

  test('error band grows: literal 0.01 % at k = 1 and 0.16 % at k = 16', () => {
    for (let i = 1; i < pts.length; i++) expect(pts[i - 1].errorBandPct as number).toBeGreaterThan(pts[i].errorBandPct as number);
    expect(pts[pts.length - 2].errorBandPct).toBeCloseTo(0.01, 12);
    expect(pts[0].errorBandPct).toBeCloseTo(0.16, 12);
  });

  test('all points are modeled and carry no market data', () => {
    for (const p of pts) {
      expect(p.kind).toBe('modeled');
      expect(p.marketRate).toBeNull();
      expect(p.discountPct).toBeNull();
    }
  });

  test('no previous-epoch anchor -> empty modeled series', () => {
    expect(backfillFairValue({ ...jito, prevEpochRate: null }, timing)).toEqual([]);
  });

  test('unknown freshness (Marinade sentinel -1) -> empty modeled series', () => {
    expect(backfillFairValue({ rate: 1.4235, prevEpochRate: 1.423, lastUpdateEpoch: -1, currentEpoch: E }, timing)).toEqual([]);
  });

  test('anchor newer than the timing epoch (boundary straddle) -> empty, no throw', () => {
    expect(backfillFairValue({ ...jito, lastUpdateEpoch: E + 1, currentEpoch: E + 1 }, timing)).toEqual([]);
  });
});

describe('epoch rollover with unchanged account bytes (decoder -> backfill)', () => {
  const token = TOKENS.find((t) => t.symbol === 'jitoSOL')!;
  const f = JSON.parse(readFileSync(join(__dirname, '..', 'data-fixtures', 'accounts', 'jitoSOL.json'), 'utf8'));
  const data = Buffer.from(f.dataBase64, 'base64');
  const fresh = decodeFairRate(token, data, 1112);
  const stale = decodeFairRate(token, data, 1113);
  const timing1113: EpochTiming = { ...timing, epoch: 1113, epochStartsMs: [T1112 + EPOCH_MS, ...starts] };

  test('stale SPL anchor stays in epoch 1112: identical points before and after the rollover', () => {
    expect(stale.stale).toBe(true);
    expect(stale.lastUpdateEpoch).toBe(1112);
    const before = backfillFairValue(fresh, timing);
    const after = backfillFairValue(stale, timing1113);
    expect(after).toEqual(before);
    expect(after[after.length - 1].t).toBe('2026-12-11T00:00:00.000Z');
  });

  test('without a resolved start-time array the estimate also keeps the anchor epoch', () => {
    const est: EpochTiming = { epoch: 1113, slotIndex: 1000, slotsInEpoch: 432000, nowMs: T1112 + EPOCH_MS + 1000 * 200, msPerSlot: 200 };
    const pts = backfillFairValue(stale, est);
    expect(pts).toHaveLength(17);
    // newest point = start of 1112 = start of 1113 minus one epoch of 200 ms slots
    expect(Date.parse(pts[16].t)).toBe(T1112 + EPOCH_MS - 432000 * 200);
  });

  test('a short resolved array truncates instead of extrapolating', () => {
    const pts = backfillFairValue(stale, { ...timing1113, epochStartsMs: timing1113.epochStartsMs!.slice(0, 5) });
    expect(pts).toHaveLength(4); // epochs 1112..1109 (indexes 1..4)
  });
});

describe('loadBackfillTiming', () => {
  // Normal schedule (no warmup) shaped like mainnet: 432000 slots, epoch 1112 starts at 480384000.
  const schedule = new EpochSchedule(432000, 432000, false, 0, 0);
  const first = (e: number) => schedule.getFirstSlotInEpoch(e);

  test('uses observed block times at boundary slots, retries skipped slots, flags estimates', async () => {
    expect(first(1112)).toBe(480384000);
    const requested: number[] = [];
    // Observed: epoch 1112 at T1112, epoch 1110 boundary slot skipped (next slot answers), epoch 1111 unavailable.
    const t1110 = T1112 - 2 * EPOCH_MS;
    const conn: BackfillConnection = {
      getEpochSchedule: async () => schedule,
      getBlockTime: async (slot: number) => {
        requested.push(slot);
        if (slot === first(1112)) return T1112 / 1000;
        if (slot === first(1110)) throw new Error('Slot was skipped');
        if (slot === first(1110) + 1) return t1110 / 1000;
        return null;
      },
    };
    const tm = await loadBackfillTiming(conn, { epoch: 1112, slotIndex: 237920, slotsInEpoch: 432000, absoluteSlot: 480621920 }, T1112 + 3_600_000, 2);
    expect(tm.epoch).toBe(1112);
    expect(requested).toContain(first(1110) + 1);
    expect(tm.epochStartsMs).toHaveLength(3);
    expect(tm.epochStartsMs![0]).toBe(T1112);
    expect(tm.epochStartsMs![2]).toBe(t1110);
    expect(tm.epochStartEstimated).toEqual([false, true, false]);
    // observed average slot time: 50 h over 864000 slots = 208.33 ms
    expect(tm.msPerSlot).toBeCloseTo((2 * EPOCH_MS) / 864000, 9);
    // missing 1111 interpolated from the nearest observation with the observed slot time
    expect(tm.epochStartsMs![1]).toBeCloseTo(T1112 - EPOCH_MS, 3);
  });

  test('default covers 16 epochs plus one stale epoch, and feeds backfill dates', async () => {
    const conn: BackfillConnection = {
      getEpochSchedule: async () => schedule,
      getBlockTime: async (slot: number) => (T1112 - ((first(1112) - slot) / 432000) * EPOCH_MS) / 1000,
    };
    const tm = await loadBackfillTiming(conn, { epoch: 1112, slotIndex: 237920, slotsInEpoch: 432000 }, T1112 + 3_600_000);
    expect(tm.epochStartsMs).toHaveLength(18);
    expect(tm.epochStartEstimated!.every((x) => !x)).toBe(true);
    expect(backfillFairValue(jito, tm).map((p) => Date.parse(p.t))).toEqual(starts.slice(0, 17).reverse());
  });

  test('no observations at all: estimates from now and the default slot time, all flagged', async () => {
    const conn: BackfillConnection = { getEpochSchedule: async () => schedule, getBlockTime: async () => null };
    const tm = await loadBackfillTiming(conn, { epoch: 1112, slotIndex: 1000, slotsInEpoch: 432000, absoluteSlot: first(1112) + 1000 }, 1_000_000_000, 1);
    expect(tm.epochStartEstimated).toEqual([true, true]);
    expect(tm.epochStartsMs![0]).toBe(1_000_000_000 - 1000 * 400);
  });

  test('rejects a bad epochsBack', async () => {
    const conn: BackfillConnection = { getEpochSchedule: async () => schedule, getBlockTime: async () => null };
    await expect(loadBackfillTiming(conn, { epoch: 1, slotIndex: 0, slotsInEpoch: 432000 }, 0, -1)).rejects.toThrow(RangeError);
  });
});

test('epochGrowth and epochStartMs fallback', () => {
  expect(epochGrowth(1.1, 1.0)).toBeCloseTo(0.1, 12);
  expect(epochGrowth(1.1, null)).toBeNull();
  expect(epochGrowth(1.1, 0)).toBeNull();
  const t: EpochTiming = { slotIndex: 216000, slotsInEpoch: 432000, nowMs: 1e12, msPerSlot: 250 };
  expect(epochStartMs(t, 0)).toBe(1e12 - 216000 * 250);
  expect(epochStartMs(t, 1)).toBe(1e12 - (216000 + 432000) * 250);
  expect(epochStartMs(timing, 3)).toBe(starts[3]);
});

describe('R2 fallback dating', () => {
  const schedule = new EpochSchedule(432000, 432000, false, 0, 0);
  const first = (e: number) => schedule.getFirstSlotInEpoch(e);
  const isChronological = (ms: readonly number[]) => ms.every((t, k) => k === 0 || t < ms[k - 1]); // index k = older

  test('single observation ahead of the local clock (negative duration) is rejected, dates stay chronological', async () => {
    // jury case: slot index 1, boundary slot skipped, next slot's block time 1 s ahead of the clock, older times missing
    const nowMs = Date.parse('2026-12-12T12:00:00Z');
    const conn: BackfillConnection = {
      getEpochSchedule: async () => schedule,
      getBlockTime: async (slot: number) => {
        if (slot === first(1112)) throw new Error('Slot was skipped');
        if (slot === first(1112) + 1) return (nowMs + 1000) / 1000;
        return null;
      },
    };
    const tm = await loadBackfillTiming(conn, { epoch: 1112, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: first(1112) + 1 }, nowMs, 2);
    expect(tm.msPerSlot).toBeGreaterThan(0);
    expect(tm.epochStartsMs![0]).toBe(nowMs + 1000);
    expect(isChronological(tm.epochStartsMs!)).toBe(true);
    for (const t of tm.epochStartsMs!.slice(1)) expect(t).toBeLessThan(nowMs);
    expect(tm.epochStartEstimated).toEqual([false, true, true]);
  });

  test('implausible two-point slot time is rejected', async () => {
    const T = Date.parse('2026-12-12T00:00:00Z');
    const conn: BackfillConnection = {
      getEpochSchedule: async () => schedule,
      getBlockTime: async (slot: number) => (slot === first(1112) ? T / 1000 : slot === first(1110) ? (T + 5000) / 1000 : null),
    };
    const tm = await loadBackfillTiming(conn, { epoch: 1112, slotIndex: 0, slotsInEpoch: 432000, absoluteSlot: first(1112) }, T, 2);
    expect(tm.msPerSlot).toBeGreaterThan(0);
    expect(tm.epochStartsMs![1]).toBeLessThan(tm.epochStartsMs![0]);
  });

  describe('schedule RPC failure keeps the epoch-info epoch (both straddle directions)', () => {
    const token = TOKENS.find((t) => t.symbol === 'jitoSOL')!;
    const f = JSON.parse(readFileSync(join(__dirname, '..', 'data-fixtures', 'accounts', 'jitoSOL.json'), 'utf8'));
    const data = Buffer.from(f.dataBase64, 'base64'); // last_update_epoch 1112
    const T1113 = Date.parse('2026-12-12T00:00:00Z');
    const EP = 25 * 3_600_000;
    // block time for any boundary slot: 25 h epochs, epoch 1113 starts at T1113
    const failing = (withTimes: boolean): BackfillConnection => ({
      getEpochSchedule: async () => { throw new Error('rpc down'); },
      getBlockTime: async (slot: number) => (withTimes ? (T1113 + ((slot - first(1113)) / 432000) * EP) / 1000 : null),
    });

    test('accounts read in 1112, epoch info at slot index 0 of 1113 -> R0 at the start of 1112', async () => {
      const fr = decodeFairRate(token, data, 1112);
      const info = { epoch: 1113, slotIndex: 0, slotsInEpoch: 432000, absoluteSlot: first(1113) };
      const tm = await loadBackfillTiming(failing(true), info, T1113);
      expect(tm.epoch).toBe(1113);
      const pts = backfillFairValue(fr, tm);
      expect(pts).toHaveLength(17);
      expect(pts[16].t).toBe(new Date(T1113 - EP).toISOString());
      // no block times and no absoluteSlot either: estimate still anchored one epoch back, not at "now"
      const bare = await loadBackfillTiming(failing(false), { epoch: 1113, slotIndex: 0, slotsInEpoch: 432000 }, T1113);
      expect(bare.epoch).toBe(1113);
      const est = backfillFairValue(fr, bare);
      expect(Date.parse(est[16].t)).toBe(T1113 - 432000 * 400);
    });

    test('accounts read in 1113, epoch info still in 1112', async () => {
      const info = { epoch: 1112, slotIndex: 431999, slotsInEpoch: 432000, absoluteSlot: first(1113) - 1 };
      const tm = await loadBackfillTiming(failing(true), info, T1113);
      expect(tm.epoch).toBe(1112);
      // pool not yet updated in 1113 (stale, anchor 1112) -> R0 at the start of 1112
      const stale = decodeFairRate(token, data, 1113);
      expect(stale.stale).toBe(true);
      expect(backfillFairValue(stale, tm)[16].t).toBe(new Date(T1113 - EP).toISOString());
      // pool already updated in 1113 -> its start is not in this timing: empty, no throw
      expect(backfillFairValue({ ...stale, lastUpdateEpoch: 1113 }, tm)).toEqual([]);
    });
  });
});
