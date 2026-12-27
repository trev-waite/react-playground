import { expect, test } from "bun:test";
import { compareLoad, cube, flows, pressureDrag } from "../../../../scripts/aero/bench/cases";
import { atSpeed, finest, grow, layTunnel } from "./grid";
import { layOut, planRung, published } from "./cases";
import { miss } from "./format";
import { builder, type Job } from "./build";
import { estimate } from "./estimate";
import { AGAIN, ladder, nextSize, rungAt, work } from "./ladder";
import { average, balance, readLoads, wild, withoutStilts } from "./loads";
import { boxRuns, extents, frontalArea, hit, type Mesh } from "./mesh";
import { FLOOR, pack, WALL } from "./pack";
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

test("slant pressure drag excludes tangential friction", () => {
  for (const degrees of [25, 35]) {
    const angle = degrees * Math.PI / 180;
    const x = Math.sin(angle), y = Math.cos(angle);
    expect(pressureDrag(degrees, [y, -x])).toBeCloseTo(0, 12);
    expect(pressureDrag(degrees, [x + y, y - x])).toBeCloseTo(x, 12);
  }
});

test("the card and benchmark report near-zero lift in coefficient units", () => {
  const body = published["Ahmed 35°"]!;
  const lift = flows.find(f => f.name === "Ahmed 35")!.known.find(r => r.of === "Cl")!;
  expect(body.cl).toEqual(lift.range);
  expect(miss(body.cl!, 0.174, body.absoluteLift)).toBe("+0.170 Cl");
  expect(compareLoad(lift, 0.174, 0.122)).toMatchObject({ covered: false, difference: "0.1700 Cl" });
});

test("invalid numbers never pass a benchmark or hide behind a wide interval", () => {
  const drag = flows.find(f => f.name === "Ahmed 25")!.known[0]!;
  for (const v of [NaN, Infinity, -Infinity]) {
    expect(() => compareLoad(drag, v, 0.1)).toThrow();
    expect(() => compareLoad(drag, 0.29, v)).toThrow();
  }
  expect(() => compareLoad(drag, 0.29, -0.1)).toThrow();
  expect(compareLoad(drag, 0.2, 0.15)).toMatchObject({ verdict: "MISS", covered: true });
});

test("a brief climb stops where it has time to repeat a size, and goes on if the GPU gets up to speed", () => {
  const climb = ladder(ahmedMesh(25), 3, true);
  const walk = (pace: (k: number) => number) => {
    let [size, spent] = [0, 0];
    const sizes = [0];
    for (let k = 1; k < 40; k++) {
      const finer = nextSize(climb, k - 1, size, spent, pace(k - 1));
      spent += pace(k - 1) * work(climb, k - 1, size);
      if (spent + pace(k - 1) * work(climb, k, finer) > 55) break;
      sizes.push((size = finer));
    }
    return sizes;
  };
  const steady = walk(() => 1.2e-7);
  expect(steady.at(-1)).toBeGreaterThan(3);
  expect(steady.filter(s => s === steady.at(-1)).length).toBeGreaterThanOrEqual(1 + AGAIN);
  const late = walk(k => (k < 4 ? 1e-6 : 1.2e-7));
  expect(late[4]).toBeLessThan(4);
  expect(late.at(-1)).toBeGreaterThanOrEqual(steady.at(-1)! - 1);
});

test("a climb starts coarse, ends at the detail asked for, and no two of its grids sit alike", () => {
  for (const model of ["Race car", "Ahmed 25°", "Wing", "Sphere"] as const) {
    const c = { model, speed: 144, ride: 40, grid: 2, up: 1, turns: 0, length: 1 };
    const laid = layOut(c);
    const top = laid.climb.cells.length - 1;
    const rungs = Array.from({ length: top + 4 }, (_, k) => rungAt(laid.climb, k, Math.min(k, top)));
    const cells = rungs.map((_, k) => finest(planRung(c, laid, k, Math.min(k, top))));
    cells.slice(1).forEach((dx, k) => expect(dx).toBeLessThanOrEqual(cells[k]! * (1 + 1e-9)));
    expect(cells[0]).toBeGreaterThan(1.5 * cells[top]!);
    expect(cells[top]).toBeCloseTo(finest(laid.plan), 9);
    expect(cells.at(-1)).toBe(cells[top]!);
    expect(new Set(rungs.slice(top).map(r => r.seat.join())).size).toBe(4);
    // The road and a mirror plane hold a grid where it is.
    if (laid.plan.road) expect(rungs.every(r => r.seat[1] === 0)).toBe(true);
    if (laid.mesh.half) expect(rungs.every(r => r.seat[2] === 0)).toBe(true);
  }
});

test("a new speed keeps the grid", () => {
  const at = (speed: number) => layTunnel(carMesh(0.04), { speed, grid: 0, road: true, belt: true });
  expect(atSpeed(at(30), 70)).toEqual(at(70));
  expect(at(30).origin).toEqual(at(70).origin);
});

test("an estimate sees through drift and sway, and says how far off it may be", () => {
  const cells = [20, 25, 31, 39, 49, 61, 61, 61];
  // Readings that agree are taken at their word, near enough.
  const flat = estimate(cells, cells.map(() => 2), 2);
  expect(flat.value).toBeCloseTo(2, 9);
  expect(flat.error / 2).toBeLessThan(0.12);
  // Readings that drift are followed to where they are going.
  const drifting = estimate(cells, cells.map(n => 1 + (0.5 * 20) / n), 1);
  expect(Math.abs(drifting.value - 1)).toBeLessThan(0.05);
  // Those that drift by another law than it takes them to still end inside the error.
  for (const power of [0.7, 1.5, 2]) {
    const { value, error } = estimate(cells, cells.map(n => 1 + 0.5 * (20 / n) ** power), 1);
    expect(Math.abs(value - 1)).toBeLessThan(error);
  }
  // One reading alone is worth little, and readings at odds with each other not much more.
  expect(estimate([20], [1], 1).error).toBeGreaterThan(0.2);
  expect(estimate(cells, cells.map((_, k) => (k % 2 ? 1.3 : 0.7)), 1).error).toBeGreaterThan(flat.error);
  // A load of nothing is still a number.
  const nothing = estimate(cells, cells.map(() => 0), 0);
  expect(nothing.value).toBe(0);
  expect(nothing.error).toBeFinite();
  // Parts add up to the whole.
  const [a, b] = [cells.map((_, k) => Math.sin(k)), cells.map((_, k) => Math.cos(3 * k))];
  const whole = estimate(cells, a.map((v, k) => v + b[k]!), 1);
  const part = (values: number[]) => whole.weights.reduce((sum, w, k) => sum + w * values[k]!, 0);
  expect(part(a) + part(b)).toBeCloseTo(whole.value, 9);
});

test("coarse readings with rapidly falling scatter have little pull on a steady load", () => {
  const cells = [10, 12, 15, 20, 25, 31, 39, 49, 61, 61, 61, 61];
  const values = cells.map((n, i) => 1 + (i % 2 ? -1 : 1) * 0.05 * (61 / n) ** 2);
  const { value, error, weights } = estimate(cells, values, 1);
  expect(Math.abs(value - 1)).toBeLessThan(0.01);
  expect(Math.abs(value - 1)).toBeLessThan(error);
  expect(weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 10);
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
  const unnamed = read(`solid_ball\n${facet}`);
  expect([unnamed.names, [...unnamed.part]]).toEqual([["Model"], [0]]);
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

test("the grid closes round a body, and both sides of every wall link agree", () => {
  const mesh = cube();
  const p = layTunnel(mesh, { speed: 20, grid: 1, road: false, belt: false });
  const t = grow(mesh, p);
  const finest = t.levels.at(-1)!;
  const dx = finest.dx;
  // Solid cells on the finest level fill out the skin of the cube only.
  let solids = 0,
    walls = 0;
  for (const g of t.levels)
    for (let i = g.first * 64; i < (g.first + g.own) * 64; i++) {
      if (t.cells[i] === SOLID) solids++;
      else if (t.cells[i]! > 0 && t.cells[i]! < 0x80000000) walls++;
    }
  expect(solids).toBeGreaterThan(0);
  // Six faces of 0.2 m, somewhere between all at the coarser wall spacing and all at the finest.
  expect(walls).toBeGreaterThan((6 * 0.04) / (2 * dx) ** 2);
  expect(walls).toBeLessThan((3 * 6 * 0.04) / dx ** 2);
});

test("a level's bricks have room to step in place, and soon come back to where they began", () => {
  const mesh = sphereMesh();
  const p = layTunnel(mesh, { speed: 20, grid: 0, road: false, belt: false });
  const tree = grow(mesh, p);
  pack(tree, p).levels.forEach(({ own, shift, cap }, l) => {
    expect(shift).toBeGreaterThanOrEqual(tree.passes[l]!.shift);
    expect(cap).toBeGreaterThanOrEqual(own + shift);
    expect([shift % 16, cap % 16]).toEqual([0, 0]);
  });
});

test("finer detail settings and shorter models give smaller cells", () => {
  const car = carMesh(0.04);
  const at = (grid: number) => layTunnel(car, { speed: 66, grid, road: true, belt: true });
  const size = (grid: number) => at(grid).dx0 / 2 ** (at(grid).levels - 1);
  expect(size(1)).toBeGreaterThan(size(2));
  expect(size(2)).toBeGreaterThan(size(3));
  expect(at(1).belt).toBe(1);
});

test("a still floor slides with the air until a length ahead of the model", () => {
  const p = layTunnel(ahmedMesh(25), { speed: 40, grid: 0, road: true, belt: false });
  const { levels, records } = grow(ahmedMesh(25), p);
  const speeds = new Float32Array(records.buffer);
  const WORDS = records.length / levels.reduce((n, g) => Math.max(n, ...g.parts.map(r => r.end)), 0);
  for (const g of levels)
    for (const { part, start, end } of g.parts) {
      if (part !== 255) continue;
      for (let k = start; k < end; k++) {
        const cell = records[k * WORDS + 13]!;
        const place = g.id.indexOf(cell >> 6);
        const x = p.origin[0] + (4 * ((place % g.n[0]) + g.lo[0]) + (cell & 3) + 0.5) * g.dx;
        expect(speeds[k * WORDS + 10]).toBe(x < p.bounds.lo[0] - p.length ? 1 : 0);
      }
    }
});

test("loads mirror a half model and balance the axles", () => {
  const laid = layOut({ model: "Race car", speed: 180, ride: 40, grid: 0, up: 1, turns: 0, length: 1 });
  laid.mesh.axles = { front: 1, rear: 4 };
  // Pure downforce halfway between the axles, coming and going, with the road's own share left out.
  const at = (down: number): Loads => new Map([[0, { force: [10, -down, 0], moment: [0, 0, -2.5 * down] }], [255, { force: [1e6, 1e6, 0], moment: [0, 0, 0] }]]);
  const samples = [80, 120, 100].map((down, t) => ({ t, loads: at(down) }));
  const loads = average(samples);
  expect(balance(loads, laid.mesh)).toBeCloseTo(0.5, 6);
  const read = readLoads({ laid, readings: [{ cells: 300, loads }], samples })!;
  expect(read.down.value).toBeCloseTo(200, 6);
  expect(read.drag.value).toBeCloseTo(20, 6);
  expect(read.balance!.value).toBeCloseTo(0.5, 6);
  expect(read.efficiency.value).toBeCloseTo(10, 6);
  expect(read.parts.map(p => p.id)).toEqual([0]);
  expect(readLoads({ laid, readings: [], samples })).toBeNull();
});

test("Ahmed tunnel comparisons remove the signed stilt forces with the whole model's grid weights", () => {
  const laid = layOut({ model: "Ahmed 35°", speed: 144, ride: 40, grid: 0, up: 1, turns: 0, length: 1 });
  const half = 0.5 * 1.225 * 40 ** 2 * laid.area / 2;
  const readings = [80, 120, 168, 168].map((cells, i) => {
    const loads: Loads = new Map([
      [0, { force: [0.279 * half, 0.004 * half, 0], moment: [0, 0, 0] }],
      [4, { force: [1 + i, -i, 0], moment: [0, 0, 0] }],
    ]);
    return { cells, loads };
  });
  const figures = readLoads({ laid, readings, samples: [] })!;
  expect(figures.cd.value).toBeGreaterThan(0.279);
  const [cd, cl] = withoutStilts(figures, laid.area)!;
  expect(cd).toBeCloseTo(0.279, 10);
  expect(cl).toBeCloseTo(0.004, 10);
  expect(withoutStilts({ ...figures, parts: [] }, laid.area)).toBeNull();
});

test("the body estimate and its ranges use each grid before adding stilts or road forces", () => {
  const laid = layOut({ model: "Ahmed 25°", speed: 144, ride: 40, grid: 0, up: 1, turns: 0, length: 1 });
  const half = 0.5 * 1.225 * 40 ** 2 * laid.area / 2;
  const cells = [80, 120, 168, 168];
  const cd = [0.36, 0.29, 0.26, 0.28], cl = [0.62, 0.31, 0.41, 0.33];
  const readings = cells.map((n, i) => {
    const loads: Loads = new Map([
      [0, { force: [cd[i]! * half, cl[i]! * half, 0], moment: [0, 0, 0] }],
      [4, { force: [i ** 2, -i, 0], moment: [0, 0, 0] }],
      [255, { force: [100, 100, 0], moment: [0, 0, 0] }],
    ]);
    return { cells: n, loads };
  });
  const [drag, lift] = readLoads({ laid, readings, samples: [] })!.body!;
  const x = estimate(cells, cd, 0.28), y = estimate(cells, cl, Math.hypot(0.28, 0.33));
  expect(drag.value).toBeCloseTo(x.value, 10);
  expect(drag.error).toBeCloseTo(x.error, 10);
  expect(lift.value).toBeCloseTo(y.value, 10);
  expect(lift.error).toBeCloseTo(y.error, 10);
});

test("loads no air could make are told from strong ones", () => {
  const plan = layTunnel(cube(), { speed: 20, grid: 0, road: false, belt: false });
  // A cube's whole front is 0.04 square metres, so a drag coefficient of one is 9.8 N.
  const push = (force: V3, part = 0): Loads => new Map([[part, { force, moment: [0, 0, 0] }]]);
  expect(wild(push([15, 5, 0]), plan)).toBe(false);
  expect(wild(push([-98, 40, 0]), plan)).toBe(true);
  expect(wild(push([NaN, 0, 0]), plan)).toBe(true);
  expect(wild(push([0, 9000, 0], 255), plan)).toBe(false);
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

test("a wheel is found however finely its hub is drawn", () => {
  const car = carMesh(0.04);
  const { center } = car.rotors[1]!;
  // Specks that face along the axle, as brakes and spokes do.
  const hub = Array.from({ length: 40000 }, (_, i) => {
    const [x, y, z] = [center[0] + 0.1 * Math.sin(i), center[1] + 0.1 * Math.cos(i), 0.8];
    return [x, y, z, x + 0.001, y, z, x, y + 0.001, z];
  }).flat();
  const xyz = new Float32Array(car.xyz.length + hub.length);
  xyz.set(car.xyz);
  xyz.set(hub, car.xyz.length);
  const ready = prepareSTL({ ...car, xyz, part: new Uint8Array(xyz.length / 9), names: ["Model"] }, extents(car)[0]);
  expect(ready.rotors).toHaveLength(2);
});

test("air runs further along a surface the further it is from the nose", () => {
  const wing = wingMesh(4);
  const tree = grow(wing, layTunnel(wing, { speed: 40, grid: 1, road: false, belt: false }));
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
  const p = layTunnel(wing, { speed: 40, grid: 2, road: false, belt: false, cell: 0.2 / 290 });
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

test("a worker that takes over from a busy one is told the case first", () => {
  const sent: Job[][] = [];
  const real = globalThis.Worker;
  globalThis.Worker = class {
    jobs: Job[] = [];
    constructor() {
      sent.push(this.jobs);
    }
    postMessage(job: Job) {
      this.jobs.push(job);
    }
    terminate() {}
  } as unknown as typeof Worker;
  try {
    const lay = { model: "Race car" as const, speed: 240, ride: 40, grid: 2, up: 1, turns: 0, length: 5 };
    const worker = builder(() => {});
    worker.ask({ lay });
    worker.ask({ rung: 1, size: 0 });
    expect(sent).toEqual([[{ lay }], [{ lay, again: true }, { rung: 1, size: 0 }]]);
  } finally {
    globalThis.Worker = real;
  }
});

test("only the fixed part of the road applies floor shear and counts distance from its leading edge", () => {
  const mesh = ahmedMesh(25);
  for (const belt of [false, true]) {
    const p = layTunnel(mesh, { speed: 40, grid: 0, road: true, belt });
    const tree = grow(mesh, p);
    const { walls } = pack(tree, p);
    const values = new Float32Array(walls.buffer);
    let fixed = 0;
    for (const g of tree.levels) for (const { part, start, end } of g.parts) {
      for (let k = start; k < end; k++) {
        const flagged = !!(walls[WALL * k]! & FLOOR);
        if (part !== 255 || belt) {
          expect(flagged).toBe(false);
          continue;
        }
        const cell = tree.records[16 * k + 13]!;
        const brick = tree.near[(cell >>> 6) * 28 + 27]!;
        const x = p.origin[0] + (4 * (brick & 4095) + (cell & 3) + 0.5) * g.dx;
        const distance = x - (p.bounds.lo[0] - p.length);
        expect(values[WALL * k + 1]! * g.dx).toBeCloseTo(Math.max(0, distance), 5);
        if (flagged) {
          expect(distance).toBeGreaterThanOrEqual(0);
          fixed++;
        }
      }
    }
    expect(fixed > 0).toBe(!belt);
  }
});
