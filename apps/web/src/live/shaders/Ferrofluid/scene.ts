import { canGlow } from "@/live/kit/glStore";
import { boxOf } from "@/live/kit/MeasuredBox/outline";
import type { Scene } from "@/live/kit/MeasuredBox/startBox";
import { levelWith, type Place, type Vector, type View } from "@/live/kit/MeasuredBox/view";
import { createBlob, HALF } from "./blob";
import { buildRenderer } from "./renderer";

/** From the magnet's coming to every spike standing, and from its going to the drop nearly round again. */
const STANDING_AFTER = 3;
const ROUND_AFTER = 7;
/** How far from the middle the magnet may be led, so the spikes about it stay in the box. */
const LEASH = 1;

export function ferrofluid(): Scene {
  const box = boxOf(HALF, HALF * 5);
  const blob = createBlob();
  /** A mouse leads the magnet only once it has been put there by hand. */
  let led = false;

  function under(view: View, at: Place): Vector {
    const [x, y, z] = levelWith(view, box.distance, at, blob.place);
    const held = (part: number) => Math.max(-LEASH, Math.min(LEASH, part));
    return [held(x), held(y), held(z)];
  }

  /** In from one side of the picture or out by the other, a little up and toward the camera so it is seen whole. */
  function across(view: View, side: number): Vector {
    const { right, up, toward } = view;
    const way = (axis: 0 | 1 | 2) => right[axis] * side + up[axis] * 0.35 + toward[axis] * 0.3;
    return [way(0), way(1), way(2)];
  }

  function bring(view: View, goal: Vector) {
    blob.draw(goal, across(view, 1));
  }

  return {
    box,
    opening: { yaw: 0.62, pitch: 0.32, tallPitch: 0.4 },
    pitches: [-0.4, 1.2],
    unasked: { first: 1.2, every: 7.5 },

    build: gl => (canGlow(gl) ? buildRenderer(gl, box, blob) : null),

    advance: seconds => blob.advance(seconds),

    tap(view, at) {
      if (blob.drawn) {
        blob.release(across(view, -1));
        led = false;
        return { said: "The magnet flies out and the liquid pulls itself round again, shedding drops.", stillAfter: ROUND_AFTER };
      }
      bring(view, at ? under(view, at) : blob.place);
      led = at !== null;
      return { said: "A magnet flies in, and the liquid closes round it and stands in spikes.", stillAfter: STANDING_AFTER };
    },

    show(view) {
      if (blob.drawn) blob.release(across(view, -1));
      else bring(view, blob.place);
    },

    hover(view, at) {
      if (led && at) blob.lead(under(view, at));
    },
  };
}
