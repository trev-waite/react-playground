import { airboxFoot, coverCrown, coverSkin, coverTail, coverWidth, deck, flaredWidth, footStart, meet, sectionAtX, spineAt, type Surface } from "./bodywork";
import { black, carbon, decal, graphite, orange, paint, pearl, weave } from "./materials";
import { along, mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

const mouthX = -1.5,
  // The bare carbon lip ends here.
  lipEnd = -1.471,
  // The airbox's floor at the mouth.
  ceiling = 0.799;
const quarter = (t: number) => 1 - Math.sqrt(1 - Math.min(1, Math.max(0, t)) ** 2);
// Rows crowd into the bend behind the opening.
const towardsFoot = (from: number, u: number) =>
  u < 0.5 ? mix(from, footStart, 2 * u) : mix(footStart, airboxFoot, Math.sin(pi * (u - 0.5)));
const closing = (x: number) => quarter((x - footStart) / (airboxFoot - footStart));
// The wall at the back of the opening bulges forwards in the middle, so daylight stops well short of the rim.
const bulge = (x: number, z: number) => 0.026 * Math.max(0, 1 - (z / 0.118) ** 2) * smooth((x - footStart) / (airboxFoot - footStart));

/** The airbox's section at `x`, `inset` inside its skin: at the mouth a round-topped arch over a sagging floor, which fills out to the spine's arch behind. */
function arch(x: number, v: number, inset = 0): V {
  const [crown, half, waist] = spineAt(x);
  const wide = half - inset;
  const turn = tau * v,
    side = Math.cos(turn) < 0 ? -1 : 1;
  const floor = mix(ceiling - 0.011 * (1 - smooth((x - mouthX) / 0.09)), meet, closing(x)) + inset,
    corner = mix(0.036, 0.004, smooth((x - mouthX) / 0.17)) * (1 - 0.3 * (inset / 0.024));
  const wall = Math.max(waist, floor + corner);
  if (v <= 0.5) {
    const rise = Math.sin(turn),
      power = mix(0.7, 1, smooth((x - mouthX) / (airboxFoot - mouthX)));
    return [x, wall + (crown - inset - wall) * rise, wide * side * Math.abs(Math.cos(turn)) ** power];
  }
  // Down the wall, round the corner, then along the floor.
  const t = 1 - Math.abs(4 * v - 3);
  let y = mix(wall, floor + corner, t / 0.3),
    z = wide;
  if (t > 0.3) {
    const bend = (pi / 2) * Math.min(1, (t - 0.3) / 0.4);
    y = floor + corner * (1 - Math.sin(bend));
    z = wide - corner * (1 - Math.cos(bend));
  }
  if (t > 0.7) z = (wide - corner) * (1 - (t - 0.7) / 0.3);
  // Towards the back its walls take up the flare they run into.
  const joined = smooth((x - footStart) / (airboxFoot - footStart));
  if (joined) z *= mix(1, flaredWidth(x, y) / half, joined);
  const sag = 0.012 * (1 - smooth((x - mouthX) / 0.08));
  return [x - bulge(x, z), y - sag * (1 - (z / wide) ** 2) * smooth((t - 0.3) / 0.4), side * z];
}

// The cover's columns turn from the driver's right over the top, and crowd towards the crown, where the spine is narrow.
const columns = 128;
const fromCrown = (v: number) => v - 0.25 - (v > 0.75 ? 1 : 0);
const angle = (v: number) => {
  const w = fromCrown(v);
  return pi / 2 + tau * w * (0.3 + 0.7 * (2 * Math.abs(w)) ** 1.2);
};

// Where each column of the cover, from the crown down, meets the airbox's section, so that the two share their corners.
// The columns that pass below the airbox share out its floor.
const joints = (() => {
  const [crown, half, waist] = spineAt(airboxFoot),
    floor = meet + 0.004;
  const walls: number[] = [];
  for (let i = 0; i <= columns / 2; i++) {
    const [, y, z] = coverSkin(airboxFoot, angle(0.25 + i / columns));
    if (y < floor) break;
    walls.push(y > waist ? 0.25 - Math.atan2((y - waist) / (crown - waist), -z / half) / tau : 0.25 + (0.075 * (waist - y)) / (waist - floor));
  }
  const left = columns / 2 - walls.length;
  return [...walls, ...Array.from({ length: left + 1 }, (_, i) => mix(0.325, 0.5, i / left))];
})();
const shared = (v: number) => {
  const w = fromCrown(v),
    at = Math.abs(w) * columns,
    k = Math.min(joints.length - 2, Math.floor(at));
  return (1.25 + Math.sign(w) * mix(joints[k]!, joints[k + 1]!, at - k)) % 1;
};

// Baku's airbox, narrower and taller than the one before it, stands clear of the deck on two struts. Two vanes split it into three ducts.
function airbox({ grid, fairing, ellipsoid }: Mesher) {
  grid(pearl, 28, columns, (u, v) => arch(towardsFoot(lipEnd, u), shared(v)), true);
  // The lip is one thin roll of bare carbon, from the skin round into the duct.
  const lip = 0.013;
  grid(
    weave,
    20,
    96,
    (u, v) => {
      const out = Math.min(1, u / 0.6),
        back = Math.max(0, (u - 0.6) / 0.4);
      const x = mix(lipEnd, mouthX, Math.sin((pi / 2) * out)) + 0.012 * (1 - Math.cos((pi / 2) * back));
      const p = arch(Math.max(x, mouthX), v, lip * (1 - Math.cos((pi / 2) * out)) + 0.009 * Math.sin((pi / 2) * back));
      return p;
    },
    true,
  );
  const inner = lip + 0.009,
    duct = 0.17;
  grid(carbon, 12, 96, (u, v) => arch(mix(mouthX + 0.012, mouthX + duct, u), v, mix(inner, 0.034, u)), true);
  grid(
    carbon,
    1,
    96,
    (u, v) => {
      const [x, y, z] = arch(mouthX + duct, v, 0.034);
      return [x, mix(0.87, y, u), z * u];
    },
    true,
  );
  // Bare carbon carries the struts' feet.
  grid(weave, 16, 16, (u, v) => {
    const x = mix(-1.482, -1.365, u),
      z = 0.1 * (2 * v - 1) * Math.sqrt(1 - Math.abs(2 * u - 1) ** 3);
    return [x, coverCrown(x, z) + 0.002, z];
  });
  for (const s of [-1, 1]) {
    const lean = (y: number) => mix(0.047, 0.02, (y - 0.795) / 0.155);
    grid(
      weave,
      12,
      20,
      (u, v) => {
        const y = mix(0.8, 0.956, u);
        return [-1.432 + 0.044 * Math.cos(tau * v), y, s * (lean(y) + 0.0036 * Math.sin(tau * v) * (1.3 - Math.cos(tau * v)))];
      },
      true,
    );
    // Each strut spreads into the deck below it and the airbox above.
    grid(
      weave,
      16,
      24,
      (u, v) => {
        const spread = 0.014 * Math.abs(2 * u - 1) ** 5;
        return [
          -1.441 + (0.041 + spread) * Math.cos(tau * v),
          mix(0.732, 0.8, u),
          s * (mix(0.06, 0.054, u) + (0.0075 + spread) * Math.sin(tau * v)),
        ];
      },
      true,
    );
  }
  // The camera's mast is a deep, thin blade that leans back, on a collar of status lights.
  grid(
    black,
    12,
    32,
    (u, v) => {
      const a = tau * v,
        foot = 0.006 * (1 - Math.min(1, u / 0.18)) ** 2;
      return [
        mix(-1.383, -1.354, u) - (0.085 + foot) * Math.cos(a),
        mix(0.958, 1.04, u),
        (0.0165 + foot) * Math.sin(a) * (1 + 0.35 * Math.cos(a)),
      ];
    },
    true,
  );
  const collar = (y: number, v: number, r: number): V => [-1.408 - 0.066 * r * Math.cos(tau * v), y, 0.027 * r * Math.sin(tau * v)];
  grid(black, 1, 32, (u, v) => collar(mix(0.95, 0.975, u), v, 1), true);
  grid(black, 1, 32, (u, v) => collar(0.975, v, 1 - u), true);
  for (const v of [-0.13, 0, 0.13]) ellipsoid(orange, collar(0.97, v, 1), 0.0025, 0.0025, 0.0025);
  // The camera is a wing section laid across the car, blunt in front and sharp behind.
  const section = (v: number, thick: number): [number, number] => {
    const c = (1 - Math.cos(tau * v)) / 2;
    return [mix(-1.456, -1.268, c), Math.sign(0.5 - v) * thick * Math.sqrt(c) * (1 - c ** 1.8)];
  };
  const bar: Surface = (u, v) => {
    const [x, y] = section(v, 0.043);
    return [x, 1.05 + y, mix(-0.135, 0.135, u)];
  };
  grid(black, 4, 40, bar, true);
  for (const end of [0, 1])
    grid(black, 1, 40, (u, v) => {
      const [x, y, z] = bar(end, v);
      return [x, mix(1.05, y, u), z];
    }, true);
  for (const end of [-1, 1]) grid(orange, 1, 24, (u, v) => [-1.4 - 0.035 * u * Math.cos(tau * v), 1.05 + 0.011 * u * Math.sin(tau * v), end * 0.1353], true);
  // Three aerials stand on it, the rear one a little lower.
  for (const [x, y, z] of [
    [-1.4, 1.064, -0.052],
    [-1.4, 1.064, 0.052],
    [-1.315, 1.052, 0],
  ] as const)
    fairing(
      black,
      [
        [x - 0.02, y, z, 0.002, 0.008],
        [x - 0.006, y + 0.015, z, 0.017, 0.007],
        [x + 0.006, y + 0.017, z, 0.019, 0.007],
        [x + 0.02, y + 0.01, z, 0.012, 0.007],
      ],
      1,
      0.8,
    );
}

// Two small blades reach out over the airbox's shoulders, either side of the mast.
function shoulderBlades({ laminate }: Mesher) {
  for (const s of [-1, 1])
    laminate(
      weave,
      (u, v) => {
        const z = mix(0.07, 0.172, v);
        const chord = mix(0.105, 0.062, smooth((v - 0.2) / 0.8));
        return [-1.268 + 0.03 * v + chord * u, 0.957 - 0.03 * (1 - smooth(v / 0.45)) + 0.003 * v, s * z];
      },
      1,
      0.0024,
      12,
      20,
    );
}

// The fin's top edge: x and height.
const finTop = [
  [-1.1, 0.95],
  [-0.98, 0.952],
  [-0.79, 0.925],
  [-0.63, 0.897],
  [-0.454, 0.866],
  [-0.3, 0.846],
  [-0.15, 0.834],
];

/** Under the panel's back edge the cover is as narrow as it is further aft. */
function hollow(x: number, y: number, z: number) {
  const open = smooth((x + 0.97) / 0.1) * smooth((y - 0.44) / 0.07) * (1 - smooth((y - 0.59) / 0.065));
  if (!open) return z;
  const over = Math.max(0, z - flaredWidth(-0.64, y));
  return z - (open * over * over) / (over + 0.02);
}

// The carbon panel over each bank, with four louvres that grow taller towards the back.
function outlets({ grid, fastener }: Mesher, s: number) {
  const louvres = 4,
    ahead = -1.476,
    pitch = 0.0865;
  const skin = (x: number, y: number, out = 0): V => [x, y, s * (coverWidth(x, y) + 0.0025 + out)];
  const top = (x: number) => mix(0.553, 0.655, smooth((x + 1.45) / 0.5));
  // Its top edge follows the cover in as that narrows. The rest carries straight on and bulges out.
  const panel: Surface = (u, v) => {
    const x = mix(-1.425, -0.79, u) - 0.02 * u * v,
      y = mix(mix(0.462, 0.452, u), top(x), v);
    const past = Math.max(0, x + 1.1),
      wide = coverWidth(x - (past * past) / (past + 0.08), y),
      z = mix(wide, Math.min(wide, flaredWidth(x, y)), smooth((x + 1.05) / 0.15) * v ** 4);
    return [x, y, s * (z + 0.0025 + 0.044 * smooth((x + 1.08) / 0.28) * Math.sin(pi * v) ** 0.6)];
  };
  grid(weave, 48, 16, panel);
  // Its back edge stands clear of the cover, so the air behind the louvres leaves through a wide mouth. A screen closes it.
  const inside = (v: number, x: number): V => {
    const [, y, z] = panel(1, v);
    return [x, y, s * Math.min(Math.abs(z), hollow(x, y, coverWidth(x, y)))];
  };
  // The edge itself is a thin rolled lip.
  grid(graphite, 24, 8, (u, v) => {
    const [x, y, z] = panel(1, u),
      r = 0.0032 * Math.min(1, 12 * u, 12 * (1 - u)) ** 0.5;
    return [x + r * Math.cos(tau * v), y, z + s * (r * Math.sin(tau * v) - 0.0015)];
  }, true);
  grid(weave, 12, 16, (u, v) => {
    const [x, y, z] = panel(0.86, v);
    return along([x, y, z - s * 0.004], inside(v, x + 0.02), u);
  });
  // Each louvre lifts off the panel towards its back edge, and air leaves beneath it.
  const louvre = (i: number, u: number, v: number): V => {
    const x = Math.max(-1.415, ahead + pitch * (i + 0.97 * u));
    const lift = 0.021 * u ** 1.4 * Math.min(1, 9 * v, 9 * (1 - v)) ** 0.6;
    return skin(x - 0.012 * v, mix(0.47, top(x) - 0.016, v), 0.002 + lift);
  };
  for (let i = 0; i < louvres; i++) {
    grid(weave, 12, 20, (u, v) => louvre(i, u, v));
    grid(carbon, 1, 20, (u, v) => {
      const p = louvre(i, 1, v);
      return [p[0] + 0.003 * u, p[1], mix(p[2], s * coverWidth(p[0], p[1]), u)];
    });
  }
  for (const [u, v] of [
    [0.015, 0.1],
    [0.015, 0.9],
    [0.33, 0.95],
    [0.62, 0.05],
    [0.66, 0.95],
    [0.98, 0.08],
    [0.98, 0.92],
  ] as const)
    fastener(panel(u, v), s, 0.004);
}

// Ahead of each cooling exit the flank ends in a raised edge, and air leaves through the slot behind it.
function gill({ grid }: Mesher, s: number) {
  const edge = (u: number, v: number): V => {
    const x = mix(-0.58, -0.262, u) - 0.02 * v,
      y = mix(0.362, 0.5, v);
    return [x, y, s * (flaredWidth(x, y) + 0.001 + 0.046 * smooth(u) * smooth(v / 0.45) * (1 - v ** 4))];
  };
  grid(pearl, 16, 24, edge);
  grid(black, 1, 24, (u, v) => {
    const [x, y, z] = edge(1, v);
    return [x + 0.0005 * u, y, mix(z, s * (flaredWidth(x, y) - 0.004), u)];
  });
}

/** The engine cover, from the airbox to the two cooling exits either side of the tailpipe. */
export function cover(car: Mesher) {
  const { grid } = car;
  const skin = (x: number, v: number, inset = 0, cap?: number): V => {
    const p = coverSkin(x, angle(v), cap),
      middle = 0.36,
      size = Math.hypot(p[1] - middle, p[2]);
    return [x, middle + (p[1] - middle) * (1 - inset / size), p[2] * (1 - inset / size)];
  };
  // The deck's front edge tucks in behind the chassis, and closes the cockpit's opening between the chassis's sides.
  // At its back it climbs to the airbox.
  grid(
    pearl,
    28,
    columns,
    (u, v) => {
      const x = towardsFoot(-1.484, u),
        p = skin(x, v, 0, mix(deck, meet, closing(x)));
      if (u) return [p[0] - (p[1] > 0.7 ? bulge(x, p[2]) : 0), p[1], p[2]];
      const tuck = p[1] > 0.7 ? smooth((Math.abs(p[2]) - 0.1) / 0.03) : 1;
      const [, y, z] = skin(x, v, 0.0015 * tuck);
      return [x - 0.003 * tuck, tuck < 1 ? p[1] : y, tuck < 1 ? p[2] : z];
    },
    true,
  );
  // It carries on forwards under the headrest, so that nothing shows in the gap behind the pad.
  grid(pearl, 4, 48, (u, v) => {
    const z = 0.21 * (2 * v - 1);
    return [mix(-1.525 - z * z, -1.478, u), coverCrown(-1.484, z) - 0.0015, z];
  });
  grid(
    pearl,
    48,
    columns,
    (u, v) => {
      const [x, y, z] = skin(mix(airboxFoot, coverTail, u), v);
      return [x, y, Math.sign(z) * hollow(x, y, Math.abs(z))];
    },
    true,
  );
  // A strip behind the seam shows through where the three surfaces' facets part.
  grid(pearl, 1, columns, (u, v) => skin(airboxFoot + 0.0003 + 0.006 * u, v, 0.0008), true);
  const tail = coverTail,
    run = tail + 1.484;
  grid(black, 4, columns, (u, v) => skin(tail - 0.012 * run * u, v, 0.003 * Math.sin((pi / 2) * u)), true);
  grid(carbon, 12, columns, (u, v) => skin(tail - (0.012 + 0.17 * u) * run, v, 0.003 + 0.006 * u), true);
  grid(
    carbon,
    1,
    columns,
    (u, v) => {
      const [x, y, z] = skin(tail - 0.182 * run, v, 0.009);
      return [x, mix(0.36, y, u), z * u];
    },
    true,
  );
  for (const s of [-1, 1]) {
    outlets(car, s);
    gill(car, s);
    // Along the shut line, which the paint draws.
    for (const [x, y] of [
      [-1.455, 0.61],
      [-1.32, 0.63],
      [-1.44, 0.545],
    ] as const)
      car.fastener([x, y, s * coverWidth(x, y)], s, 0.004);
  }
  // The fin grows out of the spine's ridge and thins to a trailing edge that leans back towards its foot, with one small step.
  grid(paint, 48, 64, (u, v) => {
    const around = 2 * v - 1,
      side = Math.sign(around),
      t = Math.abs(around);
    const x = mix(-1.1, -0.15, u),
      top = sectionAtX(finTop, x)[1]!;
    const half = mix(0.002, 0.008, smooth(u / 0.3)) * mix(1, 0.3, smooth((u - 0.9) / 0.1));
    // Round over the top edge, then straight down inside the cover.
    const bend = (pi / 2) * Math.min(1, t / 0.3);
    const y = t < 0.3 ? top - half * (1 - Math.cos(bend)) : mix(top - half, mix(0.8, 0.48, smooth(u / 0.9)), (t - 0.3) / 0.7);
    const back = 0.045 * Math.min(1.2, (top - y) / 0.21) + 0.018 * smooth((0.668 - y) / 0.004);
    return [x + back * smooth((u - 0.6) / 0.4), y, side * half * Math.sin(bend)];
  });
  airbox(car);
  shoulderBlades(car);
  // It runs down along the fin's top edge.
  for (const s of [-1, 1]) {
    grid(decal, 18, 4, (u, v) => {
      const at = s > 0 ? u : 1 - u;
      return [-0.65 + 0.32 * at, 0.823 + 0.046 * v - 0.046 * at, s * 0.0091];
    });
  }
}
