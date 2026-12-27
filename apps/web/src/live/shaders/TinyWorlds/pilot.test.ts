import { expect, test } from "bun:test";
import { pick, pilot, project } from "./pilot";
import { openingView } from "./scene";
import { openWorld, worlds as catalog } from "./worlds";
import { town } from "./town";
import { vehicles } from "./traffic";

const worlds = await Promise.all(catalog.map(openWorld));

test("tap targets follow the models after orbit, pan and zoom", () => {
  for (const zoom of [1, 2.35]) {
    const view = { ...openingView(town), yaw: 1.3, tilt: 0.74, x: 2, y: -3, zoom };
    for (const [i, vehicle] of vehicles.entries()) {
      const point = vehicle.pose(2);
      if (i < 2) point.altitude += 0.57;
      const p = project(town, view, point);
      expect(pick(town, view, 2, p.x, p.y, 0.5)).toBe(i);
    }
    expect(pick(town, view, 2, 0, 0, 0.5)).toBe(-1);
  }
});

test("bike braking, acceleration and lane steering change the view independently", () => {
  const slow = pilot(vehicles[0]!, 0, 0);
  const fast = pilot(vehicles[0]!, 0, 0);
  slow.take();
  fast.take();
  for (let i = 0; i < 90; i++) {
    slow.advance(1 / 60, false, 0, -1);
    fast.advance(1 / 60, false, 1, 1);
  }
  expect(fast.eye[0]! - slow.eye[0]!).toBeGreaterThan(8);
  expect(fast.eye[2]! - slow.eye[2]!).toBeGreaterThan(1);
});

test("a held bike rolls only under throttle or boost and stays wherever it stops", () => {
  const bike = pilot(vehicles[0]!, 0, 0);
  bike.take();
  for (let i = 0; i < 300; i++) bike.advance(1 / 60, false);
  expect(bike.instruments.kmh).toBe(0);
  const [x, , z] = bike.eye;
  for (let i = 0; i < 120; i++) bike.advance(1 / 60, false, 0.5, 0);
  expect(bike.eye[0]).toBe(x!);
  expect(bike.eye[2]).toBe(z!);
  for (let i = 0; i < 60; i++) bike.advance(1 / 60, false, 0, 0, true);
  expect(bike.instruments.kmh).toBeGreaterThan(100);
});

test("a held plane flies straight and level at the speed it is set to, banking clear of the tower", () => {
  const body = vehicles[2]!;
  const plane = pilot(body, 2, 0);
  plane.take();
  const height = plane.eye[1];
  for (let i = 0; i < 1200; i++) {
    plane.advance(1 / 30, false, Math.sin(i * 0.014), 0);
    const [x, y, z] = plane.eye;
    expect(y).toBe(height!);
    expect(Math.hypot(x!, z!)).toBeWithin(8.99, 30.01);
    const m = plane.basis;
    for (let j = 0; j < 9; j += 3) expect(Math.hypot(m[j]!, m[j + 1]!, m[j + 2]!)).toBeCloseTo(1, 5);
    expect(m[0]! * m[6]! + m[1]! * m[7]! + m[2]! * m[8]!).toBeCloseTo(0, 5);
  }
  const cruise = body.pilot!.cruise * 7.2;
  expect(plane.instruments.kmh).toBeCloseTo(cruise, 1);
  for (let i = 0; i < 60; i++) plane.advance(1 / 60, false, 0, 1);
  for (let i = 0; i < 120; i++) plane.advance(1 / 60, false);
  expect(plane.instruments.kmh).toBeGreaterThan(cruise * 1.5);
  for (let i = 0; i < 180; i++) plane.advance(1 / 60, false, 0, -1);
  for (let i = 0; i < 120; i++) plane.advance(1 / 60, false);
  expect(plane.instruments.kmh).toBeCloseTo(cruise / 2, 1);
  // Once it has turned into the sightline it was taken with, nothing turns it short of the airspace's edge.
  const straight = pilot(body, 2, 0);
  straight.take();
  for (let i = 0; i < 80; i++) straight.advance(1 / 60, false);
  const heading = straight.instruments.heading;
  for (let i = 0; i < 60; i++) straight.advance(1 / 60, false);
  expect(straight.instruments.heading).toBeCloseTo(heading, 3);
  expect(Math.hypot(straight.eye[0]!, straight.eye[2]!)).toBeGreaterThan(13);
});

test("world interactions stay aligned during orbit, zoom and sunset", () => {
  for (const scene of worlds) {
    const action = scene.action;
    if (!action) continue;
    const [x, altitude, z] = action.target;
    for (const zoom of [1, 2.35]) {
      const view = { ...openingView(scene), yaw: -1.75, tilt: 0.56, x: 2.2, y: -1.73, zoom };
      const p = project(scene, view, { x, altitude, z });
      expect(pick(scene, view, 0, p.x, p.y, 0.5)).toBe("action");
      expect(pick(scene, view, 0, -50, 42, 0.5)).toBe(-1);
      if (action.backdrop)
        for (const t of [0, 0.5, 1]) {
          const [u, v, r] = action.backdrop(t);
          expect(pick(scene, view, 0, (u + 0.92 * r - view.x) * zoom, (v - view.y) * zoom, 0.5, t)).toBe("action");
        }
    }
  }
});

test("speed reads ground motion and the brake overrides boost", () => {
  for (const i of [0, 1]) {
    const body = vehicles[i]!;
    const ride = pilot(body, i, 0);
    const gauge = ride.instruments;
    expect(gauge.kmh).toBeCloseTo(body.pilot!.cruise * 7.2);
    ride.take();
    for (let j = 0; j < 55; j++) {
      const x = gauge.x,
        z = gauge.z,
        y = ride.eye[1]!;
      ride.advance(1 / 60, false, 0.43, 1, true);
      expect(gauge.kmh).toBeCloseTo(Math.hypot(gauge.x - x, gauge.z - z, ride.eye[1]! - y) * 60 * 7.2, 3);
    }
    expect(gauge.kmh).toBeGreaterThan(106);
    for (let j = 0; j < 110; j++) ride.advance(1 / 60, false, 0.1, -1, true);
    expect(gauge.kmh).toBe(0);
    expect(gauge.boost).toBeLessThan(0.001);
  }
});

test("lap timing starts at the entry point and accounts for crossing between frames", () => {
  for (const i of [0, 1]) {
    const body = vehicles[i]!;
    const ride = pilot(body, i, 34.55);
    const seconds = body.pilot!.period;
    const frames = Math.ceil(seconds * 60);
    for (let j = 0; j < frames - 1; j++) ride.advance(1 / 60, false);
    expect(ride.instruments.lap).toBe(1);
    ride.advance(1 / 60, false);
    expect(ride.instruments.lap).toBe(2);
    expect(ride.instruments.elapsed).toBeCloseTo(frames / 60 - seconds, 6);
  }
});

test("flight instruments share the camera pose and unsubscribe on exit", () => {
  const plane = pilot(vehicles[2]!, 2, 0);
  plane.take();
  let calls = 0;
  const remove = plane.observe(() => calls++);
  expect(calls).toBe(1);
  for (let j = 0; j < 100; j++) {
    plane.advance(1 / 60, false, 0.62, 0.81, true);
    const { heading, metres } = plane.instruments;
    expect(metres).toBeCloseTo((plane.eye[1]! - 0.24) * 2, 4);
    expect(heading).toBeWithin(0, 360);
    expect(Math.sin((heading * Math.PI) / 180) * Math.cos(plane.instruments.pitch)).toBeCloseTo(plane.basis[6]!, 5);
  }
  remove();
  plane.advance(1 / 30, true);
  expect(plane.instruments.bank).toBe(0);
  expect(calls).toBe(101);
});

test("all three vehicles leave their line while driven and rejoin it from either direction without snapping", () => {
  for (const [index, body] of vehicles.entries()) {
    const { phaseAt } = body.pilot!;
    let excursion = 0;
    for (let attempt = 0; attempt < 16; attempt++) {
      const start = attempt * 1.23;
      const d = pilot(body, index, start);
      const steer = attempt % 2 === 0 ? 1 : -1;
      d.take();
      for (let i = 0; i < 90; i++) d.advance(1 / 60, false, steer, 0.56, attempt % 3 === 0);
      d.letGo();
      let prev = d.sample(start + 1.5);
      const route = body.pose(phaseAt(prev.x, prev.z));
      excursion = Math.max(excursion, Math.hypot(prev.x - route.x, prev.z - route.z));
      let maxTurn = 0,
        maxStep = 0;
      for (let i = 1; i <= 360; i++) {
        d.advance(1 / 60, false);
        const p = d.sample(start + 1.5 + i / 60);
        const yaw = p.heading - prev.heading;
        maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))));
        maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.z - prev.z, p.altitude - prev.altitude));
        prev = p;
      }
      expect(maxTurn).toBeLessThan(0.16);
      expect(maxStep).toBeLessThan(0.4);
      const phase = phaseAt(prev.x, prev.z);
      const next = body.pose(phase + 0.5);
      for (let i = 0; i < 30; i++) d.advance(1 / 60, false);
      const end = d.sample(start + 8);
      expect(end.x).toBeCloseTo(next.x, 5);
      expect(end.z).toBeCloseTo(next.z, 5);
      expect(end.altitude).toBeCloseTo(next.altitude, 5);
    }
    expect(excursion).toBeGreaterThan(2.5);
  }
});

test("the trail remembers manual turns and picking follows the returning vehicle", () => {
  const view = openingView(town);
  for (const [index, body] of vehicles.entries()) {
    const d = pilot(body, index, 0);
    d.take();
    for (let i = 0; i < 120; i++) d.advance(1 / 120, false, -0.86, 0.65, true);
    d.letGo();
    const turn = d.sample(1);
    for (let i = 0; i < 180; i++) d.advance(1 / 120, false);
    const recorded = d.sample(1);
    expect(recorded.x).toBeCloseTo(turn.x, 5);
    expect(recorded.z).toBeCloseTo(turn.z, 5);
    expect(recorded.altitude).toBeCloseTo(turn.altitude, 5);
    const current = d.sample(2.5);
    const point = project(town, view, { ...current, altitude: current.altitude + (index === 2 ? 0 : 0.57) });
    expect(pick(town, view, 2.5, point.x, point.y, 0.5, 0, new Map([[index, d]]))).toBe(index);
  }
});

test("looking turns every ride the way it is dragged, and only the plane climbs", () => {
  for (const [index, body] of vehicles.entries()) {
    for (const right of [-1, 1]) {
      const [ride, straight] = [pilot(body, index, 0), pilot(body, index, 0)];
      for (const each of [ride, straight]) {
        each.take();
        // Long enough for a bike to stop.
        for (let i = 0; i < 300; i++) each.advance(1 / 60, false);
      }
      ride.aim(ride.target.yaw - right * 0.7, ride.target.pitch + 0.4);
      for (const each of [ride, straight]) for (let i = 0; i < 20; i++) each.advance(1 / 60, false);
      // Against a twin left alone, so the edge of the airspace turns both alike.
      const forward = ride.basis.subarray(6, 9);
      const side = straight.basis.subarray(0, 3);
      expect((forward[0]! * side[0]! + forward[2]! * side[2]!) * right).toBeGreaterThan(0.3);
      const climbed = ride.eye[1]! - straight.eye[1]!;
      if (body.pilot.kind === "plane") expect(climbed).toBeGreaterThan(0.2);
      else expect([...ride.eye]).toEqual([...straight.eye]);
    }
  }
});

test("a plane levels off inside its airspace however long it climbs or dives", () => {
  const body = vehicles[2]!;
  const [low, high] = body.pilot.altitudes!;
  for (const lift of [-2, 2]) {
    const plane = pilot(body, 2, 0);
    plane.take();
    plane.aim(plane.target.yaw, lift);
    for (let i = 0; i < 1800; i++) plane.advance(1 / 60, false, 0, 1, true);
    expect(plane.eye[1]! - body.pilot.height).toBeWithin(low - 0.001, high + 0.001);
    expect(Math.abs(plane.eye[1]! - body.pilot.height - (lift > 0 ? high : low))).toBeLessThan(0.1);
  }
});

test("a ride asked to turn in a frame with no length reports that it still has to", () => {
  for (const [index, body] of vehicles.entries()) {
    const ride = pilot(body, index, 0);
    ride.take();
    for (let i = 0; i < 300; i++) ride.advance(1 / 60, true);
    const { heading } = ride.instruments;
    ride.aim(ride.target.yaw - 0.5, ride.target.pitch);
    expect(ride.advance(0, true)).toBe(true);
    ride.advance(1 / 60, true);
    expect(Math.abs(ride.instruments.heading - heading)).toBeGreaterThan(10);
  }
});
