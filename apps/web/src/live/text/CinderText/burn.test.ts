import { expect, test } from "bun:test";
import { burnDuration, burnNoise, burnRamp, CHAR_DISTANCE, charProgress, FLICKER_CELLS, GONE_DISTANCE, heatFlicker, hotPhase, makeBurnField, packBurnTimes, rampOffset, rimFlicker, risingDistance } from "./burn";

test("the hot edge cools through amber into char in both themes", () => {
  for (const dark of [false, true]) {
    const ramp = burnRamp(dark, false);
    const sample = (phase: number) => Array.from(ramp.slice(rampOffset(phase), rampOffset(phase) + 3));
    expect(sample(-3)).toEqual(dark ? [236, 228, 214] : [33, 27, 22]);
    expect(sample(-0.125).every(channel => channel > 200)).toBe(true);
    expect(sample(1)[1]).toBeGreaterThan(sample(3)[1]!);
    expect(sample(3)[0]).toBeGreaterThan(sample(7)[0]!);
    for (const direction of [1, -1]) {
      for (let i = 0; i < 160; i++) {
        const a = sample(direction === 1 ? -2 + i / 10 : 14 - i / 10);
        const b = sample(direction === 1 ? -2 + (i + 1) / 10 : 14 - (i + 1) / 10);
        expect(Math.max(...a.map((value, channel) => Math.abs(value - b[channel]!)))).toBeLessThan(34);
      }
    }
    const still = burnRamp(dark, true);
    const edge = rampOffset(0.75);
    expect(still[edge]).toBeLessThan(250);
    expect(still[edge]! - still[edge + 1]!).toBeGreaterThan(50);
  }
});

test("seeded fractal noise stays continuous and fields travel out from the requested origin", () => {
  let changed = 0;
  for (const direction of [1, -1]) {
    for (let i = -100; i <= 100; i++) {
      const x = i * direction / 25;
      const n = burnNoise(x, 1.3, 117);
      expect(n).toBe(burnNoise(x, 1.3, 117));
      expect(Math.abs(n - burnNoise(x + 0.002 * direction, 1.3, 117))).toBeLessThan(0.02);
      if (Math.abs(n - burnNoise(x, 1.3, 911)) > 0.03) changed++;
    }
  }
  expect(changed).toBeGreaterThan(150);
  const width = 71;
  const height = 53;
  const pixels = Uint32Array.from({ length: width * height }, (_, i) => i);
  for (const x of [0, 1]) {
    const { times, goneAt, speed, handoff } = makeBurnField(width, height, pixels, { x, y: 1 }, 480, 117);
    expect(times[(height - 1) * width + x * (width - 1)]).toBe(0);
    expect(times[(1 - x) * (width - 1)]).toBeGreaterThan(300);
    const consumed = goneAt.filter(expiry => expiry <= handoff).length / pixels.length;
    expect(consumed).toBeGreaterThanOrEqual(0.85);
    expect(consumed).toBeLessThan(0.88);
    expect(Math.max(...times) + GONE_DISTANCE / speed).toBeCloseTo(480, 3);
  }
});

test("the narrowest marks finish before the largest letters", () => {
  for (const direction of [1, -1]) {
    for (let index = 0; index < 100; index++) {
      const area = direction === 1 ? index : 100 - index;
      const next = area + direction;
      expect((burnDuration(next, 100) - burnDuration(area, 100)) * direction).toBeGreaterThan(0);
    }
  }
  expect(burnDuration(0, 100)).toBe(380);
  expect(burnDuration(100, 100)).toBe(520);
});

test("heat flickers locally without changing the extent of the hot rim", () => {
  const offsets = new Float32Array(64);
  const nearby = new Float32Array(64);
  for (const direction of [1, -1]) {
    for (let index = 0; index < 120; index++) {
      const t = direction * index;
      heatFlicker(offsets, t, 887);
      heatFlicker(nearby, t + direction, 887);
      expect(Math.max(...offsets) - Math.min(...offsets)).toBeGreaterThan(1.6);
      expect(Math.max(...offsets.map((offset, cell) => Math.abs(offset - nearby[cell]!)))).toBeLessThan(0.13);
      expect(hotPhase(-4, offsets[3]!)).toBe(-4);
      expect(hotPhase(CHAR_DISTANCE, offsets[3]!)).toBe(CHAR_DISTANCE);
      expect(Math.abs(hotPhase(0.8, offsets[3]!) - 0.8)).toBeLessThanOrEqual(1.45);
    }
  }
});

test("the GPU texture preserves the CPU's per-pixel ignition and crumble times", () => {
  const width = 5;
  const height = 4;
  const pixels = new Uint32Array([1, 6, 11, 12, 17, 18]);
  const field = makeBurnField(width, height, pixels, { x: 0.3, y: 1 }, 520, 321);
  const alpha = Uint8Array.from({ length: width * height }, (_, i) => 51 + i * 7);
  const packed = packBurnTimes(width, height, pixels, alpha, field);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const index = pixels.indexOf(pixel);
    const expiry = packed[4 * pixel + 1]!;
    const arrival = packed[4 * pixel]!;
    expect(arrival).toBe(index < 0 ? 0 : field.times[index]!);
    expect(expiry).toBe(index < 0 ? 0 : field.goneAt[index]!);
    expect(packed[4 * pixel + 2]).toBeCloseTo(index < 0 ? 0 : alpha[pixel]! / 255);
    if (index < 0) continue;
    const charStart = arrival + CHAR_DISTANCE / field.speed;
    const at = (fraction: number) => charProgress(charStart + fraction * (expiry - charStart), arrival, expiry, field.speed);
    expect(at(-0.2)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(0.25)).toBeCloseTo(0.25);
    expect(at(0.75)).toBeCloseTo(0.75);
    expect(at(1)).toBe(1);
    expect(at(1.2)).toBe(1);
  }
});

test("the same elapsed heat reaches farther upward than sideways or downward", () => {
  for (const direction of [1, -1]) {
    for (let index = 1; index <= 90; index++) {
      const distance = direction === 1 ? index : 91 - index;
      expect(risingDistance(0, -distance)).toBeLessThan(risingDistance(distance, 0));
      expect(risingDistance(distance, 0)).toBeLessThan(risingDistance(0, distance));
      expect(risingDistance(distance, 0)).toBe(risingDistance(-distance, 0));
    }
  }
});

test("the hottest band flickers continuously across its noise grid", () => {
  const heat = new Float32Array(FLICKER_CELLS);
  heatFlicker(heat, 140, 887);
  const initial = rimFlicker(heat, 1.5, 3.5);
  for (let i = 0; i < 20; i++) {
    const x = i / 0.18;
    const y = i / 0.24;
    expect(Math.abs(rimFlicker(heat, x - 0.001, 3.5) - rimFlicker(heat, x + 0.001, 3.5))).toBeLessThan(0.001);
    expect(Math.abs(rimFlicker(heat, 1.5, y - 0.001) - rimFlicker(heat, 1.5, y + 0.001))).toBeLessThan(0.001);
  }
  expect(Math.abs(initial - rimFlicker(heat, 8.5, 3.5))).toBeGreaterThan(0.05);
  heatFlicker(heat, 220, 887);
  expect(Math.abs(initial - rimFlicker(heat, 1.5, 3.5))).toBeGreaterThan(0.05);
});
