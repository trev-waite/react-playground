import { multigrid } from "./multigrid";

type Batch = { vertices: number[] | Float32Array; indices: number[] | Uint32Array };
type Raster = (
  parts: Batch[],
  ride: number,
  dims: number[],
  spacing: number[],
  start: number[],
) => Generator<void, Uint8Array>;

// The part of the grid around the car, resampled for the GPU. Metres, with
// the half car at z > 0.
export const carBox = {
  dims: [160, 64, 40],
  spacing: [0.036, 0.022, 0.028],
  start: [-4.9, 0, 0],
} as const;
// Velocities pack into 10 bits over [-1.5, 2.5] times the inlet speed.
export const velocityRange = [-1.5, 4] as const;

// Steady potential flow past the mesh over a symmetric half of the road. The
// outer boundary is undisturbed air. Partly blocked faces keep their open
// fraction, which avoids a staircase on curved bodywork.
// Self-contained so a worker can run its source text.
export function* solveCarField(
  parts: Batch[],
  ride: number,
  box: { dims: readonly number[]; spacing: readonly number[]; start: readonly number[] },
  range: readonly number[],
  raster: Raster,
  solver = multigrid,
) {
  const outer = 16;
  const near = box.dims as number[];
  const h = box.spacing as number[];
  // Rasterize at half the cell size, then keep what the outside air can reach.
  const fine = near.map(n => 2 * n);
  const [fx, fy, fz] = fine as [number, number, number];
  const shell = yield* raster(parts, ride, fine, h.map(d => d / 2), box.start as number[]);
  const fxy = fx * fy;
  const queue = new Int32Array(shell.length);
  let tail = 0;
  // Flood with a probe two cells wide, so hairline gaps between panels do not
  // connect sealed cavities to the outside.
  const reach = (p: number) => {
    if (shell[p]! & 6) return;
    for (let m = 0; m < 8; m++)
      if (shell[p + (m & 1) + ((m >> 1) & 1) * fx + (m >> 2) * fxy]! & 1) {
        shell[p]! |= 2;
        return;
      }
    shell[p]! |= 4;
    queue[tail++] = p;
  };
  for (let z = 0; z < fz - 1; z++) for (let x = 0; x < fx - 1; x++) reach(x + (fy - 2) * fx + z * fxy);
  for (let head = 0; head < tail; head++) {
    if ((head & 131071) === 0) yield;
    const p = queue[head]!,
      x = p % fx,
      y = ((p - x) / fx) % fy,
      z = Math.floor(p / fxy);
    if (x) reach(p - 1);
    if (x < fx - 2) reach(p + 1);
    if (y) reach(p - fx);
    if (y < fy - 2) reach(p + fx);
    if (z) reach(p - fxy);
    if (z < fz - 2) reach(p + fxy);
  }
  for (let head = 0; head < tail; head++)
    for (let m = 0; m < 8; m++) shell[queue[head]! + (m & 1) + ((m >> 1) & 1) * fx + (m >> 2) * fxy]! |= 8;
  const open = (x: number, y: number, z: number) => {
    if (x < 0 || x >= fx || y >= fy || z >= fz) return true;
    return shell[x + y * fx + z * fxy]! > 7;
  };

  // Cells carry one of padding, so neighbours need no bounds tests. a, b and
  // c hold the conductance of the faces towards +x, +y and +z.
  const n = near.map((n, axis) => n + outer * (axis ? 1 : 2));
  const [nx, ny, nz] = n as [number, number, number];
  const row = nx + 2,
    slab = row * (ny + 2),
    total = slab * (nz + 2);
  const make = () => new Float32Array(total);
  const top = { n, row, slab, a: make(), b: make(), c: make() };
  const areas = [make(), make(), make()];
  const outlets = make(),
    right = make();
  // Offsets of the four half-size cells on a face towards +axis, and of the
  // four behind it.
  const probes = [0, 1, 2].map(axis =>
    [0, 1, 2, 3].map(m => {
      const q = [0, 0, 0];
      q[axis] = 1;
      q[(axis + 1) % 3] = m & 1;
      q[(axis + 2) % 3] = m >> 1;
      return q as [number, number, number];
    }),
  );
  for (let k = 0; k < nz; k++) {
    yield;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const p = i + 1 + (j + 1) * top.row + (k + 1) * top.slab;
        const x = 2 * (i - outer),
          y = 2 * j,
          z = 2 * k;
        const clear = x < -2 || x >= fx || y >= fy || z >= fz;
        for (let axis = 0; axis < 3; axis++) {
          const area = h[(axis + 1) % 3]! * h[(axis + 2) % 3]!;
          let free = clear ? 1 : 0;
          if (!clear)
            for (const [a, b, c] of probes[axis]!)
              if (
                open(x + a, y + b, z + c) &&
                open(x + a + (axis === 0 ? 1 : 0), y + b + (axis === 1 ? 1 : 0), z + c + (axis === 2 ? 1 : 0))
              )
                free += 0.25;
          areas[axis]![p] = area * free;
          const last = axis === 0 ? i === nx - 1 : axis === 1 ? j === ny - 1 : k === nz - 1;
          if (!last) (axis === 0 ? top.a : axis === 1 ? top.b : top.c)[p] = (area * free) / h[axis]!;
          else {
            // Undisturbed air beyond the outlet, roof and side.
            const drop = (2 * area) / h[axis]!;
            outlets[p]! += drop;
            if (axis) right[p]! += drop * (nx - i - 0.5) * h[0]!;
          }
          if (axis === 0 && i === 0) right[p]! += area;
        }
      }
  }
  const { phi, iterations, residual } = yield* solver(top, h, outlets, right, 3e-5);

  // Average the two face velocities of each cell by open area, then extend
  // them a few cells into the bodywork for samples taken at its surface.
  const [bx, by, bz] = near as [number, number, number];
  const size = bx * by * bz;
  const velocity = new Float32Array(3 * size);
  let known = new Uint8Array(size);
  const strides = [1, top.row, top.slab];
  for (let k = 0; k < bz; k++)
    for (let j = 0; j < by; j++)
      for (let i = 0; i < bx; i++) {
        const p = i + outer + 1 + (j + 1) * top.row + (k + 1) * top.slab;
        const q = i + j * bx + k * bx * by;
        let free = 0;
        for (let axis = 0; axis < 3; axis++) {
          const s = strides[axis]!,
            conductance = [top.a, top.b, top.c][axis]!;
          const flux = conductance[p]! * (phi[p]! - phi[p + s]!) + conductance[p - s]! * (phi[p - s]! - phi[p]!);
          const area = areas[axis]![p]! + areas[axis]![p - s]!;
          free += area;
          velocity[3 * q + axis] = area ? flux / area : 0;
        }
        if (free > 0) known[q] = 3;
      }
  for (let pass = 0; pass < 4; pass++) {
    yield;
    const next = known.slice();
    for (let q = 0; q < size; q++) {
      if (known[q]) continue;
      const i = q % bx,
        j = Math.floor(q / bx) % by,
        k = Math.floor(q / (bx * by));
      let count = 0;
      const sum = [0, 0, 0];
      const add = (inside: boolean, r: number) => {
        if (!inside || !known[r]) return;
        count++;
        for (let axis = 0; axis < 3; axis++) sum[axis]! += velocity[3 * r + axis]!;
      };
      add(i > 0, q - 1);
      add(i < bx - 1, q + 1);
      add(j > 0, q - bx);
      add(j < by - 1, q + bx);
      add(k > 0, q - bx * by);
      add(k < bz - 1, q + bx * by);
      if (!count) continue;
      for (let axis = 0; axis < 3; axis++) velocity[3 * q + axis] = sum[axis]! / count;
      next[q] = 1;
    }
    known = next;
  }
  const texels = new Uint32Array(size);
  for (let q = 0; q < size; q++) {
    let packed = 0;
    for (let axis = 0; axis < 3; axis++) {
      const level = Math.round(((velocity[3 * q + axis]! - range[0]!) / range[1]!) * 1023);
      packed |= Math.max(0, Math.min(1023, level)) << (10 * axis);
    }
    // The alpha bits are 3 in open air, 1 for an extended value, 0 deep inside.
    texels[q] = (packed | (known[q]! << 30)) >>> 0;
  }
  return { texels, iterations, residual };
}

// Whether a point lies in open air. Beyond the grid everything does.
export function isAir(texels: Uint32Array, x: number, y: number, z: number) {
  let q = 0,
    stride = 1;
  for (const [axis, p] of [x, y, Math.abs(z)].entries()) {
    const cell = Math.floor((p - carBox.start[axis]!) / carBox.spacing[axis]!);
    if (cell >= carBox.dims[axis]!) return true;
    q += stride * Math.max(0, cell);
    stride *= carBox.dims[axis]!;
  }
  return texels[q]! >>> 30 === 3;
}

// Trilinear velocity from the packed grid, written into out.
export function sampleCarField(texels: Uint32Array, x: number, y: number, z: number, out: [number, number, number]) {
  const { dims, spacing, start } = carBox;
  const cell = [x, y, Math.abs(z)].map((p, axis) =>
    Math.max(0, Math.min(dims[axis]! - 1.001, (p - start[axis]!) / spacing[axis]! - 0.5)),
  );
  const low = cell.map(Math.floor);
  out[0] = out[1] = out[2] = 0;
  for (let m = 0; m < 8; m++) {
    let weight = 1,
      q = 0,
      stride = 1;
    for (let axis = 0; axis < 3; axis++) {
      const high = (m >> axis) & 1,
        f = cell[axis]! - low[axis]!;
      weight *= high ? f : 1 - f;
      q += stride * (low[axis]! + high);
      stride *= dims[axis]!;
    }
    const packed = texels[q]!;
    for (let axis = 0; axis < 3; axis++)
      out[axis]! += weight * (velocityRange[0] + (((packed >>> (10 * axis)) & 1023) / 1023) * velocityRange[1]);
  }
  if (z < 0) out[2] = -out[2];
  return out;
}
