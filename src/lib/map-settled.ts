/**
 * When the globe has SETTLED (Dec 3 ride, G1 on a fresh page).
 *
 * The parent holds its control verbs until the door says the globe is ready
 * (control-door.ts announceDoorReady). Ready cannot mean "the door is
 * installed": a verb applied then was overrun by the map's own settling (its
 * first draw, the globe's resting tilt) and the camera was moved off the place
 * it had flown to. Ready means the map's own `idle` — everything drawn, no
 * camera animation running — armed AFTER the first projection setup. That setup
 * snaps the globe to its resting tilt rather than easing into it (an ease held
 * ready for 1.2 s), so the idle that follows is the globe at rest.
 *
 * Armed once per map: `armed` is the caller's ref, so a re-run of the effect
 * that arms it does not add a second report.
 */
export function armSettledOnce(
  map: { once: (type: 'idle', listener: () => void) => unknown },
  armed: { current: boolean },
  onSettled: (() => void) | undefined,
): void {
  if (armed.current || onSettled === undefined) return;
  armed.current = true;
  map.once('idle', () => onSettled());
}
