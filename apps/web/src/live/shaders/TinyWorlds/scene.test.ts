import { person } from "./person";
import { describe, expect, test } from "bun:test";
import { packGeometry, sortByFamily, sortByPlace, STATIC_BYTES, worth } from "./geometry";
import { Mesh, STRIDE } from "./mesh";
import { PLINTH, SKY_PANEL } from "./horizon";
import { openWorld, worlds as catalog } from "./worlds";
import { solstice } from "./solstice";
import { halftone } from "./halftone";
import { actionClock, framing, openingView, viewScale, type Camera, type Diorama } from "./scene";
import { route, town } from "./town";
import { flight, ride, trails, vehicles } from "./traffic";

const worlds = await Promise.all(catalog.map(openWorld));

test("triangles are sorted by the program that shades them, and keep their order within it", () => {
  const m = new Mesh(12), families = [{ materials: [4, 9] }, { materials: [2] }];
  const drawn = [2, 0, 9, 2, 7, 4, 0];
  for (const [i, material] of drawn.entries()) {
    m.material = material;
    m.face(0xffffff, [i, 0, 0], [i, 1, 0], [i, 0, 1]);
  }
  const v = m.vertices(), before = v.slice();
  expect(sortByFamily(v)).toEqual([21]);
  expect(v).toEqual(before);
  expect(sortByFamily(v, families)).toEqual([9, 6, 6]);
  expect(Array.from({ length: 7 }, (_, i) => v[i * 3 * STRIDE])).toEqual([1, 4, 6, 2, 5, 0, 3]);
  expect(v.filter((_, i) => i % STRIDE === 6).every((code, i) => Math.round(code / 4) === drawn[v[Math.floor(i / 3) * 3 * STRIDE]!])).toBe(true);
});

test("a patch of the set keeps every triangle, the largest first, and can be cut off at a size", () => {
  const m = new Mesh(8), sizes = [0.02, 3, 0.3];
  for (const size of sizes) m.face(0xffffff, [1, 0, 1], [1 + size, 0, 1], [1, 0, 1 + size]);
  m.face(0xffffff, [40, 0, 1], [41, 0, 1], [40, 0, 2]);
  const v = m.vertices(), patches = sortByPlace(v, [12], 20), [here, far] = patches;
  expect(patches.map(({ first, size }) => [first, size])).toEqual([[0, 9], [9, 3]]);
  expect([0, 1, 2].map(i => v[(i * 3 + 1) * STRIDE]! - 1).map(size => +size.toFixed(3))).toEqual([3, 0.3, 0.02]);
  expect([0, 0.1, 1].map(least => worth(here!, least))).toEqual([9, 6, 3]);
  expect(far!.low).toEqual([40, 0, 1]);
  // A sliver goes by its width: this one is long, but too thin to see.
  m.clear();
  m.face(0xffffff, [0, 0, 0], [5, 0, 0], [5, 0, 0.001]);
  expect(worth(sortByPlace(m.vertices(), [3], 20)[0]!, 0.1)).toBe(0);
});

describe("Diorama", () => {
  for (const scene of worlds) {
    test(`${scene.name} has finite, repeatable geometry and reuses its animation buffer`, () => {
      const mesh = new Mesh(scene.triangles ?? 25000);
      const buffer = mesh.vertices().buffer;
      scene.build(mesh);
      const world = mesh.vertices().slice();
      if (scene.art?.reflection) {
        let mirrorVertices = 0;
        for (let i = 0; i < world.length; i += STRIDE) {
          if (Math.round(world[i + 6]! / 4) !== 2) continue;
          expect(world[i + 1]).toBe(0);
          mirrorVertices++;
        }
        expect(mirrorVertices).toBeGreaterThanOrEqual(3);
      }
      mesh.place(0, 0);
      mesh.material = 0;
      scene.glass?.(mesh);
      for (const body of scene.bodies ?? []) {
        mesh.place(0, 0);
        body.build(mesh);
      }
      for (const add of [scene.walk?.beyond, scene.closeup?.build, scene.closeup?.details, scene.closeup?.live, scene.closeup?.haze]) {
        mesh.place(0, 0);
        mesh.material = 0;
        add?.(mesh);
      }
      expect(mesh.vertices().every(Number.isFinite)).toBe(true);
      expect(mesh.vertices().buffer).toBe(buffer);
      const original = mesh.vertices().slice();
      const { bytes, indices } = packGeometry(mesh.vertices());
      expect(indices.length).toBe(original.length / STRIDE);
      expect(bytes.byteLength + indices.byteLength).toBeLessThan(original.byteLength);
      const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      let error = 0;
      const exact = indices.every((element, i) => {
        const a = (element * STATIC_BYTES) / 4,
          b = i * STRIDE;
        const gain = 2 - bytes[a * 4 + 15]! / 255;
        for (let k = 0; k < 3; k++) {
          if (floats[a + k] !== original[b + k]) return false;
          error = Math.max(error, Math.abs((bytes[a * 4 + 12 + k]! / 255) * gain - original[b + 3 + k]!));
        }
        return floats[a + 4] === original[b + 6] && floats[a + 5] === original[b + 7];
      });
      expect(exact).toBe(true);
      expect(error).toBeLessThan(1 / 255);
      expect(world.length).toBeGreaterThan(0);
      expect(world.length % (STRIDE * 3)).toBe(0);
      expect(world.every(Number.isFinite)).toBe(true);
      mesh.clear();
      scene.build(mesh);
      expect(mesh.vertices().every((n, i) => n === world[i])).toBe(true);
      const moving = new Mesh(4800);
      const initialBuffer = moving.vertices().buffer;
      scene.animate!(moving, 0);
      const first = moving.vertices();
      const start = first.slice();
      moving.clear();
      scene.animate!(moving, 1);
      const next = moving.vertices();
      expect(next.buffer).toBe(first.buffer);
      expect(next.every(Number.isFinite)).toBe(true);
      expect(next.some((n, i) => n !== start[i])).toBe(true);
      for (const progress of [0.08, 0.27, 0.45, 0.52, 0.73, 0.97]) {
        moving.clear();
        scene.animate!(moving, 1.71, progress);
        expect(moving.vertices().buffer).toBe(initialBuffer);
        expect(moving.vertices().every(Number.isFinite)).toBe(true);
        if (scene.mist) {
          moving.clear();
          scene.mist(moving, 1.71, progress);
          expect(moving.vertices().buffer).toBe(initialBuffer);
          expect(moving.vertices().every(Number.isFinite)).toBe(true);
        }
        for (const part of scene.bodies ?? [])
          expect(Object.values(part.pose(1.71, progress)).every(Number.isFinite)).toBe(true);
      }
    });
  }

  test("a shot finishes without restarting on a second tap or jumping at the loop boundary", () => {
    const clock = actionClock(halftone);
    const duration = halftone.action!.duration;
    clock.trigger(false);
    clock.advance(duration / 2, false);
    clock.trigger(false);
    expect(clock.value).toBeCloseTo(0.5);
    expect(clock.active).toBe(true);
    clock.advance(duration, false);
    expect(clock.active).toBe(false);
    expect(clock.value).toBe(0);
    const mesh = new Mesh(4800);
    halftone.animate!(mesh, 0, 0);
    const rest = mesh.vertices().slice();
    mesh.clear();
    halftone.animate!(mesh, 0, 1);
    expect(mesh.vertices().length).toBe(rest.length);
    expect(mesh.vertices().every((n, i) => Math.abs(n - rest[i]!) < 0.0001)).toBe(true);
    clock.trigger(true);
    expect(clock.active).toBe(false);
    expect(clock.value).toBeGreaterThan(0);
    clock.trigger(true);
    expect(clock.value).toBe(0);
  });

  test("sunset can reverse in flight, then settle immediately with reduced motion", () => {
    const clock = actionClock(solstice);
    const duration = solstice.action!.duration;
    expect(clock.trigger(false)).toBe(true);
    clock.advance(duration * 0.66, false);
    expect(clock.trigger(false)).toBe(false);
    expect(clock.value).toBeCloseTo(0.66);
    clock.advance(duration * 0.1, false);
    expect(clock.value).toBeCloseTo(0.56);
    clock.advance(0, true);
    expect(clock.value).toBe(0);
    expect(clock.trigger(true)).toBe(true);
    expect(clock.value).toBe(1);
    expect(clock.active).toBe(false);
  });

  test("a static scene needs only its camera, name, and build function", () => {
    const third: Diorama = {
      name: "Obelisk",
      camera: { yaw: 1, tilt: 0.4, centerY: 5, centerDepth: 0, focus: 0 },
      build: mesh => mesh.box(0, 0, 0, 1, 10, 1, 0x878679),
    };
    const mesh = new Mesh(1);
    third.build(mesh);
    expect(mesh.vertices().length).toBe(12 * 3 * STRIDE);
    expect(openingView(third)).toEqual({ yaw: 1, tilt: 0.4, zoom: 1, x: 0, y: 0 });
  });

  test("the opening views fit the desktop and phone viewports", () => {
    for (const scene of worlds) {
      const mesh = new Mesh(58000);
      scene.build(mesh);
      const vertices = mesh.vertices();
      const { yaw, tilt, centerY, centerDepth } = scene.camera;
      let wide = 0,
        high = 0;
      for (let i = 0; i < vertices.length; i += STRIDE) {
        const x = vertices[i]!,
          y = vertices[i + 1]!,
          z = vertices[i + 2]!;
        const depth = x * Math.sin(yaw) + z * Math.cos(yaw);
        wide = Math.max(wide, Math.abs(x * Math.cos(yaw) - z * Math.sin(yaw)));
        high = Math.max(high, Math.abs((y - centerY) * Math.cos(tilt) - (depth - centerDepth) * Math.sin(tilt)));
      }
      for (const [w, h] of [
        [1280, 648],
        [320, 542],
      ] as const) {
        expect(wide * viewScale(w, h, scene)).toBeLessThan(w / 2);
        expect(high * viewScale(w, h, scene)).toBeLessThan(h / 2);
      }
    }
  });

  test("the high and reverse orbits include the whole plinth and canopy", () => {
    for (const scene of worlds) {
      const mesh = new Mesh(scene.triangles!);
      scene.build(mesh);
      const v = mesh.vertices();
      const fit = framing(v);
      for (let j = 0; j < 12; j++) {
        const view = { ...openingView(scene), tilt: j % 2 ? 0.94 : 0.52, yaw: (j * Math.PI) / 6 };
        let radius = 0;
        const dx = Math.sin(view.yaw),
          dz = Math.cos(view.yaw);
        for (let i = 0; i < v.length; i += STRIDE) {
          const d = dx * v[i]! + dz * v[i + 2]! - scene.camera.centerDepth;
          const y = (v[i + 1]! - scene.camera.centerY) * Math.cos(view.tilt) - d * Math.sin(view.tilt);
          radius = Math.max(radius, Math.abs(y));
        }
        expect(fit(view, scene)).toBeGreaterThan(2 * radius);
      }
    }
  });

  test("Meridian has four solid sides meeting the sky panels at street level", () => {
    const mesh = new Mesh(town.triangles!);
    town.build(mesh);
    const vertices = mesh.vertices();
    const corners = new Set<string>();
    const rim = new Set<string>();
    const bottom = new Set<string>();
    for (let i = 0; i < vertices.length; i += STRIDE) {
      const material = Math.round(vertices[i + 6]! / 4);
      const x = vertices[i]!, y = vertices[i + 1]!, z = vertices[i + 2]!;
      if (material === SKY_PANEL && y === 0) corners.add(`${x},${z}`);
      if (material !== PLINTH) continue;
      expect(y).toBeLessThanOrEqual(0);
      if (y === 0) rim.add(`${x},${z}`);
      if (y < -3.5) bottom.add(`${Math.sign(x)},${Math.sign(z)}`);
    }
    expect(bottom.size).toBe(4);
    expect(corners.size).toBe(4);
    expect(rim).toEqual(corners);
  });

  test("the elevated train keeps its spacing and speed around the bends", () => {
    const cars = halftone.bodies!;
    let min = Infinity,
      max = 0,
      drift = 0;
    for (let i = 0; i < 1800; i++) {
      const time = i / 100;
      const head = cars[0]!.pose(time),
        next = cars[0]!.pose(time + 0.01);
      drift = Math.max(drift, Math.abs(Math.hypot(head.x - next.x, head.z - next.z) * 100 - 2.59));
      for (let j = 1; j < cars.length; j++) {
        const a = cars[j - 1]!.pose(time),
          b = cars[j]!.pose(time);
        const gap = Math.hypot(a.x - b.x, a.z - b.z);
        min = Math.min(min, gap);
        max = Math.max(max, gap);
      }
    }
    expect(min).toBeGreaterThan(3.4);
    expect(max).toBeLessThan(3.58);
    expect(drift).toBeLessThan(0.02);
  });

  test("both bike lanes stay clear of the plazas and carry the light walls around bends at constant speed", () => {
    for (const lane of [0, 1]) {
      const speed = lane === 0 ? 6.2 : 7.5;
      let drift = 0,
        clearance = Infinity;
      for (let i = -100; i < 2400; i++) {
        const p = ride(lane, i / 100),
          next = ride(lane, (i + 1) / 100);
        const step = Math.hypot(next.x - p.x, next.z - p.z);
        drift = Math.max(drift, Math.abs(step * 100 - speed));
        clearance = Math.min(clearance, Math.max(Math.abs(p.x), Math.abs(p.z)));
      }
      expect(drift).toBeLessThan(0.001);
      expect(clearance).toBeGreaterThan(14.9);
    }
    const mesh = new Mesh(4800);
    trails(mesh, 0);
    const start = mesh.vertices();
    mesh.clear();
    trails(mesh, 7);
    expect(mesh.vertices().buffer).toBe(start.buffer);
    expect(mesh.vertices().every(Number.isFinite)).toBe(true);
  });

  test("prebuilt vehicles use the same transform as their trails and keep tires on the road while leaning", () => {
    const mesh = new Mesh(town.triangles!);
    town.build(mesh);
    const buffer = mesh.vertices().buffer;
    const transform = new Float32Array(16);
    for (const body of vehicles) {
      mesh.place(0, 0);
      const start = mesh.vertices().length;
      body.build(mesh);
      const v = mesh.vertices().subarray(start);
      expect(v.buffer).toBe(buffer);
      expect(v.length).toBeGreaterThan(0);
      expect(v.every(Number.isFinite)).toBe(true);
      for (const time of [0, 1.7, 2.13, 2.54, 2.98, 4.23]) {
        const p = body.pose(time);
        mesh.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
        mesh.writeTransform(transform);
        const point = mesh.point(0.5, 0.3, -0.9);
        for (let axis = 0; axis < 3; axis++) {
          const world =
            transform[axis]! * 0.5 + transform[4 + axis]! * 0.3 - transform[8 + axis]! * 0.9 + transform[12 + axis]!;
          expect(world).toBeCloseTo(point[axis]!, 5);
        }
        let lowest = Infinity;
        for (let i = 0; i < v.length; i += STRIDE) {
          const y = transform[1]! * v[i]! + transform[5]! * v[i + 1]! + transform[9]! * v[i + 2]! + transform[13]!;
          lowest = Math.min(lowest, y);
        }
        if (body.pose === flight) expect(lowest).toBeGreaterThan(8);
        else expect(lowest).toBeCloseTo(0, 5);
      }
    }
  });

  test("the plane clears the entire skyline over a full orbit", () => {
    const mesh = new Mesh(town.triangles!);
    town.build(mesh);
    const v = mesh.vertices();
    const path = Array.from({ length: 250 }, (_, i) => flight(i / 10));
    let clearance = Infinity;
    for (let i = 0; i < v.length; i += 3 * STRIDE) {
      const j = i + STRIDE,
        k = j + STRIDE;
      const high = Math.max(v[i + 1]!, v[j + 1]!, v[k + 1]!);
      if (high < 8) continue;
      const l = Math.min(v[i]!, v[j]!, v[k]!),
        r = Math.max(v[i]!, v[j]!, v[k]!);
      const front = Math.max(v[i + 2]!, v[j + 2]!, v[k + 2]!),
        back = Math.min(v[i + 2]!, v[j + 2]!, v[k + 2]!);
      for (const p of path) {
        const dx = Math.max(0, l - p.x, p.x - r),
          dz = Math.max(0, back - p.z, p.z - front);
        const dy = Math.max(0, p.altitude - high);
        clearance = Math.min(clearance, dx * dx + dy * dy + dz * dz);
      }
    }
    expect(Math.sqrt(clearance)).toBeGreaterThan(2.53);
  });

  test("the plane banks around the tower, following the tangent of its path", () => {
    let clearance = Infinity;
    for (let i = 0; i < 250; i++) {
      const t = i * 0.1;
      const p = flight(t),
        next = flight(t + 0.001);
      const dx = next.x - p.x,
        dz = next.z - p.z;
      expect(dx * Math.sin(p.heading) + dz * Math.cos(p.heading)).toBeCloseTo(Math.hypot(dx, dz), 7);
      clearance = Math.min(
        clearance,
        Math.hypot(Math.max(0, Math.abs(p.x + 4.95) - 2.16), Math.max(0, Math.abs(p.z + 6.18) - 2.16)),
      );
    }
    expect(clearance).toBeGreaterThan(2.53);
  });

  test("pedestrians stay inside the inner circuit and walk continuously", () => {
    let longestStep = 0, largestTurn = 0, speedError = 0;
    for (let id = 0; id < 18; id++) {
      let previous = route(id, 0);
      for (let tick = 1; tick <= 800; tick++) {
        const p = route(id, tick / 10);
        const step = Math.hypot(p.x - previous.x, p.z - previous.z);
        longestStep = Math.max(longestStep, step);
        speedError = Math.max(speedError, Math.abs(step * 10 - (.58 + .03 * (id % 4))));
        largestTurn = Math.max(largestTurn, Math.acos(Math.cos(p.heading - previous.heading)));
        if (Math.abs(p.x - 1.3) < 1.8) expect(Math.abs(p.z - 3.58)).toBeLessThan(0.56);
        if (Math.abs(p.z - 1) < 1.9) expect(Math.abs(p.x + 1.28)).toBeLessThan(0.56);
        expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(13.5);
        previous = p;
      }
    }
    expect(longestStep).toBeLessThan(0.09);
    expect(largestTurn).toBeLessThan(.15);
    expect(speedError).toBeLessThan(.001);
  });
});

test("the painted gradient keeps the same corner colors across both triangles", () => {
  const mesh = new Mesh(2);
  mesh.face([0xff0000, 0x00ff00, 0x0000ff, 0xffffff], [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]);
  const vertices = mesh.vertices();
  const colors = [];
  for (let i = 3; i < vertices.length; i += STRIDE) {
    colors.push(Array.from(vertices.subarray(i, i + 3)));
  }
  expect(colors).toEqual([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 0],
    [0, 0, 1],
    [1, 1, 1],
  ]);
});

test("cockpits fit the reusable scratch mesh on consecutive vehicle changes", () => {
  const mesh = new Mesh(4800);
  const original = mesh.vertices().buffer;
  for (const body of vehicles) {
    mesh.clear();
    body.pilot!.cockpit(mesh);
    const vertices = mesh.vertices();
    expect(vertices.buffer).toBe(original);
    expect(vertices.length).toBeGreaterThan(0);
    expect(vertices.every(Number.isFinite)).toBe(true);
  }
});

test("Noël Cay keeps the distant ocean moving on foot, within the reusable animation buffer", () => {
  const island = worlds.find(world => world.name === "Noël Cay")!;
  const water = new Mesh(4800);
  const buffer = water.vertices().buffer;
  function extent(view: Camera) {
    water.clear();
    island.animate!(water, 2, 0, view);
    const points = water.vertices();
    let farthest = 0;
    for (let i = 0; i < points.length; i += STRIDE) farthest = Math.max(farthest, Math.hypot(points[i]!, points[i + 2]!));
    return farthest;
  }
  const view = openingView(island);
  expect(extent(view)).toBeLessThan(13);
  expect(extent({ ...view, inside: person(island.walk!) })).toBeGreaterThan(100);
  expect(water.vertices().buffer).toBe(buffer);
});
