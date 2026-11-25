type Point = { x: number; y: number };

export const CENTER_RADIUS = 14;
const PIXELS_PER_DEGREE = 2.5;
const SPEED_WINDOW_MS = 35;
const MIN_FLING_SPEED = 35;

export function nearCenter({ x, y }: Point): boolean {
  return Math.hypot(x, y) <= CENTER_RADIUS;
}

export function dragDelta(from: Point, to: Point, vertical: boolean): number {
  if (vertical || nearCenter(from) || nearCenter(to)) return (from.y - to.y) / PIXELS_PER_DEGREE;
  const angle = Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x);
  return ((angle * 180 / Math.PI + 540) % 360) - 180;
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
