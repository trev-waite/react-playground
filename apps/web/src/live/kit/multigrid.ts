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
// Self-contained so a worker can run its source text.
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
  while (Math.min(...levels[levels.length - 1]!.n) > 3) {
    const f = levels[levels.length - 1]!,
      depth = levels.length - 1;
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
          out[q]! += ends[depth]![p]! * si;
        }
    levels.push(c);
    ends.push(out);
    yield;
  }
  const top = levels[0]!;
  for (const [depth, l] of levels.entries())
    for (let p = l.slab; p < l.phi.length - l.slab; p++) {
      const sum =
        l.a[p]! + l.a[p - 1]! + l.b[p]! + l.b[p - l.row]! + l.c[p]! + l.c[p - l.slab]! + ends[depth]![p]!;
      l.inverse[p] = sum > 0 ? 1 / sum : 0;
    }
  // Red-black Gauss-Seidel. The reversed colour order after the coarse
  // correction keeps the cycle symmetric for the conjugate gradients.
  function smooth({ n, row, slab, a, b, c, inverse, phi, source }: Level, colour: number) {
    const [nx, ny, nz] = n as [number, number, number];
    for (let k = 1; k <= nz; k++)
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
  // Pair each cell with the coarse cell that holds it.
  function transfer({ n, row, slab, h, inverse, phi, source }: Level, c: Level, left?: Float32Array) {
    const [bi, bj, bk] = c.h.map((d, axis) => (d > h[axis]! ? 1 : 0)) as [number, number, number];
    const [nx, ny, nz] = n as [number, number, number];
    const { source: into, phi: coarse } = c;
    for (let k = 1; k <= nz; k++)
      for (let j = 1; j <= ny; j++) {
        const base = j * row + k * slab,
          over = ((j + bj) >> bj) * c.row + ((k + bk) >> bk) * c.slab;
        for (let i = 1; i <= nx; i++) {
          const p = base + i;
          if (inverse[p] === 0) continue;
          const q = over + ((i + bi) >> bi);
          if (left) into[q] = into[q]! + source[p]! - left[p]!;
          else phi[p] = phi[p]! + coarse[q]!;
        }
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
      transfer(l, c, left);
      cycle(depth + 1);
      transfer(l, c);
    }
    for (let i = 0; i < (last ? 12 : 2); i++) for (const colour of [1, 0]) smooth(l, colour);
  }
  const dot = (x: Float32Array, y: Float32Array) => {
    let sum = 0;
    for (let p = 0; p < x.length; p++) sum += x[p]! * y[p]!;
    return sum;
  };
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
    residual = Math.sqrt(dot(left, left)) / size;
    yield;
    if (residual < tolerance) break;
  }
  return { phi, iterations, residual };
}
