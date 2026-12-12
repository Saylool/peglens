// Modeled 30-day fair-value history (SPEC section 6, step 2).
// Anchors: R0 = current rate (epoch E), R1 = previous-epoch rate (E-1) -> g = R0/R1 - 1.
// For epoch E-k: R = R0 / (1+g)^k, error band = k * 0.01 %. Points are 'modeled', oldest first.
import type { FairRate, HistoryPoint } from './types';

export const DEFAULT_EPOCHS_BACK = 16;
export const BAND_PCT_PER_EPOCH = 0.01;
export const DEFAULT_MS_PER_SLOT = 400;

export interface EpochTiming {
  /** Current epoch's slot index (from getEpochInfo). */
  slotIndex: number;
  /** Slots per epoch (from getEpochInfo / getEpochSchedule). */
  slotsInEpoch: number;
  /** Wall-clock time of the epoch reading (ms since epoch). */
  nowMs: number;
  /** Average slot time; default 400 ms. */
  msPerSlot?: number;
}

/** Per-epoch growth from the two on-chain anchors, or null if R1 is unknown. */
export function epochGrowth(rate: number, prevEpochRate: number | null): number | null {
  if (prevEpochRate === null || !(prevEpochRate > 0)) return null;
  return rate / prevEpochRate - 1;
}

/** Start time (ms) of epoch E-k, estimated from the current slot index and the average slot time. */
export function epochStartMs(timing: EpochTiming, k: number): number {
  const ms = timing.msPerSlot ?? DEFAULT_MS_PER_SLOT;
  const currentStart = timing.nowMs - timing.slotIndex * ms;
  return currentStart - k * timing.slotsInEpoch * ms;
}

/**
 * Build modeled history points for k = epochsBack..0 (oldest first). k = 0 is the current
 * on-chain rate R0 (stamped at its epoch start, band 0). If the previous-epoch anchor is missing
 * (e.g. Marinade), only the k = 0 point is returned: no growth can be derived honestly.
 */
export function backfillFairValue(fr: Pick<FairRate, 'rate' | 'prevEpochRate'>, timing: EpochTiming, epochsBack = DEFAULT_EPOCHS_BACK): HistoryPoint[] {
  const g = epochGrowth(fr.rate, fr.prevEpochRate);
  const maxK = g === null ? 0 : epochsBack;
  const points: HistoryPoint[] = [];
  for (let k = maxK; k >= 0; k--) {
    points.push({
      t: new Date(epochStartMs(timing, k)).toISOString(),
      fairRate: g === null ? fr.rate : fr.rate / Math.pow(1 + g, k),
      marketRate: null,
      discountPct: null,
      kind: 'modeled',
      errorBandPct: k * BAND_PCT_PER_EPOCH,
    });
  }
  return points;
}
