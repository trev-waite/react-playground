import { coverShape, engineCover, station, type Surface } from "./bodywork";
import { floorBody } from "./floorMesh";
import { nose } from "./frontMesh";
import { alloy, carbon, decal, graphite, ground, lamp, orange, paint, pearl, rearPaint, titanium, weave } from "./materials";
import { mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";
import { sidepod } from "./sidepodMesh";
import { slices } from "./slices";
import { wheel } from "./wheelMesh";
import { endplateBeam, rearEndplate, rearPoint, span } from "./wings";

/** Builds the whole car behind the flaps, one part between yields. */
export function* chassisSteps(car: Mesher) {
  const { panel, fairing, plate, grid, tube, lathe, ellipsoid, laminate, fastener } = car;
  yield* nose(car);
  panel();
  floorBody(car);
  yield;
  for (const s of [-1, 1]) {
    panel();
    sidepod(car, s);
    panel([0, 0.21, 1.02 * s]);
    yield;
  }
  fairing(pearl, engineCover, 1, coverShape);
  plate(
    paint,
    [
      [-1.453, 0.782],
      [-1.382, 0.968],
      [-1.205, 0.963],
      [-0.44, 0.868],
      [-0.201, 0.827],
      [-0.157, 0.812],
      [-0.152, 0.719],
      [-0.096, 0.49],
      [-0.51, 0.475],
      [-1.347, 0.581],
    ],
    0,
    0.018,
  );
  fairing(
    graphite,
    [
      [-1.493, 0.868, 0, 0.101, 0.128],
      [-1.363, 0.858, 0, 0.111, 0.128],
      [-1.04, 0.79, 0, 0.09, 0.094],
      [-0.718, 0.686, 0, 0.071, 0.058],
      [-0.415, 0.562, 0, 0.046, 0.028],
      [-0.191, 0.484, 0, 0.018, 0.01],
    ],
    1,
    0.88,
    graphite,
    0.24,
  );
  // Rounded triangular airbox lip and duct, split by two raked struts.
  const lip = [
    [-1.493, 0.101, 0.128],
    [-1.509, 0.097, 0.123],
    [-1.516, 0.087, 0.109],
    [-1.498, 0.078, 0.097],
    [-1.44, 0.072, 0.09],
  ];
  const throat: Surface = (u, v) => {
    const [x, ry, rz] = station(lip, u) as V;
    const a = tau * v,
      round = (n: number) => Math.sign(n) * Math.abs(n) ** 0.88;
    return [x, 0.868 + ry * round(Math.sin(a)), rz * round(Math.cos(a)) * (1 - 0.24 * Math.sin(a))];
  };
  grid(carbon, 24, 64, throat, true);
  for (const s of [-1, 1]) tube(carbon, [-1.49, 0.79, 0.045 * s], [-1.47, 0.945, 0.02 * s], 0.007, 0.006, 12, 0.6);
  for (const s of [-1, 1]) {
    grid(decal, 18, 4, (u, v) => [
      -0.959 + 0.459 * (s > 0 ? u : 1 - u),
      0.83 + 0.066 * v - 0.04 * (s > 0 ? u : 1 - u),
      s * 0.0101,
    ]);
  }
  tube(carbon, [-1.446, 0.95, 0], [-1.446, 1.06, 0], 0.019);
  tube(graphite, [-1.446, 1.063, -0.131], [-1.446, 1.063, 0.131], 0.026, 0.026, 20, 0.78);
  tube(orange, [-1.446, 1.063, -0.033], [-1.446, 1.063, 0.033], 0.027, 0.027, 20, 0.8);
  panel([0.4, 0.8, 0]);
  fairing(
    weave,
    [
      [-0.427, 0.278, 0, 0.22, 0.157],
      [-0.069, 0.29, 0, 0.196, 0.155],
      [0.189, 0.279, 0, 0.123, 0.132],
      [0.339, 0.269, 0, 0.097, 0.094],
      [0.535, 0.253, 0, 0.072, 0.075],
    ],
    1,
    0.62,
  );
  panel([0, 0, 0], true);
  // The outlet clears the gearbox crown and the bore terminates inside the collector.
  const pipe: V = [0, 0.493, 0];
  lathe(weave, pipe, 0, [
    [-0.018, 0.104],
    [0.083, 0.086],
    [0.118, 0.072],
    [0.121, 0.063],
  ]);
  lathe(
    titanium,
    pipe,
    0,
    [
      [0.089, 0.067],
      [0.137, 0.063],
      [0.251, 0.062],
      [0.301, 0.062],
      [0.302, 0.061],
      [0.302, 0.0595],
      [0.298, 0.059],
      [0.27, 0.059],
    ],
    96,
  );
  lathe(
    carbon,
    pipe,
    0,
    [
      [0.27, 0.059],
      [0.195, 0.057],
      [0.161, 0.051],
      [0.159, 0.05],
      [0.159, 0.0001],
    ],
    96,
  );
  for (const x of [0.138, 0.236])
    lathe(alloy, pipe, 0, [
      [x, 0.062],
      [x + 0.001, 0.064],
      [x + 0.004, 0.064],
      [x + 0.005, 0.062],
    ]);
  fairing(
    carbon,
    [
      [0.491, 0.257, 0, 0.074, 0.078],
      [0.538, 0.255, 0, 0.075, 0.071],
      [0.561, 0.255, 0, 0.071, 0.066],
    ],
    1,
    0.26,
  );
  fairing(
    pearl,
    [
      [0.559, 0.255, 0, 0.068, 0.061],
      [0.565, 0.255, 0, 0.065, 0.058],
    ],
    1,
    0.32,
    pearl,
  );
  const light: V = [0, 0.255, 0];
  lathe(graphite, light, 0, [
    [0.565, 0.051],
    [0.571, 0.049],
    [0.573, 0.045],
    [0.573, 0.002],
  ]);
  for (let row = -3; row <= 3; row++)
    for (let col = -3; col <= 3; col++)
      if (row * row + col * col <= 10)
        ellipsoid(lamp, [0.574, 0.255 + row * 0.012, col * 0.012], 0.003, 0.004, 0.004);
  for (const side of [-1, 1])
    for (const y of [0.207, 0.303]) ellipsoid(titanium, [0.561, y, side * 0.056], 0.003, 0.004, 0.004);
  car.removable = true;
  for (const s of [-1, 1]) {
    // Swept pylons from the gearbox to the mainplane.
    grid(
      weave,
      28,
      32,
      (u, v) => {
        const t = (1 - Math.cos(tau * v)) / 2;
        const x = mix(0.068, 0.284, u) + 0.116 * t - 0.021 * Math.sin(pi * u);
        const y = mix(0.305, 0.737 + 0.01 * t, u);
        return [x, y, s * (0.104 + 0.011 * u + 0.013 * Math.sin(tau * v) * (1.32 - 0.75 * t))];
      },
      true,
    );
    laminate(
      rearPaint,
      (u, v) => {
        const [x, base, top] = station(rearEndplate, u) as V;
        const y = mix(base, top, v);
        return [x, y, s * endplateBeam(y)];
      },
      2,
      0.005,
      40,
      40,
    );
    // Carbon stays turn inboard below the endplates and seat in the crash structure.
    const stay = [
      [0.4, 0.262, 0.052, 0.055, 0.008],
      [0.44, 0.262, 0.14, 0.06, 0.009],
      [0.48, 0.264, 0.24, 0.066, 0.008],
      [0.51, 0.268, 0.345, 0.07, 0.006],
      [0.514, 0.278, 0.368, 0.07, 0.005],
      [0.514, 0.296, 0.37, 0.07, 0.004],
    ];
    grid(
      weave,
      42,
      32,
      (u, v) => {
        const [x, y, z, chord, thick] = station(stay, u) as [number, number, number, number, number];
        const turn = (pi / 2) * smooth((u - 0.56) / 0.34);
        const normal = thick * Math.sin(tau * v) * (1 + 0.35 * Math.cos(tau * v));
        return [x - chord * Math.cos(tau * v), y + normal * Math.cos(turn), s * (z - normal * Math.sin(turn))];
      },
      true,
    );
    const hinge = rearPoint(2, 1, span / 2, 0, 0);
    tube(alloy, [hinge[0], hinge[1], s * (span / 2 - 0.015)], [hinge[0], hinge[1], s * (span / 2 + 0.012)], 0.008);
    for (const [x, y] of [
      [hinge[0], hinge[1]],
      [0.28, 0.79],
      [0.4, 0.79],
      [0.5, 0.34],
    ] as const)
      fastener([x, y, s * (endplateBeam(y) + 0.004)], s, 0.008);
    tube(graphite, [0.735, 0.69, s * endplateBeam(1)], [0.735, 0.868, s * endplateBeam(1)], 0.008);
    tube(lamp, [0.74, 0.698, s * endplateBeam(1)], [0.74, 0.86, s * endplateBeam(1)], 0.005);
  }
  grid(
    weave,
    24,
    24,
    (u, v) => [
      0.289 + 0.046 * Math.cos(tau * v) * (1 - 0.46 * u) + 0.013 * u,
      mix(0.736, 0.925, u),
      0.009 * Math.sin(tau * v),
    ],
    true,
  );
  fairing(
    graphite,
    [
      [0.258, 0.923, 0, 0.003, 0.004],
      [0.264, 0.922, 0, 0.017, 0.014],
      [0.286, 0.925, 0, 0.026, 0.022],
      [0.319, 0.929, 0, 0.024, 0.021],
      [0.35, 0.934, 0, 0.015, 0.014],
      [0.364, 0.936, 0, 0.011, 0.01],
    ],
    1,
    0.78,
  );
  panel();
  for (const s of [-1, 1]) {
    yield;
    wheel(car, s);
  }
  panel([0, 0, 0], false, true);
  car.removable = false;
  car.ride = 0;
  grid(ground, 1, 1, (u, v) => [(u - 0.5) * 14, -0.001, (v - 0.5) * 14]);
  panel();
}

export function chassis(car: Mesher) {
  slices(chassisSteps(car)).run();
}
