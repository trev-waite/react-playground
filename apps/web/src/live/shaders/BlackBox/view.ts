import { CAMERA_DISTANCE, imageOf } from "./geodesic";

export type Vector = readonly [x: number, y: number, z: number];

export type View = {
  /** From the hole toward the camera, and the picture's right and up, all unit length. */
  toward: Vector;
  right: Vector;
  up: Vector;
};

export const LOWEST = 0.075;
export const HIGHEST = 1.2;

export function viewFrom(yaw: number, pitch: number): View {
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  const [rise, flat] = [Math.sin(pitch), Math.cos(pitch)];
  return { toward: [flat * s, rise, flat * c], right: [c, 0, -s], up: [-rise * s, flat, -rise * c] };
}

export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A place in the picture, measured from the hole as tangents, and how far round the hole its light has come. */
type Seen = { x: number; y: number; swept: number };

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

/** Where a straight line from the camera through a place in the picture meets the disc's plane, or null if it never does. */
export function onPlane(view: View, x: number, y: number): { x: number; z: number } | null {
  const along = (axis: 0 | 1 | 2) => view.right[axis] * x + view.up[axis] * y - view.toward[axis];
  const fall = along(1);
  if (fall > -1e-3) return null;
  const reach = (-view.toward[1] * CAMERA_DISTANCE) / fall;
  return { x: view.toward[0] * CAMERA_DISTANCE + along(0) * reach, z: view.toward[2] * CAMERA_DISTANCE + along(2) * reach };
}
