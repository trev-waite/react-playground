/** Conductances of the faces towards +x, +y and +z on a grid with one cell of padding all round. */
type Grid = { n: readonly number[]; row: number; slab: number; a: Float32Array; b: Float32Array; c: Float32Array };
type Edges = (visit: (from: number, to: number, pull: number) => void) => void;

/** Where a cell lies in its grid, ten bits an axis, and its place in a grid of twice the spacing. */
const placed = (i: number, j: number, k: number) => i | (j << 10) | (k << 20);
const halved = (place: number) => (place >> 1) & placed(511, 511, 511);

/**
 * Merges the cells that share a block of 2 × 2 × 2 and reach each other inside it. Air on either side of a thin wall
 * stays apart, so a pocket behind a narrow neck keeps cells of its own however coarse the grid gets.
 */
function merge(places: Int32Array, edges: Edges, ends: Float32Array, live: (x: number) => boolean) {
  const up = Int32Array.from(places, (_, x) => x);
  const find = (x: number) => {
    while (up[x] !== x) x = up[x] = up[up[x]!]!;
    return x;
  };
  edges((x, y) => {
    if (halved(places[x]!) !== halved(places[y]!)) return;
    const [p, q] = [find(x), find(y)];
    up[Math.max(p, q)] = Math.min(p, q);
  });
  const into = new Int32Array(places.length).fill(-1),
    blocks: number[] = [];
  for (let x = 0; x < places.length; x++) {
    if (!live(x)) continue;
    // The first of a merged group is its root, so its number is already known.
    const root = find(x);
    into[x] = root === x ? blocks.push(halved(places[x]!)) - 1 : into[root]!;
  }
  const count = blocks.length;
  // Halving the summed conductance accounts for the doubled spacing between centres.
  const end = new Float32Array(count);
  for (let x = 0; x < places.length; x++) if (into[x]! >= 0) end[into[x]!]! += ends[x]! / 2;
  const between: Edges = visit =>
    edges((x, y, pull) => {
      if (into[x] !== into[y]) visit(into[x]!, into[y]!, pull / 2);
    });
  // Each cell's neighbours in one run, first with one entry for every face, then with a neighbour's faces summed.
  const from = new Int32Array(count + 1);
  between((x, y) => {
    from[x + 1]!++;
    from[y + 1]!++;
  });
  for (let x = 0; x < count; x++) from[x + 1]! += from[x]!;
  const next = from.slice(),
    to = new Int32Array(from[count]!),
    pull = new Float64Array(from[count]!);
  between((x, y, w) => {
    for (const [p, q] of [[x, y], [y, x]] as const) {
      to[next[p]!] = q;
      pull[next[p]!++] = w;
    }
  });
  const first = new Int32Array(count + 1),
    seen = new Int32Array(count).fill(-1),
    inverse = new Float32Array(count);
  let used = 0;
  for (let x = 0; x < count; x++) {
    let sum = end[x]!;
    for (let e = from[x]!; e < from[x + 1]!; e++) {
      const y = to[e]!,
        w = pull[e]!;
      sum += w;
      if (seen[y]! >= first[x]!) pull[seen[y]!]! += w;
      else {
        seen[y] = used;
        to[used] = y;
        pull[used++] = w;
      }
    }
    first[x + 1] = used;
    inverse[x] = sum > 0 ? 1 / sum : 0;
  }
  const level = { places: Int32Array.from(blocks), end, first, to: to.slice(0, used), pull: Float32Array.from(pull.subarray(0, used)), inverse, phi: new Float32Array(count), source: new Float32Array(count) };
  return { into, level };
}
type Level = ReturnType<typeof merge>["level"];

/**
 * Potential for given sources, by multigrid-preconditioned conjugate gradients in double precision. Next to the
 * browser's, whose coarse grids blur thin walls away, its coarse cells keep to one side of a wall. outlets ties cells to
 * a fixed potential beyond the grid, whose value the sources already include.
 */
export function pocketGrid({ n, row, slab, a, b, c }: Grid, outlets: Float32Array) {
  const [nx, ny, nz] = n as [number, number, number];
  const total = a.length;
  const inverse = new Float32Array(total),
    places = new Int32Array(total);
  for (let k = 1; k <= nz; k++)
    for (let j = 1; j <= ny; j++)
      for (let i = 1; i <= nx; i++) {
        const p = i + j * row + k * slab;
        const sum = a[p]! + a[p - 1]! + b[p]! + b[p - row]! + c[p]! + c[p - slab]! + outlets[p]!;
        inverse[p] = sum > 0 ? 1 / sum : 0;
        places[p] = placed(i - 1, j - 1, k - 1);
      }
  const { into, level } = merge(
    places,
    visit => {
      for (let p = 0; p < total; p++) {
        if (a[p]) visit(p, p + 1, a[p]!);
        if (b[p]) visit(p, p + row, b[p]!);
        if (c[p]) visit(p, p + slab, c[p]!);
      }
    },
    outlets,
    p => inverse[p]! > 0,
  );
  const levels = [level],
    maps: Int32Array[] = [];
  for (let l = level; l.places.length > 40 && levels.length < 10; ) {
    const { first, to, pull } = l;
    const coarse = merge(
      l.places,
      visit => {
        for (let x = 0; x + 1 < first.length; x++) for (let e = first[x]!; e < first[x + 1]!; e++) if (to[e]! > x) visit(x, to[e]!, pull[e]!);
      },
      l.end,
      () => true,
    );
    maps.push(coarse.into);
    levels.push((l = coarse.level));
  }

  /** Gauss-Seidel over a coarse level, from its first cell to its last or back. */
  function relax({ first, to, pull, inverse, phi, source }: Level, rounds: number, back: boolean) {
    const count = phi.length;
    for (let round = 0; round < rounds; round++)
      for (let m = 0; m < count; m++) {
        const x = back ? count - 1 - m : m,
          end = first[x + 1]!;
        let sum = source[x]!;
        for (let e = first[x]!; e < end; e++) sum += pull[e]! * phi[to[e]!]!;
        phi[x] = sum * inverse[x]!;
      }
  }
  // Going back over the cells in the reverse order keeps the cycle symmetric for the conjugate gradients.
  function cycle(depth: number) {
    const l = levels[depth]!,
      coarse = levels[depth + 1],
      map = maps[depth];
    const { first, to, pull, inverse, phi, source } = l;
    phi.fill(0);
    relax(l, coarse ? 2 : 12, false);
    if (coarse && map) {
      coarse.source.fill(0);
      for (let x = 0; x < phi.length; x++) {
        if (!inverse[x]) continue;
        let owed = source[x]! - phi[x]! / inverse[x]!;
        for (let e = first[x]!; e < first[x + 1]!; e++) owed += pull[e]! * phi[to[e]!]!;
        coarse.source[map[x]!]! += owed;
      }
      cycle(depth + 1);
      for (let x = 0; x < phi.length; x++) phi[x]! += coarse.phi[map[x]!]!;
    }
    relax(l, coarse ? 2 : 12, true);
  }

  const near = new Float32Array(total);
  // Red-black Gauss-Seidel over one slab of the grid itself.
  function smooth(source: Float64Array, k: number, colour: number) {
    for (let j = 1; j <= ny; j++) {
      const base = j * row + k * slab,
        end = base + nx;
      for (let p = base + 1 + ((j + k + colour) & 1); p <= end; p += 2)
        near[p] =
          inverse[p]! *
          (source[p]! +
            a[p]! * near[p + 1]! +
            a[p - 1]! * near[p - 1]! +
            b[p]! * near[p + row]! +
            b[p - row]! * near[p - row]! +
            c[p]! * near[p + slab]! +
            c[p - slab]! * near[p - slab]!);
    }
  }
  // Each sweep follows a slab behind the one before, which reads and writes just what whole sweeps in turn would, but
  // passes through memory once.
  function sweep(source: Float64Array, first: number, then?: (k: number) => void) {
    for (let k = 1; k <= nz + 4; k++) {
      for (let s = 0; s < 4; s++) if (k - s >= 1 && k - s <= nz) smooth(source, k - s, (first + s) & 1);
      if (then && k > 4) then(k - 4);
    }
  }
  /** Roughly the potential for these sources, into `near`. */
  function precondition(source: Float64Array) {
    near.fill(0);
    level.source.fill(0);
    // The last sweep left its own colour settled, so only the other still owes anything.
    sweep(source, 0, k => {
      for (let j = 1; j <= ny; j++) {
        const base = j * row + k * slab;
        for (let i = 1 + ((j + k) & 1); i <= nx; i += 2) {
          const p = base + i;
          if (!inverse[p]) continue;
          level.source[into[p]!]! +=
            source[p]! -
            near[p]! / inverse[p]! +
            a[p]! * near[p + 1]! +
            a[p - 1]! * near[p - 1]! +
            b[p]! * near[p + row]! +
            b[p - row]! * near[p - row]! +
            c[p]! * near[p + slab]! +
            c[p - slab]! * near[p - slab]!;
        }
      }
    });
    cycle(0);
    for (let p = 0; p < total; p++) if (inverse[p]) near[p] = near[p]! + level.phi[into[p]!]!;
    sweep(source, 1);
  }

  return (right: Float64Array, tolerance: number) => {
    const phi = new Float64Array(total),
      image = new Float64Array(total),
      direction = new Float64Array(total),
      left = right.slice();
    const size = Math.sqrt(left.reduce((sum, v) => sum + v * v, 0));
    let previous = Infinity,
      rounds = 0,
      short = Infinity;
    while (short >= tolerance && rounds < 60) {
      precondition(left);
      let energy = 0;
      for (let p = 0; p < total; p++) energy += left[p]! * near[p]!;
      const keep = energy / previous;
      previous = energy;
      for (let p = 0; p < total; p++) direction[p] = keep * direction[p]! + near[p]!;
      let bend = 0;
      for (let k = 1; k <= nz; k++)
        for (let j = 1; j <= ny; j++) {
          const base = j * row + k * slab;
          for (let p = base + 1; p <= base + nx; p++) {
            if (!inverse[p]) continue;
            const d = direction[p]!;
            const flow =
              a[p]! * (d - direction[p + 1]!) +
              a[p - 1]! * (d - direction[p - 1]!) +
              b[p]! * (d - direction[p + row]!) +
              b[p - row]! * (d - direction[p - row]!) +
              c[p]! * (d - direction[p + slab]!) +
              c[p - slab]! * (d - direction[p - slab]!) +
              outlets[p]! * d;
            image[p] = flow;
            bend += flow * d;
          }
        }
      const step = energy / bend;
      let rest = 0;
      for (let p = 0; p < total; p++) {
        phi[p]! += step * direction[p]!;
        const owed = left[p]! - step * image[p]!;
        left[p] = owed;
        rest += owed * owed;
      }
      short = Math.sqrt(rest) / size;
      rounds++;
    }
    return { phi, rounds };
  };
}
