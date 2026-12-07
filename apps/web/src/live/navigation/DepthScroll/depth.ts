/** How far toward the reader a page leans, in pages, while a scroll is still inside the dead zone. */
export const LEAN = 0.1;
/** In a staggered change, how far behind the layer above it each layer sets off, as a share of the turn. */
export const STAGGER = 0.12;
/** A page `offset` pages away is drawn only while this close. */
export const IN_REACH = 1.2;

/** Scale at a full page toward the reader: 1 / (1 - NEAR). */
const NEAR = 0.42;
/** Scale at a full page away: 1 / (1 + FAR). */
const FAR = 0.9;
/** Rise toward the reader and drop away from them, as a share of the frame's height. */
const RISE = 0.12;
const DROP = 0.07;
const NEAR_BLUR = 18;
const FAR_BLUR = 10;

export type Pose = { y: number; scale: number; opacity: number; blur: number };

export const AT_REST: Pose = { y: 0, scale: 1, opacity: 1, blur: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

/** `offset` brought into the loop of `count` pages, so the nearest copy of a page is the one drawn. */
export function wrapOffset(offset: number, count: number): number {
  const turned = ((offset % count) + count) % count;
  return turned >= count / 2 ? turned - count : turned;
}

export function pageIndex(position: number, count: number): number {
  return ((Math.round(position) % count) + count) % count;
}

/**
 * Where layer `layer` of `layers` sits when its page is `offset` pages away.
 * With a `stagger`, the top layer sets off first leaving and lands first
 * arriving; with none, the page moves as one. Every layer is at rest at
 * offset 0, so a turn and its reverse join without a seam.
 */
export function layerOffset(offset: number, layer: number, layers: number, stagger: number): number {
  const span = 1 - (layers - 1) * stagger;
  const lag = layer * stagger;
  if (offset < 0) return -clamp((-offset - lag) / span, 0, 1);
  return 1 - clamp((1 - offset - lag) / span, 0, 1);
}

/**
 * A layer `offset` pages from the reader. Negative offsets have passed: they
 * rise toward the reader, grow, blur, and fade. Positive ones wait far off,
 * small, low, and soft, and sharpen as they come forward into place.
 */
export function poseAt(offset: number, reduced: boolean): Pose {
  const distance = Math.min(Math.abs(offset), 1);
  // Over the whole turn, so the leaving and arriving pages always add up to one and the frame never dips.
  if (reduced) return { y: 0, scale: 1, opacity: 1 - smoothstep(0, 1, distance), blur: 0 };
  if (offset < 0) {
    return {
      y: -RISE * distance,
      scale: 1 / (1 - NEAR * distance),
      opacity: 1 - smoothstep(0.04, 0.7, distance),
      blur: NEAR_BLUR * distance,
    };
  }
  return {
    y: DROP * distance,
    scale: 1 / (1 + FAR * distance),
    opacity: 1 - smoothstep(0.2, 1, distance),
    blur: FAR_BLUR * distance,
  };
}

export type Spring = { value: number; velocity: number };

/** One step of a critically damped spring toward `target`: exact, so it moves the same at any frame rate and never overshoots from rest. */
export function stepSpring(spring: Spring, target: number, stiffness: number, seconds: number): Spring {
  const omega = Math.sqrt(stiffness);
  const away = spring.value - target;
  const lead = spring.velocity + omega * away;
  const decay = Math.exp(-omega * seconds);
  return {
    value: target + (away + lead * seconds) * decay,
    velocity: (spring.velocity - omega * lead * seconds) * decay,
  };
}

export type Glide = { from: number; velocity: number; to: number; ms: number; start: number };

/**
 * A turn from `from`, already moving at `velocity` pages a second, to rest at
 * `to` in `ms`. A quintic: from rest it eases in and out with no jolt, and
 * handed a speed it carries on from it, so a second turn mid-flight joins the first.
 * The speed it keeps never runs backwards and is capped, so a hard flick cannot overshoot.
 */
export function startGlide(from: number, velocity: number, to: number, ms: number, start: number): Glide {
  const distance = to - from;
  const cap = (2 * Math.abs(distance)) / (ms / 1000);
  const kept = distance === 0 ? 0 : Math.sign(distance) * Math.min(cap, Math.max(0, velocity * Math.sign(distance)));
  return { from, velocity: kept, to, ms, start };
}

export function glideAt({ from, velocity, to, ms, start }: Glide, now: number): Spring {
  const seconds = ms / 1000;
  const distance = to - from;
  const carried = velocity * seconds;
  const u = Math.min(1, Math.max(0, (now - start) / ms));
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    value: from + distance * u3 * (10 - 15 * u + 6 * u2) + carried * (u - u3 * (6 - 8 * u + 3 * u2)),
    velocity: (distance * 30 * u2 * (1 - u) * (1 - u) + carried * (1 - u2 * (18 - 32 * u + 15 * u2))) / seconds,
  };
}

/**
 * Where a scroll of `travel` px puts the pages, in pages from where it began.
 * Inside `deadZone` the page only leans; past it the pages follow the scroll,
 * a page every `pageTravel` px, either way and as far as it goes. With no
 * dead zone the pages follow from the first pixel.
 */
export function scrubOffset(travel: number, deadZone: number, pageTravel: number): number {
  if (deadZone === 0) return travel / pageTravel;
  const past = Math.abs(travel) - deadZone;
  if (past <= 0) return (travel / deadZone) * LEAN;
  return Math.sign(travel) * (LEAN + past / pageTravel);
}

/**
 * The page a let-go scroll settles on. It carries on the way it last moved to
 * the next page, unless it is still within a lean of the page it is leaving.
 */
export function settleTarget(position: number, direction: -1 | 1): number {
  return direction > 0 ? Math.ceil(position - LEAN) : Math.floor(position + LEAN);
}

export type WheelSample = { t: number; delta: number };

/** Samples a let-go is judged on, in ms. */
export const WHEEL_WINDOW_MS = 100;
/** A wheel moving less than this many px over the window has all but stopped. */
const WHEEL_STOPPED_PX = 8;

/**
 * Whether a wheel's samples, oldest first, read as the hand having let go:
 * a run that shrinks steadily and moves less than the moment before, as
 * momentum does once a trackpad is released, or travel that has all but
 * stopped. Steady scrolling, slow or fast, does not, nor do the uneven
 * bursts a browser sends when it falls behind.
 */
export function wheelLetGo(samples: readonly WheelSample[], now: number): boolean {
  const run = samples.slice(-4);
  if (run.length === 4 && run.every(sample => Math.sign(sample.delta) === Math.sign(run[0]!.delta))) {
    const sizes = run.map(sample => Math.abs(sample.delta));
    const shrinking = sizes.every((size, index) => index === 0 || size <= sizes[index - 1]!) && sizes[3]! <= 0.8 * sizes[0]!;
    const half = WHEEL_WINDOW_MS / 2;
    // The average step, not the total, so a burst after the browser fell behind does not pass for slowing down.
    const step = (from: number, to: number) => {
      const inside = samples.filter(sample => now - sample.t >= from && now - sample.t < to);
      return inside.length ? inside.reduce((sum, sample) => sum + Math.abs(sample.delta), 0) / inside.length : NaN;
    };
    if (shrinking && step(0, half) <= 0.9 * step(half, WHEEL_WINDOW_MS)) return true;
  }
  const first = samples[0];
  if (!first || now - first.t < WHEEL_WINDOW_MS) return false;
  return samples.filter(sample => now - sample.t <= WHEEL_WINDOW_MS).reduce((sum, sample) => sum + Math.abs(sample.delta), 0) < WHEEL_STOPPED_PX;
}
