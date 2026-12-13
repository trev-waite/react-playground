import type { XYZ } from "./mesh";
import type { Camera, Diorama } from "./scene";

export type Viewpoint = { name: string; eye: XYZ; toward: XYZ; focal: number };
export type Interior = {
  bounds: readonly [min: XYZ, max: XYZ];
  views: readonly [Viewpoint, ...Viewpoint[]];
};

// Invert the orthographic projection at the tap. Intersect the line with each
// pair of parallel faces so the hit area follows all six faces during orbit.
export function hitsInterior(scene: Diorama, view: Camera, x: number, y: number) {
  if (!scene.interior) return false;
  const [lo, hi] = scene.interior.bounds;
  const u = x / view.zoom + view.x,
    v = y / view.zoom + view.y;
  const c = Math.cos(view.yaw),
    s = Math.sin(view.yaw);
  const a = Math.cos(view.tilt),
    b = Math.sin(view.tilt);
  const depth = scene.camera.centerDepth - b * v;
  const origin = [u * c + s * depth, scene.camera.centerY + a * v, c * depth - u * s];
  const direction = [a * s, b, a * c];
  let enter = -Infinity,
    exit = Infinity;
  for (let i = 0; i < 3; i++) {
    const delta = direction[i]!,
      start = origin[i]!;
    if (Math.abs(delta) < 1e-7) {
      if (start < lo[i]! || start > hi[i]!) return false;
      continue;
    }
    const near = (lo[i]! - start) / delta,
      far = (hi[i]! - start) / delta;
    enter = Math.max(enter, Math.min(near, far));
    exit = Math.min(exit, Math.max(near, far));
  }
  return exit >= enter;
}

// Right, up and forward in world space, shared by cockpit and room cameras.
export function look(basis: Float32Array, heading: number, pitch: number, roll = 0) {
  const c = Math.cos(heading),
    s = Math.sin(heading),
    a = Math.cos(pitch),
    b = Math.sin(pitch);
  const u = Math.cos(roll),
    v = Math.sin(roll);
  // Orthonormal columns are shared by the geometry and the sky ray.
  basis[0] = -c * u - s * b * v;
  basis[1] = a * v;
  basis[2] = s * u - c * b * v;
  basis[3] = c * v - s * b * u;
  basis[4] = a * u;
  basis[5] = -s * v - c * b * u;
  basis[6] = s * a;
  basis[7] = b;
  basis[8] = c * a;
}
export type RoomCamera = ReturnType<typeof roomCamera>;

export function roomCamera(point: Viewpoint) {
  const { eye: at, toward } = point;
  const basis = new Float32Array(9);
  const eye = new Float32Array(at);
  const dx = toward[0] - at[0],
    dz = toward[2] - at[2];
  let yaw = Math.atan2(dx, dz),
    pitch = Math.atan2(toward[1] - at[1], Math.hypot(dx, dz));
  let push = 0.34;
  const target = { yaw, pitch };
  function aim(x: number, y: number) {
    target.yaw = x;
    target.pitch = Math.max(-1.05, Math.min(0.84, y));
  }
  function advance(dt: number, instant: boolean) {
    const moving = Math.abs(target.yaw - yaw) + Math.abs(target.pitch - pitch) + push > 0.0001;
    const ease = instant || !moving ? 1 : 1 - Math.exp(-dt * 17);
    yaw += (target.yaw - yaw) * ease;
    pitch += (target.pitch - pitch) * ease;
    push = instant || !moving ? 0 : push * Math.exp(-dt * 6.5);
    look(basis, yaw, pitch);
    for (let i = 0; i < 3; i++) eye[i] = at[i]! - push * basis[i + 6]!;
    return moving;
  }
  advance(0, false);
  return { basis, eye, aim, advance, target, focal: point.focal };
}
