import { look } from "./interior";
import type { Mesh, XYZ } from "./mesh";

export interface Walkway {
  start: readonly [x: number, z: number];
  toward: XYZ;
  height: number;
  speed?: number;
  /** Walkable elevation in model units. A missing sample blocks the whole footprint. */
  floor(x: number, z: number): number | undefined;
  /** Extend the environment past the cutaway, outside the orbit and shadow bounds. */
  beyond?(m: Mesh): void;
}

const footprint = Array.from(
  { length: 8 },
  (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const,
);

export function person(path: Walkway) {
  const {
    height,
    floor,
    toward,
    start: [x, z],
    speed = height * 1.79,
  } = path;
  const start = floor(x, z);
  if (start === undefined) throw new Error("Walking must start on solid ground");
  const basis = new Float32Array(9);
  const eye = new Float32Array([x, start + height, z]);
  const yaw = Math.atan2(toward[0] - x, toward[2] - z);
  const pitch = Math.atan2(toward[1] - eye[1]!, Math.hypot(toward[0] - x, toward[2] - z));
  const target = { yaw, pitch };
  let heading = yaw,
    elevation = pitch,
    ground = start,
    level = start,
    vx = 0,
    vz = 0,
    phase = 0,
    bob = 0;
  const radius = height * 0.144;
  look(basis, yaw, pitch);

  function aim(y: number, p: number) {
    target.yaw = y;
    target.pitch = Math.max(-1.21, Math.min(1.23, p));
  }
  function step(dx: number, dz: number) {
    const u = eye[0]! + dx,
      v = eye[2]! + dz;
    const y = floor(u, v);
    if (y === undefined || Math.abs(y - ground) > height * 0.29) return false;
    for (const [a, b] of footprint) {
      const h = floor(u + a * radius, v + b * radius);
      if (h === undefined || Math.abs(y - h) > height * 0.35) return false;
    }
    eye[0] = u;
    eye[2] = v;
    ground = y;
    return true;
  }
  function advance(dt: number, reduced: boolean, side = 0, forward = 0, fast = false) {
    const t = Math.min(dt, 0.08);
    const yawDiff = target.yaw - heading,
      pitchDiff = target.pitch - elevation;
    const turning = Math.abs(yawDiff) + Math.abs(pitchDiff) > 0.0001;
    const ease = reduced || !turning ? 1 : 1 - Math.exp(-t * 28);
    heading += yawDiff * ease;
    elevation += pitchDiff * ease;
    const s = Math.sin(heading),
      c = Math.cos(heading);
    const pace = (speed * (fast ? 1.74 : 1)) / Math.max(1, Math.hypot(side, forward));
    const accel = reduced ? 1 : 1 - Math.exp(-t * (side || forward ? 15 : 23));
    vx += ((s * forward - c * side) * pace - vx) * accel;
    vz += ((c * forward + s * side) * pace - vz) * accel;
    const velocity = Math.hypot(vx, vz);
    if (velocity < 0.002) vx = vz = 0;
    const oldX = eye[0]!,
      oldZ = eye[2]!;
    // Subdivide long frames, then slide along a free axis on contact.
    const count = Math.ceil((t * velocity) / (radius * 0.55));
    for (let i = 0; i < count; i++) {
      const dx = (t * vx) / count,
        dz = (t * vz) / count;
      if (!step(dx, dz)) {
        if (dx) step(dx, 0);
        if (dz) step(0, dz);
      }
    }
    const distance = Math.hypot(eye[0]! - oldX, eye[2]! - oldZ);
    phase += (distance * 6.3) / height;
    bob = reduced ? 0 : bob + ((distance > 0 ? Math.min(velocity / speed, 1) : 0) - bob) * (1 - Math.exp(-t * 16));
    if (bob < 0.001) bob = 0;
    level += (ground - level) * (reduced || Math.abs(ground - level) < 0.0001 ? 1 : 1 - Math.exp(-t * 24));
    eye[1] = level + height * (1 + 0.013 * bob * Math.sin(phase * 2));
    look(basis, heading, elevation, 0.004 * bob * Math.sin(phase));
    return turning || distance > 0 || level !== ground || bob > 0 || velocity >= 0.002;
  }
  return { basis, eye, target, aim, advance, focal: 0.837 };
}
