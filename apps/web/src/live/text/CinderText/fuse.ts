import type { BurnOrigin } from "./burn";

export const HOLD_MS = 2400;
export const EMPTY_MS = 900;
export const MAX_FRONTS = 4;

export function fuseFrameDelta(elapsed: number): number {
  return Math.min(50, Math.max(0, elapsed));
}

export type Front = {
  index: number;
  start: number;
  duration: number;
  handoff: number;
  origin: BurnOrigin;
};

export function addFront(fronts: Front[], front: Front): void {
  if (fronts.length >= MAX_FRONTS) return;
  for (let i = 0; i < fronts.length; i++) if (fronts[i]!.index === front.index) return;
  fronts.push(front);
}

export type Spark = { from: number; to: number; start: number; duration: number };

export function spreadTargets(index: number, unlit: readonly boolean[], gone: readonly boolean[], sparks: readonly Spark[]): number[] {
  const targets: number[] = [];
  for (const step of [-1, 1]) {
    let to = index + step;
    while (gone[to]) to += step;
    if (unlit[to] === true && !sparks.some(spark => spark.to === to)) targets.push(to);
  }
  return targets;
}

export function sparkDuration(distance: number): number {
  return Math.max(60, Math.min(120, 60 + distance * 0.5));
}

export function sparkPoint(from: BurnOrigin, to: BurnOrigin, t: number, point: BurnOrigin = { x: 0, y: 0 }): BurnOrigin {
  const distance = Math.abs(to.x - from.x);
  point.x = from.x + (to.x - from.x) * t;
  point.y = from.y + (to.y - from.y) * t - Math.min(18, 3 + distance * 0.11) * 4 * t * (1 - t);
  return point;
}

export function riseProgress(t: number): number {
  return 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
}
