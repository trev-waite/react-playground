/** How the sheet stands at one point of the wrap, `m` from 0 (the flat page) to 1 (the sphere at the top). */
export type Pose = {
  /**
   * How far from the page's middle the paper lies on the ball, across, up and down, in page pixels. Past the
   * page's edges every bit of it is on the ball, and it is a sphere.
   */
  holdX: number;
  holdUp: number;
  holdDown: number;
  /** How far the paper not yet on the ball has drawn its rows together toward the poles, ready to lie on it. */
  gather: number;
  /** How much the free paper curls toward the ball, as a share of the ball's own curve: stiff paper is 0. */
  curl: number;
  /** How much of the frame's corner rounding the sheet still carries. */
  rounded: number;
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
export const TILT = 0.3;
/** How far back the finished sphere sits, in camera distances, and how far the sheet tips back on the way. */
export const DEPTH = 0.9;
const LEAN = 0.62;
/** How far the contact's edge rounds into its corners, in sphere radii, so the paper bends there rather than creasing. The vertex shader's SOFT. */
const SOFT = 0.5;
/** How much the free paper curls toward the ball at most, round the sides and, less, over the top and bottom, where it would otherwise have to gather sooner. */
const CURL = 0.38;
const CURL_DOWN = 0.4;
/** The share of the way to the axis that paper hanging past the contact may run before the rows draw together. */
const FIT = 0.85;
/** How far up the sheet carries on from the scroll before it settles back under the top edge, as a share of the frame. */
const CARRY = 0.035;
/** The frame scrolls in whole pixels, so its very end can fall a pixel short of 1; the sphere counts as finished from here. */
export const RESTING = 0.995;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function smoothstep(from: number, to: number, value: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** Mostly linear, so each bit of scroll moves the sheet about as much as the last, with soft ends. */
export function steady(t: number): number {
  const x = clamp01(t);
  // Ease the linear part to zero velocity too, so a stage reaching its limit never stops short.
  return 0.55 * (x + (1 - x) * x ** 6) + 0.45 * x * x * (3 - 2 * x);
}

/** Follow the scroll up, then let the lift die away with no change of speed where it ends. */
export function carryAt(t: number, height: number): number {
  const rise = t < 0.17 ? Math.sin(Math.PI * t / 0.34) : 1 - smoothstep(0.17, 0.34, t);
  return CARRY * height * rise;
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

/** Every bent point needs the curve, so the last frame's is kept. */
let lastPoles: { width: number; height: number; curve: { k: number; norm: number } } | null = null;

/**
 * How the page's rows spread from pole to pole once closed: latitude = π/2 · tanh(k · y / R) / norm.
 * `k` is chosen so rows at the equator keep their true height, the face you read; a page taller than
 * the sphere can hold packs its extra rows toward the poles. A page too short to reach them stretches evenly.
 */
export function poles(frame: Frame): { k: number; norm: number } {
  if (lastPoles?.width === frame.width && lastPoles.height === frame.height) return lastPoles.curve;
  const reach = frame.height / 2 / sphereRadius(frame);
  let curve = { k: 1e-4, norm: Math.tanh(1e-4 * reach) };
  if (reach > Math.PI / 2 + 1e-3) {
    let low = 1e-4;
    let high = 4;
    for (let step = 0; step < 48; step++) {
      const k = (low + high) / 2;
      if (Math.tanh(reach * k) > (Math.PI / 2) * k) low = k;
      else high = k;
    }
    curve = { k: low, norm: Math.tanh(low * reach) };
  }
  lastPoles = { width: frame.width, height: frame.height, curve };
  return curve;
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
  const carry = carryAt(t, frame.height);
  const pose: Pose = {
    // Round first, as paper goes round a can, then over the poles, the bottom first since you look up at the raised ball.
    holdX: (frame.width / 2 + SOFT * radius) * steady(t / 0.42),
    holdUp: rowAt((Math.PI / 2) * steady(t / 0.72) ** 1.3, frame),
    holdDown: rowAt((Math.PI / 2) * steady(t / 0.62) ** 1.3, frame),
    gather: smoothstep(0, 0.7, t),
    curl: CURL * smoothstep(0, 0.28, t) * (1 - smoothstep(0.72, 0.94, t)),
    rounded: 1 - smoothstep(0, 0.3, t),
    pivot: radius * smoothstep(0.1, 0.9, t),
    scale: (shown * (distance - depth)) / distance,
    tilt: lean - TILT * smoothstep(0.45, 1, t),
    shiftY: 0,
    depth,
    light: smoothstep(0.02, 0.35, t),
    formed: smoothstep(0.86, RESTING, t),
    under: smoothstep(0.28, 0.95, t),
  };
  pose.gather = softMax(pose.gather, Math.max(gatherFor(pose.holdUp, pose, frame), gatherFor(pose.holdDown, pose, frame)), 0.08 * smoothstep(0, 0.1, t));
  pose.shiftY = liftTo(top + carry, pose, frame, distance);
  return pose;
}

/** The larger of `a` and `b`, rounded over `k` so a hand-over from one to the other doesn't kink. */
function softMax(a: number, b: number, k: number): number {
  if (k <= 0) return Math.max(a, b);
  const h = clamp01(0.5 + (0.5 * (a - b)) / k);
  return Math.min(1, b + (a - b) * h + k * h * (1 - h));
}

/**
 * The contact's reach up or down the page once it has wrapped to latitude `phi`. Nearing the pole it runs on by
 * `SOFT` more, so the eased edge of the contact clears the last row too.
 */
function rowAt(phi: number, frame: Frame): number {
  const radius = sphereRadius(frame);
  const { k, norm } = poles(frame);
  const share = phi / (Math.PI / 2);
  return (radius / k) * Math.atanh(Math.min(share * norm, 1 - 1e-9)) + SOFT * radius * smoothstep(0.9, 1, share);
}

/**
 * How far the rows must have drawn together so the paper hanging past a contact reaching `hold` stops comfortably
 * short of the axis, where it would otherwise only bunch up. The page's edge row hangs furthest.
 */
function gatherFor(hold: number, pose: Pose, frame: Frame): number {
  const radius = sphereRadius(frame);
  const { k, norm } = poles(frame);
  const edge = frame.height / 2;
  const anchor = within(edge, hold, SOFT * radius);
  const phi = latitude(anchor, radius, k, norm);
  const loose = edge - anchor;
  const drawn = radius * (latitude(edge, radius, k, norm) - phi);
  const room = FIT / shortnessAt(phi, poleCurl(pose.curl * CURL_DOWN, phi), radius);
  return loose > drawn ? clamp01((loose - room) / (loose - drawn)) : 0;
}

/**
 * The lift that puts the highest point of the bent sheet exactly `target` pixels above the frame's
 * centre on screen. Which point stands highest changes as the top flap folds over the ball, so the
 * sheet's real outline is measured rather than guessed.
 */
function liftTo(target: number, pose: Pose, frame: Frame, distance: number): number {
  let lift = Infinity;
  for (const point of upperOutline(pose, frame)) lift = Math.min(lift, (target * (distance - point.z)) / distance - point.y);
  return lift;
}

/** Paper leaving near a pole is pressed down round it, so the gather there closes rather than leaving a hole. */
function poleCurl(curl: number, phi: number): number {
  return curl + (1 - curl) * (phi / (Math.PI / 2)) ** 2;
}

/**
 * One over the way from latitude `phi` to the axis for a flap curled by `curl`. Flaps leaving a circle of latitude
 * all head for the same point on the axis. The way there is R / c · θ with sin θ = c cos φ · b, which comes to
 * R cot φ uncurled and to the meridian, R (π/2 − |φ|), curled as tight as the ball.
 */
function shortnessAt(phi: number, curl: number, radius: number): number {
  const sin = Math.abs(Math.sin(phi));
  const cos = Math.max(Math.cos(phi), 1e-4);
  const b = ((2 - curl) * cos * cos) / Math.max(Math.sqrt(sin * sin + curl * (2 - curl) * cos * cos) + sin, 1e-12) + sin;
  const x = Math.min(curl * cos * b, 1);
  return (x < 1e-4 ? 1 : x / Math.asin(x)) / (radius * cos * b);
}

/** A flap's run toward a pole, bunched up short of the axis rather than passing through its neighbours there. */
function bunched(run: number, shortness: number): number {
  const over = (run * shortness) ** 2;
  return run / Math.sqrt(Math.sqrt(Math.sqrt(1 + over * over * over * over)));
}

/** `value` held within ±`limit`, easing into the limit over `soft` so the contact's corners are round. */
function within(value: number, limit: number, soft: number): number {
  const k = Math.min(soft, limit);
  const size = Math.abs(value);
  const h = k > 0 ? clamp01(0.5 + (0.5 * (limit - size)) / k) : size <= limit ? 1 : 0;
  return Math.sign(value) * (limit + (size - limit) * h - k * h * (1 - h));
}

/** The latitude a page row lies at on the finished sphere. */
function latitude(y: number, radius: number, k: number, norm: number): number {
  return ((Math.PI / 2) * Math.tanh((k * y) / radius)) / norm;
}

/**
 * Where the sheet puts the page point (x, y), in page pixels from its centre with y up, before it is placed in the
 * scene; the vertex shader's `bend`. The ball sits behind the page's centre, touching it. Paper within the contact
 * lies where it sits on the finished sphere. Paper beyond it leaves the contact's edge along the ball's surface as a
 * free flap, curling in a little, and lands on the ball as the contact reaches it.
 */
export function sheetPoint(x: number, y: number, pose: Pose, frame: Frame): { x: number; y: number; z: number } {
  const radius = sphereRadius(frame);
  const { k, norm } = poles(frame);
  const ax = within(x, pose.holdX, SOFT * radius);
  const ay = within(y, y > 0 ? pose.holdUp : pose.holdDown, SOFT * radius);
  const lambda = ax / radius;
  const phi = latitude(ay, radius, k, norm);
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosLambda = Math.cos(lambda);
  const sinLambda = Math.sin(lambda);
  const out = { x: cosPhi * sinLambda, y: sinPhi, z: cosPhi * cosLambda };
  const point = { x: radius * out.x, y: radius * out.y, z: radius * (out.z - 1) };
  const curlAcross = poleCurl(pose.curl, phi);
  const curlDown = poleCurl(pose.curl * CURL_DOWN, phi);
  const gathered = (row: number) => row + (radius * latitude(row, radius, k, norm) - row) * pose.gather;
  // A row's way round the ball narrows toward the poles, so the flap's run across does too.
  const freeX = (x - ax) * cosPhi;
  const freeY = bunched(gathered(y) - gathered(ay), shortnessAt(phi, curlDown, radius));
  const run = Math.hypot(freeX, freeY);
  if (run < 1e-6) return point;
  const curl = (curlAcross * freeX * freeX + curlDown * freeY * freeY) / (run * run);
  const along = {
    x: (cosLambda * freeX - sinPhi * sinLambda * freeY) / run,
    y: (cosPhi * freeY) / run,
    z: (-sinLambda * freeX - sinPhi * cosLambda * freeY) / run,
  };
  const turn = (curl * run) / radius;
  const ahead = curl > 1e-6 ? (radius * Math.sin(turn)) / curl : run;
  const fall = curl > 1e-6 ? (2 * radius * Math.sin(turn / 2) ** 2) / curl : 0;
  const bentX = point.x + along.x * ahead - out.x * fall;
  // The page's two halves meet in the middle and press together there, as paper does, rather than pass through each other.
  return { x: Math.sign(x) * Math.max(Math.sign(x) * bentX, 0), y: point.y + along.y * ahead - out.y * fall, z: point.z + along.z * ahead - out.z * fall };
}

/** Points across the sheet's upper half where the vertex shader puts them, before the lift: y up, z toward the viewer. */
export function upperOutline(pose: Pose, frame: Frame): { y: number; z: number }[] {
  const cos = Math.cos(pose.tilt);
  const sin = Math.sin(pose.tilt);
  const points: { y: number; z: number }[] = [];
  for (let row = 0; row <= ROWS; row++) {
    for (let column = 0; column <= AROUND; column++) {
      const bent = sheetPoint(frame.width * (column / AROUND - 0.5), (frame.height / 2) * (row / ROWS), pose, frame);
      const pz = bent.z + pose.pivot;
      points.push({ y: (bent.y * cos + pz * sin) * pose.scale, z: (pz * cos - bent.y * sin) * pose.scale + pose.depth });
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
