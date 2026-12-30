import { expect, test } from "bun:test";
import { createFlock, DRAWN, MINDED, STEP, type Flock } from "./flock";
import { HALF } from "./shaders";

function dice(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const run = (flock: Flock, seconds: number) => {
  for (let time = 0; time < seconds; time += STEP) flock.advance(STEP);
};
/** Where a bird was when it last looked about, which is what it chose its neighbours from. */
const placeOf = (flock: Flock, bird: number) => flock.drawn.subarray(bird * DRAWN, bird * DRAWN + 3);
const between = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const reach = (flock: Flock) => {
  const { center } = flock;
  return Math.sqrt(Array.from({ length: flock.count }, (_, i) => between(placeOf(flock, i), center) ** 2).reduce((sum, far) => sum + far, 0) / flock.count);
};

test("each bird minds exactly its nearest seven, whatever the flock has been through", () => {
  const flock = createFlock(500, HALF, dice(5));
  for (const seconds of [STEP, 3, 1.5]) {
    run(flock, seconds);
    for (let bird = 0; bird < flock.count; bird += 7) {
      const far = Array.from({ length: flock.count }, (_, other) => (other === bird ? Infinity : between(placeOf(flock, other), placeOf(flock, bird)))).toSorted((a, b) => a - b);
      const minded = flock.neighboursOf(bird).map(other => between(placeOf(flock, other), placeOf(flock, bird)));
      expect(new Set(flock.neighboursOf(bird)).size).toBe(MINDED);
      minded.toSorted((a, b) => a - b).forEach((distance, i) => expect(distance).toBeCloseTo(far[i]!, 4));
    }
    flock.stoop(...flock.center, [1, 0]);
  }
});

test("an alarm passes from bird to bird, to many the falcon never came near", () => {
  const flock = createFlock(1500, HALF, dice(6));
  run(flock, 5);
  expect(flock.alarmed).toBe(0);
  flock.stoop(...flock.center, [1, 0]);
  const near = new Set<number>();
  const rolled = new Set<number>();
  for (let time = 0; time < 4; time += STEP) {
    flock.advance(STEP);
    const { falcon } = flock;
    for (let bird = 0; bird < flock.count; bird++) {
      const [roll, own] = flock.drawn.subarray(bird * DRAWN + 9, (bird + 1) * DRAWN) as unknown as [number, number];
      if (falcon && between(placeOf(flock, bird), [falcon.x, falcon.y, falcon.z]) < 27) near.add(own);
      if (Math.abs(roll) > 1.15) rolled.add(own);
    }
  }
  expect([...rolled].filter(own => !near.has(own)).length).toBeGreaterThan(300);
  expect(rolled.size).toBeGreaterThan(flock.count * 0.7);
});

test("the falcon goes among the birds and is gone, and the flock splits, then closes as if it had not come", () => {
  const flock = createFlock(1200, HALF, dice(7));
  // The same flock left alone, since one spreads and gathers by itself too.
  const calm = createFlock(1200, HALF, dice(7));
  run(flock, 6);
  run(calm, 6);
  flock.stoop(90, 90, 90, [0, 1]);
  let nearest = Infinity;
  let split = 0;
  for (let time = 0; time < 5; time += STEP) {
    flock.advance(STEP);
    calm.advance(STEP);
    const { falcon } = flock;
    if (falcon) for (let bird = 0; bird < flock.count; bird++) nearest = Math.min(nearest, between(placeOf(flock, bird), [falcon.x, falcon.y, falcon.z]));
    split = Math.max(split, reach(flock) / reach(calm));
  }
  expect(nearest).toBeLessThan(6);
  expect(split).toBeGreaterThan(1.15);
  run(flock, 11);
  run(calm, 11);
  expect(flock.falcon).toBeNull();
  expect(reach(flock) / reach(calm)).toBeLessThan(1.15);
  for (let bird = 0; bird < flock.count; bird++) expect(Math.max(...Array.from(placeOf(flock, bird), Math.abs))).toBeLessThan(100);
});

test("the falcon comes from nothing outside the box and goes to nothing outside it, and turns for a second tap without a jump", () => {
  for (const again of [0.2, 0.8, 1.6, 2.4, 3.6, 4.6]) {
    const flock = createFlock(300, HALF, dice(8));
    run(flock, 5);
    flock.stoop(...flock.center, [1, 0]);
    let size = flock.falconShown;
    let last = { ...flock.falcon! };
    expect(size).toBe(0);
    for (let time = 0; time < 14; time += STEP) {
      if (Math.abs(time - again) < STEP / 2) flock.stoop(...flock.center, [1, 0]);
      flock.advance(STEP);
      expect(Math.abs(flock.falconShown - size)).toBeLessThan(0.16);
      size = flock.falconShown;
      const { falcon } = flock;
      if (!falcon) break;
      const speeds = Math.hypot(falcon.vx, falcon.vy, falcon.vz) * Math.hypot(last.vx, last.vy, last.vz);
      expect((falcon.vx * last.vx + falcon.vy * last.vy + falcon.vz * last.vz) / speeds).toBeGreaterThan(Math.cos(0.15));
      if (size === 1) expect(Math.abs(falcon.roll - last.roll)).toBeLessThan(0.5);
      last = { ...falcon };
    }
    expect(flock.falcon).toBeNull();
  }
});

test("resident flight keeps the same clock, samples targets and leaves the CPU birds alone", () => {
  const flock = createFlock(100, HALF, dice(12));
  const before = flock.drawn.slice();
  const sample = new Float32Array(32);
  sample.set([10, 2, 4], 0);
  sample.set([-2, 6, 8], 16);
  flock.sight(sample);
  sample.fill(0);
  expect(flock.center).toEqual([4, 4, 6]);
  flock.stoop(...flock.center, [1, 0]);
  const sent: Float32Array[] = [];
  flock.advance(STEP * 2.5, weather => sent.push(weather));
  expect(sent).toHaveLength(2);
  expect(sent[1]![3]! - sent[0]![3]!).toBeCloseTo(STEP, 4);
  expect(sent[1]![1]).toBeLessThan(sent[0]![1]!);
  expect(flock.share).toBeCloseTo(0.5);
  expect(flock.drawn).toEqual(before);
  flock.sight(null);
  flock.advance(STEP);
  expect(flock.drawn).not.toEqual(before);
});
