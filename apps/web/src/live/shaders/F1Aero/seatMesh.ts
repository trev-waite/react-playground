import { station, type Surface } from "./bodywork";
import { black, bright, cast, graphite, titanium, weave } from "./materials";
import { clamp, cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import type { Mesher } from "./mesher";

type Tools = Pick<Mesher, "grid" | "ellipsoid" | "tube">;

// The bucket's middle from under the knees to the shoulders: x, height and
// half-width, then how far its rolled sides stand forward and up from there.
const bucket = [
  [-2.22, 0.33, 0.185, 0, 0.05],
  [-2.09, 0.262, 0.2, 0, 0.1],
  [-1.955, 0.212, 0.206, -0.01, 0.17],
  [-1.86, 0.224, 0.208, -0.035, 0.2],
  [-1.8, 0.32, 0.208, -0.065, 0.17],
  [-1.742, 0.45, 0.208, -0.08, 0.1],
  [-1.69, 0.575, 0.198, -0.05, 0.03],
];

/** The seat's inner face: `u` runs from the knees to the shoulders, `v` across, and `off` stands clear of it. */
function face(u: number, v: number, off = 0): V {
  const [x, y, half, ahead, up] = station(bucket, u) as [number, number, number, number, number];
  const before = station(bucket, Math.max(0, u - 0.01)),
    after = station(bucket, Math.min(1, u + 0.01));
  const run = Math.hypot(after[0]! - before[0]!, after[1]! - before[1]!);
  const turn = (pi / 2) * (2 * v - 1);
  const side = 1 - Math.cos(turn) ** 0.75,
    wide = Math.sign(turn) * Math.abs(Math.sin(turn)) ** 0.8;
  return [
    x + ahead * side - (off * (after[1]! - before[1]!)) / run,
    y + up * side + (off * (after[0]! - before[0]!)) / run,
    wide * (half - Math.max(0, off) * side),
  ];
}

/** The driver's seat, a one-piece carbon bucket, with the six-point harness the rules ask for lying in it. */
export function seat({ grid, ellipsoid, tube }: Tools) {
  const skin = 0.006;
  grid(weave, 44, 40, (u, v) => face(u, v));
  grid(weave, 44, 40, (u, v) => {
    const [x, y, z] = face(u, v, -skin);
    return [x, y, z + Math.sign(z) * skin * Math.abs(2 * v - 1) ** 3];
  });
  // A rolled bead closes the two skins all the way round.
  const edge = (t: number) => {
    const at = 4 * (((t % 1) + 1) % 1),
      k = Math.floor(at),
      f = at - k;
    const [u, v] = [[0, f], [f, 1], [1, 1 - f], [1 - f, 0]][k] as [number, number];
    return face(u, v, -skin / 2);
  };
  grid(
    graphite,
    160,
    8,
    (u, v) => {
      const p = edge(u);
      const along = unit(minus(edge(u + 0.002), edge(u - 0.002)));
      const a = unit(cross(along, Math.abs(along[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])),
        b = cross(along, a);
      return p.map((n, i) => n + 0.0065 * (Math.cos(tau * v) * a[i]! + Math.sin(tau * v) * b[i]!)) as V;
    },
    true,
  );
  // Each strap follows the seat from station to station, given as u and z.
  const across = (u: number, z: number) => {
    const reach = clamp(z / station(bucket, u)[2]!, -1, 1);
    return 0.5 + Math.sign(z) * (Math.asin(Math.abs(reach) ** 1.25) / pi);
  };
  const buckle = 0.5;
  for (const s of [-1, 1])
    for (const [path, half] of [
      [[[1, 0.075], [0.9, 0.07], [0.7, 0.055], [buckle + 0.02, 0.016]], 0.022],
      [[[0.4, 0.19], [0.44, 0.13], [0.48, 0.07], [buckle, 0.022]], 0.022],
      [[[0.27, 0.035], [0.36, 0.03], [buckle - 0.02, 0.01]], 0.016],
    ] as [number[][], number][]) {
      const middle = (t: number) => {
        const [u, z] = station(path, t) as [number, number];
        // Its outer end passes into a slot in the seat, or over its top.
        return face(u, across(u, s * z), 0.011 * smooth(t / 0.12) - 0.004);
      };
      grid(graphite, 24, 4, (t, v) => {
        const p = middle(t);
        const along = unit(minus(middle(Math.min(1, t + 0.02)), middle(Math.max(0, t - 0.02))));
        const [u, z] = station(path, t) as [number, number];
        const out = unit(minus(face(u, across(u, s * z), 0.02), face(u, across(u, s * z))));
        const wide = unit(cross(along, out)),
          w = half * (2 * v - 1);
        return p.map((n, i) => n + w * wide[i]! + 0.002 * (1 - (2 * v - 1) ** 2) * out[i]!) as V;
      });
      const [u, z] = station(path, 0.72) as [number, number];
      const a = face(u, across(u, s * (z - half * 0.9)), 0.011),
        b = face(u, across(u, s * (z + half * 0.9)), 0.011);
      if (half > 0.02) tube(bright, a, b, 0.004, 0.004, 8);
    }
  const middle = face(buckle, 0.5, 0.012);
  ellipsoid(cast, middle, 0.03, 0.01, 0.03);
  ellipsoid(titanium, [middle[0] - 0.002, middle[1] + 0.008, 0], 0.014, 0.005, 0.014);
}

// One arm of the headrest, from its tip inside the cockpit's rim to its middle
// behind the driver: inner and outer edge in plan, then bottom and top.
const arm = [
  [-2.17, 0.19, -2.17, 0.197, 0.596, 0.604],
  [-2.08, 0.174, -2.08, 0.206, 0.578, 0.62],
  [-1.99, 0.16, -1.99, 0.22, 0.565, 0.65],
  [-1.91, 0.15, -1.91, 0.23, 0.56, 0.682],
  [-1.82, 0.143, -1.82, 0.235, 0.555, 0.705],
  [-1.71, 0.14, -1.7, 0.235, 0.55, 0.717],
  [-1.62, 0.128, -1.595, 0.221, 0.55, 0.732],
  [-1.56, 0.092, -1.527, 0.174, 0.55, 0.747],
  [-1.54, 0.046, -1.497, 0.09, 0.55, 0.756],
];
const collar = [
  ...arm.map(([a, b, c, d, low, top]) => [a, -b!, c, -d!, low, top]),
  [-1.535, 0, -1.49, 0, 0.55, 0.758],
  ...arm.toReversed(),
] as number[][];

/** The padded headrest that wraps the driver's helmet, set into the top of the cockpit's opening. */
export function headrest({ grid, ellipsoid }: Tools) {
  const round = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;
  const pad = (u: number, v: number, lift = 0): V => {
    const [ax, az, bx, bz, low, top] = station(collar, u) as [number, number, number, number, number, number];
    const c = round(Math.cos(tau * v), 0.42),
      h = round(Math.sin(tau * v), 0.5);
    // The upper edges draw in, more on the outer face than beside the helmet.
    const out = (1 + c) / 2 - (h > 0 ? 0.16 * h * h * smooth((1 + c) / 2) : 0);
    const thick = Math.hypot(bx - ax, bz - az);
    const spread = out + (lift * c) / thick;
    return [mix(ax, bx, spread), mix(low, top, (1 + h) / 2) + lift * h, mix(az, bz, spread)];
  };
  grid(black, 112, 40, pad, true);
  for (const end of [0, 1])
    grid(
      black,
      1,
      40,
      (u, v) => {
        const p = pad(end, v),
          c = pad(end, 0),
          d = pad(end, 0.5);
        return [p[0], mix(0.6, p[1], u), mix((c[2] + d[2]) / 2, p[2], u)];
      },
      true,
    );
  for (const s of [-1, 1]) {
    // The dished cover over each fixing, on the inner face beside the helmet.
    const [x, y, z] = pad(s < 0 ? 0.28 : 0.72, 0.5);
    ellipsoid(graphite, [x, y + 0.01, z - s * 0.001], 0.027, 0.013, 0.003);
  }
  // The survival cell's rear wall closes the space behind the helmet, on one central bolt.
  const rise = [
    [-1.692, 0.572],
    [-1.64, 0.61],
    [-1.595, 0.655],
    [-1.556, 0.7],
    [-1.54, 0.74],
  ];
  const wall: Surface = (u, v) => {
    const [x, y] = station(rise, u) as [number, number];
    const t = 2 * v - 1;
    return [x, y - 0.03 * t * t * u, t * mix(0.215, 0.17, u)];
  };
  grid(weave, 16, 24, wall);
  const [x, y] = wall(0.7, 0.5);
  ellipsoid(bright, [x - 0.002, y + 0.002, 0], 0.006, 0.008, 0.009);
}
