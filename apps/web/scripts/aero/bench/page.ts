import * as grid from "air-solver/grid";
import { createSolver, solverPipelines } from "air-solver/solver";
import { pack, type Packed, WALL } from "../../../src/live/shaders/AirLab/pack";
import { packCell } from "./packCell";
import { estimate } from "../../../src/live/shaders/AirLab/estimate";
import { average, estimateBody, type Sample, wild } from "../../../src/live/shaders/AirLab/loads";
import { brief, ladder, nextSize, rungAt, work } from "../../../src/live/shaders/AirLab/ladder";
import { frontalArea } from "../../../src/live/shaders/AirLab/mesh";
import { boxTree } from "./box";
import { ahmedSpeeds, drivaer, flows, ghia } from "./cases";

type V3 = [number, number, number];
type Origin = { solver: Awaited<ReturnType<typeof createSolver>>; plan: Plan };
type Plan = grid.Plan;
type Tree = grid.Tree;
const { finest, grow } = grid;
const flow = (name: string) => flows.find(f => f.name === name)!;
// The old solver takes the grid as it was grown.
const isNew = "schedule" in grid;
const plan = grid.layTunnel ?? (grid as unknown as { plan: typeof grid.layTunnel }).plan;
/** Force coefficients at a time in lengths of travel, and how many seconds of solving it took. */
type Trace = { t: number; seconds: number; cd: number; cl: number }[];
export type Result = {
  slant?: (number | null)[];
  /** Streamwise velocity in m/s at the ERCOFTAC stations, in the order below. */
  profile?: (number | null)[];
  found: Record<string, number>;
  /** Drag and lift of each named part of a body, as coefficients of the whole. */
  parts?: Record<string, [number, number]>;
  cells: number;
  memory: number;
  /** Seconds of solving, and cell updates a second with coarse levels counted by their own steps. */
  seconds: number;
  rate: number;
  trace: Trace;
};
/** One grid of a climb. `peak` is what it held while the grid before it was still there. */
type Step = Result & { size: number; peak: number; transfer: number; grown: number };
/** Each load's best estimate and error from every grid so far, the most memory held and the seconds taken. */
type Sum = { value: Record<string, number>; error: Record<string, number>; parts: Record<string, [number, number]>; peak: number; seconds: number };
declare global {
  interface Window {
    adapter: string;
    fitBody(steps: Step[]): ReturnType<typeof estimateBody>;
    climb(name: string, detail: number, first?: number, probe?: boolean): Promise<Step[]>;
    /** What the app would show after these grids. */
    sum(steps: Step[]): Sum;
    bench(name: string, size: number, shift?: [number, number], until?: number, probe?: boolean): Promise<Result>;
  }
}

let gpu: Promise<GPUDevice> | undefined;
const open = () =>
  (gpu ??= (async () => {
    const adapter = (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }))!;
    const { vendor, architecture, device: id, description } = adapter.info;
    window.adapter = [vendor, architecture, id, description].filter(Boolean).join(" ") || "undisclosed";
    const { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage } = adapter.limits;
    const device = await adapter.requestDevice({
      requiredFeatures: (["shader-f16"] as const).filter(f => adapter.features.has(f)),
      requiredLimits: { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage },
    });
    device.onuncapturederror = e => console.error(e.error.message);
    return device;
  })());
const pipes = new Map<boolean, ReturnType<typeof solverPipelines>>();
async function make(p: Plan, t: Tree, from?: Origin) {
  const device = await open();
  if (!pipes.has(p.laminar)) pipes.set(p.laminar, solverPipelines(device, p.laminar));
  return { device, solver: await createSolver(device, p, isNew ? pack(t, p) : (t as unknown as Packed), await pipes.get(p.laminar)!, from), solved: t.solved, tree: t };
}
type Made = Awaited<ReturnType<typeof make>>;

/** Solves for some lengths of travel and returns the seconds it took. */
async function run({ device, solver }: Made, until: number, budget = 3e7) {
  const steps = Math.ceil(until - 1e-6);
  const t0 = performance.now();
  while (solver.step < steps) {
    const enc = device.createCommandEncoder();
    solver.encode(enc, Math.min(budget, (steps - solver.step) * solver.work - 0.5));
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
  }
  return (performance.now() - t0) / 1000;
}
/** Velocity and density deviation of every cell of a one-level box, now. */
async function read({ device, solver, tree }: Made, p: Plan) {
  const enc = device.createCommandEncoder();
  // The old solver starts its mean at zero, so only a full blend shows the latest field.
  solver.average(enc, 1);
  const out = device.createBuffer({ size: solver.mean.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  enc.copyBufferToBuffer(solver.mean, 0, out, 0, out.size);
  device.queue.submit([enc.finish()]);
  await out.mapAsync(GPUMapMode.READ);
  const raw = out.getMappedRange().slice(0);
  out.destroy();
  const g = tree.levels[0]!;
  const data = isNew ? new Int16Array(raw) : new Float32Array(raw);
  const { places } = solver.grid ?? {};
  return (x: number, y: number, z = 0): [number, number, number, number] => {
    const b = (x >> 2) + p.size[0] * ((y >> 2) + p.size[1] * (z >> 2));
    const n = 4 * ((isNew ? places[b]! : g.id[b]!) * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3));
    return [0, 1, 2, 3].map(a => data[n + a]! / (isNew ? 65534 : 1)) as [number, number, number, number];
  };
}
/** A plan for a box of plain cells, one length across `size` of them. */
function boxPlan(size: number, bricks: V3, re: number, lattice: number): Plan {
  const dx0 = 1 / size;
  return {
    levels: 1, dx0, origin: [0, 0, 0], size: bricks, boxes: [], flat: 0, length: 1, reach: 1,
    // All of it is read, so all of it counts as near the model.
    bounds: { lo: [0, 0, 0], hi: bricks.map(n => 4 * n * dx0) as V3 },
    speed: 1, road: false, half: false, belt: 0, lattice, dt: lattice * dx0, through: size / lattice,
    reynolds: re, nu: 1 / re, laminar: true, sponge: false,
  };
}

/** The error in the middle of a decaying vortex sheet against its exact solution. */
async function vortex(size: number, re: number, until: number): Promise<Result> {
  // One vortex pair fills the box, which wraps round.
  const lattice = Math.min(0.05, 1.6 / size);
  const p = boxPlan(size, [size / 4, size / 4, 1], re, lattice);
  const tree = boxTree({ bricks: p.size, dx: p.dx0 }) as unknown as Tree;
  const made = await make(p, tree);
  const k = (2 * Math.PI) / size;
  const exact = (x: number, y: number, fade: number): [number, number, number, number] => {
    const [a, b] = [k * (x + 0.5), k * (y + 0.5)];
    const u = lattice * fade;
    return [u * Math.sin(a) * Math.cos(b), -u * Math.cos(a) * Math.sin(b), 0, 0.75 * u * u * (Math.cos(2 * a) + Math.cos(2 * b))];
  };
  const nu = (lattice * size) / re;
  write(made, p, (x, y) => {
    const m = exact(x, y, 1);
    const [a, b] = [k * (x + 0.5), k * (y + 0.5)];
    // The strain that goes with it, as the stress left after a collision.
    const s = -2 * nu * (1 + m[3]) * k * lattice * Math.cos(a) * Math.cos(b);
    return { m, xx: s, yy: -s };
  });
  const before = await read(made, p);
  const steps = Math.round(until * p.through);
  const seconds = await run(made, steps);
  const at = await read(made, p);
  const done = made.solver.step;
  const fade = Math.exp(-2 * nu * k * k * done);
  let off = 0, all = 0, mass = 0, was = 0, energy = 0, first = 0;
  const push = [0, 0];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const m = at(x, y), e = exact(x, y, fade), b = before(x, y);
      off += (m[0] - e[0]) ** 2 + (m[1] - e[1]) ** 2;
      all += e[0] ** 2 + e[1] ** 2;
      energy += m[0] ** 2 + m[1] ** 2;
      first += b[0] ** 2 + b[1] ** 2;
      mass += m[3];
      was += b[3];
      push[0]! += m[0];
      push[1]! += m[1];
    }
  const n = size * size;
  // Viscosity as the decay shows it, against the one asked for.
  const seen = -Math.log(energy / first) / (4 * k * k * done);
  return finish(made, seconds, [], {
    error: Math.sqrt(off / all),
    viscosity: Math.abs(seen / nu - 1),
    "mass drift": Math.abs(mass - was) / n,
    "momentum drift": Math.hypot(...push) / n / lattice,
  });
}
/** Sets a one-level box's state. */
function write({ device, solver, tree }: Made, p: Plan, of: (x: number, y: number, z: number) => { m: [number, number, number, number]; xx: number; yy: number }) {
  const s = solver as unknown as { cells?: GPUBuffer; spot?: (l: number) => { base: number; head: number }; pops?: GPUBuffer; vels?: GPUBuffer[] };
  const g = tree.levels[0]!;
  const N = tree.bricks * 64;
  const cells = s.cells && new Uint32Array(s.cells.size / 4),
    half = !s.cells && s.pops!.size === 38 * N,
    pops = half ? new Float16Array(19 * N) : new Float32Array(s.cells ? 0 : 19 * N),
    flow = new Float16Array(s.cells ? 0 : 6 * N);
  const C = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1], [0, 1, 1], [0, -1, -1], [0, 1, -1], [0, -1, 1]] as V3[];
  for (let z = 0; z < 4 * p.size[2]; z++)
    for (let y = 0; y < 4 * p.size[1]; y++)
      for (let x = 0; x < 4 * p.size[0]; x++) {
        const id = g.id[(x >> 2) + p.size[0] * ((y >> 2) + p.size[1] * (z >> 2))]!,
          c = (x & 3) + 4 * (y & 3) + 16 * (z & 3);
        const { m, xx, yy } = of(x, y, z);
        // What is kept is the part of it that outlives the collision.
        const nu = (p.nu * p.lattice) / p.dx0,
          keep = 1 - 1 / (0.5 + 3 * nu);
        if (cells) {
          const at = (s.spot!(0).base + id - 1) * 320 + c;
          packCell(m, [xx * (0.5 + 3 * nu) / nu / 3 * keep, yy * (0.5 + 3 * nu) / nu / 3 * keep, 0, 0, 0], 0).forEach((w, i) => (cells[at + 64 * i] = w));
          continue;
        }
        const n = id * 64 + c;
        flow.set(m, 6 * n);
        const scale = ((0.5 + 3 * nu) / nu / 3) * keep;
        C.forEach(([a, b, d], q) => {
          const w = q === 0 ? 1 / 3 : q < 7 ? 1 / 18 : 1 / 36;
          const cu = 3 * (a * m[0] + b * m[1] + d * m[2]);
          const f = w * (m[3] + (1 + m[3]) * (cu + cu * cu / 2 - 1.5 * (m[0] ** 2 + m[1] ** 2 + m[2] ** 2)) + 4.5 * scale * ((a * a - d * d) * xx + (b * b - d * d) * yy));
          pops[(id * 19 + q) * 64 + c] = 4096 * f;
        });
      }
  if (cells) return device.queue.writeBuffer(s.cells!, 0, cells);
  device.queue.writeBuffer(s.pops!, 0, pops as Float32Array<ArrayBuffer>);
  for (const v of s.vels!) device.queue.writeBuffer(v, 0, flow as unknown as Float32Array<ArrayBuffer>);
}

/** A lid drags the air of a square box round. */
async function cavity(size: number, re: number, until: number): Promise<Result> {
  // One layer of wall cells goes round the box, inside whole bricks.
  const n = Math.ceil((size + 2) / 4);
  const p = boxPlan(size, [n, n, 1], re, 0.1);
  const lid = (y: number) => y >= size + 1;
  const tree = boxTree({ bricks: p.size, dx: p.dx0, solid: (x, y) => x < 1 || y < 1 || x > size || lid(y), moving: (_, y) => (lid(y) ? [isNew ? 1 : p.lattice, 0, 0] : [0, 0, 0]) }) as unknown as Tree;
  const made = await make(p, tree);
  write(made, p, () => ({ m: [0, 0, 0, 0], xx: 0, yy: 0 }));
  const seconds = await run(made, until * p.through);
  const at = await read(made, p);
  // Up the middle, between the two columns either side of it.
  const u = (y: number) => (at(size / 2, y)[0] + at(size / 2 + 1, y)[0]) / 2 / p.lattice;
  let off = 0;
  ghia.y.forEach((y, i) => {
    const h = y * size + 0.5,
      b = Math.max(1, Math.min(size - 1, Math.floor(h)));
    off += (u(b) + (h - b) * (u(b + 1) - u(b)) - ghia.u[re]![i]!) ** 2;
  });
  return finish(made, seconds, [], { error: Math.sqrt(off / ghia.y.length) });
}

/** A channel doubles in height at a step, and the air meets the floor again further on. */
async function step(size: number, re: number, until: number): Promise<Result> {
  const before = 20 * size,
    long = Math.ceil((before + 30 * size) / 4),
    high = Math.ceil((2 * size + 2) / 4);
  // The Reynolds number goes by the mean speed and twice the inlet's height, which is the step's too.
  const p = boxPlan(size, [long, high, 1], re / 2, 0.05);
  const solid = (x: number, y: number) => y < 1 || y > 2 * size || (y <= size && x < before);
  const tree = boxTree({ bricks: p.size, dx: p.dx0, solid, ends: true }) as unknown as Tree;
  const made = await make(p, tree);
  const seconds = await run(made, until * p.through);
  const at = await read(made, p);
  // The mean speed across the inlet channel, which walls may have changed from the one asked for.
  let mean = 0;
  for (let y = size + 1; y <= 2 * size; y++) mean += at(before - 2 * size, y)[0] / size / p.lattice;
  let meets = NaN;
  for (let x = before + Math.ceil(size / 2); x < 4 * long - 2; x++) {
    const [a, b] = [at(x, 1)[0], at(x + 1, 1)[0]];
    if (a < 0 && b >= 0) meets = (x + 0.5 + a / (a - b) - before) / size;
  }
  return finish(made, seconds, [], { reattachment: meets, inflow: mean });
}

/**
 * Air at 40 m/s over a bare floor three metres long, in turbulent flow with the card's law of the wall. The momentum
 * the floor has taken a metre along, against that of a turbulent plate, 0.036 x / Re^0.2. `size` is cells to a metre.
 */
async function floor(size: number, re: number, until: number): Promise<Result> {
  const speed = 40;
  const p: Plan = { ...boxPlan(size, [Math.ceil((3 * size) / 4), Math.ceil(size / 8), 1], re, 0.08), speed, dt: 0.08 / size / speed, nu: speed / re, road: true, laminar: false };
  const high = 4 * p.size[1];
  // The lid goes with the stream, so only the floor holds the air back.
  const tree = boxTree({ bricks: p.size, dx: p.dx0, solid: (_, y) => y < 0 || y >= high, moving: (_, y) => [y < 0 ? 0 : isNew ? 1 : p.lattice, 0, 0], ends: true, run: x => x }) as unknown as Tree;
  const made = await make(p, tree);
  const seconds = await run(made, until * p.through);
  const at = await read(made, p);
  const open = Math.floor(0.6 * high);
  const stream = at(size, open)[0];
  let taken = 0;
  for (let y = 0; y < open; y++) {
    const u = at(size, y)[0] / stream;
    taken += (u * (1 - u)) / size;
  }
  return finish(made, seconds, [], { thickness: taken / (0.036 * re ** -0.2), lowest: at(size, 0)[0] / stream });
}

/** Mean streamwise speed in the symmetry plane. Coordinates in mm from the tail and above the road. */
async function centreline({ device, solver }: Made, p: Plan) {
  const { windows, levels, places } = solver.grid;
  const indices: number[] = [];
  const stations = ahmedSpeeds.map(([x, h]) => {
    for (let l = levels.length - 1; l >= 0; l--) {
      const { dx } = levels[l]!, { lo, n, at } = windows[l]!;
      const u = (p.bounds.hi[0] + x / 1000 - p.origin[0]) / dx - 0.5, v = (h / 1000 - p.origin[1]) / dx - 0.5;
      // Mirroring about z = 0 gives both sides the speed of the first layer.
      const cell = (i: number, j: number) => {
        const a = (i >> 2) - lo[0], b = (j >> 2) - lo[1];
        if (a < 0 || b < 0 || a >= n[0] || b >= n[1] || lo[2] !== 0) return -1;
        const brick = places[at + a + n[0] * b]!;
        return 64 * brick + (i & 3) + 4 * (j & 3);
      };
      const i = Math.floor(u), j = Math.floor(v);
      const ids = [cell(i, j), cell(i + 1, j), cell(i, j + 1), cell(i + 1, j + 1)];
      if (ids.some(k => k < 0)) continue;
      const start = indices.length;
      indices.push(...ids);
      return { start, a: u - i, b: v - j };
    }
    return null;
  });
  if (!indices.length) return stations.map(() => null);
  const data = await samples(device, solver.mean, indices);
  return stations.map(s => {
    if (!s) return null;
    const { start, a, b } = s;
    for (let i = start; i < start + 4; i++) if (data[4 * i + 3] === -32768) return null;
    const row = (i: number) => (1 - a) * data[4 * i]! + a * data[4 * (i + 1)]!;
    return ((1 - b) * row(start) + b * row(start + 2)) * p.speed / (65534 * p.lattice);
  });
}

async function samples(device: GPUDevice, mean: GPUBuffer, indices: number[]) {
  const out = device.createBuffer({ size: 8 * indices.length, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const enc = device.createCommandEncoder();
    indices.forEach((n, i) => enc.copyBufferToBuffer(mean, 8 * n, out, 8 * i, 8));
    device.queue.submit([enc.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    return new Int16Array(out.getMappedRange().slice(0));
  } finally {
    out.destroy();
  }
}

/** Mean speed along the Ahmed slant in its centre strip, from roof to base. Positive is downhill. */
async function slantSpeed({ device, solver, tree }: Made, p: Plan, part: number) {
  const { shown, walls } = solver.grid;
  const places = new Map(Array.from(shown, (b, i) => [b, i] as const));
  const points = [];
  const geometry = new Float32Array(tree.records.buffer);
  for (const g of tree.levels) {
    for (const span of g.parts) {
      if (span.part !== part) continue;
      for (let k = span.start; k < span.end; k++) {
        const cell = tree.records[16 * k + 13]!;
        const brick = tree.near[28 * (cell >> 6) + 27]!;
        const z = p.origin[2] + (4 * (brick >>> 22) + ((cell >> 4) & 3) + 0.5) * g.dx;
        if (z > 0.2 * p.bounds.hi[2]) continue;
        const x = p.origin[0] + (4 * (brick & 4095) + (cell & 3) + 0.5) * g.dx;
        const packed = walls[WALL * k + 7]!;
        const at = places.get(packed >>> 6);
        if (at === undefined) continue;
        points.push({ x, index: at * 64 + (packed & 63), nx: geometry[16 * k + 6]!, ny: geometry[16 * k + 7]! });
      }
    }
  }
  if (!points.length) return [];
  const lo = Math.min(...points.map(q => q.x)), hi = Math.max(...points.map(q => q.x));
  const bins = Array.from({ length: 5 }, () => ({ sum: 0, count: 0 }));
  const data = await samples(device, solver.mean, points.map(q => q.index));
  points.forEach(({ x, nx, ny }, i) => {
    const bin = bins[Math.min(4, Math.floor(5 * (x - lo) / Math.max(hi - lo, 1e-9)))]!;
    bin.sum += (ny * data[4 * i]! - nx * data[4 * i + 1]!) / (65534 * p.lattice);
    bin.count++;
  });
  return bins.map(b => b.count ? b.sum / b.count : null);
}

/** Loads on a body in the open grid the card uses. */
async function body(f: (typeof flows)[number], size: number, shift: number[] = [], from?: Origin, keep?: (o: Origin) => void, probe = false): Promise<Result> {
  const mesh = f.mesh!();
  const t = f.turbulent;
  let p: Plan;
  if (t) p = plan(mesh, { speed: t.speed, grid: 1, road: t.road, belt: !!mesh.axles, cell: longest(mesh.xyz) / size });
  else if (f.kind === "body") p = slowly(plan(mesh, { speed: 1, grid: 1, road: false, belt: false, cell: 1 / size, nu: 1 / f.re, laminar: true }));
  else p = across(size, f.re);
  shift.forEach((s, a) => (p.origin[a] = p.origin[a]! + s * finest(p)));
  const tree = grow(mesh, p);
  const made = await make(p, tree, from);
  const slant = probe ? mesh.names.indexOf("Slant") : -1;
  from?.solver.dispose();
  const area = f.kind === "cylinder" ? p.size[2] * 4 * p.dx0 : (t?.area ?? frontalArea(mesh)) / (mesh.half ? 2 : 1);
  const unit = 1 / (0.5 * 1.225 * p.speed ** 2 * area);
  const trace: Trace = [];
  const readings: Sample[] = [];
  const parts: NonNullable<Result["parts"]> = {};
  let read = 0,
    seconds = 0;
  const every = f.kind === "cylinder" ? 0.1 : 0.125;
  for (let next = every; next <= f.until + 1e-9; next += every) {
    seconds += await run(made, next * p.through);
    const t = made.solver.step / p.through;
    if (t >= f.from) {
      read++;
      // The card measures pressure relative to the upstream cell in the running mean.
      if (isNew && f.turbulent) {
        const enc = made.device.createCommandEncoder();
        made.solver.average(enc, 1 / read);
        made.device.queue.submit([enc.finish()]);
      }
    }
    const got = await made.solver.loads();
    if (!got || !got.parts.size || ![...got.parts.values()].every(l => [...l.force, ...l.moment].every(Number.isFinite))) {
      throw Error(`${f.name} at ${size} cells has missing or invalid loads at ${t} lengths`);
    }
    if (keep && t >= f.from) readings.push({ t, loads: got.parts });
    let cd = 0,
      cl = 0;
    for (const [part, l] of got.parts) {
      if (part === 255) continue;
      cd += l.force[0] * unit;
      cl += l.force[1] * unit;
      if (t < f.from) continue;
      const sum = (parts[mesh.names[part]!] ??= [0, 0]);
      sum[0] += l.force[0] * unit;
      sum[1] += l.force[1] * unit;
    }
    trace.push({ t, seconds, cd, cl });
  }
  const late = trace.filter(s => s.t >= f.from);
  if (!late.length || !late.every(s => Number.isFinite(s.cd) && Number.isFinite(s.cl))) throw Error(`${f.name} at ${size} cells has no usable load average`);
  if (keep && wild(average(readings), p)) throw Error(`${f.name} at ${size} cells exceeded the card's stability limit`);
  const mean = (k: "cd" | "cl") => late.reduce((sum, s) => sum + s[k], 0) / late.length;
  const found: Record<string, number> = { Cd: mean("cd"), Cl: mean("cl") };
  if (f.known.some(k => k.of === "St")) {
    // Between the first and last times the lift turns upward through its mean.
    const ups: number[] = [];
    late.forEach((s, i) => {
      const was = late[i - 1];
      if (was && was.cl < found.Cl! && s.cl >= found.Cl!) ups.push(was.t + ((found.Cl! - was.cl) / (s.cl - was.cl)) * (s.t - was.t));
    });
    found.St = (ups.length - 1) / (ups[ups.length - 1]! - ups[0]!);
  }
  for (const sum of Object.values(parts)) sum.forEach((v, a) => (sum[a] = v / read));
  const probes = slant >= 0 ? { slant: await slantSpeed(made, p, slant), profile: f.name === "Ahmed 25" ? await centreline(made, p) : undefined } : {};
  if (!keep) return { ...finish(made, seconds, trace, found), parts, ...probes };
  keep({ solver: made.solver, plan: p });
  return { ...tell(made, seconds, trace, found), parts, ...probes };
}
const longest = (xyz: Float32Array) => {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < xyz.length; i += 3) [lo, hi] = [Math.min(lo, xyz[i]!), Math.max(hi, xyz[i]!)];
  const across = [1, 2].map(a => {
    let [l, h] = [Infinity, -Infinity];
    for (let i = a; i < xyz.length; i += 3) [l, h] = [Math.min(l, xyz[i]!), Math.max(h, xyz[i]!)];
    return h - l;
  });
  return Math.max(hi - lo, Math.sqrt(across[0]! * across[1]!));
};
/** Laminar flows run at half the speed of sound the card allows: they have no other way to be fast. */
const slowly = (p: Plan): Plan => ({ ...p, lattice: 0.06, dt: (0.06 * p.dx0) / p.speed, through: p.length / p.dx0 / 0.06 });
/**
 * A wide tunnel, one coarse brick deep, round a cylinder a metre thick. It has no sponges, which would fill so
 * shallow a tunnel, and its cylinder sits a little off the middle so that something tips the wake into shedding.
 */
function across(size: number, re: number): Plan {
  const levels = 4,
    dx0 = 2 ** (levels - 1) / size,
    brick = 4 * dx0;
  const tall = Math.ceil(20 / brick);
  const origin: V3 = [-Math.ceil(15 / brick) * brick, 0.2 / size - tall * brick, 0];
  const near = (a: number, b: number, c: number): [V3, V3] => [[-a, -c, 0], [b, c, brick]];
  return slowly({
    levels, dx0, origin,
    size: [Math.ceil(15 / brick) + Math.ceil(35 / brick), 2 * tall, 1],
    boxes: [
      { level: 3, box: near(0.8, 1.5, 0.8) },
      { level: 2, box: near(1.5, 6, 1.5) },
      { level: 1, box: near(3, 20, 3) },
    ],
    flat: levels - 1, length: 1, reach: 6,
    bounds: { lo: [-0.5, -0.5, 0], hi: [0.5, 0.5, brick] },
    speed: 1, road: false, half: true, belt: 0, lattice: 0, dt: 0, through: 0, reynolds: re, nu: 1 / re, laminar: true, sponge: false,
  });
}
const tell = ({ solver, solved }: Made, seconds: number, trace: Trace, found: Record<string, number>): Result => ({ found, cells: solved, memory: solver.memory, seconds, rate: (solver.step * solver.work) / seconds, trace });
function finish(made: Made, seconds: number, trace: Trace, found: Record<string, number>): Result {
  const out = tell(made, seconds, trace, found);
  made.solver.dispose();
  return out;
}
/**
 * Climbs as the app does when its detail is left to it, each grid starting from the air the last one moved.
 * `first` starts from another place on the list of seats, for an independent go.
 */
window.climb = async (name, detail, first = 0, probe = false) => {
  const f = name === drivaer.name ? drivaer : flow(name);
  if (f === drivaer && !f.mesh) {
    const xyz = new Float32Array(await (await fetch("/drivaer/xyz")).arrayBuffer());
    const part = new Uint8Array(await (await fetch("/drivaer/parts")).arrayBuffer());
    f.mesh = () => ({ xyz, part, names: ["Body", "Front wheels", "Rear wheels"], half: true, rotors: [] });
  }
  const mesh = f.mesh!();
  const path = ladder(mesh, detail, f.turbulent!.road, first);
  let at = 0,
    from: Origin | undefined,
    spent = 0,
    pace = 0;
  const out: Step[] = [];
  for (let k = 0; !k || pace * work(path, k, at) < brief(spent); k++) {
    const { cell, seat, from: start, until } = rungAt(path, k, at);
    const finer = nextSize(path, k, at, spent, pace);
    const held = from?.solver.memory ?? 0;
    const size = longest(mesh.xyz) / cell;
    const t0 = performance.now();
    const got = await body({ ...f, from: start, until }, size, seat, from, o => (from = o), probe);
    const transfer = from!.solver.transferBytes;
    if (!Number.isFinite(transfer)) throw Error("Missing transfer buffer size");
    out.push({ ...got, size, transfer, peak: held + got.memory + transfer, grown: (performance.now() - t0) / 1000 - got.seconds });
    spent += got.seconds;
    pace = got.seconds / work(path, k, at);
    at = finer;
  }
  from?.solver.dispose();
  return out;
};
window.fitBody = steps => estimateBody(steps.map(s => s.size), steps.map(s => {
  const [x, y] = s.parts!.Stilts!;
  return [s.found.Cd! - x, s.found.Cl! - y];
}));
window.sum = steps => {
  const { Cd, Cl } = steps[steps.length - 1]!.found;
  const read = (of: string, size: number) => estimate(steps.map(s => s.size), steps.map(s => s.found[of]!), size);
  const drag = read("Cd", Math.abs(Cd!)),
    lift = read("Cl", Math.hypot(Cd!, Cl!));
  // As on the card, each part takes the whole model's weight on that grid.
  const parts: Sum["parts"] = {};
  steps.forEach((step, i) => {
    for (const [name, [cd, cl]] of Object.entries(step.parts!)) {
      const part = (parts[name] ??= [0, 0]);
      part[0] += drag.weights[i]! * cd;
      part[1] += lift.weights[i]! * cl;
    }
  });
  return { value: { Cd: drag.value, Cl: lift.value }, error: { Cd: drag.error, Cl: lift.error }, parts, peak: Math.max(...steps.map(s => s.peak)), seconds: steps.reduce((all, s) => all + s.seconds, 0) };
};
window.bench = (name, size, shift, until, probe) => {
  const given = flow(name);
  const f = until ? { ...given, until, from: Math.min(given.from, until / 2) } : given;
  if (f.kind === "vortex") return vortex(size, f.re, f.until);
  if (f.kind === "cavity") return cavity(size, f.re, f.until);
  if (f.kind === "step") return step(size, f.re, f.until);
  if (f.kind === "floor") return floor(size, f.re, f.until);
  return body(f, size, shift, undefined, undefined, probe && isNew);
};
