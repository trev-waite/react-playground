export const SLICES = 56;
export const POINTS = 128;

const CAMERA = 4.2;
const harmonic = (times: number, wave: (angle: number) => number) =>
  Float32Array.from({ length: POINTS }, (_, point) => wave(times * (point / POINTS) * Math.PI * 2));
const TURN_COS = harmonic(1, Math.cos);
const TURN_SIN = harmonic(1, Math.sin);
const COS_2 = harmonic(2, Math.cos);
const SIN_2 = harmonic(2, Math.sin);
const COS_3 = harmonic(3, Math.cos);
const SIN_3 = harmonic(3, Math.sin);
const COS_5 = harmonic(5, Math.cos);
const SIN_5 = harmonic(5, Math.sin);
const TOP = 0.96;

export type Pose = { yaw: number; pitch: number; time: number; pulse: number; swell: number };

export function sliceHeight(slice: number): number {
  return -TOP + (2 * TOP * slice) / (SLICES - 1);
}

function bodyAt(y: number): number {
  return Math.pow(Math.max(0, 1 - y * y), 0.46);
}

function lobesAt(theta: number, y: number, time: number): number {
  return (
    0.13 * Math.sin(3 * theta + 2.4 * y + 0.5 * time) +
    0.07 * Math.sin(5 * theta - 3.1 * y - 0.35 * time) * Math.cos(1.6 * y + 0.27 * time) +
    0.05 * Math.sin(2 * theta + 4.2 * y + 0.42 * time)
  );
}

export function radiusAt(theta: number, y: number, time: number): number {
  return bodyAt(y) * (1 + lobesAt(theta, y, time));
}

export function pulseAt(y: number, pulse: number, swell: number): number {
  if (swell <= 0) return 1;
  const distance = (y - pulse) / 0.13;
  return 1 + 0.16 * swell * Math.exp(-distance * distance);
}

const STRETCH = 1.08;
const TURN = (Math.PI * 2) / POINTS;
const radii = new Float32Array(SLICES * POINTS);
const widest = new Float32Array(SLICES);
const narrowest = new Float32Array(SLICES);
const widestAbove = new Float32Array(SLICES);
const widestBelow = new Float32Array(SLICES);

function radiusOn(slice: number, angle: number): number {
  const position = (angle < 0 ? angle + Math.PI * 2 : angle) / TURN;
  const lower = Math.floor(position) % POINTS;
  const upper = (lower + 1) % POINTS;
  const blend = position - Math.floor(position);
  const row = slice * POINTS;
  return radii[row + lower]! * (1 - blend) + radii[row + upper]! * blend;
}

/**
 * Whether a point on a slice is hidden: the ray from it to the eye passes inside a nearer slice, which a solid would
 * fill. The march stops once the ray is outside the widest slice still ahead of it and heading away.
 */
function hiddenAt(x: number, y: number, z: number, slice: number, stride: number, eye: readonly [number, number, number]): boolean {
  const rise = eye[1] - y;
  if (rise === 0) return false;
  const step = rise > 0 ? stride : -stride;
  const widestAhead = rise > 0 ? widestAbove : widestBelow;
  const spacing = (sliceHeight(1) - sliceHeight(0)) * step;
  const driftX = ((eye[0] - x) * spacing) / rise / STRETCH;
  const driftZ = ((eye[2] - z) * spacing) / rise;
  let hitX = x / STRETCH;
  let hitZ = z;
  for (let other = slice + step; other >= 0 && other < SLICES; other += step) {
    hitX += driftX;
    hitZ += driftZ;
    const distance = Math.sqrt(hitX * hitX + hitZ * hitZ);
    if (distance < narrowest[other]!) return true;
    // Only a ray between a slice's narrowest and widest needs the slice's outline, which costs an angle.
    if (distance < widest[other]! && distance < radiusOn(other, Math.atan2(hitZ, hitX))) return true;
    if (distance > widestAhead[other]! && hitX * driftX + hitZ * driftZ > 0) return false;
  }
  return false;
}

export function project(pose: Pose, screen: Float32Array, visible: Uint8Array, stride = 1): void {
  const yawCos = Math.cos(pose.yaw);
  const yawSin = Math.sin(pose.yaw);
  const pitchCos = Math.cos(pose.pitch);
  const pitchSin = Math.sin(pose.pitch);
  const eye = [-CAMERA * pitchCos * yawSin, CAMERA * pitchSin, CAMERA * pitchCos * yawCos] as const;
  for (let slice = 0; slice < SLICES; slice++) {
    const y = sliceHeight(slice);
    const scale = bodyAt(y) * pulseAt(y, pose.pulse, pose.swell);
    const first = 2.4 * y + 0.5 * pose.time;
    const second = -3.1 * y - 0.35 * pose.time;
    const third = 4.2 * y + 0.42 * pose.time;
    const cos1 = 0.13 * Math.cos(first);
    const sin1 = 0.13 * Math.sin(first);
    const swing = 0.07 * Math.cos(1.6 * y + 0.27 * pose.time);
    const cos2 = swing * Math.cos(second);
    const sin2 = swing * Math.sin(second);
    const cos3 = 0.05 * Math.cos(third);
    const sin3 = 0.05 * Math.sin(third);
    let wide = 0;
    let narrow = Infinity;
    for (let point = 0; point < POINTS; point++) {
      const lobes =
        SIN_3[point]! * cos1 + COS_3[point]! * sin1 +
        SIN_5[point]! * cos2 + COS_5[point]! * sin2 +
        SIN_2[point]! * cos3 + COS_2[point]! * sin3;
      const radius = scale * (1 + lobes);
      radii[slice * POINTS + point] = radius;
      if (radius > wide) wide = radius;
      if (radius < narrow) narrow = radius;
    }
    widest[slice] = wide;
    narrowest[slice] = narrow;
    widestAbove[slice] = wide;
    widestBelow[slice] = wide;
  }
  for (let slice = SLICES - 2; slice >= 0; slice--) widestAbove[slice] = Math.max(widestAbove[slice]!, widestAbove[slice + 1]!);
  for (let slice = 1; slice < SLICES; slice++) widestBelow[slice] = Math.max(widestBelow[slice]!, widestBelow[slice - 1]!);
  for (let slice = 0; slice < SLICES; slice++) {
    const y = sliceHeight(slice);
    for (let point = 0; point < POINTS; point++) {
      const at = slice * POINTS + point;
      const radius = radii[at]!;
      const x = TURN_COS[point]! * radius * STRETCH;
      const z = TURN_SIN[point]! * radius;
      const turnedX = x * yawCos + z * yawSin;
      const turnedZ = -x * yawSin + z * yawCos;
      const liftedY = y * pitchCos - turnedZ * pitchSin;
      const liftedZ = y * pitchSin + turnedZ * pitchCos;
      const perspective = CAMERA / (CAMERA - liftedZ);
      screen[at * 2] = turnedX * perspective;
      screen[at * 2 + 1] = -liftedY * perspective;
      visible[at] = hiddenAt(x, y, z, slice, stride, eye) ? 0 : 1;
    }
  }
}

export function reachToward(screen: Float32Array, angle: number, spread = 0.18): number {
  let reach = 0;
  for (let at = 0; at < screen.length; at += 2) {
    const x = screen[at]!;
    const y = screen[at + 1]!;
    let gap = Math.abs(Math.atan2(y, x) - angle);
    if (gap > Math.PI) gap = Math.PI * 2 - gap;
    if (gap <= spread) reach = Math.max(reach, Math.hypot(x, y));
  }
  return reach;
}
