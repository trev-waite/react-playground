import { CELL, distanceAt, GRID, lumps, pastOf, REACH, type Shape } from "./shape";

/**
 * The skin of the ice as triangles. The grid a berg is weighed by is too coarse for a face of ice, so its surface is
 * roughened on one twice as fine: cracked flats and gullies in the air, and hollows melted by the sea below.
 */

const FINE = GRID * 2;
const HALF_CELL = CELL / 2;
/** Farther out or in than these from the smooth surface, roughness cannot matter. */
const OUTER = 0.15;
const INNER = -0.22;
/** How far under the berg's old skin a corner's `deep` can tell. */
export const DEEPEST = 2;
/** Bytes to a corner: place and depth as four 16-bit numbers, then which way it faces, then four traits. */
export const STRIDE = 16;

/** Distances to the whole berg's roughened surface, x fastest. */
type Crust = Float32Array;
export type Mesh = { corners: ArrayBuffer; triangles: Uint32Array<ArrayBuffer> };
/** The way up when it was snowed on, and how high the water stood. */
type Waterline = readonly [number, number, number, number];

const finePlace = (index: number) => (index + 0.5) * HALF_CELL - REACH;
const ease = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function dice(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return (n ^ (n >>> 16)) >>> 0;
}

type Point = { far: number; x: number; y: number; z: number; own: number };
/** The two nearest of a scatter of points, one to each unit cube: how far off each is, where, and a number of its own. */
let closest: Point = { far: 0, x: 0, y: 0, z: 0, own: 0 };
let runnerUp: Point = { ...closest };
const STEPS = [0, -1, 1] as const;
function nearest(x: number, y: number, z: number) {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  closest.far = runnerUp.far = Infinity;
  // How near any point of the cells to one side can be. The cell it is in, and those beside, come first.
  const gap = (step: number, part: number) => (step === 0 ? 0 : step < 0 ? part ** 2 : (1 - part) ** 2);
  for (const c of STEPS) {
    const deep = gap(c, z - iz);
    for (const b of STEPS) {
      const high = deep + gap(b, y - iy);
      if (high >= runnerUp.far) continue;
      for (const a of STEPS) {
        if (high + gap(a, x - ix) >= runnerUp.far) continue;
        const own = dice(ix + a, iy + b, iz + c);
        const px = ix + a + (own & 1023) / 1024;
        const py = iy + b + ((own >>> 10) & 1023) / 1024;
        const pz = iz + c + ((own >>> 20) & 1023) / 1024;
        const far = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
        if (far >= runnerUp.far) continue;
        const kept = runnerUp;
        if (far < closest.far) [closest, runnerUp] = [kept, closest];
        kept.far = far;
        kept.x = px;
        kept.y = py;
        kept.z = pz;
        kept.own = own;
      }
    }
  }
  closest.far = Math.sqrt(closest.far);
  runnerUp.far = Math.sqrt(runnerUp.far);
}

/** How wide and how tall the flats are that slabs leave behind. */
const WIDE = 0.78;
const TALL = 1.25;

/** Gives how far in a berg's surface stands, at a place, from where its smooth one would. */
function roughnessOf(shape: Shape, up: Waterline) {
  /** The flat that each slab left: which way it faces, and how far out it lies. */
  const flats = new Map<number, readonly [number, number, number, number]>();

  function flatAt(point: Point) {
    const { own } = point;
    const kept = flats.get(own);
    if (kept) return kept;
    const [x, y, z] = [point.x * WIDE, point.y * TALL, point.z * WIDE];
    const e = 0.22;
    const slope = [distanceAt(shape, x + e, y, z) - distanceAt(shape, x - e, y, z), distanceAt(shape, x, y + e, z) - distanceAt(shape, x, y - e, z), distanceAt(shape, x, y, z + e) - distanceAt(shape, x, y, z - e)] as const;
    // Not quite along the surface, and some deeper than others.
    const tilt = (bits: number) => (((own >>> bits) & 63) / 63 - 0.5) * 0.34;
    const [nx, ny, nz] = [slope[0] / (2 * e) + tilt(3), slope[1] / (2 * e) + tilt(9), slope[2] / (2 * e) + tilt(15)];
    const flat = [nx, ny, nz, distanceAt(shape, x, y, z) - nx * x - ny * y - nz * z + ((own & 31) / 31 - 0.5) * 0.09] as const;
    flats.set(own, flat);
    return flat;
  }

  return (x: number, y: number, z: number, smooth: number): number => {
    const high = x * up[0] + y * up[1] + z * up[2] - up[3];
    const wander = lumps(x * 1.4, y * 1.4, z * 1.4, 11);
    const dry = ease(-0.12, 0.1, high);
    const bent = wander * 0.07;
    nearest((x + bent) / WIDE, y / TALL, (z - bent) / WIDE);
    const margin = runnerUp.far - closest.far;
    const loose = (closest.own >>> 21) & 1;
    const outOf = (flat: ReturnType<typeof flatAt>) => flat[0] * x + flat[1] * y + flat[2] * z + flat[3];
    let out = outOf(flatAt(closest));
    // From one flat to the next is a steep face, not a gap.
    if (margin < 0.14) out += (outOf(flatAt(runnerUp)) - out) * (0.5 - (margin / 0.14) * 0.5);
    let depth = Math.max(-0.13, Math.min(0.15, out - smooth)) * (0.35 + 0.65 * ease(0.05, 0.5, high));
    depth += lumps(x * 6.3, y * 6.3, z * 6.3, 12) * 0.012;
    if (dry > 0) {
      // Cracks between the slabs, gullies that run down them, and a ledge where each year's snow was laid flat.
      const crack = (1 - ease(0, 0.09, margin)) * loose;
      const gully = Math.max(0, 1 - Math.abs(lumps(x * 3.1 + wander, y * 0.7, z * 3.1, 14)) * 4.5);
      const year = high * 6.5 + wander * 0.7;
      depth += dry * (crack * 0.05 + gully * gully * 0.045 + (year - Math.floor(year) - 0.5) * 0.022);
    }
    if (dry < 1) {
      // Hollows the sea has melted, with sharp rims.
      nearest(x * 2.7 + wander * 0.4, y * 2.7, z * 2.7);
      depth += (1 - dry) * (0.045 - Math.min(0.5, closest.far * closest.far) * 0.19 + lumps(x * 2.9, y * 1.1, z * 2.9, 15) * 0.03);
    }
    // The sea eats a notch along its own surface.
    return depth + 0.06 * Math.exp(-(((high - 0.015) / 0.05) ** 2));
  };
}

/** Roughens a whole berg, once the way it floats is known. */
export function carve(shape: Shape, up: Waterline): Crust {
  const { whole } = shape;
  const roughness = roughnessOf(shape, up);
  const crust = new Float32Array(FINE ** 3);
  const last = GRID - 1;
  for (let k = 0, to = 0; k < FINE; k++) {
    // Each fine cell's middle is a quarter of the way from one coarse one's to the next.
    const [k0, k1] = [k >> 1, Math.min(last, Math.max(0, (k >> 1) + (k & 1 ? 1 : -1)))];
    for (let j = 0; j < FINE; j++) {
      const [j0, j1] = [j >> 1, Math.min(last, Math.max(0, (j >> 1) + (j & 1 ? 1 : -1)))];
      const rows = [GRID * (j0 + GRID * k0), GRID * (j1 + GRID * k0), GRID * (j0 + GRID * k1), GRID * (j1 + GRID * k1)] as const;
      for (let i = 0; i < FINE; i++, to++) {
        const i0 = i >> 1;
        const near = whole[rows[0] + i0]!;
        if (near > 0.45 || near < -0.45) {
          crust[to] = near;
          continue;
        }
        const i1 = Math.min(last, Math.max(0, i0 + (i & 1 ? 1 : -1)));
        const along = (row: number) => whole[row + i0]! * 0.75 + whole[row + i1]! * 0.25;
        const smooth = (along(rows[0]) * 0.75 + along(rows[1]) * 0.25) * 0.75 + (along(rows[2]) * 0.75 + along(rows[3]) * 0.25) * 0.25;
        crust[to] = smooth > OUTER || smooth < INNER ? smooth : smooth + roughness(finePlace(i), finePlace(j), finePlace(k), smooth);
      }
    }
  }
  return crust;
}

/** A growing list of numbers. */
function listOf<T extends Uint32Array | Int16Array>(make: (length: number) => T, length: number) {
  let kept = make(length);
  return {
    count: 0,
    get all() {
      return kept;
    },
    room(more: number) {
      if (this.count + more <= kept.length) return;
      const wider = make(kept.length * 2);
      wider.set(kept);
      kept = wider;
    },
  };
}

/**
 * Wraps a shape in triangles: one corner in each cell the surface passes through, where it crosses on average, joined
 * across every edge between cells that it cuts.
 */
export function wrap(shape: Shape, crust: Crust): Mesh {
  const { cuts } = shape;
  const layer = FINE * FINE;
  let [below, above] = [new Float32Array(layer), new Float32Array(layer)];
  let [before, here] = [new Int32Array(layer), new Int32Array(layer)];
  /** The first and last cell of each row that is in the ice, so the empty ones are never looked at. */
  let [lowBelow, lowAbove, highBelow, highAbove] = [new Int32Array(FINE), new Int32Array(FINE), new Int32Array(FINE), new Int32Array(FINE)];
  const corners = listOf(length => new Int16Array(length), 1 << 17);
  const triangles = listOf(length => new Uint32Array(length), 1 << 17);
  let count = 0;

  function fill(into: Float32Array, k: number) {
    const z = finePlace(k);
    for (let j = 0, to = 0; j < FINE; j++) {
      const y = finePlace(j);
      let [low, high] = [FINE, -1];
      for (let i = 0; i < FINE; i++, to++) {
        let far = crust[k * layer + to]!;
        if (far < 0.3) {
          for (const cut of cuts) far = Math.max(far, cut.side * pastOf(cut, finePlace(i), y, z));
          if (far < 0) {
            if (high < 0) low = i;
            high = i;
          }
        }
        into[to] = far;
      }
      lowAbove[j] = low;
      highAbove[j] = high;
    }
  }

  const value = new Float64Array(8);
  function corner(i: number, j: number, k: number, to: number) {
    let [x, y, z, crossings] = [0, 0, 0, 0];
    for (let a = 0; a < 8; a++) {
      for (const bit of [1, 2, 4]) {
        const b = a | bit;
        if (b === a || value[a]! < 0 === value[b]! < 0) continue;
        const part = value[a]! / (value[a]! - value[b]!);
        x += bit === 1 ? part : a & 1;
        y += bit === 2 ? part : (a >> 1) & 1;
        z += bit === 4 ? part : a >> 2;
        crossings++;
      }
    }
    const [px, py, pz] = [finePlace(i + x / crossings), finePlace(j + y / crossings), finePlace(k + z / crossings)];
    let [nx, ny, nz] = [0, 0, 0];
    for (let a = 0; a < 8; a++) {
      nx += a & 1 ? value[a]! : -value[a]!;
      ny += a & 2 ? value[a]! : -value[a]!;
      nz += a & 4 ? value[a]! : -value[a]!;
    }
    const long = Math.hypot(nx, ny, nz) || 1;
    [nx, ny, nz] = [nx / long, ny / long, nz / long];

    const old = crust[(k * FINE + j) * FINE + i]!;
    const smooth = distanceAt(shape, px, py, pz);
    // How open it is to the sky, how thin the ice behind it, how freshly broken, and how far down a crack.
    const open = Math.min(1, Math.max(0, 0.42 + distanceAt(shape, px + nx * 0.42, py + ny * 0.42, pz + nz * 0.42) * 1.05 + distanceAt(shape, px + nx * 0.14, py + ny * 0.14, pz + nz * 0.14) * 1.1));
    const thin = ease(-1.1, 0, distanceAt(shape, px - nx * 0.75, py - ny * 0.75, pz - nz * 0.75));
    const fresh = ease(0.05, 0.12, -old);
    const crack = Math.min(1, Math.max(0, 0.5 - smooth * 5));
    corners.room(STRIDE / 2);
    const [all, from] = [corners.all, corners.count];
    all[from] = (px / REACH) * 32767;
    all[from + 1] = (py / REACH) * 32767;
    all[from + 2] = (pz / REACH) * 32767;
    all[from + 3] = (Math.min(DEEPEST, Math.max(0, -old)) / DEEPEST) * 32767;
    const byte = (part: number) => Math.round(part * 127) & 255;
    const pair = (low: number, high: number) => low | (high << 8);
    all[from + 4] = pair(byte(nx), byte(ny));
    all[from + 5] = pair(byte(nz), 0);
    all[from + 6] = pair(open * 255, thin * 255);
    all[from + 7] = pair(fresh * 255, crack * 255);
    corners.count += STRIDE / 2;
    here[to] = count++;
  }

  /** Two triangles over four corners, turned so that they face out of the ice. */
  function face(a: number, b: number, c: number, d: number, out: boolean) {
    triangles.room(6);
    triangles.all.set(out ? [a, b, c, a, c, d] : [a, c, b, a, d, c], triangles.count);
    triangles.count += 6;
  }

  fill(above, 0);
  for (let k = 0; k + 1 < FINE; k++) {
    [below, above] = [above, below];
    [before, here] = [here, before];
    [lowBelow, lowAbove, highBelow, highAbove] = [lowAbove, lowBelow, highAbove, highBelow];
    fill(above, k + 1);
    for (let j = 0; j + 1 < FINE; j++) {
      const from = Math.max(0, Math.min(lowBelow[j]!, lowBelow[j + 1]!, lowAbove[j]!, lowAbove[j + 1]!) - 1);
      const until = Math.min(FINE - 2, Math.max(highBelow[j]!, highBelow[j + 1]!, highAbove[j]!, highAbove[j + 1]!));
      for (let i = from; i <= until; i++) {
        const to = j * FINE + i;
        const inside =
          Number(below[to]! < 0) + Number(below[to + 1]! < 0) + Number(below[to + FINE]! < 0) + Number(below[to + FINE + 1]! < 0) +
          Number(above[to]! < 0) + Number(above[to + 1]! < 0) + Number(above[to + FINE]! < 0) + Number(above[to + FINE + 1]! < 0);
        if (inside === 0 || inside === 8) continue;
        value[0] = below[to]!;
        value[1] = below[to + 1]!;
        value[2] = below[to + FINE]!;
        value[3] = below[to + FINE + 1]!;
        value[4] = above[to]!;
        value[5] = above[to + 1]!;
        value[6] = above[to + FINE]!;
        value[7] = above[to + FINE + 1]!;
        corner(i, j, k, to);
        const solid = value[0]! < 0;
        if (solid !== value[1]! < 0 && j > 0 && k > 0) face(before[to - FINE]!, before[to]!, here[to]!, here[to - FINE]!, solid);
        if (solid !== value[2]! < 0 && i > 0 && k > 0) face(before[to - 1]!, here[to - 1]!, here[to]!, before[to]!, solid);
        if (solid !== value[4]! < 0 && i > 0 && j > 0) face(here[to - FINE - 1]!, here[to - FINE]!, here[to]!, here[to - 1]!, solid);
      }
    }
  }
  return { corners: corners.all.slice(0, corners.count).buffer, triangles: triangles.all.slice(0, triangles.count) };
}
