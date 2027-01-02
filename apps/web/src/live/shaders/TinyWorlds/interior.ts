import { bell, ease, span, through } from "./bodywork";
import { rod, skin, turn } from "./craft";
import { Mesh, type XYZ } from "./mesh";

/** What each part is made of. The cabin's shader keeps a row of numbers for every one. */
export const stuff = { hide: 0, suede: 1, shell: 2, satin: 3, gloss: 4, carbon: 5, carpet: 6, lamp: 7, paint: 8, rubber: 9, thread: 10, mirror: 11, cloth: 12 } as const;

const ink = 0x3b3a3c, rust = 0x6e4433, seam = 0xd98a54, titanium = 0xb4aca2, dark = 0x17181b, orange = 0xff7a2e, silver = 0x8d9297;

/** The driver sits on the left. Everything here is in metres: left, up and forward. */
export const seat: XYZ = [0.36, 1.085, -0.02];
const tilt = 0.4;
export const wheel = { at: [0.36, 0.766, 0.475] as XYZ, facing: [0, Math.sin(tilt), -Math.cos(tilt)] as XYZ, radius: 0.18, tilt };

/** A flat thing that faces the driver: its middle, and the way its own right and up run in the car. */
export type Panel = { at: XYZ; right: XYZ; up: XYZ; half: readonly [number, number] };
const facing = (at: XYZ, lean: number, half: readonly [number, number], swing = 0): Panel => ({
  at, half,
  right: [-Math.cos(swing), 0, -Math.sin(swing)],
  up: [-Math.sin(lean) * Math.sin(swing), Math.cos(lean), Math.sin(lean) * Math.cos(swing)],
});
export const on = ({ at, right, up }: Panel, x: number, y: number, out = 0): XYZ => {
  const n: XYZ = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
  return [0, 1, 2].map(i => at[i]! + right[i]! * x + up[i]! * y + n[i]! * out) as XYZ;
};

export const board = facing([0.36, 0.924, 0.752], 0.20, [0.236, 0.07]);
/** Five round dials in a row, the rev counter largest in the middle. */
export const dials = [[-0.1948, -0.006, 0.0365], [-0.1078, -0.002, 0.0425], [0, 0, 0.0578], [0.1078, -0.002, 0.0425], [0.1948, -0.006, 0.0365]] as const;
export const screen = facing([-0.035, 0.822, 0.694], 0.17, [0.13, 0.052], 0.1);
export const pod = facing([-0.035, 0.934, 0.775], 0.16, [0.033, 0.033], 0.12);

/** Touch keys let into the glass of the console, and the air under them. */
export const strip = facing([0, 0.6640, 0.6173], 1.1, [0.084, 0.040]);

type Draw = { m: Mesh; color: number };
const made = (m: Mesh, material: number, color: number): Draw => {
  m.material = material;
  return { m, color };
};
const add = (a: XYZ, b: XYZ, k = 1): XYZ => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (v: XYZ): XYZ => {
  const size = Math.hypot(...v) || 1;
  return [v[0] / size, v[1] / size, v[2] / size];
};
const cross = (a: XYZ, b: XYZ): XYZ => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const power = (v: number, k: number) => Math.sign(v) * Math.abs(v) ** k;
const mirrored = (m: Mesh, draw: (side: (p: XYZ) => XYZ, s: number) => void) => {
  for (const s of [1, -1]) draw(([x, y, z]) => [s * x, y, z], s);
  void m;
};

/** A box with its edges rolled over, on axes of its own. `r` is the radius of the roll. */
function block(m: Mesh, color: number, at: XYZ, size: XYZ, r: number, axes: readonly [XYZ, XYZ, XYZ] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], steps = 2) {
  const half = size.map(v => v / 2) as XYZ, round = Math.min(r, ...half.map(v => v * 0.999));
  const world = (p: XYZ): XYZ => [0, 1, 2].map(i => at[i]! + axes[0][i]! * p[0] + axes[1][i]! * p[1] + axes[2][i]! * p[2]) as XYZ;
  const way = (p: XYZ): XYZ => [0, 1, 2].map(i => axes[0][i]! * p[0] + axes[1][i]! * p[1] + axes[2][i]! * p[2]) as XYZ;
  // Rings from the bottom pole to the top one, each a rounded rectangle.
  const rings: { p: XYZ; n: XYZ }[][] = [];
  for (let j = 0; j <= 2 * steps + 1; j++) {
    const top = j > steps, e = (((top ? j - 1 : j) - steps) / steps) * (Math.PI / 2), c = Math.cos(e), s = Math.sin(e), ring = [];
    for (let q = 0; q < 4; q++)
      for (let i = 0; i <= steps; i++) {
        const a = ((q + i / steps) * Math.PI) / 2, sx = q === 0 || q === 3 ? 1 : -1, sz = q < 2 ? 1 : -1, n: XYZ = [Math.cos(a) * c, s, Math.sin(a) * c];
        ring.push({ p: world([sx * (half[0] - round) + n[0] * round, (top ? 1 : -1) * (half[1] - round) + s * round, sz * (half[2] - round) + n[2] * round]), n: way(n) });
      }
    rings.push(ring);
  }
  for (let j = 1; j < rings.length; j++)
    for (let i = 0; i < rings[j]!.length; i++) {
      const k = (i + 1) % rings[j]!.length, a = rings[j - 1]![i]!, b = rings[j - 1]![k]!, c = rings[j]![k]!, d = rings[j]![i]!;
      m.face(color, a.p, b.p, c.p, d.p, [a.n, b.n, c.n, d.n]);
    }
  for (const [ring, s] of [[rings[0]!, -1], [rings.at(-1)!, 1]] as const) {
    const n = way([0, s, 0]), middle = world([0, s * half[1], 0]);
    for (let i = 0; i < ring.length; i++) m.face(color, middle, ring[i]!.p, ring[(i + 1) % ring.length]!.p, undefined, [n, n, n]);
  }
}
const axesOf = ({ right, up }: Panel): [XYZ, XYZ, XYZ] => [right, up, cross(right, up)];

/** A profile of [radius, height] spun about the line out of `at` along `axis`, smooth except where two points of it are doubled. */
function lathe(m: Mesh, color: number, at: XYZ, axis: XYZ, profile: readonly (readonly [r: number, h: number])[], sides = 28, stretch = 1, up: XYZ = [0, 1, 0]) {
  const v = unit(axis), u = unit(Math.abs(v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) > 0.95 ? cross(v, [1, 0, 0]) : cross(up, v)), w = cross(v, u);
  const point = (r: number, h: number, a: number): XYZ => [0, 1, 2].map(i => at[i]! + v[i]! * h + (u[i]! * Math.sin(a) * stretch + w[i]! * Math.cos(a)) * r) as XYZ;
  for (let j = 1; j < profile.length; j++) {
    const [r0, h0] = profile[j - 1]!, [r1, h1] = profile[j]!;
    if (r0 === r1 && h0 === h1) continue;
    const slope = (k: number) => {
      const before = profile[k - 1] ?? profile[k]!, after = profile[k + 1] ?? profile[k]!, same = (p: readonly [number, number]) => p[0] === profile[k]![0] && p[1] === profile[k]![1];
      const a = same(before) ? profile[k]! : before, b = same(after) ? profile[k]! : after;
      return [b[1] - a[1], a[0] - b[0]] as const;
    };
    const n = (k: number, a: number): XYZ => {
      const [out, along] = slope(k);
      return [0, 1, 2].map(i => v[i]! * along + (u[i]! * Math.sin(a) + w[i]! * Math.cos(a)) * out) as XYZ;
    };
    for (let i = 0; i < sides; i++) {
      const a = (turn * i) / sides, b = (turn * (i + 1)) / sides;
      m.face(color, point(r0, h0, a), point(r0, h0, b), point(r1, h1, b), point(r1, h1, a), [n(j - 1, a), n(j - 1, b), n(j, b), n(j, a)]);
    }
  }
}

/** A section carried along a path. It keeps `up` as nearly upright as the path allows. */
function sweep(m: Mesh, color: number, path: readonly XYZ[], section: (k: number) => readonly (readonly [side: number, up: number])[], up: XYZ | ((k: number) => XYZ) = [0, 1, 0], closed = true) {
  const rings = path.map((p, i) => {
    const k = i / (path.length - 1), a = path[Math.max(0, i - 1)]!, b = path[Math.min(path.length - 1, i + 1)]!;
    const along = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), side = unit(cross(typeof up === "function" ? up(k) : up, along)), high = cross(along, side);
    return section(k).map(([x, y]): XYZ => add(add(p, side, x), high, y));
  });
  skin(m, color, rings, closed);
}
/** A round corner runs through the middle points of a path. */
function curve(points: readonly XYZ[], count: number): XYZ[] {
  const keys = points.map((_, i) => i), axis = (n: number) => through(...keys.map(k => [k, points[k]![n]!] as const));
  const [x, y, z] = [axis(0), axis(1), axis(2)];
  return span(0, points.length - 1, count).map((k): XYZ => [x(k), y(k), z(k)]);
}
const oval = (w: number, h: number, n: number, k = 1) => Array.from({ length: n }, (_, i) => [w * power(Math.cos((turn * i) / n), k), h * power(Math.sin((turn * i) / n), k)] as const);

/** The outline of a pad, a rectangle with generous corners, at some height off its middle. */
const around = (at: XYZ, axes: readonly [XYZ, XYZ, XYZ], [w, d]: readonly [number, number], h: number, count = 56) =>
  Array.from({ length: count + 1 }, (_, i): XYZ => {
    const a = (turn * i) / count, x = w * power(Math.cos(a), 0.34), z = d * power(Math.sin(a), 0.34);
    return [0, 1, 2].map(n => at[n]! + axes[0][n]! * x + axes[1][n]! * h + axes[2][n]! * z) as XYZ;
  });
function pad(m: Mesh, color: number, at: XYZ, axes: readonly [XYZ, XYZ, XYZ], [w, d]: readonly [number, number], thick: number) {
  // A thin one shows less of its edge.
  const fine = thick > 0.004, count = fine ? 56 : 28;
  skin(m, color, span(-1, 1, fine ? 12 : 4).map(k => {
    const inset = thick * (1 - Math.cos((k * Math.PI) / 2)) * 1.1, h = thick * Math.sin((k * Math.PI) / 2);
    return around(at, axes, [w - inset, d - inset], h, count);
  }), false);
  for (const s of [-1, 1]) {
    skin(m, color, span(1, 0.001, 4).map(k => around(at, axes, [(w - thick * 1.1) * k, (d - thick * 1.1) * k], s * thick * (1.12 - 0.12 * k * k), count)), false);
  }
}

/** Saddle stitches along a line of points, lying on a surface whose outward side is `out`. */
function stitches(m: Mesh, path: readonly XYZ[], out: (k: number) => XYZ, color = seam, step = 0.0068) {
  m.material = stuff.thread;
  const far = [0];
  for (let i = 1; i < path.length; i++) far.push(far[i - 1]! + Math.hypot(...path[i]!.map((v, n) => v - path[i - 1]![n]!)));
  const total = far.at(-1)!, count = Math.floor(total / step);
  let i = 1;
  const at = (s: number): XYZ => {
    while (i < path.length - 1 && far[i]! < s) i++;
    const k = (s - far[i - 1]!) / (far[i]! - far[i - 1]! || 1), a = path[i - 1]!, b = path[i]!;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  };
  for (let n = 0; n < count; n++) {
    const s = (n + 0.5) * step, a = at(s - step * 0.37), b = at(s + step * 0.37), o = unit(out(s / total)), d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), w = cross(d, o);
    // Each end dives into the hide.
    const ring = (p: XYZ, high: number, wide: number): XYZ[] => [add(add(p, w, -wide), o, -0.0003), add(p, o, high), add(add(p, w, wide), o, -0.0003)];
    const part = (k: number) => add(a, [b[0] - a[0], b[1] - a[1], b[2] - a[2]], k), rings = [ring(a, -0.0002, 0.0002), ring(part(0.2), 0.0007, 0.0006), ring(part(0.8), 0.0007, 0.0006), ring(b, -0.0002, 0.0002)];
    for (let j = 1; j < 4; j++)
      for (let q = 1; q < 3; q++) {
        const normal = (r: number, side: number): XYZ => add(add(o, w, side === 0 ? -0.9 : side === 2 ? 0.9 : 0), d, r - 1.5);
        m.face(color, rings[j - 1]![q - 1]!, rings[j - 1]![q]!, rings[j]![q]!, rings[j]![q - 1]!, [normal(j - 1, q - 1), normal(j - 1, q), normal(j, q), normal(j, q - 1)]);
      }
  }
}

const across = (from: number, to: number, count: number) => span(from, to, count);
const reach = 0.742;
/** The dash sags a little toward the doors. */
const sag = (x: number) => 0.014 * Math.abs(x / 0.72) ** 3;
const upper = [[1.07, 0.832], [1.0, 0.858], [0.92, 0.884], [0.84, 0.899], [0.782, 0.903], [0.752, 0.901], [0.733, 0.894], [0.721, 0.883], [0.716, 0.869], [0.719, 0.856], [0.729, 0.849]] as const;
const lower = [[0.729, 0.783], [0.712, 0.780], [0.702, 0.771], [0.699, 0.757], [0.704, 0.735], [0.717, 0.700], [0.739, 0.655], [0.768, 0.600], [0.80, 0.545], [0.83, 0.48]] as const;
const sheet = (profile: readonly (readonly [number, number])[], xs: readonly number[]) => profile.map(([z, y]) => xs.map((x): XYZ => [x, y - sag(x), z]));

function dash(m: Mesh) {
  const xs = across(-reach, reach, 30);
  const top = made(m, stuff.hide, ink);
  // It dips where the cowl over the dials stands in it.
  const notch = [0.108, 0.114, 0.122, 0.6, 0.606, 0.612], dip = (x: number, z: number) => 0.062 * ease(0.108, 0.122, x) * ease(0.612, 0.6, x) * ease(0.84, 0.80, z);
  skin(m, top.color, sheet(upper, [...xs, ...notch].sort((a, b) => a - b)).map(row => row.map(([x, y, z]): XYZ => [x, y - dip(x, z), z])), false);
  // The stitched join runs just behind the edge, over a shallow fold.
  for (const z of [0.775, 0.783]) stitches(m, across(-0.72, 0.1, 40).map((x): XYZ => [x, 0.9034 - sag(x), z]), () => [0, 1, 0]);
  m.material = stuff.rubber;
  skin(m, dark, [[0.7775, 0.9040], [0.7805, 0.9040]].map(([z, y]) => across(-0.73, 0.1, 30).map((x): XYZ => [x, y! - sag(x), z!])), false);

  // A blade of metal let in between the two pads, with a slot of light under it.
  m.material = stuff.carbon;
  skin(m, 0x1c1e21, [[0.7295, 0.8495], [0.7395, 0.846], [0.7395, 0.787], [0.7295, 0.783]].map(([z, y]) => xs.map((x): XYZ => [x, y! - sag(x), z!])), false);
  const blade = (from: number, to: number) => {
    m.material = stuff.satin;
    const row = ([z, y]: readonly [number, number]) => across(from, to, 14).map((x): XYZ => [x, y - sag(x), z]);
    skin(m, titanium, ([[0.739, 0.8275], [0.7285, 0.8275], [0.7262, 0.8262], [0.7255, 0.8235], [0.7255, 0.8135], [0.7262, 0.8108], [0.7285, 0.8095], [0.739, 0.8095]] as const).map(row), false);
  };
  blade(-0.7, -0.19);
  blade(0.615, 0.72);
  // Louvres above the blade and below it, each a thin vane with a rolled edge.
  for (const [from, to] of [[-0.68, -0.44], [-0.42, -0.2], [0.62, 0.715]] as const)
    for (const y of [0.8405, 0.8345, 0.7995, 0.7935]) {
      m.material = stuff.shell;
      skin(m, 0x16171a, [[0.7395, y + 0.0004], [0.7275, y + 0.0016], [0.7262, y + 0.0008], [0.7275, y], [0.7395, y - 0.0012]].map(([z, h]) => across(from, to, 6).map((x): XYZ => [x, h! - sag(x), z!])), false);
    }
  m.material = stuff.shell;
  for (const x of [-0.68, -0.43, -0.2, 0.62]) block(m, 0x101114, [x, 0.8165 - sag(x), 0.735], [0.006, 0.06, 0.012], 0.0015);
  m.material = stuff.lamp;
  m.intensity = 0.55;
  for (const [from, to] of [[-0.73, -0.17], [0.61, 0.735]] as const)
    skin(m, orange, [[0.7275, 0.7868], [0.7262, 0.7852], [0.7275, 0.7836]].map(([z, y]) => across(from, to, 12).map((x): XYZ => [x, y! - sag(x), z!])), false);
  m.intensity = 1;

  m.material = stuff.hide;
  skin(m, rust, sheet(lower, xs), false);
  stitches(m, across(-0.72, 0.72, 60).map((x): XYZ => [x, 0.7445 - sag(x), 0.7008]), () => [0, 0.15, -1]);
  // The glovebox: a seam all round, and a latch.
  const seamAt = (y: number) => through(...[...lower].reverse().map(([z, h]) => [h, z] as const))(y) - 0.0006;
  m.material = stuff.hide;
  skin(m, rust, [[0.5905, -0.001], [0.5915, 0.0035], [0.5945, 0.0055], ...span(0.61, 0.705, 6).map(y => [y, 0.006]), [0.7205, 0.0055], [0.7235, 0.0035], [0.7245, -0.001]].map(([y, out]) =>
    [[-0.2405, -1], [-0.2415, 0.55], [-0.2445, 0.92], ...span(-0.26, -0.645, 12).map(x => [x, 1]), [-0.6595, 0.92], [-0.6625, 0.55], [-0.6635, -1]].map(([x, k]): XYZ => [x!, y! - sag(x!), seamAt(y!) - Math.min(out!, 0.006 * k!)])), false);
  m.material = stuff.rubber;
  const lid = [[-0.238, 0.727], [-0.666, 0.727], [-0.666, 0.588], [-0.238, 0.588], [-0.238, 0.727]] as const;
  for (let i = 1; i < lid.length; i++) {
    const [a, b] = [lid[i - 1]!, lid[i]!], steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.03);
    const path = span(0, 1, steps).map((k): XYZ => {
      const x = a[0] + (b[0] - a[0]) * k, y = a[1] + (b[1] - a[1]) * k;
      return [x, y - sag(x), seamAt(y)];
    });
    sweep(m, dark, path, () => oval(0.0019, 0.0019, 5), [0, 0.3, -1]);
  }
  m.material = stuff.satin;
  block(m, titanium, [-0.455, 0.712 - sag(-0.455), 0.7035], [0.075, 0.011, 0.008], 0.003);
  // Walls close it off beside the pedals.
  m.material = stuff.carpet;
  mirrored(m, side => skin(m, 0x46484d, [1.1, 0.95, 0.8, 0.735].map(z => [0.2, 0.45, 0.65, 0.80, 0.862].map(y => side([0.738, y, z]))), false));
  // Everything ahead of the pads is dark.
  m.material = stuff.shell;
  skin(m, dark, [[[1.07, 0.832], [1.1, 0.75], [1.1, 0.3]], [[0.83, 0.48], [1.02, 0.42], [1.1, 0.3]]].flatMap(run => run.map(([z, y]) => [-0.75, 0, 0.75].map((x): XYZ => [x, y!, z!]))).slice(0, 3), false);
  skin(m, 0x08090a, [[0.83, 0.48], [0.98, 0.42], [1.1, 0.3]].map(([z, y]) => [-0.75, 0, 0.75].map((x): XYZ => [x, y!, z!])), false);
}

/** The outline of the cowl over the dials, by the angle round it: a tall arch over a flatter foot. */
function pill(a: number, w: number, high: number, low: number): readonly [number, number] {
  const s = Math.sin(a), c = Math.cos(a);
  return [w * power(c, 0.62), s > 0 ? high * s ** 0.82 : -low * (-s) ** 0.5];
}
function binnacle(m: Mesh) {
  const n = 56, ring = (w: number, high: number, low: number, out: number, lean = 0) => Array.from({ length: n }, (_, i): XYZ => {
    const [x, y] = pill((turn * i) / n, w, high, low);
    // The foot stands back, clear of the dials.
    return on(board, x, y, y < 0 && out > 0 ? out * (1 - 0.72 * (-y / low) ** 2) : out + lean * (y / high));
  });
  // Outside: back into the dash from a rolled lip that leans out over the dials.
  m.material = stuff.hide;
  skin(m, ink, [
    ring(0.215, 0.030, 0.062, -0.16), ring(0.232, 0.058, 0.066, -0.09), ring(0.2455, 0.077, 0.070, -0.02), ring(0.2505, 0.0845, 0.073, 0.03, 0.014), ring(0.2515, 0.0862, 0.0738, 0.046, 0.020),
    ring(0.2510, 0.0856, 0.0735, 0.0525, 0.022), ring(0.2490, 0.0836, 0.072, 0.0565, 0.023), ring(0.2462, 0.0808, 0.0695, 0.0568, 0.023), ring(0.2442, 0.0788, 0.0678, 0.0535, 0.022), ring(0.2436, 0.0782, 0.0672, 0.047, 0.020),
  ]);
  const path = ring(0.2512, 0.0860, 0.0736, 0.038, 0.017), half = path.slice(1, n / 2);
  stitches(m, half, k => {
    const a = Math.PI * k;
    return [-Math.cos(a) * 0.9, Math.sin(a), 0];
  });
  // Inside, ribbed suede that kills reflections, down to the plate the dials sit in.
  m.material = stuff.suede;
  skin(m, 0x101113, [ring(0.2436, 0.0782, 0.0672, 0.047, 0.020), ring(0.2420, 0.0765, 0.0662, 0.02, 0.008), ring(0.2410, 0.0755, 0.0655, 0.0)]);
  m.material = stuff.carbon;
  const plate = ring(0.2412, 0.0757, 0.0657, 0.0005), middle = on(board, 0, 0, 0.0005);
  for (let i = 0; i < n; i++) m.face(0x3a3c40, middle, plate[i]!, plate[(i + 1) % n]!);
  const out = cross(board.right, board.up);
  for (const [x, y, r] of dials) {
    // A bezel of turned metal, and a dark throat that falls to the face.
    m.material = stuff.satin;
    const high = x ? 0 : 0.0016;
    lathe(m, x ? 0x8b8d90 : 0xb4b6b8, on(board, x, y), out, [[r + 0.0038, 0], [r + 0.0038, 0.0085 + high], [r + 0.0032, 0.0102 + high], [r + 0.0020, 0.0110 + high], [r + 0.0008, 0.0104 + high], [r, 0.0090 + high]], 56);
    m.material = stuff.shell;
    lathe(m, 0x141517, on(board, x, y), out, [[r, 0.0090 + high], [r - 0.0022, 0.0014]], 56);
  }
}

/** Spun metal with a milled edge. */
function knob(m: Mesh, at: XYZ, axis: XYZ, r: number, h: number, color = titanium, teeth = 28) {
  m.material = stuff.satin;
  const v = unit(axis), u = unit(cross(Math.abs(v[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], v)), w = cross(v, u);
  lathe(m, 0x17181a, at, axis, [[r * 1.16, -0.002], [r * 1.16, 0.0006], [r * 1.05, 0.0012], [r * 0.98, 0.0012]], 24);
  for (let i = 0; i < teeth * 2; i++) {
    const a = (turn * i) / (teeth * 2), b = (turn * (i + 1)) / (teeth * 2), ra = i % 2 ? r : r * 0.965, rb = i % 2 ? r * 0.965 : r;
    const p = (q: number, t: number, up: number): XYZ => [0, 1, 2].map(k => at[k]! + v[k]! * up + (u[k]! * Math.cos(t) + w[k]! * Math.sin(t)) * q) as XYZ;
    m.face(color, p(ra, a, 0.001), p(rb, b, 0.001), p(rb, b, h * 0.86), p(ra, a, h * 0.86));
  }
  m.material = stuff.satin;
  lathe(m, color, at, axis, [[r, h * 0.84], [r * 0.985, h * 0.93], [r * 0.93, h], [r * 0.93, h], [r * 0.3, h * 1.0], [0.0001, h]], 24);
}

function middle(m: Mesh) {
  // The screen stands off the dash in a thin metal frame.
  const axes = axesOf(screen), [w, h] = screen.half;
  m.material = stuff.satin;
  block(m, 0x5a5c5f, on(screen, 0, 0, -0.0075), [w * 2 + 0.013, h * 2 + 0.013, 0.010], 0.0045, axes, 3);
  m.material = stuff.gloss;
  block(m, 0x050607, on(screen, 0, 0, -0.0045), [w * 2 + 0.010, h * 2 + 0.010, 0.0075], 0.0035, axes, 3);
  m.material = stuff.shell;
  block(m, 0x101114, on(screen, 0, 0, -0.03), [w * 1.5, h * 1.5, 0.05], 0.008, axes);
  // Under it, a shelf of five toggles between guards, and a wheel at either end.
  const shelf = facing([-0.035, 0.741, 0.690], -0.22, [0.13, 0.016], 0.1), out = cross(shelf.right, shelf.up);
  m.material = stuff.gloss;
  block(m, 0x0b0c0e, on(shelf, 0, 0, -0.006), [0.27, 0.036, 0.016], 0.005, axesOf(shelf), 3);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.034, up = i === 1 || i === 4 ? -0.32 : 0.32;
    m.material = stuff.satin;
    lathe(m, 0x6b6d70, on(shelf, x, 0, 0.002), out, [[0.0078, 0], [0.0078, 0.0016], [0.0066, 0.0026], [0.0042, 0.0030]], 20);
    const axis = unit(add(out, shelf.up, up)), from = on(shelf, x, 0, 0.003);
    lathe(m, titanium, from, axis, [[0.0026, 0], [0.0030, 0.009], [0.0040, 0.0165], [0.0042, 0.0185], [0.0036, 0.0202], [0.0001, 0.0206]], 14);
    m.material = stuff.lamp;
    m.intensity = 0.6;
    block(m, up > 0 ? 0x59e0ff : orange, on(shelf, x, -0.0135, 0.0024), [0.009, 0.0016, 0.001], 0.0004, axesOf(shelf), 1);
    m.intensity = 1;
    m.material = stuff.satin;
  }
  for (let i = 0; i < 6; i++) {
    m.material = stuff.satin;
    const x = (i - 2.5) * 0.034;
    sweep(m, 0x3a3c3f, span(0, 1, 10).map(k => on(shelf, x, -0.012 + 0.024 * k, 0.0025 + 0.018 * Math.sin(Math.PI * k) ** 0.6)), () => oval(0.0014, 0.0014, 6), shelf.right);
  }
  for (const x of [-0.115, 0.115]) knob(m, on(shelf, x, 0, 0.002), out, 0.0125, 0.016, 0x76726c);
  // The clock on the dash has a pod of its own.
  const way = cross(pod.right, pod.up);
  m.material = stuff.hide;
  lathe(m, ink, on(pod, 0, 0), way, [[0.006, -0.062], [0.021, -0.056], [0.032, -0.038], [0.0372, -0.014], [0.0378, 0.004], [0.0372, 0.0085], [0.0355, 0.0105], [0.0338, 0.0098], [0.0333, 0.0075]], 36);
  m.material = stuff.satin;
  lathe(m, 0x8b8d90, on(pod, 0, 0), way, [[0.0336, 0.0075], [0.0332, 0.0095], [0.0318, 0.0098], [0.0308, 0.0085], [0.0305, 0.001]], 36);
  m.material = stuff.shell;
  rod(m, [pod.at[0], 0.89, 0.79], [pod.at[0], 0.91, 0.79], 0.026, 0x101114, 0.020, 14);
}

/** Between the seats: a spine that climbs to the dash, its top let in with black glass. */
const spine = through([-0.5, 0.56], [-0.3, 0.565], [-0.12, 0.555], [-0.04, 0.515], [0.1, 0.505], [0.3, 0.53], [0.48, 0.592], [0.62, 0.655], [0.72, 0.70]);
function tunnel(m: Mesh) {
  const half = through([-0.5, 0.082], [0.1, 0.088], [0.45, 0.105], [0.72, 0.135]);
  const section = (z: number, lift = 0): XYZ[] => {
    const w = half(z), y = spine(z) + lift;
    return ([[-w - 0.02, 0.28], [-w - 0.012, y - 0.07], [-w - 0.004, y - 0.022], [-w + 0.004, y - 0.006], [-w + 0.014, y], [-w + 0.026, y + 0.0004], [0, y + 0.001], [w - 0.026, y + 0.0004], [w - 0.014, y], [w - 0.004, y - 0.006], [w + 0.004, y - 0.022], [w + 0.012, y - 0.07], [w + 0.02, 0.28]] as const).map(([x, h]): XYZ => [x, h, z]);
  };
  m.material = stuff.hide;
  for (const [from, to, color] of [[0, 4, rust], [3, 10, ink], [9, 13, rust]] as const) skin(m, color, span(-0.5, 0.72, 40).map(z => section(z).slice(from, to)), false);
  for (const s of [-1, 1]) stitches(m, span(-0.02, 0.70, 30).map((z): XYZ => [s * (half(z) + 0.0062), spine(z) - 0.030, z]), () => [s, 0.15, 0]);
  for (const s of [-1, 1]) stitches(m, span(-0.02, 0.70, 30).map((z): XYZ => [s * (half(z) - 0.011), spine(z) + 0.0002, z]), () => [0, 1, 0]);
  const inlay = (from: number, to: number, by: number, lift: number, material: number, color: number, count = 20) => {
    m.material = material;
    skin(m, color, span(from, to, count).map(z => {
      const w = half(z) - by, y = spine(z);
      return ([[-w, y - 0.002], [-w, y + lift * 0.6], [-w + 0.002, y + lift], [0, y + lift + 0.0004], [w - 0.002, y + lift], [w, y + lift * 0.6], [w, y - 0.002]] as const).map(([x, h]): XYZ => [x, h, z]);
    }), false);
  };
  inlay(0.0, 0.66, 0.027, 0.0018, stuff.satin, 0x6e6a64);
  inlay(0.004, 0.656, 0.0295, 0.0026, stuff.gloss, 0x08090a);
  const top = (x: number, z: number, lift = 0.003): XYZ => [x, spine(z) + lift, z], rise = (z: number) => {
    const d = (spine(z + 0.01) - spine(z - 0.01)) / 0.02;
    return unit([0, 1, -d]);
  };
  const axesAt = (z: number): [XYZ, XYZ, XYZ] => {
    const n = rise(z);
    return [[1, 0, 0], n, cross([1, 0, 0], n)];
  };
  // The selector: a stub of leather and metal in a slot with a light at its foot.
  const g = 0.335, n = rise(g);
  m.material = stuff.satin;
  block(m, 0x45474a, top(0, g, 0.0035), [0.058, 0.005, 0.098], 0.0022, axesAt(g), 2);
  m.material = stuff.rubber;
  block(m, 0x08090a, top(0, g, 0.0058), [0.030, 0.003, 0.074], 0.0012, axesAt(g), 2);
  const lean = unit(add(n, [0, 0, -1], 0.16)), foot = top(0, g, 0.005);
  m.material = stuff.satin;
  lathe(m, titanium, foot, lean, [[0.0075, 0], [0.0062, 0.012], [0.0060, 0.030], [0.0082, 0.034], [0.0082, 0.037]], 20);
  m.material = stuff.hide;
  lathe(m, ink, add(foot, lean, 0.037), lean, [[0.0135, 0], [0.0165, 0.004], [0.0178, 0.014], [0.0186, 0.028], [0.0192, 0.040], [0.0182, 0.050], [0.0150, 0.0565]], 24, 1.16);
  m.material = stuff.satin;
  lathe(m, titanium, add(foot, lean, 0.0935), lean, [[0.0152, 0], [0.0150, 0.0016], [0.0138, 0.0030], [0.0001, 0.0042]], 24, 1.16);
  for (const s of [-1, 1]) stitches(m, span(0, 1, 8).map(k => add(add(foot, lean, 0.042 + 0.046 * k), [s * (0.0198 + 0.0024 * k), 0, 0])), () => [s, 0, 0], seam, 0.0055);
  // Two wheels for height and hover, a bank of keys, and a start key under a red guard.
  for (const s of [-1, 1]) knob(m, top(s * 0.045, 0.45), rise(0.45), 0.0165, 0.018, 0x76726c, 32);
  for (let i = 0; i < 4; i++)
    for (const s of [-1, 1]) {
      const z = 0.25 - i * 0.026;
      m.material = stuff.gloss;
      block(m, 0x131417, top(s * 0.044, z, 0.0042), [0.027, 0.005, 0.021], 0.0018, axesAt(z), 2);
      m.material = stuff.lamp;
      m.intensity = i === 1 && s > 0 ? 0.8 : 0.28;
      block(m, i === 1 && s > 0 ? orange : 0xdfe8ee, top(s * 0.044, z + 0.004, 0.0068), [0.010, 0.0006, 0.0014], 0.0003, axesAt(z), 1);
      m.intensity = 1;
    }
  const key = top(0, 0.54), lid = rise(0.54);
  m.material = stuff.satin;
  lathe(m, 0x5a5c5f, key, lid, [[0.0185, 0], [0.0185, 0.004], [0.0172, 0.0056], [0.0150, 0.0056], [0.0142, 0.003]], 32);
  m.material = stuff.gloss;
  lathe(m, 0xa81f12, key, lid, [[0.0140, 0.002], [0.0138, 0.0062], [0.0125, 0.0078], [0.0001, 0.0086]], 28);
  for (const s of [-1, 1]) {
    m.material = stuff.gloss;
    block(m, 0x7a1a12, add(top(s * 0.0245, 0.54, 0.001), lid, 0.0055), [0.0055, 0.013, 0.050], 0.0025, axesAt(0.54), 3);
    m.material = stuff.satin;
    for (const z of [0.522, 0.558]) lathe(m, 0x8b8d90, add(top(s * 0.0245, z, 0.001), lid, 0.012), lid, [[0.0017, -0.001], [0.0015, 0.0007], [0.0001, 0.0009]], 10);
  }
  // A line of light down either flank, and an armrest split down the middle.
  m.material = stuff.lamp;
  m.intensity = 0.4;
  for (const s of [-1, 1]) sweep(m, orange, span(-0.45, 0.7, 24).map((z): XYZ => [s * (half(z) + 0.0135), spine(z) - 0.074, z]), () => oval(0.0016, 0.0016, 5));
  m.intensity = 1;
  m.material = stuff.hide;
  for (const s of [-1, 1]) block(m, ink, [s * 0.042, 0.578, -0.27], [0.078, 0.046, 0.33], 0.016, undefined, 4);
  for (const s of [-1, 1]) stitches(m, span(-0.41, -0.13, 8).map((z): XYZ => [s * 0.042, 0.6012, z]), () => [0, 1, 0]);
}

/** The edge of the glass from the foot of the screen, over the door and down behind the seats. Left side. */
const rail = curve([[0.715, 0.842, 1.03], [0.682, 0.965, 0.84], [0.632, 1.09, 0.64], [0.585, 1.198, 0.435], [0.556, 1.243, 0.27], [0.547, 1.252, 0.02], [0.543, 1.232, -0.24], [0.525, 1.188, -0.52], [0.482, 1.105, -0.84], [0.42, 0.985, -1.18], [0.33, 0.84, -1.56]], 60);
function frame(m: Mesh) {
  const thick = (k: number) => 0.024 + 0.008 * bell(k, 0.05, 0.12) + 0.012 * ease(0.62, 0.8, k);
  mirrored(m, side => {
    m.material = stuff.suede;
    sweep(m, 0x34363b, rail.map(p => side(p)), k => oval(thick(k), 0.017, 12, 0.7), k => side(unit([-0.75, 0.5 + 0.4 * k, -0.25])));
    m.material = stuff.rubber;
    sweep(m, dark, rail.map(p => side(add(p, [0.016, 0.012, 0.008]))), k => oval(thick(k) + 0.006, 0.006, 8), k => side(unit([-0.75, 0.5 + 0.4 * k, -0.25])));
    // The pillar behind the door, and the one that carries the belt.
    m.material = stuff.suede;
    sweep(m, 0x34363b, curve([[0.540, 1.235, -0.22], [0.612, 1.10, -0.27], [0.675, 0.95, -0.32], [0.715, 0.83, -0.35]], 12).map(p => side(p)), () => oval(0.045, 0.016, 12, 0.6), () => side([-0.8, 0.5, 0]));
    m.material = stuff.satin;
    lathe(m, 0x3a3c3f, side([0.612, 1.085, -0.28]), side([-0.85, 0.4, 0]), [[0.017, 0.012], [0.017, 0.022], [0.012, 0.026], [0.0001, 0.027]], 20);
    m.material = stuff.suede;
    sweep(m, 0x371a12, curve([[0.597, 1.07, -0.285], [0.588, 0.97, -0.290], [0.572, 0.84, -0.298], [0.570, 0.70, -0.306], [0.588, 0.55, -0.318], [0.612, 0.40, -0.33]], 22).map(p => side(p)), () => [[-0.023, 0], [-0.0222, 0.0013], [-0.019, 0.0008], [0.019, 0.0008], [0.0222, 0.0013], [0.023, 0], [0.0222, -0.0013], [-0.0222, -0.0013]], () => side([-1, 0.1, 0]));
    // The tongue of the buckle rides on it, and the ring it runs through is at the top.
    m.material = stuff.satin;
    block(m, 0x9a9c9f, side([0.571, 0.71, -0.305]), [0.007, 0.030, 0.056], 0.003, undefined, 2);
    block(m, 0x4a4c4f, side([0.571, 0.683, -0.306]), [0.004, 0.034, 0.030], 0.0018, undefined, 2);
    block(m, 0x3a3c3f, side([0.600, 1.072, -0.284]), [0.010, 0.014, 0.060], 0.005, undefined, 3);
  });
  // Roof lining, with a shallow fold down the middle, and the padded header over the screen.
  m.material = stuff.suede;
  const edge = (z: number): readonly [number, number] => {
    const i = Math.max(1, rail.findIndex(p => p[2] <= z)), a = rail[i - 1]!, b = rail[i]!, k = (z - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  skin(m, 0x5a5c61, [0.499, ...span(0.495, -0.74, 20)].map(z => {
    const [w, y] = edge(z), lip = z > 0.496 ? 0.026 : 0;
    return span(-1, 1, 18).map((u): XYZ => [u * (Math.min(w, 0.57) + 0.012), Math.min(y, 1.250) + 0.012 + Math.max(0, 1.250 - y) * ease(0.1, 0.4, z) * (1 - Math.abs(u) ** 6) + 0.016 * ease(0.495, 0.3, z) + 0.016 * (1 - Math.abs(u) ** 2.4) - 0.003 * bell(Math.abs(u), 0.42, 0.03) - lip, z]);
  }), false);
  const header = curve([rail[18]!, [0.3, 1.236, 0.462], [0, 1.246, 0.476], [-0.3, 1.236, 0.462], [-rail[18]![0], rail[18]![1], rail[18]![2]]], 30);
  sweep(m, 0x34363b, header, () => oval(0.022, 0.014, 14, 0.7), [0, 1, 0.5]);
  const back = curve([[0.498, 1.130, -0.74], [0.25, 1.200, -0.76], [0, 1.210, -0.765], [-0.25, 1.200, -0.76], [-0.498, 1.130, -0.74]], 24);
  sweep(m, 0x34363b, back, () => oval(0.03, 0.016, 12, 0.7), [0, 1, -0.5]);
  // Piping and a hair of light run round the lining, where it meets the rails.
  const border = (by: number) => span(0.26, -0.70, 20).map((z): XYZ => {
    const [w, y] = edge(z);
    return [Math.min(w, 0.57) - by, Math.min(y, 1.250) + 0.010 * ease(0.495, 0.3, z), z];
  });
  mirrored(m, side => {
    m.material = stuff.lamp;
    m.intensity = 0.34;
    sweep(m, orange, border(0.030).map(side), () => oval(0.0014, 0.0014, 6));
    m.intensity = 1;
  });
  // Visors, hinged on a wire.
  for (const s of [1, -1]) {
    m.material = stuff.suede;
    const flap: [XYZ, XYZ, XYZ] = [[1, 0, 0], unit([0, 1, 0.14]), unit([0, -0.14, 1])], middle: XYZ = [s * 0.315, 1.250, 0.352];
    pad(m, 0x505257, middle, flap, [0.150, 0.054], 0.0060);
    stitches(m, around(middle, flap, [0.136, 0.041], -0.0061), () => [0, -1, 0], 0x54575c);
    // The wire it hangs on, held by a boss in the header.
    m.material = stuff.satin;
    rod(m, [s * 0.15, 1.244, 0.408], [s * 0.47, 1.240, 0.405], 0.003, 0x6b6d70, 0.003, 8);
    for (const x of [0.15, 0.47]) lathe(m, 0x3a3c3f, [s * x, 1.255, 0.410], [0, -1, 0], [[0.012, -0.004], [0.012, 0.010], [0.009, 0.014], [0.0001, 0.015]], 16);
  }
  // A panel of guarded switches over the mirror, as in an aircraft.
  const roof = facing([0, 1.283, 0.30], 1.50, [0.075, 0.05]);
  m.material = stuff.gloss;
  block(m, 0x0c0d0f, on(roof, 0, 0, 0), [0.17, 0.105, 0.016], 0.006, axesOf(roof), 3);
  for (let i = 0; i < 4; i++) {
    const at = on(roof, (i - 1.5) * 0.036, 0.014, 0.009), out = cross(roof.right, roof.up);
    m.material = stuff.satin;
    lathe(m, 0x6b6d70, at, out, [[0.0074, 0], [0.0074, 0.0016], [0.0045, 0.0024]], 18);
    lathe(m, titanium, at, unit(add(out, roof.up, i % 2 ? 0.35 : -0.35)), [[0.0024, 0], [0.0036, 0.014], [0.0030, 0.0165], [0.0001, 0.0168]], 12);
    m.material = stuff.lamp;
    m.intensity = 0.5;
    block(m, i === 2 ? orange : 0x59e0ff, on(roof, (i - 1.5) * 0.036, -0.016, 0.0085), [0.011, 0.002, 0.001], 0.0005, axesOf(roof), 1);
    m.intensity = 1;
  }
}

/** The glass in the mirror, which the shader fills with what lies behind. */
const glass = facing([0.0, 1.168, 0.455], -0.056, [0.112, 0.026], 0.318);
function mirrors(m: Mesh) {
  const axes = axesOf(glass), out = axes[2];
  m.material = stuff.shell;
  const ring = (w: number, h: number, back: number) => Array.from({ length: 40 }, (_, i) => {
    const a = (turn * i) / 40;
    return on(glass, w * power(Math.cos(a), 0.5), h * power(Math.sin(a), 0.72), back);
  });
  skin(m, 0x0f1012, [ring(0.04, 0.01, -0.026), ring(0.095, 0.022, -0.023), ring(0.1155, 0.0295, -0.012), ring(0.1180, 0.0315, -0.002), ring(0.1170, 0.0308, 0.0016), ring(0.1140, 0.0282, 0.0018)]);
  m.material = stuff.mirror;
  const rim = ring(0.1142, 0.0284, 0.001), mid = on(glass, 0, 0, 0.001);
  for (let i = 0; i < rim.length; i++) m.face(0xd8dde0, mid, rim[i]!, rim[(i + 1) % 40]!, undefined, [out, out, out]);
  m.material = stuff.shell;
  rod(m, on(glass, 0, 0, -0.02), [0, 1.232, 0.478], 0.0065, 0x0f1012, 0.008, 12);
  lathe(m, 0x0f1012, on(glass, 0, 0, -0.022), [0, 0.6, 0.7], [[0.0001, -0.014], [0.011, -0.008], [0.014, 0.002], [0.010, 0.010]], 18);
  // One on either door, in the car's own color.
  mirrored(m, (side, s) => {
    const at = side([1.03, 0.895, 0.66]), face = facing(at, s > 0 ? 0.135 : 0.112, [0.085, 0.055], s > 0 ? -0.285 : 0.495), ears = (w: number, h: number, back: number) => Array.from({ length: 32 }, (_, i) => {
      const a = (turn * i) / 32;
      return on(face, w * power(Math.cos(a), 0.66), h * power(Math.sin(a), 0.72), back);
    });
    m.material = stuff.paint;
    skin(m, silver, [ears(0.02, 0.012, -0.115), ears(0.055, 0.036, -0.10), ears(0.085, 0.055, -0.062), ears(0.096, 0.064, -0.02), ears(0.098, 0.066, 0.004), ears(0.094, 0.062, 0.009)]);
    m.material = stuff.rubber;
    skin(m, dark, [ears(0.094, 0.062, 0.009), ears(0.090, 0.058, 0.002)]);
    m.material = stuff.mirror;
    const edge = ears(0.0905, 0.0585, 0.002), n = axesOf(face)[2];
    for (let i = 0; i < 32; i++) m.face(0xd8dde0, on(face, 0, 0, 0.002), edge[i]!, edge[(i + 1) % 32]!, undefined, [n, n, n]);
    m.material = stuff.satin;
    sweep(m, 0x5f6266, curve([[0.755, 0.846, 0.70], [0.85, 0.850, 0.725], [1.0, 0.866, 0.735]], 8).map(p => side(p)), k => oval(0.030 - 0.012 * k, 0.0105 - 0.002 * k, 14, 0.8));
  });
}

/** The card inside a door, by height and by how far back. Left side. */
function doors(m: Mesh) {
  const front = 0.745, rear = -0.42;
  const bulge = (z: number) => ease(front, 0.52, z) * ease(rear - 0.02, -0.28, z);
  const out = (y: number, z: number) => {
    const b = bulge(z), arm = bell(y, 0.628, 0.036) * 0.088 * b * (1 - 0.45 * ease(0.15, 0.5, z)), cap = 0.030 * ease(0.775, 0.835, y), hollow = -0.012 * bell(y, 0.725, 0.03) * b;
    return 0.728 - cap - arm - hollow - 0.018 * ease(0.56, 0.38, y) * b;
  };
  const sill = (z: number) => 0.852 - 0.010 * ease(0.2, -0.4, z), zs = span(front, rear, 44);
  const card = (ys: readonly (readonly [number, number])[], color: number, material: number, lift = 0) => mirrored(m, side => {
    m.material = material;
    skin(m, color, ys.map(([k, extra]) => zs.map(z => side([out(k, z) - extra - lift, k + (k > 0.84 ? sill(z) - 0.852 : 0), z]))), false);
  });
  // The cap along the glass, then hide, then a pocket.
  mirrored(m, side => {
    m.material = stuff.hide;
    skin(m, ink, ([[0.735, 0.853], [0.722, 0.857], [0.708, 0.8565], [0.700, 0.850], [0.6975, 0.838], [0.6995, 0.822], [0.706, 0.806], [0.7125, 0.797]] as const).map(([x, y]) => zs.map(z => side([x, y + sill(z) - 0.852, z]))), false);
    stitches(m, zs.map(z => side([0.6976, 0.8335 + sill(z) - 0.852, z])), () => side([-1, 0, 0]));
    m.material = stuff.rubber;
    skin(m, dark, ([[0.728, 0.853], [0.733, 0.863], [0.740, 0.863], [0.745, 0.850]] as const).map(([x, y]) => zs.map(z => side([x, y + sill(z) - 0.852, z]))), false);
  });
  const tucks = span(0.60, -0.30, 9), ruled = [...new Set([...zs, ...tucks.flatMap(z => [-0.010, -0.005, -0.0015, 0.0015, 0.005, 0.010].map(d => z + d))])].sort((a, b) => b - a);
  mirrored(m, side => {
    m.material = stuff.hide;
    skin(m, rust, ([[0.8015, -0.002], [0.800, 0.003], [0.796, 0.0065], [0.788, 0.008], ...span(0.778, 0.690, 6).map(y => [y, 0.008] as const), [0.678, 0.008], [0.671, 0.0065], [0.667, 0.003], [0.6655, -0.002]] as const).map(([y, by]) => ruled.map(z => {
      const near = Math.min(...tucks.map(t => Math.abs(z - t)));
      return side([out(y, z) - by + 0.0065 * (1 - ease(0, 0.010, near)) * ease(0.668, 0.684, y) * ease(0.800, 0.786, y), y, z]);
    })), false);
    for (const t of tucks) stitches(m, span(0.752, 0.682, 6).map(y => side([out(y, t) - 0.0019, y, t])), () => side([-1, 0, 0]));
  });
  card([[0.665, 0], [0.655, 0.002], ...span(0.645, 0.585, 6).map(y => [y, 0] as const)], ink, stuff.hide);
  card(span(0.585, 0.16, 13).map(y => [y, 0] as const), 0x4a4c51, stuff.carpet);
  // A pocket along the foot of it, its mouth bound in the other hide.
  const mouth = (z: number) => 0.345 - 0.03 * ease(0.1, 0.55, z), deep = (z: number) => 0.040 * ease(0.66, 0.52, z) * ease(-0.36, -0.24, z);
  mirrored(m, side => {
    m.material = stuff.hide;
    skin(m, ink, [[1, 1], [0.8, 1.08], [0.5, 1.05], [0.2, 0.8], [0, 0.1]].map(([k, by]) => zs.map(z => side([out(0.3, z) - 0.002 - deep(z) * by!, 0.19 + (mouth(z) - 0.19) * k!, z]))), false);
    sweep(m, rust, zs.map(z => side([out(0.3, z) - 0.002 - deep(z), mouth(z), z])), () => oval(0.0055, 0.0055, 8), side([-1, 0, 0]));
    stitches(m, zs.filter(z => z < 0.6 && z > -0.3).map(z => side([out(0.3, z) - 0.0024 - deep(z) * 1.03, mouth(z) - 0.011, z])), () => side([-1, 0.1, 0]));
  });
  mirrored(m, side => {
    stitches(m, zs.filter(z => z < 0.66 && z > -0.36).map(z => side([out(0.659, z) - 0.0014, 0.659, z])), () => side([-1, 0.6, 0]));
    // Metal and light along the card, carrying on from the dash.
    m.material = stuff.satin;
    sweep(m, titanium, span(0.73, -0.30, 30).map(z => side([out(0.768, z) - 0.009, 0.768, z])), () => oval(0.0075, 0.0026, 8, 0.7), side([-1, 0, 0]));
    m.material = stuff.lamp;
    m.intensity = 0.5;
    sweep(m, orange, span(0.73, -0.30, 30).map(z => side([out(0.757, z) - 0.0088, 0.757, z])), () => oval(0.0016, 0.0014, 6), side([-1, 0, 0]));
    m.intensity = 1;
    // The pull: a bar on two posts.
    m.material = stuff.satin;
    const bar = span(0.36, 0.12, 16).map(z => side([out(0.72, z) - 0.014 - 0.034 * Math.sin((Math.PI * (0.36 - z)) / 0.24) ** 0.45, 0.722, z]));
    sweep(m, titanium, bar, () => oval(0.0085, 0.0055, 12, 0.8), side([-1, 0, 0]));
    for (const z of [0.362, 0.118]) lathe(m, 0x8f8b85, side([out(0.722, z) - 0.006, 0.722, z]), side([-1, 0, 0]), [[0.0165, 0], [0.0165, 0.005], [0.0145, 0.0078], [0.0105, 0.0088], [0.0095, 0.016], [0.0001, 0.018]], 24);
    // A speaker behind drilled metal.
    const hole = side([out(0.44, 0.5) - 0.004, 0.43, 0.50]);
    m.material = stuff.satin;
    lathe(m, 0x3c3e41, hole, side([-1, 0.05, 0]), [[0.078, -0.01], [0.078, 0.002], [0.074, 0.0045], [0.070, 0.003]], 40);
    m.material = stuff.carbon;
    lathe(m, 0x4a4c50, hole, side([-1, 0.05, 0]), [...span(0.070, 0.012, 11).flatMap(r => [[r, 0.0025], [r - 0.0016, 0.0058], [r - 0.0036, 0.0058]] as const), [0.006, 0.0025], [0.0001, 0.0035]], 32);
    // Window keys on the armrest, in a plate of their own.
    m.material = stuff.satin;
    block(m, 0x5a5c5f, side([out(0.655, 0.22) + 0.0025, 0.655, 0.22]), [0.021, 0.008, 0.104], 0.003, [[0.8, -0.6, 0], [0.6, 0.8, 0], [0, 0, 1]].map(v => side(v as XYZ)) as [XYZ, XYZ, XYZ], 2);
    for (let i = 0; i < 3; i++) {
      m.material = stuff.gloss;
      const z = 0.25 - i * 0.03;
      block(m, 0x141518, side([out(0.655, z), 0.657, z]), [0.014, 0.010, 0.022], 0.0022, [[0.8, -0.6, 0], [0.6, 0.8, 0], [0, 0, 1]].map(v => side(v as XYZ)) as [XYZ, XYZ, XYZ], 2);
    }
  });
}

/** A bucket: a hollow shell with bolsters, a ribbed middle in a houndstooth cloth, and slots for a harness. */
function chair(m: Mesh, x: number) {
  const spineAt = (h: number): XYZ => [x, 0.33 + 0.72 * h, -0.235 - 0.30 * h + 0.06 * h * h * h - 0.02 * bell(h, 0.25, 0.2)];
  const wide = through([0, 0.225], [0.3, 0.221], [0.52, 0.236], [0.66, 0.238], [0.78, 0.208], [0.89, 0.160], [1, 0.128]);
  const wing = through([0, 0.075], [0.25, 0.085], [0.55, 0.072], [0.72, 0.05], [0.84, 0.022], [1, 0.014]);
  const normal = (h: number) => unit([0, 0.34 - 0.2 * h, 1]);
  const back = (h: number, u: number, lift = 0): XYZ => {
    const w = wide(h), c = spineAt(h), n = normal(h), a = Math.abs(u), deep = wing(h) * ease(0.5, 0.93, a) * (1 - 0.35 * ease(0.93, 1, a));
    return add([c[0] + u * w, c[1], c[2]], n, deep + lift - 0.012 * (1 - u * u));
  };
  const hs = span(0, 1, 46), us = [-1, -0.97, -0.92, -0.84, -0.74, -0.64, -0.56, -0.5, -0.3, 0, 0.3, 0.5, 0.56, 0.64, 0.74, 0.84, 0.92, 0.97, 1];
  m.material = stuff.hide;
  skin(m, ink, hs.map(h => us.map(u => back(h, u))), false);
  m.material = stuff.cloth;
  skin(m, 0xa59c90, span(0.06, 0.70, 24).map(h => span(-0.52, 0.52, 10).map(u => back(h, u, 0.004 + 0.007 * Math.abs(Math.sin(h * 26)) ** 0.5))), false);
  // The top roll closes over into a carbon back.
  m.material = stuff.carbon;
  const shellAt = (h: number, u: number): XYZ => add(back(h, u), normal(h), -0.055 - 0.05 * (1 - u * u) - wing(h) * ease(0.5, 0.93, Math.abs(u)) * 0.6);
  skin(m, 0x1c1e21, hs.map(h => us.map(u => shellAt(h, u))), false);
  m.material = stuff.hide;
  for (const s of [-1, 1]) skin(m, rust, hs.map(h => span(0, 1, 5).map(k => {
    const a = back(h, s), b = shellAt(h, s), bulge = Math.sin(Math.PI * k) * 0.012;
    return [a[0] + (b[0] - a[0]) * k + s * bulge, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] as XYZ;
  })), false);
  skin(m, ink, us.map(u => span(0, 1, 6).map(k => {
    const a = back(1, u), b = shellAt(1, u), bulge = Math.sin(Math.PI * k) * 0.022;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k + bulge, a[2] + (b[2] - a[2]) * k] as XYZ;
  })), false);
  for (const s of [-1, 1]) stitches(m, span(0.04, 0.98, 30).map(h => back(h, s * 0.90, 0.0004)), () => [s * 0.25, 0.2, 1]);
  for (const s of [-1, 1]) {
    m.material = stuff.satin;
    sweep(m, 0x55585c, Array.from({ length: 25 }, (_, i) => {
      const a = (turn * i) / 24;
      return back(0.735 + 0.016 * Math.sin(a), s * 0.34 + 0.16 * power(Math.cos(a), 0.6), 0.004);
    }), () => oval(0.003, 0.003, 6), [0, 0.2, 1]);
    m.material = stuff.rubber;
    skin(m, 0x050506, span(0.722, 0.748, 2).map(h => span(s * 0.34 - 0.15, s * 0.34 + 0.15, 4).map(u => back(h, u, 0.0035))), false);
  }
  // A pad for the head, with a seam down each side.
  const n = normal(0.9), rest: [XYZ, XYZ, XYZ] = [[1, 0, 0], n, unit(cross([1, 0, 0], n))], middle = add(back(0.885, 0), n, 0.022);
  m.material = stuff.suede;
  pad(m, 0x3e4045, middle, rest, [0.104, 0.078], 0.026);
  stitches(m, around(middle, rest, [0.080, 0.056], 0.0262, 48), () => n);
  // The cushion.
  const base = (k: number, u: number, lift = 0): XYZ => {
    const a = Math.abs(u), w = 0.245 + 0.012 * k;
    return [x + u * w, 0.315 + 0.045 * k + 0.055 * ease(0.52, 0.93, a) * (1 - 0.3 * ease(0.93, 1, a)) - 0.05 * ease(0.9, 1, k) ** 2 + lift, -0.24 + 0.50 * k];
  };
  m.material = stuff.hide;
  skin(m, ink, span(0, 1, 16).map(k => us.map(u => base(k, u))), false);
  m.material = stuff.cloth;
  skin(m, 0xa59c90, span(0.06, 0.88, 22).map(k => span(-0.52, 0.52, 8).map(u => base(k, u, 0.004 + 0.006 * Math.abs(Math.sin(k * 20)) ** 0.5))), false);
  m.material = stuff.hide;
  for (const s of [-1, 1]) skin(m, rust, span(0, 1, 16).map(k => [0, 0.06, 0.14, 0.22].map((d): XYZ => {
    const p = base(k, s);
    return [p[0] + s * (d ? 0.01 : 0), p[1] - d, p[2]];
  })), false);
  skin(m, ink, [0, 0.03, 0.1, 0.2].map(d => us.map((u): XYZ => {
    const p = base(1, u);
    return [p[0], p[1] - d, p[2] + 0.012 * Math.sin(d * 20)];
  })), false);
}

/** Behind the seats: a hoop of tube with its braces, a quilted shelf, and the walls. */
function rear(m: Mesh) {
  m.material = stuff.satin;
  const tube = (path: readonly XYZ[], r = 0.019) => sweep(m, 0x6a6d72, path, () => oval(r, r, 12), [0.3, 0.1, 1]);
  tube(curve([[0.60, 0.30, -0.66], [0.585, 0.7, -0.66], [0.53, 1.02, -0.66], [0.44, 1.125, -0.66], [0.2, 1.148, -0.66], [-0.2, 1.148, -0.66], [-0.44, 1.125, -0.66], [-0.53, 1.02, -0.66], [-0.585, 0.7, -0.66], [-0.60, 0.30, -0.66]], 54));
  tube([[0.575, 0.72, -0.675], [0, 0.73, -0.70], [-0.575, 0.72, -0.675]]);
  tube(span(0, 1, 6).map((k): XYZ => [0.47 - 1.02 * k, 1.09 - 0.66 * k, -0.68]), 0.016);
  for (const s of [1, -1]) tube(span(0, 1, 8).map((k): XYZ => [s * (0.47 - 0.10 * k), 1.10 - 0.34 * k, -0.68 - 0.78 * k]), 0.016);
  // Their feet are bolted to the shelf.
  for (const s of [1, -1]) {
    const foot: XYZ = [s * 0.376, 0.786, -1.40], up = unit([0, 1, 0.12]);
    lathe(m, 0x55585c, foot, up, [[0.042, -0.004], [0.042, 0.004], [0.039, 0.0065], [0.024, 0.0075], [0.018, 0.012], [0.0165, 0.022]], 28);
    for (let i = 0; i < 4; i++) lathe(m, titanium, add(foot, [Math.cos(i * 1.571 + 0.78), 0, Math.sin(i * 1.571 + 0.78)], 0.031), up, [[0.0055, 0.004], [0.0055, 0.0105], [0.0045, 0.0118], [0.0001, 0.0118]], 6);
  }
  m.material = stuff.shell;
  sweep(m, dark, span(-0.20, 0.20, 8).map((x): XYZ => [x, 0.838, -1.44]), () => oval(0.014, 0.010, 10, 0.6));
  m.material = stuff.lamp;
  m.intensity = 0.8;
  block(m, 0xff2413, [0, 0.840, -1.4285], [0.36, 0.0055, 0.004], 0.0015, undefined, 1);
  m.intensity = 1;
  // Two small seats with pleats down the middle, each between rolled bolsters.
  const us = span(-1, 1, 48), fold = (u: number) => (Math.abs(u) < 0.66 ? 0.007 * Math.abs(Math.sin((u / 0.66) * 3.5 * Math.PI)) ** 0.6 : 0) + 0.026 * bell(Math.abs(u), 0.84, 0.13) - 0.05 * ease(0.90, 1, Math.abs(u)) ** 2;
  for (const s of [-1, 1]) {
    const x = s * 0.275, w = 0.225;
    m.material = stuff.hide;
    skin(m, ink, [[0.30, -0.02], [0.42, 0], [0.55, 0], [0.67, 0], [0.706, -0.004], [0.727, -0.018], [0.737, -0.04], [0.735, -0.08]].map(([y, push]) => us.map((u): XYZ => [x + u * w, y! - 0.012 * u ** 4, -0.865 - (y! - 0.4) * 0.16 + push! + fold(u) * (y! > 0.71 ? 0.4 : 1)])), false);
    skin(m, ink, [[-0.89, 0], [-0.80, 0], [-0.66, 0.004], [-0.56, 0.006], [-0.52, -0.004], [-0.50, -0.03], [-0.495, -0.14]].map(([z, h]) => us.map((u): XYZ => [x + u * w, 0.43 + h! + fold(u) * (h! < -0.02 ? 0.4 : 1), z!])), false);
    for (const u of [-0.69, 0.69]) stitches(m, span(0.46, 0.68, 8).map((y): XYZ => [x + u * w, y - 0.003, -0.865 - (y - 0.4) * 0.16 + fold(u) + 0.0006]), () => [0, 0.16, 1]);
  }
  // The shelf behind them follows the walls in, with a bound edge.
  const shelf = (z: number) => through([-1.66, 0.44], [-1.55, 0.47], [-1.1, 0.61], [-0.90, 0.68])(z);
  m.material = stuff.carpet;
  skin(m, 0x505257, [[-0.94, 0.752], [-1.1, 0.756], [-1.35, 0.775], [-1.5, 0.80], [-1.58, 0.825], [-1.66, 0.82]].map(([z, y]) => span(-1, 1, 12).map((u): XYZ => [u * shelf(z!), y!, z!])), false);
  skin(m, 0x46484d, [[0.19, -0.90], [0.5, -0.915], [0.752, -0.94]].map(([y, z]) => [-0.74, -0.3, 0, 0.3, 0.74].map((x): XYZ => [x, y!, z!])), false);
  m.material = stuff.hide;
  sweep(m, rust, span(-1, 1, 20).map((u): XYZ => [u * 0.655, 0.755, -0.945]), () => oval(0.010, 0.008, 10), [0, 1, 0]);
  for (const s of [-1, 1]) {
    // A speaker on either side, behind drilled metal.
    m.material = stuff.satin;
    lathe(m, 0x55585c, [s * 0.34, 0.768, -1.24], unit([0, 1, 0.07]), [[0.090, -0.006], [0.090, 0.008], [0.085, 0.011], [0.080, 0.009]], 36);
    m.material = stuff.carbon;
    lathe(m, 0x1a1b1d, [s * 0.34, 0.768, -1.24], unit([0, 1, 0.07]), [[0.080, 0.009], [0.04, 0.012], [0.0001, 0.013]], 28);
  }
  m.material = stuff.carpet;
  skin(m, 0x2f3135, [[-0.92, 0.22], [-0.5, 0.20], [0.3, 0.20], [0.62, 0.23], [0.86, 0.34], [1.0, 0.5]].map(([z, y]) => [-0.72, -0.3, 0, 0.3, 0.72].map((x): XYZ => [x, y!, z!])), false);
  m.material = stuff.suede;
  mirrored(m, side => skin(m, 0x3a3c41, [[-0.40, 0.735], [-0.7, 0.70], [-1.1, 0.60], [-1.55, 0.46]].map(([z, x]) => [0.19, 0.55, 0.72, 0.80, 0.84].map(y => side([x! - (y > 0.8 ? 0.01 : 0), y, z!]))), false));
  // Pedals.
  m.material = stuff.satin;
  for (const [x, w, h] of [[0.27, 0.045, 0.14], [0.39, 0.06, 0.075]] as const) {
    const lean = unit([0, 0.62, -0.78]);
    const plate: [XYZ, XYZ, XYZ] = [[1, 0, 0], unit([0, 0.78, 0.62]), lean];
    block(m, 0x55585c, [x, 0.34, 0.80], [w, h, 0.008], 0.003, plate);
    m.material = stuff.rubber;
    const rows = Math.round(h / 0.018);
    for (let i = 0; i < rows; i++) block(m, 0x111214, add(add([x, 0.34, 0.80], plate[1], (i - (rows - 1) / 2) * 0.018), lean, 0.0045), [w * 0.78, 0.007, 0.004], 0.0016, plate, 1);
    m.material = stuff.satin;
  }
  for (const x of [0.38, -0.38]) {
    m.material = stuff.carpet;
    block(m, 0x43454a, [x, 0.212, 0.40], [0.40, 0.014, 0.50], 0.006, undefined, 2);
    m.material = stuff.hide;
    sweep(m, rust, [...around([x, 0.212, 0.40], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.20, 0.25], 0.004, 48)], () => oval(0.005, 0.005, 6), [0, 1, 0]);
  }
  // A plate of ribbed metal for the passenger's feet.
  m.material = stuff.satin;
  const rest: [XYZ, XYZ, XYZ] = [[1, 0, 0], unit([0, 0.72, 0.69]), unit([0, 0.69, -0.72])];
  block(m, 0x6b6e72, [-0.38, 0.33, 0.80], [0.34, 0.20, 0.006], 0.0025, rest);
  m.material = stuff.rubber;
  for (let i = 0; i < 7; i++) block(m, 0x111214, add(add([-0.38, 0.33, 0.80], rest[1], (i - 3) * 0.026), rest[2], 0.004), [0.30, 0.007, 0.004], 0.0016, rest, 1);
}

/** What shows of the car over the dash: a low bonnet between two tall wings. */
function prow(m: Mesh) {
  const nose = 2.26, scuttle = 1.09;
  const crown = through([scuttle, 0.826], [1.3, 0.800], [1.6, 0.748], [1.9, 0.672], [2.12, 0.585], [nose, 0.50]);
  const wing = through([0.84, 0.0], [1.0, 0.052], [1.2, 0.140], [1.45, 0.226], [1.7, 0.252], [1.95, 0.196], [2.12, 0.080], [nose, 0.0]);
  const half = through([1.0, 0.885], [1.3, 0.90], [1.65, 0.885], [1.9, 0.835], [2.1, 0.75], [nose, 0.64]);
  const at = (t: number, z: number): XYZ => {
    const a = Math.abs(t);
    return [t * half(z), crown(z) + wing(z) * bell(a, 0.77, 0.25) - 0.26 * ease(0.78, 1.10, a) ** 2, z - 0.30 * ease(1.7, nose, z) * (t * t) * 0.8];
  };
  m.material = stuff.paint;
  const ts = [...span(-1, -0.58, 12), ...span(-0.55, 0.55, 12), ...span(0.58, 1, 12)];
  skin(m, silver, [0.84, 0.92, 1.0, ...span(scuttle, nose, 34)].map(z => ts.map(t => at(t, z))), false);
  // Shut lines down either side of the bonnet and across its foot.
  m.material = stuff.rubber;
  for (const s of [-1, 1]) sweep(m, 0x040505, span(1.04, 2.12, 44).map(z => add(at(s * (0.560 - 0.05 * ease(1.5, 2.12, z)), z), [0, 0.0004, 0])), () => oval(0.0021, 0.0008, 6));
  // Lamps on the wings show as two low domes.
  for (const s of [-1, 1]) {
    m.material = stuff.gloss;
    const p = at(s * 0.80, 1.86);
    lathe(m, 0x11161a, add(p, [0, -0.012, 0.01]), unit([0, 0.86, 0.5]), [[0.098, 0.0], [0.094, 0.014], [0.07, 0.024], [0.0001, 0.030]], 28);
    m.material = stuff.satin;
    lathe(m, 0x6c7176, add(p, [0, -0.012, 0.01]), unit([0, 0.86, 0.5]), [[0.106, 0.0], [0.106, 0.007], [0.100, 0.011], [0.096, 0.008]], 28);
  }
  m.material = stuff.shell;
  skin(m, 0x0b0c0d, [[1.03, 0.838], [1.06, 0.822], [1.10, 0.822]].map(([z, y]) => span(-0.86, 0.86, 16).map((x): XYZ => [x, y! - 0.02 * (x / 0.8) ** 2, z! - 0.05 * (x / 0.8) ** 2])), false);
}

/** Turns about its own hub: x to the left, y up in its plane, z away from the driver. */
export function steering(m: Mesh) {
  const r = wheel.radius - 0.014;
  const rim = (a: number, t: number, lift = 0): XYZ => {
    // Thicker where the thumbs rest, a little flat on the side toward the driver.
    const grip = 1 + 0.10 * (bell(Math.abs(a - Math.PI / 2), 1.05, 0.20)), w = (0.0138 * grip + lift), d = 0.0165 * grip + lift;
    const q = r + w * Math.cos(t);
    return [q * Math.cos(a), q * Math.sin(a), d * power(Math.sin(t), 0.9)];
  };
  const arc = (from: number, to: number, count: number, color: number, material: number, lift = 0) => {
    m.material = material;
    skin(m, color, span(from, to, count).map(a => span(0, turn, 16).map(t => rim(a, t, lift))), false);
  };
  const top = Math.PI / 2, band = 0.062;
  arc(top + band, top + 1.72, 26, 0x2a2a2d, stuff.hide);
  arc(top - 1.72, top - band, 26, 0x2a2a2d, stuff.hide);
  arc(top + 1.72, top + turn - 1.72, 40, 0x1c1c1f, stuff.suede, 0.0004);
  arc(top - band, top + band, 6, 0xc9502a, stuff.suede, 0.0006);
  for (const a of [top + 1.72, top - 1.72]) arc(a - 0.018, a + 0.018, 3, 0x6b6d70, stuff.satin, 0.0011);
  // The join runs round the inside, laced in a zigzag.
  m.material = stuff.thread;
  for (const way of [-1, 1]) stitches(m, span(0, turn, 180).map(a => rim(a, Math.PI + way * 0.16, 0.0003)), k => [-Math.cos(k * turn), -Math.sin(k * turn), way * 0.3], seam, 0.0062);

  // Three slim spokes of drilled metal.
  const spoke = (a: number, w0: number, w1: number) => {
    const c = Math.cos(a), s = Math.sin(a), place = (q: number, side: number, z: number): XYZ => [q * c - side * s, q * s + side * c, z];
    m.material = stuff.satin;
    skin(m, 0x85888c, span(0, 1, 14).map(k => {
      const q = 0.040 + (r - 0.046) * k, w = w0 + (w1 - w0) * ease(0, 0.8, k) + 0.010 * ease(0.86, 1, k) + 0.010 * ease(0.2, 0, k), z = 0.021 * (1 - ease(0, 0.85, k)) ** 1.2 - 0.002;
      return [[-w, z + 0.0035], [-w, z + 0.001], [-w + 0.0016, z - 0.0008], [0, z - 0.0016], [w - 0.0016, z - 0.0008], [w, z + 0.001], [w, z + 0.0035], [0, z + 0.006]].map(([side, h]) => place(q, side!, h!));
    }));
    m.material = stuff.rubber;
    for (const q of [0.098, 0.115, 0.132]) {
      if (w0 > 0.015) continue;
      const k = (q - 0.040) / (r - 0.046), z = 0.021 * (1 - ease(0, 0.85, k)) ** 1.2 - 0.0044;
      lathe(m, 0x060607, place(q, 0, z), [0, 0, -1], [[0.0052, -0.004], [0.0050, 0.0001], [0.0001, 0.0001]], 20);
    }
  };
  spoke(-Math.PI / 2, 0.0115, 0.0095);
  for (const a of [-0.10, Math.PI + 0.10]) spoke(a, 0.019, 0.0145);

  // The pads on the side spokes: two keys and a roller each.
  for (const s of [-1, 1]) {
    m.material = stuff.gloss;
    block(m, 0x0d0e10, [s * 0.088, -0.006, 0.0005], [0.052, 0.040, 0.012], 0.0045, undefined, 3);
    for (const [x, y] of [[-0.013, 0.010], [0.013, 0.010], [-0.013, -0.010]] as const) {
      m.material = stuff.shell;
      block(m, 0x1b1c1f, [s * 0.088 + s * x, -0.006 + y, -0.0062], [0.020, 0.0145, 0.004], 0.0014, undefined, 2);
      // Plus and minus, track, and a bar for the lane ahead.
      m.material = stuff.lamp;
      m.intensity = 0.34;
      const stroke = (dx: number, dy: number, w: number, h: number) => block(m, 0xe8eef2, [s * 0.088 + s * x + dx, -0.006 + y + dy, -0.0084], [w, h, 0.0004], 0.0002, undefined, 1);
      if (y > 0) {
        stroke(0, 0, 0.0060, 0.0010);
        if (x > 0) stroke(0, 0, 0.0010, 0.0060);
      } else for (const dx of [-0.0024, 0, 0.0024]) stroke(dx, 0, 0.0010, s > 0 ? 0.0050 - 0.5 * Math.abs(dx) : 0.0022 + dx * 0.6);
      m.intensity = 1;
    }
    m.material = stuff.satin;
    rod(m, [s * 0.1045, -0.016, -0.0062], [s * 0.0975, -0.016, -0.0062], 0.0062, 0x8b8d90, 0.0062, 16);
    // A paddle behind each.
    m.material = stuff.satin;
    const blade: [XYZ, XYZ, XYZ] = [unit([1, 0, -0.10 * s]), unit([-0.10 * s, 0, -1]), [0, 1, 0]], middle: XYZ = [s * 0.113, 0.020, 0.029];
    pad(m, 0x5d6064, middle, blade, [0.026, 0.046], 0.0026);
    block(m, 0x2c2e31, add(middle, blade[1], -0.007), [0.034, 0.012, 0.030], 0.003, blade);
    // A mark cut through the metal: up on the right, down on the left.
    m.material = stuff.rubber;
    block(m, 0x08090a, add(add(middle, blade[1], 0.0026), blade[2], 0.030), [0.011, 0.0009, 0.0022], 0.0003, blade, 1);
    if (s < 0) block(m, 0x08090a, add(add(middle, blade[1], 0.0026), blade[2], 0.030), [0.0022, 0.0009, 0.011], 0.0003, blade, 1);
  }
  // The boss: a round of hide with a plain metal button, and no name on it.
  m.material = stuff.suede;
  lathe(m, 0x2b2b2e, [0, 0, 0.012], [0, 0, -1], [[0.040, -0.030], [0.0505, -0.016], [0.0535, -0.002], [0.0525, 0.006], [0.0485, 0.0115], [0.040, 0.0150], [0.0305, 0.0166], [0.0245, 0.0168]], 48);
  m.material = stuff.satin;
  lathe(m, 0x8f8b85, [0, 0, 0.012], [0, 0, -1], [[0.0246, 0.0160], [0.0246, 0.0178], [0.0236, 0.0188], [0.0206, 0.0186], [0.0200, 0.0176]], 40);
  m.material = stuff.carbon;
  lathe(m, 0x25272b, [0, 0, 0.012], [0, 0, -1], [[0.0200, 0.0172], [0.012, 0.0184], [0.0001, 0.0188]], 32);
  m.material = stuff.gloss;
  block(m, 0xc4471a, [0, 0, -0.0073], [0.003, 0.022, 0.001], 0.0004, undefined, 1);
  stitches(m, span(0, turn, 60).map((a): XYZ => [0.0440 * Math.cos(a), 0.0440 * Math.sin(a), -0.0014]), () => [0, 0, -1], seam, 0.0062);
  // A dial for the drive modes hangs under the right spoke.
  const mode: XYZ = [-0.045, -0.062, 0.002];
  m.material = stuff.satin;
  rod(m, [-0.026, -0.036, 0.012], mode, 0.008, 0x2a2c2f, 0.008, 12);
  knob(m, add(mode, [0, 0, 0.003]), [0, 0, -1], 0.0145, 0.014, 0x2c2e31, 24);
  m.material = stuff.lamp;
  m.intensity = 0.5;
  block(m, 0xe8eef2, add(mode, [0, 0.0108, -0.0112]), [0.0014, 0.0046, 0.0006], 0.0002, undefined, 1);
  m.intensity = 1;
  m.material = stuff.gloss;
  lathe(m, 0xa81f12, add(mode, [0, 0, -0.0112]), [0, 0, -1], [[0.0062, 0], [0.0060, 0.0012], [0.0001, 0.0018]], 20);
}

/** A charm for the road, on a cord under the mirror. It hangs from its own origin and swings. */
export const charm = { at: [0.012, 1.139, 0.462] as XYZ };
export function hanging(m: Mesh) {
  m.material = stuff.thread;
  for (const s of [-1, 1]) sweep(m, 0xd9c7a0, curve([[0, 0.006, 0], [s * 0.0022, -0.014, 0], [0, -0.030, 0]], 8), () => oval(0.0008, 0.0008, 5), [0, 0, 1]);
  lathe(m, 0xd9c7a0, [0, -0.031, 0], [0, 1, 0], [[0.0001, -0.003], [0.0030, -0.001], [0.0030, 0.002], [0.0001, 0.004]], 10);
  // A little brocade bag, gathered at the neck.
  m.material = stuff.suede;
  skin(m, 0x5c2420, ([[-0.033, 0.0070, 0.0022], [-0.036, 0.0080, 0.0030], [-0.0385, 0.0068, 0.0026], [-0.042, 0.0108, 0.0038], [-0.048, 0.0130, 0.0050], [-0.060, 0.0134, 0.0054], [-0.070, 0.0132, 0.0046], [-0.0735, 0.0120, 0.0020], [-0.0738, 0.0110, 0.0002]] as const).map(([y, w, d]) => oval(w, d, 20, 0.7).map(([x, z]): XYZ => [x, y, z])));
  m.material = stuff.satin;
  for (const s of [-1, 1]) block(m, 0xa08243, [0, -0.057, s * 0.0052], [0.0085, 0.019, 0.0008], 0.0004, undefined, 1);
  // Two tails of cord and a bell.
  m.material = stuff.thread;
  for (const s of [-1, 1]) sweep(m, 0xd9c7a0, curve([[s * 0.002, -0.0385, -0.0035], [s * 0.005, -0.050, -0.0062], [s * 0.0045, -0.066, -0.0060]], 6), () => oval(0.0006, 0.0006, 5), [0, 0, 1]);
  m.material = stuff.satin;
  lathe(m, 0xa98a4a, [0.0035, -0.080, 0], [0, 1, 0], [[0.0001, -0.0058], [0.0040, -0.0042], [0.0058, 0], [0.0040, 0.0042], [0.0012, 0.0062]], 16);
}

/** The column and its two stalks stay put while the wheel turns. */
function column(m: Mesh) {
  const { at, facing } = wheel, along = (k: number): XYZ => add(at, facing, -k), up: XYZ = [0, Math.cos(tilt), Math.sin(tilt)];
  m.material = stuff.shell;
  sweep(m, 0x121316, [0.034, 0.045, 0.075, 0.12, 0.19, 0.27].map(k => add(along(k), up, -0.008)), k => oval(0.034 + 0.030 * ease(0, 0.35, k), 0.036 + 0.022 * ease(0, 0.4, k), 24, 0.8), up);
  for (const s of [-1, 1]) {
    const root = add(along(0.062), [s * 0.045, 0.01, 0]), tip: XYZ = add(root, [s * 0.115, 0.028, -0.012]);
    m.material = stuff.shell;
    sweep(m, 0x15161a, curve([root, add(root, [s * 0.05, 0.008, -0.003]), tip], 10), k => oval(0.0055 + 0.004 * ease(0.55, 0.8, k), 0.0045 + 0.0015 * ease(0.55, 0.8, k), 12, 0.8));
    m.material = stuff.satin;
    lathe(m, 0x8b8d90, tip, [s, 0.24, -0.1], [[0.0092, -0.002], [0.0092, 0.004], [0.007, 0.0062], [0.0001, 0.0068]], 18);
  }
}

/** The openings light comes in by: the middle of each, and how far it reaches along and up. */
export const openings = [
  { at: [0, 1.02, 0.76], along: [1, 0, 0], up: [0, 0.6, -0.8], half: [0.62, 0.24] },
  { at: [0.64, 1.02, 0.19], along: [0, 0, 1], up: [-0.4, 0.9165, 0], half: [0.54, 0.18] },
  { at: [-0.64, 1.02, 0.19], along: [0, 0, 1], up: [0.4, 0.9165, 0], half: [0.54, 0.18] },
  { at: [0, 1.02, -1.1], along: [1, 0, 0], up: [0, 0.42, 0.9075], half: [0.40, 0.32] },
] as const;

/** One corner of a pane: where it is, and where that lies on the glass in metres, with the way both run. */
type Glazed = { p: XYZ; at: readonly [u: number, v: number]; right: XYZ; up: XYZ };
/** The panes rain lands on: the screen, then both doors, then the back. Each is a sheet of corners in rows. */
export const panes: readonly Glazed[][][] = (() => {
  const lay = (rows: XYZ[][]) => {
    const middle = Math.floor(rows[0]!.length / 2), high = [0];
    for (let j = 1; j < rows.length; j++) high.push(high[j - 1]! + Math.hypot(...rows[j]![middle]!.map((v, i) => v - rows[j - 1]![middle]![i]!)));
    return rows.map((row, j) => row.map((p, i): Glazed => {
      const a = row[Math.max(0, i - 1)]!, b = row[Math.min(row.length - 1, i + 1)]!, c = rows[Math.max(0, j - 1)]![i]!, d = rows[Math.min(rows.length - 1, j + 1)]![i]!;
      const right = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), m = row[middle]!;
      return { p, at: [(i < middle ? -1 : 1) * Math.hypot(p[0] - m[0], p[1] - m[1], p[2] - m[2]), high[j]!], right, up: unit([d[0] - c[0], d[1] - c[1], d[2] - c[2]]) };
    }));
  };
  const windscreen = span(0, 17, 12).map(i => {
    const [x, y, z] = rail[Math.round(i)]!;
    return span(-1, 1, 16).map((t): XYZ => [-t * (x + 0.01), y + 0.012 + 0.018 * (1 - t * t), z + (0.085 + 0.02 * (i / 17)) * (1 - t * t)]);
  });
  const door = (s: number) => span(0, 1, 8).map(k => span(0.66, -0.34, 14).map((z): XYZ => {
    const top = rail.reduce((a, b) => (Math.abs(b[2] - z) < Math.abs(a[2] - z) ? b : a)), a = s > 0 ? z : 0.32 - z;
    const edge = s > 0 ? top : rail.reduce((p, q) => (Math.abs(q[2] - a) < Math.abs(p[2] - a) ? q : p));
    return [s * (0.738 + (edge[0] + 0.01 - 0.738) * k), 0.855 + (edge[1] - 0.855) * k, a];
  }));
  const back = span(0, 1, 8).map(k => span(-1, 1, 12).map((t): XYZ => [-t * (0.36 + 0.10 * k), 0.845 + 0.33 * k, -1.50 + 0.66 * k - 0.05 * (1 - t * t)]));
  return [windscreen, door(1), door(-1), back].map(lay);
})();

/** Each part adds itself to the mesh in turn, so a page can build it a little at a time. */
export const parts: readonly ((m: Mesh) => void)[] = [dash, binnacle, middle, tunnel, frame, mirrors, doors, m => chair(m, -0.36), m => chair(m, 0.36), rear, prow, column];
