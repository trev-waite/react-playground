import { expect, test } from "bun:test";
import { cube } from "../../../../scripts/aero/airLabCases";
import { effort, grow, plan } from "./grid";
import { layOut, models, opening, published } from "./cases";
import { readLoads, summarise } from "./loads";
import { boxRuns, extents, frontalArea, hit, type Mesh } from "./mesh";
import { fit, keep, recall } from "./pace";
import { ahmedMesh, carMesh, sphereMesh, wingMesh } from "./shapes";
import type { Loads } from "./solver";
import { guess, orient, prepareSTL, readSTL } from "./stl";
import { norm, type V3 } from "./vectors";

const SOLID = 0xffffffff;

/** A mesh as a binary STL file, scaled and with its axes moved round. */
function stl(mesh: Mesh, scale: number, axes: [number, number, number]) {
  const count = mesh.xyz.length / 9;
  const view = new DataView(new ArrayBuffer(84 + count * 50));
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) view.setFloat32(84 + t * 50 + 12 + 4 * k, mesh.xyz[t * 9 + 3 * Math.floor(k / 3) + axes[k % 3]!]! * scale, true);
  return view.buffer;
}
/** Vector sum of a mesh's face areas, which vanishes for a closed surface. */
function openness(mesh: Mesh) {
  const sum = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < mesh.xyz.length; i += 9) {
    const v = (k: number) => mesh.xyz[i + k]!;
    const e = [v(3) - v(0), v(4) - v(1), v(5) - v(2)],
      f = [v(6) - v(0), v(7) - v(1), v(8) - v(2)];
    const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    n.forEach((c, a) => (sum[a] = sum[a]! + c));
    total += Math.hypot(...n);
  }
  return Math.hypot(...sum) / total;
}

test("reference shapes are closed surfaces of the published size", () => {
  for (const mesh of [sphereMesh(), cube(), wingMesh(8)]) expect(openness(mesh)).toBeLessThan(1e-4);
  expect(extents(sphereMesh()).every(e => Math.abs(e - 0.1) < 1e-4)).toBe(true);
  expect(extents(ahmedMesh(25))[0]).toBeCloseTo(1.044, 3);
});

test("automatic detail follows how fast a device is", () => {
  // Going from Fast to Standard takes the car about 2.7 times as long.
  expect(fit(1, 30, true, 3)).toBe(2);
  expect(fit(1, 5, true, 3)).toBe(3);
  expect(fit(1, 60, true, 3)).toBe(1);
  expect(fit(1, 60, true, 1)).toBe(1);
  expect(fit(1, 600, true, 3)).toBe(0);
  expect(fit(0, 6000, true, 3)).toBe(0);
  // It never raises itself to a detail it would then lower.
  for (const wheels of [true, false])
    for (let seconds = 1; seconds < 2000; seconds *= 1.3)
      for (const grid of [0, 1, 2, 3]) {
        const next = fit(grid, seconds, wheels, 3);
        expect(fit(next, seconds * effort(grid, next, wheels), wheels, 3)).toBe(next);
      }
});

test("no device is given a detail outside a shape's range", () => {
  for (const model of models)
    for (const found of [undefined, 0, 1, 2, 3]) {
      expect(opening(model, found, true).grid).toBeOneOf([0, 1]);
      expect(opening(model, found, false).grid).toBeOneOf([0, 1, 2, 3]);
      // Reference shapes are never taken past the grid they were checked on.
      if (published[model]) expect(opening(model, 3, false).grid).toBe(opening(model, undefined, false).grid);
    }
});

test("detail found for one model leaves the others alone, and junk in storage is ignored", () => {
  const held = new Map<string, string>();
  const was = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => held.set(k, v) } });
  try {
    expect(recall()).toEqual({});
    keep("Wing", 1);
    keep("Your model", 3);
    expect(recall()).toEqual({ Wing: 1 });
    keep("Race car", 2);
    expect(recall()).toEqual({ Wing: 1, "Race car": 2 });
    const [key] = held.keys();
    for (const junk of ["-1", "null", "[2]", "{", '{"Wing":9,"Sphere":"1","Boat":1}']) {
      held.set(key!, junk);
      expect(recall()).toEqual({});
    }
  } finally {
    if (was) Object.defineProperty(globalThis, "localStorage", was);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("frontal area counts both halves of a mirrored model", () => {
  expect(frontalArea(cube())).toBeCloseTo(0.04, 3);
  expect(frontalArea(sphereMesh())).toBeCloseTo(Math.PI * 0.05 ** 2, 4);
  expect(frontalArea(ahmedMesh(25))).toBeGreaterThan(0.112);
  // Edge on, a plate a thousandth as thick as it is wide still has an area to divide by.
  const box = cube();
  const [w, t] = extents(box);
  const plate = { ...box, xyz: box.xyz.map((v, i) => (i % 3 === 1 ? v / 1000 : v)) };
  expect(frontalArea(plate) / ((w! * t!) / 1000)).toBeCloseTo(1, 2);
});

test("an STL in millimetres with z up is turned, scaled and halved", () => {
  const right = ahmedMesh(25);
  const left = right.xyz.map((v, i) => (i % 3 === 2 ? -v : v));
  const both = { ...right, xyz: new Float32Array([...right.xyz, ...left]) };
  const raw = readSTL(stl(both, 1000, [0, 2, 1]));
  const g = guess(raw);
  expect(g.up).toBe(2);
  expect(g.length).toBeCloseTo(1.044, 3);
  const ready = prepareSTL(orient(raw, g.up, g.turns), g.length);
  expect(ready.half).toBe(true);
  expect(extents(ready)).toEqual([expect.closeTo(1.044, 3), expect.closeTo(0.358, 3), expect.closeTo(0.1945, 3)]);
  // Resting on the road, stilts and all.
  let low = Infinity;
  for (let i = 1; i < ready.xyz.length; i += 3) low = Math.min(low, ready.xyz[i]!);
  expect(low).toBeCloseTo(0, 6);
});

test("text and binary STL files read alike, and what is no closed shape is refused", () => {
  const corners = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1];
  const text = (xyz: number[]) => {
    const vertices = Array.from({ length: xyz.length / 3 }, (_, i) => `vertex ${xyz.slice(3 * i, 3 * i + 3).join(" ")}\n`);
    return new TextEncoder().encode(`solid a\n${vertices.join("")}endsolid a\n`).buffer;
  };
  const mesh = { ...sphereMesh(), xyz: new Float32Array(corners) };
  expect([...readSTL(text(corners)).xyz]).toEqual(corners);
  expect([...readSTL(stl(mesh, 1, [0, 1, 2])).xyz]).toEqual(corners);
  expect(() => readSTL(new TextEncoder().encode("not a model").buffer)).toThrow("not an STL");
  expect(() => readSTL(text(corners.slice(0, 9)))).toThrow("flat");
  expect(() => readSTL(text([NaN, ...corners.slice(1)]))).toThrow("no readable triangles");
  expect(() => readSTL(stl(mesh, NaN, [0, 1, 2]))).toThrow("no readable triangles");
});

test("untidy STL files still read, and hostile ones cannot stall the page", () => {
  const facet = "facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 1\nendloop\nendfacet\n";
  const read = (text: string) => readSTL(new TextEncoder().encode(text).buffer);
  const two = read(`solid\n${facet}endsolid\n  solid wing\n${facet}${facet}vertex 1 2 3\nendsolid wing`);
  expect(two.names).toEqual(["Part 1", "wing"]);
  expect([...two.part]).toEqual([0, 1, 1]);
  const longer = new Uint8Array(84 + 50 * (sphereMesh().xyz.length / 9) + 7);
  longer.set(new Uint8Array(stl(sphereMesh(), 1, [0, 1, 2])));
  expect(readSTL(longer.buffer).xyz.length).toBe(sphereMesh().xyz.length);
  const began = performance.now();
  expect(() => read("solid a" + "\n".repeat(2e6))).toThrow("no readable triangles");
  expect(() => read("solid a\n" + "vertex 1 1 1\n".repeat(6_000_003))).toThrow("2 million");
  expect(performance.now() - began).toBeLessThan(10_000);
});

test("a ray meets the same face whether or not runs of triangles are ruled out first", () => {
  const mesh = carMesh(0.04);
  const runs = boxRuns(mesh.xyz);
  const all = runs.map((_, i) => (i % 6 < 3 ? -Infinity : Infinity));
  let met = 0;
  for (let i = 0; i < 400; i++) {
    const eye: V3 = [6 * Math.sin(i), 3, 6 * Math.cos(i)];
    const dir = norm([2.5 + 2 * Math.sin(7 * i) - eye[0], 0.4 - eye[1], Math.cos(5 * i) - eye[2]]);
    const found = hit(mesh, runs, eye, dir);
    expect(found).toEqual(hit(mesh, all, eye, dir));
    if (found) met++;
  }
  expect(met).toBeGreaterThan(50);
});

test("loads that are not numbers never read as steady", () => {
  const laid = layOut({ model: "Sphere", speed: 72, ride: 40, grid: 0, up: 1, turns: 0, length: 1 });
  const samples = (drag: number) => Array.from({ length: 120 }, (_, i) => ({ t: i / 8, loads: new Map([[0, { force: [drag, 0, 0], moment: [0, 0, 0] }]]) as Loads }));
  expect(readLoads({ laid, samples: samples(1) })!.developing).toBe(false);
  expect(readLoads({ laid, samples: samples(NaN) })!.developing).toBe(true);
});

test("the grid closes round a body, and both sides of every wall link agree", () => {
  const mesh = cube();
  const p = plan(mesh, { speed: 20, grid: 1, road: false, belt: false });
  const t = grow(mesh, p);
  const finest = t.levels.at(-1)!;
  const dx = finest.dx;
  // Solid cells on the finest level fill out the skin of the cube only.
  let solids = 0,
    walls = 0;
  for (const g of t.levels)
    for (let i = g.first * 64; i < (g.first + g.plain + g.wall) * 64; i++) {
      if (t.cells[i] === SOLID) solids++;
      else if (t.cells[i]! > 0 && t.cells[i]! < 0x80000000) walls++;
    }
  expect(solids).toBeGreaterThan(0);
  // Six faces of 0.2 m, somewhere between all at the coarser wall spacing and all at the finest.
  expect(walls).toBeGreaterThan((6 * 0.04) / (2 * dx) ** 2);
  expect(walls).toBeLessThan((3 * 6 * 0.04) / dx ** 2);
});

test("finer detail settings and shorter models give smaller cells", () => {
  const car = carMesh(0.04);
  const at = (grid: number) => plan(car, { speed: 66, grid, road: true, belt: true });
  const size = (grid: number) => at(grid).dx0 / 2 ** (at(grid).levels - 1);
  expect(size(1)).toBeGreaterThan(size(2));
  expect(size(2)).toBeGreaterThan(size(3));
  expect(at(1).belt).toBe(at(1).lattice);
});

test("mean loads mirror a half model, balance the axles and report how far they moved", () => {
  const mesh = { ...carMesh(0.04), axles: { front: 1, rear: 4 } };
  // Pure downforce halfway between the axles.
  const loads: Loads = new Map([[0, { force: [10, -100, 0], moment: [0, 0, -250] }]]);
  const samples = Array.from({ length: 40 }, (_, i) => ({ t: (i + 1) / 8, loads }));
  const s = summarise(samples, mesh, 50);
  expect(s.total.force[1]).toBeCloseTo(-200, 6);
  expect(s.balance).toBeCloseTo(0.5, 6);
  expect(s.drift).toBeCloseTo(0, 6);
  expect(summarise(samples.slice(0, 10), mesh, 50).settled).toBe(false);
});

test("a car in one piece has its wheels found and set rolling", () => {
  const car = carMesh(0.04);
  const whole = { ...car, part: new Uint8Array(car.part.length), names: ["Model"] };
  const ready = prepareSTL(whole, extents(car)[0]);
  expect(ready.rotors.map(r => ready.names[r.part])).toEqual(["Front tyres", "Rear tyres"]);
  for (const r of ready.rotors) expect(r.radius).toBeCloseTo(0.36, 1);
  expect(ready.axles!.rear - ready.axles!.front).toBeCloseTo(car.axles!.rear - car.axles!.front, 1);
  // Stilts touch the road too, and are not wheels.
  expect(prepareSTL(ahmedMesh(25), 1.044).rotors).toEqual([]);
});

test("air runs further along a surface the further it is from the nose", () => {
  const wing = wingMesh(4);
  const tree = grow(wing, plan(wing, { speed: 40, grid: 1, road: false, belt: false }));
  const words = new Float32Array(tree.records.buffer);
  let near = 0,
    far = 0;
  for (let k = 0; k * 16 < tree.records.length; k++) {
    const level = tree.levels.findIndex(g => g.parts.some(q => k >= q.start && k < q.end));
    const run = words[k * 16 + 1]! * tree.levels[level]!.dx;
    if (run < 0.002) near++;
    far = Math.max(far, run);
  }
  expect(near).toBeGreaterThan(0);
  // A chord along the wing, and a model length more beyond the sharp edge at its tip.
  expect(far).toBeGreaterThan(0.38);
  expect(far).toBeLessThan(0.45);
});

// The lattice's links, without the one at rest.
const CX = [1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0],
  CY = [0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1];

/** A wing cut to a fifth of its span, enough to cross every seam between cell sizes. */
function shortWing() {
  const wing = wingMesh(8);
  wing.xyz = wing.xyz.map((v, i) => (i % 3 === 2 ? v / 5 : v));
  const p = plan(wing, { speed: 40, grid: 2, road: false, belt: false });
  // Moved up one finest cell, some open cells beside a seam have a solid parent.
  p.origin[1] += p.dx0 / 2 ** (p.levels - 1);
  return { wing, p, t: grow(wing, p) };
}

test("loads add up over the model's own surface, not the staircase of cells", () => {
  const { wing, p, t } = shortWing();
  const f = new Float32Array(t.records.buffer);
  // Pressure that falls away within a hundredth of a chord of the nose, as real suction does.
  const press = (x: number, y: number) => Math.exp(-Math.hypot(x, y) / 0.002);
  const exact = [0, 0],
    ours = [0, 0],
    left = [0, 0];
  for (let i = 0; i < wing.xyz.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = wing.xyz.subarray(i, i + 9) as unknown as number[];
    const at = press((ax! + bx! + cx!) / 3, (ay! + by! + cy!) / 3) / 2;
    exact[0]! += at * ((by! - ay!) * (cz! - az!) - (bz! - az!) * (cy! - ay!));
    exact[1]! += at * ((bz! - az!) * (cx! - ax!) - (bx! - ax!) * (cz! - az!));
  }
  for (const g of t.levels)
    for (const q of g.parts) {
      q.rest.forEach((r, a) => a < 2 && (left[a]! += 3 * r * g.dx * g.dx));
      for (let k = q.start; k < q.end; k++) {
        const cell = t.records[k * 16 + 13]!,
          at = t.near[(cell >> 6) * 28 + 27]!,
          h = f[k * 16 + 9]!;
        const x = p.origin[0] + ((at & 4095) * 4 + (cell & 3) + 0.5 - h * f[k * 16 + 6]!) * g.dx,
          y = p.origin[1] + (((at >>> 12) & 1023) * 4 + ((cell >> 2) & 3) + 0.5 - h * f[k * 16 + 7]!) * g.dx;
        [CX, CY].forEach((C, a) => {
          let area = f[k * 16 + 2 + a]!;
          C.forEach((c, n) => (t.records[k * 16]! >> n) & 1 && (area += (n < 6 ? 1 / 3 : 1 / 6) * c));
          ours[a]! += press(x, y) * area * g.dx * g.dx;
        });
      }
    }
  for (const a of [0, 1]) {
    expect(Math.abs(ours[a]! / exact[a]! - 1)).toBeLessThan(0.02);
    // What a closed body leaves over, against the 0.024 m² this wing covers.
    expect(Math.abs(left[a]!) / 0.024).toBeLessThan(0.002);
  }
});

test("where fine cells meet coarse ones a surface gains no walls", () => {
  const { p, t } = shortWing();
  const f = new Float32Array(t.records.buffer),
    [cos, sin] = [Math.cos(Math.PI / 22.5), Math.sin(Math.PI / 22.5)];
  let astray = 0,
    seen = 0;
  for (const g of t.levels)
    for (const q of g.parts)
      for (let k = q.start; k < q.end; k++) {
        const cell = t.records[k * 16 + 13]!,
          at = t.near[(cell >> 6) * 28 + 27]!;
        const x = p.origin[0] + ((at & 4095) * 4 + (cell & 3) + 0.5) * g.dx,
          y = p.origin[1] + (((at >>> 12) & 1023) * 4 + ((cell >> 2) & 3) + 0.5) * g.dx,
          z = ((at >>> 22) * 4 + ((cell >> 4) & 3) + 0.5) * g.dx;
        if (z > 0.11 || Math.abs(f[k * 16 + 8]!) > 0.5) continue;
        for (let n = 0; n < 18; n++) {
          if (!((t.records[k * 16]! >> n) & 1)) continue;
          // The far end of a cut link lies in the wing, or within a stair-step of it.
          const [a, b] = [x - CX[n]! * g.dx, y - CY[n]! * g.dx];
          const [u, v] = [(a * cos - b * sin) / 0.2, Math.abs(a * sin + b * cos) / 0.2];
          if (u < 0.02 || u > 0.9) continue;
          seen++;
          const half = 0.6 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
          if ((v - half) * 0.2 > 0.5 * g.dx) astray++;
        }
      }
  expect(seen).toBeGreaterThan(10_000);
  expect(astray).toBe(0);
});
