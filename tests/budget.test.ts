import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBudget, DAILY_LIMIT } from '../src/core/budget';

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
});
