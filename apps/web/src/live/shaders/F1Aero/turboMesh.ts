import { bankPoint, crankX, shaftY, tailpipeY } from "./drivetrain";
import { black, bright, bronze, cast, steel } from "./materials";
import { clamp, cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import { type UnitMesher, X, Y } from "./unitTools";

/** Where each wheel's volute lies along the shaft. */
const coldX = -0.584,
  hotX = -0.462;
/** Radius of each volute's inner edge, where the wheel's air crosses it. */
const coldRing = 0.063,
  hotRing = 0.057;
/** Radius of a volute's tube where its pipe joins. */
const coldThroat = 0.019,
  hotThroat = 0.0185;

const primary = 0.0215,
  secondary = 0.026;
// Three primaries touch in a triangle where the collector takes them, this far from its axis.
const bundle = (2 * primary) / Math.sqrt(3);

/** How far a volute's tube centre stands from the shaft. */
const spiral = (ring: number, tube: number) => ring + 0.95 * tube;
const coldTop = shaftY + spiral(coldRing, coldThroat),
  hotReach = spiral(hotRing, hotThroat);
const hotLean = 0.25,
  hotEntry = hotX + hotLean * hotThroat;

/** Where each bank's three primaries become one pipe, and the way they point there. */
const merge = (s: number): V => [-0.604, 0.222, s * 0.203];
const outlet = (s: number): V => [-0.532, 0.298, s * 0.158];

/** Each bank's pipe from its collector to the turbine. The rotor turns one way, so one bank enters over the top and the other underneath. */
const feeds: { s: number; path: V[] }[] = [
  {
    s: 1,
    path: [
      outlet(1),
      [-0.494, 0.342, 0.139],
      [-0.468, 0.398, 0.131],
      [hotX, 0.45, 0.121],
      [hotX, 0.489, 0.09],
      [hotEntry, shaftY + hotReach, 0.045],
      [hotEntry, shaftY + hotReach, 0],
    ],
  },
  {
    s: -1,
    path: [
      outlet(-1),
      [-0.497, 0.332, -0.134],
      [-0.47, shaftY - hotReach, -0.096],
      [hotEntry, shaftY - hotReach, -0.048],
      [hotEntry, shaftY - hotReach, 0],
    ],
  },
];

/** The exhaust primaries, the turbocharger behind the engine, the wastegates, the charge cooler and the tailpipe. */
export function* turbo(kit: UnitMesher) {
  const { grid, lathe, tube, finish, joint, still, block, drum, hose, pin } = kit;
  const shaft: V = [0, shaftY, 0];

  /** Two half clamps round a joint between flanges. */
  function clampRing(p: V, axis: V, r: number) {
    const e = unit(axis);
    const from = (d: number) => p.map((x, i) => x + d * e[i]!) as V;
    drum(steel, from(-0.0055), axis, 0.011, r + 0.0045, r - 0.003, 48);
    drum(bright, from(-0.0025), axis, 0.005, r + 0.0075, r - 0.002, 48);
    const side = unit(cross(e, Math.abs(e[1]) > 0.9 ? X : Y));
    const lug = p.map((x, i) => x + (r + 0.009) * side[i]!) as V;
    const across = cross(e, side);
    drum(steel, lug.map((x, i) => x - 0.011 * across[i]!) as V, across, 0.022, 0.0035, 0, 12);
  }

  /** A spiral tube round the shaft. `turn` runs with the wheel, from the driver's left over the top. */
  function volute(m: number, x: number, ring: number, from: number, to: number, size: (t: number) => number, lean: number) {
    grid(
      m,
      72,
      24,
      (u, v) => {
        const a = mix(from, to, u),
          r = size(u),
          out = spiral(ring, r) + r * Math.sin(tau * v);
        return [x + lean * r + r * Math.cos(tau * v), shaftY + out * Math.sin(a), out * Math.cos(a)];
      },
      true,
    );
  }

  for (const { s, path } of feeds) {
    yield;
    // Each pipe drops from its port, passes under the ports behind it, and meets the other two in a triangle.
    const c = merge(s),
      along = unit(minus(outlet(s), c));
    const outward = unit(cross(along, [0, 0.55, -0.83 * s])),
      up = cross(outward, along);
    const out = Math.sign(outward[2]) === s ? 1 : -1;
    const slot = (turn: number, r: number, t = 0): V =>
      c.map((x, i) => x + t * along[i]! + r * (out * Math.cos(turn) * outward[i]! + Math.sin(turn) * up[i]!)) as V;
    const seats = [-0.25, -2.35, 1.84];
    const runs = [
      [0.262, 0.147, 0.02],
      [0.222, 0.131, 0.02],
      [0.206, 0.169, 0.04],
    ] as const;
    for (const [j, turn] of seats.entries()) {
      const x = crankX(j) + s * 0.0115,
        [z, y, lead] = runs[j]!;
      const port = bankPoint(x, s, 0.204, 0.054);
      const path: V[] = [port, bankPoint(x, s, 0.204, 0.073), [x + lead, mix(y, 0.165, 0.2), s * (z - 0.004)]];
      if (j < 2) path.push([crankX(2) + 0.02, y, s * z]);
      path.push(slot(turn, bundle, -0.052), slot(turn, bundle, 0.004));
      hose(bronze, path, primary);
      drum(steel, port, [0, -1, s], 0.012, 0.031, 0.02);
      for (const side of [-1, 1]) pin([x + side * 0.026, port[1] - 0.008, port[2] + s * 0.008], [0, -1, s], 0.0045);
      drum(steel, slot(turn, bundle, -0.012), along, 0.014, primary + 0.0022, primary - 0.001);
    }
    // The collector's three lobes run together into one round pipe.
    grid(
      bronze,
      18,
      72,
      (u, v) => {
        const a = tau * v;
        const off = Math.min(...seats.map(seat => Math.acos(clamp(Math.cos(a - seat), -1, 1))));
        const lobes = bundle * Math.cos(off) + Math.sqrt(Math.max(0, primary ** 2 - (bundle * Math.sin(off)) ** 2));
        const length = Math.hypot(...minus(outlet(s), c));
        return slot(a, mix(lobes + 0.0015, secondary, smooth(u)), u * length);
      },
      true,
    );
    clampRing(outlet(s), along, secondary);
    hose(bronze, path, u => mix(secondary, hotThroat, smooth((u - 0.45) / 0.55)));
  }

  // The turbine's housing: two volutes, half a turn each, round an axial outlet.
  const taper = (from: number, to: number) => (t: number) => mix(from, to, t);
  for (const from of [pi / 2, -pi / 2]) volute(bronze, hotX, hotRing, from, from + pi, taper(hotThroat, 0.0065), hotLean);
  lathe(
    bronze,
    shaft,
    0,
    [
      [-0.4775, 0.03],
      [-0.4775, 0.0635],
      [-0.4735, 0.0665],
      [-0.4555, 0.0665],
      [-0.449, 0.061],
      [-0.442, 0.0525],
      [-0.43, 0.0475],
      [-0.41, 0.0465],
    ],
    64,
  );
  clampRing([-0.4055, shaftY, 0], X, 0.0465);
  for (let i = 0; i < 10; i++) {
    const a = (tau * (i + 0.5)) / 10;
    pin([-0.4775, shaftY + 0.0585 * Math.sin(a), 0.0585 * Math.cos(a)], [-1, 0, 0], 0.0042);
  }

  // The compressor's housing: one volute that grows round the wheel, then leaves over the top.
  yield;
  volute(cast, coldX, coldRing, pi / 2 + 0.42, (5 * pi) / 2, t => mix(0.006, coldThroat, t ** 0.8), -0.2);
  lathe(
    cast,
    shaft,
    0,
    [
      [-0.632, 0.0365],
      [-0.632, 0.0425],
      [-0.612, 0.0425],
      [-0.602, 0.0455],
      [-0.594, 0.056],
      [-0.588, 0.07],
      [-0.569, 0.0715],
      [-0.5655, 0.0685],
      [-0.5655, 0.03],
    ],
    64,
  );
  clampRing([-0.6335, shaftY, 0], X, 0.0415);
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    pin([-0.5655, shaftY + 0.0615 * Math.sin(a), 0.0615 * Math.cos(a)], X, 0.0038);
  }

  // Between them the shaft runs in a finned bearing housing, fed with oil from above and drained below.
  lathe(
    steel,
    shaft,
    0,
    [
      [-0.5655, 0.049],
      [-0.561, 0.049],
      [-0.556, 0.034],
      [-0.545, 0.03],
      [-0.498, 0.03],
      [-0.487, 0.036],
      [-0.483, 0.05],
      [-0.4775, 0.05],
    ],
    48,
  );
  for (let i = 0; i < 4; i++) drum(steel, [-0.5385 + 0.0115 * i, shaftY, 0], X, 0.0035, 0.039, 0.028, 40);
  drum(bright, [-0.5215, shaftY + 0.028, 0], Y, 0.018, 0.0085, 0, 6);
  hose(
    steel,
    [
      [-0.5215, shaftY + 0.045, 0],
      [-0.523, shaftY + 0.054, -0.018],
      [-0.528, shaftY + 0.028, -0.052],
      [-0.533, 0.396, -0.056],
      [-0.54, 0.347, -0.03],
      [-0.543, 0.33, 0],
    ],
    0.0045,
  );
  drum(steel, [-0.543, 0.318, 0], Y, 0.014, 0.009, 0, 6);

  // Each bank has a wastegate. It lets gas past the turbine, and the rules send that gas into the tailpipe behind the wheel.
  for (const { s, path } of feeds) {
    yield;
    const from = path[s > 0 ? 2 : 1]!;
    const axis = unit([0.5, s > 0 ? 0.12 : 0.3, s * 0.85]);
    const at = (d: number) => from.map((x, i) => x + d * axis[i]!) as V;
    tube(bronze, at(0.006), at(0.034), 0.017, 0.0165, 24);
    clampRing(at(0.036), axis, 0.0165);
    drum(cast, at(0.041), axis, 0.026, 0.0195, 0, 32);
    for (let i = 0; i < 3; i++) drum(cast, at(0.046 + 0.007 * i), axis, 0.003, 0.0225, 0.015, 32);
    // A spring under a diaphragm holds the valve shut.
    drum(steel, at(0.067), axis, 0.006, 0.0265, 0, 32);
    drum(cast, at(0.073), axis, 0.014, 0.0235, 0, 32);
    drum(bright, at(0.087), axis, 0.005, 0.007, 0, 6);
    for (let i = 0; i < 6; i++) {
      const a = (tau * i) / 6,
        e = unit(cross(axis, Y)),
        f = cross(axis, e);
      pin(at(0.0665).map((x, k) => x + 0.0225 * (Math.cos(a) * e[k]! + Math.sin(a) * f[k]!)) as V, minus([0, 0, 0], axis), 0.0032);
    }
    const exit = at(0.024);
    hose(
      bronze,
      [
        [exit[0] + 0.008, exit[1], exit[2]],
        [exit[0] + 0.036, exit[1] + 0.002, exit[2] - s * 0.002],
        [-0.372, mix(exit[1], 0.42, 0.45), s * 0.112],
        [-0.334, 0.425, s * 0.069],
        [-0.296, 0.4335, s * 0.036],
      ],
      0.0145,
    );
    const seam: V = [exit[0] + 0.034, exit[1] + 0.002, exit[2] - s * 0.002];
    clampRing(seam, X, 0.0145);
  }

  // One tailpipe takes it all. It swells over the car's own pipe, whose front end the clamp hides.
  const bore = 0.0512;
  hose(
    bronze,
    [
      [-0.402, shaftY, 0],
      [-0.372, shaftY + 0.001, 0],
      [-0.335, tailpipeY - 0.004, 0],
      [-0.3, tailpipeY, 0],
      [-0.255, tailpipeY, 0],
    ],
    u => mix(0.0465, bore, smooth(u / 0.6)),
  );
  clampRing([-0.255, tailpipeY, 0], X, bore);
  lathe(
    bronze,
    [0, tailpipeY, 0],
    0,
    [
      [-0.255, 0.0475],
      [0.144, 0.0475],
      [0.147, 0.046],
      [0.144, 0.0445],
      [0.05, 0.0445],
    ],
    64,
  );
  drum(black, [0.05, tailpipeY, 0], X, 0.004, 0.0444, 0, 48);
  // The oxygen sensor the rules ask for.
  const probe = unit([-0.2, 0.75, -0.6]);
  const stem = (d: number) => [-0.352, 0.428, 0].map((x, i) => x + d * probe[i]!) as V;
  drum(steel, stem(0.044), probe, 0.01, 0.0105, 0, 24);
  drum(bright, stem(0.054), probe, 0.009, 0.0095, 0, 6);
  drum(steel, stem(0.063), probe, 0.024, 0.006, 0, 18);
  hose(black, [stem(0.086), stem(0.1), [-0.388, 0.508, -0.078], [-0.4, 0.46, -0.087], [-0.402, 0.39, -0.075], [-0.4, 0.352, -0.036], [-0.4, 0.338, 0]], 0.0028);
  drum(black, [-0.4, 0.325, 0], Y, 0.018, 0.007);

  joint((_, __, ___, turbo) => [0, shaftY, 0, -turbo]);
  drum(bright, [-0.609, 0, 0], X, 0.182, 0.0085);
  for (const hot of [false, true]) {
    const count = hot ? 11 : 14;
    const [front, depth] = hot ? [-0.47, 0.038] : [-0.604, 0.033];
    // The wheel's hub sweeps from the shaft out to its disc.
    lathe(
      hot ? steel : bright,
      [0, 0, 0],
      0,
      Array.from({ length: 13 }, (_, i) => {
        const t = i / 12;
        return hot ? [front + depth * t, mix(0.047, 0.0125, Math.sqrt(1 - (1 - t) ** 2))] : [front + depth * t, mix(0.0125, 0.052, 1 - Math.sqrt(1 - t ** 2))];
      }),
      40,
    );
    drum(bright, [hot ? -0.434 : -0.614, 0, 0], X, 0.014, 0.009, 0, 6);
    for (let blade = 0; blade < count; blade++) {
      grid(hot ? steel : bright, 10, 6, (u, v) => {
        const chord = hot || blade % 2 === 0 ? v : 0.46 + 0.54 * v;
        const theta = (tau * blade) / count + (hot ? -0.55 : 0.58) * (u + 0.8 * chord);
        const rim = hot ? 0.048 - 0.007 * chord : 0.034 + 0.019 * chord * chord;
        const r = mix(0.011, rim, u);
        return [front + depth * chord, r * Math.cos(theta), r * Math.sin(theta)];
      });
    }
  }
  still();

  // The compressor blows down through a water-cooled charge cooler, and past the throttle into the back of the plenum.
  yield;
  const topX = coldX - 0.2 * coldThroat;
  hose(
    cast,
    [
      [topX, coldTop, 0],
      [topX, coldTop, -0.045],
      [topX - 0.002, coldTop - 0.004, -0.092],
      [topX - 0.004, coldTop - 0.021, -0.13],
      [topX - 0.004, 0.45, -0.15],
    ],
    u => mix(coldThroat, 0.0235, smooth(u / 0.8)),
  );
  clampRing([topX, coldTop, -0.045], [0, 0, 1], 0.0195);
  const core: V = [-0.592, 0.402, -0.152];
  block(black, core, 0.1, 0.066, 0.074);
  for (let j = 0; j < 9; j++) block(steel, [core[0], core[1] - 0.028 + 0.007 * j, core[2]], 0.106, 0.0022, 0.08);
  for (const end of [-1, 1]) {
    block(cast, [core[0], core[1] + end * 0.0415, core[2]], 0.112, 0.019, 0.086);
    for (const x of [-0.047, 0.047]) pin([core[0] + x, core[1] + end * 0.0415, core[2] - 0.043], [0, 0, -1], 0.004);
  }
  // Water comes in low and leaves high.
  for (const [x, y] of [
    [-0.03, -0.0415],
    [0.03, 0.0415],
  ] as const) {
    drum(bright, [core[0] + x, core[1] + y, core[2] - 0.042], [0, 0, -1], 0.02, 0.0085, 0.0055);
    drum(black, [core[0] + x, core[1] + y, core[2] - 0.05], [0, 0, -1], 0.012, 0.011, 0.007);
  }
  const intake: V[] = [
    [-0.64, 0.366, -0.152],
    [-0.668, 0.37, -0.15],
    [-0.695, 0.392, -0.132],
    [-0.718, 0.418, -0.106],
    [-0.752, 0.43, -0.085],
  ];
  hose(steel, intake, 0.0225);
  drum(cast, [-0.704, 0.401, -0.123], minus(intake[3]!, intake[2]!), 0.019, 0.0285, 0.02, 32);
  drum(bright, [-0.697, 0.432, -0.118], Y, 0.013, 0.0085);
  drum(black, [-0.697, 0.445, -0.118], Y, 0.02, 0.0125);
  finish("exhaust");
  yield;
}
