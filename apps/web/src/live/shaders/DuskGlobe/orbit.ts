import { follow, type Spring } from "@/live/kit/spring";
import { aim, PITCH, PITCHES, viewFrom, type Aim, type View } from "./view";

/** A place on the picture of the ball, from its middle at 0 to its edges at 1, right and up. */
export type Point = readonly [number, number];
/** A drag made without a hand. */
export type Stroke = { from: Point; to: Point; bow: number; seconds: number };

/** How closely the ball keeps up with a hand that turns it, how soon it stops once let go, and how far it sways by itself, in radians. */
const HELD = 36;
const GLIDE = 2.6;
const SWAY = 0.12;
const SWAY_SPEED = 0.4;

const tilt = (pitch: number) => Math.min(PITCHES[1], Math.max(PITCHES[0], pitch));

/** Where a stroke is, eased at both ends and bowed out from the straight line. */
function reached({ from, to, bow }: Stroke, share: number): Point {
  const t = share * share * (3 - 2 * share);
  const out = Math.sin(Math.PI * t) * bow;
  return [from[0] + (to[0] - from[0]) * t - (to[1] - from[1]) * out, from[1] + (to[1] - from[1]) * t + (to[0] - from[0]) * out];
}

/** The eye's way round the ball, by hand and by strokes. `opening` brings it to the view the ball was composed for. */
export function createOrbit(opening: Stroke | null) {
  /** Where the eye is bound, before it sways. */
  const bound = { yaw: 0, pitch: PITCH };
  if (opening) turn(opening.to, opening.from);
  const yaw: Spring = { at: bound.yaw, speed: 0 };
  const pitch: Spring = { at: bound.pitch, speed: 0 };
  let swayed = 0;
  let seconds = 0;
  let held = false;
  let stroke: (Stroke & { share: number }) | null = null;
  /** Where a stroke that a hand stopped was taking the eye. */
  let stopped: { yaw: number; pitch: number } | null = null;

  /** Turns the ball as if its near side went along with a hand. */
  function turn(from: Point, to: Point) {
    bound.yaw -= to[0] - from[0];
    bound.pitch = tilt(bound.pitch - (to[1] - from[1]));
  }

  /** Ends a stroke, but still turns the ball to where it was going. */
  function cut() {
    if (stroke) turn(reached(stroke, stroke.share), stroke.to);
    stroke = null;
  }

  return {
    get view(): View {
      return viewFrom(yaw.at, pitch.at);
    },
    get stroking() {
      return stroke !== null;
    },
    /** Whether it only sways. */
    get idle() {
      return !held && !stroke && Math.abs(yaw.speed) < 2 * SWAY * SWAY_SPEED && Math.abs(pitch.speed) < 0.01;
    },
    turn,
    cut,

    under([x, y]: Point): Aim {
      return aim(viewFrom(yaw.at, pitch.at), { x: 0, y: 0, radius: 1 }, x, -y);
    },

    /** Stops the ball under a hand. */
    hold() {
      held = true;
      const stroking = stroke !== null;
      cut();
      stopped = stroking ? { ...bound } : null;
      bound.yaw = yaw.at - swayed;
      bound.pitch = pitch.at;
    },

    /** Lets it glide on from the speed it was turned at, or after a mere tap finish the stroke it was in. */
    release(tapped: boolean) {
      held = false;
      if (tapped && stopped) {
        Object.assign(bound, stopped);
        return;
      }
      bound.yaw = yaw.at - swayed + yaw.speed / GLIDE;
      bound.pitch = tilt(pitch.at + pitch.speed / GLIDE);
    },

    sweep(next: Stroke) {
      cut();
      stroke = { ...next, share: 0 };
    },

    /** Moves on by some seconds, or with `still` straight to where it is bound. Returns where a stroke is on the ball. */
    advance(step: number, still: boolean): Point | null {
      let at: Point | null = null;
      const pull = held || stroke ? HELD : GLIDE;
      if (stroke) {
        const from = reached(stroke, stroke.share);
        stroke.share = Math.min(1, stroke.share + step / stroke.seconds);
        at = reached(stroke, stroke.share);
        turn(from, at);
        if (stroke.share === 1) stroke = null;
      }
      if (still) {
        Object.assign(yaw, { at: bound.yaw + swayed, speed: 0 });
        Object.assign(pitch, { at: bound.pitch, speed: 0 });
        return at;
      }
      seconds += step;
      swayed = Math.sin(seconds * SWAY_SPEED) * SWAY;
      follow(yaw, bound.yaw + swayed, pull, step);
      follow(pitch, bound.pitch, pull, step);
      return at;
    },
  };
}
