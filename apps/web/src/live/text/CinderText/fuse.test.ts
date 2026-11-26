import { expect, test } from "bun:test";
import { addFront, canLightDirectly, fuseFrameDelta, nextFuseLetter, riseProgress, sparkDuration, sparkPoint, type Front } from "./fuse";

const makeFront = (index: number): Front => ({ index, start: 0, duration: 460, handoff: 385, origin: { x: 0, y: 1 } });

test("the fuse counts a long frame gap as at most 50 ms", () => {
  expect([-4, 0, 16.7, 33.4, 50, 2300].map(fuseFrameDelta)).toEqual([0, 0, 16.7, 33.4, 50, 50]);
});

test("the oldest three fronts survive repeated ignition from either end", () => {
  for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0]]) {
    const fronts: Front[] = [];
    for (const index of order) {
      addFront(fronts, makeFront(index));
      addFront(fronts, makeFront(index));
    }
    expect(fronts.map(front => front.index)).toEqual(order.slice(0, 3));
    const room = fronts.slice(1);
    addFront(room, makeFront(order[3]!));
    expect(room.map(front => front.index)).toEqual(order.slice(1, 4));
  }
});

test("a fuse jumps unavailable letters, wraps from the furthest tap, and saves the period", () => {
  const seed = [true, false, true, true, false, true];
  for (const [from, expected] of [[-1, 0], [0, 2], [2, 3], [3, 0], [5, 0]]) {
    expect(nextFuseLetter(seed, from!)).toBe(expected!);
  }
  const available = [...seed];
  const sequence: number[] = [];
  let from = 2;
  for (;;) {
    const next = nextFuseLetter(available, from);
    if (next === -1) break;
    available[next] = false;
    sequence.push(next);
    from = next;
  }
  expect(sequence).toEqual([3, 0, 2, 5]);
});

test("direct ignition reserves the period until every other glyph is gone", () => {
  const gone = [false, false, false];
  expect(canLightDirectly(-1, gone)).toBe(false);
  expect(canLightDirectly(0, gone)).toBe(true);
  expect(canLightDirectly(1, gone)).toBe(true);
  expect(canLightDirectly(2, gone)).toBe(false);
  gone[1] = true;
  expect(canLightDirectly(1, gone)).toBe(false);
  expect(canLightDirectly(2, gone)).toBe(false);
  gone[0] = true;
  expect(canLightDirectly(2, gone)).toBe(true);
  gone[2] = true;
  expect(canLightDirectly(2, gone)).toBe(false);
});

test("the spark follows a short arc and rise eases out monotonically", () => {
  expect(sparkDuration(0)).toBe(60);
  expect(sparkDuration(405)).toBe(120);
  for (const [from, to] of [[{ x: 2, y: 15 }, { x: 240, y: 15 }], [{ x: 240, y: 90 }, { x: 2, y: 150 }]] as const) {
    expect(sparkPoint(from, to, 0)).toEqual(from);
    expect(sparkPoint(from, to, 1)).toEqual(to);
    for (let i = 1; i < 100; i++) {
      const t = i / 100;
      const point = sparkPoint(from, to, t);
      expect(point.y).toBeLessThan(from.y + (to.y - from.y) * t);
      expect((point.x - sparkPoint(from, to, t - 0.01).x) * Math.sign(to.x - from.x)).toBeGreaterThan(0);
      expect(riseProgress(t + 0.01) - riseProgress(t)).toBeGreaterThan(0);
      expect(riseProgress(1 - t) - riseProgress(1 - t + 0.01)).toBeLessThan(0);
    }
  }
  expect(riseProgress(-1)).toBe(0);
  expect(riseProgress(2)).toBe(1);
});
