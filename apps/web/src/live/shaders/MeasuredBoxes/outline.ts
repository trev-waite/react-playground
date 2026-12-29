import { dot, project, type Place, type Vector, type View } from "./view";

/** x0, y0, x1, y1, a number for the card's own use, brightness at each end, width. */
export const STROKE_FLOATS = 8;

const AXES = [0, 1, 2] as const;
const TICKS = 8;
/** A label swaps from one side of its mark to the other over this far either side of the middle, in CSS pixels. */
const SWAP = 56;
/** The share of an edge at each end that is drawn brighter, so the corners read. */
const CORNER = 0.045;

type Axis = (typeof AXES)[number];
type Edge = { axis: Axis; at(along: number): Vector; faces: readonly [Vector, Vector] };

/** How an edge is seen: on the box's outline, between two faces turned toward the camera, or behind the box. They add up to 1. */
type Standing = { outline: number; front: number; behind: number };

/** Beside an edge's middle, in CSS pixels from the box's middle. `before` is the share of its width that lies left of there. */
export type Label = { x: number; y: number; before: number; strength: number; upright: boolean };

export const EDGE_COUNT = 12;
export const blankLabels = (): Label[] => Array.from({ length: EDGE_COUNT }, () => ({ x: 0, y: 0, before: 0, strength: 0, upright: false }));

const ease = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How much brighter an edge is toward its corners, `along` from -1 to 1. */
export const cornered = (along: number) => 1 + 0.9 * ease(1 - CORNER * 2, 1 - CORNER, Math.abs(along));

/** A box `half` to a side from its middle, seen from `distance`. */
export type Box = { half: number; distance: number; edges: readonly Edge[] };

export function boxOf(half: number, distance: number): Box {
  const edges = AXES.flatMap(axis => {
    const [a, b] = AXES.filter(other => other !== axis) as [Axis, Axis];
    return [-1, 1].flatMap(sideA =>
      [-1, 1].map((sideB): Edge => {
        const normal = (of: Axis, side: number): Vector => [of === 0 ? side : 0, of === 1 ? side : 0, of === 2 ? side : 0];
        return {
          axis,
          at(along) {
            const out: [number, number, number] = [0, 0, 0];
            out[axis] = along * half;
            out[a] = sideA * half;
            out[b] = sideB * half;
            return out;
          },
          faces: [normal(a, sideA), normal(b, sideB)],
        };
      }),
    );
  });
  return { half, distance, edges };
}

/** The box's furthest reach in the picture at any turn, in tangents, as it is tipped by `pitch`. */
export function extent({ half, distance }: Box, pitch: number): { top: number; bottom: number; side: number } {
  const corner = half * Math.SQRT2;
  const [rise, flat] = [Math.sin(pitch), Math.cos(pitch)];
  const seen = (out: number, height: number) => (height * flat - out * rise) / (distance - out * flat - height * rise);
  return {
    top: Math.max(seen(corner, half), seen(-corner, half)),
    bottom: Math.min(seen(corner, -half), seen(-corner, -half)),
    side: corner / Math.sqrt((distance - half * Math.abs(rise)) ** 2 - corner * corner),
  };
}

export function standing({ half, distance }: Box, view: View, edge: Edge): Standing {
  // 1 when the camera is on a face's outer side, easing over as it crosses the face's plane.
  const [a, b] = edge.faces.map(normal => ease(-half / 5, half / 5, dot(view.toward, normal) * distance - half)) as [number, number];
  return { outline: Math.abs(a - b), front: a * b, behind: (1 - a) * (1 - b) };
}

/**
 * An edge's ticks, outward from it, and where its label goes. `see` is where the picture shows a point, in tangents, and
 * a number to keep with its stroke; `scale` is CSS pixels per tangent; `lit` is how bright the box is at a point.
 */
export function measure(edge: Edge, outline: number, see: (point: Vector) => Place & { mark: number }, scale: number, lit: (point: Vector) => number, label: Label, out: number[]) {
  label.strength = 0;
  if (outline < 0.02) return;
  for (let tick = 1; tick < TICKS; tick++) {
    const along = (tick / TICKS) * 2 - 1;
    const point = edge.at(along);
    const here = see(point);
    const next = see(edge.at(along + 0.02));
    const run = Math.hypot(next.x - here.x, next.y - here.y) || 1;
    let nx = -(next.y - here.y) / run;
    let ny = (next.x - here.x) / run;
    if (nx * here.x + ny * here.y < 0) [nx, ny] = [-nx, -ny];
    const length = tick === TICKS / 2 ? 10 : tick % 2 ? 3 : 6;
    const [x, y] = [here.x * scale, here.y * scale];
    const light = outline * (tick === TICKS / 2 ? 0.8 : 0.45) * lit(point);
    out.push(x, y, x + nx * length, y + ny * length, here.mark, light, light, 1);
    if (tick === TICKS / 2) {
      label.upright = edge.axis === 1;
      label.x = x + nx * 16;
      label.y = y + ny * 16;
      label.before = ease(SWAP, -SWAP, label.x);
      /** One of each: the outline's lower edges, and its upright on the left. */
      const kept = edge.axis === 1 ? ease(0, -0.05, here.x) : ease(0.02, -0.03, here.y);
      label.strength = ease(0.6, 0.95, outline) * kept;
    }
  }
}

/** The box as straight light shows it: the strokes that what is in it covers, and those that lie over it. */
export function outlineBox(box: Box, view: View, scale: number, labels: readonly Label[]): { behind: number[]; before: number[] } {
  const strokes = { behind: [] as number[], before: [] as number[] };
  const see = (point: Vector) => ({ ...project(view, box.distance, point), mark: 0 });
  const stops = [-1, -1 + CORNER * 2, 1 - CORNER * 2, 1];
  box.edges.forEach((edge, index) => {
    const { outline, front, behind } = standing(box, view, edge);
    const light = 0.52 * outline + 0.3 * behind + 0.1 * front;
    const into = behind > 0.5 ? strokes.behind : strokes.before;
    for (let piece = 1; piece < stops.length; piece++) {
      const [from, to] = [stops[piece - 1]!, stops[piece]!];
      const [a, b] = [see(edge.at(from)), see(edge.at(to))];
      into.push(a.x * scale, a.y * scale, b.x * scale, b.y * scale, 0, light * cornered(from), light * cornered(to), 1);
    }
    measure(edge, outline, see, scale, () => 1, labels[index]!, strokes.before);
  });
  return strokes;
}
