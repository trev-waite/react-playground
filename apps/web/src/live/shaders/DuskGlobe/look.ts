import type { Point } from "./orbit";
import type { View } from "./view";

/** One moment of the ball, for a look to draw. */
type Shot = {
  view: View;
  /** Seconds the water has rolled for. */
  time: number;
  /** Seconds since the last moment, or 0 to draw that one again. */
  seconds: number;
  /** How much of its detail to draw, up to 1. */
  detail: number;
  /** Whether the focus ring goes round the ball. */
  focused: boolean;
  /** Where a hand or a stroke is on the ball. */
  hand: Point | null;
  /** Whether it moved there. The ball sways under a hand that rests on it, which is no reason to stir. */
  moved: boolean;
  /** Whether it has only just taken hold, and so came from nowhere. */
  anew: boolean;
  /** Where the ball was tapped. */
  tapped: Point | null;
};

/** One way to fill the ball. Only the one that shows is drawn. */
export type Look = {
  /** Whether nothing in it moves but the sway and the swell. */
  readonly calm: boolean;
  draw(shot: Shot): void;
};

/** What a look tells the ball it fills. */
export type LookHost = {
  /** Given the look once it can be drawn, and null once it cannot be any more. */
  ready: (look: Look | null) => void;
  /** Draws the last moment again, on a canvas that a new size has cleared. */
  redraw: () => void;
  /** It cannot run, or has stopped for good. */
  failed: () => void;
};
