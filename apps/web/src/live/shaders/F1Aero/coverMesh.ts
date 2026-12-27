import { coverCrown, coverWidth, engineCover, station, type Surface, whereX } from "./bodywork";
import { carbon, decal, graphite, orange, paint, pearl, teal, weave } from "./materials";
import { mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

const rounded = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;

// The airbox: an arch over a flat floor. Stations give x, floor, crown and half-width.
const snout = [
  [-1.5, 0.798, 0.965, 0.128],
  [-1.4, 0.796, 0.968, 0.133],
  [-1.25, 0.745, 0.956, 0.126],
  [-1.04, 0.68, 0.888, 0.1],
  [-0.718, 0.61, 0.757, 0.06],
  [-0.415, 0.5, 0.612, 0.03],
  [-0.25, 0.45, 0.545, 0.012],
];

function arch(row: number[], v: number, shrink = 0): V {
  const [x, floor, crown, half] = row as [number, number, number, number];
  const a = tau * v,
    up = Math.sin(a),
    waist = mix(floor, crown, 0.34);
  const power = up > 0 ? 0.92 : 0.5;
  const reach = up > 0 ? crown - waist : waist - floor;
  return [x, waist + (reach - shrink) * rounded(up, power), (half - shrink) * rounded(Math.cos(a), power)];
}

// Baku's airbox stands clear of the body on two struts. Two vanes split it into three ducts.
function airbox({ grid, tube }: Mesher) {
  const cowl = 0.48;
  grid(teal, 20, 64, (u, v) => arch(station(snout, u * cowl), v), true);
  grid(pearl, 24, 64, (u, v) => arch(station(snout, mix(cowl, 1, u)), v), true);
  // Bare carbon carries the struts' feet.
  grid(weave, 16, 16, (u, v) => {
    const x = mix(-1.482, -1.33, u),
      z = 0.112 * (2 * v - 1) * Math.sqrt(1 - Math.abs(2 * u - 1) ** 3);
    return [x, coverCrown(x, z) + 0.002, z];
  });
  // Behind the small opening under the airbox, its sides sweep down into the cover in one skin.
  for (const s of [-1, 1])
    grid(pearl, 64, 20, (along, v) => {
      const u = along ** 2,
        curl = 2 * v - 1,
        x = mix(-1.37 - 0.03 * curl * curl, -0.78, u);
      const [, floor, crown, half] = station(snout, whereX(snout, x)) as [number, number, number, number];
      // It leaves the airbox's side here, above where the two would cross, and lands level with the cover.
      const wall = mix(floor, crown, 0.2),
        crossing = coverCrown(x, half) + mix(0.045, 0, smooth(u));
      const top = (wall + crossing + Math.hypot(wall - crossing, 0.03 * (1 - u))) / 2,
        waist = mix(floor, crown, 0.34),
        rise = Math.max(0, (top - waist) / (crown - waist)) ** (1 / 0.92);
      // Its nose is round, and starts under the airbox.
      const nose = 0.07 * (1 - Math.min(1, along / 0.45)) ** 2.5;
      const side = half * (1 - rise * rise) ** 0.46 - nose - 0.003,
        landing = half + mix(0.085, 0.012, smooth(u)) - 1.6 * nose,
        foot = coverCrown(x, landing),
        slope = (coverCrown(x, landing - 0.004) - foot) / 0.004;
      const a = (1 - v) ** 2,
        b = 2 * v * (1 - v),
        c = v * v;
      return [x, a * top + b * Math.min(top, foot + slope * (landing - side)) + c * (foot - 0.002), s * ((a + b) * side + c * landing)];
    });
  const lip = 0.011;
  grid(
    weave,
    10,
    64,
    (u, v) => {
      const [x, y, z] = arch(snout[0]!, v, lip * (1 - Math.cos(pi * u)) - 0.001);
      return [x - lip * Math.sin(pi * u), y, z];
    },
    true,
  );
  const duct = 0.17;
  grid(carbon, 12, 64, (u, v) => arch([snout[0]![0]! + duct * u, ...snout[0]!.slice(1)], v, mix(2 * lip, 0.034, u)), true);
  grid(
    carbon,
    1,
    64,
    (u, v) => {
      const [x, y, z] = arch([snout[0]![0]! + duct, ...snout[0]!.slice(1)], v, 0.034);
      return [x, mix(0.85, y, u), z * u];
    },
    true,
  );
  for (const s of [-1, 1]) {
    grid(
      weave,
      12,
      16,
      (u, v) => [
        -1.487 + 0.06 * (1 - Math.cos(tau * v)),
        mix(0.807, 0.95, u),
        s * (mix(0.053, 0.021, u) + 0.0032 * Math.sin(tau * v)),
      ],
      true,
    );
    grid(
      weave,
      12,
      20,
      (u, v) => [
        mix(-1.452, -1.462, u) - 0.04 * Math.cos(tau * v),
        mix(0.69, 0.8, u),
        s * (mix(0.071, 0.066, u) + 0.01 * Math.sin(tau * v)),
      ],
      true,
    );
  }
  tube(carbon, [-1.446, 0.95, 0], [-1.446, 1.06, 0], 0.019);
  tube(graphite, [-1.446, 1.063, -0.131], [-1.446, 1.063, 0.131], 0.026, 0.026, 20, 0.78);
  tube(orange, [-1.446, 1.063, -0.033], [-1.446, 1.063, 0.033], 0.027, 0.027, 20, 0.8);
}

// The carbon panel over each bank, with the two hot-air slots Baku brought.
function outlets({ grid, fastener }: Mesher, s: number) {
  const slot = (x: number) => {
    const ahead = -1.398,
      pitch = 0.08,
      i = Math.floor((x - ahead) / pitch);
    return i < 0 || i > 1 ? 0 : (x - ahead) / pitch - i;
  };
  const skin = (x: number, y: number, out = 0): V => [x, y, s * (coverWidth(x, y) + 0.0025 + out)];
  const panel: Surface = (u, v) => {
    const top = mix(0.652, 0.6, smooth(u / 0.9)),
      bottom = mix(0.5, 0.475, u);
    return skin(mix(-1.43, -0.9, u) - 0.05 * u * v, mix(bottom, top, v));
  };
  grid(weave, 40, 16, panel);
  // Each slot's trailing lip lifts off the panel and air leaves beneath it.
  const gill: Surface = (u, v) => {
    const x = mix(-1.398, -1.238, u),
      y = mix(0.522, 0.624, v);
    const lift = 0.018 * slot(x) ** 1.3 * Math.min(1, 7 * v, 7 * (1 - v));
    return skin(x + 0.03 * v, y, 0.002 + lift);
  };
  for (const i of [0, 1]) {
    grid(weave, 12, 16, (u, v) => gill((i + 0.98 * u) / 2, v));
    grid(carbon, 1, 16, (u, v) => {
      const p = gill((i + 0.98) / 2, v);
      return [p[0] + 0.004 * u, p[1], mix(p[2], s * coverWidth(p[0], p[1]), u)];
    });
  }
  for (const [u, v] of [
    [0.02, 0.08],
    [0.02, 0.92],
    [0.5, 0.06],
    [0.5, 0.94],
    [0.97, 0.1],
    [0.97, 0.9],
  ] as const)
    fastener(panel(u, v), s, 0.004);
}

/** The engine cover, from the airbox to the two cooling exits either side of the tailpipe. */
export function cover(car: Mesher) {
  const { grid, plate } = car;
  const skin = (u: number, v: number, inset = 0): V => {
    const [x, mid, up, down, half, tall, wide] = station(engineCover, u) as [number, number, number, number, number, number, number];
    const across = (half - inset) * rounded(Math.cos(tau * v), wide);
    // The crown dips onto the pipe at the tail, which leaves an arch on each side.
    const dip = 0.036 * smooth((x + 0.5) / 0.33) * Math.exp(-((across / 0.062) ** 2));
    const rise = Math.sin(tau * v);
    return [x, mid + ((rise > 0 ? up : down) - inset) * rounded(rise, tall) - (rise > 0 ? dip : 0), across];
  };
  // Its front edge tucks in behind the chassis, and closes the cockpit's opening between the chassis's sides.
  grid(pearl, 60, 96, (u, v) => {
    if (u) return skin(u, v);
    const [, height, across] = skin(0, v);
    const tuck = height > 0.7 ? smooth((Math.abs(across) - 0.1) / 0.03) : 1;
    const [x, y, z] = skin(0, v, 0.004 * tuck);
    return [x - 0.006 * tuck, y, z];
  }, true);
  grid(weave, 4, 96, (u, v) => skin(1 - 0.012 * u, v, 0.004 * Math.sin((pi / 2) * u)), true);
  grid(carbon, 12, 96, (u, v) => skin(0.988 - 0.17 * u, v, 0.004 + 0.02 * u), true);
  grid(
    carbon,
    1,
    96,
    (u, v) => {
      const [x, y, z] = skin(0.818, v, 0.024);
      return [x, mix(0.36, y, u), z * u];
    },
    true,
  );
  for (const s of [-1, 1]) {
    outlets(car, s);
    // Along the shut line with the chassis, which the paint draws.
    for (const [x, y] of [
      [-1.455, 0.655],
      [-1.455, 0.56],
      [-1.3, 0.676],
    ] as const)
      car.fastener([x, y, s * coverWidth(x, y)], s, 0.004);
  }
  plate(
    paint,
    [
      [-1.3, 0.8],
      [-1.3, 0.966],
      [-1.205, 0.963],
      [-0.44, 0.868],
      [-0.201, 0.827],
      [-0.157, 0.812],
      [-0.16, 0.719],
      [-0.186, 0.575],
      [-0.51, 0.475],
      [-1.347, 0.581],
    ],
    0,
    0.018,
  );
  airbox(car);
  for (const s of [-1, 1]) {
    grid(decal, 18, 4, (u, v) => [
      -0.959 + 0.459 * (s > 0 ? u : 1 - u),
      0.83 + 0.066 * v - 0.04 * (s > 0 ? u : 1 - u),
      s * 0.0101,
    ]);
  }
}
