import { canGlow } from "@/live/kit/glStore";
import { boxOf } from "@/live/kit/MeasuredBox/outline";
import type { Scene } from "@/live/kit/MeasuredBox/startBox";
import { onPlane } from "@/live/kit/MeasuredBox/view";
import { createPool, DISH_RADIUS } from "./pool";
import { buildRenderer } from "./renderer";
import { HALF, LIQUID } from "./shaders";

/** From the magnet's rise to every spike standing. */
const STANDING_AFTER = 2.4;
/** A tap this far outside the dish still means the edge of it. */
const BESIDE = 1.5;

export function ferrofluid(): Scene {
  const box = boxOf(HALF, HALF * 5);
  const pool = createPool();
  /** A mouse leads the magnet only once it has been put there by hand. */
  let led = false;

  return {
    box,
    opening: { yaw: 0.62, pitch: 0.36, tallPitch: 0.5 },
    pitches: [0.075, 1.2],
    unasked: { first: 1.2, every: 6.5 },

    build: gl => (canGlow(gl) ? buildRenderer(gl, box, pool) : null),

    advance: seconds => pool.step(seconds),

    tap(view, at) {
      if (pool.raised) {
        pool.drop();
        led = false;
        return { said: "The magnet drops away and the spikes sink back.", stillAfter: STANDING_AFTER };
      }
      const place = at && onPlane(view, box.distance, at, LIQUID);
      if (place && Math.hypot(place.x, place.z) < DISH_RADIUS + BESIDE) pool.raise(place.x, place.z);
      else pool.raise(0, 0);
      led = at !== null;
      return { said: "A magnet comes up under the dish and the liquid stands in spikes.", stillAfter: STANDING_AFTER };
    },

    show() {
      if (pool.raised) pool.drop();
      else pool.raise(0, 0);
    },

    hover(view, at) {
      if (!led || !at) return;
      const place = onPlane(view, box.distance, at, LIQUID);
      if (place) pool.slide(place.x, place.z);
    },
  };
}
