import { haloAt, haloPillar, openingStart, station, type Surface, tub, tubShoulder } from "./bodywork";
import { fixedFrontPlanes } from "./flapMesh";
import { diveSection, diveSpan, endplateWall, footplate, footSkin, tipWidth } from "./frontEndplate";
import { alloy, black, carbon, graphite, orange, pearl, rubber, teal, titanium, weave, wingPaint } from "./materials";
import { clamp, cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import type { Mesher } from "./mesher";
import { headrest, seat } from "./seatMesh";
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
      // It spreads into the wing below and the nose above.
      const flare = (1 - smooth(u / 0.2)) ** 2 + 0.9 * smooth((u - 0.45) / 0.45) ** 2,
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

/** A point round the halo's fairing at `u`, its angle turning from the driver's side over the top, `lift` clear of it. */
function fairingPoint(u: number, angle: number, s: number, lift = 0): V {
  const [x, y, z, half, tall] = haloAt(u);
  const t = unit(minus(haloAt(Math.min(1, u + 0.002)).slice(0, 3) as V, haloAt(Math.max(0, u - 0.002)).slice(0, 3) as V));
  const inward = unit(cross(t, [0, 1, 0])),
    up = cross(inward, t);
  const a = (half + lift) * Math.cos(angle),
    b = (tall + lift) * Math.sin(angle);
  const p: V = [x + a * inward[0] + b * up[0], y + a * inward[1] + b * up[1], z + a * inward[2] + b * up[2]];
  // Its underside stays on the chassis until the rail has climbed clear.
  const seated = smooth((x + 1.85) / 0.11) * smooth(-Math.sin(angle) / 0.5);
  if (seated) p[1] = Math.min(p[1], mix(p[1], tubShoulder(Math.min(p[0], -1.484), Math.min(p[2], 0.272)) - 0.004, seated));
  p[2] *= s;
  return p;
}

// One side of the hoop. Its rail climbs forwards from a foot in the chassis shoulder, beside the driver's head.
function halo({ grid, mark }: Mesher, s: number) {
  grid(weave, 96, 28, (u, v) => fairingPoint(u, tau * v, s), true);
  mark("halo");
  // A thin blade follows the front of the hoop with daylight beneath it, out to two free tips.
  const blade = (u: number, across: number, up: number): V => {
    const at = mix(0.52, 1, u),
      [x, y, z, , tall] = haloAt(at),
      [aheadX, , aheadZ] = haloAt(Math.min(1, at + 0.004)),
      [behindX, , behindZ] = haloAt(at - 0.004);
    const long = Math.hypot(aheadX - behindX, aheadZ - behindZ),
      inward = [(behindZ - aheadZ) / long, (aheadX - behindX) / long] as const;
    // It tapers to each tip from the driver's side.
    const chord = 0.056 * Math.sin((pi / 2) * Math.min(1, 0.06 + u / 0.42)) ** 0.8,
      side = mix(0.012, 0.034, smooth(u / 0.45)) - chord * across;
    const lift = mix(0.009, 0.0155, smooth(u / 0.7)) - 0.005 * across ** 2;
    return [x - inward[0] * side, y + tall + lift + up, s * (z - inward[1] * side)];
  };
  grid(
    weave,
    64,
    24,
    (u, v) => {
      const across = (1 + Math.cos(tau * v)) / 2;
      return blade(u, across, 0.0036 * Math.sin(tau * v) * (1.25 - 0.85 * across) * smooth(u / 0.1 + 0.2));
    },
    true,
  );
  // Slim posts carry it, each in line with the air.
  for (const [at, along, across] of [
    [0.34, 0.03, 0.07],
    [0.988, 0.005, 0.32],
  ] as const)
    grid(weave, 6, 16, (t, v) => {
      const p = blade(at + along * Math.sin(tau * v), 0.45 + across * Math.cos(tau * v), 0);
      return [p[0], p[1] - 0.03 * t, p[2]];
    }, true);
}

// The slim pillar spreads into the hoop above it in a wide Y.
function pillar({ grid, fairing }: Mesher) {
  grid(
    weave,
    40,
    40,
    (u, v) => {
      const [frontX, front, backX, back, half] = station(haloPillar, u) as [number, number, number, number, number];
      const along = (1 + Math.cos(tau * v)) / 2,
        z = half * Math.sin(tau * v) * (1 - 0.25 * Math.cos(tau * v));
      // Its top bends back with the hoop.
      return [mix(backX, frontX, along) + 1.5 * z * z * (1 - u), mix(back, front, along), z];
    },
    true,
  );
  // The camera that watches the driver hangs under the hoop.
  fairing(
    graphite,
    [
      [-2.318, 0.779, 0, 0.011, 0.017],
      [-2.29, 0.776, 0, 0.014, 0.019],
      [-2.262, 0.776, 0, 0.014, 0.019],
    ],
    1,
    0.4,
    black,
  );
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
  // McLaren's teal flash runs along the cockpit's rim, from below the headrest to beside the wheel.
  for (const s of [-1, 1])
    grid(teal, 48, 8, (u, v) => {
      const [x, y, z] = body(mix(0.705, 0.865, u), mix(0.985, 0.985 - 0.15 * Math.sin(pi * u ** 0.7), v), s);
      return [x, y + 0.0012, z + s * 0.0012];
    });
  // Dorsal stripe lies on the nose skin.
  grid(orange, 36, 2, (u, v) => {
    const p = nose(0.14 + 0.65 * u, 0.238 + 0.024 * v);
    return [p[0], p[1] + 0.0015, p[2]];
  });
  // Lift the painted skin clear. The seat and steering stay with the survival cell.
  car.mark("nose");
  headrest(car);
  panel([0, 0.82, 0]);
  car.mark("headrest");
  seat(car);
  grid(carbon, 1, 1, (u, v) => [mix(-2.45, -2.2, u), 0.325, (v - 0.5) * 0.414]);
  car.mark("seat");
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
  car.mark("steering");
  // Stand-ins seen from outside. The detailed cockpit replaces them up close, with the same seat.
  panel([0, 0, 0], "standIn");
  for (const s of [-1, 1]) {
    halo(car, s);
    car.mark("haloBlade");
  }
  pillar(car);
  car.mark("halo");
  panel([0, 0.82, 0]);
  for (const s of [-1, 1]) {
    fixedFrontPlanes(car, s);
    car.mark("front");
    endplate(car, s);
    car.mark("frontPlate");
    for (const v of [flapRoot, flapTip]) {
      const a = frontPoint(2, 0, v, 0, s);
      tube(graphite, frontPoint(1, 0.87, v, 0, s), a, 0.006);
      tube(alloy, [a[0], a[1], a[2] - 0.014], [a[0], a[1], a[2] + 0.014], 0.006);
    }
    // The centre bracket sits on the symmetry plane, so one side draws it.
    for (const v of s > 0 ? [0, 0.35, 0.8] : [0.35, 0.8]) bracket(car, frontPoint(0, 0.88, v, 1, s), frontPoint(1, 0.05, v, 1, s), 0.003);
    for (const v of [0.25, 0.4]) bracket(car, frontPoint(1, 0.9, v, 1, s), frontPoint(2, 0, v, 0, s), 0.005);
    car.mark("front");
    pylon(car, s);
    car.mark("nosePylon");
    panel();
    car.removable = true;
    yield;
    wheel(car, s, true);
    panel([0, 0, 0], "wheels");
    car.removable = false;
  }
}
