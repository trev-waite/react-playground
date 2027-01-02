import { describe, expect, test } from "bun:test";
import { person, type Walkway } from "./person";
import { flight } from "./skiff";
import { openWorld, worlds as catalog } from "./worlds";

const worlds = await Promise.all(catalog.map(openWorld));

describe("First-person exploration", () => {
  for (const world of worlds) {
    test(`${world.name} opens on walkable ground and supports movement without camera bob`, () => {
      const path = world.walk!;
      const p = person(path);
      const [x, z] = path.start;
      for (let i = 0; i < 30; i++) p.advance(1 / 60, true, 0, 1);
      const [u, y, v] = p.eye;
      expect(Math.hypot(u! - x, v! - z)).toBeGreaterThan(0.5);
      expect(y!).toBeCloseTo(path.floor(u!, v!)! + path.height, 4);
      p.aim(20, 10);
      p.advance(1 / 60, true);
      expect(p.basis.every(Number.isFinite)).toBe(true);
      for (let i = 0; i < 9; i += 3) expect(Math.hypot(...p.basis.subarray(i, i + 3))).toBeCloseTo(1, 6);
      expect(p.advance(1 / 60, true)).toBe(false);
    });
  }

  const corridor: Walkway = {
    start: [0, 0],
    toward: [0, 1, 1],
    height: 1,
    speed: 4,
    floor(x, z) {
      if (x > 0.75 && x < 0.83) return;
      return z > 3 ? 1 : 0;
    },
  };
  test("a long frame cannot jump a thin wall, and a diagonal approach slides along it", () => {
    const p = person(corridor);
    for (let i = 0; i < 20; i++) p.advance(0.25, true, -1, 1, true);
    expect(p.eye[0]!).toBeGreaterThan(0.5);
    expect(p.eye[0]!).toBeLessThan(0.75);
    expect(p.eye[2]!).toBeGreaterThan(2.7);
    expect(p.eye[2]!).toBeLessThan(3);
    for (let i = 0; i < 12; i++) p.advance(1 / 60, false, 1, -1);
    for (let i = 0; i < 90; i++) p.advance(1 / 60, false);
    expect(p.advance(1 / 60, false)).toBe(false);
    expect(p.eye[1]).toBe(1);
  });

  for (const [name, x, z, a, b] of [
    ["Meridian", 14.9, 12, 14.9, -12],
    ["The Reach", -2, -3.5, 10, -3.5],
    ["Halftone", -7, 8.1, 6, 8.1],
    ["Survey", -2.74, 4.05, -2.74, -2.8],
    ["Solstice", -4.7, 0, -4.7, 8.85],
    ["Noël Cay", 3.1, 4.25, 3.1, .81],
    ["Nightshift", 1, 9.2, 1, -9],
  ] as const) {
    test(`${name} has a continuous route from (${x},${z}) to (${a},${b})`, () => {
      const walk = worlds.find(scene => scene.name === name)!.walk!;
      const p = person({ ...walk, start: [x, z], toward: [a, 1, b] });
      const remaining = () => Math.hypot(p.eye[0]! - a, p.eye[2]! - b);
      for (let i = 0; i < 500 && remaining() > 0.12; i++) p.advance(1 / 30, true, 0, 1);
      expect(remaining()).toBeLessThanOrEqual(0.12);
      expect(p.eye[1]!).toBeCloseTo(walk.floor(p.eye[0]!, p.eye[2]!)! + walk.height, 4);
    });
  }
  test("Noël Cay has four exposed treads from the beach to the deck", () => {
    const { floor } = worlds.find(scene => scene.name === "Noël Cay")!.walk!;
    for (const x of [2.3, 3.1, 3.9]) {
      let previous = floor(x, 3.13)!;
      for (const z of [2.905, 2.52, 2.135, 1.75, 1.5]) {
        const step = floor(x, z)!;
        expect(step - previous).toBeGreaterThan(0.07);
        expect(step - previous).toBeLessThan(0.16);
        previous = step;
      }
    }
  });

  test("the porch rails on Noël Cay stop a walker before the deck edge", () => {
    const walk = worlds.find(scene => scene.name === "Noël Cay")!.walk!;
    for (const x of [1.6, 4.6]) {
      const p = person({ ...walk, start: [x, 0.8], toward: [x, 1, 3] });
      for (let i = 0; i < 60; i++) p.advance(1 / 60, true, 0, 1);
      expect(p.eye[2]!).toBeGreaterThan(1);
      expect(p.eye[2]!).toBeLessThan(1.09);
    }
  });

  test("a walker on Noël Cay goes round the picnic table, never through it", () => {
    const walk = worlds.find(scene => scene.name === "Noël Cay")!.walk!;
    for (const [x, z] of [[-5.3, 4.1], [-7.2, 2.5], [-3.2, 2.4]] as const) {
      const p = person({ ...walk, start: [x, z], toward: [-5.3, 1, 2] });
      for (let i = 0; i < 120; i++) {
        p.advance(1 / 60, true, 0, 1);
        expect(Math.hypot(p.eye[0]! + 5.3, p.eye[2]! - 2)).toBeGreaterThan(0.9);
      }
    }
  });

  test("the survey flight returns to its landing pose", () => {
    const a = flight(0, 0),
      b = flight(9, 1);
    expect(flight(4, 0.5).altitude!).toBeGreaterThan(7);
    expect(b.altitude!).toBeCloseTo(a.altitude!, 6);
    expect(b.x).toBeCloseTo(a.x, 6);
    expect(b.z).toBeCloseTo(a.z, 6);
    expect(Math.cos(b.heading - a.heading)).toBeCloseTo(1, 6);
  });
});
