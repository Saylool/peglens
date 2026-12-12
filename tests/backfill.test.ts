import { describe, expect, test } from 'vitest';
import { BAND_PCT_PER_EPOCH, DEFAULT_EPOCHS_BACK, backfillFairValue, epochGrowth, epochStartMs, type EpochTiming } from '../src/core/backfill';

const timing: EpochTiming = { slotIndex: 216000, slotsInEpoch: 432000, nowMs: Date.parse('2026-12-12T12:00:00Z') };
// jitoSOL anchors from the 2026-12-12 fixture
const jito = { rate: 1.316346320771, prevEpochRate: 1.31615851864 };

describe('backfillFairValue', () => {
  const pts = backfillFairValue(jito, timing);

  test('k = 0 returns R0 with zero band, as the last point', () => {
    const last = pts[pts.length - 1];
    expect(last.fairRate).toBe(jito.rate);
    expect(last.errorBandPct).toBe(0);
    expect(pts).toHaveLength(DEFAULT_EPOCHS_BACK + 1);
  });

  test('k = 1 reproduces the on-chain previous-epoch rate R1', () => {
    expect(pts[pts.length - 2].fairRate).toBeCloseTo(jito.prevEpochRate, 12);
  });

  test('monotonic: fair rate rises and time advances oldest -> newest', () => {
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].fairRate as number).toBeGreaterThan(pts[i - 1].fairRate as number);
      expect(Date.parse(pts[i].t)).toBeGreaterThan(Date.parse(pts[i - 1].t));
    }
  });

  test('error band grows with k (k * 0.01 %)', () => {
    for (let i = 1; i < pts.length; i++) expect(pts[i - 1].errorBandPct as number).toBeGreaterThan(pts[i].errorBandPct as number);
    expect(pts[0].errorBandPct).toBeCloseTo(DEFAULT_EPOCHS_BACK * BAND_PCT_PER_EPOCH, 12);
  });

  test('all points are modeled and carry no market data', () => {
    for (const p of pts) {
      expect(p.kind).toBe('modeled');
      expect(p.marketRate).toBeNull();
      expect(p.discountPct).toBeNull();
    }
  });

  test('16 epochs of ~2 days span ~30+ days', () => {
    const spanDays = (Date.parse(pts[pts.length - 1].t) - Date.parse(pts[0].t)) / 86_400_000;
    expect(spanDays).toBeCloseTo(32, 0);
  });

  test('no previous-epoch anchor (Marinade) -> only the R0 point', () => {
    const only = backfillFairValue({ rate: 1.4235, prevEpochRate: null }, timing);
    expect(only).toHaveLength(1);
    expect(only[0].fairRate).toBe(1.4235);
    expect(only[0].errorBandPct).toBe(0);
  });
});

test('epochGrowth and epochStartMs', () => {
  expect(epochGrowth(1.1, 1.0)).toBeCloseTo(0.1, 12);
  expect(epochGrowth(1.1, null)).toBeNull();
  expect(epochGrowth(1.1, 0)).toBeNull();
  expect(epochStartMs(timing, 0)).toBe(timing.nowMs - 216000 * 400);
  expect(epochStartMs(timing, 1)).toBe(timing.nowMs - (216000 + 432000) * 400);
});
