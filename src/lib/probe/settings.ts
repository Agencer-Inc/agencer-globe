/**
 * OSIRIS probe — the second switch.
 *
 * WHY THE EARTH SERVER'S FLAG IS NOT ENOUGH. Arming the ambient scheduler means
 * "poll these free public feeds on a timer". Arming this door means "let
 * callers spend metered upstream calls against keys we hold". Those are
 * different decisions, taken by the same operator on different days, and a
 * single flag that did both would arm the second one by accident the first time
 * somebody wanted the first.
 *
 * Exact match on '1', for the same reason settings.ts insists on it: '0' and
 * 'false' are what an operator types when they mean OFF, and both are truthy
 * strings. A flag whose off-switch arms it is the failure this rules out.
 */

/** The env var that opens the asking door. Unset or anything but '1' = shut. */
export const PROBE_DOOR_FLAG = 'NEXT_PUBLIC_PROBE_DOOR';

/**
 * Printed once when the door opens, so an armed door is witnessable from
 * outside rather than inferred from the flag.
 */
export const PROBE_ARMED_TOKEN = '[OSIRIS probe] ARMED';

/** The env object is a parameter so a test can prove the OFF path without
 *  mutating process.env for the whole worker. */
export function probeDoorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[PROBE_DOOR_FLAG] === '1';
}
