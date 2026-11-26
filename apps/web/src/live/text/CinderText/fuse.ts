import type { BurnOrigin } from "./burn";

export const HOLD_MS = 2400;
export const EMPTY_MS = 900;
export const MAX_FRONTS = 3;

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

export function nextFuseLetter(available: readonly boolean[], from: number): number {
  const period = available.length - 1;
  const start = from === period ? -1 : from;
  for (let step = 1; step <= period; step++) {
    const index = (start + step) % period;
    if (available[index]) return index;
  }
  return available[period] ? period : -1;
}

export function canLightDirectly(index: number, gone: readonly boolean[]): boolean {
  if (gone[index] !== false) return false;
  const period = gone.length - 1;
  return index < period || gone.slice(0, period).every(Boolean);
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
