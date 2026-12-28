/** The least detail, as a share of the most, and the share kept at each step down. */
const LEAST = 0.45;
const STEP = 0.85;
const LATE_MS = 18.5;
const STEADY_MS = 17;
const ON_TIME_MS = 16;
/** How long frames must keep time before more detail is tried, and the longest that grows to when trying keeps failing. */
const SHORTEST_WAIT = 4;
const LONGEST_WAIT = 32;
/** More detail that holds for this long has worked. */
const PROVEN_SECONDS = 6;

/** Sets how much detail to draw from how late frames come: less at once when they are late, more again once they keep time. */
export function createPace() {
  let detail = 1;
  let average = ON_TIME_MS;
  let steady = 0;
  let wait = SHORTEST_WAIT;
  /** Seconds since detail was last raised; endless when the last change was down. */
  let trying = Infinity;
  return {
    get detail() {
      return detail;
    },
    frame(elapsedMs: number) {
      const seconds = elapsedMs / 1000;
      average += (elapsedMs - average) * 0.04;
      steady = average < STEADY_MS ? steady + seconds : 0;
      trying += seconds;
      if (average > LATE_MS && detail > LEAST) {
        if (trying < PROVEN_SECONDS) wait = Math.min(LONGEST_WAIT, wait * 2);
        detail = Math.max(LEAST, detail * STEP);
        trying = Infinity;
      } else if (steady > wait && detail < 1) {
        if (trying < Infinity) wait = SHORTEST_WAIT;
        detail = Math.min(1, detail / STEP);
        trying = 0;
      } else return;
      average = ON_TIME_MS;
      steady = 0;
    },
  };
}
