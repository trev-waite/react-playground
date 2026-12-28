import { CAMERA_DISTANCE, CRITICAL } from "./geodesic";
import { dot, see, type Vector, type View } from "./view";

/** Half the box's side. The hole is 100 million suns, whose radius is 2 AU, so each side is 60 AU. */
export const HALF = 15;

/** x0, y0, x1, y1, how far round the hole, brightness at each end, width. */
export const STROKE_FLOATS = 8;

const AXES = [0, 1, 2] as const;
const PIECES = 20;
/** A stroke is halved until it passes this close to the curve, in CSS pixels, or has been halved this often. */
const NEAR_ENOUGH = 0.2;
const DEEPEST = 9;
/** Just inside the hole's shadow, in tangents. Nothing behind the hole shows in here. */
const SHADOW = (0.95 * CRITICAL) / CAMERA_DISTANCE;
const CORNER = 0.045;
const TICKS = 8;
/** A label swaps from one side of its mark to the other over this far either side of the middle, in CSS pixels. */
const SWAP = 56;

type Axis = (typeof AXES)[number];
type Edge = { axis: Axis; at(along: number): Vector; faces: readonly [Vector, Vector] };

const EDGES: Edge[] = AXES.flatMap(axis => {
  const [a, b] = AXES.filter(other => other !== axis) as [Axis, Axis];
  return [-1, 1].flatMap(sideA =>
    [-1, 1].map(sideB => {
      const point = (along: number, scale: number): Vector => {
        const out: [number, number, number] = [0, 0, 0];
        out[axis] = along * scale;
        out[a] = sideA * scale;
        out[b] = sideB * scale;
        return out;
      };
      const normal = (of: Axis, side: number): Vector => [of === 0 ? side : 0, of === 1 ? side : 0, of === 2 ? side : 0];
      return { axis, at: (along: number) => point(along, HALF), faces: [normal(a, sideA), normal(b, sideB)] as const };
    }),
  );
});

export const EDGE_COUNT = EDGES.length;

/** The box's furthest reach in the picture at any turn, in tangents, as it is tipped by `pitch`. */
export function extent(pitch: number): { top: number; bottom: number; side: number } {
  const corner = HALF * Math.SQRT2;
  const [rise, flat] = [Math.sin(pitch), Math.cos(pitch)];
  const seen = (out: number, height: number) => (height * flat - out * rise) / (CAMERA_DISTANCE - out * flat - height * rise);
  return {
    top: Math.max(seen(corner, HALF), seen(-corner, HALF)),
    bottom: Math.min(seen(corner, -HALF), seen(-corner, -HALF)),
    side: corner / Math.sqrt((CAMERA_DISTANCE - HALF * rise) ** 2 - corner * corner),
  };
}

/** Beside an edge's middle, in CSS pixels from the hole. `before` is the share of its width that lies left of there. */
export type Label = { x: number; y: number; before: number; strength: number; upright: boolean };

const step = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How near a line between two places in the picture comes to the hole. */
function nearest(a: { x: number; y: number }, b: { x: number; y: number }) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + dx * along, a.y + dy * along);
}

/** 1 when the camera is on a face's outer side, easing over as it crosses the face's plane. */
const facing = (view: View, normal: Vector) => step(-3, 3, dot(view.toward, normal) * CAMERA_DISTANCE - HALF);

/**
 * The box as the hole lets the camera see it. Light from the edges behind the hole bends round it, so they bow, and
 * show again beside the shadow. `scale` is CSS pixels per tangent; `lit` is how much light the hole throws at a distance.
 */
export function drawBox(table: Float32Array, view: View, scale: number, lit: (distance: number) => number, labels: Label[]): number[] {
  const out: number[] = [];

  function curve(edge: Edge, second: boolean, strength: number, width: number) {
    const at = (along: number) => {
      const point = edge.at(along);
      const seen = see(table, view, point, second);
      const light = Math.min(1.6, strength * lit(Math.sqrt(dot(point, point))) * (1 + 0.9 * step(1 - CORNER * 2, 1 - CORNER, Math.abs(along))));
      return { x: seen.x * scale, y: seen.y * scale, swept: seen.swept, light };
    };
    type Place = ReturnType<typeof at>;
    const join = (from: number, a: Place, to: number, b: Place, depth: number) => {
      const middle = (from + to) / 2;
      const m = at(middle);
      const run = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      const off = run ? Math.abs((m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x)) / run : 0;
      // Straight behind the hole a point's image is a whole ring, so there an edge jumps from one side to the other. The jump is left open.
      const jumps = m.swept > Math.PI / 2 && nearest(a, b) < SHADOW * scale;
      if (depth < DEEPEST && (off > NEAR_ENOUGH || jumps)) {
        join(from, a, middle, m, depth + 1);
        join(middle, m, to, b, depth + 1);
      } else if (!jumps) {
        out.push(a.x, a.y, b.x, b.y, m.swept, a.light, b.light, width);
      }
    };
    let before = at(-1);
    for (let piece = 1; piece <= PIECES; piece++) {
      const to = (piece / PIECES) * 2 - 1;
      const next = at(to);
      join(to - 2 / PIECES, before, to, next, 0);
      before = next;
    }
  }

  EDGES.forEach((edge, index) => {
    const [a, b] = edge.faces.map(normal => facing(view, normal)) as [number, number];
    const outline = Math.abs(a - b);
    const front = a * b;
    const behind = (1 - a) * (1 - b);
    curve(edge, false, 0.52 * outline + 0.3 * behind + 0.1 * front, 1);
    curve(edge, true, 0.13, 0.8);

    const label = labels[index]!;
    label.strength = 0;
    if (outline < 0.02) return;
    for (let tick = 1; tick < TICKS; tick++) {
      const along = (tick / TICKS) * 2 - 1;
      const point = edge.at(along);
      const here = see(table, view, point);
      const next = see(table, view, edge.at(along + 0.02));
      const run = Math.hypot(next.x - here.x, next.y - here.y) || 1;
      let nx = -(next.y - here.y) / run;
      let ny = (next.x - here.x) / run;
      if (nx * here.x + ny * here.y < 0) [nx, ny] = [-nx, -ny];
      const length = tick === TICKS / 2 ? 10 : tick % 2 ? 3 : 6;
      const [x, y] = [here.x * scale, here.y * scale];
      const light = outline * (tick === TICKS / 2 ? 0.8 : 0.45) * lit(Math.sqrt(dot(point, point)));
      out.push(x, y, x + nx * length, y + ny * length, here.swept, light, light, 1);
      if (tick === TICKS / 2) {
        label.upright = edge.axis === 1;
        label.x = x + nx * 16;
        label.y = y + ny * 16;
        label.before = step(SWAP, -SWAP, label.x);
        /** One of each: the outline's lower edges, and its upright on the left. */
        const kept = edge.axis === 1 ? step(0, -0.05, here.x) : step(0.02, -0.03, here.y);
        label.strength = step(0.6, 0.95, outline) * kept;
      }
    }
  });
  return out;
}
