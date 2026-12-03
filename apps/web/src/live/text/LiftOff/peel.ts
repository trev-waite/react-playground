import type { Box } from "./layout";

/**
 * How a letter stands `away` of the way through its lift. Along `direction`, everything behind the `hinge`
 * line has come off the page: it rolls over a curl of radius `curl`, then leaves in a straight sheet turned
 * `angle` up from the page. Past `angle` = π/2 the sheet leans back over the letter and shows its underside.
 * Once the hinge has crossed the whole letter it is free: it turns `spin` about its own middle, back toward
 * face up as the peel's tension lets go, rises `lift` toward the viewer, and drifts by `drift`.
 */
export type Peel = {
  direction: [number, number];
  hinge: number;
  curl: number;
  angle: number;
  spin: number;
  lift: number;
  drift: [number, number];
  /** 1 fully there, 0 gone. */
  fade: number;
  /** Extra blur as it dissolves, in CSS pixels. */
  haze: number;
};

/** The share of the lift spent peeling; the rest is the free letter floating away. */
export const PEELED_AT = 0.5;
const FOLD = Math.PI * 0.64;
/** How far a free letter still leans from the page once it has flipped back. */
const LEAN = Math.PI * 0.14;

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => t * t * (3 - 2 * t);
const smoothBetween = (from: number, to: number, t: number) => smooth(clamp((t - from) / (to - from)));

/** The span of `box` along `direction`: where the peel starts and where it has crossed the whole letter. */
export function spanOf(box: Box, direction: readonly [number, number]): [number, number] {
  const along = [box.left * direction[0] + box.top * direction[1], box.right * direction[0] + box.top * direction[1], box.left * direction[0] + box.bottom * direction[1], box.right * direction[0] + box.bottom * direction[1]];
  return [Math.min(...along), Math.max(...along)];
}

export function peelAt(away: number, ink: Box, font: number, direction: [number, number], seed: number): Peel {
  const [start, end] = spanOf(ink, direction);
  const peeling = clamp(away / PEELED_AT);
  const flying = clamp((away - PEELED_AT) / (1 - PEELED_AT));
  const rise = smooth(flying);
  return {
    direction,
    hinge: start - font * 0.02 + (end - start + font * 0.06) * (1 - (1 - peeling) ** 1.5),
    curl: font * (0.16 + 0.24 * rise),
    angle: FOLD * (1 - (1 - peeling) ** 2.4),
    spin: (LEAN + seed * 0.2 - FOLD) * smoothBetween(0, 0.55, flying),
    lift: font * 3.2 * rise ** 1.3,
    drift: [(direction[0] * 0.9 + seed * 0.4) * font * rise, (direction[1] * 0.9 - 0.8) * font * rise],
    fade: 1 - smoothBetween(0.42, 0.98, flying),
    haze: font * 0.24 * smoothBetween(0.25, 1, flying),
  };
}
