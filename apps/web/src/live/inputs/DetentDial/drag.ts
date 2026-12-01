import { MAX_ANGLE, MIN_ANGLE, nearestDetent } from "./detents";

type Point = { x: number; y: number };

export const CENTER_RADIUS = 14;
const TAP_DISTANCE = 6;
const PIXELS_PER_DEGREE = 2.5;
const MAX_SAMPLE_ROTATION = 90;
const SPEED_WINDOW_MS = 35;
const MIN_FLING_SPEED = 35;

export function nearCenter({ x, y }: Point): boolean {
  return Math.hypot(x, y) <= CENTER_RADIUS;
}

export function withinTapDistance(origin: Point, x: number, y: number): boolean {
  return Math.hypot(x - origin.x, y - origin.y) < TAP_DISTANCE;
}

export function tapDetent(point: Point): number | undefined {
  if (nearCenter(point)) return;
  const angle = Math.atan2(point.x, -point.y) * 180 / Math.PI;
  if (angle >= MIN_ANGLE && angle <= MAX_ANGLE) return nearestDetent(angle);
}

function crossesCenter(from: Point, to: Point): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return nearCenter(from);
  const nearest = Math.max(0, Math.min(1, -(from.x * dx + from.y * dy) / lengthSquared));
  return nearCenter({ x: from.x + dx * nearest, y: from.y + dy * nearest });
}

export function dragDelta(from: Point, to: Point, vertical: boolean): number {
  if (vertical || crossesCenter(from, to)) return (from.y - to.y) / PIXELS_PER_DEGREE;
  const angle = (Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x)) * 180 / Math.PI;
  const delta = ((angle + 540) % 360) - 180;
  return Math.max(-MAX_SAMPLE_ROTATION, Math.min(MAX_SAMPLE_ROTATION, delta));
}

export function dragSpeed(previous: number, delta: number, elapsedMs: number): number {
  const weight = 1 - Math.exp(-elapsedMs / SPEED_WINDOW_MS);
  const carry = previous * delta < 0 ? 0 : previous;
  return carry * (1 - weight) + delta / elapsedMs * 1000 * weight;
}

export function releaseSpeed(speed: number, idleMs: number): number {
  const remaining = speed * Math.exp(-idleMs / SPEED_WINDOW_MS);
  return Math.abs(remaining) >= MIN_FLING_SPEED ? remaining : 0;
}
