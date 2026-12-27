// Conductances of the faces towards +x, +y and +z on a grid with one cell of
// padding all round. Cells without conductance stay out of the solution.
type Grid = {
  n: number[];
  row: number;
  slab: number;
  a: Float32Array;
  b: Float32Array;
  c: Float32Array;
};

// Potential for the given sources, by multigrid-preconditioned conjugate
// gradients. outlets ties cells to a fixed potential beyond the x ends or the
// outer walls, whose value right already includes.
export function* multigrid(
  grid: Grid,
  spacing: readonly number[],
  outlets: Float32Array,
  right: Float32Array,
  tolerance: number,
) {
  type Level = Grid & { h: number[]; inverse: Float32Array; phi: Float32Array; source: Float32Array };
  const level = (grid: Grid, h: number[]): Level => {
    const make = () => new Float32Array(grid.a.length);
    return { ...grid, h, inverse: make(), phi: make(), source: make() };
  };
  const levels = [level(grid, [...spacing])];
  const ends = [outlets];
  // Coarse cells merge pairs along each axis. Axes much more finely spaced
  // than the rest merge first, until the coupling evens out. Halving the
  // summed conductance accounts for the doubled spacing between centres.
  function merge(f: Level, end: Float32Array) {
    const finest = Math.min(...f.h);
    const by = f.h.map(h => (h < 2 * finest ? 1 : 0));
    const n = f.n.map((n, axis) => Math.ceil(n / (1 + by[axis]!)));
    const row = n[0]! + 2,
      slab = row * (n[1]! + 2);
    const make = () => new Float32Array(slab * (n[2]! + 2));
    const c = level(
      { n, row, slab, a: make(), b: make(), c: make() },
      f.h.map((h, axis) => h * (1 + by[axis]!)),
    );
    const out = make();
    const [bi, bj, bk] = by as [number, number, number];
    const [si, sj, sk] = by.map(b => 1 / (1 + b)) as [number, number, number];
    for (let k = 1; k <= f.n[2]!; k++)
      for (let j = 1; j <= f.n[1]!; j++)
        for (let i = 1; i <= f.n[0]!; i++) {
          const p = i + j * f.row + k * f.slab;
          const q = ((i + bi) >> bi) + ((j + bj) >> bj) * c.row + ((k + bk) >> bk) * c.slab;
          if (!(i & bi)) c.a[q]! += f.a[p]! * si;
          if (!(j & bj)) c.b[q]! += f.b[p]! * sj;
          if (!(k & bk)) c.c[q]! += f.c[p]! * sk;
          out[q]! += end[p]! * si;
        }
    levels.push(c);
    ends.push(out);
  }
  while (Math.min(...levels.at(-1)!.n) > 3) {
    merge(levels.at(-1)!, ends.at(-1)!);
    yield;
  }
  const top = levels[0]!;
  function invert({ a, b, c, row, slab, inverse }: Level, end: Float32Array) {
    for (let p = slab; p < inverse.length - slab; p++) {
      const sum = a[p]! + a[p - 1]! + b[p]! + b[p - row]! + c[p]! + c[p - slab]! + end[p]!;
      inverse[p] = sum > 0 ? 1 / sum : 0;
    }
  }
  for (const [depth, l] of levels.entries()) invert(l, ends[depth]!);
  // Red-black Gauss-Seidel over one slab.
  function smooth({ n, row, slab, a, b, c, inverse, phi, source }: Level, k: number, colour: number) {
    const nx = n[0]!,
      ny = n[1]!;
    for (let j = 1; j <= ny; j++) {
      const base = j * row + k * slab,
        end = base + nx;
      for (let p = base + 1 + ((j + k + colour) & 1); p <= end; p += 2)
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
  // Each sweep follows a slab behind the one before, which reads and writes
  // just what whole sweeps in turn would, but passes through memory once.
  function sweep(l: Level, rounds: number, first: number, then?: (k: number) => void) {
    const nz = l.n[2]!,
      sweeps = 2 * rounds;
    for (let k = 1; k <= nz + sweeps; k++) {
      for (let s = 0; s < sweeps; s++) if (k - s >= 1 && k - s <= nz) smooth(l, k - s, (first + s) & 1);
      if (then && k > sweeps) then(k - sweeps);
    }
  }
  function apply({ n, row, slab, a, b, c, inverse }: Level, x: Float32Array, out: Float32Array) {
    const [nx, ny, nz] = n as [number, number, number];
    for (let k = 1; k <= nz; k++)
      for (let j = 1; j <= ny; j++) {
        const base = j * row + k * slab,
          end = base + nx;
        for (let p = base + 1; p <= end; p++)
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
  // What a slab still owes, summed into the coarse cells that hold it. The
  // last sweep left its own colour settled, so only the other owes anything.
  function restrict({ n, row, slab, h, a, b, c, inverse, phi, source }: Level, coarse: Level, k: number) {
    const [bi, bj, bk] = coarse.h.map((d, axis) => (d > h[axis]! ? 1 : 0)) as [number, number, number];
    const into = coarse.source;
    const nx = n[0]!,
      ny = n[1]!;
    for (let j = 1; j <= ny; j++) {
      const base = j * row + k * slab,
        over = ((j + bj) >> bj) * coarse.row + ((k + bk) >> bk) * coarse.slab;
      for (let i = 1 + ((j + k) & 1); i <= nx; i += 2) {
        const p = base + i;
        if (inverse[p] === 0) continue;
        const q = over + ((i + bi) >> bi);
        into[q] =
          into[q]! +
          source[p]! -
          phi[p]! / inverse[p]! +
          a[p]! * phi[p + 1]! +
          a[p - 1]! * phi[p - 1]! +
          b[p]! * phi[p + row]! +
          b[p - row]! * phi[p - row]! +
          c[p]! * phi[p + slab]! +
          c[p - slab]! * phi[p - slab]!;
      }
    }
  }
  function correct({ n, row, slab, h, inverse, phi }: Level, coarse: Level) {
    const [bi, bj, bk] = coarse.h.map((d, axis) => (d > h[axis]! ? 1 : 0)) as [number, number, number];
    const [nx, ny, nz] = n as [number, number, number];
    const from = coarse.phi;
    for (let k = 1; k <= nz; k++)
      for (let j = 1; j <= ny; j++) {
        const base = j * row + k * slab,
          over = ((j + bj) >> bj) * coarse.row + ((k + bk) >> bk) * coarse.slab;
        for (let i = 1; i <= nx; i++)
          if (inverse[base + i]) phi[base + i] = phi[base + i]! + from[over + ((i + bi) >> bi)]!;
      }
  }
  // The reversed colour order after the coarse correction keeps the cycle
  // symmetric for the conjugate gradients.
  function cycle(depth: number) {
    const l = levels[depth]!,
      coarse = levels[depth + 1];
    l.phi.fill(0);
    if (coarse) {
      coarse.source.fill(0);
      sweep(l, 2, 0, k => restrict(l, coarse, k));
      cycle(depth + 1);
      correct(l, coarse);
    } else sweep(l, 12, 0);
    sweep(l, coarse ? 2 : 12, 1);
  }
  const dot = (x: Float32Array, y: Float32Array) => {
    let sum = 0;
    for (let p = 0; p < x.length; p++) sum += x[p]! * y[p]!;
    return sum;
  };
  /** Adds a share of one field to a share of another. */
  function blend(into: Float32Array, keep: number, from: Float32Array, share: number) {
    for (let p = 0; p < into.length; p++) into[p] = keep * into[p]! + share * from[p]!;
  }
  // Conjugate gradients.
  const phi = new Float32Array(right.length),
    image = new Float32Array(right.length);
  const left = top.source;
  left.set(right);
  const size = Math.sqrt(dot(left, left));
  let direction: Float32Array | undefined,
    previous = 1,
    residual = Infinity,
    iterations = 0;
  for (; iterations < 60; iterations++) {
    cycle(0);
    yield;
    const energy = dot(left, top.phi);
    if (!direction) direction = top.phi.slice();
    else blend(direction, energy / previous, top.phi, 1);
    previous = energy;
    apply(top, direction, image);
    const step = energy / dot(direction, image);
    blend(phi, 1, direction, step);
    blend(left, 1, image, -step);
    residual = Math.sqrt(dot(left, left)) / size;
    yield;
    if (residual < tolerance) break;
  }
  return { phi, iterations, residual };
}
