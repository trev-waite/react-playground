export type Point = [number, number];

/**
 * A page turning on a spine down its left edge, its bottom-right corner lifted and carried over to the
 * left. The page folds along the line halfway between where the corner was and where it is now: the part
 * nearer the old corner lifts away, flips over that line, and shows its back.
 */
export type Fold = {
  /** What still lies flat. */
  flat: Point[];
  /** What has lifted, in the page's own coordinates, before it flips over the fold. */
  lifted: Point[];
  /**
   * The flip over the fold, as a CSS `matrix()` about the page's top-left corner, foreshortened toward the
   * fold while the page stands up off the paper mid-turn.
   */
  flip: [number, number, number, number, number, number];
  /** Where the fold crosses the page, and the fold's angle in degrees, the lifted side lying below it. */
  at: Point;
  angle: number;
};

/** How high the corner rises on its way over, as a share of the page's height. */
const LIFT = 0.42;
/** How narrow the lifted page looks at the top of its arc, standing up off the paper. */
const STANDING = 0.6;

/** Keeps the part of a convex polygon on the side of a line where `(p - at) · normal` is at least zero. */
export function clip(polygon: Point[], at: Point, normal: Point): Point[] {
  const side = ([x, y]: Point) => (x - at[0]) * normal[0] + (y - at[1]) * normal[1];
  const kept: Point[] = [];
  polygon.forEach((point, index) => {
    const next = polygon[(index + 1) % polygon.length]!;
    const a = side(point);
    const b = side(next);
    if (a >= 0) kept.push(point);
    if ((a >= 0) !== (b >= 0)) {
      const t = a / (a - b);
      kept.push([point[0] + (next[0] - point[0]) * t, point[1] + (next[1] - point[1]) * t]);
    }
  });
  return kept;
}

/** The fold `progress` of the way through a turn, 0 flat and 1 laid over onto the left of the spine. */
export function foldAt(progress: number, width: number, height: number): Fold | null {
  const t = Math.min(1, Math.max(0, progress));
  const corner: Point = [width, height];
  const lifted: Point = [width * (1 - 2 * t), height * (1 - LIFT * Math.sin(Math.PI * t))];
  const dx = lifted[0] - corner[0];
  const dy = lifted[1] - corner[1];
  const length = Math.hypot(dx, dy);
  if (length < 0.5) return null;
  const normal: Point = [dx / length, dy / length];
  const at: Point = [(corner[0] + lifted[0]) / 2, (corner[1] + lifted[1]) / 2];
  const page: Point[] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  const [nx, ny] = normal;
  const shift = 2 * (at[0] * nx + at[1] * ny);
  const reflect = [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny] as const;
  const squeeze = 1 - STANDING * Math.sin(Math.PI * t);
  const s = 1 - squeeze;
  const squash = [1 - s * nx * nx, -s * nx * ny, -s * nx * ny, 1 - s * ny * ny] as const;
  const times = (m: readonly number[], v: Point): Point => [m[0]! * v[0] + m[2]! * v[1], m[1]! * v[0] + m[3]! * v[1]];
  const column = (index: 0 | 1) => times(squash, index === 0 ? [reflect[0], reflect[1]] : [reflect[2], reflect[3]]);
  const moved = times(squash, [shift * nx - at[0], shift * ny - at[1]]);
  const [a, b] = column(0);
  const [c, d] = column(1);
  return {
    flat: clip(page, at, normal),
    lifted: clip(page, at, [-nx, -ny]),
    flip: [a, b, c, d, at[0] + moved[0], at[1] + moved[1]],
    at,
    angle: (Math.atan2(normal[0], -normal[1]) * 180) / Math.PI,
  };
}

export function polygonCss(points: Point[]): string {
  if (points.length < 3) return "polygon(0 0, 0 0, 0 0)";
  return `polygon(${points.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(", ")})`;
}
