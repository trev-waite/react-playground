import type { Batch } from "./batch";
import { station, type Surface } from "./bodywork";
import { frontAxle } from "./car";
import type { Part } from "./parts";
import type { Grid } from "./draft";
import { graphite, rubber, titanium, weave } from "./materials";
import { cross, minus, mix, pi, tau, unit, type V } from "./maths";
import type { AxleRange, RunningPart } from "./suspension";
import { deflection, frontTyre, hubHeight, loadedTread, rearTyre, type Tyre, wheelCenter } from "./tyres";
import { cant } from "./wings";

/** Floats a vertex carries, in order: position, normal, material, surface coordinates and its share of the ride. */
export const bodyLayout = [3, 3, 1, 2, 1];
export const stride = 10;

/** A finished mesh in the typed arrays a GPU buffer takes. */
export const pack = ({ vertices, indices }: Batch) => ({ vertices: new Float32Array(vertices), indices: new Uint32Array(indices) });

/** What a panel is where the view opens the car up: a case that hides its works, the wheels, or a plain shape the detailed cockpit replaces. */
type Role = "housing" | "wheels" | "standIn";
type Panel = { start: number; end: number; delta: V; role?: Role };

// Corner points of the surface under construction, reused by every surface.
let scratch = new Float64Array(0);

/** Collects one mesh. `ride` is the share of the body's travel each new vertex takes, and `wheelHardware` moves parts modelled on the rear hub to their own. */
export function mesher() {
  const vertices: number[] = [],
    indices: number[] = [],
    grids: Grid[] = [];
  function grid(
    material: number,
    rows: number,
    cols: number,
    point: Surface,
    wrap = false,
    move?: (u: number, v: number) => number,
  ) {
    const offset = vertices.length / stride,
      width = cols + 1,
      tagged = material + (car.removable && material < 20 ? 20 : 0);
    if (scratch.length < 3 * (rows + 1) * width) scratch = new Float64Array(6 * (rows + 1) * width);
    const pts = scratch;
    grids.push({ first: offset, rows, cols });
    let at = 0;
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const q = point(i / rows, j / cols);
        if (car.wheelHardware) {
          if (car.wheelHardware === frontTyre) q[0] += frontAxle;
          q[1] += hubHeight(car.wheelHardware) - rearTyre.radius;
          const depth = (Math.abs(q[2]) - 0.757) / 0.181;
          q[2] = Math.sign(q[2]) * (wheelCenter(car.wheelHardware) + (depth * car.wheelHardware.rim) / 2);
        }
        pts[at++] = q[0];
        pts[at++] = q[1];
        pts[at++] = q[2];
      }
    for (let i = 0; i <= rows; i++) {
      const above = 3 * Math.max(0, i - 1) * width,
        below = 3 * Math.min(rows, i + 1) * width,
        row = 3 * i * width,
        u = i / rows;
      for (let j = 0; j <= cols; j++) {
        // A wrapped surface takes its seam normals from across the seam.
        const across = 3 * (wrap ? j % cols : j),
          next = row + 3 * (wrap ? (j + 1) % cols : Math.min(cols, j + 1)),
          last = row + 3 * (wrap ? (j + cols - 1) % cols : Math.max(0, j - 1)),
          p = row + 3 * j;
        const ax = pts[below + across]! - pts[above + across]!,
          ay = pts[below + across + 1]! - pts[above + across + 1]!,
          az = pts[below + across + 2]! - pts[above + across + 2]!,
          bx = pts[next]! - pts[last]!,
          by = pts[next + 1]! - pts[last + 1]!,
          bz = pts[next + 2]! - pts[last + 2]!;
        const nx = ay * bz - az * by,
          ny = az * bx - ax * bz,
          nz = ax * by - ay * bx,
          size = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        const v = j / cols;
        vertices.push(
          pts[p]!,
          pts[p + 1]!,
          pts[p + 2]!,
          nx / size,
          ny / size,
          nz / size,
          tagged,
          u,
          v,
          move ? move(u, v) : car.ride,
        );
        if (i < rows && j < cols) {
          const a = offset + i * width + j,
            b = a + width;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    }
  }
  function tube(m: number, a: V, b: V, r: number, end = r, sides = 16, flat = 1, axle = false) {
    const axis = unit(minus(b, a));
    const up = unit(cross(axis, Math.abs(axis[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
    const right = cross(axis, up);
    grid(
      m,
      1,
      sides,
      (u, v) => {
        const w = mix(r, end, u),
          x = w * Math.cos(v * tau),
          y = w * Math.sin(v * tau) * flat;
        return [
          mix(a[0], b[0], u) + x * up[0] + y * right[0],
          mix(a[1], b[1], u) + x * up[1] + y * right[1],
          mix(a[2], b[2], u) + x * up[2] + y * right[2],
        ];
      },
      true,
      axle ? u => 1 - u : undefined,
    );
  }
  function lathe(m: number, center: V, axis: 0 | 2, profile: number[][], n = 64) {
    grid(
      m,
      profile.length - 1,
      n,
      (u, v) => {
        const [t, r] = profile[Math.round(u * (profile.length - 1))]! as [number, number];
        const p: V = [...center];
        p[axis] += t;
        p[1] += r * Math.sin(tau * v);
        if (axis === 2 && m === rubber) p[1] = loadedTread(p[1] + deflection);
        if (axis === 2) p[0] += r * Math.cos(tau * v);
        else p[2] += r * Math.cos(tau * v);
        return p;
      },
      true,
    );
  }
  function plate(m: number, outline: [number, number][], z: number, w: number) {
    const center = outline.reduce(
      (p, [x, y]) => [p[0] + x / outline.length, p[1] + y / outline.length] as [number, number],
      [0, 0] as [number, number],
    );
    for (let j = 0; j < outline.length; j++) {
      const a = outline[j]!,
        b = outline[(j + 1) % outline.length]!;
      const edge = (t: number): [number, number] => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
      grid(m, 1, 1, (u, v) => [...edge(u), z + w * (v - 0.5)]);
      for (const s of [-1, 1])
        grid(m, 1, 1, (u, v) => [mix(center[0], edge(u)[0], v), mix(center[1], edge(u)[1], v), z + s * w * 0.5]);
    }
  }
  function ellipsoid(m: number, [x, y, z]: V, rx: number, ry: number, rz: number) {
    const detail = Math.max(rx, ry, rz) <= 0.012 ? 6 : 14;
    grid(
      m,
      detail,
      detail === 6 ? 12 : 24,
      (u, v) => {
        const a = (u - 0.5) * pi;
        return [
          x + rx * Math.cos(a) * Math.cos(tau * v),
          y + ry * Math.sin(a),
          z + rz * Math.cos(a) * Math.sin(tau * v),
        ];
      },
      true,
    );
  }
  const axleParts: AxleRange[] = [];
  function recordAxle(front: boolean, side: number) {
    let start = indices.length;
    return (...args: [RunningPart & Part] | [RunningPart, Part]) => {
      const kind = args[0];
      const label = args.length === 1 ? args[0] : args[1];
      mark(label);
      axleParts.push({ front, side, kind, label, start, end: indices.length });
      start = indices.length;
    };
  }
  function fairing(m: number, path: number[][], s: number, exponent: number, cap = graphite, taper = 0) {
    const shape = (x: number) => Math.sign(x) * Math.abs(x) ** exponent;
    const surface: Surface = (u, v) => {
      const [x, y, z, ry, rz] = station(path, u) as [number, number, number, number, number];
      const a = tau * v;
      return [x, y + ry * shape(Math.sin(a)), s * (z + rz * shape(Math.cos(a)) * (1 - taper * Math.sin(a)))];
    };
    grid(m, path.length * 5, 48, surface, true);
    for (const end of [0, 1]) {
      const [x, y, z] = station(path, end) as [number, number, number];
      grid(
        cap,
        1,
        48,
        (u, v) => {
          const p = surface(end, v);
          return [x, mix(y, p[1], u), mix(s * z, p[2], u)];
        },
        true,
      );
    }
    return surface;
  }
  // A paired skin and rounded perimeter keep thin composite panels solid at grazing angles.
  function laminate(m: number, surface: Surface, axis: 1 | 2, r: number, rows = 40, cols = 16) {
    const skin = (u: number, v: number, sign: number) => {
      const p = surface(u, v);
      p[axis] += r * sign;
      return p;
    };
    for (const sign of [-1, 1]) grid(m, rows, cols, (u, v) => skin(u, v, sign));
    for (const end of [0, 1])
      for (const vertical of [true, false]) {
        grid(weave, vertical ? cols : rows, 6, (t, v) => {
          const sample = (q: number) => (vertical ? surface(q, t) : surface(t, q));
          const p = sample(end),
            dir = unit(minus(p, sample(end === 0 ? 0.01 : 0.99)));
          const offset = r * Math.sin(pi * v);
          for (const k of [0, 1, 2] as const) p[k] += dir[k] * offset;
          p[axis] += r * Math.cos(pi * v);
          return p;
        });
      }
  }
  // Stations carry the bottom and crown of each upright, plus lateral offset and cant.
  function upright(m: number, s: number, path: number[][], r: number) {
    const surface: Surface = (u, v) => {
      const [x, base, top, z, tilt] = station(path, u) as [number, number, number, number, number];
      return [x, mix(base, top, v), s * cant(z, tilt, v)];
    };
    laminate(m, surface, 2, r);
    return surface;
  }
  function fastener(p: V, s: number, r: number) {
    const [x, y, z] = p;
    tube(titanium, p, [x, y, z + s * 0.006], r, r * 0.92, 16);
    tube(graphite, [x, y, z + s * 0.005], [x, y, z + s * 0.007], r * 0.48, r * 0.48, 6);
  }
  const panels: Panel[] = [];
  function panel(delta: V = [0, 0, 0], role?: Role) {
    panels.push({ start: panels.at(-1)?.end ?? 0, end: indices.length, delta, role });
  }
  const sections: { part: Part; start: number; end: number }[] = [];
  function mark(part: Part) {
    sections.push({ part, start: sections.at(-1)?.end ?? 0, end: indices.length });
  }
  const car = {
    sections,
    mark,
    ride: 1,
    removable: false,
    wheelHardware: undefined as Tyre | undefined,
    vertices,
    indices,
    grids,
    grid,
    tube,
    lathe,
    plate,
    ellipsoid,
    axleParts,
    recordAxle,
    fairing,
    laminate,
    upright,
    fastener,
    panels,
    panel,
  };
  return car;
}
export type Mesher = ReturnType<typeof mesher>;
