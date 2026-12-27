import { coverWidth, ductStart, intakePoint, lipStart, podFoot, podSurface, station, type Surface, wallWidth } from "./bodywork";
import { boardFootAt, boardPanels, floorHalf } from "./floor";
import { alloy, boardCarbon, carbon, graphite, mirrorGlass, podPaint, teal, weave } from "./materials";
import { clamp, mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

// The MCL40's upgraded board, raced from Silverstone 2026 onwards.
export function bargeboard(car: Mesher, s: number) {
  const { laminate, upright, tube, fastener, ellipsoid } = car;
  // The slats run straight back over the floor. The foot under them draws in to a waist.
  const line = (x: number) => 0.886 - 0.134 * clamp((x + 2.425) / 0.525);
  const waist = (x: number) => mix(line(x), floorHalf(x) + 0.004, smooth((x + 2.47) / 0.22));
  // The foot reaches out ahead of the board to a pointed, chamfered corner, inside a rolled rim.
  laminate(
    weave,
    (u, v) => {
      const nose = -2.606 + 0.13 * clamp(1 - v / 0.6) ** 1.1 + 0.065 * clamp((v - 0.6) / 0.4) ** 1.15;
      const x = mix(nose, -1.93, u ** 1.4);
      const rim = Math.max(1 - (x - nose) / 0.035, 1 - (1 - v) * 9 * (1 - u));
      return [
        x,
        0.056 + 0.008 * Math.sin(pi * u) * v + 0.011 * smooth(rim) * (1 - smooth((u - 0.4) / 0.4)),
        s * mix(mix(0.66, 0.6, u), waist(x), v),
      ];
    },
    1,
    0.003,
    56,
    40,
  );
  // Each slat starts as a broad, blunt scoop set in from the foot's edge. Under
  // the board it folds up into a long, even louvre with a rounded tail.
  const slats = [
    [0.082, 0.108, -1.955, 0.046],
    [0.114, 0.168, -1.99, 0.036],
  ].map(([front, back, tail, tall]): Surface => (u, v) => {
    const blunt = Math.abs(2 * v - 1) ** 3.2;
    const x = mix(-2.545 + 0.045 * blunt, tail! - 0.012 * blunt, u);
    const turn = smooth((x + 2.41) / 0.17);
    const roll = mix(0.06, 1.3, turn),
      width = mix(0.118, tall!, turn);
    const inset = 0.032 * (1 - smooth((x + 2.54) / 0.34));
    return [
      x,
      mix(front!, back!, smooth(u / 0.9)) + width * (1 - v) * Math.sin(roll) + 0.012 * (1 - turn) * (1 - 2 * v) ** 2,
      s * (line(x) - 0.003 - inset - width * (1 - v) * Math.cos(roll)),
    ];
  });
  for (const slat of slats) laminate(weave, slat, 1, 0.0018, 64, 12);
  const blade = upright(
    boardCarbon,
    s,
    boardPanels[0],
    0.003,
  );
  const fence = upright(
    boardCarbon,
    s,
    boardPanels[1],
    0.0025,
  );
  for (const v of [0.12, 0.88]) tube(carbon, blade(0.97, v), fence(0.02, v), 0.004);
  for (const v of [0.3, 0.42]) fastener(blade(0.14, v), s, 0.007);
  // Posts tie the board to both slats and the foot.
  for (const x of [-2.45, -2.25, -2.07]) {
    const foot = boardFootAt(x);
    foot[2] *= s;
    const [low, high] = slats.map(slat => {
      const u = (x + 2.545) / (slat(1, 0.5)[0] + 2.545);
      const inner = slat(u, 0)[2],
        outer = slat(u, 1)[2];
      return slat(u, clamp((foot[2] - inner) / (outer - inner), 0.1, 0.9));
    }) as [V, V];
    tube(carbon, [x, 0.056, low[2]], low, 0.006, 0.005, 12, 0.5);
    tube(carbon, low, high, 0.005, 0.005, 12, 0.5);
    tube(carbon, high, foot, 0.005);
  }
  const brace = blade(0.5, 0.2);
  tube(weave, [-2.59, 0.36, s * (wallWidth(-2.59, 0.36) - 0.01)], brace, 0.009, 0.007, 16, 0.6);
  ellipsoid(carbon, brace, 0.016, 0.012, 0.008);
  ellipsoid(carbon, [-2.59, 0.36, s * wallWidth(-2.59, 0.36)], 0.019, 0.014, 0.008);
}

function mirror(car: Mesher, s: number, shell: Surface) {
  const { grid } = car;
  // The outer foot follows the sidepod crown. The inboard stay runs above the duct.
  function stay(u0: number, v0: number, du: number, dv: number, path: number[][]) {
    // Loft corresponding perimeter points from the real seat to the mirror.
    // Collapsing the root to the stay axis would pinch the carbon skin.
    const rings = Array.from({ length: 32 }, (_, i) => {
      const t = Math.cos((tau * i) / 32);
      const d = Math.sin((tau * i) / 32) * (1 - 0.3 * t);
      const seat = shell(u0 + du * t, v0 + dv * d);
      seat[1] -= 0.0015;
      return [
        seat,
        ...path.map((row, k) => {
          const [x, y, z, c, h] = row as [number, number, number, number, number];
          const a = path[Math.max(0, k - 1)]!,
            b = path[Math.min(k + 1, path.length - 1)]!;
          const dy = b[1]! - a[1]!,
            dz = b[2]! - a[2]!;
          const offset = (h * d) / Math.hypot(dy, dz);
          return [x + c * t, y + offset * dz, s * (z - offset * dy)];
        }),
      ];
    });
    grid(
      weave,
      32,
      rings.length,
      (u, v) => station(rings[Math.round(v * rings.length) % rings.length]!, u) as V,
      true,
    );
  }
  stay(0.034, 0.19, 0.02, 0.012, [
    [-2.13, 0.625, 0.628, 0.015, 0.005],
    [-2.19, 0.653, 0.612, 0.014, 0.005],
    [-2.228, 0.68, 0.603, 0.015, 0.006],
  ]);
  stay(0.05, 0.4, 0.024, 0.011, [
    [-2.12, 0.629, 0.372, 0.024, 0.008],
    [-2.15, 0.648, 0.41, 0.023, 0.007],
    [-2.185, 0.656, 0.462, 0.022, 0.007],
    [-2.215, 0.662, 0.487, 0.022, 0.009],
    [-2.232, 0.682, 0.499, 0.022, 0.012],
  ]);
  const sections = [
    [-2.315, 0.0001, 0.0001],
    [-2.312, 0.017, 0.085],
    [-2.3, 0.028, 0.105],
    [-2.262, 0.034, 0.112],
    [-2.219, 0.034, 0.113],
    [-2.211, 0.032, 0.11],
    [-2.211, 0.028, 0.105],
    [-2.218, 0.026, 0.102],
  ];
  const shape = (q: number) => Math.sign(q) * Math.abs(q) ** 0.38;
  const casing: Surface = (u, v) => {
    const [x, h, w] = station(sections, u) as V;
    const z = w * shape(Math.cos(tau * v));
    return [x + 0.19 * z + 0.016 * (z / 0.112) ** 2, 0.7 + 0.03 * z + h * shape(Math.sin(tau * v)), s * (0.595 + z)];
  };
  grid(teal, 35, 64, casing, true);
  // The side light faces ahead from the housing's outer end.
  for (const [m, size, out] of [
    [graphite, 1, 0.0015],
    [alloy, 0.72, 0.003],
  ] as const)
    grid(
      m,
      1,
      32,
      (u, v) => {
        const z = 0.071 + 0.02 * size * u * shape(Math.cos(tau * v));
        return [
          0.19 * z + 0.016 * (z / 0.112) ** 2 - 2.311 - out,
          0.7 + 0.03 * z + 0.01 * size * u * shape(Math.sin(tau * v)),
          s * (0.595 + z),
        ];
      },
      true,
    );
  // Laid out in rows, not round a middle point, so what it reflects does not pinch there.
  const [rim, tall, wide] = sections.at(-1) as V;
  grid(mirrorGlass, 12, 24, (u, v) => {
    const a = 2 * v - 1,
      b = 2 * u - 1,
      power = 2 / 0.38;
    const round = Math.max(Math.abs(a), Math.abs(b)) / (Math.abs(a) ** power + Math.abs(b) ** power || 1) ** (1 / power);
    const z = wide * a * round;
    return [rim + 0.19 * z + 0.016 * (z / 0.112) ** 2, 0.7 + 0.03 * z + tall * b * round, s * (0.595 + z)];
  });
}

export function sidepod(car: Mesher, s: number) {
  const { grid, tube } = car;
  const shell: Surface = (u, v) => podSurface(u, v, s);
  // Share vertices and normals across the shoulder and the painted inlet return.
  grid(
    podPaint,
    90,
    96,
    (u, v) => (u < 0.2 ? intakePoint(lipStart * (1 - u / 0.2), v, s) : shell((u - 0.2) / 0.8, v)),
    true,
  );
  // The return tapers into the tub, then widens around the engine cover.
  grid(weave, 60, 12, (u, v) => {
    const t = (u * 60) / 72;
    const turn = smooth((t - 0.135) / 0.125);
    const [x, y, z] = shell(t, (7 - turn) / 16);
    const blend = smooth((x + 1.74) / 0.14) * (1 - smooth((x + 0.785) / 0.29));
    const h = y + mix(0.002, 0.031, turn) * v * v * blend;
    const width = Math.max(x < -1.484 ? wallWidth(x, h) : 0, x > -1.64 ? coverWidth(x, h) : 0);
    return [x, h, s * mix(Math.abs(z), width - 0.003, blend * v * (2 - v))];
  });
  grid(
    weave,
    1,
    96,
    (u, v) => {
      const [x, y, z] = shell(1, v);
      return [x, mix(0.22, y, u), mix(0.145 * s, z, u)];
    },
    true,
  );
  const intake: Surface = (u, v) => intakePoint(u, v, s);
  grid(weave, 18, 96, (u, v) => intake(mix(lipStart, ductStart, u), v), true);
  grid(carbon, 16, 96, (u, v) => intake(mix(ductStart, 1, u), v), true);
  grid(
    carbon,
    1,
    96,
    (u, v) => {
      const [, y, z] = intake(1, v);
      return [-1.65, mix(0.385, y, u), mix(0.494 * s, z, u)];
    },
    true,
  );
  for (let i = 0; i < 31; i++) {
    const z = s * (0.413 + i * 0.0054);
    tube(graphite, [-1.654, 0.335, z], [-1.654, 0.434, z], 0.0014, 0.0014, 6);
  }
  mirror(car, s, shell);
  bargeboard(car, s);
  grid(carbon, 60, 20, (u, v) => podFoot(u, v, s));
}
