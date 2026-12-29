import { expect, test } from "bun:test";
import { driverKeys } from "./driverKeys";
import { batterySize, controls, isDial, motorLimit, raceCar, type RaceCar } from "./raceCar";
import { wheelMesh, wheelPose, wheelTargets } from "./raceWheel";
import { lapLength, station } from "./silverstone";

const ratios = [0, 13.5, 10.5, 8.36, 7.24, 6.3, 5.5, 4.81, 4.5];
const make = () => raceCar(gear => ratios[gear]!, 0.355);
function run(car: RaceCar, seconds: number, each?: () => void) {
  for (let t = 0; t < seconds; t += 1 / 60) {
    car.step(1 / 60);
    each?.();
  }
}
function stop(car: RaceCar) {
  car.set({ throttle: 0, brake: 1 });
  run(car, 6);
}

test("motor power follows the 2026 limits", () => {
  expect(motorLimit(200, false)).toBe(350);
  expect(motorLimit(320, false)).toBe(200);
  expect(motorLimit(345, false)).toBe(0);
  expect(motorLimit(337, true)).toBe(350);
  expect(motorLimit(355, true)).toBe(0);
});

test("the autopilot laps without running the battery flat or over", () => {
  const car = make();
  const laps: number[] = [];
  let low = batterySize,
    top = 0,
    lap = car.state.lapNumber;
  run(car, 330, () => {
    const { battery, speed, lastLap, lapNumber, stalled } = car.state;
    expect(stalled).toBe(false);
    low = Math.min(low, battery);
    top = Math.max(top, speed * 3.6);
    if (lapNumber !== lap) laps.push(lastLap);
    lap = lapNumber;
  });
  expect(laps.length).toBeGreaterThan(2);
  expect(Math.max(...laps.slice(1)) - Math.min(...laps.slice(1))).toBeLessThan(1);
  expect(low).toBeGreaterThan(0.2);
  expect(top).toBeGreaterThan(290);
  expect(top).toBeLessThan(360);
});

test("straight mode opens the wings and braking shuts them", () => {
  const car = make();
  car.set({ throttle: 1 });
  car.press("straightLeft");
  run(car, 1);
  expect(car.state.flap).toBe(100);
  car.set({ brake: 0.5 });
  run(car, 1);
  expect(car.state.straight).toBe(false);
  expect(car.state.flap).toBe(0);
});

test("the pit limiter holds 80 km/h", () => {
  const car = make();
  stop(car);
  car.press("limiter");
  car.set({ throttle: 1, brake: 0 });
  car.press("up");
  run(car, 12);
  expect(car.state.speed * 3.6).toBeCloseTo(80, -1);
});

test("a stop with anti-stall off stalls the engine and neutral restarts it", () => {
  const car = make();
  car.press("anti");
  stop(car);
  expect(car.state.stalled).toBe(true);
  car.press("neutral");
  run(car, 1);
  expect(car.state.stalled).toBe(false);
  expect(car.state.gear).toBe(0);
  expect(car.state.rpm).toBeGreaterThan(3000);
});

test("launch arms at rest and goes on the clutch", () => {
  const car = make();
  car.press("launch");
  expect(car.state.launch).toBe(false);
  stop(car);
  car.press("launch");
  run(car, 1);
  expect(car.state.speed).toBe(0);
  expect(car.state.rpm).toBeGreaterThan(9000);
  car.press("clutchRight");
  run(car, 3);
  expect(car.state.speed * 3.6).toBeGreaterThan(80);
});

test("dials stay on their numbers and plus and minus follow the last one", () => {
  const car = make();
  for (const control of controls) {
    if (!("max" in control)) continue;
    car.turn(control.id, 99);
    expect(car.state.dials[control.id]).toBe(control.max);
    car.press("minus");
    expect(car.state.dials[control.id]).toBe(control.max - 1);
    car.turn(control.id, -9);
    expect(car.state.dials[control.id]).toBe(control.min);
  }
});

test("every control tells the screen, and cancel clears the modes", () => {
  const car = make();
  for (const { id } of controls) {
    const before = car.presses();
    car.press(id);
    expect(car.presses()).toBeGreaterThan(before);
  }
  car.press("cancel");
  const { boost, recharge, limiter, radio, launch, straight } = car.state;
  expect([boost, recharge, limiter, radio, launch, straight]).not.toContain(true);
});

test("the wheel waits while a control is held", () => {
  const car = make();
  car.set({ steer: 0.5 });
  car.grip(true);
  car.set({ auto: true });
  run(car, 2);
  expect(car.state.wheel).toBe(0.5);
  car.grip(false);
  run(car, 2);
  expect(Math.abs(car.state.wheel - car.state.steer)).toBeLessThan(0.1);
});

test("steering moves the car across the fixed circuit and slows it on the runoff", () => {
  const car = make();
  const road = { ...station(120) };
  expect(car.state.offset).toBe(0);
  car.set({ steer: 1, throttle: 1 });
  run(car, 0.5);
  expect(car.state.offset).toBeGreaterThan(1);
  const speed = car.state.speed;
  run(car, 2.5);
  expect(car.state.offset).toBe(9);
  expect(car.state.speed).toBeLessThan(speed);
  expect(station(120)).toEqual(road);
  car.set({ auto: true });
  run(car, 2);
  expect(Math.abs(car.state.offset)).toBeLessThan(1);
});

test("a stopped car holds its heading while the wheel turns", () => {
  const car = make();
  car.set({ brake: 1 });
  run(car, 10);
  expect(car.state.speed).toBe(0);
  const { heading } = car.state;
  car.set({ steer: 1 });
  run(car, 1);
  expect(car.state.heading).toBeCloseTo(heading, 6);
});

test("a key still held when the driver's keys attach again drives on, and a held shift key shifts once", () => {
  const page = new EventTarget();
  const root = new EventTarget() as HTMLElement;
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: page, configurable: true });
  try {
    const key = (type: string, key: string, repeat = false) =>
      (type === "keydown" ? root : page).dispatchEvent(Object.assign(new Event(type), { key, repeat }));
    const car = make();
    const detach = driverKeys(root, car);
    key("keydown", "w");
    expect(car.state.throttle).toBe(1);
    detach();
    expect(car.state.throttle).toBe(0);

    const detachAgain = driverKeys(root, car);
    key("keydown", "w", true);
    expect(car.state.throttle).toBe(1);
    key("keyup", "w");
    expect(car.state.throttle).toBe(0);

    car.set({ auto: true });
    key("keydown", "w", true);
    expect(car.state.auto).toBe(true);

    const { gear } = car.state;
    key("keydown", "e");
    key("keydown", "e", true);
    expect(car.state.gear).toBe(gear + 1);
    detachAgain();
  } finally {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("Silverstone closes at the line and keyboards release to centre", () => {
  expect(station(lapLength)).toEqual(station(0));
  expect(station(440).bend).toBeGreaterThan(0);
  expect(station(1060).bend).toBeLessThan(0);
  const car = make();
  car.keys(-1);
  run(car, 0.4);
  expect(car.state.steer).toBeLessThan(-0.4);
  expect(car.state.offset).toBeLessThan(-1);
  car.keys(0);
  run(car, 1);
  expect(Math.abs(car.state.steer)).toBeLessThan(0.01);
});

test("taking the wheel releases the autopilot’s pedals without clearing manual inputs", () => {
  const car = make();
  run(car, 1);
  expect(car.state.throttle).toBeGreaterThan(0.9);
  car.keys(1);
  expect(car.state.throttle).toBe(0);
  car.set({ throttle: 0.65 });
  car.keys(-1);
  expect(car.state.throttle).toBe(0.65);
  car.set({ auto: true });
  run(car, 1);
  car.set({ brake: 1 });
  expect(car.state.throttle).toBe(0);
  expect(car.state.brake).toBe(1);
});

test("the wheel mesh is sound and each control moves with its own joint", () => {
  const { vertices, indices } = wheelMesh(10);
  expect(vertices.every(Number.isFinite)).toBe(true);
  expect(Math.max(...indices.subarray(0, 60000))).toBeLessThan(vertices.length / 10);
  const joints = new Set<number>();
  for (let i = 9; i < vertices.length; i += 10) joints.add(-1 - vertices[i]!);
  expect([...joints].sort((a, b) => a - b)).toEqual(Array.from({ length: controls.length + 1 }, (_, i) => i));
});

test("the back of the wheel faces the driver once it is turned round", () => {
  const facing = (turned: number, id: string) => {
    const { joints, base } = wheelPose(make(), turned);
    expect(joints).toHaveLength(16 * (controls.length + 1));
    return wheelTargets(base)[controls.findIndex(c => c.id === id)]!.facing![0]! > 0;
  };
  expect(facing(0, "boost")).toBe(true);
  expect(facing(0, "straightLeft")).toBe(false);
  expect(facing(1, "boost")).toBe(false);
  expect(facing(1, "straightLeft")).toBe(true);
  expect(controls.filter(c => isDial(c.id))).toHaveLength(9);
});

test("the car counts as touched from the first change until it is reset", () => {
  const car = make();
  run(car, 1);
  expect(car.state.touched).toBe(false);
  car.press("boost");
  expect(car.state.touched).toBe(true);
  car.reset();
  expect(car.state.touched).toBe(false);
  expect(car.state.boost).toBe(false);
  car.set({ throttle: 0.5 });
  expect([car.state.touched, car.state.auto]).toEqual([true, false]);
});
