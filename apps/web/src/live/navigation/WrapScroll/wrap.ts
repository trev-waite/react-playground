/** How the sheet stands at one point of the wrap, `m` from 0 (the flat page) to 1 (the sphere at the top). */
export type Pose = {
  /** How far the page has curled around its vertical axis, 1 being a closed ring. */
  bendX: number;
  /** How far the ring has drawn in over the ball, top and bottom edges first: 1 is a sphere. */
  close: number;
  /** How far behind the page's face the sheet turns about, in page pixels: the sphere's centre once closed. */
  pivot: number;
  scale: number;
  /** Tip about the horizontal axis, positive taking the top away: the sheet leans back as it goes, then the globe turns its crown toward you. */
  tilt: number;
  /** Where the pivot sits in the scene, y up and z toward the viewer, in pixels at the page's own depth. */
  shiftY: number;
  depth: number;
  /** How strongly the light models the sheet: none while it still matches the flat page. */
  light: number;
  /** How formed the sphere is: it turns only as it closes, and unwinds as it opens. */
  formed: number;
  /** The page beneath: hidden while covered, in focus once the sheet has gone. */
  under: number;
};

export type Frame = { width: number; height: number };

/** The sphere's place on the finished page: its diameter as a share of the frame's shorter side, and its top as a share of its height. */
export const SPHERE_SHARE = 0.34;
export const SPHERE_TOP = 0.09;
const TILT = 0.3;
/** How far back the finished sphere sits, in camera distances, and how far the sheet tips back on the way. */
const DEPTH = 0.9;
const LEAN = 0.62;
/** How far ahead of the middle rows the top and bottom edges close; the vertex shader's LEAD. */
const EDGE_LEAD = 0.7;
/** How far up the sheet carries on from the scroll before it settles back under the top edge, as a share of the frame. */
const CARRY = 0.035;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function smoothstep(from: number, to: number, value: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** Mostly linear, so each bit of scroll moves the sheet about as much as the last, with soft ends. */
function steady(t: number): number {
  const x = clamp01(t);
  return 0.55 * x + 0.45 * x * x * (3 - 2 * x);
}

/** Radius of the closed sphere in page pixels: each line keeps its length around the equator. */
export function sphereRadius(frame: Frame): number {
  return frame.width / (2 * Math.PI);
}

/** On screen, the finished sphere's radius and how far its centre sits above the frame's centre. */
export function sphereSpot(frame: Frame): { radius: number; centerY: number } {
  const radius = (Math.min(frame.width, frame.height) * SPHERE_SHARE) / 2;
  return { radius, centerY: frame.height / 2 - frame.height * SPHERE_TOP - radius };
}

/**
 * How the page's rows spread from pole to pole once closed: latitude = π/2 · tanh(k · y / R) / norm.
 * `k` is chosen so rows at the equator keep their true height, the face you read; a page taller than
 * the sphere can hold packs its extra rows toward the poles. A page too short to reach them stretches evenly.
 */
export function poles(frame: Frame): { k: number; norm: number } {
  const reach = frame.height / 2 / sphereRadius(frame);
  if (reach <= Math.PI / 2 + 1e-3) return { k: 1e-4, norm: Math.tanh(1e-4 * reach) };
  let low = 1e-4;
  let high = 4;
  for (let step = 0; step < 48; step++) {
    const k = (low + high) / 2;
    if (Math.tanh(reach * k) > (Math.PI / 2) * k) low = k;
    else high = k;
  }
  return { k: low, norm: Math.tanh(low * reach) };
}

/** Rows and columns of the sheet sampled to find where its top edge sits on screen. */
const ROWS = 24;
const AROUND = 12;

/**
 * `distance` is the camera's distance to the page. The sheet travels back to `DEPTH` times that
 * distance, so it really recedes, while it shrinks along the planned path to the sphere's spot.
 * Its top stays near the top of the frame, so it falls back away from you rather than scrolling off,
 * after a little carry from the scroll.
 */
export function poseAt(m: number, frame: Frame, distance: number): Pose {
  const t = clamp01(m);
  const radius = sphereRadius(frame);
  const spot = sphereSpot(frame);
  const depth = -DEPTH * distance * steady(t / 0.9);
  const shown = 1 + (spot.radius / radius - 1) * steady(t / 0.92);
  const lean = LEAN * Math.sin(Math.PI * clamp01(t / 0.64)) ** 1.4;
  const top = frame.height / 2 + (spot.centerY + spot.radius - frame.height / 2) * steady(t);
  const carry = CARRY * frame.height * Math.sin(Math.PI * clamp01(t / 0.34));
  const pose: Pose = {
    bendX: steady(t / 0.28),
    close: steady((t - 0.3) / 0.64),
    pivot: radius * smoothstep(0.1, 0.9, t),
    scale: (shown * (distance - depth)) / distance,
    tilt: lean - TILT * smoothstep(0.45, 1, t),
    shiftY: 0,
    depth,
    light: smoothstep(0.02, 0.35, t),
    formed: smoothstep(0.86, 1, t),
    under: smoothstep(0.28, 0.95, t),
  };
  pose.shiftY = liftTo(top + carry, pose, frame, distance);
  return pose;
}

/**
 * The lift that puts the highest point of the bent sheet exactly `target` pixels above the frame's
 * centre on screen. Part way through closing, the middle rows stand taller than the edges already
 * drawn over the ball, so the sheet's real outline is measured rather than guessed.
 */
function liftTo(target: number, pose: Pose, frame: Frame, distance: number): number {
  let lift = Infinity;
  for (const point of upperOutline(pose, frame)) lift = Math.min(lift, (target * (distance - point.z)) / distance - point.y);
  return lift;
}

/** Points across the sheet's upper half where the vertex shader puts them, before the lift: y up, z toward the viewer. */
export function upperOutline(pose: Pose, frame: Frame): { y: number; z: number }[] {
  const radius = sphereRadius(frame);
  const { k, norm } = poles(frame);
  const kx = Math.max((pose.bendX * 2 * Math.PI) / frame.width, 1e-5);
  const cos = Math.cos(pose.tilt);
  const sin = Math.sin(pose.tilt);
  const points: { y: number; z: number }[] = [];
  for (let row = 0; row <= ROWS; row++) {
    const y = (frame.height / 2) * (row / ROWS);
    const phi = ((Math.PI / 2) * Math.tanh((k * y) / radius)) / norm;
    const close = smoothstep(0, 1, pose.close * (1 + EDGE_LEAD) - EDGE_LEAD * (1 - row / ROWS));
    for (let column = 0; column <= AROUND; column++) {
      const lambda = kx * frame.width * (column / AROUND - 0.5);
      const sag = Math.sin(lambda / 2);
      const py = y + (radius * Math.sin(phi) - y) * close;
      const ringZ = (-2 * sag * sag) / kx;
      const pz = ringZ + (radius * (Math.cos(phi) * Math.cos(lambda) - 1) - ringZ) * close + pose.pivot;
      points.push({ y: (py * cos + pz * sin) * pose.scale, z: (pz * cos - py * sin) * pose.scale + pose.depth });
    }
  }
  return points;
}

/**
 * The sphere's turn. It turns only as fast as it is formed, and while it opens the shown angle
 * shrinks with it, so the page always unwraps facing forward.
 */
export function stepSpin(spin: number, formed: number, seconds: number, speed: number): number {
  const next = spin + speed * seconds * formed;
  if (formed < 1) return next;
  return next > Math.PI ? next - 2 * Math.PI : next;
}

export function shownSpin(spin: number, formed: number): number {
  return spin * formed;
}

/** Column-major perspective camera looking down -z from `distance`, so the z = 0 plane maps 1:1 to frame pixels. */
export function camera(frame: Frame, fov: number): { matrix: Float32Array; distance: number } {
  const distance = frame.height / 2 / Math.tan(fov / 2);
  const f = 1 / Math.tan(fov / 2);
  const aspect = frame.width / frame.height;
  const near = distance * 0.1;
  const far = distance * 4;
  const range = 1 / (near - far);
  const matrix = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (near + far) * range, -1, 0, 0, 2 * near * far * range - (near + far) * range * distance, distance]);
  return { matrix, distance };
}
