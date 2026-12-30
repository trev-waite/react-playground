import type { Scene } from "@/live/shaders/MeasuredBoxes/startBox";
import { onPlane, type View } from "@/live/shaders/MeasuredBoxes/view";
import { canGlow } from "@/live/kit/glStore";
import { BOX, drawBox } from "./box";
import { CAMERA_DISTANCE, tracePaths } from "./geodesic";
import { buildRenderer, type Body } from "./renderer";
import { GRAINS, dropStar, glowOf, LIGHT_SPEED, START, stepStar, type Star } from "./star";
import { see } from "./view";

const MOST_STARS = 4;
/** A star this faint is gone. */
const LEAST_GLOW = 0.05;
const STAR_STEP = 1 / 120;
/** The hole's glow over the last moments, so its light can reach the box as late as it should. */
const ECHO_STEPS = 128;
const ECHO_SECONDS = 4;
/** From letting a star go to its thread arching over the hole. */
const TORN_AFTER = 5.16;

const yawOf = ({ toward }: View) => Math.atan2(toward[0], toward[2]);

export function blackHole(): Scene {
  const paths = tracePaths();
  const echoes = new Float32Array(ECHO_STEPS);
  let seconds = 40;
  let flare = 0;
  let stars: Star[] = [];
  // A small sample feeds the flare and the two lensed images without waiting for the GPU.
  let sample = GRAINS;

  /** How much brighter the box is at a distance from the hole, for light that left when it was flaring. */
  function lit(distance: number): number {
    const late = Math.min(ECHO_SECONDS, distance / LIGHT_SPEED);
    const back = ((seconds - late) / ECHO_SECONDS) * ECHO_STEPS;
    const low = Math.floor(back);
    const at = (index: number) => echoes[((index % ECHO_STEPS) + ECHO_STEPS) % ECHO_STEPS]!;
    return 1 + (at(low) + (at(low + 1) - at(low)) * (back - low)) * (BOX.half / distance) ** 2 * 4;
  }

  function bodiesOf(view: View): Body[] {
    const bodies: Body[] = [];
    for (const star of stars) {
      const strength = glowOf(star) * (star.torn < 0 ? 1 : Math.exp(-star.torn * 2.4));
      if (strength < 0.01) continue;
      let { x, z } = star;
      if (star.torn >= 0) {
        x = z = 0;
        const sample = 64;
        for (let i = 0; i < sample; i++) {
          x += star.grains[i * 4]! / sample;
          z += star.grains[i * 4 + 1]! / sample;
        }
      }
      const reach = 0.02;
      for (const second of [false, true]) {
        const here = see(paths, view, [x, 0, z], second);
        const next = see(paths, view, [x + star.vx * reach, 0, z + star.vz * reach], second);
        const run = Math.hypot(next.x - here.x, next.y - here.y) || 1;
        const pull = star.torn < 0 ? 0 : star.torn * 2.4;
        bodies.push({
          x: here.x,
          y: here.y,
          radius: (second ? 0.12 : 0.34) / CAMERA_DISTANCE,
          along: [(next.x - here.x) / run, (next.y - here.y) / run],
          length: 1 + pull,
          strength: second ? strength * 0.5 : strength,
          swept: here.swept,
        });
      }
    }
    return bodies;
  }

  const drop = (angle: number) => {
    stars = [...stars.slice(1 - MOST_STARS), dropStar(angle)];
  };

  return {
    box: BOX,
    opening: { yaw: 0.62, pitch: 0.28, tallPitch: 0.46 },
    pitches: [0.075, 1.2],
    unasked: { first: 1.5, every: 21 },

    * build(gl) {
      const renderer = canGlow(gl) ? yield* buildRenderer(gl, paths) : null;
      if (!renderer) return null;
      sample = gl.getExtension("EXT_color_buffer_float") ? 256 : GRAINS;
      return {
        draw({ view, scale, labels, ...frame }) {
          const strokes = drawBox(paths, view, scale, lit, labels);
          return renderer.draw({ ...frame, view, scale, seconds, flare, stars, bodies: bodiesOf(view), strokes });
        },
        dispose: renderer.dispose,
      };
    },

    advance(step) {
      const pieces = Math.max(1, Math.round(step / STAR_STEP));
      for (let piece = 0; piece < pieces; piece++) {
        for (const star of stars) flare += stepStar(star, step / pieces, sample) * 13;
      }
      stars = stars.filter(star => star.torn < 0 || glowOf(star) > LEAST_GLOW);
      flare *= Math.exp(-step / 1.1);
      const was = Math.floor((seconds / ECHO_SECONDS) * ECHO_STEPS);
      seconds += step;
      const now = Math.floor((seconds / ECHO_SECONDS) * ECHO_STEPS);
      for (let index = was + 1; index <= now; index++) echoes[index % ECHO_STEPS] = flare;
    },

    tap(view, at, still) {
      const beside = yawOf(view) + Math.PI / 2;
      if (still) {
        // Always from the side that shows its thread arching over the hole.
        stars = [];
        drop(beside);
      } else {
        const place = at && onPlane(view, CAMERA_DISTANCE, at);
        drop(place && Math.hypot(place.x, place.z) < START * 3 ? Math.atan2(place.x, place.z) : beside + Math.random() - 0.5);
      }
      return { said: "A star falls toward the hole and is pulled apart.", stillAfter: TORN_AFTER };
    },

    show(view) {
      drop(yawOf(view) + 0.9 + Math.random() * 1.2);
    },
  };
}
