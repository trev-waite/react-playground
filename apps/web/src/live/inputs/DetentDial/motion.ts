import { DETENT_STEP, MAX_ANGLE, MIN_ANGLE, detentAngle, drawnAngle, nearestDetent } from "./detents";

const FRICTION = 9;
const MAX_SPEED = 900;
const MAX_COAST_SECONDS = 0.32;
const PILL_STIFFNESS = 480;
const PILL_MASS = 0.45;
const CRITICAL_FREQUENCY = Math.sqrt(PILL_STIFFNESS / PILL_MASS);

export type DialMotion = {
  start: number;
  velocity: number;
  coastTime: number;
  springStart: number;
  springVelocity: number;
  target: number;
  cogged: boolean;
};

export type MotionSample = {
  angle: number;
  velocity: number;
  done: boolean;
};

function boundedVelocity(start: number, target: number, velocity: number): number {
  const distance = target - start;
  return Math.sign(distance) * Math.max(0, Math.min(Math.sign(distance) * velocity, Math.abs(distance) * CRITICAL_FREQUENCY));
}

export function springTo(start: number, target: number, velocity = 0): DialMotion {
  return { start, velocity: 0, coastTime: 0, springStart: start, springVelocity: boundedVelocity(start, target, velocity), target, cogged: false };
}

function flingVelocity(raw: number, velocity: number): number {
  if (raw < MIN_ANGLE || raw > MAX_ANGLE) return 0;
  const lower = (MIN_ANGLE - DETENT_STEP / 2 - raw) * FRICTION;
  const upper = (MAX_ANGLE + DETENT_STEP / 2 - raw) * FRICTION;
  return Math.max(-MAX_SPEED, lower, Math.min(MAX_SPEED, upper, velocity));
}

export function predictLanding(raw: number, velocity: number): number {
  return nearestDetent(raw + flingVelocity(raw, velocity) / FRICTION);
}

export function flingFrom(raw: number, velocity: number): DialMotion {
  const speed = flingVelocity(raw, velocity);
  const target = detentAngle(predictLanding(raw, velocity));
  if (raw < MIN_ANGLE || raw > MAX_ANGLE) return springTo(drawnAngle(raw), target);
  const direction = Math.sign(speed);
  const coastDistance = Math.max(0, (target - raw) * direction - DETENT_STEP / 2);
  const distanceFraction = coastDistance ? Math.min(1, coastDistance * FRICTION / Math.abs(speed)) : 0;
  const coastTime = Math.min(MAX_COAST_SECONDS, -Math.log1p(-distanceFraction) / FRICTION);
  const springStart = coastPosition(raw, speed, coastTime);
  const springVelocity = boundedVelocity(springStart, target, speed * Math.exp(-FRICTION * coastTime));
  return { start: raw, velocity: speed, coastTime, springStart, springVelocity, target, cogged: true };
}

function coastPosition(start: number, velocity: number, seconds: number): number {
  return start - velocity * Math.expm1(-FRICTION * seconds) / FRICTION;
}

export function sampleMotion(motion: DialMotion, seconds: number): MotionSample {
  const { start, velocity, coastTime, springStart, springVelocity, target, cogged } = motion;
  if (seconds < coastTime) {
    const raw = coastPosition(start, velocity, seconds);
    return { angle: drawnAngle(raw), velocity: velocity * Math.exp(-FRICTION * seconds), done: false };
  }
  const elapsed = seconds - coastTime;
  const offset = springStart - target;
  const term = springVelocity + CRITICAL_FREQUENCY * offset;
  const decay = Math.exp(-CRITICAL_FREQUENCY * elapsed);
  const distance = (offset + term * elapsed) * decay;
  const speed = (springVelocity - CRITICAL_FREQUENCY * term * elapsed) * decay;
  const done = Math.abs(distance) < 0.04 && Math.abs(speed) < 1;
  const angle = target + distance;
  return { angle: done ? target : cogged ? drawnAngle(angle) : angle, velocity: done ? 0 : speed, done };
}
