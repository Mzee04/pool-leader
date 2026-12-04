/**
 * Step (index into the replay path) at which a venue first cleared the event
 * threshold, mirroring `whoMovedFirst`: the bar's same-direction return
 * (path[k] − path[k−1]) must reach `thresholdBps`. Null when it never does.
 */
export function crossingStep(path: number[], thresholdBps: number, direction: 1 | -1): number | null {
  if (!(thresholdBps > 0)) return null;
  for (let k = 1; k < path.length; k++) {
    const move = ((path[k] ?? 0) - (path[k - 1] ?? 0)) * direction;
    if (move >= thresholdBps - 1e-9) return k;
  }
  return null;
}

export type VenueReplayState = "waiting" | "crossed" | "below_threshold" | "no_trade" | "missing_data";

/** What a venue shows at `step` of the animation. */
export function venueStateAt(
  step: number,
  crossing: number | null,
  finalState: "crossed" | "below_threshold" | "no_trade" | "missing_data" | undefined,
  lastStep: number,
): VenueReplayState {
  if (crossing !== null && step >= crossing) return "crossed";
  if (step < lastStep) return "waiting";
  if (finalState === "no_trade" || finalState === "missing_data") return finalState;
  return "below_threshold";
}

/**
 * Replay step for a play started at `baseStep` after `elapsedMs`. The step comes from the clock, not from
 * counting timer callbacks, so a late or doubled callback can never show one step twice or skip one.
 */
export function stepAt(baseStep: number, elapsedMs: number, stepMs: number, lastStep: number): number {
  if (!(stepMs > 0)) return Math.min(lastStep, baseStep);
  return Math.min(lastStep, baseStep + Math.max(0, Math.floor(elapsedMs / stepMs)));
}
