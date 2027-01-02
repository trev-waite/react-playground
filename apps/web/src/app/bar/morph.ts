/**
 * The bottom bar is one surface with three forms: the grid's search, an open
 * card's caption, and that card's code. Going from one form to the next is a
 * morph, and every morph works the same way: a single progress, 0 at the form
 * it leaves and 1 at the form it becomes. That progress reshapes the surface
 * and runs the same phases over its content, whatever drives it: a card's
 * flight for search to caption, or the sheet's own spring for caption to code.
 *
 * This file is the morph's arithmetic. `surface.ts` draws a morph on an
 * element, and `captionLoan.ts` lends a card's caption, which every morph
 * passes through, to the surface drawing it.
 */

/** A form's outline in the viewport: the distances from its top and left to each edge. Every form has the same corners. */
export type Edges = { top: number; right: number; bottom: number; left: number };

/** The two forms a morph runs between, and the box its surface is measured in. */
export type MorphEnds = { from: Edges; to: Edges; within: Edges };

/** How far a morph's content has got, each part from 0 to 1. */
export type MorphFrame = {
  /** How far the leaving form's content has faded away. */
  out: number;
  /** How far the arriving form's content has come in. */
  in: number;
  /** How far the surface's paint has turned from the leaving form's to the arriving form's. */
  paint: number;
};

type Phase = readonly [start: number, end: number];

/**
 * The stretch of progress that each part of a frame runs over. Every morph
 * in the bar times its content the same way: the leaving content is gone
 * before the arriving content starts, and the paint turns in between.
 */
export const MORPH_PHASES: { readonly [Part in keyof MorphFrame]: Phase } = {
  out: [0, 0.35],
  in: [0.35, 0.9],
  paint: [0.3, 0.8],
};

function smoothstep(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function through([start, end]: Phase, progress: number): number {
  return smoothstep((progress - start) / (end - start));
}

/** The frame at `progress`. A spring that runs past 1 or below 0 holds the content where it ends. */
export function morphFrame(progress: number): MorphFrame {
  return {
    out: through(MORPH_PHASES.out, progress),
    in: through(MORPH_PHASES.in, progress),
    paint: through(MORPH_PHASES.paint, progress),
  };
}

function mix(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/** The outline at `progress`, edge by edge. A spring's overshoot carries the shape on past `to`, as it carries everything else. */
export function mixShape(from: Edges, to: Edges, progress: number): Edges {
  return {
    top: mix(from.top, to.top, progress),
    right: mix(from.right, to.right, progress),
    bottom: mix(from.bottom, to.bottom, progress),
    left: mix(from.left, to.left, progress),
  };
}

/** `shape` with each edge moved on by `by`. */
export function shiftShape(shape: Edges, by: Edges): Edges {
  return { top: shape.top + by.top, right: shape.right + by.right, bottom: shape.bottom + by.bottom, left: shape.left + by.left };
}

/** How far in from each edge of `box` the edges of `shape` lie. A negative value is outside the box. */
export function insetWithin(shape: Edges, box: Edges): Edges {
  return {
    top: shape.top - box.top,
    right: box.right - shape.right,
    bottom: box.bottom - shape.bottom,
    left: shape.left - box.left,
  };
}
