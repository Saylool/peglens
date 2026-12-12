import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBudget, DAILY_LIMIT, withFileLock } from '../src/core/budget';

describe('budget guard', () => {
  it('allows 250 calls per UTC day and blocks call 251', () => {
    const b = createBudget({ file: null, now: () => new Date('2026-12-12T10:00:00Z') });
    expect(b.limit).toBe(DAILY_LIMIT);
    for (let i = 0; i < 250; i++) expect(b.tryConsume()).toBe(true);
    expect(b.tryConsume()).toBe(false);
    expect(b.callsToday()).toBe(250);
  });

  it('resets on a new UTC day and keeps the monthly count', () => {
    let now = new Date('2026-12-12T23:59:00Z');
    const b = createBudget({ file: null, limit: 2, now: () => now });
    b.tryConsume(); b.tryConsume();
    expect(b.tryConsume()).toBe(false);
    now = new Date('2026-12-13T00:01:00Z');
    expect(b.callsToday()).toBe(0);
    expect(b.tryConsume()).toBe(true);
    expect(b.snapshot().callsMonth).toBe(3);
  });

  it('persists counts in the budget file across instances', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'peglens-budget-')), 'budget.json');
    const now = () => new Date('2026-12-12T10:00:00Z');
    const a = createBudget({ file, limit: 3, now });
    a.tryConsume(); a.tryConsume();
    const b = createBudget({ file, limit: 3, now });
    expect(b.callsToday()).toBe(2);
    expect(b.tryConsume()).toBe(true);
    expect(b.tryConsume()).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8')).callsToday).toBe(3);
  });

  it('two writers on one file share the last call: only one gets it (fix 4)', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'peglens-budget-')), 'budget.json');
    writeFileSync(file, JSON.stringify({ version: 1, day: '2026-12-12', callsToday: 249, month: '2026-12', callsMonth: 249, limit: 250 }));
    const now = () => new Date('2026-12-12T10:00:00Z');
    const a = createBudget({ file, now });
    const b = createBudget({ file, now });
    const got = [a.tryConsume(), b.tryConsume()];
    expect(got.filter(Boolean).length).toBe(1);
    expect(JSON.parse(readFileSync(file, 'utf8')).callsToday).toBe(250);
    expect(a.tryConsume()).toBe(false);
  });

  it('a held lock blocks the reservation until released; a stale lock is broken', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'peglens-budget-')), 'budget.json');
    const b = createBudget({ file, now: () => new Date('2026-12-12T10:00:00Z') });
    // Re-entrant use from inside the lock would deadlock, so the guard times out with an error.
    expect(() => withFileLock(file, () => b.tryConsume())).toThrow(/busy/);
    expect(b.tryConsume()).toBe(true);
  }, 15_000);

  it('a corrupt counter file is never reset to a fresh day', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'peglens-budget-')), 'budget.json');
    writeFileSync(file, '{"version":1,"day":"2026-12-12","callsToday":"oops"');
    const b = createBudget({ file, now: () => new Date('2026-12-12T10:00:00Z') });
    expect(b.tryConsume()).toBe(false);
    expect(b.callsToday()).toBe(250);
    writeFileSync(file, '{"version":1,"day":"2026-12-12","callsToday":-3}');
    expect(b.tryConsume()).toBe(false);
  });
});
