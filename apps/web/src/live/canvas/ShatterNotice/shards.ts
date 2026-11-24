import type { Point } from "./voronoi";

export const HOLD_MS = 400;
export const HEAL_MS = 155;
export const NEXT_NOTICE_MS = 250;
export const MAX_SHARDS = 60;

export function launchShard(center: Point, impact: Point, fallDistance: number, random: () => number) {
  const dx = center.x - impact.x;
  const dy = center.y - impact.y;
  const distance = Math.max(12, Math.hypot(dx, dy));
  const impulse = 85 + random() * 105;
  const vx = (dx / distance) * impulse;
  const vy = (dy / distance) * impulse * 0.7 - 60;
  const lifetime = 0.94 + random() * 0.29;
  return {
    vx,
    vy,
    lifetime,
    gravity: (2 * (fallDistance - vy * lifetime)) / lifetime ** 2,
    spin: (random() - 0.5) * 5.8,
    tumble: (random() < 0.5 ? -1 : 1) * (2.3 + random() * 3.1),
  };
}

export function shardPose(trajectory: ReturnType<typeof launchShard>, seconds: number) {
  const time = Math.max(0, Math.min(seconds, trajectory.lifetime));
  const life = time / trajectory.lifetime;
  const tilt = Math.cos(time * trajectory.tumble);

  return {
    x: trajectory.vx * time,
    y: trajectory.vy * time + (trajectory.gravity / 2) * time ** 2,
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
