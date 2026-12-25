import { station } from "./bodywork";
import { cover } from "./coverMesh";
import { tailpipeY } from "./drivetrain";
import { floorBody } from "./floorMesh";
import { nose } from "./frontMesh";
import { alloy, carbon, graphite, ground, lamp, pearl, rearPaint, titanium, weave } from "./materials";
import { mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";
import { sidepod } from "./sidepodMesh";
import { slices } from "./slices";
import { wheel } from "./wheelMesh";
import { endplateBeam, rearEndplate, rearPoint, rearStay, span } from "./wings";

/** Builds the whole car behind the flaps, one part between yields. */
export function* chassisSteps(car: Mesher) {
  const { panel, fairing, grid, tube, lathe, laminate, fastener } = car;
  yield* nose(car);
  panel();
  yield* floorBody(car);
  yield;
  for (const s of [-1, 1]) {
    panel();
    sidepod(car, s);
    panel([0, 0.21, 1.02 * s]);
    yield;
  }
  cover(car);
  panel([0.4, 0.8, 0]);
  // The gearbox casing's belly rises along the diffuser's roof.
  fairing(
    weave,
    [
      [-0.427, 0.278, 0, 0.22, 0.157],
      [-0.069, 0.29, 0, 0.19, 0.155],
      [0.05, 0.303, 0, 0.143, 0.145],
      [0.189, 0.305, 0, 0.108, 0.128],
      [0.32, 0.302, 0, 0.09, 0.095],
      [0.5, 0.301, 0, 0.081, 0.077],
      [0.69, 0.301, 0, 0.078, 0.066],
    ],
    1,
    0.62,
  );
  panel([0, 0, 0], "housing");
  const pipe: V = [0, tailpipeY, 0];
  lathe(
    titanium,
    pipe,
    0,
    [
      [-0.33, 0.05],
      [-0.2, 0.062],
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
  for (const x of [-0.05, 0.236])
    lathe(alloy, pipe, 0, [
      [x, 0.062],
      [x + 0.001, 0.064],
      [x + 0.004, 0.064],
      [x + 0.005, 0.062],
    ]);
  // The rain light closes the crash structure: an oval ring in a squared, painted cap.
  const lens = 0.738,
    lightY = 0.3;
  fairing(
    pearl,
    [
      [0.686, lightY, 0, 0.081, 0.068],
      [0.726, lightY, 0, 0.081, 0.063],
      [0.735, lightY, 0, 0.078, 0.06],
      [lens, lightY, 0, 0.072, 0.054],
    ],
    1,
    0.4,
    pearl,
  );
  grid(graphite, 1, 48, (u, v) => [lens + 0.001, lightY + 0.056 * u * Math.sin(tau * v), 0.04 * u * Math.cos(tau * v)], true);
  grid(
    lamp,
    12,
    48,
    (u, v) => {
      const a = tau * v,
        b = tau * u,
        r = 0.007;
      return [
        lens + 0.001 + r * Math.sin(b),
        lightY + (0.047 + r * Math.cos(b)) * Math.sin(a),
        (0.031 + r * Math.cos(b)) * Math.cos(a),
      ];
    },
    true,
  );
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
    grid(
      weave,
      42,
      32,
      (u, v) => {
        const [x, y, z, chord, thick] = station(rearStay, u) as [number, number, number, number, number];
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
  panel([0, 0, 0], "wheels");
  car.removable = false;
  car.ride = 0;
  grid(ground, 1, 1, (u, v) => [(u - 0.5) * 14, -0.001, (v - 0.5) * 14]);
  panel();
}

export function chassis(car: Mesher) {
  slices(chassisSteps(car)).run();
}
