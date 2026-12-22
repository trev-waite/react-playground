import type { Batch } from "./batch";
import { multigrid } from "./multigrid";
import { voxelize } from "./voxelize";

// Finite-volume potential flow on a symmetric half tunnel. Each solid face
// has zero normal flux. Only the exterior field is used for visualization.
export function* volumeFlow(parts: Batch[], ride: number, count: number) {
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
  const solid = yield* voxelize(parts, ride, dims, spacing, start);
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
    const flow = yield* multigrid(grid, spacing, outlets, right, 1e-4);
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

// The volume grid is 17.5 mm tall. Ride steps under a third of a cell
// barely change its solid cells, and the drawn paths shear with the
// pitched body.
export const volumeRide = (ride: number) => Math.round(ride / 5) * 5;
