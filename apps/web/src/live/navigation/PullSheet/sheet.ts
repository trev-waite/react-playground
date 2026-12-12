/** How far the sheet stands up from the card's bottom edge, in pixels, at each rest. */
export type Rests = { peek: number; half: number; full: number };

export type Motion = { y: number; velocity: number };

/** The peek shows the grip and the title; the full sheet stops this far short of the top, so the page behind still shows. */
const PEEK = 96;
const TOP_GAP = 32;
/** A release carries on as if coasting this many seconds, and lands on the rest nearest that. */
const PROJECT_SECONDS = 0.18;
/** How stiff the sheet's settle is, and how much of a hard fling it lets overshoot. */
const STIFFNESS = 260;
const DAMPING_RATIO = 0.88;
const SETTLED = 0.2;
/** How quickly the grip changes shape, per second: halfway in about 140ms. */
const GRIP_RATE = 12;
const GRIP_SETTLED = 0.002;

export function restsFor(height: number): Rests {
  const full = height - TOP_GAP;
  return { peek: Math.min(PEEK, full * 0.3), half: Math.round(height * 0.5), full };
}

/** Past an end the sheet gives less the further it goes, and never more than `reach`. */
export function rubber(over: number, reach: number): number {
  const sign = Math.sign(over);
  const distance = Math.abs(over);
  return sign * reach * (1 - 1 / ((distance * 0.55) / reach + 1));
}

/** Where a finger `y` pixels up the card puts the sheet: exactly under it between the ends, stretched past them. */
export function heldAt(y: number, rests: Rests, height: number): number {
  if (y > rests.full) return rests.full + rubber(y - rests.full, (height - rests.full) * 0.8);
  if (y < rests.peek) return rests.peek + rubber(y - rests.peek, rests.peek * 0.9);
  return y;
}

/** The rest a release lands on, judged by where its speed would carry it. */
export function restAfter(y: number, velocity: number, rests: Rests): keyof Rests {
  const projected = y + velocity * PROJECT_SECONDS;
  let best: keyof Rests = "peek";
  for (const name of ["peek", "half", "full"] as const) {
    if (Math.abs(rests[name] - projected) < Math.abs(rests[best] - projected)) best = name;
  }
  return best;
}

export function nextRest(from: keyof Rests, step: -1 | 1): keyof Rests {
  const order = ["peek", "half", "full"] as const;
  const index = Math.min(order.length - 1, Math.max(0, order.indexOf(from) + step));
  return order[index]!;
}

/** One step of a damped spring toward `target`. Small substeps keep it steady through a dropped frame. */
export function stepSpring(motion: Motion, target: number, seconds: number): Motion {
  const damping = 2 * DAMPING_RATIO * Math.sqrt(STIFFNESS);
  let { y, velocity } = motion;
  const steps = Math.max(1, Math.ceil(seconds / (1 / 240)));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    const force = STIFFNESS * (target - y) - damping * velocity;
    velocity += force * dt;
    y += velocity * dt;
  }
  return { y, velocity };
}

export function springSettled(motion: Motion, target: number): boolean {
  return Math.abs(target - motion.y) < SETTLED && Math.abs(motion.velocity) < SETTLED * 10;
}

/**
 * One step of the grip's shape toward `target`: it starts gently, never overshoots, and carries its speed through a
 * change of target. Critically damped and solved exactly, so it moves the same at any frame rate.
 */
export function stepGrip(motion: Motion, target: number, seconds: number): Motion {
  const away = motion.y - target;
  const lead = motion.velocity + GRIP_RATE * away;
  const decay = Math.exp(-GRIP_RATE * seconds);
  const y = target + (away + lead * seconds) * decay;
  const velocity = (motion.velocity - GRIP_RATE * lead * seconds) * decay;
  const settled = Math.abs(y - target) < GRIP_SETTLED && Math.abs(velocity) < GRIP_SETTLED * GRIP_RATE;
  return settled ? { y: target, velocity: 0 } : { y, velocity };
}

/** How far the sheet has climbed from half toward full: the page behind steps back by this much. */
export function recede(y: number, rests: Rests): number {
  const span = Math.max(1, rests.full - rests.half);
  return Math.min(1.15, Math.max(0, (y - rests.half) / span));
}
