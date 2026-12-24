import { WORDS } from "./cellState";
import { type Plan, TooFine, type Tree } from "./grid";
import { reduceShader, sideShader, stepShader } from "./solverShaders";
import type { V3 } from "./vectors";

export type Loads = Map<number, { force: V3; moment: V3 }>;
export type Solver = Awaited<ReturnType<typeof createSolver>>;
export type SolverPipes = Awaited<ReturnType<typeof solverPipelines>>;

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
  const field = layout(["storage", "read-only-storage", "read-only-storage", "read-only-storage", "storage", "uniform"]),
    stepL = layout(["moving", "moving"]),
    sideL = layout(["moving", "moving", "moving", "read-only-storage"]),
    meanL = layout(["storage"]);
  const [plainM, wallM, sideM, reduceM] = await Promise.all([compile(stepShader(false, laminar), "plain step"), compile(stepShader(true, laminar), "wall step"), compile(sideShader(laminar), "exchange"), compile(reduceShader, "loads")]);
  const pipe = (module: GPUShaderModule, entryPoint: string, groups?: GPUBindGroupLayout[]) =>
    device.createComputePipelineAsync({ layout: groups ? device.createPipelineLayout({ bindGroupLayouts: groups }) : "auto", compute: { module, entryPoint } });
  const [plain, wall, fill, fold, start, average, reduce] = await Promise.all([
    pipe(plainM, "step", [field, stepL]),
    pipe(wallM, "step", [field, stepL]),
    pipe(sideM, "fill", [field, sideL]),
    pipe(sideM, "fold", [field, sideL]),
    pipe(sideM, "start", [field, sideL]),
    pipe(sideM, "average", [field, sideL, meanL]),
    pipe(reduceM, "reduce"),
  ]);
  return { laminar, field, stepL, sideL, meanL, plain, wall, fill, fold, start, average, reduce };
}

/**
 * Sparse multi-level D3Q19 solver. Level l runs 2^l steps per level-0 step. Its ghost cells read
 * the parent before each step, and the parent's read back from it after every second one.
 */
export async function createSolver(device: GPUDevice, p: Plan, t: Tree, pipes: SolverPipes) {
  const { limits } = device;
  const rows = t.levels.map((g, l) => {
    const { shift } = t.passes[l]!;
    return { cap: g.own + shift, shift, ghost: g.ghost };
  });
  // Every level's own bricks with the room its step moves into, then every level's ghosts.
  let bricks = 0;
  const bases = rows.map(r => (bricks += r.cap) - r.cap),
    ghosts = rows.map(r => (bricks += r.ghost) - r.ghost);
  const held = 4 * WORDS * 64 * bricks,
    shown = 8 * 64 * t.bricks;
  if (Math.max(held, shown) > Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)) throw new TooFine("This GPU cannot hold a grid that fine. Lower the detail.");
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
    cell = upload(t.cells),
    near = upload(t.near),
    walls = upload(t.records);
  const state = buffer(2 * t.records.length);
  const mean = buffer(shown);
  const live = buffer(16, GPUBufferUsage.UNIFORM);
  const nu0 = (p.nu * p.lattice) / (p.speed * p.dx0);
  const bind = (layout: GPUBindGroupLayout, list: (GPUBuffer | [GPUBuffer, number])[]) =>
    device.createBindGroup({ layout, entries: list.map((b, binding) => ({ binding, resource: Array.isArray(b) ? { buffer: b[0], size: b[1] } : { buffer: b } })) });
  const field = bind(pipes.field, [cells, cell, near, walls, state, live]);
  const nothing = buffer(64);

  // Where each level's bricks are goes round a few places, one a step; every place has its block.
  const blocksOf: [number[], number[]][] = [],
    sides: [number[], number[]][] = [],
    cuts: [number[], number[]][] = [];
  const side = (count: number, blend: number) => sides.push([[count], [blend]]) - 1;
  const levels = t.levels.map((g, l) => {
    const { cap, shift } = rows[l]!;
    const reach = p.reach / g.dx;
    const heads = [0];
    for (let h = cap - shift; h !== 0; h = (h + cap - shift) % cap) heads.push(h);
    const first = blocksOf.length;
    for (const h of heads)
      blocksOf.push([
        [g.first, g.own, cap, h, (h + cap - shift) % cap, bases[l]!, ghosts[l]!, p.road ? 1 : 0, ...p.size.map(s => 4 * s * 2 ** l)],
        // Sponge depths in cells; they sit well clear of the model and only touch the coarse levels.
        [2 ** l, p.sponge && l < 3 ? 0.1 / 2 ** l : 0, 0.6 * reach, reach, 0.6 * reach],
      ]);
    const slices = t.passes[l]!.slices.map(({ plain, wall, done }) => ({
      done,
      parts: [
        { pipe: pipes.plain, count: plain.count, at: APART * (cuts.push([[plain.at, plain.count], []]) - 1), cost: 64 },
        // A wall cell costs about twice a plain one.
        { pipe: pipes.wall, count: wall.count, at: APART * (cuts.push([[wall.at, wall.count], []]) - 1), cost: 128 },
      ].filter(c => c.count),
    }));
    const counts = { fill: g.fill.length / 2, fold: g.fold.length / 2, all: g.own + g.ghost };
    return {
      ...g,
      l,
      slices,
      counts,
      /** Offset of the block that says where this level's bricks are now. */
      at: () => APART * (first + (level(l).step % heads.length)),
      sides: { fill: APART * side(counts.fill, 1), half: APART * side(counts.fill, 0.5), fold: APART * side(counts.fold, 1), start: APART * side(counts.all, 1), mean: APART * side(counts.all, 1) },
      step: 0,
      counted: 0,
      // Bricks the step under way has moved so far.
      done: 0,
    };
  });
  const level = (l: number) => levels[l]!;
  const levelB = blocks(blocksOf),
    sideB = blocks(sides),
    cutB = blocks(cuts);
  const stepG = bind(pipes.stepL, [[levelB, 64], [cutB, 16]]);
  const sideG = (list: GPUBuffer) => bind(pipes.sideL, [[levelB, 64], [levelB, 64], [sideB, 16], list]);
  const exchange = levels.map(g => ({ fill: sideG(upload(g.fill)), fold: sideG(upload(g.fold)) }));
  const bare = sideG(nothing),
    meanG = bind(pipes.meanL, [mean]);

  // The free stream is read well upstream, above and beside the model but clear of the sponges.
  const upstream = (() => {
    const g = t.levels[0]!;
    const [x, y, z] = [(1.2 * p.reach) / (4 * g.dx), 0.55 * p.size[1], 0.55 * p.size[2]].map(Math.floor) as V3;
    // Further upstream if finer cells have taken that place.
    for (let u = x; u > 0; u--) if (g.id[u + g.n[0] * (y + g.n[1] * z)]! > 0) return g.id[u + g.n[0] * (y + g.n[1] * z)]! * 64;
    return 0;
  })();
  const chunks = 64;
  const sums = levels.flatMap(g => g.parts.map(q => ({ l: g.l, ...q })));
  const partial = buffer(sums.length * chunks * 32);
  const partialRead = buffer(partial.size + 16, GPUBufferUsage.MAP_READ);
  const ranges = upload(new Uint32Array(sums.flatMap(q => [q.start, q.end, chunks, 0])));
  const reduceG = device.createBindGroup({ layout: pipes.reduce.getBindGroupLayout(0), entries: [near, walls, state, partial, ranges].map((b, binding) => ({ binding, resource: { buffer: b } })) });

  const dispatch = (pass: GPUComputePassEncoder, groups: number) => {
    if (groups) pass.dispatchWorkgroups(Math.min(groups, 32768), Math.ceil(groups / 32768));
  };
  const ease = () => {
    const s = Math.min(1, level(0).step / (0.2 * p.through));
    device.queue.writeBuffer(live, 0, new Float32Array([nu0, p.lattice, s * s * (3 - 2 * s), 0.15 ** 2]));
  };
  ease();
  {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipes.start);
    pass.setBindGroup(0, field);
    for (const g of levels) {
      pass.setBindGroup(1, bare, [g.at(), g.at(), g.sides.start]);
      dispatch(pass, g.counts.all);
    }
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // Yields the cells each dispatch updates so a frame can stop part-way through a level-0 step.
  let pass: GPUComputePassEncoder | undefined;
  function trade(what: "fill" | "half" | "fold", to: number, from: number) {
    const g = level(to),
      kind = what === "fold" ? "fold" : "fill";
    if (!g.counts[kind]) return;
    pass!.setPipeline(pipes[kind]);
    pass!.setBindGroup(1, exchange[to]![kind], [g.at(), level(from).at(), g.sides[what]]);
    dispatch(pass!, Math.ceil(g.counts[kind] / 64));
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
    trade("half", l + 1, l);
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
    enc.copyBufferToBuffer(mean, 8 * upstream, partialRead, partial.size, 8);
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
    upstream,
    tree: t,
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
    loads,
    /** Level-0 steps started. */
    get step() {
      return level(0).step;
    },
    /** Blends the latest fields into the running mean with weight `a`. */
    average(enc: GPUCommandEncoder, a: number) {
      const pass = enc.beginComputePass();
      pass.setPipeline(pipes.average);
      pass.setBindGroup(0, field);
      pass.setBindGroup(2, meanG);
      for (const g of levels) {
        device.queue.writeBuffer(sideB, g.sides.mean + 4, new Float32Array([a]));
        device.queue.writeBuffer(sideB, g.sides.mean + 8, new Uint32Array([g.done, Math.random() * 2 ** 32]));
        pass.setBindGroup(1, bare, [g.at(), g.at(), g.sides.mean]);
        dispatch(pass, g.counts.all);
      }
      pass.end();
    },
    /** The cells as stored, and where each brick of a level is among them. */
    cells,
    place: (l: number, id: number) => {
      const g = level(l),
        { cap, shift } = rows[l]!;
      return id >= g.first + g.own ? ghosts[l]! + id - g.first - g.own : bases[l]! + ((id - g.first + ((cap - shift) * g.step)) % cap);
    },
    /** Running mean per cell: velocity and density deviation as 16-bit whole numbers of 1/65534. */
    mean,
    memory: owned.reduce((a, b) => a + b.size, 0),
    /** Cell updates a level-0 step takes, with every finer level's share. */
    work: levels.reduce((sum, g, l) => sum + 2 ** l * sweep(g), 0),
    dispose,
  };
}
