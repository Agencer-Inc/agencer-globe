import { describe, it, expect, beforeEach } from 'vitest';
import { budgetSpent, spendBudget, refundBudget, resetBudget, utcDay } from './budget';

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

  /* ── RELEASING A RESERVATION THAT BOUGHT NOTHING ──
     The spend happens before the call so two concurrent lookups cannot both
     take the last one. That reserves against an outcome nobody has seen, and an
     upstream that timed out never served a request — the vendor did not count
     it, so neither do we. */
  it('gives back a unit when the call never landed', () => {
    spendBudget('gdelt', 10, DAY_ONE);
    spendBudget('gdelt', 10, DAY_ONE);
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(2);

    refundBudget('gdelt', DAY_ONE);
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(1);
  });

  it('lets a provider having a bad afternoon be retried all day', () => {
    for (let i = 0; i < 50; i++) {
      expect(spendBudget('gdelt', 2, DAY_ONE).ok, `attempt ${i + 1} was refused`).toBe(true);
      refundBudget('gdelt', DAY_ONE);
    }
    // Fifty timeouts, and the allowance is untouched — which is the difference
    // between an upstream outage and being locked out of the provider by it.
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(0);
  });

  /* A refund is a reservation released, never a credit granted. Floored at zero
     so a double refund — or one arriving after the day rolled — cannot mint
     calls that were never reserved. */
  it('never mints a call: refunding past zero is a no-op', () => {
    refundBudget('gdelt', DAY_ONE);
    refundBudget('gdelt', DAY_ONE);
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(0);

    spendBudget('gdelt', 1, DAY_ONE);
    refundBudget('gdelt', DAY_ONE);
    refundBudget('gdelt', DAY_ONE);
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(0);
    expect(spendBudget('gdelt', 1, DAY_ONE).ok).toBe(true);
  });

  it('does not take yesterday’s refund out of today’s allowance', () => {
    spendBudget('gdelt', 5, DAY_ONE);
    expect(budgetSpent('gdelt', DAY_ONE)).toBe(1);

    // The call was in flight across midnight; the unit it reserved belongs to a
    // ledger that no longer exists.
    refundBudget('gdelt', NEXT_DAY);
    expect(budgetSpent('gdelt', NEXT_DAY)).toBe(0);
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
