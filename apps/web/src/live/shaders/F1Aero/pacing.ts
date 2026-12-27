/** A machine is slow once this many frames in a row that drew the car each took longer than `SLOW_MS`. */
const SLOW_FRAMES = 3;
const SLOW_MS = 100;
/** A machine lags once this many frames in a row that drew the car each took longer than `LAG_MS`. Low Power Mode's 30 frames a second do not count. */
const LAG_FRAMES = 6;
const LAG_MS = 40;

/** Judges from the time between frames whether a machine keeps up. One known to draw without a GPU starts out `slow`. */
export function pacing(slow: boolean) {
  let slowFrames = 0,
    lagFrames = 0;
  return {
    /** Takes in a frame that drew the car, `elapsed` milliseconds after the last. The grid spaces its frames out itself, so frames `spaced` like that never count as lag. */
    frame(elapsed: number, spaced: boolean) {
      slowFrames = elapsed > SLOW_MS ? slowFrames + 1 : 0;
      slow ||= slowFrames === SLOW_FRAMES;
      if (lagFrames < LAG_FRAMES) lagFrames = elapsed > LAG_MS && !spaced ? lagFrames + 1 : 0;
    },
    get slow() {
      return slow;
    },
    get lags() {
      return slow || lagFrames === LAG_FRAMES;
    },
  };
}
