/**
 * What is given up as frames come late, least missed first: detail, as a share of the most, and then drawings, as
 * frames sat out between them, so that a page which cannot keep up still scrolls and flies.
 */
const RUNGS = [
  ...[1, 0.85, 0.72, 0.61, 0.52, 0.45].map(detail => ({ detail, sitsOut: 0 })),
  { detail: 0.45, sitsOut: 1 },
  { detail: 0.45, sitsOut: 3 },
] as const;
/** Frames come late or on time, with nothing between, where what was given up would never be tried again. */
const LATE_MS = 18.5;
/** How late frames must come at the least detail before any are sat out. */
const CRAWL_MS = 40;
/** One frame this late is the page held up by something else. Only a second in a row says the drawing is slow. */
const HELD_MS = 200;
/** Frames this soon come at sixty a second. */
const SIXTY_MS = 17;
/** An average starts over at every change. Only after this long does a good one say something. */
const SETTLED_SECONDS = 1;
const ON_TIME_MS = 16;
/** The frames those times are for. */
const FRAME_MS = 1000 / 60;
/** How long frames must keep time before more is tried, and the longest that grows to when trying keeps failing. */
const SHORTEST_WAIT = 4;
const LONGEST_WAIT = 32;
/** More that holds for this long has worked. */
const PROVEN_SECONDS = 6;
/** How long a longer beat is kept before it is doubted. Twice as long each time it proves right, up to the longest. */
const TRUSTED_SECONDS = 60;
const LONGEST_TRUSTED = 240;

/**
 * Sets how much to draw from how late frames come: less at once when they are late, more again once they keep time.
 * Where drawing less brings them no sooner, as on a slower screen or a phone saving its battery, it draws in full
 * again and keeps to the time they do come in.
 */
export function createPace() {
  let rung = 0;
  /** How many times longer a frame takes here. */
  let beat = 1;
  /** Seconds of late frames since it came to the least detail. */
  let stuck = 0;
  /** Seconds left before a longer beat is doubted, and how many it is given next. */
  let trusted = 0;
  let trust = TRUSTED_SECONDS;
  let average = ON_TIME_MS;
  let steady = 0;
  let wait = SHORTEST_WAIT;
  /** Seconds since more was last tried; endless when the last change was down. */
  let trying = Infinity;
  let held = false;
  let satOut = 0;
  return {
    get detail() {
      return RUNGS[rung]!.detail;
    },
    /** Whether to draw this frame. Ask once a frame. */
    due() {
      satOut = satOut < RUNGS[rung]!.sitsOut ? satOut + 1 : 0;
      return satOut === 0;
    },
    frame(elapsedMs: number) {
      const alone = elapsedMs >= HELD_MS && !held;
      held = elapsedMs >= HELD_MS;
      if (alone) return;
      const seconds = elapsedMs / 1000;
      average += (elapsedMs - average) * 0.04;
      if (average < SIXTY_MS && steady > SETTLED_SECONDS) {
        beat = 1;
        trust = TRUSTED_SECONDS;
      } else if (beat > 1 && (trusted -= seconds) < 0) beat = 1;
      trying += seconds;
      const next = RUNGS[rung + 1];
      steady = average < (RUNGS[rung]!.sitsOut ? CRAWL_MS : LATE_MS * beat) ? steady + seconds : 0;
      if (next?.sitsOut === 1 && average > LATE_MS * beat) stuck += seconds;
      if (next && average > (next.sitsOut ? CRAWL_MS : LATE_MS * beat)) {
        if (trying < PROVEN_SECONDS) wait = Math.min(LONGEST_WAIT, wait * 2);
        rung++;
        trying = Infinity;
      } else if (steady > wait && rung > 0) {
        if (trying < Infinity) wait = SHORTEST_WAIT;
        rung--;
        trying = 0;
      } else if (stuck > PROVEN_SECONDS) {
        beat = average / FRAME_MS;
        trusted = trust;
        trust = Math.min(LONGEST_TRUSTED, trust * 2);
        rung = 0;
        trying = Infinity;
      } else return;
      average = ON_TIME_MS * beat;
      steady = stuck = 0;
    },
  };
}
