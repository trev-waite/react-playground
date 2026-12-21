import { expect, test } from "bun:test";
import { rotationExcess, vortexSurface, wingPair } from "@/live/kit/vortexSurface";
import * as original from "./ideas/RearAero/source";
import * as ink from "./ideas/InkAero/source";

function complete<T>(job: Generator<void, T>) {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

test("Q distinguishes rotation from shear and pure strain", () => {
  expect(rotationExcess(0, 0, 0, 0, 0, -3, 0, 3, 0)).toBe(9);
  expect(rotationExcess(0, 0, 0, 0, 0, 3, 0, 0, 0) === 0).toBe(true);
  expect(rotationExcess(2, 0, 0, 0, -2, 0, 0, 0, 0)).toBe(-4);
  const shear = complete(vortexSurface([{
    origin: [0, 0, 0], step: [.13, .21, .12], counts: [12, 11, 13],
    sample: (_x, y) => ({ axial: 1 + 2 * y, vertical: 0, transverse: 0 }),
  }], 1));
  expect(shear.indices).toHaveLength(0);
});

test("a finite-core vortex is recovered with correct radius, handedness and material velocity", () => {
  for (const sign of [-1, 1]) {
    const { vertices: v, indices } = complete(vortexSurface([{
      origin: [0, -.2, -.2], step: [.04, .01, .01], counts: [20, 41, 41],
      sample: (_x, y, z) => {
        const spin = sign * 4 / (1 + (y * y + z * z) / .01);
        return { axial: .7, vertical: -spin * z, transverse: spin * y };
      },
    }], 1));
    expect(indices.length).toBeGreaterThan(0);
    let points = 0, paths = 0;
    for (let i = 0; i < v.length; i += 10) {
      const y = v[i + 1]!, z = v[i + 2]!;
      expect(Math.sign(v[i + 6]!)).toBe(sign);
      if (v[i + 7] === 0) {
        // For vθ=4r/(1+r²/a²), Q=16(1-r²/a²)/(1+r²/a²)³.
        const r2 = (y * y + z * z) / .01;
        expect(Math.abs(16 * (1 - r2) / (1 + r2) ** 3 - 1)).toBeLessThan(.12);
        points++;
      } else {
        expect(v[i + 3]).toBe(.7);
        expect(y * v[i + 4]! + z * v[i + 5]!).toBeCloseTo(0, 9);
        paths++;
      }
    }
    expect(points).toBeGreaterThan(0);
    expect(paths).toBeGreaterThan(0);
  }
});

test("F1 vortex snapshots match across designs, clear the fences and respond to the rear flap", () => {
  const wheels = complete(original.wheelVortices());
  expect(complete(ink.wheelVortices())).toEqual(wheels);
  const spin = new Set<number>();
  for (let i = 0; i < wheels.vertices.length; i += 10) {
    const x = wheels.vertices[i]!;
    expect(x < -2.75 || (x > .355 && x <= .75)).toBe(true);
    spin.add(Math.sign(wheels.vertices[i + 6]!));
  }
  expect(spin.has(1) && spin.has(-1)).toBe(true);
  for (const [ride, speed] of [[18, 60], [45, 240], [95, 340]] as const) {
    const sizes = [0, 100].map(opening => {
      const setup = { ride, speed, opening };
      const wake = complete(original.vortexGeometry(setup));
      expect(complete(ink.vortexGeometry(setup))).toEqual(wake);
      expect(wake.vertices.every(Number.isFinite)).toBe(true);
      expect(wake.indices.every(n => n >= 0 && 10 * n < wake.vertices.length)).toBe(true);
      for (let i = 0; i < wake.vertices.length; i += 10) {
        const x = wake.vertices[i]!;
        if (x < 0) expect(x).toBeLessThanOrEqual(-3.4 - .3525);
      }
      return wake.indices.length;
    });
    expect(sizes[0]!).toBeGreaterThan(sizes[1]!);
  }
});

test("opening either flap weakens its own core without erasing its trailing flow", () => {
  for (const [ride, speed] of [[18, 60], [45, 240], [95, 340]] as const) {
    function peaks(opening: number, frontOpening: number) {
      const { vertices: v } = complete(original.vortexGeometry({ ride, speed, opening, frontOpening }));
      let front = 0, rear = 0;
      for (let i = 0; i < v.length; i += 10) {
        if (!v[i + 7]) continue;
        const x = v[i]!, spin = v[i + 6]!;
        if (x < 0) {
          expect(x).toBeLessThan(-3.4 - .3525);
          expect(v[i + 2]!).toBeGreaterThan(.65);
          front = Math.max(front, spin);
        }
        if (x > 3 && v[i + 9]! > .1) rear = Math.max(rear, spin);
      }
      return { front, rear };
    }
    const closed = peaks(0, 0), frontOpen = peaks(0, 100), rearOpen = peaks(100, 0);
    expect(frontOpen.front).toBeGreaterThan(0);
    expect(frontOpen.front).toBeLessThan(closed.front);
    expect(frontOpen.rear).toBe(closed.rear);
    expect(rearOpen.rear).toBeGreaterThan(0);
    expect(rearOpen.rear).toBeLessThan(closed.rear);
    expect(rearOpen.front).toBe(closed.front);
  }
});

test("the rolling wing pair preserves load impulse and does not penetrate the road", () => {
  const impulse = .36, span = 1.19, radius = .069, growth = .0065, roll = .7;
  const pair = wingPair(0, .88, span, impulse, radius, growth, roll);
  for (const x of [0, .5, 2, 6]) {
    const z = span / 2 * (Math.PI / 4 + (1 - Math.PI / 4) * Math.exp(-x / roll));
    const h = pair.centerAt(x);
    const denominator = radius ** 2 + growth * x + z ** 2;
    const upwash = pair.sample(x, h, 0).vertical;
    // Invert the two real and two image kernels at the mid-plane.
    const recovered = 2 * Math.PI * upwash / (1 / denominator - 1 / (denominator + 4 * h * h));
    expect(recovered).toBeCloseTo(impulse, 10);
    expect(pair.sample(x, 0, z).vertical).toBe(0);
  }
});
