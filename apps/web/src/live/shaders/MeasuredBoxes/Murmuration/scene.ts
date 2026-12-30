import { meanwhile } from "@/live/shaders/MeasuredBoxes/meanwhile";
import { boxOf } from "@/live/shaders/MeasuredBoxes/outline";
import type { Scene } from "@/live/shaders/MeasuredBoxes/startBox";
import { levelWith, type Place, type View } from "@/live/shaders/MeasuredBoxes/view";
import { launch, pipelines, type Flight } from "./flight";
import { createFlock, type Flock } from "./flock";
import { buildRenderer } from "./renderer";
import { HALF } from "./shaders";

const MOST_BIRDS = 5000;
const FEWEST_BIRDS = 3000;
/** Seconds the flock flies before it is first seen, to find its shape. */
const FORMING = 4.8;
/** From the falcon's start to the flock at its most torn. */
const SPLIT_AFTER = 3.05;

export function murmuration(): Scene {
  const box = boxOf(HALF, HALF * 5.2);
  // A phone's screen is small enough that fewer birds fill it as well.
  const small = window.matchMedia("(max-width: 50rem), (pointer: coarse)").matches;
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

  function* form(): Generator<undefined, void, undefined> {
    for (let formed = 0; formed < FORMING; formed += 1 / 30) {
      flock.advance(1 / 30, flight?.advance);
      yield;
    }
  }

  return {
    box,
    opening: { yaw: 0.5, pitch: 0.13, tallPitch: 0.2 },
    // From lower down, the water would be seen from under.
    pitches: [-0.12, 0.9],
    unasked: { first: 3.5, every: 19 },

    * build(gl, gpu) {
      const until = performance.now() + 500;
      while (gpu.current === undefined && performance.now() < until) yield;
      const session = gpu.current;
      let ready: Awaited<ReturnType<typeof pipelines>> | null | undefined;
      if (session) {
        void pipelines(session).then(value => { ready = value; }, () => { ready = null; });
        while (ready === undefined && performance.now() < until + 500) yield;
      }
      const birds = small ? FEWEST_BIRDS : MOST_BIRDS;
      // The GPU packs bird indices into 13 bits. Even the larger desktop flock stays below 8192.
      if (session && ready && session === gpu.current) {
        flock = createFlock(birds * 1.3, HALF);
        flight = launch(session, ready, flock, box.distance);
      } else flock = createFlock(birds, HALF);
      function release() {
        flight?.dispose();
        flight = null;
        flock.sight(null);
      }
      function active() {
        if (flight && session !== gpu.current) release();
        return !!flight;
      }
      let handed = false;
      try {
        const painter = yield* meanwhile(buildRenderer(gl, box, flock, () => seconds, active), form());
        if (!painter) return null;
        handed = true;
        return {
          draw(frame) {
            const owed = painter.draw(frame);
            flight?.draw(frame, seconds);
            return owed;
          },
          dispose() { release(); painter.dispose(); },
        };
      } finally { if (!handed) release(); }
    },

    advance(step) {
      seconds += step;
      flock.advance(step, flight?.advance);
    },

    tap(view, at) {
      stoop(view, at);
      return { said: "A falcon dives through the flock, which splits around it and closes again.", stillAfter: SPLIT_AFTER };
    },

    show: view => stoop(view, null),
  };
}
