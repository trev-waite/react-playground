import { station, type Surface, wallWidth } from "./bodywork";
import { frontAxle } from "./car";
import { shell } from "./cornerMesh";
import { alloy, boardCarbon, carbon, graphite, orange, rubber, satin, sidewall, steel, titanium, weave, wheelRing } from "./materials";
import { along, clamp, cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import { type Mesher, stride } from "./mesher";
import { brakeOpening, finStack, rackHeight, rackX, suspensionPose, turningPlate } from "./suspension";
import { frontTyre, hubHeight, rearTyre, slickProfile, wheelCenter } from "./tyres";

// Stationary carbon scroll, referenced to the upright rather than the rim.
// Each row gives x, height, lateral offset, section radii and local lean.
function brakeDuct(car: Mesher, front: boolean, s: number, hub: V, mark: (kind: "duct") => void) {
  const { grid, tube, laminate, lathe } = car;
  const [x, y, z] = hub;
  const drumRadius = 0.194;

  // The feed and return terminate separately in the annular gallery outside
  // the rotating disc. Keep the exit of the bend beyond the 50 mm plane.
  const crown = front ? 0.177 : 0.15;
  const mouth = brakeOpening(front);
  const { width, height } = mouth;
  const vent = (out: boolean) => {
    const side = out ? 1 : -1,
      w = width / 2,
      h = height / 2;
    const offset = front ? -0.048 : -0.032;
    const path = [
      [mouth.x, mouth.y, offset, h, w, 0],
      [mouth.x - 0.008, mouth.y, offset, h + 0.002, w + 0.002, 0],
      [mouth.x - 0.033, mouth.y + 0.008, offset + 0.003, h + 0.002, w + 0.004, 0.09],
      [0.137, front ? 0.108 : 0.097, offset + 0.008, h * 0.84, w + 0.006, 0.37],
      [0.105, front ? 0.129 : 0.118, -0.01, h * 0.65, w + 0.006, 0.79],
      [0.081, front ? 0.15 : 0.136, 0.014, h * 0.49, w + 0.002, 1.06],
      [0.063, crown - 0.008, 0.046, 0.012, 0.024, 1.18],
      [0.055, crown - 0.004, 0.069, 0.009, 0.021, 1.31],
      [0.05, crown, 0.091, 0.008, 0.019, 1.42],
      [0.043, crown, 0.107, 0.008, 0.018, 1.5],
    ];
    const edge = (u: number, v: number, r: number, fold = 0): V => {
      const [a, b, c, ry, rz, tilt] = station(path, u) as [number, number, number, number, number, number];
      const theta = tau * v;
      const rounded = (n: number) => Math.sign(n) * Math.abs(n) ** 0.78;
      const vertical = rounded(Math.sin(theta)),
        across = rounded(Math.cos(theta));
      const rise = (ry + r) * vertical;
      // The mouth narrows downward to clear the pushrod.
      const lateral = (rz + r) * across * (out ? 1 : 1 + 0.3 * vertical * (1 - smooth(u / 0.3)));
      const t = tilt * (1 - smooth((u - 0.64) / 0.36));
      const turn = 1.26 * smooth((u - 0.32) / 0.4);
      const crossX = rise * Math.sin(t);
      return [
        x + side * (a + fold + crossX * Math.cos(turn) + lateral * Math.sin(turn) + (1 - u) ** 4 * 0.008 * across),
        y + b + rise * Math.cos(t) + (out && !front ? 0.055 * (1 - smooth(u / 0.45)) : 0),
        z + s * (c + lateral * Math.cos(turn) - crossX * Math.sin(turn) + 0.007 * vertical * (1 - u) ** 3),
      ];
    };
    grid(weave, 36, 28, (u, v) => edge(u, v, 0), true);
    grid(carbon, 36, 28, (u, v) => edge(u, v, -0.0026), true);
    grid(weave, 6, 28, (u, v) => edge(0, v, 0.0013 * (Math.cos(pi * u) - 1), 0.0013 * Math.sin(pi * u)), true);

    grid(satin, 1, 28, (u, v) => edge(1, v, -0.0026 * u), true);
    for (const f of [-0.49, 0, 0.49]) {
      const v = Math.asin(Math.sign(f) * Math.abs(f) ** (1 / 0.78)) / tau;
      const ends = (u: number) => [edge(u, v, -0.001), edge(u, 0.5 - v, -0.001)] as const;
      if (!out) tube(satin, ...ends(0.037), 0.006, 0.006, 12, 0.29);
      else
        grid(satin, 6, 8, (u, t) => {
          const [a, b] = ends(0.034 + 0.137 * u);
          const p = along(a, b, t);
          p[1] += 0.002 * Math.sin(pi * u);
          return p;
        });
    }
    if (!out) tube(satin, edge(0.041, 0.25, -0.001), edge(0.041, 0.75, -0.001), 0.002, 0.002, 12);
  };
  vent(false);
  vent(true);
  const arc = (m: number, r1: number, r2: number, a: number, b: number) => {
    grid(
      m,
      1,
      64,
      (u, v) => {
        const r = mix(r1, r2, u);
        return [x + r * Math.cos(tau * v), y + r * Math.sin(tau * v), z + s * mix(a, b, u)];
      },
      true,
    );
  };
  arc(weave, 0.069, 0.083, 0.021, 0.009);
  for (const side of [-1, 1]) {
    const pad: V = [x + side * 0.118, y + 0.103, z + s * 0.006];
    tube(satin, pad, [x + side * 0.127, y + 0.102, z - s * 0.023], 0.018, 0.012, 16, 0.72);
    tube(titanium, [x + side * 0.115, y + 0.079, z + s * 0.037], pad, 0.009, 0.008);
  }
  const port = (a: number) =>
    a >= pi ? 0 : smooth((0.4 - Math.abs(Math.acos(Math.abs(Math.cos(a))) - 0.91)) / 0.15);
  grid(
    weave,
    1,
    96,
    (u, v) => {
      const a = tau * v,
        r = mix(0.083, drumRadius - 0.004 - 0.062 * port(a), u);
      return [x + r * Math.cos(a), y + r * Math.sin(a), z + s * mix(0.009, 0.005, u)];
    },
    true,
  );
  arc(alloy, drumRadius - 0.004, drumRadius, 0.005, 0.009);
  // Two tracts over the disc feed the caliper halves. A shroud on the far
  // side ducts the rest through the disc vents.
  const disc = mouth.diameter / 2,
    toward = front ? 1 : -1;
  for (const dz of [0.047, 0.113])
    grid(
      weave,
      28,
      16,
      (u, v) => {
        const a = mix(1.95, 0.62, u),
          r = disc + 0.0125 + 0.0065 * Math.sin(tau * v);
        const w = mix(0.012, 0.017, u) * Math.cos(tau * v);
        return [
          x + toward * r * Math.cos(a),
          y + r * Math.sin(a),
          z + s * (mix(0.083, dz, smooth(u / 0.55)) + w),
        ];
      },
      true,
    );
  const shroud = (m: number, from: number, to: number, a: number, b: number) =>
    grid(m, 4, 56, (u, v) => {
      const r = mix(from, to, u),
        angle = mix(1.85, 4.2, v);
      return [x + toward * r * Math.cos(angle), y + r * Math.sin(angle), z + s * mix(a, b, u)];
    });
  for (const wall of [0, 0.002]) {
    shroud(weave, disc * 0.6, disc - 0.002, 0.056 - wall, 0.057 - wall);
    shroud(weave, disc - 0.002, disc + 0.006, 0.057 - wall, 0.065 - wall);
    shroud(weave, disc + 0.006 + wall, disc + 0.006 + wall, 0.065, 0.1);
    shroud(weave, disc + 0.006, disc - 0.002, 0.1 + wall, 0.108 + wall);
    shroud(weave, disc - 0.002, disc * 0.74, 0.108 + wall, 0.109 + wall);
  }
  for (let i = 0; i < 7; i++) {
    const a = mix(2.05, 4, i / 6),
      r = disc * 0.89;
    const p: V = [x + toward * r * Math.cos(a), y + r * Math.sin(a), z + s * 0.1105];
    tube(graphite, p, [p[0], p[1], p[2] + s * 0.0016], 0.009, 0.0075, 14);
  }
  mark("duct");
  // Curved blade ahead of the drum. It turns tyre wake into the wheel.
  const blade: Surface = (u, v) => {
    const a = mix(front ? 2.42 : 2.2, front ? 4.08 : 3.98, u);
    const r = drumRadius + 0.016 + (front ? 0.044 : 0.056) * v * Math.sin(pi * mix(0.16, 0.86, u));
    return [
      x + r * Math.cos(a),
      y + r * Math.sin(a),
      z + s * (-0.022 - 0.012 * v - 0.016 * Math.sin(pi * u)),
    ];
  };
  laminate(weave, blade, 2, 0.0022, 40, 8);
  for (const u of [0.14, 0.5, 0.86]) {
    const seat = blade(u, 0.1),
      a = Math.atan2(seat[1] - y, seat[0] - x);
    tube(satin, seat, [x + (drumRadius - 0.012) * Math.cos(a), y + (drumRadius - 0.012) * Math.sin(a), z + s * 0.005], 0.005, 0.005, 10, 0.5);
  }
  if (!front) {
    // Behind the axle a plate runs out from beside the diffuser and turns down along the tyre, with two short fins
    // under it. A steep vane and a stack of three fins stand above. All hang from the drum.
    const turned = (inner: number, outer: number, top: number, foot: number, from: number, to: number): Surface => (u, v) => {
      const r = 0.035,
        flat = outer - r - inner,
        drop = top - r - foot;
      const run = v * (flat + (pi / 2) * r + drop);
      const turn = clamp((run - flat) / r, 0, pi / 2);
      const down = Math.max(0, run - flat - (pi / 2) * r);
      return [
        mix(from, to, u),
        top + turningPlate.climb * u - r * (1 - Math.cos(turn)) - down,
        s * (inner + Math.min(run, flat) + r * Math.sin(turn) + 0.2 * down),
      ];
    };
    const { inner, outer, top, from, to } = turningPlate;
    const plate = turned(inner, outer, top, 0.06, from, to);
    const lower = [0.176, 0.146].map((high): Surface => (u, v) => [
      mix(0.11, 0.27, u),
      high + 0.02 * u - 0.016 * v ** 3,
      s * mix(0.374, 0.462, v),
    ]);
    const vane: Surface = (u, v) => [
      mix(0.17, 0.225, u ** 1.6) + 0.03 * v,
      mix(0.259 + 0.04 * (1 - v) ** 3, 0.342 + 0.012 * v, u),
      s * mix(0.388, 0.5, v),
    ];
    const stack = finStack.heights.map((high): Surface => (u, v) => [
      mix(finStack.from, finStack.to, u) + 0.03 * v,
      high + 0.012 * u * u,
      s * mix(finStack.inner, finStack.outer, v),
    ]);
    shell(car, plate, 0.0018, 16, 28);
    for (const surface of lower) shell(car, surface, 0.0018, 2, 8);
    shell(car, vane, 0.0018, 10, 8);
    for (const surface of stack) shell(car, surface, 0.0018, 6, 2);
    tube(satin, [0.2, 0.25, s * 0.49], [0.2, 0.412, s * 0.49], 0.006, 0.006, 12, 0.4);
    for (const u of [0.12, 0.42]) {
      const seat = plate(u, 0.45);
      const a = Math.atan2(seat[1] - y, seat[0] - x);
      tube(satin, seat, [x + (drumRadius - 0.004) * Math.cos(a), y + (drumRadius - 0.004) * Math.sin(a), z + s * 0.014], 0.005, 0.005, 10, 0.5);
    }
  }
  const barrelEnd = 0.126;
  arc(weave, drumRadius, drumRadius, 0.009, barrelEnd);
  arc(carbon, drumRadius - 0.002, drumRadius - 0.002, 0.01, barrelEnd);
  arc(graphite, drumRadius - 0.002, drumRadius, barrelEnd, barrelEnd);
  arc(satin, drumRadius - 0.002, drumRadius - 0.006, barrelEnd, barrelEnd + 0.003);
  arc(weave, drumRadius - 0.006, drumRadius - 0.013, barrelEnd + 0.003, barrelEnd + 0.003);
  arc(graphite, drumRadius - 0.013, drumRadius - 0.014, barrelEnd + 0.003, barrelEnd);
  arc(satin, drumRadius - 0.014, drumRadius - 0.014, barrelEnd, barrelEnd - 0.006);

  for (let j = 0; j < 10; j++) {
    const a = (tau * (j + 0.5)) / 10;
    if (port(a) > 0.15) continue;
    const boss: V = [x + (drumRadius - 0.014) * Math.cos(a), y + (drumRadius - 0.014) * Math.sin(a), z + s * 0.006];
    lathe(
      titanium,
      boss,
      2,
      [
        [0, 0.004],
        [-0.002 * s, 0.004],
        [-0.002 * s, 0.0018],
      ],
      8,
    );
  }
}

export function wheel(car: Mesher, s: number, front = false) {
  const { recordAxle, lathe, grid, tube, ellipsoid, plate, vertices } = car;
  const mark = recordAxle(front, s);
  car.ride = 0;
  const tyre = front ? frontTyre : rearTyre;
  const center: V = [front ? frontAxle : 0, hubHeight(tyre), s * wheelCenter(tyre)];
  const ring = (m: number, profile: [number, number][]) =>
    lathe(
      m,
      center,
      2,
      profile.map(([z, r]) => [s * z, r]),
      112,
    );
  const shoulder = slickProfile(front);
  const inside = shoulder.map(([z, r]): [number, number] => [-z, r]);
  ring(rubber, [...inside, ...shoulder.slice(7, -1).reverse()]);
  mark("carcass");
  ring(sidewall, shoulder.slice(0, 8));
  mark("tread");
  const lip = tyre.rim / 2,
    seat = tyre.seat / 2;
  ring(graphite, [
    [-seat, 0.2314],
    [-seat, 0.247],
    [-lip + 0.002, 0.248],
    [-lip, 0.245],
    [-lip, 0.225],
    [-lip + 0.005, 0.206],
    [seat - 0.026, 0.193],
    [lip - 0.002, 0.209],
    [lip, 0.224],
    [lip, 0.245],
    [lip - 0.002, 0.248],
    [seat, 0.247],
    [seat, 0.2314],
  ]);
  car.wheelHardware = tyre;
  const barrelCenter: V = [0, 0.355, s * 0.757];
  const barrel = (m: number, profile: [number, number][], n = 96) =>
    lathe(
      m,
      barrelCenter,
      2,
      profile.map(([z, r]) => [s * z, r]),
      n,
    );
  barrel(alloy, [
    [0.181, 0.224],
    [0.183, 0.226],
    [0.182, 0.23],
  ]);
  // The rules close the outboard face with a flat disc from the hub to the rim.
  barrel(graphite, [
    [0.146, 0.06],
    [0.152, 0.066],
    [0.156, 0.074],
    [0.159, 0.09],
    [0.167, 0.152],
    [0.166, 0.162],
    [0.16, 0.166],
  ]);
  barrel(wheelRing, [
    [0.164, 0.211],
    [0.18, 0.211],
    [0.185, 0.206],
    [0.186, 0.176],
    [0.183, 0.166],
    [0.168, 0.164],
  ]);
  barrel(alloy, [
    [0.185, 0.174],
    [0.187, 0.175],
    [0.186, 0.177],
  ]);
  for (let i = 0; i < 6; i++) {
    const a = (tau * (i + 0.5)) / 6;
    const eye: V = [0.108 * Math.cos(a), 0.355 + 0.108 * Math.sin(a), s * (0.757 + 0.1622)];
    lathe(
      carbon,
      eye,
      2,
      [
        [s * 0.0006, 0.0085],
        [s * 0.0006, 0],
      ],
      16,
    );
    lathe(
      alloy,
      eye,
      2,
      [
        [0, 0.0105],
        [s * 0.0012, 0.0095],
        [s * 0.0006, 0.0085],
      ],
      16,
    );
  }
  barrel(alloy, [
    [0.14, 0.062],
    [0.16, 0.062],
    [0.163, 0.058],
    [0.163, 0.05],
    [0.156, 0.045],
  ]);
  barrel(
    s > 0 ? orange : titanium,
    [
      [0.154, 0.046],
      [0.169, 0.044],
      [0.173, 0.04],
      [0.173, 0.028],
      [0.16, 0.026],
    ],
    12,
  );
  barrel(titanium, [
    [0.158, 0.027],
    [0.177, 0.024],
    [0.187, 0.015],
    [0.1885, 0.008],
    [0.185, 0.0001],
  ]);
  mark("rim");
  car.wheelHardware = undefined;
  const { hub, foot, head, diff, apex, base, heel, toe } = suspensionPose(front, s, 0);
  brakeDuct(car, front, s, hub, mark);
  mark("drum");
  const [hx, hy, hz] = hub;
  const plane = (z: number) => hz + s * z;
  const spindle = (m: number, points: number[][], n = 48) =>
    lathe(
      m,
      hub,
      2,
      points.map(([z, r]) => [s * z!, r!]),
      n,
    );
  spindle(graphite, [
    [-0.013, 0.024],
    [-0.015, 0.055],
    [0.004, 0.076],
    [0.054, 0.078],
    [0.065, 0.056],
    [0.065, 0.032],
  ]);
  // Forged upright. A continuous web flares into the bearing and the steering boss.
  const web = [
    [base[1] - 0.019, base[0], 0.004, 0.006],
    [base[1] - 0.013, base[0], 0.023, 0.015],
    [base[1], base[0] + 0.012, 0.04, 0.018],
    [mix(base[1], hy, 0.6), hx, 0.068, 0.019],
    [hy - 0.012, hx + 0.021, 0.085, 0.019],
    [hy + 0.016, hx + 0.01, 0.073, 0.018],
    [hy + 0.053, hx, 0.049, 0.017],
    [apex[1] - 0.015, apex[0], 0.026, 0.016],
    [apex[1] + 0.01, apex[0], 0.022, 0.014],
    [apex[1] + 0.019, apex[0], 0, 0],
  ];
  grid(
    titanium,
    36,
    28,
    (u, v) => {
      const [y, x, rx, rz] = station(web, u) as [number, number, number, number];
      const curve = (a: number) => Math.sign(a) * Math.abs(a) ** 0.53;
      return [x + rx * curve(Math.cos(tau * v)), y, plane(0.037 + rz * curve(Math.sin(tau * v)))];
    },
    true,
  );
  for (const end of front ? [apex, base, heel, toe] : [apex, base, toe]) {
    ellipsoid(graphite, end, 0.024, 0.021, 0.023);
    lathe(
      titanium,
      end,
      2,
      [
        [s * 0.005, 0.018],
        [s * 0.018, 0.016],
        [s * 0.02, 0.011],
        [s * 0.02, 0.003],
      ],
      16,
    );
  }
  mark("carrier");
  const radius = brakeOpening(front).diameter * 0.5;
  const calX = hx + (front ? 1 : -1) * (radius - 0.022);
  for (const z of [0.055, 0.109]) {
    const dx = front ? 1 : -1;
    plate(
      graphite,
      [
        [-0.017, -0.052],
        [0.009, -0.061],
        [0.015, 0],
        [0.009, 0.061],
        [-0.017, 0.052],
      ].map(([a, b]) => [calX + dx * a!, hy + b!]),
      plane(z < 0.08 ? 0.0645 : 0.0995),
      0.0027,
    );
    const shape: [number, number][] = [
      [-0.024, -0.055],
      [-0.009, -0.087],
      [0.018, -0.077],
      [0.035, -0.031],
      [0.035, 0.031],
      [0.018, 0.077],
      [-0.009, 0.087],
      [-0.024, 0.055],
    ];
    plate(
      alloy,
      shape.map(([x, y]) => [calX + x * dx, hy + y]),
      plane(z),
      0.017,
    );
    for (const dy of [-0.047, 0, 0.047]) {
      const boss: V = [calX - (dx * 0.005 * Math.abs(dy)) / 0.047, hy + dy, plane(z)];
      const face = z < 0.08 ? -s : s;
      lathe(
        titanium,
        boss,
        2,
        [
          [0, 0.019],
          [face * 0.012, 0.019],
          [face * 0.014, 0.016],
          [face * 0.014, 0.01],
          [face * 0.012, 0.009],
          [face * 0.012, 0],
        ],
        18,
      );
    }
  }
  const out = front ? 1 : -1;
  for (const m of [-1, 1]) {
    const bleed: V = [calX + out * 0.01, hy + m * 0.065, plane(0.112)];
    lathe(
      steel,
      bleed,
      2,
      [
        [0, 0.006],
        [s * 0.009, 0.006],
        [s * 0.01, 0.004],
        [s * 0.012, 0.004],
        [s * 0.012, 0],
      ],
      6,
    );
    const a: V = [calX - out * 0.016, hy + m * 0.04, plane(0.11)];
    const b: V = [calX - out * 0.017, hy + m * 0.02, plane(0.11)];
    tube(alloy, a, b, 0.005);
  }
  for (const y of [-0.047, 0.047]) {
    const x = calX + (front ? 1 : -1) * 0.027;
    tube(graphite, [x, hy + y, plane(0.054)], [x, hy + y, plane(0.12)], 0.009);
    tube(alloy, [calX, hy + y, plane(0.054)], [hx + (front ? 0.047 : -0.047), hy + y * 0.65, plane(0.035)], 0.012);
  }
  mark("carrier", "caliper");
  spindle(titanium, [
    [0.027, 0.026],
    [0.044, 0.044],
    [0.064, 0.045],
    [0.068, 0.074],
    [0.083, 0.078],
    [0.094, 0.057],
    [0.093, 0.042],
    [0.13, 0.041],
    [0.134, 0.036],
    [0.134, 0.025],
    [0.027, 0.026],
  ]);
  spindle(
    alloy,
    [
      [0.118, 0.036],
      [0.145, 0.038],
      [0.15, 0.03],
      [0.15, 0.023],
      [0.118, 0.024],
    ],
    12,
  );
  spindle(
    graphite,
    [
      [0.111, 0.023],
      [0.111, 0],
    ],
    24,
  );
  for (let j = 0; j < 10; j++) {
    const a = (tau * j) / 10;
    const p: V = [hx + 0.062 * Math.cos(a), hy + 0.062 * Math.sin(a), plane(0.09)];
    lathe(
      alloy,
      p,
      2,
      [
        [0, 0.006],
        [0.009 * s, 0.006],
        [0.009 * s, 0],
      ],
      6,
    );
  }
  mark("hub");
  const bore = front ? 0.108 : 0.084;
  spindle(
    boardCarbon,
    [
      [0.066, bore],
      [0.066, radius - 0.002],
      [0.068, radius],
      [0.072, radius],
      [0.072, bore],
      [0.066, bore],
    ],
    80,
  );
  spindle(
    boardCarbon,
    [
      [0.092, bore],
      [0.092, radius],
      [0.096, radius],
      [0.098, radius - 0.002],
      [0.098, bore],
      [0.092, bore],
    ],
    80,
  );
  for (let j = 0; j < 60; j++) {
    const a = (tau * j) / 60;
    grid(
      carbon,
      1,
      8,
      (u, v) => {
        const r = mix(bore, radius - 0.001, u);
        const theta = a + s * (0.059 * u + 0.026 * Math.cos(tau * v));
        return [hx + r * Math.cos(theta), hy + r * Math.sin(theta), plane(0.082 + 0.011 * Math.sin(tau * v))];
      },
      true,
    );
    if (j % 5 === 0) {
      const pos = (r: number): V => [hx + r * Math.cos(a), hy + r * Math.sin(a), plane(0.083)];
      tube(graphite, pos(0.063), pos(bore + 0.006), 0.01, 0.008, 8);
      lathe(
        titanium,
        pos(bore - 0.006),
        2,
        [
          [0, 0.009],
          [0.013 * s, 0.009],
          [0.014 * s, 0.004],
        ],
        10,
      );
    }
  }
  mark("brake");
  if (!front) {
    const axis = unit(minus(hub, diff)),
      x = unit(cross(axis, [0, 1, 0])),
      y = cross(axis, x);
    const length = Math.hypot(...minus(hub, diff));
    const wrap = (m: number, from: number, to: number, r: number, r2 = r, n = 18) => {
      grid(
        m,
        1,
        n,
        (u, v) => {
          const t = mix(from, to, u) / length;
          const a = along(diff, hub, t);
          return a.map((p, i) => p + mix(r, r2, u) * (x[i]! * Math.cos(tau * v) + y[i]! * Math.sin(tau * v))) as V;
        },
        true,
        // The caps reach past both joints, and a negative share would name a moving joint.
        u => clamp(1 - mix(from, to, u) / length),
      );
    };
    wrap(steel, 0, length, 0.014);
    for (const reverse of [false, true]) {
      const end = (t: number) => (reverse ? length - t : t);
      wrap(titanium, end(-0.008), end(0.018), 0.032, 0.035);
      wrap(graphite, end(0.018), end(0.026), 0.035, 0.032);
      for (let j = 0; j < 5; j++) {
        const d = 0.026 + j * 0.009,
          r = 0.031 - 0.003 * j;
        wrap(rubber, end(d), end(d + 0.004), r - 0.005, r);
        wrap(rubber, end(d + 0.004), end(d + 0.009), r, r - 0.008);
      }
      wrap(titanium, end(0.071), end(0.079), 0.016);
      wrap(graphite, end(0.079), end(0.084), 0.015);
    }
    mark("halfshaft");
  }
  // Bonded titanium end fittings with flats, sleeves and exposed pivot pins.
  const link = (a: V, b: V, width: number, flat: number, rooted = false) => {
    const sleeve = (m: number, t: number, u: number, r: number, r2 = r, ratio = 1, n = 16) => {
      car.ride = 1 - t;
      const i = vertices.length;
      tube(m, along(a, b, t), along(a, b, u), r, r2, n, ratio);
      for (let j = i + 9 + (n + 1) * stride; j < vertices.length; j += stride) vertices[j] = 1 - u;
    };
    sleeve(satin, 0.043, 0.953, width, width, flat, 24);
    for (const reverse of rooted ? [true] : [true, false]) {
      const t = (d: number) => (reverse ? 1 - d : d);
      sleeve(titanium, t(0), t(0.05), 0.012, width * 0.96, flat + 0.11);
      sleeve(graphite, t(0.048), t(0.065), width * 1.03, width * 1.02, flat + 0.025);
      sleeve(alloy, t(0.019), t(0.032), 0.014, 0.014, 1, 8);
    }
  };
  car.ride = 1;
  // The joints sit in pockets, so each carbon leg emerges from the skin.
  const socket = (x: number, y: number) => wallWidth(x, y, 0) - 0.02;
  for (const [x, y, z, end, width, part] of front
    ? ([
        // The upper rear leg drops well below the forward one for anti-dive.
        [-3.47, 0.435, socket(-3.47, 0.435), apex, 0.034, "upperWishbone"],
        [-2.87, 0.345, socket(-2.87, 0.345), apex, 0.033, "upperWishbone"],
        [-3.47, 0.285, socket(-3.47, 0.285), base, 0.037, "frontLowerForward"],
        [-2.77, 0.262, socket(-2.77, 0.262), heel, 0.034, "frontLowerRear"],
        [rackX, rackHeight, socket(rackX, rackHeight), toe, 0.019, "trackRod"],
      ] as const)
    : ([
        [-0.432, 0.335, 0.151, apex, 0.038, "upperWishbone"],
        [0.169, 0.365, 0.092, apex, 0.035, "upperWishbone"],
        [-0.47, 0.208, 0.165, base, 0.041, "lowerWishbone"],
        [0.267, 0.238, 0.068, base, 0.038, "lowerWishbone"],
        [0.264, 0.31, 0.076, toe, 0.023, "toeLink"],
      ] as const)) {
    const a: V = [x, y, s * z];
    car.ride = 1;
    if (front) tube(titanium, [x, y, s * (z - 0.034)], a, 0.024, 0.015, 16, 0.6);
    else {
      for (const dx of [-0.014, 0.014]) {
        const support: V = [x + dx, y, s * (z - 0.056)];
        tube(titanium, support, [x + dx, y, s * z], 0.025, 0.015, 16, 0.46);
      }
    }
    ellipsoid(alloy, a, 0.019, 0.017, 0.016);
    lathe(
      titanium,
      a,
      0,
      [
        [-0.02, 0.009],
        [0.02, 0.009],
        [0.02, 0],
      ],
      8,
    );
    const flat = width < 0.025 ? 0.53 : 0.286;
    link(a, end, width, flat, true);
    // The carbon leg flares into the bodywork it comes out of.
    const reach = minus(end, a),
      span = Math.hypot(...reach);
    const up = unit(cross(reach, [0, 1, 0])),
      side = unit(cross(reach, up));
    const at = (u: number) => mix(-0.03, 0.1, u) / span;
    grid(
      weave,
      12,
      32,
      (u, v) => {
        const p = along(a, end, at(u));
        const flare = 0.01 * (1 - smooth((u - 0.2) / 0.8)) ** 2;
        const wide = (width * 1.02 + flare) * Math.cos(tau * v),
          tall = (width * flat * 1.02 + flare) * Math.sin(tau * v);
        return [p[0] + up[0] * wide + side[0] * tall, p[1] + up[1] * wide + side[1] * tall, p[2] + up[2] * wide + side[2] * tall];
      },
      true,
      u => 1 - Math.max(0, at(u)),
    );
    mark("arms", part);
  }
  link(head, foot, 0.019, 0.58);
  car.ride = 0;
  ellipsoid(titanium, foot, 0.015, 0.016, 0.015);
  car.ride = 1;
  mark("pushrod");
}
