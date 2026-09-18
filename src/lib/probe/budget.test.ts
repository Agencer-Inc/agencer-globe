import { describe, it, expect, beforeEach } from 'vitest';
import { budgetSpent, spendBudget, resetBudget, utcDay } from './budget';

const DAY_ONE = Date.parse('2026-09-17T09:00:00Z');
const LATER_SAME_DAY = Date.parse('2026-09-17T23:59:59Z');
const NEXT_DAY = Date.parse('2026-09-18T00:00:01Z');

beforeEach(resetBudget);

describe('the call ledger', () => {
  it('counts nothing before anything is spent', () => {
    expect(budgetSpent('worldnews', DAY_ONE)).toBe(0);
  });

  it('counts each call against the provider that made it', () => {
    spendBudget('worldnews', 10, DAY_ONE);
    spendBudget('worldnews', 10, DAY_ONE);
    spendBudget('serper', 10, DAY_ONE);

    expect(budgetSpent('worldnews', DAY_ONE)).toBe(2);
    expect(budgetSpent('serper', DAY_ONE)).toBe(1);
  });

  /* The whole reason the ledger ships with the door: a free tier caps harder
     than a paid one, and a test loop must not be able to exhaust it silently. */
  it('refuses the call that would exceed the ceiling, and every one after', () => {
    expect(spendBudget('worldnews', 2, DAY_ONE)).toEqual({ ok: true, spentToday: 1 });
    expect(spendBudget('worldnews', 2, DAY_ONE)).toEqual({ ok: true, spentToday: 2 });
    expect(spendBudget('worldnews', 2, DAY_ONE)).toEqual({ ok: false, spentToday: 2 });
    expect(spendBudget('worldnews', 2, LATER_SAME_DAY)).toEqual({ ok: false, spentToday: 2 });
  });

  it('does not increment the counter on a refused call', () => {
    spendBudget('worldnews', 1, DAY_ONE);
    spendBudget('worldnews', 1, DAY_ONE);
    spendBudget('worldnews', 1, DAY_ONE);
    expect(budgetSpent('worldnews', DAY_ONE)).toBe(1);
  });

  /* Rolling is a comparison against the UTC day, not a scheduled job: nothing
     has to be running at midnight for the allowance to come back. */
  it('rolls at UTC midnight and hands back a fresh allowance', () => {
    spendBudget('worldnews', 2, DAY_ONE);
    spendBudget('worldnews', 2, DAY_ONE);
    expect(spendBudget('worldnews', 2, LATER_SAME_DAY).ok).toBe(false);

    expect(spendBudget('worldnews', 2, NEXT_DAY)).toEqual({ ok: true, spentToday: 1 });
  });

  it('reads the day in UTC, so the roll does not move with the host timezone', () => {
    expect(utcDay(Date.parse('2026-09-17T23:30:00Z'))).toBe('2026-09-17');
    expect(utcDay(Date.parse('2026-09-18T00:30:00Z'))).toBe('2026-09-18');
  });

  /* Held in the process singleton rather than a module-level Map. Under
     Turbopack a module imported by both a route and instrumentation is
     instantiated twice, and each copy would get its own counter — which hands
     back a second full day's allowance. Asserted by reaching the ledger through
     the process registry rather than through this module: if the state were
     module-local, it would not be there at all. */
  it('is one ledger per process, not one per module instance', () => {
    spendBudget('worldnews', 10, DAY_ONE);

    const registry = (globalThis as unknown as Record<symbol, Map<string, unknown>>)[
      Symbol.for('osiris.process.singletons')
    ];
    const ledger = registry?.get('probe.budget') as { spent: Map<string, number> } | undefined;

    expect(ledger, 'the ledger is not in the process registry').toBeDefined();
    expect(ledger!.spent.get('worldnews')).toBe(1);
  });
});
