import { ms, overshoot, settle, snap, stall, validate, type Check, type Measure, type Outcome, type Verdict } from "./checks.ts";
import { Series } from "./series.ts";
import type { Trace } from "./trace.ts";

/**
 * One check's result on one track. `status` and `reason` say what happened
 * in a form code can branch on; `message` says the same in one line, with
 * the time, what was observed and the limit, for an agent or a person to act on.
 */
export type Finding = Outcome & Measure & { check: Check["check"]; track: string; message: string };

/** A wait between samples longer than this, in ms, is not watching: three frames at 60 Hz. */
const MAX_GAP_MS = 50;
const MIN_SAMPLES = 4;

/** Runs each check on its value in `trace`, one `Finding` per check, in order. Throws before judging if a check has an option no motion could meet. */
export function analyze(trace: Trace, checks: Check[]): Finding[] {
  checks.forEach(validate);
  // Keep just the current track so checking many long tracks costs one series at a time.
  let previous: { track: string; maxGap: number; series: ReturnType<typeof Series.of> } | undefined;
  return checks.map(check => {
    const maxGap = check.maxGapMs ?? MAX_GAP_MS;
    if (previous?.track !== check.track || previous.maxGap !== maxGap) {
      previous = { track: check.track, maxGap, series: Series.of(trace, check.track, maxGap, MIN_SAMPLES) };
    }
    const { series } = previous;
    const { says, ...verdict }: Verdict =
      series instanceof Series
        ? judge(series, check, trace.actionEnd)
        : series.seen < MIN_SAMPLES
          ? { status: "inconclusive", reason: "few-samples", at: null, observed: series.seen, limit: MIN_SAMPLES, says: `seen in ${series.seen} samples; it takes ${MIN_SAMPLES} to judge` }
          : { status: "inconclusive", reason: "coarse-frames", at: null, observed: series.cadence, limit: maxGap, says: `seen ${ms(series.cadence)} apart at the median, more than the ${ms(maxGap)} that counts as watching` };
    return { ...verdict, check: check.check, track: check.track, message: `${check.track}: ${says} (${check.check})` };
  });
}

function judge(series: Series, check: Check, actionEnd: number): Verdict {
  switch (check.check) {
    case "stall":
      return stall(series, check);
    case "snap":
      return snap(series, check);
    case "settle":
      return settle(series, check, actionEnd);
    case "overshoot":
      return overshoot(series, check);
    default:
      return check satisfies never;
  }
}
