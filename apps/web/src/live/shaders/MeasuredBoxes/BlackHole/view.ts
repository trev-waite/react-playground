import { dot, type Place, type Vector, type View } from "@/live/shaders/MeasuredBoxes/view";
import { imageOf } from "./geodesic";

/** Where the picture shows a point, and how far round the hole its light has come. */
type Seen = Place & { swept: number };

/** Where a point's light reaches the camera: straight, or bent round the far side of the hole for its second image. */
export function see(table: Float32Array, view: View, point: Vector, second = false): Seen {
  const distance = Math.sqrt(dot(point, point));
  const swept = Math.acos(Math.max(-1, Math.min(1, dot(point, view.toward) / distance)));
  const x = dot(point, view.right);
  const y = dot(point, view.up);
  const aside = Math.sqrt(x * x + y * y) || 1;
  const around = second ? 2 * Math.PI - swept : swept;
  const reach = imageOf(table, distance, around) * (second ? -1 : 1);
  return { x: (x / aside) * reach, y: (y / aside) * reach, swept: around };
}
