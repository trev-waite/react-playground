import { entry, fence, fencePoint, floorFences, floorHalf, floorPlan, floorTop, keelHalf, ramp, rampStart, roofCorner, shoulderAt, shoulderEnd, shoulderStart, shoulderZ, slotRoot } from "./floor";
import { carbon, graphite, satin, titanium, weave } from "./materials";
import { clamp, mix, pi, smooth, table, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

// Skins share the solver's step, keel and expansion curve.
export function floorBody(car: Mesher) {
  const { grid, laminate, tube } = car;
  const { lead, exit, step, wall, corner, skin, cut } = floorPlan;
  const flat = (x: number, v: number): V => [x, step + entry(x), mix(-1, 1, v) * (x > cut ? slotRoot(x) : floorHalf(x))];
  const top = ([x, , z]: V): V => [x, floorTop(x, z), z];
  // Just past the cut, so the slots' forward edge belongs to the narrow part.
  const behind = cut + 1e-6;
  for (const [from, to, rows] of [
    [lead, cut, 72],
    [behind, rampStart, 10],
  ] as const) {
    grid(weave, rows, 48, (u, v) => flat(mix(from, to, u), v));
    grid(weave, rows, 48, (u, v) => top(flat(mix(from, to, u), v)));
  }
  // From the kick to the corner the tunnel rises inside the flat outer floor.
  const roof = (x: number, v: number): V => [x, step + ramp(x), mix(-wall, wall, v)];
  grid(weave, 40, 24, (u, v) => roof(mix(rampStart, exit, u), v));
  for (const s of [-1, 1]) {
    const outer = (u: number, v: number): V => {
      const x = mix(rampStart, corner, u);
      return [x, step, s * mix(wall, slotRoot(x), v)];
    };
    grid(weave, 16, 14, outer);
    grid(weave, 16, 14, (u, v) => top(outer(u, v)));
    grid(carbon, 1, 14, (u, v) => {
      const [x, y, z] = outer(1, v);
      return [x, mix(y, floorTop(x, z), u), z];
    });
    grid(carbon, 48, 1, (u, v) => {
      const x = mix(rampStart, exit, u);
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
        // Full depth, its foot turned in along the road.
        const x = mix(-0.3, exit - 0.012, u) + 0.012 * u ** 4 * (1 - v);
        const foot = 0.018 * clamp(1 - v / 0.12) ** 2;
        return [x, mix(0.032, step + ramp(x), v), s * (fence - 0.012 * (1 - u) + 0.01 * u * (1 - v) - foot)];
      },
      2,
      0.0025,
      30,
      24,
    );
    // Rounded outer edge, rolling up towards the fences.
    grid(weave, 72, 8, (u, v) => {
      const x = mix(lead + 0.02, cut, u);
      const roll = pi * v;
      const rise = 0.016 * smooth((x + 1.9) / 0.3);
      return [
        x,
        step + entry(x) + skin / 2 - (skin / 2) * Math.cos(roll) + rise * v,
        s * (floorHalf(x) + 0.009 * Math.sin(roll) - 0.012 * v),
      ];
    });
    // The floor's trailing lip lifts into the first slot.
    laminate(
      weave,
      (u, v) => {
        const z = mix(slotRoot(cut), floorHalf(cut) - 0.012, v);
        return [cut - 0.05 + 0.062 * u, step + skin - 0.004 + 0.02 * u * u * (1 + 0.6 * v), s * z];
      },
      1,
      0.003,
      8,
      14,
    );
    // A strip along the floor's edge line carries both fences to the corner.
    laminate(
      carbon,
      (u, v) => {
        const x = mix(cut - 0.01, corner - 0.002, u);
        return [x, step + 0.003, s * (floorHalf(x) - 0.005 - 0.024 * v)];
      },
      1,
      0.0028,
      24,
      2,
    );
    for (const panel of floorFences)
      laminate(
        weave,
        (u, v) => {
          const [x, y, z] = fencePoint(panel, u, v);
          return [x, y, s * z];
        },
        2,
        0.0025,
        36,
        12,
      );
    // Three louvres, each ramping up to a rounded lip over an opening. The slots'
    // inner wall peaks beside each lip, then drops to where the next one starts.
    const louvres = [
      [-0.7, 0.026, 0],
      [-0.6, 0.034, 1],
      [-0.5, 0.042, 1],
    ] as const;
    const chord = 0.088;
    const root = (x: number) => {
      const i = clamp(Math.floor((x - cut) / 0.1), 0, 2);
      const [x0, lift] = louvres[i]!;
      const t = (x - x0) / chord;
      const next = i < 2 ? 0.02 : 0.05;
      return floorTop(x, slotRoot(x)) + 0.004 + (t < 1 ? Math.max(0, lift * smooth(t)) : mix(lift, next, smooth((t - 1) * 1.4)));
    };
    laminate(
      weave,
      (u, v) => {
        const x = mix(cut, corner, u);
        return [x, mix(step - 0.004, root(x), v), s * (slotRoot(x) + 0.004 + 0.006 * v * v)];
      },
      2,
      0.003,
      72,
      6,
    );
    for (const [x0, lift, beside] of louvres) {
      const panel = floorFences[beside]!;
      const blade = (u: number, v: number): V => {
        const x = x0 + 0.042 * u ** 1.8 + chord * v;
        const [, , edge] = fencePoint(panel, clamp((x - panel.x0) / (panel.x1 - panel.x0)), 0.5);
        const crest = mix(lift, 0.55 * lift + 0.004, smooth(u)) - 0.008 * Math.sin(pi * u);
        return [x, step + 0.008 + (crest + 0.008) * smooth(v), s * mix(slotRoot(x), edge - 0.004, u)];
      };
      laminate(weave, blade, 1, 0.0026, 28, 12);
      // The lip rolls under into a blunt trailing edge.
      grid(
        weave,
        28,
        12,
        (u, v) => {
          const [x, y, z] = blade(u, 1);
          return [x + 0.0065 * Math.cos(tau * v), y - 0.0035 + 0.006 * Math.sin(tau * v), z];
        },
        true,
      );
    }
    // Behind them the floor rises off the diffuser's shoulder to a peak at the
    // slots' wall, and sweeps down along the tyre.
    laminate(
      weave,
      (u, v) => {
        const x = mix(-0.415, -0.2, u) + 0.035 * v * (1 - u);
        const peak = 0.05 * v * (1 - smooth((u - 0.12) / 0.8));
        return [x, floorTop(x, 0.5) + 0.004 + peak + 0.03 * smooth(u) * (1 - v), s * mix(wall + 0.004, 0.488 - 0.05 * u * u, v)];
      },
      1,
      0.003,
      24,
      12,
    );
    // The diffuser's shoulder swells ahead of the tyre and ends in an open mouth.
    const shoulder = (u: number, v: number): V => {
      const x = mix(shoulderStart, shoulderEnd, u);
      const { half, rise } = shoulderAt(x);
      const z = shoulderZ - half * Math.cos(pi * v);
      return [x, floorTop(x, z) - 0.004 + rise * Math.sin(pi * v), s * z];
    };
    laminate(weave, shoulder, 2, 0.002, 32, 28);
    // The roof turns down into the sidewall round a wide corner.
    grid(weave, 32, 8, (u, v) => {
      const x = mix(rampStart, exit, u);
      const r = roofCorner(x),
        turn = (pi / 2) * v;
      return [x, step + ramp(x) - r * (1 - Math.cos(turn)), s * (wall - r * (1 - Math.sin(turn)))];
    });
  }
  grid(weave, 40, 24, (u, v) => top(roof(mix(rampStart, exit, u), v)));
  grid(graphite, 1, 24, (u, v) => {
    const [x, y, z] = roof(exit, v);
    return [x, y + skin * u, z];
  });
  grid(carbon, 8, 48, (u, v) => {
    const [x, y, z] = flat(lead, v);
    return [x - 0.012 * Math.sin(pi * u), y + (skin * (1 - Math.cos(pi * u))) / 2, z];
  });
  const bib = -2.825;
  // Reference plane: the bib, the body under the chassis and its boat tail.
  const keel = (x: number, v: number): V => {
    const t = 2 * v - 1,
      half = keelHalf(x);
    const z = half * Math.min(1, Math.abs(t) / 0.8);
    const flank = smooth((Math.abs(t) - 0.8) / 0.2);
    const crown = x < lead ? 0.028 : step + entry(x) + ramp(x);
    return [x, mix(0.08 * Math.max(0, z - 0.25), crown, flank), Math.sign(t) * (z + 0.006 * flank)];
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
  // Floor inlet: four strakes under one thick, round-nosed partition.
  for (const s of [-1, 1]) {
    const span = (v: number) => mix(0.318, 0.6, v);
    const camber = (x: number, v: number) =>
      0.134 + 0.012 * Math.sin(pi * clamp((x + 2.2) / 0.19)) - 0.062 * smooth((v - 0.8) / 0.2);
    const nose = (v: number) => -2.2 + 0.05 * (2 * v - 1) ** 2;
    grid(
      weave,
      40,
      28,
      (u, v) => {
        const t = (1 + Math.cos(tau * u)) / 2,
          half = 0.0175 * 2.6 * (Math.sqrt(t) * (1 - t) + 0.12 * t * (1 - t)) * (1 - 0.45 * smooth((v - 0.7) / 0.3));
        const x = mix(nose(v), -2.01, t);
        return [x, camber(x, v) + (u < 0.5 ? 1 : -0.5) * half, s * span(v)];
      },
      false,
    );
    for (let i = 0; i < 4; i++) {
      const v0 = 0.12 + 0.2 * i;
      laminate(
        weave,
        (u, v) => {
          const across = v0 + 0.08 * u * u - 0.05 * (1 - u) * Math.sin(pi * v);
          const x = mix(nose(v0) + 0.012, -2.035, u);
          return [x, mix(floorTop(x, 0.5) - 0.004, camber(x, across), v), s * span(across)];
        },
        2,
        0.002,
        12,
        8,
      );
    }
  }
}
