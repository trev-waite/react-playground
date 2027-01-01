import { invert, lookAt, mul, perspective, type Mat, type View } from "./camera";
import { finest, type Plan } from "./grid";
import { hit } from "./mesh";
import type { Laid } from "./cases";
import type { renderPipelines } from "./renderPipelines";
import { FEW_TRACERS, MAX_LEVELS, PLACES, STRIDE, TAPS, TRACERS, TRAIL } from "./renderShaders";
import type { Shown } from "./pack";
import { dot, norm, sub, type V3 } from "./vectors";

export const regions = ["Whole", "Front", "Floor", "Rear", "Wake"] as const;
export type Region = (typeof regions)[number];
export const planes = ["Side", "Top", "Cross"] as const;
export type Plane = (typeof planes)[number];
export const fields = ["Pressure", "Speed", "Losses", "Spin"] as const;
export type Field = (typeof fields)[number];
export const lenses = ["Airflow", "Pressure", "Vortices", "Section"] as const;
export type Lens = (typeof lenses)[number];

export type Look = {
  running: boolean;
  /** The one thing drawn in colour. */
  lens: Lens;
  /** Whether streaks show the air's path in the other views. */
  streaks: boolean;
  /** Fewer and brighter streaks, for a small picture. */
  few?: boolean;
  field: Field;
  plane: Plane;
  position: number;
  strength: number;
  region: Region;
  part: number;
};
export type Reading = { part: string; cp: number; speed: number; head: number };
/** A place worth a label: the top or bottom of what the view colours, or a vortex and its turning rate. */
export type Mark = { kind: "high" | "low" | "vortex"; at: V3; value: number };
export type Taps = { x: number; top: number | null; under: number | null }[];

/** Whether a spot, 0..1 across and down the canvas, leaves room for a label clear of the controls. */
export const inFrame = ({ x, y }: { x: number; y: number }) => x > 0.06 && x < 0.94 && y > 0.2 && y < 0.8;

/** Where a section slider at 0..1 puts the plane, in metres. */
export function planeAt(p: Plan, plane: Plane, position: number) {
  const { lo, hi } = p.bounds;
  if (plane === "Side") return position * 1.1 * hi[2];
  if (plane === "Top") return lo[1] + position * 1.15 * (hi[1] - lo[1]);
  return lo[0] - 0.05 * p.length + position * (hi[0] - lo[0] + 0.85 * p.length);
}

/** A solved mean on the GPU, and where its cells lie. */
export type Air = { grid: Shown["grid"]; mean: GPUBuffer };
/** Draws the model at once and, when a solver is attached, the air around it. */
export function createRenderer(device: GPUDevice, context: GPUCanvasContext, format: GPUTextureFormat, pipes: Awaited<ReturnType<typeof renderPipelines>>, { mesh, surface, plan: p }: Laid) {
  const { spots, areas, tapped } = surface;
  const { lo, hi } = p.bounds;
  const L = p.length;
  // What tracers and sections cover.
  const rlo: V3 = [lo[0] - 0.3 * L, p.road ? 0 : lo[1] - 0.6 * (hi[1] - lo[1]), mesh.half ? 0 : lo[2] - 0.6 * (hi[2] - lo[2])];
  const rhi: V3 = [hi[0] + 1.1 * L, hi[1] + 0.6 * (hi[1] - (p.road ? 0 : lo[1])), hi[2] + 0.6 * (hi[2] - (mesh.half ? 0 : lo[2]))];
  // The vortex search stays closer in, at no more than 3 million texels and 2,000 a side.
  const vlo: V3 = [lo[0] - 0.03 * L, p.road ? 0 : lo[1] - 0.15 * (hi[1] - lo[1]), mesh.half ? 0 : lo[2] - 0.15 * (hi[2] - lo[2])];
  const vhi: V3 = [hi[0] + 0.8 * L, hi[1] + 0.12 * (hi[1] - lo[1]), hi[2] + 0.15 * (hi[2] - lo[2])];
  const ext = sub(vhi, vlo);
  const h = Math.max(finest(p), Math.cbrt((ext[0] * ext[1] * ext[2]) / 3e6), Math.max(...ext) / 2000);
  const dims = ext.map(e => Math.max(8, Math.ceil(e / h) + 1)) as V3;
  const blocks = dims.map(d => Math.ceil(d / 8)) as V3;
  const N = blocks[0] * blocks[1] * blocks[2];
  const owned: { destroy(): void }[] = [];
  const keep = <T extends { destroy(): void }>(r: T) => (owned.push(r), r);
  const volume = (label: string) => device.createTexture({ label, size: dims, dimension: "3d", format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const smp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const buffer = (size: number, usage: number) => keep(device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST }));
  const uniforms = (size: number) => buffer(size, GPUBufferUsage.UNIFORM);
  const store = (data: Float32Array | Int32Array) => {
    const b = buffer(data.byteLength, GPUBufferUsage.STORAGE);
    device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>);
    return b;
  };

  // Mesh: triangles with smoothed normals and their part.
  const T = mesh.xyz.length / 9;
  let eye: V3 = [0, 0, 0],
    inverse: Mat = new Float32Array(16),
    vp: Mat = new Float32Array(16);
  const vbuf = buffer(surface.vertices.byteLength, GPUBufferUsage.VERTEX);
  device.queue.writeBuffer(vbuf, 0, surface.vertices as Float32Array<ArrayBuffer>);

  const camU = uniforms(256),
    gridU = uniforms(32 + MAX_LEVELS * 32),
    regionU = uniforms(48),
    simU = uniforms(32);
  const { mesh: meshPipe, ground: groundPipe, slice: slicePipe, trail: trailPipe, vortex: vortexPipe, advect: advectPipe, tap: tapPipe, composite: compositePipe, search: searchPipe } = pipes;
  const bind = (pipe: GPURenderPipeline | GPUComputePipeline, index: number, entries: Record<number, GPUBuffer | GPUTextureView | GPUSampler>) =>
    device.createBindGroup({
      layout: pipe.getBindGroupLayout(index),
      entries: Object.entries(entries).map(([b, r]) => ({ binding: Number(b), resource: r instanceof GPUBuffer ? { buffer: r } : r })),
    });

  // Tracer seeds: half on a rake ahead of the model, half just off its surface where the flow is made.
  const SEEDS = 8192;
  const seedsBuf = buffer(SEEDS * 16, GPUBufferUsage.STORAGE);
  function sow(region: Region) {
    const s = new Float32Array(SEEDS * 4);
    const X = hi[0] - lo[0];
    const [x0, x1] = region === "Front" ? [0, 0.35] : region === "Rear" || region === "Wake" ? [0.6, 1] : [0, 1];
    const top = region === "Floor" ? lo[1] + 0.25 * (hi[1] - lo[1]) : hi[1] + 0.06 * (hi[1] - lo[1]);
    for (let i = 0; i < SEEDS; i++) {
      if (i % 2) {
        s.set([lo[0] + (x0 - 0.12) * X, lo[1] + Math.random() * (top - lo[1]), (mesh.half ? Math.random() : 2 * Math.random() - 1) * hi[2] * 1.05, 0.02 * L], i * 4);
        continue;
      }
      let o = 0;
      for (let tries = 0; tries < 24; tries++) {
        const r = Math.random() * areas[spots.length]!;
        let a = 0,
          b = spots.length;
        while (b - a > 1) {
          const m = (a + b) >> 1;
          if (areas[m]! <= r) a = m;
          else b = m;
        }
        o = spots[a]! * 9;
        const x = (mesh.xyz[o]! - lo[0]) / X,
          y = mesh.xyz[o + 1]!;
        if (x >= x0 && x <= x1 && y <= top) break;
      }
      const u = Math.random(),
        v = Math.random() * (1 - u);
      const at = [0, 1, 2].map(a => mesh.xyz[o + a]! + u * (mesh.xyz[o + 3 + a]! - mesh.xyz[o + a]!) + v * (mesh.xyz[o + 6 + a]! - mesh.xyz[o + a]!));
      const n = [surface.normals[o]!, surface.normals[o + 1]!, surface.normals[o + 2]!];
      const off = (0.004 + 0.02 * Math.random()) * L;
      s.set([at[0]! + n[0]! * off - 0.02 * L, at[1]! + n[1]! * off, at[2]! + n[2]! * off, 0.012 * L], i * 4);
    }
    device.queue.writeBuffer(seedsBuf, 0, s);
  }
  sow("Whole");
  let sown: Region = "Whole";
  const partsBuf = store(new Float32Array(TRACERS * 4).fill(1e9)),
    trailBuf = store(new Float32Array(TRACERS * TRAIL * 4).fill(-100));

  // Pressure taps down the model at an eighth of its half width: the first surface met from above
  // and from below at each station.
  const POINTS = TAPS + PLACES;
  const tapsBuf = buffer(POINTS * 32, GPUBufferUsage.STORAGE),
    tapOut = keep(device.createBuffer({ size: POINTS * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })),
    tapRead = keep(device.createBuffer({ size: POINTS * 16 + 8 * N, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
  device.queue.writeBuffer(tapsBuf, 0, surface.taps as Float32Array<ArrayBuffer>);
  const project = ([x, y, z]: V3) => {
    const [cx, cy, , w] = [0, 1, 2, 3].map(r => vp[r]! * x + vp[4 + r]! * y + vp[8 + r]! * z + vp[12 + r]!);
    return { x: 0.5 + cx! / w! / 2, y: 0.5 - cy! / w! / 2 };
  };
  // When to stop looking for places to label. A ray through a large, jumbled file is slow, and this holds up the page.
  let until = 0;
  const seen = (at: V3, slack: number) => {
    if (performance.now() > until) return false;
    const away = sub(at, eye);
    const wall = hit(mesh, surface.runs, eye, norm(away));
    return !wall || wall.t > Math.hypot(...away) - slack * L;
  };
  // Labels stay where they are until somewhere else is clearly stronger, so they don't hop about.
  const held: Record<string, { i: number; side: number }> = {};
  /** The highest or lowest readings over the surface in view. */
  function extremes(d: Float32Array, channel: number, kinds: ("high" | "low")[], part: number): Mark[] {
    const value = (i: number) => d[(TAPS + i) * 4 + channel]!;
    const open = Array.from({ length: PLACES }, (_, i) => i).filter(i => d[(TAPS + i) * 4 + 3]! > 0.5 && (part < 0 || surface.taps[(TAPS + i) * 8 + 7] === part));
    open.sort((a, b) => value(b) - value(a));
    const facing = (i: number, side: number) => {
      const o = (TAPS + i) * 8;
      const at: V3 = [surface.taps[o]!, surface.taps[o + 1]!, surface.taps[o + 2]! * side],
        n: V3 = [surface.taps[o + 4]!, surface.taps[o + 5]!, surface.taps[o + 6]! * side];
      return dot(n, norm(sub(eye, at))) > 0.2 && inFrame(project(at)) ? at : null;
    };
    // The last few at either end is where the grid's steps show, not the air.
    const skip = Math.ceil(open.length / 200);
    return kinds.flatMap(kind => {
      const ranked = kind === "high" ? open.filter(i => value(i) > 0) : open.filter(i => value(i) < 0).reverse();
      const id = channel + kind;
      until = performance.now() + 6;
      const was = held[id];
      const place = was && open.includes(was.i) ? facing(was.i, was.side) : null;
      const old = place && seen(place, 0.0005) ? [{ kind, at: place, value: value(was!.i) }] : null;
      const near = eye[2] < 0 ? -1 : 1;
      let tries = 160;
      for (const i of ranked.slice(skip))
        for (const side of mesh.half ? [near, -near] : [1]) {
          const at = facing(i, side);
          if (!at) continue;
          if (!tries-- || performance.now() > until) return old ?? [];
          if (!seen(at, 0.0005)) continue;
          if (old && Math.abs(old[0]!.value - value(i)) < 0.12 * Math.abs(value(i))) return old;
          held[id] = { i, side };
          return [{ kind, at, value: value(i) }];
        }
      return [];
    });
  }
  /** The fastest vortices that run with the stream, in view and well apart from one another. */
  function cores(peaks: Float32Array, least: number): Mark[] {
    until = performance.now() + 12;
    const found: Mark[] = [];
    const order = Array.from(peaks.keys()).filter(b => peaks[b]! > least);
    order.sort((a, b) => peaks[b]! - peaks[a]!);
    for (const b of order.slice(0, 400)) {
      const at = [b % blocks[0], Math.floor(b / blocks[0]) % blocks[1], Math.floor(b / (blocks[0] * blocks[1]))].map((k, a) => Math.min(vhi[a]!, vlo[a]! + (8 * k + 4) * h)) as V3;
      if (mesh.half && eye[2] < 0) at[2] = -at[2];
      if (found.some(f => Math.hypot(...sub(f.at, at)) < 0.2 * L) || !inFrame(project(at)) || !seen(at, 0.02)) continue;
      found.push({ kind: "vortex", at, value: peaks[b]! });
      if (found.length === 3) break;
    }
    return found;
  }
  let aimed: { part: string } | null = null,
    busy = false;

  // Everything bound to one solver's air, or a tile's, and the tunnel it is in.
  function attach({ grid: { windows, places, seams, upstream }, mean }: Air, tunnel: Shown["plan"]) {
    const g = new ArrayBuffer(32 + MAX_LEVELS * 32),
      f = new Float32Array(g),
      u = new Uint32Array(g),
      s = new Int32Array(g);
    f.set([...tunnel.origin, tunnel.dx0], 0);
    u.set([windows.length, upstream], 4);
    f[6] = tunnel.lattice;
    u[7] = seams;
    windows.forEach(({ lo, n, at }, l) => {
      s.set([...lo, at], 8 + l * 4);
      s.set([...n, 0], 8 + MAX_LEVELS * 4 + l * 4);
    });
    device.queue.writeBuffer(gridU, 0, g);
    const idsBuf = device.createBuffer({ size: places.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(idsBuf, 0, places as Int32Array<ArrayBuffer>);
    const reader = (pipe: GPURenderPipeline | GPUComputePipeline) => bind(pipe, 1, { 0: gridU, 1: idsBuf, 2: mean });
    return {
      idsBuf,
      mesh: reader(meshPipe),
      slice: reader(slicePipe),
      advect: reader(advectPipe),
      tap: reader(tapPipe),
      composite: reader(compositePipe),
      search: reader(searchPipe),
    };
  }
  let air: ReturnType<typeof attach> | null = null;
  // The vortex search's own room, which the other views do without.
  function open() {
    const [field, vortices] = [volume("Air Lab field"), volume("Air Lab vortices")];
    const peak = device.createBuffer({ size: 8 * N, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    return {
      vortices: vortices.createView(),
      peak,
      composite: bind(compositePipe, 0, { 0: camU, 1: regionU, 2: field.createView() }),
      search: bind(searchPipe, 0, { 0: camU, 1: regionU, 3: field.createView(), 4: smp, 5: vortices.createView(), 6: peak }),
      close: () => [field, vortices, peak].forEach(r => r.destroy()),
    };
  }
  let hunt: ReturnType<typeof open> | null = null;
  // Empty stand-ins let the model draw before the solver exists.
  const idle = bind(meshPipe, 1, { 0: gridU, 1: buffer(64, GPUBufferUsage.STORAGE), 2: buffer(64, GPUBufferUsage.STORAGE) });
  const groups = {
    ground: bind(groundPipe, 0, { 0: camU }),
    mesh: bind(meshPipe, 0, { 0: camU }),
    slice: bind(slicePipe, 0, { 0: camU }),
    trail: bind(trailPipe, 0, { 0: camU, 1: simU, 3: trailBuf }),
    advect: bind(advectPipe, 0, { 0: camU, 1: simU, 2: partsBuf, 3: trailBuf, 4: seedsBuf }),
    tap: bind(tapPipe, 0, { 0: camU, 1: tapsBuf, 2: tapOut }),
  };
  let depth: GPUTexture | null = null,
    paper: GPUTexture | null = null,
    vortexGroup: GPUBindGroup | null = null;
  let head = 0,
    filled = 0,
    strength = 0,
    ticks = 0,
    layer = 0,
    searching = false;

  /** Advances the vortex search by some whole blocks of layers: resampling first, then the search. */
  function search(enc: GPUCommandEncoder, layers: number) {
    const [X, Y] = dims.map(d => Math.ceil(d / 4)) as V3;
    if (layer === 0) device.queue.writeBuffer(regionU, 0, new Float32Array([...vlo, h]));
    const half = layer >= dims[2],
      from = half ? layer - dims[2] : layer;
    const n = Math.min(layers, dims[2] - from);
    device.queue.writeBuffer(regionU, 16, new Uint32Array([...dims, 0, from, 0, 0, 0]));
    const pipe = half ? searchPipe : compositePipe,
      kind = half ? "search" : "composite";
    const row = 4 * blocks[0] * blocks[1];
    if (half) for (const start of [0, 4 * N]) enc.clearBuffer(hunt!.peak, start + (from / 8) * row, Math.ceil(n / 8) * row);
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, hunt![kind]);
    pass.setBindGroup(1, air![kind]);
    pass.dispatchWorkgroups(X, Y, Math.ceil(n / 4));
    pass.end();
    layer = (layer + n) % (2 * dims[2]);
    if (half) searching = true;
  }
  return {
    attach(from: Air, tunnel: Shown["plan"]) {
      air?.idsBuf.destroy();
      air = attach(from, tunnel);
      layer = 0;
    },
    /** Bytes held on the GPU, with the screen's own buffers. */
    memory: () => owned.reduce((n, r) => n + (r instanceof GPUBuffer ? r.size : 0), 0) + (air?.idsBuf.size ?? 0) + (hunt ? 16 * dims[0] * dims[1] * dims[2] + 8 * N : 0) + (depth ? 40 * depth.width * depth.height : 0),
    /** Where a point in the tunnel shows, as 0..1 across and down the canvas. */
    project,
    /** Points the probe through a pixel, given as 0..1 across and down the canvas. */
    aim(at: { x: number; y: number } | null, look: Look) {
      aimed = null;
      if (!at || !air) return;
      const ndc = [at.x * 2 - 1, 1 - at.y * 2, 1, 1];
      const q = [0, 1, 2, 3].map(r => ndc.reduce((v, n, c) => v + inverse[c * 4 + r]! * n, 0));
      const dir = norm(sub([q[0]! / q[3]!, q[1]! / q[3]!, q[2]! / q[3]!], eye));
      const wall = hit(mesh, surface.runs, eye, dir);
      const axis = look.plane === "Side" ? 2 : look.plane === "Top" ? 1 : 0;
      const t = look.lens === "Section" ? (planeAt(p, look.plane, look.position) - eye[axis]) / dir[axis] : -1;
      if (t > 0 && t < (wall?.t ?? Infinity)) {
        const q3: V3 = [eye[0] + t * dir[0], eye[1] + t * dir[1], eye[2] + t * dir[2]];
        if (q3.some((v, a) => v > rhi[a]! || (a === 2 && mesh.half ? -v > rhi[2] : v < rlo[a]!))) return;
        device.queue.writeBuffer(tapsBuf, 0, new Float32Array([...q3, 0, 0, 0, 0, 0]));
        aimed = { part: "Air" };
      } else if (wall) {
        device.queue.writeBuffer(tapsBuf, 0, new Float32Array([...wall.at, 1, ...wall.normal, 0]));
        aimed = { part: mesh.names[wall.part] ?? "Model" };
      }
    },
    /** Reads the probe and the pressure taps back from the latest mean field. */
    async read(look: Look): Promise<{ probe: Reading | null; taps: Taps; swirl: number; marks: Mark[] } | null> {
      if (!air || busy) return null;
      busy = true;
      const target = aimed;
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(tapPipe);
      pass.setBindGroup(0, groups.tap);
      pass.setBindGroup(1, air.tap);
      pass.dispatchWorkgroups(Math.ceil(POINTS / 64));
      pass.end();
      enc.copyBufferToBuffer(tapOut, 0, tapRead, 0, tapOut.size);
      if (searching) enc.copyBufferToBuffer(hunt!.peak, 0, tapRead, tapOut.size, tapRead.size - tapOut.size);
      device.queue.submit([enc.finish()]);
      try {
        await tapRead.mapAsync(GPUMapMode.READ);
      } catch {
        return null;
      }
      const d = new Float32Array(tapRead.getMappedRange().slice(0));
      tapRead.unmap();
      busy = false;
      // Show the strongest twentieth of the searched space by default.
      const swirls = searching ? d.slice(POINTS * 4, POINTS * 4 + N).sort() : null;
      const cp = (i: number) => (d[i * 4 + 3]! > 0.5 ? d[i * 4]! : null);
      return {
        probe: target && d[3]! > 0.5 ? { part: target.part, cp: d[0]!, speed: d[1]!, head: d[2]! } : null,
        marks: look.lens === "Vortices" ? (searching ? cores(d.subarray(POINTS * 4 + N), look.strength) : []) : look.lens === "Section" ? [] : look.lens === "Pressure" ? extremes(d, 0, ["high", "low"], look.part) : extremes(d, 1, ["high"], look.part),
        swirl: swirls ? swirls[Math.floor(0.95 * swirls.length)]! : 0,
        taps: tapped.map((t, i) => ({ x: t.x, top: t.top ? cp(1 + 2 * i) : null, under: t.under ? cp(2 + 2 * i) : null })),
      };
    },
    /** `wash` says how far down the model its colours have come, and how strongly light runs along it while it loads. */
    draw(enc: GPUCommandEncoder, view: View, look: Look, wash: { front: number; glow: number; beat: number }, dt: number, timestampWrites?: GPURenderPassTimestampWrites) {
      const tex = context.getCurrentTexture();
      const W = tex.width,
        H = tex.height;
      if (!depth || depth.width !== W || depth.height !== H) {
        depth?.destroy();
        paper?.destroy();
        paper = device.createTexture({ size: [W, H], format, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
        depth = device.createTexture({ size: [W, H], format: "depth24plus", sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
        vortexGroup = null;
      }
      // Camera orbiting the model centre; short, tall and wide models fill the frame alike.
      const size = Math.max(hi[0] - lo[0], 2.65 * (hi[1] - lo[1]), (hi[2] - (mesh.half ? -hi[2] : lo[2])) * 0.9);
      const center: V3 = [(lo[0] + hi[0]) / 2 + view.pan[0] * L, (p.road ? hi[1] * 0.35 : (lo[1] + hi[1]) / 2) + view.pan[1] * L, 0];
      const dist = (1.55 * size * Math.max(1, 1.5 / (W / H))) / view.zoom;
      eye = [
        center[0] - dist * Math.cos(view.pitch) * Math.cos(view.yaw),
        center[1] + dist * Math.sin(view.pitch),
        center[2] + dist * Math.cos(view.pitch) * Math.sin(view.yaw),
      ];
      vp = mul(perspective(0.6, W / H, dist * 0.02, dist * 30), lookAt(eye, center));
      inverse = invert(vp);
      const cam = new Float32Array(64);
      cam.set(vp, 0);
      cam.set(inverse, 16);
      const dpr = Math.max(1, W / Math.max(1, (context.canvas as HTMLCanvasElement).clientWidth || W));
      const vortices = look.lens === "Vortices",
        section = look.lens === "Section",
        airflow = look.lens === "Airflow",
        streaks = airflow || look.streaks,
        tracers = look.few ? FEW_TRACERS : TRACERS;
      cam.set([...eye, 0], 32);
      cam.set([W, H, 0.65 * dpr, airflow ? 0.95 : look.few ? 0.6 : 0.22], 36);
      cam.set([...rlo, 0], 40);
      cam.set([...rhi, 0], 44);
      cam.set([fields.indexOf(look.field), planes.indexOf(look.plane), planeAt(p, look.plane, look.position), mesh.half ? 1 : 0], 48);
      strength += (look.strength - strength) * (strength ? 0.08 : 1);
      // The surface wears what its view's scale reads. Turning has no meaning on a wall.
      const worn = look.lens === "Pressure" ? 1 : section ? (fields.indexOf(look.field) + 1) % fields.length : 0;
      cam.set([strength, worn, (lo[0] + hi[0]) / 2, L], 52);
      cam.set([look.part, air ? 1 : 0, p.road ? 1 : 0, airflow ? 1 : 0], 56);
      cam.set([wash.front, wash.glow, wash.beat, 0], 60);
      device.queue.writeBuffer(camU, 0, cam);

      if (hunt && !vortices) {
        hunt.close();
        hunt = vortexGroup = null;
        searching = false;
        layer = 0;
      }
      if (air && vortices) hunt ??= open();
      if (air && vortices) search(enc, 8 * Math.ceil(dims[2] / 96));
      if (air && streaks) {
        const pass = enc.beginComputePass();
        // Tracers advance on a display clock: a model length every 2.5 s at any speed.
        if (look.running || filled < TRAIL) {
          if (look.region !== sown) sow((sown = look.region));
          // The newest point rides with the air; every few frames it is left behind as a bend.
          if (ticks++ % STRIDE === 0) {
            head = (head + 1) % TRAIL;
            filled++;
          }
          const sim = new ArrayBuffer(32);
          new Float32Array(sim).set([Math.min(dt, 0.05) * L * 0.4, Math.min(dt, 0.05), 5, 0]);
          new Uint32Array(sim).set([head, filled, tracers, 0], 4);
          device.queue.writeBuffer(simU, 0, sim);
          pass.setPipeline(advectPipe);
          pass.setBindGroup(0, groups.advect);
          pass.setBindGroup(1, air.advect);
          pass.dispatchWorkgroups(Math.ceil(tracers / 128));
        }
        pass.end();
      }

      const target = paper!.createView();
      // Only the frame's last pass resolves to the canvas.
      const veiled = !!air && vortices && searching,
        lined = !!air && (section || streaks);
      const resolve = (last: boolean) => (last ? { resolveTarget: tex.createView(), storeOp: "discard" as const } : { storeOp: "store" as const });
      const timed = (last: boolean) => (last ? timestampWrites : undefined);
      const a = enc.beginRenderPass({
        timestampWrites: timed(!veiled && !lined),
        colorAttachments: [{ view: target, clearValue: [0, 0, 0, 0], loadOp: "clear", ...resolve(!veiled && !lined) }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      if (p.road && eye[1] > 0) {
        a.setPipeline(groundPipe);
        a.setBindGroup(0, groups.ground);
        a.draw(6);
      }
      a.setPipeline(meshPipe);
      a.setBindGroup(0, groups.mesh);
      a.setBindGroup(1, air?.mesh ?? idle);
      a.setVertexBuffer(0, vbuf);
      a.draw(T * 3, mesh.half ? 2 : 1);
      a.end();
      if (!air) return;
      if (veiled) {
        vortexGroup ??= bind(vortexPipe, 0, { 0: camU, 1: regionU, 2: hunt!.vortices, 3: smp, 4: hunt!.peak, 5: depth.createView() });
        const v = enc.beginRenderPass({ timestampWrites: timed(!lined), colorAttachments: [{ view: target, loadOp: "load", ...resolve(!lined) }] });
        v.setPipeline(vortexPipe);
        v.setBindGroup(0, vortexGroup);
        v.draw(3);
        v.end();
      }
      if (!lined) return;
      const b = enc.beginRenderPass({
        timestampWrites: timed(true),
        colorAttachments: [{ view: target, loadOp: "load", ...resolve(true) }],
        depthStencilAttachment: { view: depth.createView(), depthReadOnly: true },
      });
      if (section) {
        b.setPipeline(slicePipe);
        b.setBindGroup(0, groups.slice);
        b.setBindGroup(1, air.slice);
        b.draw(6);
      }
      if (streaks) {
        b.setPipeline(trailPipe);
        b.setBindGroup(0, groups.trail);
        b.draw(TRAIL * 2, tracers);
      }
      b.end();
    },
    dispose() {
      depth?.destroy();
      paper?.destroy();
      hunt?.close();
      air?.idsBuf.destroy();
      for (const o of owned) o.destroy();
    },
  };
}
