import type { XYZ } from "./mesh";

// Right, up and forward in world space, shared by every first-person camera.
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

export type FixedCamera = ReturnType<typeof fixedCamera>;

/** Stand at one point and look around. */
export function fixedCamera(at: XYZ, toward: XYZ, focal: number) {
  const basis = new Float32Array(9);
  const eye = new Float32Array(at);
  const dx = toward[0] - at[0],
    dz = toward[2] - at[2];
  let yaw = Math.atan2(dx, dz),
    pitch = Math.atan2(toward[1] - at[1], Math.hypot(dx, dz));
  const target = { yaw, pitch };
  function aim(x: number, y: number) {
    target.yaw = x;
    target.pitch = Math.max(-1.05, Math.min(0.84, y));
  }
  function advance(dt: number, instant: boolean) {
    const moving = Math.abs(target.yaw - yaw) + Math.abs(target.pitch - pitch) > 0.0001;
    const ease = instant || !moving ? 1 : 1 - Math.exp(-dt * 17);
    yaw += (target.yaw - yaw) * ease;
    pitch += (target.pitch - pitch) * ease;
    look(basis, yaw, pitch);
    return moving;
  }
  advance(0, true);
  return { basis, eye, aim, advance, target, focal };
}
