import { station, type Surface } from "./bodywork";
import { fencePoint, floorFences, floorHalf, floorPlan, floorTop, podBase, podCrest, podFlank, podInside, podShape, podSpan, slotRoot } from "./floor";
import { carbon, weave } from "./materials";
import { clamp, cross, minus, mix, pi, smooth, table, tau, unit, type V } from "./maths";
import type { Mesher } from "./mesher";

/** Where the full-width floor hands over to the lip that ends at the first slot. */
export const lipStart = -0.8;

// The slots' inner wall climbs from the floor in one clean line, past the three lips to a peak ahead of the tyre.
const peak = -0.312;
const wallTop = table([
  [floorPlan.cut, 0.058],
  [-0.622, 0.098],
  [-0.488, 0.109],
  [-0.368, 0.123],
  [-0.34, 0.136],
  [peak, 0.152],
]);

// Four sheets step back across the slots: the floor's own trailing lip, then
// three slats. Each slat falls from a rolled lip on the wall to pass under the
// next one. Outboard its front edge hooks forward and turns down into a flank
// on the floor's edge, and a notch parts the two behind. Stations run from the
// wall to the edge: the front edge's x, height and share of the slots' width,
// then the rear edge's. The last slat climbs to the floor's rear edge instead,
// cut back outboard to clear the tyre when the body rides high.
const sheets = [
  [
    [lipStart, 0.0592, 0, -0.637, 0.064, 0],
    [lipStart, 0.0592, 0.3, -0.64, 0.065, 0.3],
    [lipStart, 0.0592, 0.56, -0.65, 0.068, 0.56],
    [lipStart, 0.0596, 0.78, -0.663, 0.074, 0.74],
    [lipStart, 0.075, 0.94, -0.706, 0.083, 0.88],
    [lipStart, 0.065, 1.019, -0.708, 0.07, 0.935],
    [lipStart, 0.0527, 1.015, -0.712, 0.053, 0.945],
  ],
  [
    [-0.622, 0.093, 0, -0.5, 0.065, 0],
    [-0.617, 0.092, 0.3, -0.502, 0.065, 0.3],
    [-0.618, 0.09, 0.55, -0.513, 0.066, 0.56],
    [-0.645, 0.088, 0.72, -0.529, 0.071, 0.74],
    [-0.684, 0.087, 0.89, -0.582, 0.085, 0.89],
    [-0.705, 0.074, 0.985, -0.566, 0.073, 0.92],
    [-0.715, 0.053, 1, -0.548, 0.053, 0.925],
  ],
  [
    [-0.488, 0.104, 0, -0.382, 0.066, 0],
    [-0.483, 0.103, 0.3, -0.384, 0.066, 0.3],
    [-0.484, 0.1, 0.55, -0.392, 0.069, 0.56],
    [-0.508, 0.096, 0.72, -0.405, 0.076, 0.74],
    [-0.538, 0.092, 0.89, -0.5, 0.092, 0.91],
    [-0.552, 0.077, 0.985, -0.475, 0.077, 0.985],
    [-0.56, 0.053, 1, -0.435, 0.053, 1],
  ],
  [
    [-0.368, 0.117, 0, peak, 0.15, 0],
    [-0.367, 0.114, 0.3, -0.339, 0.123, 0.3],
    [-0.364, 0.111, 0.6, -0.34, 0.119, 0.6],
    [-0.359, 0.106, 0.84, -0.34, 0.115, 0.84],
    [-0.355, 0.101, 0.95, -0.34, 0.109, 0.96],
  ],
];

const spread = (x: number, share: number) => mix(slotRoot(x), floorHalf(x) - 0.004, share);

function sheetPoint(index: number, u: number, v: number): V {
  const [x0, y0, z0, x1, y1, z1] = station(sheets[index]!, v) as [number, number, number, number, number, number];
  const climbs = index % 3 === 0;
  const x = mix(x0, x1, u);
  return [x, mix(y0, y1, climbs ? u ** 1.7 : 1 - (1 - u) ** 1.4), spread(x, mix(z0, z1, climbs ? u * u : u ** 3))];
}

/** The floor's rear corner on side `s`: its slots, the fences on its edge and the diffuser's shoulder beside them. */
export function floorCorner({ grid, laminate }: Mesher, s: number) {
  const { step, skin, wall, corner, cut } = floorPlan;
  const mirror = ([x, y, z]: V): V => [x, y, s * z];

  /** A thin sheet with rounded edges, thickened along its own normal. */
  function shell(surface: Surface, r: number, rows: number, cols: number) {
    const normal = (u: number, v: number) => {
      const near = 1e-3;
      const du = minus(surface(Math.min(1, u + near), v), surface(Math.max(0, u - near), v));
      const dv = minus(surface(u, Math.min(1, v + near)), surface(u, Math.max(0, v - near)));
      return unit(cross(du, dv));
    };
    const offset = (p: V, n: V, by: number): V => [p[0] + n[0] * by, p[1] + n[1] * by, p[2] + n[2] * by];
    for (const side of [-r, r]) grid(weave, rows, cols, (u, v) => mirror(offset(surface(u, v), normal(u, v), side)));
    for (const end of [0, 1])
      for (const chordwise of [true, false])
        grid(weave, chordwise ? rows : cols, 4, (t, v) => {
          const at = (q: number): [number, number] => (chordwise ? [t, q] : [q, t]);
          const p = surface(...at(end));
          const out = unit(minus(p, surface(...at(end ? 0.99 : 0.01))));
          return mirror(offset(offset(p, normal(...at(end)), r * Math.cos(pi * v)), out, r * Math.sin(pi * v)));
        });
  }

  for (const index of sheets.keys()) shell((u, v) => sheetPoint(index, u, v), 0.0028, 14, 36);
  // Each slat's front edge rolls into a fat round lip, which thins away past its hook.
  for (const index of [1, 2, 3]) {
    const reach = index < 3 ? 0.66 : 1;
    grid(
      weave,
      40,
      12,
      (u, v) => {
        const at = u * reach;
        const p = sheetPoint(index, 0, at);
        const line = unit(minus(sheetPoint(index, 0, Math.min(1, at + 0.005)), sheetPoint(index, 0, Math.max(0, at - 0.005))));
        const across = unit(cross(line, [0, 1, 0])),
          up = cross(across, line);
        const r = mix(0.0062, 0.0028, smooth((u - 0.55) / 0.45));
        const [a, b] = [r * Math.cos(tau * v), r * Math.sin(tau * v)];
        return mirror([p[0] + a * across[0] + b * up[0], p[1] + a * across[1] + b * up[1], p[2] + a * across[2] + b * up[2]]);
      },
      true,
    );
  }
  for (const panel of floorFences) laminate(weave, (u, v) => mirror(fencePoint(panel, u, v)), 2, 0.0025, 30, 12);

  // Behind the corner the floor's rear edge runs from the diffuser's sidewall to
  // a square step, and stands up from there to the wall's peak.
  const inner = (x: number) => mix(0.44, 0.405, smooth((x - cut) / 0.35));
  const tail = (z: number) => mix(-0.285, peak, clamp((z - inner(-0.285)) / (slotRoot(peak) - inner(-0.285))));
  laminate(
    weave,
    (u, v) => {
      const x = mix(cut, peak, u);
      const foot = step + (wallTop(x) - step) * smooth((x - corner) / (peak - corner)) * 0.9;
      return [x, mix(foot, wallTop(x), v), s * (slotRoot(x) + 0.002)];
    },
    2,
    0.0028,
    48,
    4,
  );
  // Inboard of the wall the floor sweeps up to meet its top edge.
  const sweep = (u: number, v: number): V => {
    const share = v ** 2.2;
    const x = mix(cut, mix(-0.285, peak, share), u);
    const z = mix(inner(x), slotRoot(x), share);
    const base = floorTop(x, z);
    const height = wallTop(clamp(x + 0.027 * (1 - share) * -u, cut, peak));
    const square = smooth(share / 0.07) * (0.93 + 0.07 * share);
    return [x, mix(base - 0.002 + 0.0024 * smooth(share / 0.02), height, mix(share ** 3, square, smooth((x + 0.56) / 0.25))), z];
  };
  grid(weave, 30, 32, (u, v) => mirror(sweep(u, v)));
  const lip = 0.005;
  grid(carbon, 6, 32, (u, v) => {
    const [x, y, z] = sweep(1, v);
    return [mix(corner, x, u), mix(step, y - lip, u), s * z];
  });
  grid(weave, 6, 32, (u, v) => {
    const [x, y, z] = sweep(1, v);
    return [x + (lip / 2) * Math.sin(pi * u), y - (lip / 2) * (1 - Math.cos(pi * u)), s * z];
  });
  const ledge = (u: number, v: number): V => {
    const z = mix(wall, inner(-0.285), v);
    return [mix(corner, mix(podSpan.scoop + 0.002, tail(z), smooth((z - 0.368) / 0.037)), u), step, s * z];
  };
  for (const rise of [0, skin]) grid(weave, 8, 10, (u, v) => {
    const [x, y, z] = ledge(u, v);
    return [x, y + rise, z];
  });
  grid(carbon, 1, 10, (u, v) => {
    const [x, y, z] = ledge(1, v);
    return [x, y + skin * u, z];
  });

  // The shoulder swells out of the floor over the diffuser's sidewall, then its
  // flank scoops back in to the wall behind. Its crown runs on as the
  // diffuser's top until the roof below catches up.
  const { start, scoop, end } = podSpan;
  grid(weave, 52, 28, (u, v) => {
    const x = mix(start, mix(scoop - 0.02, scoop, smooth(v * 2)), u);
    const turn = (pi / 2) * v;
    const { half, flare } = podFlank(x);
    const drop = Math.cos(turn) ** (2 / podShape);
    const base = floorTop(x, 0.5) - 0.002;
    // Its foot stays clear of the hollow under the step.
    const reach = inner(x) - 0.002 + 3 * Math.max(0, corner - x);
    return mirror([x, mix(base, podCrest(x), drop), Math.min(reach, podBase + half * Math.sin(turn) ** (2 / podShape) + flare * (1 - drop) ** 5)]);
  });
  grid(weave, 60, 18, (u, v) => {
    const x = mix(start, end, u);
    const z = mix(podInside(x), podBase, v);
    return mirror([x, mix(floorTop(x, z) + 0.0004, podCrest(x), smooth(v)), z]);
  });
  grid(weave, 32, 3, (u, v) => {
    const x = mix(scoop - 0.02, end, u);
    return mirror([x, podCrest(x), mix(podBase, wall + 0.0145, v)]);
  });
}
