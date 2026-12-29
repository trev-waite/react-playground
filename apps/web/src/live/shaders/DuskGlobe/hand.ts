export type Place = { x: number; y: number };
type Disc = { x: number; y: number; radius: number };

/** The share of the shorter side the globe spans, leaving room for its glow. */
const SPAN = 0.88;

export function globeIn(width: number, height: number): Disc {
  return { x: width / 2, y: height / 2, radius: (Math.min(width, height) * SPAN) / 2 };
}

export function onGlobe(globe: Disc, at: Place): boolean {
  return Math.hypot(at.x - globe.x, at.y - globe.y) <= globe.radius;
}

/** A point as a share of the way across the globe and up it from its foot. One past the rim counts as on it. */
export function placeOn(globe: Disc, at: Place): [number, number] {
  const x = (at.x - globe.x) / globe.radius;
  const y = (globe.y - at.y) / globe.radius;
  const from = Math.max(1, Math.hypot(x, y));
  return [(x / from + 1) / 2, (y / from + 1) / 2];
}
