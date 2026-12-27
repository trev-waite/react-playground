import { visibleLoop } from "@/live/kit/visibleLoop";
import { FRAMES, type Blame, type Motion } from "./motion";

const MORPH_MS = 480;
const REWIND_MS = 640;
/** A breath at the start, so the eye is there when it leaves; longer when the card has only just come into view. */
const READY_MS = 200;
const ARRIVE_MS = 640;
/** Slower than life, to follow by eye. */
const PLAY_MS = 1900;
/** The shares of a run spent getting up to speed and slowing to a stop. */
const [SPEED_UP, SLOW_DOWN] = [0.12, 0.3];
const END = FRAMES - 1;

export type View = {
  /** Shapes every frame to its value. */
  shape: (values: Motion) => void;
  /** Shows the recording as far as `frame`, which can fall between two, with the frames to blame marked. `seconds` have passed since the last call, or 0 to go there at once, `playing` or winding back. Returns whether anything is still moving. */
  playTo: (values: Motion, frame: number, blame: Blame | undefined, seconds: number, playing: boolean) => boolean;
  /** The frame and value under a pointer. */
  place: (event: { clientX: number; clientY: number }) => { frame: number; value: number };
};

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const easeOut = (t: number) => 1 - (1 - Math.min(1, t)) ** 3;
const easeInOut = (t: number) => t * t * (3 - 2 * t);

/** How far into the recording a run is: up to an even speed, then gently to its end. */
export function played(t: number): number {
  const cruise = 1 / (1 - SPEED_UP / 2 - SLOW_DOWN / 2);
  if (t <= 0) return 0;
  if (t < SPEED_UP) return (cruise * t * t) / (2 * SPEED_UP);
  if (t < 1 - SLOW_DOWN) return cruise * (t - SPEED_UP / 2);
  return t < 1 ? 1 - (cruise * (1 - t) ** 2) / (2 * SLOW_DOWN) : 1;
}

/** Plays a view of a motion. A new motion bends into place while the last run winds back; one drawn by hand shows at once and waits. */
export function player(root: HTMLElement, view: View) {
  let shown: Motion | undefined;
  let from: Motion = [];
  let to: Motion = [];
  let blame: Blame | undefined;
  let morph = 1;
  let frame = END;
  let rested = END;
  // Milliseconds into winding back, waiting, then playing.
  let run = Infinity;

  function paint(seconds: number): boolean {
    const t = (run - REWIND_MS - READY_MS) / PLAY_MS;
    const winding = run < REWIND_MS;
    frame = winding ? rested * (1 - easeInOut(run / REWIND_MS)) : played(t) * END;
    // A bend on its way is not the motion judged, so blame waits until it is there.
    const moving = view.playTo(shown!, frame, morph === 1 ? blame : undefined, seconds, t >= 0);
    return moving || t < 1;
  }

  const loop = visibleLoop(root, (_, delta) => {
    const dt = Math.min(delta, 50);
    if (morph < 1) {
      morph = Math.min(1, morph + dt / MORPH_MS);
      shown = to.map((value, at) => from[at]! + (value - from[at]!) * easeOut(morph));
      view.shape(shown);
    }
    run += dt;
    if (!paint(dt / 1000)) loop.sleep();
    return true;
  });
  loop.sleep();

  function replay() {
    rested = frame;
    // Nothing winds back from the start, or for anyone who asked for less motion.
    run = frame === 0 || reducedMotion() ? REWIND_MS : 0;
    if (run) paint(0);
    loop.wake();
  }

  return {
    replay,
    place: view.place,
    show(values: Motion, blamed: Blame, byHand: boolean) {
      const arriving = !shown;
      const still = byHand || reducedMotion();
      from = shown ?? values;
      [to, blame] = [values, blamed];
      if (!arriving && !still) {
        morph = 0;
        return replay();
      }
      [shown, morph] = [values, 1];
      run = still ? Infinity : REWIND_MS + READY_MS - ARRIVE_MS;
      if (!still) rested = 0;
      view.shape(shown);
      paint(0);
      if (still) loop.sleep();
      else loop.wake();
    },
    stop: loop.stop,
  };
}
