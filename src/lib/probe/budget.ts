/**
 * OSIRIS probe — the call ledger.
 *
 * WHY THIS SHIPS WITH THE DOOR AND NOT AFTER IT, and why "the keys are all on
 * free plans" is a reason to want it rather than a reason to skip it:
 *
 * A free tier caps HARDER than a paid one. These vendors' free plans run to
 * tens or low hundreds of calls a day. Somebody testing the feature — re-asking
 * "news in Krakow" while they get the paint spec right — can exhaust a day's
 * quota before they have once seen it work, and the failure arrives as an
 * opaque 429 from an upstream rather than as anything this app said. The ledger
 * exists to make testing POSSIBLE, not to save money.
 *
 * The numbers themselves are somebody else's call. Each provider declares a
 * conservative default in one line; nothing here measures a real quota and
 * nothing here claims to.
 *
 * Held in the process singleton, not a module-level Map. Under Next with
 * Turbopack a module imported by both a route and instrumentation is
 * instantiated more than once, and dev HMR re-instantiates it on an unrelated
 * save — either of which would reset a paid counter to zero and hand back a
 * fresh day's allowance. sourceCache.ts learned this first; see its header.
 */

import { processSingleton } from '../process-singleton';

interface Ledger {
  /** UTC day, as YYYY-MM-DD. Rolling is a comparison, not a scheduled job. */
  day: string;
  spent: Map<string, number>;
}

const ledger = processSingleton<Ledger>('probe.budget', () => ({
  day: '',
  spent: new Map<string, number>(),
}));

/** The UTC day a timestamp falls in. UTC so the roll does not move with the host. */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function rollIfNeeded(now: number): void {
  const day = utcDay(now);
  if (ledger.day === day) return;
  ledger.day = day;
  ledger.spent.clear();
}

/** Calls spent against this provider today. Never throws, never fetches. */
export function budgetSpent(providerId: string, now: number = Date.now()): number {
  rollIfNeeded(now);
  return ledger.spent.get(providerId) ?? 0;
}

/**
 * Record one call against a provider, if there is room.
 *
 * Returns whether the call may proceed. The caller checks the ceiling in
 * planLookup BEFORE any I/O — this is the second, atomic check at the moment of
 * spending, so two concurrent lookups that both passed the plan-time check
 * cannot both spend the last call.
 */
export function spendBudget(
  providerId: string,
  perDay: number,
  now: number = Date.now(),
): { ok: boolean; spentToday: number } {
  rollIfNeeded(now);
  const spent = ledger.spent.get(providerId) ?? 0;
  if (spent >= perDay) return { ok: false, spentToday: spent };
  const next = spent + 1;
  ledger.spent.set(providerId, next);
  return { ok: true, spentToday: next };
}

/**
 * Give back a unit that bought nothing.
 *
 * spendBudget runs BEFORE the call, and it has to: two concurrent lookups that
 * both passed the advisory check must not both spend the last one. But that
 * reserves against an outcome nobody has seen yet, and an upstream that times
 * out has not served a request — the vendor will not have counted it, so
 * neither should we. Left unrefunded, an upstream having a bad afternoon
 * emptied the day's allowance without ever answering, and the operator was
 * locked out of a provider that had done no work for them at all.
 *
 * Floors at zero, so a double refund cannot mint calls. It is a reservation
 * released, never a credit granted.
 */
export function refundBudget(providerId: string, now: number = Date.now()): number {
  rollIfNeeded(now);
  const spent = ledger.spent.get(providerId) ?? 0;
  // The day rolled while the call was in flight: that unit belongs to a ledger
  // that no longer exists, and taking it off today's would be a free call.
  if (spent <= 0) return 0;
  const next = spent - 1;
  ledger.spent.set(providerId, next);
  return next;
}

/** Test seam. Never called by the app: a reset in production is a free day. */
export function resetBudget(): void {
  ledger.day = '';
  ledger.spent.clear();
}
