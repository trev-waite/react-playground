import { floorCorner, lipStart } from "./cornerMesh";
import { entry, fence, floorHalf, floorPlan, floorTop, floorUnder, inletEnd, keelHalf, ramp, rampStart, roofCorner, podCrest, slotRoot } from "./floor";
import { carbon, graphite, satin, titanium, weave } from "./materials";
import { clamp, mix, pi, smooth, table, tau, type V } from "./maths";
import type { Mesher } from "./mesher";

// Skins share the solver's step, keel and expansion curve.
export function* floorBody(car: Mesher) {
  const { grid, laminate, tube } = car;
  const { lead, exit, step, wall, corner, skin } = floorPlan;
  const flat = (x: number, v: number): V => {
    const z = mix(-1, 1, v) * (x > lipStart ? slotRoot(x) : floorHalf(x));
    return [x, floorUnder(x, z), z];
  };
  // Columns gather where the inlet's hump rises inside the cell's wall and falls away outboard.
  const across = table([
    [0, 0],
    [0.08, 0.25],
    [0.12, 0.262],
    [0.24, 0.284],
    [0.42, 0.42],
    [1, 0.77],
  ]);
  const ahead = (x: number, v: number): V => {
    const t = 2 * v - 1,
      z = Math.sign(t) * across(Math.abs(t)) * (floorHalf(x) / 0.77);
    return [x, floorUnder(x, z), z];
  };
  const top = ([x, , z]: V): V => [x, floorTop(x, z), z];
  // Just past the lip's start, so its forward edge belongs to the narrow part.
  const behind = lipStart + 1e-6;
  for (const [from, to, rows, cols, skin] of [
    [lead, inletEnd, 42, 72, ahead],
    [inletEnd, lipStart, 24, 48, flat],
    [behind, rampStart, 10, 48, flat],
  ] as const) {
    grid(weave, rows, cols, (u, v) => skin(mix(from, to, u), v));
    grid(weave, rows, cols, (u, v) => top(skin(mix(from, to, u), v)));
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
    grid(carbon, 48, 1, (u, v) => {
      const x = mix(rampStart, exit, u);
      return [x, mix(x < corner ? step : 0.035, step + ramp(x), v), s * wall];
    });
    // Thicken the sidewall behind the corner, with a rolled lower lip.
    laminate(
      weave,
      (u, v) => {
        const x = mix(-0.268, exit + 0.03, u);
        return [x, mix(0.037, podCrest(x) - 0.003, v), s * (wall + 0.008)];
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
      const x = mix(lead + 0.02, lipStart, u);
      const roll = pi * v;
      const rise = 0.016 * smooth((x + 1.9) / 0.3);
      return [
        x,
        step + entry(x) + skin / 2 - (skin / 2) * Math.cos(roll) + rise * v,
        s * (floorHalf(x) + 0.009 * Math.sin(roll) - 0.012 * v),
      ];
    });
    yield;
    floorCorner(car, s);
    yield;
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
  grid(weave, 10, 72, (u, v) => {
    const [x, y, z] = ahead(lead, v);
    const thick = floorTop(x, z) - y;
    return [x - (0.006 + 0.5 * thick) * Math.sin(pi * u), y + (thick * (1 - Math.cos(pi * u))) / 2, z];
  });
  const bib = -2.825;
  // Reference plane: the bib, the body under the chassis and its boat tail.
  const keel = (x: number, v: number): V => {
    const t = 2 * v - 1,
      half = keelHalf(x);
    const z = half * Math.min(1, Math.abs(t) / 0.8);
    const flank = smooth((Math.abs(t) - 0.8) / 0.2);
    const crown = x < lead ? 0.028 : floorUnder(x, half + 0.006) + ramp(x);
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
  // Inside the inlet, four vanes hang from one thick, round-nosed partition
  // between two splitters. Nothing divides the air above the partition.
  for (const s of [-1, 1]) {
    const span = (v: number) => mix(0.345, 0.605, v);
    const camber = (x: number, v: number) => 0.134 + 0.01 * Math.sin(pi * clamp((x + 2.2) / 0.19)) - 0.026 * v ** 3;
    const nose = (v: number) => -2.19 + 0.035 * v * v;
    grid(
      weave,
      40,
      28,
      (u, v) => {
        const t = (1 + Math.cos(tau * u)) / 2,
          half = 0.0175 * 2.6 * (Math.sqrt(t) * (1 - t) + 0.12 * t * (1 - t)) * (1 - 0.4 * v ** 4);
        const x = mix(nose(v), -2.01, t);
        return [x, camber(x, v) + (u < 0.5 ? 1 : -0.5) * half, s * span(v)];
      },
      false,
    );
    // Each vane leans outboard towards its free lower edge.
    for (let i = 0; i < 4; i++) {
      const v0 = 0.13 + 0.185 * i;
      laminate(
        weave,
        (u, v) => {
          const at = v0 + 0.08 * u * u + 0.075 * (1 - v) + 0.02 * Math.sin(pi * v);
          const x = mix(nose(v0) + 0.012, -2.02, u);
          return [x, mix(0.066 + 0.008 * u, camber(x, at), v), s * span(at)];
        },
        2,
        0.002,
        12,
        8,
      );
    }
    // The splitters stand full height, their front edges swept back to the roof's lip.
    for (const [z, flare, end] of [
      [0.345, 0, -2],
      [0.605, 0.05, -1.92],
    ] as const)
      laminate(
        weave,
        (u, v) => {
          const x = mix(mix(-2.19, lead, v ** 1.6), end, u);
          const side = z + flare * u * u;
          return [x, mix(0.062, floorUnder(Math.max(lead, x), side) + 0.004, v), s * side];
        },
        2,
        0.0025,
        20,
        14,
      );
  }
}
