import { boxOf } from "@/live/shaders/MeasuredBoxes/outline";
import type { Scene } from "@/live/shaders/MeasuredBoxes/startBox";
import { levelWith, type Place, type View } from "@/live/shaders/MeasuredBoxes/view";
import { launch, pipelines, type Flight } from "./flight";
import { createFlock, type Flock } from "./flock";
import { HALF } from "./shaders";

/** Seconds the flock flies before it is first seen, to find its shape. */
const FORMING = 4.8;
/** From the falcon's start to the flock at its most torn. */
const SPLIT_AFTER = 3.05;

export function murmuration(): Scene {
  const box = boxOf(HALF, HALF * 5.2);
  // A phone's screen is small enough that fewer birds fill it as well.
  const small = window.matchMedia("(max-width: 50rem), (pointer: coarse)").matches;
  const birds = small ? 3900 : 6500;
  let flock: Flock;
  let seconds = 0;
  let flight: Flight | null = null;

  /** Where in the flock's own depth a line of sight passes. */
  function through(view: View, at: Place): readonly [number, number, number] {
    const found = levelWith(view, box.distance, at, flock.center);
    const held = (axis: 0 | 1 | 2) => Math.max(-HALF * 0.8, Math.min(HALF * 0.8, found[axis]));
    return [held(0), held(1), held(2)];
  }

  function stoop(view: View, at: Place | null) {
    const [x, y, z] = at ? through(view, at) : flock.center;
    // Across the picture from the left or right, so its dive is seen from the side.
    flock.stoop(x, y, z, [view.right[0], view.right[2]]);
  }

  return {
    box,
    opening: { yaw: 0.5, pitch: 0.13, tallPitch: 0.2 },
    // From lower down, the water would be seen from under.
    pitches: [-0.12, 0.9],
    unasked: { first: 3.5, every: 19 },

    * build(session) {
      let ready: Awaited<ReturnType<typeof pipelines>> | null | undefined;
      void pipelines(session).then(value => { ready = value; }, () => { ready = null; });
      while (ready === undefined) yield;
      if (!ready) return null;
      flock = createFlock(birds, HALF);
      const pilot = launch(session, ready, flock, box);
      flight = pilot;
      let handed = false;
      try {
        let until = performance.now() + 6;
        for (let formed = 0; formed < FORMING; formed += 1 / 30) {
          flock.advance(1 / 30, pilot.advance);
          if (performance.now() > until) {
            yield;
            until = performance.now() + 6;
          }
        }
        handed = true;
        return {
          draw: frame => pilot.draw(frame, seconds),
          dispose: pilot.dispose,
        };
      } finally { if (!handed) pilot.dispose(); }
    },

    advance(step) {
      seconds += step;
      if (flight) flock.advance(step, flight.advance);
    },

    tap(view, at) {
      stoop(view, at);
      return { said: "A falcon dives through the flock, which splits around it and closes again.", stillAfter: SPLIT_AFTER };
    },

    show: view => stoop(view, null),
  };
}
