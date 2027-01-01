import { expect, test } from "bun:test";
import { aerodyne, circuit, lean } from "./aerodyne";
import { Cable, fall, gravity, rigging, Rooftops, terminal } from "./downpour";
import { Mesh } from "./mesh";
import { nightshift } from "./nightshift";
import { shoe } from "./pedestrians";

const set = new Mesh(nightshift.triangles!);
nightshift.build(set);
const roofs = new Rooftops(set.vertices());

test("raindrops fall as fast as Gunn and Kinzer measured", () => {
  for (const [millimetres, speed] of [[1, 4.03], [2, 6.49], [3, 8.06], [5, 9.09]] as const)
    expect(Math.abs(terminal(millimetres) / speed - 1)).toBeLessThan(0.04);
});

test("every drop falls at its own steady speed and stops at the surface under it", () => {
  const sight = { yaw: 0 };
  const heights = new Set<number>();
  for (let i = 0; i < 400; i++) {
    let last = fall(i, 20, roofs, sight);
    for (let t = 20.01; t < 23; t += 0.01) {
      const now = fall(i, t, roofs, sight);
      if (now.x === last.x && now.z === last.z) {
        expect(last.y - now.y).toBeCloseTo(0.01 * now.speed, 6);
        // It lands on the frame its height meets the roof, awning or road below.
        expect(now.landed >= 0).toBe(now.y <= now.ground + 1e-9);
        if (now.landed >= 0) heights.add(Math.round(now.ground * 10) / 10);
      }
      last = now;
    }
  }
  // Road, pavement and both main roofs all get wet.
  for (const height of [0, 0.1, 8, 12.8]) expect([...heights].some(h => Math.abs(h - height) < 0.16)).toBe(true);
});

test("a cable swings without stretching, and the same way at any frame rate", () => {
  const build = () => [new Cable([0, 5, 0], [6, 5, 0], 1.05, [3, 7, 11])];
  const wash = { x: 3, y: 7, z: 0.4, speed: 16 };
  const shape = (hz: number) => {
    const step = rigging(build);
    let cable!: Cable;
    for (let frame = 0; frame <= hz * 20; frame++) [cable] = step(frame / hz, wash) as [Cable];
    return cable;
  };
  const a = shape(30), b = shape(60);
  const rest = (6 * 1.05) / a.links;
  let lowest = 5;
  for (let i = 0; i < a.links; i++) {
    const p = a.point(i), q = a.point(i + 1), r = b.point(i);
    expect(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])).toBeLessThan(rest * 1.05);
    for (let k = 0; k < 3; k++) expect(Math.abs(p[k]! - r[k]!)).toBeLessThan(0.03);
    lowest = Math.min(lowest, p[1]);
  }
  expect(lowest).toBeLessThan(4.6);
  expect(a.point(0)).toEqual([0, 5, 0]);
  expect(a.point(a.links)).toEqual([6, 5, 0]);
});

test("the taxi banks into its turn just enough, and clears every roof on the way round", () => {
  const dt = 0.001;
  for (let t = 0; t < 9; t += 0.05) {
    const [a, b, c] = [circuit(t - dt), circuit(t), circuit(t + dt)];
    const pull = Math.hypot(a.x - 2 * b.x + c.x, a.z - 2 * b.z + c.z) / dt ** 2;
    expect(Math.tan(Math.abs(b.bank)) * gravity).toBeCloseTo(pull, 2);
    for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) expect(b.altitude).toBeGreaterThan(roofs.at(b.x + dx, b.z + dz) + 0.25);
  }
  expect(lean(0, 5)).toBe(0);
});

test("a pilot is kept above everything on the block", () => {
  const { floor } = aerodyne.pilot.airspace;
  for (let x = -11.4; x < 11.5; x += 0.3) for (let z = -10.4; z < 10.5; z += 0.3) {
    const top = roofs.at(x, z);
    // Poles, wires and signs over the street are thin enough to fly between.
    if (z > 1 || (x > -0.6 && x < 2.6) || x > 10.2 || top < 3.3) continue;
    expect(floor(x, z), `over ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeGreaterThan(top + 0.3);
  }
});

test("a walker's shoe stays where it was put down until it lifts", () => {
  for (const side of [0, 1]) {
    let planted: number | undefined;
    for (let travel = 0; travel < 2; travel += 0.01) {
      const { forward, lift } = shoe(travel, side), at = travel + forward;
      if (lift > 0) planted = undefined;
      else if (planted === undefined) planted = at;
      else expect(at).toBeCloseTo(planted, 6);
    }
  }
});
