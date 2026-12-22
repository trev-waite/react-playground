import { coverWidth, openingStart, podFoot, podStations, podSurface, sectionAtX, station, tub, wallWidth } from "./bodywork";
import { floorTop } from "./floor";
import { mix, smooth, type V } from "./maths";
import { type Batch, stride } from "./mesher";
import { multigrid } from "./multigrid";

// The drawn bodywork is a hollow shell with open cooling exits. For the 3D
// flow, close it with closely spaced bulkheads from the skin to the
// centreline, so no air passes through the car.
export function* bulkheads(): Generator<void, Batch> {
  const vertices: number[] = [],
    indices: number[] = [];
  function close(section: (v: number) => V, far?: (v: number) => V) {
    const steps = 32;
    const start = vertices.length / stride;
    for (let i = 0; i <= steps; i++) {
      const near = section(i / steps);
      for (const end of [near, far?.(i / steps) ?? [near[0], near[1], 0]]) vertices.push(...end, 0, 0, 0, 0, 0, 0, 1);
      if (i === steps) continue;
      const a = start + 2 * i;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  for (let i = 0; i <= 120; i++) {
    if (i % 8 === 0) yield;
    const u = mix(0.09, 0.985, i / 120);
    // Join the crown to the underside, so the scoop along the deck stays open.
    close(
      v => podSurface(u, v / 2, 1),
      v => podSurface(u, 1 - v / 2, 1),
    );
    close(v => podSurface(u, mix(6, 11, v) / 16, 1));
    close(v => podFoot(u, v, 1));
    // The undercut closes to less than the grid can carry. Fill it from there.
    const [along, , under, outer] = station(podStations, u) as [number, number, number, number];
    const reach = mix(Math.abs(podFoot(u, 0.5, 1)[2]), 0.94 * outer, smooth((0.175 - under) / 0.09));
    close(v => [along, mix(floorTop(along, reach), under + 0.03, v), reach]);
    const x = mix(-1.3, -0.12, i / 120);
    close(v => {
      const y = mix(floorTop(x, 0), 0.92, v);
      return [x, y, coverWidth(x, y)];
    });
    const ahead = mix(-4.45, -1.5, i / 120);
    const [, top, base] = sectionAtX(tub, ahead, openingStart);
    close(v => {
      const y = mix(base!, top!, v);
      return [ahead, y, wallWidth(ahead, y)];
    });
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

export function* voxelize(parts: Batch[], ride: number, dims: number[], spacing: number[], start: number[]) {
  const nx = dims[0]!,
    ny = dims[1]!,
    nz = dims[2]!,
    xy = nx * ny;
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0];
  // Triangle-box separating axes in grid space. Conservatively seal every
  // cell touched by a panel, including sub-cell wing and suspension skins.
  const solid = new Uint8Array(nx * ny * nz);
  const lo = [0, 0, 0],
    hi = [0, 0, 0];
  function mark() {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.max(0, Math.ceil(Math.min(a[k]!, b[k]!, c[k]!) - 0.5));
      hi[k] = Math.min(dims[k]! - 1, Math.floor(Math.max(a[k]!, b[k]!, c[k]!) + 0.5));
      if (lo[k]! > hi[k]!) return;
    }
    const ux = b[0]! - a[0]!,
      uy = b[1]! - a[1]!,
      uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!,
      vy = c[1]! - a[1]!,
      vz = c[2]! - a[2]!;
    function outside(x: number, y: number, z: number, i: number, j: number, k: number) {
      const r = 0.5 * (Math.abs(x) + Math.abs(y) + Math.abs(z));
      const p = (a[0]! - i) * x + (a[1]! - j) * y + (a[2]! - k) * z;
      const q = p + ux * x + uy * y + uz * z,
        t = p + vx * x + vy * y + vz * z;
      return Math.min(p, q, t) > r || Math.max(p, q, t) < -r;
    }
    function misses(x: number, y: number, z: number, i: number, j: number, k: number) {
      return outside(0, z, -y, i, j, k) || outside(-z, 0, x, i, j, k) || outside(y, -x, 0, i, j, k);
    }
    for (let k = lo[2]!; k <= hi[2]!; k++)
      for (let j = lo[1]!; j <= hi[1]!; j++)
        for (let i = lo[0]!; i <= hi[0]!; i++) {
          const index = i + j * nx + k * xy;
          if (solid[index] || outside(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, i, j, k)) continue;
          if (
            !misses(ux, uy, uz, i, j, k) &&
            !misses(vx, vy, vz, i, j, k) &&
            !misses(vx - ux, vy - uy, vz - uz, i, j, k)
          )
            solid[index] = 1;
        }
  }
  for (const { vertices, indices } of parts) {
    const read = (out: number[], i: number) => {
      const p = indices[i]! * 10;
      out[0] = (vertices[p]! - start[0]!) / spacing[0]! - 0.5;
      out[1] = (vertices[p + 1]! + ride * 0.001 * vertices[p + 9]!) / spacing[1]! - 0.5;
      out[2] = vertices[p + 2]! / spacing[2]! - 0.5;
    };
    for (let i = 0; i < indices.length; i += 3) {
      if (i % 12288 === 0) yield;
      if (vertices[10 * indices[i]! + 6]! % 20 === 11) continue;
      read(a, i);
      read(b, i + 1);
      read(c, i + 2);
      if (Math.max(a[2]!, b[2]!, c[2]!) < -0.5) continue;
      mark();
    }
  }
  return solid;
}

// Finite-volume potential flow on a symmetric half tunnel. Each solid face
// has zero normal flux. Only the exterior field is used for visualization.
export function* volumeFlow(parts: Batch[], ride: number, count: number, raster = voxelize, solver = multigrid) {
  const nx = 112,
    ny = 96,
    nz = 28,
    xy = nx * ny,
    n = xy * nz;
  const spacing = [0.07, 0.0175, 0.07],
    start = [-5.53, 0, 0],
    dims = [nx, ny, nz];
  const links = new Int32Array(n * 6),
    phi = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    const x = p % nx,
      y = Math.floor(p / nx) % ny,
      z = Math.floor(p / xy);
    phi[p] = x;
    links[6 * p] = x ? p - 1 : p;
    links[6 * p + 1] = x < nx - 1 ? p + 1 : p;
    links[6 * p + 2] = y ? p - nx : p;
    links[6 * p + 3] = y < ny - 1 ? p + nx : p;
    links[6 * p + 4] = z ? p - xy : p;
    links[6 * p + 5] = z < nz - 1 ? p + xy : p;
    if ((p & 16383) === 0) yield;
  }
  const solid = yield* raster(parts, ride, dims, spacing, start);
  for (let p = 0; p < n; p++) {
    if (p % 16384 === 0) yield;
    for (let k = 0; k < 6; k++) if (solid[links[p * 6 + k]!]) links[p * 6 + k] = p;
  }
  // Only solve cells the inlet air can flow through. Sealed cavities have an
  // arbitrary potential. A pocket joined by a single face carries no net flow,
  // yet would govern convergence. A depth-first walk finds both: nothing past
  // such a face links back to a cell met before it.
  const met = new Int32Array(n),
    walk = new Int32Array(n),
    from = new Int32Array(n).fill(-1),
    tried = new Uint8Array(n);
  let tail = 1;
  met[0] = 1;
  for (let p = 0; p >= 0; ) {
    if (tried[p] === 6) {
      p = from[p]!;
      continue;
    }
    const q = links[6 * p + tried[p]!++]!;
    if (met[q]) continue;
    from[q] = p;
    walk[tail++] = q;
    met[q] = tail;
    if (tail % 16384 === 0) yield;
    p = q;
  }
  const earliest = met.slice();
  for (let i = tail - 1; i > 0; i--) {
    const p = walk[i]!;
    for (let k = 0; k < 6; k++) {
      const q = links[6 * p + k]!;
      if (q !== from[p]) earliest[p] = Math.min(earliest[p]!, from[q] === p ? earliest[q]! : met[q]!);
    }
    if (i % 16384 === 0) yield;
  }
  const open = new Uint8Array(n);
  open[0] = 1;
  for (let i = 1; i < tail; i++) {
    const p = walk[i]!;
    if (open[from[p]!] && earliest[p]! < met[p]!) open[p] = 1;
  }
  for (let p = 0; p < n; p++) for (let k = 0; k < 6; k++) if (!open[links[6 * p + k]!]) links[6 * p + k] = p;
  // Fixed potential at the two ends. Reflecting walls, road and body. The
  // solver's grid holds the cells between the ends, with padding all round.
  const mx = nx - 2,
    row = mx + 2,
    slab = row * (ny + 2);
  const make = () => new Float32Array(slab * (nz + 2));
  const grid = { n: [mx, ny, nz], row, slab, a: make(), b: make(), c: make() };
  const outlets = make(),
    right = make();
  // The vertical second derivative carries sixteen times the horizontal weight.
  const vertical = (spacing[0]! / spacing[1]!) ** 2;
  function* cells(visit: (p: number, q: number, x: number) => void) {
    for (let k = 0; k < nz; k++) {
      yield;
      for (let j = 0; j < ny; j++)
        for (let x = 1; x <= mx; x++) {
          const p = x + j * nx + k * xy;
          if (open[p]) visit(p, x + (j + 1) * row + (k + 1) * slab, x);
        }
    }
  }
  // Solve for the change the car makes to a uniform stream. Its sources are
  // the faces the stream would cross into the body.
  yield* cells((p, q, x) => {
    const behind = links[6 * p] !== p,
      ahead = links[6 * p + 1] !== p;
    right[q] = Number(ahead) - Number(behind);
    outlets[q] = Number(behind && x === 1) + Number(ahead && x === mx);
    if (ahead && x < mx) grid.a[q] = 1;
    if (links[6 * p + 3] !== p) grid.b[q] = vertical;
    if (links[6 * p + 5] !== p) grid.c[q] = 1;
  });
  // The largest correction one relaxation of any cell would still make.
  function* remaining() {
    let most = 0;
    yield* cells(p => {
      let sum = 0,
        diagonal = 0;
      for (let k = 0; k < 6; k++) {
        const to = links[6 * p + k]!;
        if (to === p) continue;
        const weight = k === 2 || k === 3 ? vertical : 1;
        diagonal += weight;
        sum += weight * (phi[to]! - phi[p]!);
      }
      if (diagonal) most = Math.max(most, Math.abs(sum) / diagonal);
    });
    return most;
  }
  let residual = yield* remaining(),
    iterations = 0;
  if (residual > 0) {
    const flow = yield* solver(grid, spacing, outlets, right, 1e-4);
    iterations = flow.iterations;
    yield* cells((p, q) => {
      phi[p]! += flow.phi[q]!;
    });
    residual = yield* remaining();
  }
  // Reconstruct each component from its two face fluxes. Integrate the
  // resulting linear ODE exactly to the next cell face, including travel time.
  let inlet = 0,
    outlet = 0;
  for (let j = 0; j < n; j += nx) {
    inlet += phi[j + 1]! - phi[j]!;
    outlet += phi[j + nx - 1]! - phi[j + nx - 2]!;
  }
  const imbalance = Math.abs(outlet - inlet) / inlet;
  const normalization = (ny * nz) / inlet;
  const paths: number[][] = [];
  for (let lane = 0; lane < count * 5; lane++) {
    if (lane % 8 === 0) yield;
    const pos = [1.001, 0.24 + 66 * ((lane * 0.618033989 + 0.23) % 1), 0.14 + 15.8 * ((lane + 0.5) / (count * 5))];
    // Seed a near-road rake as well, even with the minimum trace budget.
    if (lane % 15 === 0) pos[1] = 0.45;
    const path: number[] = [],
      speed = [0, 0, 0],
      gradient = [0, 0, 0];
    let travel = 0;
    for (let j = 0; j < 240; j++) {
      const p = Math.floor(pos[0]!) + nx * Math.floor(pos[1]!) + xy * Math.floor(pos[2]!);
      let duration = Infinity,
        axis = -1,
        cp = 1;
      for (let k = 0; k < 3; k++) {
        const scale = normalization * (k === 1 ? 4 : 1);
        const low = (phi[p]! - phi[links[6 * p + 2 * k]!]!) * scale;
        const high = (phi[links[6 * p + 2 * k + 1]!]! - phi[p]!) * scale;
        const fraction = pos[k]! - Math.floor(pos[k]!);
        const velocity = low + (high - low) * fraction;
        cp -= velocity * velocity;
        speed[k] = velocity / spacing[k]!;
        gradient[k] = (high - low) / spacing[k]!;
        const face = velocity > 0 ? high : low;
        if (face * velocity <= 0) continue;
        const t =
          Math.abs(gradient[k]!) < 1e-8
            ? ((velocity > 0 ? 1 : 0) - fraction) / speed[k]!
            : Math.log(face / velocity) / gradient[k]!;
        if (t < duration) {
          duration = t;
          axis = k;
        }
      }
      const x = start[0]! + pos[0]! * spacing[0]!;
      if (!path.length || travel - path[path.length - 1]! > 0.0001)
        path.push(x, pos[1]! * spacing[1]!, pos[2]! * spacing[2]!, cp, travel);
      if (axis < 0 || duration > 1 || pos[0]! >= nx - 2 || pos[0]! < 1 || travel > 14) break;
      for (let k = 0; k < 3; k++) {
        const g = gradient[k]!;
        pos[k]! += speed[k]! * (Math.abs(g) < 1e-8 ? duration : Math.expm1(g * duration) / g);
      }
      pos[axis] = Math.round(pos[axis]!) + Math.sign(speed[axis]!) * 1e-6;
      travel += duration;
    }
    paths.push(path);
  }
  return { paths, residual, iterations, imbalance, cells: n };
}

type VolumeResult = ReturnType<typeof volumeFlow> extends Generator<void, infer T, unknown> ? T : never;

// The volume grid is 17.5 mm tall. Ride steps under a third of a cell
// barely change its solid cells, and the drawn paths shear with the
// pitched body.
export const volumeRide = (ride: number) => Math.round(ride / 5) * 5;

/** Solves the flow in a worker, or in short slices here where a page may not start one. Poll `read` each frame. */
export function solveVolume(parts: Batch[], ride: number, count: number) {
  let worker: Worker | undefined;
  let job: ReturnType<typeof volumeFlow> | undefined;
  let solved: VolumeResult | undefined;
  function fallback() {
    worker?.terminate();
    worker = undefined;
    job = volumeFlow(parts, ride, count);
  }
  // The worker runs these functions' own source, so each of them stands alone.
  const source = `onmessage=({data})=>{const it=(${volumeFlow})(...data,(${voxelize}),(${multigrid}));let r;do{r=it.next()}while(!r.done);postMessage(r.value)}`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    worker = new Worker(url);
    worker.onmessage = (event: MessageEvent<VolumeResult>) => {
      solved = event.data;
      worker?.terminate();
      worker = undefined;
    };
    worker.onerror = event => {
      event.preventDefault();
      if (worker) fallback();
    };
    worker.postMessage([parts, ride, count]);
  } catch {
    fallback();
  } finally {
    URL.revokeObjectURL(url);
  }
  return {
    read() {
      const until = performance.now() + 3;
      while (job && performance.now() < until) {
        const step = job.next();
        if (!step.done) continue;
        solved = step.value;
        job = undefined;
      }
      return solved;
    },
    stop() {
      worker?.terminate();
      worker = undefined;
      job = undefined;
    },
  };
}
