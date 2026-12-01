import type { Point } from "./voronoi";

export const HOLD_MS = 400;
export const HEAL_MS = 155;
export const FALLBACK_NEXT_NOTICE_MS = 250;
export const SHATTER_NEXT_NOTICE_MS = 640;
export const MAX_SHARDS = 28;

const BURST_DRAG = 5.5;
const BOTTOM_FADE = 32;
const SIDE_FADE = 16;

function burstTravel(seconds: number) {
  return -Math.expm1(-seconds * BURST_DRAG) / BURST_DRAG;
}

export function shardEdgeOpacity(bottomClearance: number, sideClearance: number) {
  return Math.max(0, Math.min(1, bottomClearance / BOTTOM_FADE, sideClearance / SIDE_FADE));
}

export function launchShard(center: Point, impact: Point, fallDistance: number, random: () => number) {
  const dx = center.x - impact.x;
  const dy = center.y - impact.y;
  const distance = Math.hypot(dx, dy);
  const direction = Math.max(12, distance);
  const impulse = (460 + random() * 210) / (1 + distance / 124);
  const lifetime = 0.94 + random() * 0.29;
  const finalBurst = burstTravel(lifetime);
  const vx = (dx / direction) * impulse;
  const fallVelocity = fallDistance * 0.25 / lifetime;
  const vy = Math.min((dy / direction) * impulse * 0.58, fallDistance * 0.55 / finalBurst);
  return {
    vx,
    vy,
    lifetime,
    fallVelocity,
    gravity: 2 * (fallDistance - fallVelocity * lifetime - vy * finalBurst) / lifetime ** 2,
    spin: (random() - 0.5) * 5.8,
    tumble: (random() < 0.5 ? -1 : 1) * (2.3 + random() * 3.1),
  };
}

export function shardPose(trajectory: ReturnType<typeof launchShard>, seconds: number) {
  const time = Math.max(0, Math.min(seconds, trajectory.lifetime));
  const life = time / trajectory.lifetime;
  const tilt = Math.cos(time * trajectory.tumble);
  const burst = burstTravel(time);

  return {
    x: trajectory.vx * burst,
    y: trajectory.vy * burst + trajectory.fallVelocity * time + (trajectory.gravity / 2) * time ** 2,
    angle: time * trajectory.spin,
    scaleX: tilt,
    opacity: Math.min(1, (1 - life) * 4),
  };
}

export function crackPose(started: number, released: number | null, now: number) {
  const growth = Math.min(1, Math.max(0, ((released ?? now) - started) / HOLD_MS));
  const opacity = released === null ? 1 : Math.max(0, 1 - (now - released) / HEAL_MS);
  return { growth, opacity };
}
