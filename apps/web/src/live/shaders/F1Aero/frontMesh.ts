import { coverCrown, haloRail, haloTop, openingStart, station, type Surface, tub } from "./bodywork";
import { frontPlanes } from "./flapMesh";
import { diveSection, diveSpan, endplateWall, footplate, footSkin, tipWidth } from "./frontEndplate";
import { alloy, carbon, graphite, orange, pearl, rubber, titanium, weave, wingPaint } from "./materials";
import { clamp, cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import type { Mesher } from "./mesher";
import { wheel } from "./wheelMesh";
import { flapRoot, flapTip, foil, frontHalf, frontPoint, frontSections, sweep } from "./wings";

function endplate(car: Mesher, s: number) {
  const { laminate, grid, fastener } = car;
  const wall = (u: number, v: number) => endplateWall(u, v, s);
  laminate(wingPaint, wall, 2, 0.003, 56, 24);
  laminate(weave, (u, v) => footplate(u, v, s), 1, footSkin, 44, 36);
  // Cosine spacing resolves the nose radius and the rounded outer corners.
  const blade = (u: number, v: number, face: number): V => {
    const f = (1 - Math.cos(pi * v)) / 2;
    const [x, y] = foil(0, (1 - Math.cos(pi * u)) / 2, 0, face, [diveSection(f)]);
    return [x, y, s * diveSpan(x, y, f)];
  };
  for (const face of [-1, 1])
    grid(weave, 36, 26, (u, v) => {
      const [x, y, z] = blade(u, v, face);
      const h = y + face * 0.0065 * (1 - smooth(v / 0.14)) * Math.sin(pi * u);
      return [x, h, z + s * (tipWidth(x, h) - tipWidth(x, y))];
    });
  grid(carbon, 36, 6, (u, v) => blade(u, 1, 2 * v - 1));
  // Concave radius at the floor of the tunnel.
  grid(weave, 44, 10, (u, v) => {
    const a = wall(u, 0.065),
      b = footplate(u, 0.09, s),
      c = wall(u, 0);
    return [a[0], mix(mix(a[1], c[1], v), b[1], v), mix(mix(a[2], c[2], v), b[2], v)];
  });
  for (const u of [0.15, 0.67, 0.91]) fastener(wall(u, 0.085), s, 0.004);
}

// A hook that carries one element from the one ahead, arched over the slot.
function bracket({ grid, ellipsoid }: Mesher, from: V, to: V, r: number) {
  grid(
    graphite,
    12,
    10,
    (u, v) => {
      const a = pi * u,
        reach = 0.5 - 0.5 * Math.cos(a),
        w = r * Math.cos(tau * v);
      return [
        mix(from[0], to[0], reach) - w * Math.cos(a),
        mix(from[1], to[1], u) + (4 * r + w) * Math.sin(a),
        from[2] + 0.7 * r * Math.sin(tau * v),
      ];
    },
    true,
  );
  for (const p of [from, to]) ellipsoid(alloy, p, 2 * r, r, 1.6 * r);
}

// The nose hangs the wing from its second element on two broad, swept pillars.
function pylon({ grid, ellipsoid }: Mesher, s: number) {
  const z = 0.15,
    v = z / frontHalf,
    { x, c } = frontSections[1]!;
  const seat = (at: number) => frontPoint(1, (at - sweep(v) - x) / c, v, 1, s);
  grid(
    weave,
    28,
    28,
    (u, a) => {
      const flare = (1 - smooth(u / 0.2)) ** 2,
        bend = (pi / 2) * u ** 1.4;
      const at = -4.105 + 0.07 * u + (0.056 + 0.016 * flare + 0.012 * u) * Math.cos(tau * a);
      const off = (0.009 + 0.012 * flare) * Math.sin(tau * a);
      return [
        at,
        mix(seat(at)[1] - 0.002, 0.225, Math.sin(bend)) + off * Math.sin(bend),
        s * (z - 0.085 * (1 - Math.cos(bend)) + off * Math.cos(bend)),
      ];
    },
    true,
  );
  for (const at of [-4.155, -4.055]) {
    const [px, py] = seat(at);
    ellipsoid(titanium, [px, py + 0.008, s * (z + 0.014)], 0.006, 0.004, 0.006);
  }
}

export function* nose(car: Mesher) {
  const { grid, ellipsoid, tube, panel, fairing } = car;
  // Cut the opening out of the crown without pulling the outer shoulder inwards.
  const split = 0.6;
  const body = (u: number, v: number, s: number): V => {
    const end = tub.length - 1;
    const t = u <= split ? (openingStart * u) / split : mix(openingStart, end, (u - split) / (1 - split));
    const [x, top, base, width, edge] = station(tub, t / end) as [number, number, number, number, number];
    const arc = clamp(t - openingStart);
    const gap = arc < 1 ? tub[openingStart + 1]![4]! * Math.sqrt(arc * (2 - arc)) : edge;
    const angle = pi * (v - 0.5) - Math.asin((gap / width) ** (1 / 0.72)) * smooth(2 * v - 1);
    const h = Math.sin(angle),
      w = Math.max(0, Math.cos(angle));
    const mid = mix(base, top, 0.59);
    const y = mid + (h < 0 ? mid - base : top - mid) * Math.sign(h) * Math.abs(h) ** 0.78;
    return [x, y, s * width * w ** 0.72];
  };
  for (const s of [-1, 1]) {
    grid(pearl, 120, 56, (u, v) => body(u, v, s));
    grid(carbon, 1, 56, (u, v) => {
      const [x, y, z] = body(0, v, s);
      return [x, y, u * z];
    });
    grid(weave, 1, 56, (u, v) => {
      const [x, y, z] = body(1, v, s);
      return [x, y, z * u];
    });
    grid(weave, 48, 20, (u, v) => {
      const [x, y, z] = body(mix(split, 1, u), 1, s);
      const roll = Math.min(1, Math.abs(z) / 0.075);
      return [
        x + 0.014 * (1 - roll) * Math.sin(pi * v),
        mix(y, 0.355, v ** 3) - 0.012 * (1 - Math.cos(pi * v)) * (1 - v ** 3),
        z - s * roll * (0.016 * Math.sin(pi * 0.65 * v) + 0.012 * v),
      ];
    });
    yield;
  }
  grid(carbon, 1, 1, (u, v) => [mix(-2.234, -1.484, u), 0.365, (v - 0.5) * 0.414]);
  const nose: Surface = (u, v) => body(split * u, 1 - 2 * Math.abs(v - 0.25), v > 0.25 ? -1 : 1);
  ellipsoid(carbon, [-4.444, 0.17, 0], 0.004, 0.009, 0.038);
  const probe = nose(0.739, 0.25);
  const mast: V = [probe[0] + 0.016, probe[1] + 0.074, 0];
  ellipsoid(graphite, probe, 0.04, 0.008, 0.016);
  tube(carbon, probe, mast, 0.012, 0.006, 16, 0.53);
  tube(titanium, mast, [mast[0] - 0.084, mast[1], 0], 0.006, 0.003, 12);
  for (const u of [0.313, 0.717, 0.881])
    for (const v of [0.126, 0.374]) {
      const seat = nose(u, v);
      ellipsoid(titanium, seat, 0.008, 0.004, 0.006);
    }
  // Dorsal stripe lies on the nose skin.
  grid(orange, 36, 2, (u, v) => {
    const p = nose(0.14 + 0.65 * u, 0.238 + 0.024 * v);
    return [p[0], p[1] + 0.0015, p[2]];
  });
  ellipsoid(graphite, [-1.735, 0.49, 0], 0.115, 0.156, 0.191);
  ellipsoid(carbon, [-1.69, 0.627, 0], 0.092, 0.065, 0.144);
  // Lift the painted skin clear. The steering stays with the survival cell.
  panel([0, 0.82, 0]);
  tube(graphite, [-2.36, 0.46, 0], [-2.188, 0.516, 0], 0.023);
  fairing(
    weave,
    [
      [-2.211, 0.523, 0, 0.059, 0.102],
      [-2.191, 0.523, 0, 0.074, 0.119],
      [-2.169, 0.523, 0, 0.071, 0.116],
    ],
    1,
    0.39,
  );
  fairing(
    carbon,
    [
      [-2.17, 0.54, 0, 0.038, 0.064],
      [-2.165, 0.54, 0, 0.035, 0.062],
    ],
    1,
    0.22,
  );
  for (let i = -4.9; i <= 5; i++) ellipsoid(i < 1 ? alloy : orange, [-2.168, 0.584, 0.009 * i], 0.003, 0.003, 0.003);
  for (const s of [-1, 1]) {
    tube(rubber, [-2.19, 0.47, 0.114 * s], [-2.19, 0.58, 0.114 * s], 0.02);
    tube(orange, [-2.17, 0.5, s * 0.065], [-2.159, 0.5, s * 0.065], 0.012);
    for (const h of [0.5, 0.565]) ellipsoid(alloy, [-2.168, h, s * 0.084], 0.006, 0.009, 0.009);
  }
  // A stand-in seen from outside. The detailed wheel replaces it up close.
  panel([0, 0, 0], false, false, true);
  for (const s of [-1, 1]) {
    tube(graphite, [-1.76, 0.61, 0.105 * s], [-1.87, 0.416, 0.067 * s], 0.027, 0.027, 12, 0.32);
    // One continuous halo arc: out of the engine cover's shoulder, along the
    // cockpit and in to the central pillar.
    grid(
      weave,
      72,
      20,
      (u, v) => {
        const [x, y, z] = station(haloRail, u) as V;
        const a = station(haloRail, Math.max(0, u - 0.001)) as V,
          b = station(haloRail, Math.min(1, u + 0.001)) as V;
        const t = unit(minus(b, a)),
          across = unit(cross(t, [0, 1, 0])),
          up = cross(across, t);
        const root = x > -1.72 ? smooth(1 - (y - coverCrown(x, z)) / 0.085) : 0;
        const r = 0.043 * (1 - 0.55 * smooth((x + 1.46) / 0.26)) * Math.cos(tau * v),
          h = 0.022 * Math.sin(tau * v);
        const px = x + r * across[0] + h * up[0],
          py = y + r * across[1] + h * up[1],
          pz = z + r * across[2] + h * up[2];
        // The leg's edges settle onto the skin, which leaves a fillet either side.
        const settled = root > 0 ? mix(py, coverCrown(px, pz) - 0.003, root * Math.cos(tau * v) ** 2) : py;
        return [px, settled, s * pz];
      },
      true,
    );
  }
  tube(weave, haloTop, [-2.525, 0.62, 0], 0.037, 0.052, 24, 0.44);
  ellipsoid(weave, haloTop, 0.029, 0.024, 0.027);
  panel([0, 0.82, 0]);
  for (const s of [-1, 1]) {
    // Fixed centre and tips carry the flap pivots.
    frontPlanes(car, s, 0, 1, 0);
    frontPlanes(car, s, 0, 1, 1);
    frontPlanes(car, s, 0, flapRoot, 2);
    frontPlanes(car, s, flapTip, 1, 2);
    endplate(car, s);
    for (const v of [flapRoot, flapTip]) {
      const a = frontPoint(2, 0, v, 0, s);
      tube(graphite, frontPoint(1, 0.87, v, 0, s), a, 0.006);
      tube(alloy, [a[0], a[1], a[2] - 0.014], [a[0], a[1], a[2] + 0.014], 0.006);
    }
    // The centre bracket sits on the symmetry plane, so one side draws it.
    for (const v of s > 0 ? [0, 0.35, 0.8] : [0.35, 0.8]) bracket(car, frontPoint(0, 0.88, v, 1, s), frontPoint(1, 0.05, v, 1, s), 0.003);
    for (const v of [0.25, 0.4]) bracket(car, frontPoint(1, 0.9, v, 1, s), frontPoint(2, 0, v, 0, s), 0.005);
    pylon(car, s);
    panel();
    car.removable = true;
    yield;
    wheel(car, s, true);
    panel([0, 0, 0], false, true);
    car.removable = false;
  }
}
