import type { Setup } from "./car";
import { operatingLoads } from "./loads";
import { bell, clamp, mix, pi, smooth } from "./maths";
import { motionGain, wakeBytes, wakeScales } from "./wakeData";
import { chord, rearPair, wingEnd } from "./wings";

export function motionField(encoded: string) {
  return Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
}

export function wakeAmplitude({ ride, frontOpening = 0, opening }: Setup) {
  const front = frontOpening / 100,
    rear = opening / 100;
  function level(i: number) {
    return mix(mix(motionGain[i]!, motionGain[i + 1]!, rear), mix(motionGain[i + 2]!, motionGain[i + 3]!, rear), front);
  }
  return mix(level(0), level(4), clamp((ride - 18) / 77));
}

const wakeHeight = (ride: number) => 0.79 + ride * 0.001;

let coefficients: Int8Array | undefined;

// Project the two cross-flow components on each 12 × 12 section, keeping
// the prescribed streamwise flux. The road and centreline reflect, and the
// top and outboard faces exchange air with the rest of the tunnel.
// The five-point Poisson matrix is constant. Factor its 12-wide band once.
const sectionFactor = (() => {
  const a = new Float64Array(144 * 13);
  for (let i = 0; i < 144; i++) {
    const diagonal = i * 13;
    const left = i % 12 !== 0,
      below = i >= 12;
    a[diagonal] = 2 + Number(left) + Number(below);
    if (left) a[diagonal - 1] = -1;
    if (below) a[diagonal - 12] = -1;
    const start = Math.max(0, i - 12);
    for (let j = start; j <= i; j++) {
      let v = a[diagonal - (i - j)]!;
      for (let k = start; k < j; k++) v -= a[diagonal - (i - k)]! * a[j * 13 - (j - k)]!;
      a[diagonal - (i - j)] = i === j ? Math.sqrt(v) : v / a[j * 13]!;
    }
  }
  return a;
})();

const wakeRow = 14,
  wakePlane = wakeRow * wakeRow;

function projectWake(u: Float64Array, v: Float64Array, w: Float64Array) {
  const p = new Float64Array(144);
  for (let x = 0; x < 11; x++) {
    const base = x * wakePlane + wakeRow + 1;
    for (let i = 0; i < 144; i++) {
      const n = base + i + 2 * Math.floor(i / 12);
      // Streamwise cells are twice as long as cross-plane cells.
      let r = (u[n + wakePlane]! - u[n]!) * 0.5 + v[n + wakeRow]! - v[n]! + w[n + 1]! - w[n]!;
      for (let j = Math.max(0, i - 12); j < i; j++) r -= sectionFactor[13 * i - (i - j)]! * p[j]!;
      p[i] = r / sectionFactor[13 * i]!;
    }
    for (let i = 143; i >= 0; i--) {
      let r = p[i]!;
      for (let j = i + 1; j <= Math.min(143, i + 12); j++) r -= sectionFactor[13 * j - (j - i)]! * p[j]!;
      p[i] = r / sectionFactor[13 * i]!;
      const n = base + i + 2 * Math.floor(i / 12);
      v[n + wakeRow]! += (i < 132 ? p[i + 12]! : 0) - p[i]!;
      w[n + 1]! += (i % 12 < 11 ? p[i + 1]! : 0) - p[i]!;
    }
  }
}

export function solvedWake(setup: Setup, solution = operatingLoads(setup)) {
  const { ride, frontOpening = 0, opening } = setup;
  const bytes = (coefficients ??= Int8Array.from(atob(wakeBytes), c => c.charCodeAt(0)));
  const weights = [1, 2 * clamp((ride - 18) / 77) - 1, frontOpening / 50 - 1, opening / 50 - 1];
  const field = new Float32Array(11 * 144 * 4);
  for (let m = 0; m < 4; m++) {
    const mode = weights[m]!;
    for (let i = 0; i < field.length; i++)
      field[i]! += mode * wakeScales[m * 4 + (i % 4)]! * bytes[m * field.length + i]!;
  }
  // Replace the unresolved solid-plate deficit behind the slots with a
  // spreading Gaussian sheet. Its momentum thickness is Cd_profile c / 2.
  const wingY = wakeHeight(ride);
  const { halfSpan, centerAt, sample: pair } = rearPair(wingY, solution.cl);
  const theta = (solution.profileDrag * chord) / 2;
  const u = new Float64Array(12 * wakePlane),
    v = new Float64Array(11 * wakePlane),
    w = new Float64Array(11 * wakePlane);
  const pressure = new Float64Array(11 * wakePlane);
  for (let i = 0; i < 11; i++) {
    const d = 0.75 + 0.25 * i - wingEnd;
    const center = centerAt(d);
    const width = Math.sqrt(0.035 ** 2 + theta * d);
    for (let j = 0; j < 12; j++) {
      const dy = (j + 0.5) / 8 - center;
      const deficit = (theta / (Math.sqrt(pi) * width)) * bell(dy / width);
      for (let k = 0; k < 12; k++) {
        const z = (k + 0.5) / 8;
        const n = i * wakePlane + (j + 1) * wakeRow + k + 1;
        const a = ((i * 12 + j) * 12 + k) * 4;
        const sheet = 0.84 * bell((dy / (0.25 + 0.05 * d)) ** 2) * smooth((halfSpan - 0.0625 - z) / 0.125);
        // The coarse mask also occludes the bypass above the outer
        // diffuser channels. Carry the two sidepod jets into that gap.
        const bypass =
          (bell((z - 0.36) / 0.12) * bell(((j + 0.5) / 8 - (0.3 + 0.12 * d)) / (0.095 + 0.06 * d)) * 0.095) /
          (0.095 + 0.06 * d);
        const axial = mix(mix(field[a]!, 1, bypass), 1 - deficit, sheet);
        // Suppress the sealed-slot cross-flow before projection. Retain
        // the tyre and diffuser recirculation outside the wing wake.
        const residual = 1 - bell((dy / 0.39) ** 2) * bell((z / halfSpan) ** 4);
        // Average cell-centred data onto the faces. Zero normal velocity
        // on the symmetry planes is implicit in the initialised arrays.
        u[n]! += (i ? 0.5 : 1) * axial;
        u[n + wakePlane]! += (i === 10 ? 1 : 0.5) * axial;
        if (j) v[n]! += 0.5 * field[a + 1]! * residual;
        v[n + wakeRow]! += (j === 11 ? 1 : 0.5) * field[a + 1]! * residual;
        if (k) w[n]! += 0.5 * field[a + 2]! * residual;
        w[n + 1]! += (k === 11 ? 1 : 0.5) * field[a + 2]! * residual;
        pressure[n] = field[a + 3]! * (1 - sheet) * (1 - bypass);
      }
    }
  }
  projectWake(u, v, w);
  // Odd normal and even tangential ghost values keep the reconstruction
  // continuous right down to the two symmetry planes.
  for (let i = 0; i < 12; i++)
    for (let j = wakeRow - 1; j >= 0; j--) {
      const a = i * wakePlane + j,
        b = i * wakePlane + j * wakeRow;
      u[a] = u[a + wakeRow]!;
      u[b] = u[b + 1]!;
      if (i === 11) continue;
      v[a] = -v[a + 2 * wakeRow]!;
      v[b] = v[b + 1]!;
      w[a] = w[a + wakeRow]!;
      w[b] = -w[b + 2]!;
      pressure[a] = pressure[a + wakeRow]!;
      pressure[b] = pressure[b + 1]!;
    }
  // Linear tangential interpolation and a quadratic B-spline across faces.
  // Differentiating that spline gives the same linear weights for all
  // three flux differences, so divergence stays zero between grid points.
  function bilinear(a: Float64Array, n: number, b: number, c: number, s: number, t: number) {
    return mix(mix(a[n]!, a[n + b]!, s), mix(a[n + c]!, a[n + b + c]!, s), t);
  }
  function component(a: Float64Array, n: number, step: number, b: number, c: number, r: number, s: number, t: number) {
    const left = bilinear(a, n, b, c, s, t),
      mid = bilinear(a, n + step, b, c, s, t),
      right = bilinear(a, n + 2 * step, b, c, s, t);
    return mid + 0.5 * ((1 - r) ** 2 * (left - mid) + r * r * (right - mid));
  }
  return (x: number, y: number, z: number, out = { axial: 0, vertical: 0, transverse: 0, cp: 0 }) => {
    const a = clamp((x - 0.75) * 4, 0, 10),
      b = clamp(y * 8 - 0.5, -0.5, 11),
      c = clamp(Math.abs(z) * 8 - 0.5, -0.5, 11);
    const i = Math.min(9, Math.floor(a)),
      j = Math.min(10, Math.floor(b)),
      k = Math.min(10, Math.floor(c));
    const n = i * wakePlane + (j + 1) * wakeRow + k + 1,
      r = a - i,
      s = b - j,
      t = c - k;
    const { vertical, transverse, suction } = pair(x, y, z);
    const weight = 1 - smooth((Math.max(y, Math.abs(z)) - 1.4375) / 0.25);
    out.axial = mix(1, component(u, n, wakePlane, wakeRow, 1, r, s, t), weight);
    out.vertical = weight * component(v, n, wakeRow, wakePlane, 1, s, r, t) + vertical;
    out.transverse = weight * Math.sign(z) * component(w, n, 1, wakePlane, wakeRow, t, r, s) + transverse;
    out.cp =
      weight *
      (mix(bilinear(pressure, n, wakeRow, 1, s, t), bilinear(pressure, n + wakePlane, wakeRow, 1, s, t), r) - suction);
    return out;
  };
}

// Track a fixed centreline seed through the mean wake. March in time so
// slow or reversed axial flow never turns into a singular trajectory.
export function wakeRise(setup: Setup, solution = operatingLoads(setup)) {
  const field = solvedWake(setup, solution);
  const origin = wakeHeight(setup.ride);
  let x = 1,
    y = origin;
  const q = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
  for (let i = 0; i < 256; i++) {
    field(x, y, 0, q);
    const dt = 0.024 / Math.max(0.42, Math.hypot(q.axial, q.vertical));
    field(x + 0.5 * dt * q.axial, y + 0.5 * dt * q.vertical, 0, q);
    if (x + dt * q.axial >= 2) return y - origin + ((2 - x) * q.vertical) / q.axial;
    x += dt * q.axial;
    y += dt * q.vertical;
    if (x < 0.75 || y <= 0) return null;
  }
  return null;
}
