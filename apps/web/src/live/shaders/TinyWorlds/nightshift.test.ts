import { expect, test } from "bun:test";
import { aerodyne, circuit, lean, parked } from "./aerodyne";
import { avenue, crossings, curb } from "./avenue";
import { coupe } from "./coupe";
import { Cable, fall, gravity, rigging, Rooftops, terminal } from "./downpour";
import { beams, cruise, flyline } from "./flyline";
import { hover } from "./hover";
import { Mesh, STRIDE } from "./mesh";
import { beacons, beds, bridge, expressway, metropolis, occupied, posts, pylons, streetlamps } from "./metropolis";
import { bay03, bay07, block, nightshift } from "./nightshift";
import { pedestrians, shoe } from "./pedestrians";
import { type Shaft, traffic } from "./skyway";

const set = new Mesh(140000);
block(set, new Mesh(140000));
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

test("the coupe that cruises the avenue never jumps, banks as hard as it turns, and touches nothing on its way round", () => {
  const near: [number, number, number][] = [];
  for (const build of [block, metropolis]) {
    const scenery = new Mesh(250000);
    build(scenery, new Mesh(140000));
    const v = scenery.vertices();
    for (let i = 0; i < v.length; i += STRIDE) if (Math.abs(v[i]!) < 23 && v[i + 2]! > 2.5 && v[i + 2]! < 16 && v[i + 1]! > 0.6 && v[i + 1]! < 5.5) near.push([v[i]!, v[i + 1]!, v[i + 2]!]);
  }
  expect(near.length).toBeGreaterThan(1000);
  const dt = 0.05;
  let furthest = 0;
  for (let t = 0; t < 26; t += dt) {
    const [a, b, c] = [cruise(t - dt), cruise(t), cruise(t + dt)];
    expect(Math.hypot(c.x - b.x, c.z - b.z) / dt).toBeCloseTo(3.8, 1);
    expect(Math.cos(c.heading - b.heading)).toBeGreaterThan(0.99);
    expect(Math.sin(b.heading) * (c.x - a.x) + Math.cos(b.heading) * (c.z - a.z)).toBeGreaterThan(0.37);
    const pull = Math.hypot(a.x - 2 * b.x + c.x, a.z - 2 * b.z + c.z) / dt ** 2;
    expect(Math.tan(Math.abs(b.bank)) * gravity).toBeCloseTo(pull, 0);
    furthest = Math.max(furthest, Math.abs(b.x));
    expect(occupied(b.x, b.altitude + 0.3, b.z, 0.7), `${b.x.toFixed(1)}, ${b.z.toFixed(1)}`).toBe(false);
    const s = Math.sin(b.heading), k = Math.cos(b.heading);
    for (const [x, y, z] of near) {
      const ahead = (x - b.x) * s + (z - b.z) * k, side = (x - b.x) * k - (z - b.z) * s;
      if (Math.abs(ahead) < 1.3 && Math.abs(side) < 0.75) expect(y > b.altitude + 0.95 || y < b.altitude - 0.3, `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} at ${t.toFixed(1)} s`).toBe(true);
    }
  }
  expect(furthest).toBeGreaterThan(16);
  expect(occupied(...flyline.pilot.airspace.start, 1.5)).toBe(false);
});

test("no street lamp stands in a road, and the coupe's beams lean with it", () => {
  for (const [x, z] of streetlamps) {
    const along = [...crossings.x.map(at => Math.abs(x - at)), ...crossings.z.map(at => Math.abs(z - at))].filter(far => far < crossings.half - 0.2);
    expect(along, `${x}, ${z}`).toEqual([]);
    expect(z > avenue.near && z < avenue.far).toBe(false);
  }
  let steepest = 0;
  for (let t = 0; t < 26; t += 0.1) {
    const [left, right] = beams(t) as [Shaft, Shaft], { bank } = cruise(t);
    expect(Math.abs(left[0][1] - right[0][1])).toBeCloseTo(0.632 * Math.abs(Math.sin(bank)), 2);
    steepest = Math.max(steepest, Math.abs(bank));
  }
  expect(steepest).toBeGreaterThan(0.4);
});

test("a pilot can enter no building, but can fly the streets, under the bridge and through the gate", () => {
  for (let x = -11.4; x < 11.5; x += 0.3) for (let z = -9.4; z < 0; z += 0.3) {
    const top = roofs.at(x, z);
    // Poles, wires and the alley between the blocks are left open.
    if ((x > -0.6 && x < 2.6) || x > 10.2 || top < 3.3) continue;
    expect(occupied(x, top - 0.4, z, 1.5), `over ${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(true);
  }
  for (let x = -140; x < 140; x += 5) expect(occupied(x, 12, avenue.middle, 1.5), `avenue at ${x}`).toBe(false);
  for (let z = -140; z < 60; z += 5) expect(occupied(-30, 30, z, 1.5), `street at ${z}`).toBe(false);
  for (let z = 66; z < 140; z += 2) expect(occupied(50, 6, z, 1.5)).toBe(false);
  // The ship's hold, a crane's cab and the radar over her bridge.
  for (const [x, y, z] of [[66, 6, 62], [75.26, 13, 66.03], [46.4, 18, 53.5]] as const) expect(occupied(x, y, z, 1.5), `${x}, ${y}, ${z}`).toBe(true);
  expect(occupied(50, bridge.deck, bridge.z, 1.5)).toBe(true);
  for (let z = -90; z < -50; z += 2) expect(occupied(55, 76, z, 1.5)).toBe(false);
  expect(occupied(-52, 200, -70, 1.5)).toBe(true);
  const { start } = aerodyne.pilot.airspace;
  expect(occupied(...start, 1.5)).toBe(false);
});

test("a taxi flown flat out never ends up inside a tower", () => {
  const craft = hover(aerodyne.pilot, 0);
  let met = 0;
  for (let i = 0; i < 9000; i++) {
    craft.aim(Math.sin(i * 0.0009) * 9, Math.sin(i * 0.0031) * 0.5);
    craft.advance(1 / 60, false, 0, 1, true);
    const [x, y, z] = craft.eye as unknown as [number, number, number];
    expect(occupied(x, y, z, 1.45)).toBe(false);
    if (occupied(x, y, z, 2.2)) met++;
  }
  // It did fly into some, and slid along them.
  expect(met).toBeGreaterThan(20);
});

test("no lane of traffic runs through a building", () => {
  const lights = new Mesh(4800);
  for (let t = 0; t < 30; t += 0.25) {
    lights.clear();
    traffic(lights, t, { yaw: 0 });
    const v = lights.vertices();
    for (let i = 0; i < v.length; i += STRIDE * 6) {
      const [x, y, z] = [0, 1, 2].map(k => (v[i + k]! + v[i + STRIDE * 2 + k]!) / 2) as [number, number, number];
      // Warning lights are fixed to towers, and cars do cross the bridge and the road beyond it.
      if (beacons.some(([X, Y, Z]) => Math.hypot(x - X, y - Y, z - Z) < 0.1)) continue;
      if (Math.abs(y - bridge.deck - 0.5) < 0.5) continue;
      expect(occupied(x, y, z, 0), `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} at ${t} s`).toBe(false);
    }
  }
});

test("the road off the bridge bends smoothly and clears every building beside it", () => {
  const path = expressway();
  for (const side of [-3.6, 0, 3.6]) for (const [x, , z] of expressway(side)) expect(occupied(x, bridge.deck + 4, z, 0), `${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(false);
  for (let i = 2; i < path.length; i++) {
    const [a, b, c] = [path[i - 2]!, path[i - 1]!, path[i]!];
    const turned = Math.atan2(c[0] - b[0], c[2] - b[2]) - Math.atan2(b[0] - a[0], b[2] - a[2]);
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.01 && Math.hypot(c[0] - b[0], c[2] - b[2]) > 0.01) expect(Math.cos(turned)).toBeGreaterThan(0.97);
  }
  expect(occupied(-75, bridge.deck, 0, 0)).toBe(true);
});

test("parked cars stand inside their bay, and traffic on the avenue keeps inside a lane of real width", () => {
  const metres = 2, { near, bay, middle, far } = avenue;
  for (const [build, at] of [[coupe, bay07], [parked, bay03]] as const) {
    const car = new Mesh(140000);
    car.place(at.x, at.z, at.heading);
    build(car);
    const z = car.vertices().filter((_, i) => i % STRIDE === 2);
    expect(z.reduce((a, b) => Math.min(a, b))).toBeGreaterThan(near);
    expect(z.reduce((a, b) => Math.max(a, b))).toBeLessThan(bay);
  }
  for (const lane of [middle - bay, far - middle]) {
    expect(lane * metres).toBeGreaterThanOrEqual(2.75);
    expect(lane * metres).toBeLessThanOrEqual(3.6);
  }
  const lights = new Mesh(4800), half = 0.5, ways = new Set<boolean>();
  for (let t = 0; t < 30; t += 0.5) {
    lights.clear();
    traffic(lights, t, { yaw: 0 });
    const v = lights.vertices();
    for (let i = 0; i < v.length; i += STRIDE * 6) {
      const [x, y, z] = [0, 1, 2].map(k => (v[i + k]! + v[i + STRIDE * 2 + k]!) / 2) as [number, number, number];
      // At the junctions others drive across.
      if (Math.abs(y - 0.5) > 0.1 || z < near || z > far || crossings.x.some(at => Math.abs(x - at) < crossings.half)) continue;
      const left = z < middle;
      ways.add(left);
      expect(z - half).toBeGreaterThan(left ? bay : middle);
      expect(z + half).toBeLessThan(left ? middle : far);
    }
  }
  expect(ways.size).toBe(2);
});

test("nobody on foot walks through the parked car, a screen tower, a bollard, a hedge, a bench, a lamp post or the bus stop, and there is a way past each", () => {
  const { floor } = nightshift.walk!, feet = [...pylons.map(([x, z]) => [x, z, 2.6] as const), [6.55, 2.86, 0.45] as const, [-5.45, 2.86, 0.45] as const, [-7.4, 2.02, 0.08] as const, [7.8, 2.02, 0.08] as const, [-0.6, 7.9, 0.15] as const, [beds.x[4]!, 14.9, 0.3] as const, [beds.x[4]!, 14, 0.1] as const, [posts.x[20]!, posts.z[1], 0.05] as const, ...streetlamps.filter(([, z]) => z > -0.4 && z < 10).map(([x, z]) => [x, z, 0.05] as const)];
  for (const [x, z, r] of feet) {
    for (let a = 0; a < 6.28; a += 0.3) expect(floor(x + r * Math.cos(a), z + r * Math.sin(a)), `${x}, ${z}`).toBeUndefined();
    for (let at = x - 5; at <= x + 5; at += 0.25) expect(floor(at, avenue.middle), `road beside ${x}`).toBe(0);
  }
});

test("the busiest view of the city still fits the buffer it is drawn from", () => {
  const air = new Mesh(4800), { buffer } = air.vertices();
  for (const sight of [{ yaw: 0.62 }, { yaw: 0.62, close: true }, { yaw: 2, eye: [0, 40, 140], pixel: 0.001, close: true }])
    for (let t = 0; t < 12; t += 1.5) {
      air.clear();
      nightshift.mist!(air, t, 0, sight);
      expect(air.vertices().buffer).toBe(buffer);
    }
});

test("everyone out walking keeps to the pavement they are drawn on", () => {
  const { floor } = nightshift.walk!;
  for (const { pose } of pedestrians)
    for (let t = 0; t < 60; t += 0.1) {
      const { x, z } = pose(t, 0);
      expect(floor(x, z), `${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(curb);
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
