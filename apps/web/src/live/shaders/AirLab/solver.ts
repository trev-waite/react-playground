import { WORDS } from "./cellState";
import { type Plan, TooFine } from "./grid";
import { openCells, type Packed, WALL } from "./pack";
import { inheritShader, reduceShader, sideShader, stepShader } from "./solverShaders";
import type { V3 } from "./vectors";

/** Bytes a solver holds for a grid, near enough to tell whether there is room for it. */
export const bytes = (t: Packed) =>
  4 * WORDS * (64 * t.levels.reduce((n, g) => n + g.cap, 0) + t.held) + 8 * t.means + 1.75 * t.walls.byteLength + t.near.byteLength + t.tags.byteLength + t.levels.reduce((n, g) => n + g.fill.cells.byteLength + g.fold.cells.byteLength, 0);

export type Loads = Map<number, { force: V3; moment: V3 }>;
/** A solver whose air another starts from, and the tunnel it runs. */
type Origin = { solver: { grid: Packed; cells: GPUBuffer; spot(l: number): { base: number; head: number }; finish(): void }; plan: Plan };
export type Solver = Awaited<ReturnType<typeof createSolver>>;
type SolverPipes = Awaited<ReturnType<typeof solverPipelines>>;

export const outOfMemory = () => new TooFine("This GPU ran out of memory. Lower the detail.");

// Uniform bindings with a moving offset start this far apart.
const APART = 256;

/** Compiles the solver's shaders without holding up the page. Every case on a device shares them. */
export async function solverPipelines(device: GPUDevice, laminar = false) {
  const compile = async (code: string, label: string) => {
    const module = device.createShaderModule({ code, label });
    const info = await module.getCompilationInfo();
    for (const m of info.messages) if (m.type === "error") throw Error(`${label} ${m.lineNum}:${m.linePos} ${m.message}`);
    return module;
  };
  const layout = (kinds: (GPUBufferBindingType | "moving")[]) =>
    device.createBindGroupLayout({
      entries: kinds.map((kind, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: kind === "moving" ? { type: "uniform", hasDynamicOffset: true } : { type: kind } })),
    });
  const field = layout(["storage", "read-only-storage", "read-only-storage", "read-only-storage", "storage", "uniform", "uniform"]),
    stepL = layout(["moving", "moving"]),
    sideL = layout(["moving", "moving", "moving", "read-only-storage"]),
    meanL = layout(["storage", "read-only-storage"]),
    fromL = layout(["moving", "uniform", "read-only-storage", "read-only-storage"]);
  const [plainM, wallM, sideM, inheritM, reduceM] = await Promise.all([compile(stepShader(false, laminar), "plain step"), compile(stepShader(true, laminar), "wall step"), compile(sideShader(laminar), "exchange"), compile(inheritShader(laminar), "inherit"), compile(reduceShader, "loads")]);
  const pipe = (module: GPUShaderModule, entryPoint: string, groups?: GPUBindGroupLayout[], constants?: Record<string, number>) =>
    device.createComputePipelineAsync({ layout: groups ? device.createPipelineLayout({ bindGroupLayouts: groups }) : "auto", compute: { module, entryPoint, constants } });
  const [plain, wall, fill, fillClear, fold, foldClear, start, settle, average, averageSeams, inherit, reduce] = await Promise.all([
    pipe(plainM, "step", [field, stepL]),
    pipe(wallM, "step", [field, stepL]),
    pipe(sideM, "fill", [field, sideL]),
    pipe(sideM, "fill", [field, sideL], { clear: 1 }),
    pipe(sideM, "fold", [field, sideL]),
    pipe(sideM, "fold", [field, sideL], { clear: 1 }),
    pipe(sideM, "start", [field, sideL]),
    pipe(sideM, "settle", [field, sideL]),
    pipe(sideM, "average", [field, sideL, meanL]),
    pipe(sideM, "averageSeams", [field, sideL, meanL]),
    pipe(inheritM, "inherit", [field, fromL]),
    pipe(reduceM, "reduce"),
  ]);
  return { laminar, field, stepL, sideL, meanL, fromL, plain, wall, fill, fillClear, fold, foldClear, start, settle, average, averageSeams, inherit, reduce };
}

/**
 * Sparse multi-level D3Q19 solver. Level l runs 2^l steps per level-0 step. Its ghost cells read
 * the parent before every second step, and the parent's read back from it after. It starts from the air
 * another solver has moved, if one is given, and otherwise from an even stream.
 */
export async function createSolver(device: GPUDevice, p: Plan, t: Packed, pipes: SolverPipes, from?: Origin) {
  const { limits } = device;
  from?.solver.finish();
  // Every level's own bricks with the room its step moves into, then the ghost cells.
  let bricks = 0;
  const bases = t.levels.map(g => (bricks += g.cap) - g.cap);
  const held = 4 * WORDS * (64 * bricks + t.held);
  if (held > Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)) throw new TooFine("This GPU cannot hold a grid that fine. Lower the detail.");
  // Everything below is made in one go, so the scope sees all of it and nothing else.
  device.pushErrorScope("out-of-memory");
  const owned: GPUBuffer[] = [];
  const dispose = () => {
    for (const b of owned) b.destroy();
  };
  const buffer = (size: number, usage: number = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC) => {
    const b = device.createBuffer({ size: Math.max(64, Math.ceil(size / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    owned.push(b);
    return b;
  };
  const upload = (data: Uint32Array) => {
    const b = buffer(data.byteLength);
    if (data.byteLength) device.queue.writeBuffer(b, 0, data as Uint32Array<ArrayBuffer>);
    return b;
  };
  /** Uniform blocks of whole numbers followed by floats, each at its own offset of one buffer. */
  const blocks = (list: [number[], number[]][]) => {
    const d = new ArrayBuffer(APART * list.length);
    list.forEach(([ints, floats], i) => {
      new Uint32Array(d, i * APART).set(ints);
      new Float32Array(d, i * APART + 4 * ints.length).set(floats);
    });
    const b = buffer(d.byteLength, GPUBufferUsage.UNIFORM);
    device.queue.writeBuffer(b, 0, d);
    return b;
  };
  const cells = buffer(held),
    tags = upload(t.tags),
    near = upload(t.near),
    walls = upload(t.walls);
  const records = t.walls.length / WALL;
  const state = buffer(24 * records);
  const mean = buffer(8 * t.means);
  const live = buffer(16, GPUBufferUsage.UNIFORM);
  const nu0 = (p.nu * p.lattice) / (p.speed * p.dx0);
  const bind = (layout: GPUBindGroupLayout, list: (GPUBuffer | [GPUBuffer, number])[]) =>
    device.createBindGroup({ layout, entries: list.map((b, binding) => ({ binding, resource: Array.isArray(b) ? { buffer: b[0], size: b[1] } : { buffer: b } })) });
  const world = buffer(16, GPUBufferUsage.UNIFORM);
  device.queue.writeBuffer(world, 0, new Uint32Array([t.own, t.rows, 64 * WORDS * bricks]));
  const field = bind(pipes.field, [cells, tags, near, walls, state, live, world]);
  const nothing = buffer(64);

  // Where each level's bricks are goes round so many places, one a step; every place has its block.
  const blocksOf: [number[], number[]][] = [],
    sides: { count: number; blend: number; first: number }[] = [],
    cuts: [number[], number[]][] = [];
  const side = (count: number, blend: number, first = 0) => APART * (sides.push({ count, blend, first }) - 1);
  let seen = 0,
    seamed = 64 * t.shown.length;
  const levels = t.levels.map((g, l) => {
    const { shift, cap } = g;
    const reach = p.reach / g.dx;
    const heads = [0];
    for (let h = cap - shift; h !== 0; h = (h + cap - shift) % cap) heads.push(h);
    const first = blocksOf.length;
    for (const h of heads)
      blocksOf.push([
        [g.first, g.own, cap, h, (h + cap - shift) % cap, bases[l]!, p.road ? 1 : 0, ...p.size.map(s => 4 * s * 2 ** l)],
        // Sponge depths in cells; they sit well clear of the model and only touch the coarse levels.
        [2 ** l, p.sponge && l < 3 ? 0.1 / 2 ** l : 0, 0.6 * reach, reach, 0.6 * reach],
      ]);
    const slices = g.slices.map(({ plain, wall, done }) => ({
      done,
      parts: [
        { pipe: pipes.plain, count: plain.count, at: APART * (cuts.push([[plain.at, plain.count], []]) - 1), cost: 64 },
        // A wall cell costs about twice a plain one.
        { pipe: pipes.wall, count: wall.count, at: APART * (cuts.push([[wall.at, wall.count], []]) - 1), cost: 128 },
      ].filter(c => c.count),
    }));
    const counts = { fill: g.fill.cells.length / 2, fold: g.fold.cells.length / 2 };
    // The level's bricks in the mean, and its cells at the seams.
    const from = seen,
      seams = seamed;
    while (seen < t.shown.length && t.shown[seen]! < g.first + g.own) seen++;
    seamed += counts.fold;
    return {
      ...g,
      l,
      slices,
      counts,
      /** Offset of the block that says where this level's bricks are now. */
      at: () => APART * (first + (level(l).step % heads.length)),
      shown: seen - from,
      sides: { fill: side(counts.fill, 1), fold: side(counts.fold, 1), start: side(g.own, 1), mean: side(seen - from, 1, from), seams: side(counts.fold, 1, seams) },
      exchanges: {
        fill: [
          { pipe: pipes.fillClear, count: g.fill.clear, at: side(g.fill.clear, 4 / 3) },
          { pipe: pipes.fill, count: counts.fill - g.fill.clear, at: side(counts.fill - g.fill.clear, 4 / 3, g.fill.clear) },
        ],
        fold: [
          { pipe: pipes.foldClear, count: g.fold.clear, at: side(g.fold.clear, 1) },
          { pipe: pipes.fold, count: counts.fold - g.fold.clear, at: side(counts.fold - g.fold.clear, 1, g.fold.clear) },
        ],
      },
      step: 0,
      counted: 0,
      // Bricks the step under way has moved so far.
      done: 0,
    };
  });
  const level = (l: number) => levels[l]!;
  const levelB = blocks(blocksOf),
    sideB = blocks(sides.map(s => [[s.count], [s.blend]])),
    cutB = blocks(cuts);
  sides.forEach((s, i) => device.queue.writeBuffer(sideB, APART * i + 16, new Uint32Array([s.first])));
  const stepG = bind(pipes.stepL, [[levelB, 64], [cutB, 16]]);
  const sideG = (list: GPUBuffer) => bind(pipes.sideL, [[levelB, 64], [levelB, 64], [sideB, 32], list]);
  const exchange = levels.map(g => ({ fill: sideG(upload(g.fill.cells)), fold: sideG(upload(g.fold.cells)) }));
  const bare = sideG(nothing),
    meanG = bind(pipes.meanL, [mean, upload(t.shown)]);

  const chunks = 64;
  const sums = levels.flatMap(g => g.parts.map(q => ({ l: g.l, ...q })));
  const partial = buffer(sums.length * chunks * 32);
  const partialRead = buffer(partial.size + 16, GPUBufferUsage.MAP_READ);
  const ranges = upload(new Uint32Array(sums.flatMap(q => [q.start, q.end, chunks, 0])));
  const reduceG = device.createBindGroup({ layout: pipes.reduce.getBindGroupLayout(0), entries: [near, walls, state, partial, ranges].map((b, binding) => ({ binding, resource: { buffer: b } })) });

  /** Binds another solver's cells to start from, and how they lie under these. */
  const brief: GPUBuffer[] = [];
  function origin({ solver, plan }: Origin) {
    const { grid } = solver;
    const at = grid.atlas.length;
    const d = new ArrayBuffer(32 + 48 * 12),
      f = new Float32Array(d),
      u = new Uint32Array(d);
    f.set([...p.origin.map((o, a) => (o - plan.origin[a]!) / plan.dx0), p.dx0 / plan.dx0]);
    u.set([grid.levels.length, at], 4);
    f[6] = p.lattice / plan.lattice;
    f[7] = (2 * Math.PI * plan.dx0) / p.reach;
    grid.windows.forEach((w, l) => {
      const { first, own, cap } = grid.levels[l]!,
        spot = solver.spot(l);
      u.set([first, own, cap, spot.head, ...w.lo, spot.base, ...w.n, w.at], 8 + 12 * l);
    });
    const map = new Uint32Array(at + 2 * grid.own);
    map.set(new Uint32Array(grid.atlas.buffer, grid.atlas.byteOffset, at));
    map.set(openCells(grid), at);
    const lies = device.createBuffer({ size: d.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      maps = device.createBuffer({ size: map.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(lies, 0, d);
    device.queue.writeBuffer(maps, 0, map);
    brief.push(lies, maps);
    return device.createBindGroup({ layout: pipes.fromL, entries: [{ buffer: levelB, size: 64 }, { buffer: lies }, { buffer: solver.cells }, { buffer: maps }].map((resource, binding) => ({ binding, resource })) });
  }
  const dispatch = (pass: GPUComputePassEncoder, groups: number) => {
    if (groups) pass.dispatchWorkgroups(Math.min(groups, 32768), Math.ceil(groups / 32768));
  };
  const ease = () => {
    // Walls have long come to rest in air that was already moving.
    const s = from ? 1 : Math.min(1, level(0).step / (0.2 * p.through));
    device.queue.writeBuffer(live, 0, new Float32Array([nu0, p.lattice, s * s * (3 - 2 * s), 0.15 ** 2]));
  };
  ease();
  {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, field);
    const old = from && origin(from);
    for (const g of levels) {
      if (old) {
        pass.setPipeline(pipes.inherit);
        pass.setBindGroup(1, old, [g.at()]);
      } else {
        pass.setPipeline(pipes.start);
        pass.setBindGroup(1, bare, [g.at(), g.at(), g.sides.start]);
      }
      dispatch(pass, g.own);
      pass.setPipeline(pipes.settle);
      for (const kind of ["fill", "fold"] as const) {
        pass.setBindGroup(1, exchange[g.l]![kind], [g.at(), g.at(), g.sides[kind]]);
        dispatch(pass, Math.ceil(g.counts[kind] / 64));
      }
    }
    // Ghosts first meet the air beside them here; until now they held the free stream.
    if (old) for (const kind of ["fold", "fill"] as const) for (const g of kind === "fold" ? [...levels].reverse() : levels) if (g.counts[kind]) {
      pass.setPipeline(pipes[kind]);
      pass.setBindGroup(1, exchange[g.l]![kind], [g.at(), level(kind === "fold" ? g.l + 1 : g.l - 1).at(), g.sides[kind]]);
      dispatch(pass, Math.ceil(g.counts[kind] / 64));
    }
    pass.end();
    device.queue.submit([enc.finish()]);
    for (const b of brief) b.destroy();
  }

  // Yields the cells each dispatch updates so a frame can stop part-way through a level-0 step.
  let pass: GPUComputePassEncoder | undefined;
  function trade(kind: "fill" | "fold", to: number, from: number) {
    const g = level(to);
    for (const { pipe, count, at } of g.exchanges[kind]) {
      if (!count) continue;
      pass!.setPipeline(pipe);
      pass!.setBindGroup(1, exchange[to]![kind], [g.at(), level(from).at(), at]);
      dispatch(pass!, Math.ceil(count / 64));
    }
  }
  function* cycle(l: number): Generator<number> {
    const g = level(l),
      finer = l + 1 < levels.length;
    if (finer) trade("fill", l + 1, l);
    for (const { parts, done } of g.slices) {
      for (const { pipe, count, at } of parts) {
        pass!.setPipeline(pipe);
        pass!.setBindGroup(1, stepG, [g.at(), at]);
        pass!.dispatchWorkgroups(count);
      }
      g.done = done;
      if (done < g.own) yield parts.reduce((sum, c) => sum + c.count * c.cost, 0);
    }
    g.step++;
    g.done = 0;
    yield g.slices[g.slices.length - 1]!.parts.reduce((sum, c) => sum + c.count * c.cost, 0);
    if (!finer) return;
    yield* cycle(l + 1);
    yield* cycle(l + 1);
    trade("fold", l, l + 1);
  }
  if (await device.popErrorScope()) {
    dispose();
    throw outOfMemory();
  }
  let job: Generator<number> | null = null;

  let reading = false;
  /** Mean loads per part since the last call: newtons, and newton metres about the origin. */
  async function loads(): Promise<{ parts: Loads; rest: number } | null> {
    if (reading) return null;
    reading = true;
    const steps = levels.map(g => g.step - g.counted);
    levels.forEach(g => (g.counted = g.step));
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipes.reduce);
    pass.setBindGroup(0, reduceG);
    pass.dispatchWorkgroups(chunks, sums.length);
    pass.end();
    enc.copyBufferToBuffer(partial, 0, partialRead, 0, partial.size);
    enc.copyBufferToBuffer(mean, 8 * t.upstream, partialRead, partial.size, 8);
    device.queue.submit([enc.finish()]);
    try {
      await partialRead.mapAsync(GPUMapMode.READ);
    } catch {
      return null;
    }
    const data = new Float32Array(partialRead.getMappedRange().slice(0));
    partialRead.unmap();
    reading = false;
    const rest = new Int16Array(data.buffer)[partial.size / 2 + 3]! / 65534;
    const out: Loads = new Map();
    sums.forEach((q, i) => {
      const dx = level(q.l).dx,
        dt = p.dt / 2 ** q.l;
      // Lattice force per step to newtons: rho dx^4 / dt^2.
      const unit = (1.225 * dx ** 4) / dt ** 2,
        w = steps[q.l] ? unit / steps[q.l]! : 0;
      const F: V3 = [0, 0, 0],
        T: V3 = [0, 0, 0];
      for (let c = 0; c < chunks; c++)
        for (let a = 0; a < 3; a++) {
          F[a] = F[a]! + data[(i * chunks + c) * 8 + a]! * w;
          T[a] = T[a]! + data[(i * chunks + c) * 8 + 4 + a]! * w * dx;
        }
      // Measure pressure from the free stream, not the outlet. Closed bodies are unaffected.
      for (let a = 0; a < 3; a++) F[a] = F[a]! - rest * q.rest[a]! * unit;
      const o = p.origin;
      T[0] += o[1] * F[2] - o[2] * F[1];
      T[1] += o[2] * F[0] - o[0] * F[2];
      T[2] += o[0] * F[1] - o[1] * F[0];
      const cur = out.get(q.part) ?? { force: [0, 0, 0] as V3, moment: [0, 0, 0] as V3 };
      for (let a = 0; a < 3; a++) {
        cur.force[a] = cur.force[a]! + F[a]!;
        cur.moment[a] = cur.moment[a]! + T[a]!;
      }
      out.set(q.part, cur);
    });
    return { parts: out, rest };
  }
  const sweep = (g: (typeof levels)[number]) => g.slices.reduce((sum, s) => sum + s.parts.reduce((n, c) => n + c.count * c.cost, 0), 0);
  return {
    /** The grid as held, for whoever draws it. */
    grid: t,
    /** Encodes about `budget` cell updates, resuming a level-0 step left part-way. */
    encode(enc: GPUCommandEncoder, budget: number, timestampWrites?: GPUComputePassTimestampWrites) {
      ease();
      pass = enc.beginComputePass({ timestampWrites });
      pass.setBindGroup(0, field);
      let spent = 0;
      while (spent < budget) {
        job ??= cycle(0);
        const r = job.next();
        if (r.done) job = null;
        else spent += r.value;
      }
      pass.end();
      pass = undefined;
      return spent;
    },
    /** Runs what is left of a step it stopped part-way through, so that every level stands at one time. */
    finish() {
      if (!job) return;
      const enc = device.createCommandEncoder();
      pass = enc.beginComputePass();
      pass.setBindGroup(0, field);
      while (!job.next().done);
      job = null;
      pass.end();
      pass = undefined;
      device.queue.submit([enc.finish()]);
    },
    loads,
    /** Level-0 steps started. */
    get step() {
      return level(0).step;
    },
    /** Blends the latest fields into the running mean with weight `a`. */
    average(enc: GPUCommandEncoder, a: number) {
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, field);
      pass.setBindGroup(2, meanG);
      for (const g of levels) {
        for (const at of [g.sides.mean, g.sides.seams]) {
          device.queue.writeBuffer(sideB, at + 4, new Float32Array([a]));
          device.queue.writeBuffer(sideB, at + 8, new Uint32Array([g.done, Math.random() * 2 ** 32]));
        }
        pass.setPipeline(pipes.average);
        pass.setBindGroup(1, bare, [g.at(), g.at(), g.sides.mean]);
        dispatch(pass, g.shown);
        pass.setPipeline(pipes.averageSeams);
        pass.setBindGroup(1, exchange[g.l]!.fold, [g.at(), g.at(), g.sides.seams]);
        dispatch(pass, Math.ceil(g.counts.fold / 64));
      }
      pass.end();
    },
    /** The cells as stored, and where in them a level's room starts and its first brick is. */
    cells,
    spot: (l: number) => ({ base: bases[l]!, head: ((level(l).cap - level(l).shift) * level(l).step) % level(l).cap }),
    /** Running mean per cell: velocity and density deviation as 16-bit whole numbers of 1/65534. */
    mean,
    memory: owned.reduce((a, b) => a + b.size, 0),
    /** Temporary buffers alive alongside both solvers while the new grid inherits the flow. */
    transferBytes: brief.reduce((a, b) => a + b.size, 0),
    /** Cell updates a level-0 step takes, with every finer level's share. */
    work: levels.reduce((sum, g, l) => sum + 2 ** l * sweep(g), 0),
    dispose,
  };
}
