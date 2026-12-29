import { expect, test } from "bun:test";
import type { Vector } from "@/live/shaders/MeasuredBoxes/view";
import { BALL, createBlob, HALF, SPIKES, type Blob } from "./blob";

const FRAME = 1 / 60;
const RIGHT: Vector = [1, 0.35, 0.3];
const LEFT: Vector = [-1, 0.35, 0.3];

function dice(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function run(blob: Blob, seconds: number, each?: () => void) {
  for (let time = 0; time < seconds; time += FRAME) {
    blob.advance(FRAME);
    each?.();
  }
}

const round = (radius: number) => (4 / 3) * Math.PI * radius ** 3;

/** All the liquid there is, added up from the surface as drawn, without the magnet inside it. */
function liquid(blob: Blob) {
  const looks = 3000;
  let sum = 0;
  for (let i = 0; i < looks; i++) {
    const y = 1 - (2 * i + 1) / looks;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    const flat = Math.sqrt(1 - y * y);
    sum += round(blob.surfaceAt([Math.cos(turn) * flat, y, Math.sin(turn) * flat])) / looks;
  }
  return sum + blob.drops.reduce((all, drop) => all + round(drop.radius), 0) - (blob.magnet.state === "held" ? round(BALL) : 0);
}

const heights = (blob: Blob) => blob.spikes.map((_, i) => blob.heightAt(i));

test("it is smooth until the magnet comes, stands in spikes all round while it is there, and is smooth again after", () => {
  const blob = createBlob(dice(4));
  run(blob, 1);
  expect(Math.max(...heights(blob))).toBeLessThan(0.02);
  blob.draw([0, 0, 0], RIGHT);
  run(blob, 3);
  expect(blob.magnet.state).toBe("held");
  expect(Math.min(...heights(blob))).toBeGreaterThan(0.3);
  blob.release(LEFT);
  run(blob, 3);
  expect(blob.magnet.state).toBe("away");
  expect(Math.max(...heights(blob))).toBeLessThan(0.02);
});

test("the side the magnet comes from stands first", () => {
  const blob = createBlob(dice(4));
  blob.draw(blob.place, RIGHT);
  let [near, far] = [Infinity, Infinity];
  let time = 0;
  run(blob, 3, () => {
    time += FRAME;
    blob.spikes.forEach(({ way }, i) => {
      if (blob.heightAt(i) < 0.15) return;
      if (way[0] > 0.7) near = Math.min(near, time);
      if (way[0] < -0.7) far = Math.min(far, time);
    });
  });
  expect(near).toBeLessThan(far);
  expect(far).toBeFinite();
});

test("standing spikes keep an even distance from each other", () => {
  const blob = createBlob(dice(4));
  blob.draw([0, 0, 0], RIGHT);
  run(blob, 6);
  const nearest = blob.spikes.map(({ way }, i) => Math.min(...blob.spikes.filter((_, j) => j !== i).map(other => Math.hypot(way[0] - other.way[0], way[1] - other.way[1], way[2] - other.way[2]))));
  const mean = nearest.reduce((sum, apart) => sum + apart, 0) / SPIKES;
  expect(Math.min(...nearest)).toBeGreaterThan(mean * 0.75);
  expect(Math.max(...nearest)).toBeLessThan(mean * 1.3);
});

test("no liquid is lost or made, however often the magnet comes and goes, and it all stays in the box", () => {
  const blob = createBlob(dice(4));
  const first = liquid(blob);
  for (let i = 0; i < 6; i++) {
    blob.draw([(i % 3) - 1, ((i * 2) % 3) - 1, 0.4], RIGHT);
    run(blob, 2.5);
    expect(liquid(blob) / first).toBeWithin(0.95, 1.05);
    blob.release(LEFT);
    run(blob, 5, () => {
      for (const drop of blob.drops) expect(Math.max(...drop.place.map(Math.abs)) + drop.radius).toBeLessThan(HALF);
      expect(Math.max(...blob.place.map(Math.abs)) + blob.size).toBeLessThan(HALF);
    });
    expect(liquid(blob) / first).toBeWithin(0.95, 1.05);
  }
});

test("left alone, it stops shaking and comes to rest round", () => {
  const blob = createBlob(dice(4));
  blob.draw([0, 0, 0], RIGHT);
  run(blob, 2.5);
  blob.release(LEFT);
  run(blob, 1);
  const swell = () => Math.hypot(...blob.egg, ...blob.pear);
  const early = swell();
  run(blob, 25);
  expect(early).toBeGreaterThan(0.05);
  expect(swell()).toBeLessThan(early * 0.1);
});

test("sent off before it arrives it takes no liquid with it, and called back it turns round where it is", () => {
  const blob = createBlob(dice(4));
  blob.draw([0, 0, 0], RIGHT);
  run(blob, 0.1);
  expect(blob.magnet.state).toBe("coming");
  const drops = blob.drops.length;
  blob.release(LEFT);
  run(blob, 0.1);
  expect(blob.drops.length).toBeLessThanOrEqual(drops);
  const before = [...blob.magnet.place];
  blob.draw([0, 0, 0], RIGHT);
  blob.advance(FRAME);
  expect(Math.hypot(...blob.magnet.place.map((part, axis) => part - before[axis]!))).toBeLessThan(0.3);
  run(blob, 3);
  expect(blob.magnet.state).toBe("held");
});

test("the magnet comes from nothing and goes to nothing, a little at a time, even when it is turned back on its way", () => {
  for (const turnedAfter of [0.1, 0.3, 0.6, 0.9, 1.2]) {
    const blob = createBlob(dice(4));
    let [size, whole] = [blob.girth, 0];
    const watch = () => {
      expect(Math.abs(blob.girth - size)).toBeLessThan(BALL * 0.15);
      size = blob.girth;
      if (size > BALL * 0.9) whole += FRAME;
    };
    expect(size).toBe(0);
    blob.draw(blob.place, RIGHT);
    run(blob, 0.1, watch);
    expect(size).toBeGreaterThan(BALL * 0.2);
    for (let time = 0; time < 3 && blob.magnet.state === "coming"; time += FRAME) run(blob, FRAME, watch);
    expect(blob.magnet.state).toBe("held");
    expect(whole).toBeGreaterThan(0.3);
    blob.release(LEFT);
    run(blob, turnedAfter, watch);
    blob.draw(blob.place, RIGHT);
    run(blob, 2, watch);
    expect(size).toBe(BALL);
    blob.release(LEFT);
    run(blob, 2, watch);
    expect(size).toBe(0);
  }
});
