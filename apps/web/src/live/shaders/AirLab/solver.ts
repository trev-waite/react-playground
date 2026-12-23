import { NU, type Plan, TooFine, type Tree } from "./grid";
import { averageShader, reduceShader, sideShader, SLICE, stepShader } from "./solverShaders";
import type { V3 } from "./vectors";

export type Loads = Map<number, { force: V3; moment: V3 }>;
export type Solver = Awaited<ReturnType<typeof createSolver>>;

export const outOfMemory = () => new TooFine("This GPU ran out of memory. Lower the detail.");

/** Compiles the solver's shaders without holding up the page. Every case on a device shares them. */
export async function solverPipelines(device: GPUDevice, f16: boolean) {
  const compile = async (code: string, label: string) => {
    const module = device.createShaderModule({ code, label });
    const info = await module.getCompilationInfo();
    for (const m of info.messages) if (m.type === "error") throw Error(`${label} ${m.lineNum}:${m.linePos} ${m.message}`);
    return module;
  };
  const [plainM, plainHomeM, wallM, wallHomeM, sideM, reduceM, meanM] = await Promise.all([
    compile(stepShader(f16, false, false), "plain step"),
    compile(stepShader(f16, false, true), "plain step at home"),
    compile(stepShader(f16, true, false), "wall step"),
    compile(stepShader(f16, true, true), "wall step at home"),
    compile(sideShader(f16), "exchange"),
    compile(reduceShader, "loads"),
    compile(averageShader, "mean"),
  ]);
  const pipe = (module: GPUShaderModule, entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  const [plain, plainHome, wall, wallHome, fill, fold, ends, start, reduce, mean] = await Promise.all([
    pipe(plainM, "step"),
    pipe(plainHomeM, "step"),
    pipe(wallM, "step"),
    pipe(wallHomeM, "step"),
    pipe(sideM, "fill"),
    pipe(sideM, "fold"),
    pipe(sideM, "ends"),
    pipe(sideM, "start"),
    pipe(reduceM, "reduce"),
    pipe(meanM, "average"),
  ]);
  // Steps go by parity.
  return { f16, plain: [plain, plainHome], wall: [wall, wallHome], fill, fold, ends, start, reduce, mean };
}

/**
 * Sparse multi-level D3Q19 solver. Level l runs 2^l steps per level-0 step. Its ghost cells read
 * the parent before each step, and the parent's read back from it after every second one.
 */
export async function createSolver(device: GPUDevice, p: Plan, t: Tree, pipes: Awaited<ReturnType<typeof solverPipelines>>) {
  const { f16, plain: plainPs, wall: wallPs, fill: fillP, fold: foldP, ends: endsP, start: startP, reduce: reduceP, mean: meanP } = pipes;
  const N = t.bricks * 64;
  const biggest = 19 * N * (f16 ? 2 : 4);
  if (biggest > Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)) throw new TooFine("This GPU cannot hold a grid that fine. Lower the detail.");
  // Everything below is made in one go, so the scope sees all of it and nothing else.
  device.pushErrorScope("out-of-memory");
  const owned: GPUBuffer[] = [];
  const dispose = () => {
    for (const b of owned) b.destroy();
  };
  const buffer = (size: number, usage = 0) => {
    const b = device.createBuffer({ size: Math.max(64, Math.ceil(size / 4) * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | usage });
    owned.push(b);
    return b;
  };
  const upload = (data: Uint32Array) => {
    const b = buffer(data.byteLength);
    if (data.byteLength) device.queue.writeBuffer(b, 0, data as Uint32Array<ArrayBuffer>);
    return b;
  };
  const uniform = (ints: number[], floats: number[]) => {
    const d = new ArrayBuffer(4 * Math.ceil((ints.length + floats.length) / 4) * 4);
    new Uint32Array(d).set(ints);
    new Float32Array(d).set(floats, ints.length);
    const b = device.createBuffer({ size: d.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, d);
    owned.push(b);
    return b;
  };
  const pops = buffer(biggest);
  const vels = [0, 1].map(() => buffer(12 * N));
  const cell = upload(t.cells),
    near = upload(t.near),
    walls = upload(t.records);
  const state = buffer(2 * t.records.length);
  const mean = buffer(16 * N);
  const bind = (pipeline: GPUComputePipeline, entries: Record<number, GPUBuffer>) =>
    device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: Object.entries(entries).map(([binding, b]) => ({ binding: Number(binding), resource: { buffer: b } })) });

  const nu0 = (NU * p.lattice) / (p.speed * p.dx0);
  const FLOOR = 0.15 ** 2;
  const levels = t.levels.map((g, l) => {
    const nu = nu0 * 2 ** l,
      k = 2 ** l,
      free = 3 * nu;
    const [X, Y, Z] = p.size.map(s => 4 * s * k) as V3;
    // Sponge depths in cells; they sit well clear of the model and only touch the coarse levels.
    const reach = p.reach / g.dx;
    const step = (first: number, count: number) =>
      uniform([first, count, X, Y, Z, p.road ? 1 : 0], [0.6 * reach, reach, 0.6 * reach, nu, p.lattice, l < 3 ? 0.1 / k : 0, 0.95, FLOOR, free, 0.65, 0]);
    // Slices small enough that a frame can be filled closely.
    const slices = ({ at: first, count }: { at: number; count: number }) =>
      Array.from({ length: Math.ceil(count / SLICE) }, (_, i) => {
        const size = Math.min(SLICE, count - i * SLICE);
        return { size, params: step(first + i * SLICE, size) };
      });
    const plains = slices(t.batches[l]!.plain),
      wallsU = slices(t.batches[l]!.wall);
    const own = g.plain + g.wall;
    const stepG = [0, 1].map(s => ({
      plain: plains.map(c => ({ size: c.size, group: bind(plainPs[s]!, { 0: c.params, 2: pops, 3: cell, 4: near, 5: vels[s]!, 6: vels[1 - s]! }) })),
      wall: wallsU.map(c => ({ size: c.size, group: bind(wallPs[s]!, { 0: c.params, 2: pops, 3: cell, 4: near, 5: vels[s]!, 6: vels[1 - s]!, 7: walls, 8: state }) })),
    }));
    const side = (count: number, first: number, now: number, into: number, alpha: number) => uniform([count, first, now, into], [alpha, nu, FLOOR, p.lattice, 0, free, 0, 0]);
    const fillL = upload(g.fill),
      foldL = upload(g.fold);
    const counts = { fill: g.fill.length / 2, fold: g.fold.length / 2, own };
    // fill[half][parent parity][own parity]; fold[child parity][own parity].
    const fill = [0, 0.5].map(alpha =>
      [0, 1].map(now => [0, 1].map(into => bind(fillP, { 0: side(counts.fill, 0, now, into, alpha), 2: pops, 3: cell, 4: near, 5: vels[0]!, 6: vels[1]!, 7: walls, 9: fillL }))),
    );
    const fold = [0, 1].map(now => [0, 1].map(into => bind(foldP, { 0: side(counts.fold, 0, now, into, 0), 2: pops, 3: cell, 4: near, 5: vels[0]!, 6: vels[1]!, 7: walls, 9: foldL })));
    const start = bind(startP, { 0: side(own + g.ghost, g.first, 0, 0, 0), 2: pops, 3: cell, 5: vels[0]!, 6: vels[1]! });
    const meanU = uniform([g.first, own + g.ghost], [0, 0]);
    const meanG = [0, 1].map(s => bind(meanP, { 0: meanU, 1: vels[s]!, 2: mean }));
    return { ...g, l, own, ramps: wallsU.map(c => c.params), counts, stepG, fill, fold, start, meanU, meanG, step: 0, counted: 0 };
  });
  const endsL = upload(t.ends);
  const endsG = [0, 1].map(into =>
    bind(endsP, { 0: uniform([t.ends.length / 2, 0, 0, into], [0, nu0, FLOOR, p.lattice, 0, 3 * nu0, 0, 0]), 2: pops, 3: cell, 4: near, 5: vels[0]!, 6: vels[1]!, 7: walls, 9: endsL }),
  );
  // The free stream is read well upstream, above and beside the model but clear of the sponges.
  const upstream = (() => {
    const g = t.levels[0]!;
    const [x, y, z] = [(1.2 * p.reach) / (4 * g.dx), 0.55 * p.size[1], 0.55 * p.size[2]].map(Math.floor) as V3;
    return g.id[x + g.n[0] * (y + g.n[1] * z)]! * 64;
  })();
  const chunks = 64;
  const sums = levels.flatMap(g => g.parts.map(q => ({ l: g.l, ...q })));
  const partial = buffer(sums.length * chunks * 32);
  const partialRead = device.createBuffer({ size: partial.size + 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  owned.push(partialRead);
  const reduceG = bind(reduceP, { 0: near, 1: walls, 2: state, 3: partial, 4: upload(new Uint32Array(sums.flatMap(q => [q.start, q.end, chunks, 0]))) });

  const dispatch = (pass: GPUComputePassEncoder, groups: number) => {
    if (groups) pass.dispatchWorkgroups(Math.min(groups, 32768), Math.ceil(groups / 32768));
  };
  {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(startP);
    // Brick 0 is the shared solid one; its cells start as solid along with level 0.
    pass.setBindGroup(0, bind(startP, { 0: uniform([1, 0, 0, 0], [0, nu0, 0, p.lattice, 0, 0, 0, 0]), 2: pops, 3: cell, 5: vels[0]!, 6: vels[1]! }));
    dispatch(pass, 1);
    for (const g of levels) {
      pass.setBindGroup(0, g.start);
      dispatch(pass, g.own + g.ghost);
    }
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // Yields the cells each dispatch updates so a frame can stop part-way through a level-0 step.
  let pass: GPUComputePassEncoder | undefined;
  function* cycle(l: number): Generator<number> {
    const g = levels[l]!;
    const s = g.step % 2;
    // A wall cell costs about twice a plain one.
    for (const [slices, pipeline, cost] of [
      [g.stepG[s]!.plain, plainPs[s]!, 64],
      [g.stepG[s]!.wall, wallPs[s]!, 128],
    ] as const)
      for (const c of slices) {
        pass!.setPipeline(pipeline);
        pass!.setBindGroup(0, c.group);
        dispatch(pass!, c.size);
        yield c.size * cost;
      }
    g.step++;
    if (l === 0) {
      pass!.setPipeline(endsP);
      pass!.setBindGroup(0, endsG[g.step % 2]!);
      dispatch(pass!, Math.ceil(t.ends.length / 128));
    }
    const c = levels[l + 1];
    if (!c) return;
    for (const a of [0, 1]) {
      pass!.setPipeline(fillP);
      pass!.setBindGroup(0, c.fill[a]![g.step % 2]![c.step % 2]!);
      dispatch(pass!, Math.ceil(c.counts.fill / 64));
      yield* cycle(l + 1);
    }
    pass!.setPipeline(foldP);
    pass!.setBindGroup(0, g.fold[c.step % 2]![g.step % 2]!);
    dispatch(pass!, Math.ceil(g.counts.fold / 64));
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
    pass.setPipeline(reduceP);
    pass.setBindGroup(0, reduceG);
    pass.dispatchWorkgroups(chunks, sums.length);
    pass.end();
    enc.copyBufferToBuffer(partial, 0, partialRead, 0, partial.size);
    enc.copyBufferToBuffer(mean, 16 * upstream, partialRead, partial.size, 16);
    device.queue.submit([enc.finish()]);
    try {
      await partialRead.mapAsync(GPUMapMode.READ);
    } catch {
      return null;
    }
    const data = new Float32Array(partialRead.getMappedRange().slice(0));
    partialRead.unmap();
    reading = false;
    const rest = data[partial.size / 4 + 3]!;
    const out: Loads = new Map();
    sums.forEach((q, i) => {
      const dx = levels[q.l]!.dx,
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
  return {
    upstream,
    tree: t,
    /** Encodes about `budget` cell updates, resuming a level-0 step left part-way. */
    encode(enc: GPUCommandEncoder, budget: number, timestampWrites?: GPUComputePassTimestampWrites) {
      const s = Math.min(1, levels[0]!.step / (0.2 * p.through));
      for (const g of levels) for (const b of g.ramps) device.queue.writeBuffer(b, 64, new Float32Array([s * s * (3 - 2 * s)]));
      pass = enc.beginComputePass({ timestampWrites });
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
      return levels[0]!.step;
    },
    /** Blends the latest fields into the running mean with weight `a`. */
    average(enc: GPUCommandEncoder, a: number) {
      const pass = enc.beginComputePass();
      pass.setPipeline(meanP);
      for (const g of levels) {
        device.queue.writeBuffer(g.meanU, 8, new Float32Array([a]));
        pass.setBindGroup(0, g.meanG[g.step % 2]!);
        dispatch(pass, g.own + g.ghost);
      }
      pass.end();
    },
    /** Running mean per cell: velocity and density deviation; solids hold -1 density. */
    mean,
    memory: owned.reduce((a, b) => a + b.size, 0),
    /** Cell updates a level-0 step takes, with every finer level's share. */
    work: levels.reduce((sum, g, l) => sum + 2 ** l * (64 * g.stepG[0]!.plain.reduce((n, c) => n + c.size, 0) + 128 * g.stepG[0]!.wall.reduce((n, c) => n + c.size, 0)), 0),
    dispose,
  };
}
