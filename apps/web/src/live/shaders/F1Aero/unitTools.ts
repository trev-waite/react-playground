import { station } from "./bodywork";
import { bright, cast, steel } from "./materials";
import { cross, minus, mix, pi, tau, unit, type V } from "./maths";
import type { Part } from "./parts";
import { type Mesher, stride } from "./mesher";

/** Where a joint sits, its turn about the crank's axis and, last, about the wheels'. */
type Motion = (
  angle: number,
  output: number,
  selected: number,
  turbo: number,
) => [number, number, number, number, number?];

type UnitPart = "exhaust" | "cooling" | "engine" | "battery" | "gearbox" | "cell" | "seat" | "frame";

/** One part's triangles, those that stand still ahead of those from `turning` on, which follow a joint. */
export type UnitRange = { part: UnitPart; label: Part; caseSide: number; start: number; turning: number; end: number };

export const X: V = [1, 0, 0],
  Y: V = [0, 1, 0],
  Z: V = [0, 0, 1];

/** The mesher, with the machined shapes the power unit is made of, and its parts and joints as they are added. */
export function unitMesher(car: Mesher) {
  const { indices, vertices, grid, tube, fairing, lathe, ellipsoid } = car;
  const motion: Motion[] = [() => [0, 0, 0, 0]];
  const parts: UnitRange[] = [];
  let first = 0;
  /** Moves the triangles that fail a test behind the ones that pass, each in its own order, and returns where they start. */
  function sort(from: number, ahead: (a: number, b: number, c: number) => boolean) {
    const behind: number[] = [];
    let split = from;
    for (let i = from; i < indices.length; i += 3) {
      const a = indices[i]!,
        b = indices[i + 1]!,
        c = indices[i + 2]!;
      if (!ahead(a * stride, b * stride, c * stride)) {
        behind.push(a, b, c);
        continue;
      }
      indices[split++] = a;
      indices[split++] = b;
      indices[split++] = c;
    }
    for (let i = 0; i < behind.length; i++) indices[split + i] = behind[i]!;
    return split;
  }
  function finish(part: UnitPart, caseOnly = false, label: Part = part) {
    // Both shells have a tessellation seam at z = 0. Sort their triangles
    // once so the near half can be removed without a fragment discard.
    if (caseOnly && part !== "battery") {
      const split = sort(first, (a, b, c) => vertices[a + 2]! + vertices[b + 2]! + vertices[c + 2]! <= 0);
      parts.push({ part, label, caseSide: -1, start: first, turning: split, end: split });
      first = split;
    }
    const turning = caseOnly ? indices.length : sort(first, a => !vertices[a + 9]);
    parts.push({ part, label, caseSide: caseOnly ? (part === "battery" ? 2 : 1) : 0, start: first, turning, end: indices.length });
    first = indices.length;
  }
  /** What follows turns with this joint. */
  function joint(pose: Motion) {
    car.ride = motion.push(pose) - 1;
  }
  /** What follows stands still. */
  function still() {
    car.ride = 0;
  }
  // Rounded rectangular forgings with a small roll at both end faces.
  function block(m: number, c: V, a: number, b: number, d: number, angle = 0) {
    const co = Math.cos(angle),
      si = Math.sin(angle);
    const r = Math.min(0.003, a * 0.16, b * 0.16, d * 0.16);
    const corners = [
      [a / 2 - r, 1],
      [a / 2 - 0.29 * r, 0.71],
      [a / 2, 0],
    ] as const;
    const pt = (x: number, y: number, z: number): V => [c[0] + x, c[1] + co * y - si * z, c[2] + si * y + co * z];
    const pow = (t: number) => Math.sign(t) * Math.abs(t) ** 0.28;
    grid(
      m,
      7,
      24,
      (u, v) => {
        const j = Math.round(7 * u),
          i = Math.min(j, 7 - j),
          side = j <= 3 ? -1 : 1;
        if (i === 0) return pt((side * a) / 2, 0, 0);
        const [x, k] = corners[3 - i]!;
        return pt(
          side * x,
          (b * 0.5 - (1 - k) * r) * pow(Math.cos(tau * v)),
          (d * 0.5 - (1 - k) * r) * pow(Math.sin(tau * v)),
        );
      },
      true,
    );
  }
  // Revolve a closed section around an arbitrary axis.
  function drum(m: number, p: V, dir: V, len: number, r: number, hole = 0, n = 24) {
    const e = unit(dir),
      a = unit(cross(e, Math.abs(e[1]) > 0.96 ? [1, 0, 0] : [0, 1, 0])),
      b = cross(e, a);
    const bevel = Math.min(0.002, len * 0.17, (r - hole) * 0.24);
    const profile = [
      [0, hole],
      [0, r - bevel],
      [bevel, r],
      [len - bevel, r],
      [len, r - bevel],
      [len, hole],
      [0, hole],
    ];
    grid(
      m,
      hole ? 6 : 5,
      n,
      (u, v) => {
        const [t, w] = profile[Math.round((hole ? 6 : 5) * u)]! as [number, number];
        return p.map((x, i) => x + t * e[i]! + w * (Math.cos(tau * v) * a[i]! + Math.sin(tau * v) * b[i]!)) as V;
      },
      true,
    );
  }
  /** A round pipe along a path. Its radius may change on the way. */
  function hose(m: number, path: V[], radius: number | ((u: number) => number)) {
    // Parallel transport keeps hose seams continuous through compound bends.
    const steps = (path.length - 1) * 6;
    let normal: V = [0, 1, 0];
    const frames = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps,
        p = station(path, t) as V;
      const axis = unit(
        minus(station(path, Math.min(1, t + 0.001)) as V, station(path, Math.max(0, t - 0.001)) as V),
      );
      if (Math.abs(axis[0] * normal[0] + axis[1] * normal[1] + axis[2] * normal[2]) > 0.985) normal = [0, 0, 1];
      const across = unit(cross(axis, normal));
      normal = cross(across, axis);
      return { p, across, up: normal };
    });
    grid(
      m,
      steps,
      16,
      (u, v) => {
        const { p, across, up } = frames[Math.round(u * steps)]!;
        const r = typeof radius === "number" ? radius : radius(u);
        return p.map((x, i) => x + r * (across[i]! * Math.sin(tau * v) + up[i]! * Math.cos(tau * v))) as V;
      },
      true,
    );
  }
  function pin(p: V, d: V, r = 0.005) {
    drum(bright, p, d, 0.004, r, 0, 6);
  }
  // Machined spur profile. Roll each involute from the base circle to
  // the addendum, then close the flanks against the two annular faces.
  function gear(teeth: number, x: number, width: number, module: number, bore: number, m = steel, phase = 0) {
    const radius = (module * teeth) / 2,
      base = radius * Math.cos(pi / 9),
      tip = radius + module,
      root = radius - 1.18 * module;
    const inv = (r: number) => {
      const t = Math.acos(Math.min(1, base / r));
      return Math.tan(t) - t;
    };
    const rings = [bore, root, root, (root + tip) * 0.5, tip, tip, (root + tip) * 0.5, root, root, bore];
    const tooth = (j: number) => {
      const r = rings[j]!;
      const a = j < 2 || j > 7 ? pi / teeth : pi / (2 * teeth) + inv(radius) - inv(r);
      return j < 5 ? -a : a;
    };
    const contour = (u: number, v: number): V => {
      const step = Math.round(v * teeth * 7),
        j = (step % 7) + 1;
      const a = phase + (tau * Math.floor(step / 7)) / teeth + tooth(j);
      const r = rings[j]!;
      return [x + u * width, Math.cos(a) * r, Math.sin(a) * r];
    };
    grid(m, 1, teeth * 7, contour, true);
    for (const side of [0, 1])
      grid(
        m,
        1,
        teeth * 7,
        (u, v) => {
          const p = contour(side, v),
            k = mix(bore / Math.hypot(p[1], p[2]), 1, u);
          return [p[0], p[1] * k, p[2] * k];
        },
        true,
      );
    drum(cast, [x - 0.001, 0, 0], X, width + 0.002, bore + 0.002, bore - 0.004, 24);
  }
  return { grid, tube, fairing, lathe, ellipsoid, motion, parts, finish, joint, still, block, drum, hose, pin, gear };
}

export type UnitMesher = ReturnType<typeof unitMesher>;
