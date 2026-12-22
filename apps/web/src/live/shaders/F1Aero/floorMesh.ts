import type { Surface } from "./bodywork";
import { fence, floorHalf, floorPlan, floorTop, keelHalf, ramp } from "./floor";
import { carbon, graphite, satin, titanium, weave } from "./materials";
import { clamp, mix, pi, smooth, table, type V } from "./maths";
import type { Mesher } from "./mesher";

// Skins share the solver's step, keel and expansion curve.
export function floorBody(car: Mesher) {
  const { grid, laminate, tube } = car;
  const { lead, kick, exit, step, wall, corner, skin } = floorPlan;
  const flat = (x: number, v: number): V => [x, step, mix(-1, 1, v) * floorHalf(x)];
  grid(weave, 56, 48, (u, v) => flat(mix(lead, kick, u), v));
  // Between kick and corner the tunnel rises inside the flat outer floor.
  const roof = (x: number, v: number): V => [x, step + ramp(x), mix(-wall, wall, v)];
  grid(weave, 40, 24, (u, v) => roof(mix(kick, exit, u), v));
  for (const s of [-1, 1]) {
    const outer = (u: number, v: number): V => {
      const x = mix(kick, corner, u);
      // The rear corner tucks in ahead of the tyre.
      return [x, step, s * mix(wall, floorHalf(x) - 0.17 * smooth((x + 0.44) / 0.105) ** 2, v)];
    };
    grid(weave, 16, 14, outer);
    grid(weave, 16, 14, (u, v) => {
      const [x, , z] = outer(u, v);
      return [x, floorTop(x, z), z];
    });
    grid(carbon, 1, 14, (u, v) => {
      const [x, y, z] = outer(1, v);
      return [x, mix(y, floorTop(x, z), u), z];
    });
    grid(carbon, 48, 1, (u, v) => {
      const x = mix(kick, exit, u);
      return [x, mix(x < corner ? step : 0.035, step + ramp(x), v), s * wall];
    });
    // Thicken the sidewall behind the corner, with a rolled lower lip.
    laminate(
      weave,
      (u, v) => {
        const x = mix(corner, exit + 0.03, u);
        return [x, mix(0.037, floorTop(x, 0), v), s * (wall + 0.008)];
      },
      2,
      0.007,
      24,
      10,
    );
    laminate(
      weave,
      (u, v) => {
        const x = mix(-0.16, exit - 0.012, u) - 0.05 * u ** 4 * (1 - v);
        return [x, mix(0.03 + 0.02 * u, step + ramp(x), v), s * (fence - 0.012 * (1 - u))];
      },
      2,
      0.0025,
      24,
      8,
    );
    // Upturned outer edge, with a slot ahead of the rear corner.
    grid(weave, 72, 8, (u, v) => {
      const x = mix(lead + 0.02, -0.46, u);
      const roll = pi * v;
      const rise = 0.016 * smooth((x + 1.9) / 0.3);
      return [
        x,
        step + skin / 2 - (skin / 2) * Math.cos(roll) + rise * v,
        s * (floorHalf(x) + 0.009 * Math.sin(roll) - 0.012 * v),
      ];
    });
    // Four L-shaped vanes and their slots turn tyre squirt away from the diffuser.
    for (let i = 0; i < 4; i++) {
      const x0 = -0.805 + 0.092 * i;
      const path = (u: number) => [x0 + 0.1 * u, floorHalf(x0 + 0.1 * u) - 0.128 * (1 - u) ** 2.4] as const;
      laminate(
        weave,
        (u, v) => {
          const [x, z] = path(u);
          return [x - 0.012 * v, floorTop(x, z) + (0.01 + 0.052 * smooth(u / 0.75)) * v, s * (z + 0.01 * v * (1 - u))];
        },
        2,
        0.0016,
        24,
        6,
      );
      grid(graphite, 24, 1, (u, v) => {
        const [x, z] = path(0.92 * u);
        return [x + 0.004 + 0.02 * v * Math.sin(pi * mix(0.12, 0.9, u)), floorTop(x, z) + 0.0008, s * z];
      });
    }
  }
  grid(weave, 72, 48, (u, v) => {
    const [x, , z] = flat(mix(lead, kick, u), v);
    return [x, floorTop(x, z), z];
  });
  grid(weave, 40, 24, (u, v) => {
    const [x, , z] = roof(mix(kick, exit, u), v);
    return [x, floorTop(x, z), z];
  });
  grid(graphite, 1, 24, (u, v) => {
    const [x, y, z] = roof(exit, v);
    return [x, y + skin * u, z];
  });
  grid(carbon, 6, 48, (u, v) => {
    const [x, , z] = flat(lead, v);
    return [x - 0.006 * Math.sin(pi * u), step + (skin * (1 - Math.cos(pi * u))) / 2, z];
  });
  const bib = -2.825;
  // Reference plane: the bib, the body under the chassis and its boat tail.
  const keel = (x: number, v: number): V => {
    const t = 2 * v - 1,
      half = keelHalf(x);
    const z = half * Math.min(1, Math.abs(t) / 0.8);
    const flank = smooth((Math.abs(t) - 0.8) / 0.2);
    const top = x < lead ? 0.028 : step + ramp(x);
    return [x, mix(0.08 * Math.max(0, z - 0.25), top, flank), Math.sign(t) * (z + 0.006 * flank)];
  };
  grid(carbon, 96, 60, (u, v) => keel(mix(bib, exit, u), v));
  grid(weave, 24, 24, (u, v) => {
    const x = mix(bib, lead + 0.03, u);
    return [x, 0.028, mix(-1, 1, v) * (keelHalf(x) + 0.006)];
  });
  for (const x of [bib, exit])
    grid(carbon, 1, 60, (u, v) => {
      const [, y, z] = keel(x, v);
      return [x, mix(y, x < lead ? 0.028 : step + ramp(x), u), z];
    });
  tube(carbon, [-2.71, 0.027, 0], [-2.68, 0.17, 0], 0.009, 0.007, 14, 0.5);
  // Plank, 10 mm thick, with its skid blocks flush in the lower face.
  const plankHalf = table([
    [-2.82, 0.075],
    [-2.56, 0.125],
    [-1.3, 0.125],
    [-0.35, 0.05],
  ]);
  const plank = (x: number, v: number): V => {
    const t = 2 * v - 1;
    return [x, -0.01 * (1 - smooth((Math.abs(t) - 0.96) / 0.04)), plankHalf(x) * clamp(t / 0.96, -1, 1)];
  };
  grid(satin, 48, 50, (u, v) => plank(mix(-2.82, -0.35, u), v));
  for (const x of [-2.82, -0.35])
    grid(satin, 1, 50, (u, v) => {
      const [, y, z] = plank(x, v);
      return [x, y * u, z];
    });
  for (const [x, half] of [
    [-2.57, 0.05],
    [-1.5, 0.05],
    [-0.75, 0.035],
  ] as const)
    for (const s of [-1, 1])
      grid(titanium, 1, 1, (u, v) => [x + (u - 0.5) * 0.13, -0.0104, s * (0.028 + half * v)]);
  // Floor inlet: four strakes under one thick partition.
  for (const s of [-1, 1]) {
    const partition: Surface = (u, v) => [
      mix(-2.17 + 0.05 * (2 * v - 1) ** 2, -2.03, u),
      0.132 + 0.01 * Math.sin(pi * u) - 0.062 * smooth((v - 0.8) / 0.2),
      s * mix(0.318, 0.594, v),
    ];
    laminate(weave, partition, 1, 0.0055, 14, 28);
    for (let i = 0; i < 4; i++) {
      const v0 = 0.12 + 0.2 * i;
      laminate(
        weave,
        (u, v) => {
          const [x, y, z] = partition(mix(0.06, 0.96, u), v0 + 0.08 * u * u);
          return [x, mix(floorPlan.step + floorPlan.skin, y, v), z];
        },
        2,
        0.002,
        12,
        6,
      );
    }
  }
}
