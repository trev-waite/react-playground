/** Units a second a second, in real time. Weak enough that a stall or a jump throws the ball, and strong enough that a smooth motion never does. */
const GRAVITY = 2300;
/** However hard a jump or a landing kicks it, the ball stays in the picture. */
const FASTEST = 620;
const BOUNCE = 0.42;
/** A landing slower than this makes no bounce. */
const SOFT = 90;
const STEP = 1 / 240;

export type Ball = {
  /** How high it is, and how fast it is going up, a second. */
  up: number;
  speed: number;
  /** How flat a landing leaves it, from 0. */
  squash: number;
};

export const resting = (up: number): Ball => ({ up, speed: 0, squash: 0 });

const clamp = (speed: number) => Math.min(FASTEST, Math.max(-FASTEST, speed));

/** Carries the ball over ground that goes `from` one height `to` another in `seconds`: it rides the ground until that drops away faster than it can fall. */
export function ride(ball: Ball, from: number, to: number, seconds: number): Ball {
  const steps = Math.max(1, Math.round(seconds / STEP));
  const dt = seconds / steps;
  const rising = (to - from) / seconds;
  let { up, speed, squash } = ball;
  for (let step = 1; step <= steps; step++) {
    const ground = from + ((to - from) * step) / steps;
    const riding = up <= from + ((to - from) * (step - 1)) / steps + 1e-6;
    squash *= Math.exp(-dt * 14);
    speed -= GRAVITY * dt;
    up += speed * dt;
    if (up > ground) continue;
    const hit = rising - speed;
    up = ground;
    speed = clamp(rising);
    if (riding || hit < SOFT) continue;
    speed = clamp(speed + hit * BOUNCE);
    squash = Math.min(0.24, hit / 1600);
  }
  return { up, speed, squash };
}

/** Whether it has come to rest on still ground. */
export const settled = (ball: Ball, ground: number) => ball.up - ground < 0.05 && Math.abs(ball.speed) < 20 && ball.squash < 0.01;
