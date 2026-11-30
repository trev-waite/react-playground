export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type LensPart = "glass" | "rim" | "handle";

export const LENS_SHAPE = { rim: 1.1, handle: { angle: Math.PI / 4, from: 1.04, to: 2.62, halfWidth: 0.13 } };
export const MIN_GRIP = 44;

export function lensPart(point: Point, center: Point, radius: number, grip = MIN_GRIP): LensPart | null {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= radius) return "glass";
  if (distance <= radius * LENS_SHAPE.rim) return "rim";
  const { angle, from, to, halfWidth } = LENS_SHAPE.handle;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const along = clamp(dx * ux + dy * uy, radius * from, radius * to);
  const across = Math.hypot(dx - along * ux, dy - along * uy);
  return across <= Math.max(radius * halfWidth, grip / 2) ? "handle" : null;
}

export function grabOffset(center: Point, hand: Point): Point {
  return { x: center.x - hand.x, y: center.y - hand.y };
}

export function heldAt(hand: Point, offset: Point, page: Size): Point {
  return clampCenter({ x: hand.x + offset.x, y: hand.y + offset.y }, page);
}

export function cloneTransform(center: Point, radius: number, scale: number): string {
  return `translate(${round(radius - scale * center.x)}px, ${round(radius - scale * center.y)}px) scale(${scale})`;
}

export function clampCenter(center: Point, page: Size): Point {
  return { x: clamp(center.x, 0, page.width), y: clamp(center.y, 0, page.height) };
}

export function driftAt(seconds: number, page: Size): Point {
  return {
    x: page.width * (0.5 + 0.3 * Math.sin(seconds * 0.31)),
    y: page.height * (0.46 + 0.14 * Math.sin(seconds * 0.53 + 1)),
  };
}

export function follow(current: Point, target: Point, seconds: number, rate: number): Point {
  const keep = Math.exp(-rate * seconds);
  return { x: target.x + (current.x - target.x) * keep, y: target.y + (current.y - target.y) * keep };
}

export function approach(current: number, target: number, seconds: number, rate: number): number {
  return target + (current - target) * Math.exp(-rate * seconds);
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
