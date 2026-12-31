import { boxOf, cornered, measure, standing, type Label } from "@/live/shaders/MeasuredBoxes/outline";
import { dot, type Place, type Vector, type View } from "@/live/shaders/MeasuredBoxes/view";
import { CAMERA_DISTANCE, CRITICAL } from "./geodesic";
import { see } from "./view";

/** The hole is 100 million suns, whose radius is 2 AU, so at 15 of those to the middle each side is 60 AU. */
export const BOX = boxOf(15, CAMERA_DISTANCE);

/** How many strokes an edge starts out as, and its fainter second image. */
const PIECES = 20;
const SECOND_PIECES = 10;
/** A stroke is halved until it passes this close to the curve, in CSS pixels, or has been halved this often. */
const NEAR_ENOUGH = 0.2;
const DEEPEST = 9;
/** Just inside the hole's shadow, in tangents. Nothing behind the hole shows in here. */
const SHADOW = (0.95 * CRITICAL) / CAMERA_DISTANCE;

/** How near a line between two places in the picture comes to the hole. */
function nearest(a: Place, b: Place) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + dx * along, a.y + dy * along);
}

/**
 * The box as the hole lets the camera see it. Light from the edges behind the hole bends round it, so they bow, and
 * show again beside the shadow. `scale` is CSS pixels per tangent; `lit` is how much light the hole throws at a distance.
 */
export function drawBox(table: Float32Array, view: View, scale: number, lit: (distance: number) => number, labels: readonly Label[]): number[] {
  const out: number[] = [];
  const lightAt = (point: Vector) => lit(Math.sqrt(dot(point, point)));
  const place = (point: Vector) => {
    const { x, y, swept } = see(table, view, point);
    return { x, y, mark: swept };
  };

  BOX.edges.forEach((edge, index) => {
    function curve(second: boolean, strength: number, width: number) {
      const at = (along: number) => {
        const point = edge.at(along);
        const seen = see(table, view, point, second);
        return { x: seen.x * scale, y: seen.y * scale, swept: seen.swept, light: Math.min(1.6, strength * lightAt(point) * cornered(along)) };
      };
      type Bent = ReturnType<typeof at>;
      const join = (from: number, a: Bent, to: number, b: Bent, depth: number) => {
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
      const pieces = second ? SECOND_PIECES : PIECES;
      let before = at(-1);
      for (let piece = 1; piece <= pieces; piece++) {
        const to = (piece / pieces) * 2 - 1;
        const next = at(to);
        join(to - 2 / pieces, before, to, next, 0);
        before = next;
      }
    }

    const { outline, front, behind } = standing(BOX, view, edge);
    curve(false, 0.52 * outline + 0.3 * behind + 0.1 * front, 1);
    curve(true, 0.13, 0.8);
    measure(edge, outline, place, scale, lightAt, labels[index]!, out);
  });
  return out;
}
