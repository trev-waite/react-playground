const TURN = Math.PI * 2;
const RING = 30;
const STEPS = 18;
const STROKE_MS = 1500;
const STROKES_PER_LAP = 2;

/** Half the width of the square the mark turns in, with room for its line. */
export const REACH = 44;
export const LAP_MS = STROKE_MS * STROKES_PER_LAP;

type Point = [x: number, y: number];

export type Pose = { turn: number; phase: number };

/** The leading point's angle in degrees and how far the stroke has run, `ms` into the loop. Each stroke pushes it on a little. */
export function poseAt(ms: number): Pose {
  const phase = ((ms % LAP_MS) / STROKE_MS) * TURN;
  return { turn: (phase / STROKES_PER_LAP) * (360 / TURN) + 9 * Math.sin(phase), phase };
}

/**
 * Where filament `u` (-1 the inner edge, 1 the outer) runs at `s` along the trail, 0 at its leading point and 1 at its tip.
 * A stroke reaches a point later the further back it lies, and the edges later than the middle, so the tips follow through.
 */
export function filament(u: number, s: number, phase: number): Point {
  const edge = Math.abs(u) ** 1.6;
  const loose = s * s;
  const beat = phase - s * 4.6 - edge * loose * 0.8;
  const spread = 13 * s ** 1.4 * (0.72 + 0.28 * Math.cos(beat + 0.9));
  const radius = RING + 5 * loose * Math.sin(beat) + u * spread;
  const angle = -s * (3.7 - 0.4 * edge) - 0.16 * u * loose * Math.cos(beat);
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
}

/** Paths are written in hundredths, since whole numbers are far quicker to write out than decimals. */
export const UNIT = 100;
const write = ([x, y]: Point) => `${Math.round(x * UNIT)} ${Math.round(y * UNIT)}`;

function curve(points: Point[]): string {
  const last = points.length - 1;
  let path = "";
  for (let i = 1; i < last; i++) {
    const [x, y] = points[i]!;
    const next = points[i + 1]!;
    path += `Q${write([x, y])} ${write(i + 1 === last ? next : [(x + next[0]) / 2, (y + next[1]) / 2])}`;
  }
  return path;
}

/** The trail at `phase` of its stroke: `count` filaments as one path, and the sheet they lie in. */
export function trail(phase: number, count: number): { lines: string; sheet: string } {
  const filaments = Array.from({ length: count }, (_, i) =>
    Array.from({ length: STEPS + 1 }, (_, step) => filament((2 * i) / (count - 1) - 1, step / STEPS, phase)),
  );
  const start = `M${write([RING, 0])}`;
  const inner = filaments[0]!;
  const outer = filaments[count - 1]!;
  return {
    lines: filaments.map(points => start + curve(points)).join(""),
    sheet: `${start}${curve(inner)}L${filaments.map(points => write(points[STEPS]!)).join(" ")}${curve(outer.toReversed())}Z`,
  };
}

/** How a mark `size` pixels wide is drawn: as many filaments as it can hold apart, each one's width in pixels, and how faint the tips fade. */
export function weave(size: number): { count: number; width: number; tip: number } {
  const room = Math.min(1, Math.max(0, (size - 16) / 112));
  return { count: Math.round(4 + 12 * Math.sqrt(room)), width: 1.2 - 0.4 * room, tip: 0.4 - 0.3 * Math.sqrt(room) };
}
