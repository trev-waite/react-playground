import type { Batch } from "./batch";
import { multigrid } from "./multigrid";
import { voxelize } from "./voxelize";

// The part of the grid around the car, resampled for the GPU. Metres, with
// the half car at z > 0.
export const carBox = {
  dims: [160, 64, 40],
  spacing: [0.036, 0.022, 0.028],
  start: [-4.9, 0, 0],
} as const;
// Velocities pack into 10 bits over [-1.5, 2.5] times the inlet speed.
export const velocityRange = [-1.5, 4] as const;
// Ride height the bodywork flow is solved at, in mm. The field rides with the
// body, so one solution serves every setup.
export const fieldRide = 36;

// The cells outside air can reach, as ones. A probe two cells wide floods in
// from the roof, so hairline gaps between panels do not connect sealed
// cavities to the outside.
function reached(solid: Uint8Array, nx: number, ny: number) {
  const xy = nx * ny,
    size = solid.length;
  // Where the probe cannot stand: its lowest corner here, any cell solid.
  const shut = solid.slice();
  for (const s of [1, nx, xy]) for (let p = 0; p < size - s; p++) shut[p]! |= shut[p + s]!;
  shut.fill(1, size - xy);
  for (let z = 0; z < size; z += xy) {
    shut.fill(1, z + xy - nx, z + xy);
    for (let p = z + nx - 1; p < z + xy; p += nx) shut[p] = 1;
  }
  // Floods whole rows at a time. Those last cells along each axis stay shut,
  // so no row runs on into the next.
  const air = new Uint8Array(size);
  const queue: number[] = [];
  for (let z = 0; z < size; z += xy) for (let p = z + xy - 2 * nx; p < z + xy - nx; p++) if (!shut[p]) queue.push(p);
  while (queue.length) {
    let from = queue.pop()!;
    if (shut[from]) continue;
    let to = from + 1;
    while (from > 0 && !shut[from - 1]) from--;
    while (!shut[to]) to++;
    shut.fill(1, from, to);
    air.fill(1, from, to);
    for (const s of [-xy, -nx, nx, xy]) {
      if (from + s < 0) continue;
      for (let p = from + s; p < to + s; p++) if (!shut[p] && (p === from + s || shut[p - 1])) queue.push(p);
    }
  }
  for (const s of [1, nx, xy]) for (let p = size - 1; p >= s; p--) air[p]! |= air[p - s]!;
  return air;
}

// Steady potential flow past the mesh over a symmetric half of the road. The
// outer boundary is undisturbed air. Partly blocked faces keep their open
// fraction, which avoids a staircase on curved bodywork.
export function* solveCarField(
  parts: Batch[],
  ride: number,
  box: { dims: readonly number[]; spacing: readonly number[]; start: readonly number[] },
  range: readonly number[],
) {
  const outer = 16;
  const near = box.dims as number[];
  const h = box.spacing as number[];
  // Rasterize at half the cell size, then keep what the outside air can reach.
  const fine = near.map(n => 2 * n);
  const [fx, fy] = fine as [number, number, number];
  const solid = yield* voxelize(parts, ride, fine, h.map(d => d / 2), box.start as number[]);
  yield;
  const air = reached(solid, fx, fy);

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
  const faces = [top.a, top.b, top.c];
  const ahead = [1, fx, fx * fy];
  function layer(k: number) {
    for (let axis = 0; axis < 3; axis++) {
      const area = h[(axis + 1) % 3]! * h[(axis + 2) % 3]!,
        drop = (2 * area) / h[axis]!;
      const open = areas[axis]!,
        face = faces[axis]!;
      const s = ahead[axis]!,
        u = ahead[(axis + 1) % 3]!,
        v = ahead[(axis + 2) % 3]!;
      for (let j = 0; j < ny; j++) {
        const base = 1 + (j + 1) * row + (k + 1) * slab;
        open.fill(area, base, base + nx);
        if (j < near[1]! && k < near[2]!)
          for (let i = axis ? 0 : -1; i < near[0]!; i++) {
            // The four half-size cells behind the face, and the four beyond it.
            const q = 2 * i + 2 * j * fx + 2 * k * fx * fy + s;
            let free = 4;
            if (i >= 0) free = air[q]! + air[q + u]! + air[q + v]! + air[q + u + v]!;
            if (axis === 0 ? i < near[0]! - 1 : axis === 1 ? j < near[1]! - 1 : k < near[2]! - 1) {
              const r = q + s;
              if (free === 4) free = air[r]! + air[r + u]! + air[r + v]! + air[r + u + v]!;
              else if (free)
                free =
                  (air[q]! & air[r]!) +
                  (air[q + u]! & air[r + u]!) +
                  (air[q + v]! & air[r + v]!) +
                  (air[q + u + v]! & air[r + u + v]!);
            }
            open[base + i + outer] = (area * free) / 4;
          }
        const last = axis === 1 ? j === ny - 1 : axis === 2 && k === nz - 1;
        // Undisturbed air beyond the outlet, roof and side.
        for (let i = 0; i < nx; i++)
          if (!last && (axis || i < nx - 1)) face[base + i] = open[base + i]! / h[axis]!;
          else {
            outlets[base + i]! += drop;
            if (axis) right[base + i]! += drop * (nx - i - 0.5) * h[0]!;
          }
        if (!axis) right[base]! += area;
      }
    }
  }
  for (let k = 0; k < nz; k++) {
    yield;
    layer(k);
  }
  const { phi, iterations, residual } = yield* multigrid(top, h, outlets, right, 3e-5);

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
