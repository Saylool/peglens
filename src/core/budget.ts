// CoinGecko call budget guard (SPEC section 5). Counts every outgoing HTTP attempt in data/budget.json
// and refuses to go past the daily limit (default 250) so the Demo plan's 10k/month cap is never hit.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const DAILY_LIMIT = 250;

export interface BudgetFile {
  version: 1;
  day: string;        // UTC YYYY-MM-DD the daily counter belongs to
  callsToday: number;
  month: string;      // UTC YYYY-MM the monthly counter belongs to
  callsMonth: number;
  limit: number;
}

export interface Budget {
  /** Calls already spent today (after day rollover). */
  callsToday(): number;
  limit: number;
  /** Reserve one call. Returns false (and does not count) when the daily limit is reached. */
  tryConsume(): boolean;
  snapshot(): BudgetFile;
}

export interface BudgetOpts {
  file?: string | null;  // null = in-memory only (tests)
  limit?: number;
  now?: () => Date;
}

function fresh(now: Date, limit: number): BudgetFile {
  const iso = now.toISOString();
  return { version: 1, day: iso.slice(0, 10), callsToday: 0, month: iso.slice(0, 7), callsMonth: 0, limit };
}

function load(file: string | null, now: Date, limit: number): BudgetFile {
  if (!file || !existsSync(file)) return fresh(now, limit);
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as Partial<BudgetFile>;
    if (j.version !== 1 || typeof j.day !== 'string' || typeof j.callsToday !== 'number') return fresh(now, limit);
    return { ...fresh(now, limit), ...j, limit } as BudgetFile;
  } catch {
    return fresh(now, limit);
  }
}

export function createBudget(opts: BudgetOpts = {}): Budget {
  const file = opts.file === undefined ? 'data/budget.json' : opts.file;
  const limit = opts.limit ?? DAILY_LIMIT;
  const now = opts.now ?? (() => new Date());
  let state = load(file, now(), limit);

  const roll = (): void => {
    const iso = now().toISOString();
    if (state.day !== iso.slice(0, 10)) { state.day = iso.slice(0, 10); state.callsToday = 0; }
    if (state.month !== iso.slice(0, 7)) { state.month = iso.slice(0, 7); state.callsMonth = 0; }
  };
  const save = (): void => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
    renameSync(tmp, file);
  };

  return {
    limit,
    callsToday: () => { roll(); return state.callsToday; },
    tryConsume: () => {
      roll();
      if (state.callsToday >= limit) return false;
      state.callsToday += 1;
      state.callsMonth += 1;
      save();
      return true;
    },
    snapshot: () => { roll(); return { ...state }; },
  };
}
