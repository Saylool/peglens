// CoinGecko call budget guard (SPEC section 5). Counts every outgoing HTTP attempt in data/budget.json
// and refuses to go past the daily limit (default 250) so the Demo plan's 10k/month cap is never hit.
// File-backed budgets re-read, check and update the counter under an exclusive lock file on every
// reservation, so several writers (snapshot, resolve-ids, a second snapshot) share one daily allowance.
// A counter file that exists but cannot be read is treated as exhausted, never as a fresh day.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const DAILY_LIMIT = 250;
const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 30_000;

export interface BudgetFile {
  version: 1;
  day: string;        // UTC YYYY-MM-DD the daily counter belongs to
  callsToday: number;
  month: string;      // UTC YYYY-MM the monthly counter belongs to
  callsMonth: number;
  limit: number;
}

export interface Budget {
  /** Calls already spent today (after day rollover). Returns the limit when the counter file is unreadable. */
  callsToday(): number;
  limit: number;
  /** Reserve one call. Returns false (and does not count) when the daily limit is reached or the counter is unreadable. */
  tryConsume(): boolean;
  snapshot(): BudgetFile;
}

export interface BudgetOpts {
  file?: string | null;  // null = in-memory only (tests)
  limit?: number;
  now?: () => Date;
}

export class BudgetCorruptError extends Error {
  constructor(file: string) { super(`budget counter ${file} is unreadable; refusing CoinGecko calls until it is fixed`); }
}

function fresh(now: Date, limit: number): BudgetFile {
  const iso = now.toISOString();
  return { version: 1, day: iso.slice(0, 10), callsToday: 0, month: iso.slice(0, 7), callsMonth: 0, limit };
}

const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** A real UTC calendar day (YYYY-MM-DD that round-trips through Date). */
export function isUtcDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
}
/** Every field must be valid: an invalid day or month would otherwise look like a new period and reset the quota. */
function isValidRecord(j: Partial<BudgetFile> | null): j is BudgetFile {
  if (!j || j.version !== 1 || !isUtcDay(j.day)) return false;
  if (typeof j.month !== 'string' || j.month !== j.day.slice(0, 7)) return false;
  return count(j.callsToday) && count(j.callsMonth);
}

/** Missing file -> fresh counter. Present but invalid -> BudgetCorruptError (never a free reset). */
function load(file: string, now: Date, limit: number): BudgetFile {
  if (!existsSync(file)) return fresh(now, limit);
  let j: Partial<BudgetFile>;
  try { j = JSON.parse(readFileSync(file, 'utf8')) as Partial<BudgetFile>; } catch { throw new BudgetCorruptError(file); }
  if (!isValidRecord(j)) throw new BudgetCorruptError(file);
  // A counter dated in the future would be 'rolled over' to a fresh day; treat it as unreadable instead.
  if (j.day > now.toISOString().slice(0, 10)) throw new BudgetCorruptError(file);
  return { ...j, limit };
}

function rollover(s: BudgetFile, now: Date): BudgetFile {
  const iso = now.toISOString();
  const out = { ...s };
  if (out.day !== iso.slice(0, 10)) { out.day = iso.slice(0, 10); out.callsToday = 0; }
  if (out.month !== iso.slice(0, 7)) { out.month = iso.slice(0, 7); out.callsMonth = 0; }
  return out;
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run fn while holding `<file>.lock` (created with O_EXCL). Breaks a lock older than 30 s (crashed writer). */
export function withFileLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  let fd: number | null = null;
  while (fd === null) {
    try { fd = openSync(lock, 'wx'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) { unlinkSync(lock); continue; } } catch { continue; }
      if (Date.now() > deadline) throw new Error(`budget lock ${lock} busy`);
      sleepSync(10);
    }
  }
  try { return fn(); } finally {
    closeSync(fd);
    try { unlinkSync(lock); } catch { /* already gone */ }
  }
}

function save(file: string, s: BudgetFile): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  renameSync(tmp, file);
}

export function createBudget(opts: BudgetOpts = {}): Budget {
  const file = opts.file === undefined ? 'data/budget.json' : opts.file;
  const limit = opts.limit ?? DAILY_LIMIT;
  const now = opts.now ?? (() => new Date());
  let mem = fresh(now(), limit); // in-memory mode only

  if (!file) {
    return {
      limit,
      callsToday: () => { mem = rollover(mem, now()); return mem.callsToday; },
      tryConsume: () => {
        mem = rollover(mem, now());
        if (mem.callsToday >= limit) return false;
        mem.callsToday += 1; mem.callsMonth += 1;
        return true;
      },
      snapshot: () => { mem = rollover(mem, now()); return { ...mem }; },
    };
  }

  const read = (): BudgetFile | null => {
    try { return rollover(load(file, now(), limit), now()); } catch (e) { if (e instanceof BudgetCorruptError) return null; throw e; }
  };
  return {
    limit,
    callsToday: () => read()?.callsToday ?? limit,
    tryConsume: () => withFileLock(file, () => {
      const s = read();
      if (!s || s.callsToday >= limit) return false;
      s.callsToday += 1; s.callsMonth += 1;
      save(file, s);
      return true;
    }),
    snapshot: () => { const s = read(); if (!s) throw new BudgetCorruptError(file); return s; },
  };
}
