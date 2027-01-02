import { expect, test } from "bun:test";
import { sit, type Controls } from "./drive";
import { flyline } from "./flyline";
import { parts, steering, stuff } from "./interior";
import { Mesh, STRIDE } from "./mesh";
import { occupied } from "./metropolis";

const idle: Controls = { side: 0, forward: 0, lift: 0, fast: false, glance: 0, watching: false };
const start = () => sit(flyline.pilot, 0);
function run(car: ReturnType<typeof sit>, seconds: number, controls: Partial<Controls>, reduced = false) {
  let moving = false, fastest = 0;
  for (let i = 0; i < seconds * 60; i++) {
    moving = car.advance(1 / 60, reduced, { ...idle, ...controls });
    fastest = Math.max(fastest, car.instruments.kmh);
  }
  return { moving, fastest };
}

test("the throttle takes the car to its cruise, boost takes it further, and letting go brings it back to a hover", () => {
  const car = start();
  const cruising = run(car, 5, { forward: 1, lift: 0.4 }).fastest;
  expect(cruising).toBeGreaterThan(150);
  expect(cruising).toBeLessThan(flyline.pilot.cruise * 7.2 * 1.2);
  expect(run(start(), 5, { forward: 1, lift: 0.4, fast: true }).fastest).toBeGreaterThan(cruising * 1.3);
  expect(run(car, 30, {}).moving).toBe(false);
  expect(car.instruments.kmh).toBe(0);
  expect(car.instruments.swing).toEqual([0, 0]);
});

test("the wheel turns the nose the way it is turned, and the car leans and swings with it", () => {
  for (const side of [1, -1]) {
    const car = start(), before = car.instruments.heading;
    run(car, 0.8, { forward: 1, side });
    expect(Math.sign(((car.instruments.heading - before + 540) % 360) - 180)).toBe(side);
    expect(Math.sign(car.instruments.steer)).toBe(side);
    expect(Math.abs(car.instruments.bank)).toBeGreaterThan(0.02);
    expect(Math.abs(car.instruments.swing[0]!)).toBeGreaterThan(0.02);
  }
});

test("looking about does not steer", () => {
  const car = start(), before = car.instruments.heading;
  car.aim(1.2, 0.2);
  run(car, 2, { watching: true });
  expect(car.instruments.heading).toBeCloseTo(before, 6);
});

test("a view turned with a mouse stays where it was left, and one turned by a finger comes back to the road", () => {
  for (const returns of [false, true]) {
    const car = start();
    car.aim(1.2, 0.2);
    run(car, 2, { watching: true, returns });
    expect(car.target.yaw).toBeCloseTo(1.2, 6);
    run(car, 3, { returns });
    expect(car.target.yaw).toBeCloseTo(returns ? 0 : 1.2, 2);
  }
});

test("a view that is on its way back keeps the card drawing until it gets there, even at a standstill with motion reduced", () => {
  const car = start();
  car.aim(1.2, 0.2);
  let frames = 0;
  while (car.advance(1 / 60, true, { ...idle, returns: true }) && frames < 600) frames++;
  expect(frames).toBeLessThan(600);
  expect(car.target).toEqual({ yaw: 0, pitch: 0 });
});

test("the car never ends up inside a tower, however it is driven", () => {
  const car = start();
  let seed = 7;
  const roll = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let leg = 0; leg < 160; leg++) {
    const controls = { forward: roll() < 0.85 ? 1 : -1, side: Math.round(roll() * 2 - 1), lift: Math.round(roll() * 2 - 1), fast: roll() < 0.5 };
    for (let i = 0; i < 30; i++) {
      car.advance(1 / 60, false, { ...idle, ...controls });
      expect([...car.eye, ...car.basis].every(Number.isFinite)).toBe(true);
      expect(occupied(car.eye[0]!, car.eye[1]!, car.eye[2]!, 0)).toBe(false);
    }
  }
});

test("with reduced motion it stays level, and nothing sways, hums or swings", () => {
  const car = start();
  run(car, 2, { forward: 1, side: 1, fast: true }, true);
  expect(car.instruments.bank).toBe(0);
  expect(car.instruments.swing).toEqual([0, 0]);
  expect(car.running).toBe(0);
  const still = Array.from(car.head);
  run(car, 1, { forward: 1, side: -1 }, true);
  expect(Array.from(car.head)).toEqual(still);
});

test("the steering wheel answers to a finger on it, and nothing else does", () => {
  const car = start();
  expect(car.reaches(0, -0.45)).toBe(true);
  expect(car.reaches(0.9, 0.3)).toBe(false);
  expect(car.reaches(0, 0.3)).toBe(false);
});

test("every corner of the cabin is a real place made of a known material", () => {
  const mesh = new Mesh(20000), known = new Set<number>(Object.values(stuff));
  for (const part of [...parts, steering]) part(mesh);
  const vertices = mesh.vertices();
  expect(vertices.every(Number.isFinite)).toBe(true);
  for (let i = 0; i < vertices.length; i += STRIDE) {
    if (!known.has(Math.floor(vertices[i + 6]! / 4 + 0.5))) throw new Error(`Vertex ${i / STRIDE} is made of nothing known.`);
    if (Math.hypot(vertices[i]!, vertices[i + 1]!, vertices[i + 2]!) > 3) throw new Error(`Vertex ${i / STRIDE} is far from the car.`);
  }
});
