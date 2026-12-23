import { coverWidth, intakePoint, podFoot, podSurface, station, type Surface, wallWidth } from "./bodywork";
import { boardFootAt, boardPanels } from "./floor";
import { boardCarbon, carbon, graphite, mirrorGlass, podPaint, weave } from "./materials";
import { clamp, mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

// The MCL40's upgraded board, raced from Silverstone 2026 onwards.
export function bargeboard(car: Mesher, s: number) {
  const { laminate, upright, tube, fastener, ellipsoid } = car;
  const edge = (x: number) => 0.886 - 0.134 * clamp((x + 2.425) / 0.525);
  // The foot reaches out ahead of the board to a chamfered corner, inside a rolled rim.
  laminate(
    weave,
    (u, v) => {
      const nose = -2.606 + 0.062 * (1 - smooth(v / 0.66)) + 0.1 * clamp((v - 0.66) / 0.34) ** 1.35;
      const x = mix(nose, -1.93, u ** 1.4);
      const rim = Math.max(1 - (x - nose) / 0.035, 1 - (1 - v) * 9 * (1 - u));
      return [
        x,
        0.056 + 0.008 * Math.sin(pi * u) * v + 0.011 * smooth(rim) * (1 - smooth((u - 0.4) / 0.4)),
        s * mix(mix(0.66, 0.6, u), edge(x), v),
      ];
    },
    1,
    0.003,
    44,
    28,
  );
  // Each slat starts as a broad, blunt scoop set in from the foot's edge,
  // rolls into a rising turning vane and tapers to a point behind the board.
  const slats = [
    [0.082, 0.108],
    [0.114, 0.156],
  ].map(([front, back]): Surface => (u, v) => {
    const x = mix(-2.545 + 0.045 * Math.abs(2 * v - 1) ** 3.2, -1.94, u);
    const turn = smooth((u - 0.16) / 0.34);
    const roll = mix(0.06, 0.95, turn),
      width = mix(0.118, 0.03, turn) * (1 - 0.8 * smooth((u - 0.82) / 0.18));
    const inset = 0.032 * (1 - smooth((x + 2.54) / 0.34));
    return [
      x,
      mix(front!, back!, smooth(u)) + width * (1 - v) * Math.sin(roll) + 0.012 * (1 - turn) * (1 - 2 * v) ** 2,
      s * (edge(x) - 0.003 - inset - width * (1 - v) * Math.cos(roll)),
    ];
  });
  for (const slat of slats) laminate(weave, slat, 1, 0.0018, 48, 10);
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
    const u = (x + 2.545) / 0.605;
    const foot = boardFootAt(x);
    foot[2] *= s;
    const [low, high] = slats.map(slat => {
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
  stay(0.071, 0.208, 0.04, 0.016, [
    [-2.075, 0.606, 0.612, 0.028, 0.008],
    [-2.125, 0.628, 0.607, 0.026, 0.008],
    [-2.195, 0.654, 0.599, 0.023, 0.008],
    [-2.248, 0.682, 0.595, 0.024, 0.01],
  ]);
  stay(0.096, 0.384, 0.028, 0.013, [
    [-2.075, 0.592, 0.402, 0.031, 0.009],
    [-2.14, 0.619, 0.445, 0.03, 0.007],
    [-2.215, 0.65, 0.487, 0.027, 0.007],
    [-2.267, 0.682, 0.536, 0.024, 0.01],
  ]);
  const sections = [
    [-2.315, 0.0001, 0.0001],
    [-2.31, 0.018, 0.073],
    [-2.29, 0.034, 0.103],
    [-2.257, 0.039, 0.112],
    [-2.219, 0.038, 0.113],
    [-2.211, 0.035, 0.11],
    [-2.211, 0.03, 0.104],
    [-2.218, 0.028, 0.101],
  ];
  const shape = (q: number) => Math.sign(q) * Math.abs(q) ** 0.55;
  const casing: Surface = (u, v) => {
    const [x, h, w] = station(sections, u) as V;
    const z = w * shape(Math.cos(tau * v));
    return [x + 0.19 * z + 0.016 * (z / 0.112) ** 2, 0.7 + 0.049 * z + h * shape(Math.sin(tau * v)), s * (0.595 + z)];
  };
  grid(weave, 35, 64, casing, true);
  grid(
    mirrorGlass,
    10,
    64,
    (u, v) => {
      const [x, y, z] = casing(1, v);
      const bow = 0.016 * ((z - 0.595 * s) / 0.112) ** 2;
      return [mix(-2.215, x, u) - bow * u * (1 - u), mix(0.7, y, u), mix(0.595 * s, z, u)];
    },
    true,
  );
}

export function sidepod(car: Mesher, s: number) {
  const { grid, tube } = car;
  const shell: Surface = (u, v) => podSurface(u, v, s);
  // Share vertices and normals across the shoulder and the painted inlet return.
  grid(
    podPaint,
    90,
    96,
    (u, v) => (u < 0.2 ? intakePoint(0.375 * (1 - u / 0.2), v, s) : shell((u - 0.2) / 0.8, v)),
    true,
  );
  // The return tapers into the tub, then widens around the engine cover.
  grid(weave, 54, 12, (u, v) => {
    const t = (u * 54) / 72;
    const turn = smooth((t - 0.135) / 0.125);
    const [x, y, z] = shell(t, (7 - turn) / 16);
    const blend = smooth((x + 2.115) / 0.12) * (1 - smooth((x + 0.785) / 0.29));
    const h = y + mix(0.008, 0.031, turn) * v * v * blend;
    const width = Math.max(x < -1.484 ? wallWidth(x, h) : 0, x > -1.64 ? coverWidth(x, h) : 0);
    return [x, h, s * mix(Math.abs(z), width - 0.003, blend * v * (2 - v))];
  });
  grid(
    weave,
    1,
    96,
    (u, v) => {
      const [x, y, z] = shell(1, v);
      return [x, mix(0.105, y, u), mix(0.1 * s, z, u)];
    },
    true,
  );
  const intake: Surface = (u, v) => intakePoint(u, v, s);
  grid(weave, 18, 96, (u, v) => intake(0.375 + u * 0.375, v), true);
  grid(carbon, 16, 96, (u, v) => intake(0.75 + 0.25 * u, v), true);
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
  // The louvres turn out of the panel at their leading and side edges.
  for (let i = 0; i < 5; i++) {
    const vent: Surface = (u, v) => {
      const q = shell(0.35 + 0.028 * i + 0.019 * u + 0.012 * v, 0.263 + 0.084 * v);
      const flare = Math.sin(pi * v) ** 0.72;
      return [q[0], q[1] - 0.001 + 0.014 * flare * u ** 1.45, q[2]];
    };
    grid(weave, 10, 24, vent);
    grid(carbon, 4, 24, (u, v) => {
      const q = vent(1, v);
      return [q[0] - 0.004 * u, q[1] - 0.014 * u * Math.sin(pi * v) ** 0.72, q[2]];
    });
  }
  bargeboard(car, s);
  grid(carbon, 60, 20, (u, v) => podFoot(u, v, s));
}
