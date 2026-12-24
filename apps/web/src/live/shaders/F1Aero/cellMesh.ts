import { cellStations, cellWidth, haloRail, haloTop, sectionAtX, station } from "./bodywork";
import { chassisMounts, engineFront } from "./drivetrain";
import { black, bright, cast, satin, steel, titanium, weave } from "./materials";
import { cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import { rackHeight, rackX } from "./suspension";
import { type UnitMesher, X, Y } from "./unitTools";

/** The survival cell, and all that bolts to it: pedals, steering, seat, halo, roll hoop and crash structures. */
export function* cell(kit: UnitMesher) {
  const { grid, tube, fairing, ellipsoid, finish, block, drum, hose, pin } = kit;
  // The survival cell: carbon skins over an aluminium honeycomb core.
  const wall = (x: number, inset: number, t: number, s: number): V => {
    const [, top, base, width] = sectionAtX(cellStations, x);
    const open = 0.185 * smooth((x + 2.37) / 0.14) * smooth((-1.56 - x) / 0.1);
    const half = width - inset;
    const angle = pi * (t - 0.5) - Math.asin((open / half) ** (1 / 0.72)) * smooth(2 * t - 1);
    const h = Math.sin(angle),
      mid = mix(base, top, 0.59);
    return [
      x,
      mid + (h < 0 ? mid - base - inset : top - inset - mid) * Math.sign(h) * Math.abs(h) ** 0.78,
      s * half * Math.max(0, Math.cos(angle)) ** 0.72,
    ];
  };
  const bow = -3.615,
    stern = engineFront;
  for (const s of [-1, 1]) {
    yield;
    grid(weave, 72, 36, (u, v) => wall(mix(bow, stern, u), 0.007, v, s));
    yield;
    grid(satin, 72, 36, (u, v) => wall(mix(bow, stern, u), 0.028, v, s));
    for (const [m, a, b] of [
      [weave, 0.007, 0.01],
      [cast, 0.01, 0.025],
      [weave, 0.025, 0.028],
    ] as const)
      for (const end of [0, 1]) grid(m, 72, 1, (u, v) => wall(mix(bow, stern, u), mix(a, b, v), end, s));
  }
  finish("cell", true);
  yield;
  // Ring frames sit under each load path: suspension legs, dash, seat back, engine.
  const frame = (m: number, x: number, depth: number, thick: number, solid = false) => {
    for (const s of [-1, 1]) {
      const at = (t: number, inner: number, dx: number): V => {
        const p = wall(x, 0.0285, t, s);
        if (!inner) return [x + dx, p[1], p[2]];
        if (solid) return [x + dx, mix(p[1], sectionAtX(cellStations, x)[1] * 0.62, inner), p[2] * (1 - inner)];
        const q = wall(x, 0.0285 + depth, t, s);
        return [x + dx, q[1], q[2]];
      };
      for (const side of [-1, 1]) grid(m, 1, 40, (u, v) => at(v, u, (side * thick) / 2));
      if (!solid) grid(m, 1, 40, (u, v) => at(v, 1, (u - 0.5) * thick));
    }
  };
  frame(cast, bow + 0.01, 0, 0.018, true);
  for (const x of [-3.47, -3.1, -2.82]) frame(cast, x, 0.024, 0.016);
  // Twin master cylinders reach forward from the pedals through the bulkhead.
  for (const s of [-1, 1]) {
    yield;
    drum(bright, [-3.695, 0.352, s * 0.034], X, 0.085, 0.0145);
    drum(cast, [-3.622, 0.352, s * 0.034], X, 0.012, 0.022);
    drum(black, [-3.672, 0.383, s * 0.034], Y, 0.036, 0.0135);
    tube(bright, [-3.61, 0.352, s * 0.034], [-3.235, 0.375, s * 0.03], 0.0055);
    hose(
      black,
      [
        [-3.692, 0.338, s * 0.034],
        [-3.685, 0.318, s * 0.062],
        [-3.64, 0.305, s * 0.076],
        [-3.55, 0.292, s * 0.083],
        [-3.47, 0.283, s * 0.09],
      ],
      0.0035,
    );
    // Throttle on the right, brake on the left. Both pivot at the floor.
    const pedal: V = [-3.21, 0.288, s * 0.052];
    drum(steel, pedal, [0, 0, 1], 0.03, 0.009);
    tube(cast, pedal, [-3.25, 0.43, s * 0.05], 0.009, 0.007, 12, 0.6);
    block(black, [-3.246, 0.432, s * 0.05], 0.009, 0.074, 0.056, 0);
    tube(steel, [-3.61, 0.236, s * 0.06], [-3.64, 0.236, s * 0.06], 0.007);
    tube(steel, [-3.61, 0.398, s * 0.066], [-3.64, 0.398, s * 0.066], 0.007);
  }
  // Rack, pinion and jointed column.
  const rack: V = [rackX, rackHeight, 0];
  tube(cast, [rackX, rackHeight, -0.07], [rackX, rackHeight, 0.07], 0.017, 0.017, 20);
  for (const s of [-1, 1]) {
    drum(bright, [rackX, rackHeight, s * 0.066], [0, 0, s], 0.007, 0.021);
    for (let i = 0; i < 5; i++)
      drum(black, [rackX, rackHeight, s * (0.075 + i * 0.005)], [0, 0, s], 0.0035, 0.0165 - 0.001 * i);
    drum(steel, [rackX, rackHeight, s * 0.1], [0, 0, s], 0.012, 0.009);
  }
  drum(cast, [rack[0] + 0.012, rack[1] + 0.026, 0], [1, 0.16, 0], 0.052, 0.022);
  const joints: V[] = [
    [rackX + 0.06, 0.352, 0],
    [-2.87, 0.424, 0],
    [-2.36, 0.46, 0],
  ];
  for (let i = 0; i < 2; i++) tube(steel, joints[i]!, joints[i + 1]!, 0.0115, 0.0115, 18);
  for (const p of joints) {
    ellipsoid(bright, p, 0.017, 0.014, 0.014);
    drum(cast, [p[0] + 0.018, p[1] + 0.002, 0], [1, 0.08, 0], 0.02, 0.0165);
  }
  finish("cell");
  // Seat shell, moulded to the driver.
  const back = [
    [-2.22, 0.33, 0.19],
    [-2.09, 0.262, 0.2],
    [-1.955, 0.212, 0.205],
    [-1.86, 0.224, 0.205],
    [-1.79, 0.32, 0.205],
    [-1.72, 0.45, 0.21],
    [-1.665, 0.575, 0.2],
  ];
  for (const thick of [0, 0.006])
    grid(weave, 40, 28, (u, v) => {
      const [x, y, half] = station(back, u) as V;
      const t = 2 * v - 1,
        rise = 0.13 * Math.abs(t) ** 3.4 * Math.sin(pi * mix(0.16, 0.8, u));
      return [x + thick * u - rise * 0.55 * u, y + rise - thick * (1 - u), t * half];
    });
  finish("seat");
  yield;
  frame(satin, -2.37, 0.05, 0.02);
  frame(satin, -1.64, 0.036, 0.022);
  // The last frame is open: the oil tank and the motor-generator sit in its recess.
  frame(satin, stern - 0.012, 0.046, 0.024);
  // Six studs carry the engine as a stressed member.
  for (const s of [-1, 1])
    for (const [y, z] of chassisMounts) {
      const root = Math.min(z, 0.25);
      tube(cast, [stern - 0.1, mix(y, 0.27, 0.18), s * root], [stern - 0.004, y, s * z], 0.026, 0.017, 18);
      drum(cast, [stern - 0.006, y, s * z], X, 0.007, 0.021);
      drum(steel, [stern - 0.02, y, s * z], X, 0.06, 0.0065);
    }
  yield;
  // Titanium halo and roll hoop. The painted fairings lift away from them.
  const bent = (m: number, path: number[][], r: number, s: number) =>
    grid(
      m,
      path.length * 7,
      18,
      (u, v) => {
        const p = station(path, u) as V;
        const t = unit(minus(station(path, Math.min(1, u + 0.002)) as V, station(path, Math.max(0, u - 0.002)) as V));
        const a = unit(cross(t, Math.abs(t[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])),
          b = cross(a, t);
        const c = r * Math.cos(tau * v),
          d = r * Math.sin(tau * v);
        return [p[0] + c * a[0] + d * b[0], p[1] + c * a[1] + d * b[1], s * (p[2] + c * a[2] + d * b[2])];
      },
      true,
    );
  for (const s of [-1, 1]) {
    yield;
    bent(titanium, haloRail.slice(2), 0.0185, s);
    tube(titanium, [-1.42, 0.79, s * 0.213], [-1.372, 0.63, s * 0.216], 0.019, 0.022, 20);
    drum(cast, [-1.372, 0.622, s * 0.216], Y, 0.018, 0.027);
    bent(
      titanium,
      [
        [-1.42, 0.655, 0.186],
        [-1.44, 0.7, 0.104],
        [-1.452, 0.76, 0.074],
        [-1.452, 0.81, 0.092],
        [-1.45, 0.87, 0.108],
        [-1.45, 0.925, 0.075],
        [-1.45, 0.948, 0],
      ],
      0.012,
      s,
    );
    tube(titanium, [-1.45, 0.88, s * 0.105], [-1.19, 0.64, s * 0.15], 0.013, 0.015, 16);
    drum(cast, [-1.42, 0.65, s * 0.188], Y, 0.016, 0.034);
    drum(cast, [-1.18, 0.638, s * 0.151], Y, 0.014, 0.028);
    // Side impact tubes, crushed end outboard.
    for (const [x, y, r, end] of [
      [-1.975, 0.452, 0.05, 0.6],
      [-1.99, 0.1, 0.04, 0.56],
    ] as const) {
      const root = cellWidth(x) - 0.012;
      tube(weave, [x, y, s * root], [x + 0.03, y, s * end], r, r * 0.66, 28, 0.74);
      tube(satin, [x + 0.03, y, s * end], [x + 0.03, y, s * (end + 0.002)], r * 0.66, 0.001, 28, 0.74);
      drum(cast, [x, y, s * (root + 0.004)], [0, 0, s], 0.01, r * 1.22, r * 0.9, 28);
      for (let i = 0; i < 6; i++) {
        const a = (tau * i) / 6;
        pin([x + r * 1.1 * Math.cos(a), y + r * 1.1 * Math.sin(a), s * (root + 0.01)], [0, 0, s], 0.004);
      }
    }
  }
  tube(titanium, haloTop, [-2.497, 0.664, 0], 0.017, 0.026, 20, 0.6);
  drum(cast, [-2.5, 0.66, 0], Y, 0.014, 0.036);
  // Crush structures bolt to the front bulkhead and the gearbox. The rear one
  // ends 750 mm behind the final drive, where the rules put it.
  fairing(
    weave,
    [
      [-4.4, 0.172, 0, 0.026, 0.044],
      [-4.29, 0.189, 0, 0.041, 0.075],
      [-4.07, 0.248, 0, 0.066, 0.088],
      [-3.85, 0.292, 0, 0.081, 0.093],
      [-3.65, 0.342, 0, 0.097, 0.098],
    ],
    1,
    0.62,
    satin,
  );
  fairing(
    weave,
    [
      [0.112, 0.286, 0, 0.11, 0.112],
      [0.305, 0.299, 0, 0.08, 0.083],
      [0.5, 0.3, 0, 0.0725, 0.067],
      [0.73, 0.3, 0, 0.0725, 0.056],
    ],
    1,
    0.6,
    satin,
  );
  finish("frame");
  yield;
}
