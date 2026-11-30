import { expect, test } from "bun:test";
import { crackPose, HEAL_MS, HOLD_MS, launchShard, shardEdgeOpacity, shardPose } from "./shards";
import { seededRandom } from "./voronoi";

test("shards launch outward, tumble continuously, fall clear and fade in the final quarter", () => {
  const impact = { x: 208, y: 50 };
  for (let seed = 0; seed < 48; seed++) {
    const center = { x: seed * 7, y: (seed * 13) % 122 };
    const distance = 260 + seed * 6;
    const trajectory = launchShard(center, impact, distance, seededRandom(seed));
    expect(trajectory.vx * (center.x - impact.x)).toBeGreaterThanOrEqual(0);
    expect(trajectory.lifetime).toBeGreaterThan(0.9);
    expect(trajectory.lifetime).toBeLessThan(1.3);
    const final = shardPose(trajectory, trajectory.lifetime);
    expect(final.y).toBeCloseTo(distance, 7);
    const times = Array.from({ length: 101 }, (_, i) => i / 100);
    for (const progress of [...times, ...times.toReversed()]) {
      const pose = shardPose(trajectory, progress * trajectory.lifetime);
      const next = shardPose(trajectory, (progress + 0.01) * trajectory.lifetime);
      expect(pose.opacity).toBeCloseTo(Math.min(1, 4 * (1 - progress)), 7);
      expect(Math.abs(pose.scaleX)).toBeLessThanOrEqual(1);
      expect(Math.abs(next.scaleX - pose.scaleX)).toBeLessThan(0.07);
      expect(Math.abs(next.angle - pose.angle)).toBeLessThan(0.037);
      if (progress > 0.35) expect(next.y).toBeGreaterThanOrEqual(pose.y);
    }
  }
});

test("releasing a hold freezes the fracture reach and heals at the release point", () => {
  const start = 25;
  for (let held = 0; held <= HOLD_MS; held += 5) {
    const released = start + held;
    expect(crackPose(start, null, released).growth).toBeCloseTo(held / HOLD_MS);
    const samples = Array.from({ length: 40 }, (_, i) => i * 5);
    for (const elapsed of [...samples, ...samples.toReversed()]) {
      const frame = crackPose(start, released, released + elapsed);
      expect(frame.growth).toBeCloseTo(held / HOLD_MS);
      expect(frame.opacity).toBeCloseTo(Math.max(0, 1 - elapsed / HEAL_MS));
    }
  }
});

test("the first 50 ms separate pieces near the impact and drag spends the sideways burst", () => {
  const impact = { x: 0, y: 0 };
  for (let seed = 0; seed < 24; seed++) {
    const near = launchShard({ x: 20, y: 0 }, impact, 260, seededRandom(seed));
    const far = launchShard({ x: 180, y: 0 }, impact, 260, seededRandom(seed));
    expect(shardPose(near, 0.05).x).toBeGreaterThan(17);
    expect(shardPose(near, 0.05).x).toBeGreaterThan(1.8 * shardPose(far, 0.05).x);
    for (let time = 0.02; time <= 0.9; time += 0.02) {
      const before = shardPose(near, time - 0.02).x;
      const current = shardPose(near, time).x;
      const after = shardPose(near, time + 0.02).x;
      expect(after).toBeGreaterThan(current);
      expect(after - current).toBeLessThan(current - before);
    }
  }
});

test("a shard fades as its projected edges approach the stage boundary", () => {
  const offsets = Array.from({ length: 40 }, (_, i) => i * 2 - 16);
  for (const offset of [...offsets, ...offsets.toReversed()]) {
    expect(shardEdgeOpacity(offset, 50)).toBeCloseTo(Math.min(1, Math.max(0, offset / 32)));
    expect(shardEdgeOpacity(50, offset)).toBeCloseTo(Math.min(1, Math.max(0, offset / 16)));
  }
  expect(shardEdgeOpacity(8, 12)).toBeCloseTo(0.25);
});
