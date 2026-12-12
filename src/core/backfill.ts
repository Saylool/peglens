// Modeled 30-day fair-value history (SPEC section 6, step 2).
// Anchors: R0 = rate stored in the pool account, valid for its own last_update_epoch U (which may be
// older than the current epoch if the pool is stale), R1 = rate of epoch U-1 -> g = R0/R1 - 1.
// For epoch U-k: R = R0 / (1+g)^k, error band = k * 0.01 %. Points are 'modeled', oldest first.
// Dates are epoch start times from observed block times at scheduled epoch-boundary slots
// (loadBackfillTiming); estimated dates are marked in EpochTiming.epochStartEstimated.
import type { Connection, EpochInfo } from '@solana/web3.js';
import type { FairRate, HistoryPoint } from './types';

export const DEFAULT_EPOCHS_BACK = 16;
export const BAND_PCT_PER_EPOCH = 0.01;
/** Last-resort slot time when no boundary block time could be observed at all. */
export const DEFAULT_MS_PER_SLOT = 400;
/** Extra slots tried after a boundary slot that was skipped by its leader. */
const SKIPPED_SLOT_RETRIES = 3;
const BLOCKTIME_CONCURRENCY = 4;

export interface EpochTiming {
  /** Epoch that index 0 of epochStartsMs refers to (defaults to the FairRate's currentEpoch). */
  epoch?: number;
  /** Current epoch's slot index (from getEpochInfo). */
  slotIndex: number;
  /** Slots per epoch (from getEpochInfo / getEpochSchedule). */
  slotsInEpoch: number;
  /** Wall-clock time of the epoch reading (ms since epoch). */
  nowMs: number;
  /** Average slot time used for estimates; loadBackfillTiming derives it from observations. */
  msPerSlot?: number;
  /** Epoch start timestamps indexed by distance from `epoch` (0 = current epoch). */
  epochStartsMs?: readonly number[];
  /** Same indexing: true where the start time is an estimate, not an observed block time. */
  epochStartEstimated?: readonly boolean[];
}

export type BackfillConnection = Pick<Connection, 'getEpochSchedule' | 'getBlockTime'>;

async function blockTimeNear(conn: BackfillConnection, slot: number): Promise<number | null> {
  for (let i = 0; i <= SKIPPED_SLOT_RETRIES; i++) {
    try {
      const t = await conn.getBlockTime(slot + i);
      if (t !== null) return t * 1000; // at most a few slots (~1 s) after the boundary
    } catch {
      // skipped slot or RPC error: try the next slot
    }
  }
  return null;
}

/**
 * Resolve epoch start times once per run and reuse them across pools: scheduled first slot of each
 * epoch (getEpochSchedule) + its block time (getBlockTime, skipping leader-skipped slots).
 * Missing observations are estimated from the nearest observed boundary using the observed average
 * slot time, and flagged in epochStartEstimated. Default covers one extra epoch so a pool that is
 * one epoch stale still gets a full 16-epoch line.
 */
export async function loadBackfillTiming(
  conn: BackfillConnection,
  epochInfo: Pick<EpochInfo, 'epoch' | 'slotIndex' | 'slotsInEpoch'> & Partial<Pick<EpochInfo, 'absoluteSlot'>>,
  nowMs: number,
  epochsBack = DEFAULT_EPOCHS_BACK + 1,
): Promise<EpochTiming> {
  if (!Number.isSafeInteger(epochsBack) || epochsBack < 0) throw new RangeError('epochsBack must be a nonnegative integer');
  const { epoch, slotIndex, slotsInEpoch } = epochInfo;
  const schedule = await conn.getEpochSchedule();
  const startSlots = Array.from({ length: Math.min(epochsBack, epoch) + 1 }, (_, k) => schedule.getFirstSlotInEpoch(epoch - k));
  const observed: (number | null)[] = new Array(startSlots.length).fill(null);
  for (let i = 0; i < startSlots.length; i += BLOCKTIME_CONCURRENCY) {
    const batch = startSlots.slice(i, i + BLOCKTIME_CONCURRENCY);
    const times = await Promise.all(batch.map((s) => blockTimeNear(conn, s)));
    times.forEach((t, j) => { observed[i + j] = t; });
  }
  const known = startSlots.map((slot, k) => ({ slot, ms: observed[k] })).filter((o): o is { slot: number; ms: number } => o.ms !== null);
  const currentSlot = epochInfo.absoluteSlot ?? startSlots[0] + slotIndex;
  let msPerSlot = DEFAULT_MS_PER_SLOT;
  if (known.length >= 2) {
    const a = known[known.length - 1], b = known[0]; // oldest, newest
    msPerSlot = (b.ms - a.ms) / (b.slot - a.slot);
  } else if (known.length === 1 && currentSlot > known[0].slot) {
    msPerSlot = (nowMs - known[0].ms) / (currentSlot - known[0].slot);
  }
  const epochStartsMs = startSlots.map((slot, k) => {
    const o = observed[k];
    if (o !== null) return o;
    if (known.length === 0) return nowMs - (currentSlot - slot) * msPerSlot;
    const near = known.reduce((best, x) => (Math.abs(x.slot - slot) < Math.abs(best.slot - slot) ? x : best));
    return near.ms + (slot - near.slot) * msPerSlot;
  });
  return { epoch, slotIndex, slotsInEpoch, nowMs, msPerSlot, epochStartsMs, epochStartEstimated: observed.map((o) => o === null) };
}

/** Per-epoch growth from the two on-chain anchors, or null if R1 is unknown. */
export function epochGrowth(rate: number, prevEpochRate: number | null): number | null {
  if (prevEpochRate === null || !(prevEpochRate > 0)) return null;
  return rate / prevEpochRate - 1;
}

/** Start time (ms) of epoch (timing.epoch - k): observed/resolved value if present, else a slot-time estimate. */
export function epochStartMs(timing: EpochTiming, k: number): number {
  const startMs = timing.epochStartsMs?.[k];
  if (startMs !== undefined) return startMs;
  const ms = timing.msPerSlot ?? DEFAULT_MS_PER_SLOT;
  const currentStart = timing.nowMs - timing.slotIndex * ms;
  return currentStart - k * timing.slotsInEpoch * ms;
}

/**
 * Build modeled history points for the anchor epoch U = fr.lastUpdateEpoch and the epochsBack
 * epochs before it (oldest first). The newest point is R0 stamped at the start of U (band 0), so a
 * stale pool's line stays in its real epoch instead of sliding forward on an epoch rollover.
 * Returns [] when no honest model exists: unknown update epoch (Marinade, lastUpdateEpoch < 0),
 * no previous-epoch anchor, or an anchor epoch newer than timing.epoch (boundary straddle). The live reading belongs in the 'sampled' series at capture time.
 * With resolved epochStartsMs the line is truncated where no start time was resolved.
 */
export function backfillFairValue(
  fr: Pick<FairRate, 'rate' | 'prevEpochRate' | 'lastUpdateEpoch' | 'currentEpoch'>,
  timing: EpochTiming,
  epochsBack = DEFAULT_EPOCHS_BACK,
): HistoryPoint[] {
  if (fr.lastUpdateEpoch < 0) return [];
  const g = epochGrowth(fr.rate, fr.prevEpochRate);
  if (g === null) return [];
  const refEpoch = timing.epoch ?? fr.currentEpoch;
  const lag = refEpoch - fr.lastUpdateEpoch;
  // Anchor newer than the timing's epoch (read straddled a boundary): its start time is unknown here.
  if (lag < 0) return [];
  const maxK = timing.epochStartsMs ? Math.min(epochsBack, timing.epochStartsMs.length - 1 - lag) : epochsBack;
  const points: HistoryPoint[] = [];
  for (let k = maxK; k >= 0; k--) {
    points.push({
      t: new Date(epochStartMs(timing, lag + k)).toISOString(),
      fairRate: fr.rate / Math.pow(1 + g, k),
      marketRate: null,
      discountPct: null,
      kind: 'modeled',
      errorBandPct: k * BAND_PCT_PER_EPOCH,
    });
  }
  return points;
}
