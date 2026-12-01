import { expect, test } from "bun:test";
import { addFront, fuseFrameDelta, MAX_FRONTS, riseProgress, sparkDuration, sparkPoint, spreadTargets, type Front, type Spark } from "./fuse";

const makeFront = (index: number): Front => ({ index, start: 0, duration: 460, handoff: 385, origin: { x: 0, y: 1 } });

test("the fuse counts a long frame gap as at most 50 ms", () => {
  expect([-4, 0, 16.7, 33.4, 50, 2300].map(fuseFrameDelta)).toEqual([0, 0, 16.7, 33.4, 50, 50]);
});

test("the oldest fronts survive repeated ignition from either end", () => {
  for (const order of [[0, 1, 2, 3, 4, 5], [5, 4, 3, 2, 1, 0]]) {
    const fronts: Front[] = [];
    for (const index of order) {
      addFront(fronts, makeFront(index));
      addFront(fronts, makeFront(index));
    }
    expect(fronts.map(front => front.index)).toEqual(order.slice(0, MAX_FRONTS));
    const room = fronts.slice(1);
    addFront(room, makeFront(order[MAX_FRONTS]!));
    expect(room.map(front => front.index)).toEqual(order.slice(1, MAX_FRONTS + 1));
  }
});

test("fire spreads outward from a lit letter in both directions until it meets burnt ink or an edge", () => {
  const unlit = [true, true, true, true, true, true];
  const gone = unlit.map(() => false);
  const sparks: Spark[] = [];
  const burnt: number[][] = [];
  let wave = [3];
  unlit[3] = false;
  while (wave.length) {
    burnt.push(wave);
    const next = wave.flatMap(index => spreadTargets(index, unlit, gone, sparks));
    for (const to of next) unlit[to] = false;
    wave = next;
  }
  expect(burnt).toEqual([[3], [2, 4], [1, 5], [0]]);
});

test("a letter already reached by a spark, burnt, or past an edge takes no new spark", () => {
  const unlit = [false, true, true, false];
  const sparks: Spark[] = [{ from: 3, to: 2, start: 0, duration: 60 }];
  const none = [false, false, false, false];
  expect(spreadTargets(1, unlit, none, sparks)).toEqual([]);
  expect(spreadTargets(0, unlit, none, [])).toEqual([1]);
  expect(spreadTargets(3, unlit, none, [])).toEqual([2]);
});

test("fire carries past letters already removed, such as those taken away under reduced motion", () => {
  const gone = [false, true, true, false, false];
  const unlit = [false, false, false, true, true];
  expect(spreadTargets(0, unlit, gone, [])).toEqual([3]);
  expect(spreadTargets(3, [true, false, false, false, true], gone, [])).toEqual([0, 4]);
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
