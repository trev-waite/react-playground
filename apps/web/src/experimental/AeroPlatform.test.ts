import { expect, test } from "bun:test";
import { axleLoads, settle, tyreLoads, wheelbase } from "@/live/kit/aeroPlatform";
import * as rear from "./ideas/RearAero/source";
import * as ink from "./ideas/InkAero/source";

type Design = typeof rear | typeof ink;
const run = (rest: number, speed: number, frontOpening = 0, opening = 0, design: Design = rear) =>
  settle(
    { ...design.platform, rest },
    (ride, frontRide) => design.operatingLoads({ ride, frontRide, speed, frontOpening, opening }),
    solution => solution.axles,
  );
const k = rear.platform.stiffness / 2;
const reach = (x: number) => -x / wheelbase;

test("axle loads balance forces and the pitching moment of drag", () => {
  expect(axleLoads([{ force: 1000, x: -wheelbase }], []).balance).toBeCloseTo(1, 12);
  expect(axleLoads([{ force: 1000, x: 0 }], []).balance).toBeCloseTo(0, 12);
  const overhang = axleLoads([{ force: 1000, x: -wheelbase - 1 }], []);
  expect(overhang.front).toBeGreaterThan(1000);
  expect(overhang.front + overhang.rear).toBeCloseTo(1000, 9);
  const pitched = axleLoads([{ force: 1000, x: -wheelbase / 2 }], [{ force: 340, height: 0.5 }]);
  expect(pitched.front).toBeCloseTo(500 - (340 * 0.5) / wheelbase, 9);
  expect(pitched.front + pitched.rear).toBeCloseTo(1000, 9);
});

test("each axle's springs carry its own aero load and the body stays a rigid line", () => {
  for (const speed of [60, 150, 240, 340])
    for (const rest of [55, 70, 95]) {
      const p = run(rest, speed);
      expect(p.plank).toBe(0);
      const { front, rear: back } = p.solution.axles;
      // Within the solver's 0.05% load-share tolerance.
      expect(Math.abs(rest - p.front - (1000 * front) / k)).toBeLessThan(0.05);
      expect(Math.abs(rest - p.rear - (1000 * back) / k)).toBeLessThan(0.05);
      const line = (x: number) => p.rear + (p.front - p.rear) * reach(x);
      expect(Math.abs(line(rear.platform.throat) - p.ride)).toBeLessThan(0.05);
      expect(Math.abs(line(rear.platform.wing) - p.wing)).toBeLessThan(0.05);
      expect(p.rake).toBeCloseTo((p.rear - p.front) / (1000 * wheelbase), 12);
      // The rear carries more load, so it settles further and the nose rises.
      if (speed >= 150) expect(p.wing).toBeGreaterThan(p.ride);
    }
});

test("ride falls with speed, barely moves at low speed and bottoms on the plank", () => {
  for (const rest of [55, 70, 95]) {
    let last = Infinity;
    for (const speed of [60, 120, 180, 240, 300, 340]) {
      const h = run(rest, speed).ride;
      expect(h).toBeLessThan(last);
      last = h;
    }
    expect(rest - run(rest, 60).ride).toBeLessThan(1.5);
    expect(rest - run(rest, 240).ride).toBeGreaterThan(8);
  }
  // On the plank the body pivots about the skid block, which sits at the
  // contact clearance, and the springs carry only what the plank does not.
  for (const [rest, speed] of [
    [rear.plankContact, 240],
    [30, 340],
    [22, 300],
  ] as const) {
    const p = run(rest, speed);
    const line = (x: number) => p.rear + (p.front - p.rear) * reach(x);
    expect(p.plank).toBeGreaterThan(0);
    expect(p.plankDrag).toBeGreaterThan(0);
    expect(Math.abs(line(-1.5) - rear.plankContact)).toBeLessThan(0.01);
    expect(Math.abs(line(rear.platform.throat) - p.ride)).toBeLessThan(1e-9);
    const { axles } = p.solution;
    const tyres = tyreLoads(axles, p.plank);
    expect(tyres.front + tyres.rear + p.plank).toBeCloseTo(axles.front + axles.rear, 6);
    expect(Math.abs(rest - p.front - (1000 * tyres.front) / k)).toBeLessThan(0.05);
    expect(Math.abs(rest - p.rear - (1000 * tyres.rear) / k)).toBeLessThan(0.05);
  }
});

test("the front wing reads its own clearance", () => {
  const level = rear.operatingLoads({ ride: 40, speed: 240, opening: 0 });
  const raised = rear.operatingLoads({ ride: 40, frontRide: 50, speed: 240, opening: 0 });
  expect(raised.floorLoad).toBe(level.floorLoad);
  expect(raised.wingLoad).toBe(level.wingLoad);
  expect(raised.frontLoad).not.toBe(level.frontLoad);
});

test("aero balance sits near the published ground-effect range and follows each flap", () => {
  const p = run(55, 240);
  const base = p.solution;
  expect(base.axles.balance).toBeGreaterThan(0.38);
  expect(base.axles.balance).toBeLessThan(0.46);
  // Ground-effect floors carry roughly half the downforce.
  expect(base.floorLoad / (base.down + base.frontLoad)).toBeGreaterThan(0.4);
  expect(base.axles.front + base.axles.rear).toBeCloseTo(base.down + base.frontLoad, 6);
  const attitude = { ride: p.ride, frontRide: p.wing, speed: 240 };
  const rearOpen = rear.operatingLoads({ ...attitude, frontOpening: 0, opening: 100 });
  const frontOpen = rear.operatingLoads({ ...attitude, frontOpening: 100, opening: 0 });
  expect(rearOpen.axles.balance).toBeGreaterThan(base.axles.balance);
  expect(frontOpen.axles.balance).toBeLessThan(base.axles.balance);
});

test("both designs settle to the same platform and axle loads", () => {
  for (const [rest, speed, frontOpening, opening] of [
    [55, 240, 0, 0],
    [30, 340, 100, 0],
    [70, 150, 40, 60],
  ] as const) {
    const a = run(rest, speed, frontOpening, opening);
    const b = run(rest, speed, frontOpening, opening, ink);
    expect(b.ride).toBe(a.ride);
    expect(b.wing).toBe(a.wing);
    expect(b.solution.axles).toEqual(a.solution.axles);
  }
});

test("outputs stay continuous as the skid block comes into contact", () => {
  for (const speed of [240, 340]) {
    let last: ReturnType<typeof run> | undefined;
    for (let rest = 18; rest <= 60; rest += 0.25) {
      const p = run(rest, speed);
      const line = (x: number) => p.rear + (p.front - p.rear) * reach(x);
      expect(line(-1.5)).toBeGreaterThanOrEqual(rear.plankContact - 0.01);
      if (last) {
        expect(Math.abs(p.ride - last.ride)).toBeLessThan(0.6);
        expect(Math.abs(p.wing - last.wing)).toBeLessThan(0.6);
        expect(Math.abs(p.plank - last.plank)).toBeLessThan(600);
        expect(Math.abs(p.solution.axles.balance - last.solution.axles.balance)).toBeLessThan(0.01);
      }
      last = p;
    }
  }
});
