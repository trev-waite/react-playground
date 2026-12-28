import { beforeAll, expect, test } from "bun:test";
import { wheelbase } from "./aeroPlatform";
import { bodyAir } from "./bodyAir";
import { chassis } from "./bodyMesh";
import { carBox, isAir, sampleCarField, solveCarField, velocityRange } from "./carField";
import { flaps } from "./flapMesh";
import { floorPlan, ramp } from "./floor";
import { operatingLoads } from "./loads";
import { weave } from "./materials";
import { mesher } from "./mesher";
import { bargeboard } from "./sidepodMesh";
import { chordSamples } from "./surfacePressure";
import { traceVortices, wingPair, type VortexSource } from "./vortexFilaments";
import { vortexSources } from "./vortexSources";
import { wingCoordinates, wingPressures } from "./wingPressure";
import { frontSections, sections } from "./wings";

const setup = { ride: 38.6, frontRide: 42.3, opening: 0, frontOpening: 0, speed: 240 };
type Mesh = Parameters<typeof solveCarField>[0][number];
function complete<T>(job: Generator<void, T>) {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
const solve = (parts: Mesh[], ride: number) =>
  complete(solveCarField(parts, ride, carBox, velocityRange)).texels;

const still = new Uint32Array(carBox.dims[0] * carBox.dims[1] * carBox.dims[2]);
let car: Uint32Array;
beforeAll(async () => {
  // Uniform flow at the inlet speed, open everywhere.
  const pack = (v: number) => Math.round(((v - velocityRange[0]) / velocityRange[1]) * 1023);
  still.fill(((3 << 30) | (pack(0) << 20) | (pack(0) << 10) | pack(1)) >>> 0);
  car = await bodyAir();
});

test("the flow solver reproduces ideal pressure on the windward half of a sphere", () => {
  const vertices: number[] = [], indices: number[] = [];
  const radius = .3, rows = 48, stride = 2 * rows + 1;
  for (let i = 0; i <= rows; i++) for (let j = 0; j < stride; j++) {
    const a = Math.PI * i / rows, b = Math.PI * j / rows;
    vertices.push(-2 + radius * Math.cos(a), .7 + radius * Math.sin(a) * Math.cos(b), radius * Math.sin(a) * Math.sin(b), 0, 0, 0, 0, 0, 0, 0);
    if (i === rows || j === stride - 1) continue;
    const p = i * stride + j;
    indices.push(p, p + 1, p + stride, p + 1, p + stride + 1, p + stride);
  }
  const field = solve([{ vertices, indices }], 0);
  const v: [number, number, number] = [0, 0, 0];
  for (const degrees of [0, 15, 30, 45]) {
    const a = degrees * Math.PI / 180;
    for (const around of [0, .8, 1.57]) {
      const n = [-Math.cos(a), Math.sin(a) * Math.cos(around), Math.sin(a) * Math.sin(around)] as const;
      const r = radius + .02;
      sampleCarField(field, -2 + n[0] * r, .7 + n[1] * r, n[2] * r, v);
      const normal = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
      const cp = 1 - (v[0] ** 2 + v[1] ** 2 + v[2] ** 2 - normal ** 2);
      const ideal = 1 - (Math.sin(a) * (1 + (radius / r) ** 3 / 2)) ** 2;
      expect(Math.abs(cp - ideal)).toBeLessThan(.1);
    }
  }
});

test("air stagnates at the nose, speeds over the tyre and never enters the bodywork", () => {
  const v: [number, number, number] = [0, 0, 0];
  const speed = (x: number, y: number, z: number) => {
    sampleCarField(car, x, y, z, v);
    return Math.hypot(...v);
  };
  expect(speed(-3.65, .34, .77)).toBeLessThan(.6);
  expect(speed(-3.25, .75, .77)).toBeGreaterThan(1.2);
  expect(speed(-4.88, 1.2, .9)).toBeCloseTo(1, 1);
  for (const [x, y, z] of [[-2.85, .4, 0], [-1.4, .5, .1], [-1.2, .34, .45], [-1, .2, .2]] as const) expect(isAir(car, x, y, z)).toBe(false);
  for (const [x, y, z] of [[-1.2, .2, .55], [-1.2, 1.3, 0], [-2.75, .3, .6]] as const) expect(isAir(car, x, y, z)).toBe(true);
});

test("painted wing pressure integrates to the load the readout reports", () => {
  for (const [opening, frontOpening] of [[0, 0], [100, 0], [0, 100]] as const) {
    const at = { ...setup, opening, frontOpening };
    const loads = operatingLoads(at);
    const cp = wingPressures(loads, at);
    // Compressibility lifts stagnation a little above one.
    expect(Math.max(...cp)).toBeLessThan(1.05);
    for (const [row, profiles, cl] of [
      [0, frontSections, loads.foreWing.cl],
      [12, sections, loads.cl],
    ] as const) {
      let force = 0, chord = 0;
      for (const [k, { c }] of profiles.entries()) {
        chord += c;
        const t = (i: number) => (1 - Math.cos(Math.PI * i / (chordSamples - 1))) / 2;
        // An open wing's rear flaps lie upside down.
        const up = row === 12 && opening && k ? -1 : 1;
        const jump = (i: number) => up * (cp[(row + 2 * k) * chordSamples + i]! - cp[(row + 2 * k + 1) * chordSamples + i]!);
        for (let i = 0; i < chordSamples - 1; i++) force += c * (t(i + 1) - t(i)) * (jump(i) + jump(i + 1)) / 2;
      }
      expect(Math.abs(force / chord / cl - 1)).toBeLessThan(.03);
    }
  }
});

test("no triangle of the front wing's skins paints two elements", () => {
  const fixed = mesher(), moving = mesher();
  chassis(fixed);
  flaps(moving, 0, 0);
  const seen = new Set<number>();
  for (const { vertices, indices } of [fixed, moving]) {
    const at = complete(wingCoordinates(new Float32Array(vertices)));
    for (let t = 0; t < indices.length; t += 3) {
      const corners = indices.slice(t, t + 3);
      if (vertices[corners[0]! * 10]! > -3.6 || vertices[corners[0]! * 10 + 6] !== weave) continue;
      // Each element has a row for its upper face and the next for its lower.
      const [a, b, c] = corners.map(i => (at[4 * i + 1]! + 1) >> 1);
      if (!a || !b || !c) continue;
      expect([b, c]).toEqual([a, a]);
      seen.add(a);
    }
  }
  // The three elements, the top flap's fixed ends and the diveplane.
  expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 6, 10]);
});

test("a counter-rotating pair sinks or climbs at the speed its circulation sets", () => {
  // Far from the road, each vortex moves at circulation over 2π times spacing.
  const strength = .4, z = .5;
  for (const spin of [1, -1] as const) {
    const source: VortexSource = { name: "tip", spin, start: [0, 3, z], end: 3, core: .01, strength: () => strength };
    const { points } = complete(traceVortices([source], still, .036))[0]!;
    const last = points.length - 6;
    const slope = (points[last + 1]! - 3) / points[last]!;
    expect(slope).toBeCloseTo(spin * strength / (2 * Math.PI * 2 * z), 2);
    expect(points[last + 2]!).toBeCloseTo(z, 1);
  }
});

test("vortices keep their shed strength, spread, and stay clear of the car, road and centreline", () => {
  for (const [ride, opening, frontOpening, speed] of [[18, 0, 100, 60], [38.6, 0, 0, 240], [95, 100, 0, 340]] as const) {
    const at = { ...setup, ride, opening, frontOpening, speed };
    const sources = vortexSources(at);
    const paths = complete(traceVortices(sources, car, ride / 1000));
    expect(paths.map(p => p.name)).toEqual(sources.map(s => s.name));
    for (const [i, { points }] of paths.entries()) {
      const { strength, start } = sources[i]!;
      expect(points.every(Number.isFinite)).toBe(true);
      expect(points[0]!).toBeCloseTo(start[0], 1);
      let radius = 0;
      for (let k = 0; k < points.length; k += 6) {
        const [x, y, z, core, circulation] = points.slice(k, k + 5) as [number, number, number, number, number];
        expect(circulation).toBeCloseTo(strength(x), 9);
        expect(core).toBeGreaterThanOrEqual(radius);
        radius = core;
        expect(y).toBeGreaterThan(0);
        expect(z).toBeGreaterThanOrEqual(0);
      }
    }
  }
});

test("a vortex slides past the bodywork instead of stepping along it", () => {
  const sources = vortexSources(setup);
  const paths = complete(traceVortices(sources, car, setup.ride / 1000));
  for (const [i, { name, points }] of paths.entries()) {
    const { start, edge } = sources[i]!;
    let corners = 0;
    for (let p = 0; p + 18 < points.length; p += 6) {
      if (points[p]! < start[0] + (edge?.length ?? 0)) continue;
      const bend = [1, 2].map(k => points[p + k]! - 2 * points[p + 6 + k]! + points[p + 12 + k]!);
      if (Math.hypot(...bend) / (points[p + 6]! - points[p]!) > .3) corners++;
    }
    // A path may still turn sharply where it meets a tyre or passes under the tub.
    if (corners > 4) throw new Error(`${name} turns ${corners} corners`);
  }
});

test("wing-tip circulation follows wing load, and only the front flap reaches the other wing", () => {
  const strength = (name: string, opening: number, frontOpening: number) => {
    const source = vortexSources({ ...setup, opening, frontOpening }).find(s => s.name === name)!;
    expect(source.spin).toBe(1);
    return source.strength(source.start[0] + .1);
  };
  const [front, rear] = ["Endplate top", "Rear wing tip"] as const;
  expect(strength(rear, 100, 0)).toBeLessThan(strength(rear, 0, 0));
  expect(strength(front, 0, 100)).toBeLessThan(strength(front, 0, 0));
  expect(strength(front, 100, 0)).toBe(strength(front, 0, 0));
  // Opening the front flap weakens the upwash it trails over the rear wing.
  expect(strength(rear, 0, 100)).toBeGreaterThan(strength(rear, 0, 0));
  expect(strength(rear, 0, 100)).toBeLessThan(1.08 * strength(rear, 0, 0));
});

test("every loaded free edge sheds a vortex that spins from its high-pressure face to the low", () => {
  const at = { ...setup, frontOpening: 40 };
  const loads = operatingLoads(at);
  const sources = vortexSources(at);
  const spins = new Map<string, number[]>();
  for (const { name, spin } of sources) spins.set(name, [...(spins.get(name) ?? []), spin]);
  expect(Object.fromEntries(spins)).toEqual({
    // Downforce: air rounds the outboard tip from above to below.
    "Endplate top": [1], "Endplate foot": [1], "Flap root": [1], "Endplate winglet": [1], "Rear wing tip": [1], "Rear endplate": [1],
    // Suction under the floor draws air in below its edges.
    "Floor edge": [1], "Diffuser": [1],
    // A board that turns air inboard sheds opposite vortices from crown and foot. The fences turn it outboard.
    "Bargeboard": [1], "Bargeboard foot": [-1], "Floor fences": [-1, -1],
    // Air falls onto the halo's blade, the shoulder blades and the brake duct's fins, whose free tips point inboard. It climbs onto the camera.
    "Halo blade": [1], "Shoulder blades": [1], "Brake duct fins": [-1], "Camera": [-1],
    // Air pushed out through the side of the cover curls back in over the top and under the foot.
    "Louvres": [-1, 1], "Cooling exit": [-1, 1],
    "Front tyre": [1, -1], "Front tyre shoulder": [1, -1], "Rear tyre": [1, -1], "Rear tyre shoulder": [1, -1],
  });
  // The two endplate edges together shed the whole tip load of each wing.
  const shed = (name: string) => {
    const { strength, start, edge } = sources.find(s => s.name === name)!;
    return strength(start[0] + edge!.length);
  };
  expect(shed("Endplate top") + shed("Endplate foot")).toBeCloseTo(loads.foreCirculation, 9);
  expect(shed("Rear wing tip") + shed("Rear endplate")).toBeCloseTo(
    loads.cl * sections.reduce((sum, { c }) => sum + c, 0) / 2, 9);
});

test("vortices grow along the drawn edge that feeds them", () => {
  const car = mesher();
  chassis(car);
  const reach = .05, slabs = new Map<number, number[]>();
  for (let v = 0; v < car.vertices.length; v += 10) {
    const at = Math.floor(car.vertices[v]! / reach);
    if (!slabs.has(at)) slabs.set(at, []);
    slabs.get(at)!.push(v);
  }
  const ground = setup.ride / 1000;
  const sources = vortexSources(setup);
  const paths = complete(traceVortices(sources, still, ground));
  for (const [i, { edge, strength, start, core }] of sources.entries()) {
    if (!edge) continue;
    const { points } = paths[i]!;
    const end = start[0] + edge.length;
    let previous = 0;
    for (let k = 0; points[k]! < end; k += 6) {
      const [x, y, z, radius, circulation] = points.slice(k, k + 5) as [number, number, number, number, number];
      expect(circulation).toBeGreaterThanOrEqual(previous);
      expect(radius).toBeLessThanOrEqual(core);
      previous = circulation;
      let gap = Infinity;
      for (const at of [-1, 0, 1]) for (const v of slabs.get(Math.floor(x / reach) + at) ?? []) {
        const dx = car.vertices[v]! - x;
        if (Math.abs(dx) < reach) gap = Math.min(gap, Math.hypot(dx, car.vertices[v + 1]! + ground - y, car.vertices[v + 2]! - z));
      }
      expect(gap).toBeLessThan(.045);
    }
    expect(strength(end)).toBeGreaterThan(.004);
  }
});

test("the floor and its board stay inside the FIA's 2026 reference volumes", () => {
  const { lead, kick, exit, step, wall } = floorPlan;
  // C2 §4: floor plan. The diffuser roof stays above a line rising 115 mm.
  expect([lead + wheelbase, kick, exit, step, wall]).toEqual([1.1, -.525, .3, .05, .345].map(v => expect.closeTo(v, 9)));
  for (let i = 0; i <= 20; i++) expect(ramp(kick + (exit - kick) * i / 20)).toBeGreaterThan(.115 * i / 20 - .001);
  const floor = mesher();
  bargeboard(floor, 1);
  // C2 §6 and §7: the foot and board share one outer edge and a falling roof.
  for (let i = 0; i < floor.vertices.length; i += 10) {
    const [x, y, z] = [floor.vertices[i]! + wheelbase, floor.vertices[i + 1]!, floor.vertices[i + 2]!];
    expect(x).toBeGreaterThanOrEqual(.64);
    expect(x).toBeLessThanOrEqual(1.35);
    expect(z).toBeLessThanOrEqual((x < .825 ? .89 : .89 - (.14 * (x - .825)) / .525) + .006);
    expect(y).toBeLessThanOrEqual(Math.min(.45, .4 - (x - 1) * (.2 / .35)) + .004);
    expect(y).toBeGreaterThanOrEqual(.05);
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
