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

  // Each level pads its cells by one so neighbours need no bounds tests.
  // a, b and c hold the conductance of the faces towards +x, +y and +z.
  type Level = {
    n: number[];
    row: number;
    slab: number;
    a: Float32Array;
    b: Float32Array;
    c: Float32Array;
    inverse: Float32Array;
    phi: Float32Array;
    source: Float32Array;
  };
  function level(n: number[]): Level {
    const row = n[0]! + 2,
      slab = row * (n[1]! + 2),
      total = slab * (n[2]! + 2);
    const make = () => new Float32Array(total);
    return { n, row, slab, a: make(), b: make(), c: make(), inverse: make(), phi: make(), source: make() };
  }
  const levels = [level(near.map((n, axis) => n + outer * (axis ? 1 : 2)))];
  const top = levels[0]!;
  const [nx, ny, nz] = top.n as [number, number, number];
  const areas = [0, 1, 2].map(() => new Float32Array(top.phi.length));
  const outlets = [new Float32Array(top.phi.length)];
  const right = new Float32Array(top.phi.length);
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
            outlets[0]![p]! += drop;
            if (axis) right[p]! += drop * (nx - i - 0.5) * h[0]!;
          }
          if (axis === 0 && i === 0) right[p]! += area;
        }
      }
  }
  // Coarse cells merge 2 x 2 x 2 blocks. Halving the summed conductance
  // accounts for the doubled spacing between their centres.
  while (Math.min(...levels[levels.length - 1]!.n) > 3) {
    const f = levels[levels.length - 1]!,
      depth = levels.length - 1;
    const c = level(f.n.map(n => Math.ceil(n / 2)));
    const out = new Float32Array(c.phi.length);
    for (let k = 1; k <= f.n[2]!; k++)
      for (let j = 1; j <= f.n[1]!; j++)
        for (let i = 1; i <= f.n[0]!; i++) {
          const p = i + j * f.row + k * f.slab;
          const q = ((i + 1) >> 1) + ((j + 1) >> 1) * c.row + ((k + 1) >> 1) * c.slab;
          if (!(i & 1)) c.a[q]! += f.a[p]! / 2;
          if (!(j & 1)) c.b[q]! += f.b[p]! / 2;
          if (!(k & 1)) c.c[q]! += f.c[p]! / 2;
          out[q]! += outlets[depth]![p]! / 2;
        }
    levels.push(c);
    outlets.push(out);
    yield;
  }
  for (const [depth, l] of levels.entries())
    for (let p = l.slab; p < l.phi.length - l.slab; p++) {
      const sum =
        l.a[p]! + l.a[p - 1]! + l.b[p]! + l.b[p - l.row]! + l.c[p]! + l.c[p - l.slab]! + outlets[depth]![p]!;
      l.inverse[p] = sum > 0 ? 1 / sum : 0;
    }
  // Red-black Gauss-Seidel. The reversed colour order after the coarse
  // correction keeps the cycle symmetric for the conjugate gradients.
  function smooth({ n, row, slab, a, b, c, inverse, phi, source }: Level, colour: number) {
    for (let k = 1; k <= n[2]!; k++)
      for (let j = 1; j <= n[1]!; j++) {
        const base = j * row + k * slab;
        for (let p = base + 1 + ((j + k + colour) & 1); p <= base + n[0]!; p += 2)
          phi[p] =
            inverse[p]! *
            (source[p]! +
              a[p]! * phi[p + 1]! +
              a[p - 1]! * phi[p - 1]! +
              b[p]! * phi[p + row]! +
              b[p - row]! * phi[p - row]! +
              c[p]! * phi[p + slab]! +
              c[p - slab]! * phi[p - slab]!);
      }
  }
  function apply({ n, row, slab, a, b, c, inverse }: Level, x: Float32Array, out: Float32Array) {
    for (let k = 1; k <= n[2]!; k++)
      for (let j = 1; j <= n[1]!; j++) {
        const base = j * row + k * slab;
        for (let p = base + 1; p <= base + n[0]!; p++)
          out[p] = inverse[p]!
            ? x[p]! / inverse[p]! -
                a[p]! * x[p + 1]! -
                a[p - 1]! * x[p - 1]! -
                b[p]! * x[p + row]! -
                b[p - row]! * x[p - row]! -
                c[p]! * x[p + slab]! -
                c[p - slab]! * x[p - slab]!
            : 0;
      }
  }
  const scratch = levels.map(l => new Float32Array(l.phi.length));
  function cycle(depth: number) {
    const l = levels[depth]!;
    l.phi.fill(0);
    const last = depth === levels.length - 1;
    for (let i = 0; i < (last ? 12 : 2); i++) for (const colour of [0, 1]) smooth(l, colour);
    if (!last) {
      const c = levels[depth + 1]!,
        left = scratch[depth]!;
      apply(l, l.phi, left);
      c.source.fill(0);
      for (let pass = 0; pass < 2; pass++) {
        if (pass) cycle(depth + 1);
        for (let k = 1; k <= l.n[2]!; k++)
          for (let j = 1; j <= l.n[1]!; j++) {
            const base = j * l.row + k * l.slab,
              coarse = ((j + 1) >> 1) * c.row + ((k + 1) >> 1) * c.slab;
            for (let i = 1; i <= l.n[0]!; i++) {
              const p = base + i,
                q = coarse + ((i + 1) >> 1);
              if (!l.inverse[p]) continue;
              if (pass) l.phi[p]! += c.phi[q]!;
              else c.source[q]! += l.source[p]! - left[p]!;
            }
          }
      }
    }
    for (let i = 0; i < (last ? 12 : 2); i++) for (const colour of [1, 0]) smooth(l, colour);
  }
  const dot = (x: Float32Array, y: Float32Array) => {
    let sum = 0;
    for (let p = 0; p < x.length; p++) sum += x[p]! * y[p]!;
    return sum;
  };
  // Multigrid-preconditioned conjugate gradients.
  const phi = new Float32Array(top.phi.length),
    image = new Float32Array(top.phi.length);
  const left = top.source;
  left.set(right);
  const goal = 3e-5 * Math.sqrt(dot(left, left));
  let direction: Float32Array | undefined,
    previous = 1,
    residual = Infinity,
    iterations = 0;
  for (; iterations < 60; iterations++) {
    cycle(0);
    yield;
    const energy = dot(left, top.phi);
    if (!direction) direction = top.phi.slice();
    else {
      const beta = energy / previous;
      for (let p = 0; p < phi.length; p++) direction[p] = top.phi[p]! + beta * direction[p]!;
    }
    previous = energy;
    apply(top, direction, image);
    const step = energy / dot(direction, image);
    for (let p = 0; p < phi.length; p++) {
      phi[p]! += step * direction[p]!;
      left[p]! -= step * image[p]!;
    }
    residual = Math.sqrt(dot(left, left));
    yield;
    if (residual < goal) break;
  }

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
  return { texels, iterations, residual: (residual / goal) * 3e-5 };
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
