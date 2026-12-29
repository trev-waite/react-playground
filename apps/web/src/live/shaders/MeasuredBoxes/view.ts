export type Vector = readonly [x: number, y: number, z: number];

export type View = {
  /** From the box's middle toward the camera, and the picture's right and up, all unit length. */
  toward: Vector;
  right: Vector;
  up: Vector;
};

/** A place in the picture, measured from the box's middle as tangents of the camera's angle, up and to the right. */
export type Place = { x: number; y: number };

export function viewFrom(yaw: number, pitch: number): View {
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  const [rise, flat] = [Math.sin(pitch), Math.cos(pitch)];
  return { toward: [flat * s, rise, flat * c], right: [c, 0, -s], up: [-rise * s, flat, -rise * c] };
}

export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a camera `distance` from the box's middle sees a point, along a straight line. */
export function project(view: View, distance: number, point: Vector): Place {
  const depth = distance - dot(point, view.toward);
  return { x: dot(point, view.right) / depth, y: dot(point, view.up) / depth };
}

/** The way from the camera through a place in the picture, one unit deep for each unit along it. */
export function sightThrough(view: View, { x, y }: Place): Vector {
  const along = (axis: 0 | 1 | 2) => view.right[axis] * x + view.up[axis] * y - view.toward[axis];
  return [along(0), along(1), along(2)];
}

/** Where the line of sight through a place in the picture comes down through a level plane, or null if it never does. */
export function onPlane(view: View, distance: number, place: Place, height = 0): { x: number; z: number } | null {
  const sight = sightThrough(view, place);
  if (sight[1] > -1e-3) return null;
  const reach = (height - view.toward[1] * distance) / sight[1];
  return { x: view.toward[0] * distance + sight[0] * reach, z: view.toward[2] * distance + sight[2] * reach };
}

/** Where the line of sight through a place in the picture passes, as deep in the box as a point. */
export function levelWith(view: View, distance: number, place: Place, point: Vector): Vector {
  const sight = sightThrough(view, place);
  const depth = distance - dot(point, view.toward);
  return [view.toward[0] * distance + sight[0] * depth, view.toward[1] * distance + sight[1] * depth, view.toward[2] * distance + sight[2] * depth];
}
