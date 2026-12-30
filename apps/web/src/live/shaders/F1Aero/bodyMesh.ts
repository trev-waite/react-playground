import { sectionAtX, station } from "./bodywork";
import { cover } from "./coverMesh";
import { diffCentre, tailpipeY } from "./drivetrain";
import { floorBody } from "./floorMesh";
import { nose } from "./frontMesh";
import { alloy, black, bronze, carbon, graphite, ground, lamp, pearl, rearPaint, steel, weave } from "./materials";
import { clamp, mix, pi, smooth, tau, type V } from "./maths";
import type { Mesher } from "./mesher";
import { sidepod } from "./sidepodMesh";
import { slices } from "./slices";
import { hubHeight, rearTyre } from "./tyres";
import { wheel } from "./wheelMesh";
import { endplateBeam, flapBolt, rearEndplate, rearFlapEnd, rearPoint, rearStay, span, stayRise } from "./wings";

// The creases in the endplate's outer face: each curves from the top edge down and forwards, and gets this deep.
const folds = [
  { from: [0.385, 0.885], bend: [0.355, 0.655], to: [0.15, 0.655], depth: 0.013 },
  { from: [0.525, 0.885], bend: [0.465, 0.6], to: [0.2, 0.585], depth: 0.014 },
  { from: [0.66, 0.74], bend: [0.6, 0.55], to: [0.4, 0.47], depth: 0.008 },
] as const;
/** How far the endplate's face swells out at a point: it stands proud above each crease and falls away into it. */
function creases(x: number, y: number) {
  let out = 0;
  for (const { from, bend, to, depth } of folds) {
    // The nearest point of the curve: a coarse guess, then Newton's steps.
    const place = (t: number, k: 0 | 1) => mix(mix(from[k], bend[k], t), mix(bend[k], to[k], t), t);
    const slope = (t: number, k: 0 | 1) => 2 * mix(bend[k] - from[k], to[k] - bend[k], t);
    let t = 0,
      best = Infinity;
    for (let i = 0; i <= 6; i++) {
      const far = (x - place(i / 6, 0)) ** 2 + (y - place(i / 6, 1)) ** 2;
      if (far < best) [best, t] = [far, i / 6];
    }
    for (let i = 0; i < 4; i++) {
      const dx = x - place(t, 0),
        dy = y - place(t, 1),
        ex = slope(t, 0),
        ey = slope(t, 1);
      const turn = 2 * (dx * (from[0] - 2 * bend[0] + to[0]) + dy * (from[1] - 2 * bend[1] + to[1]));
      t = clamp(t + (dx * ex + dy * ey) / Math.max(0.3 * (ex * ex + ey * ey), ex * ex + ey * ey - turn));
    }
    const dx = x - place(t, 0),
      dy = y - place(t, 1);
    const d = Math.hypot(dx, dy) * Math.sign(dx * slope(t, 1) - dy * slope(t, 0));
    out += depth * smooth(t / 0.55) * smooth((d + 0.016) / 0.055) * Math.exp(-Math.max(0, d - 0.026) / 0.05);
  }
  return out;
}

const [plateNose, plateTail] = [rearEndplate[0]![0]!, rearEndplate.at(-1)![0]!];
const [plateBase, plateTop] = [0.256, 0.88];
/** A point on the rear endplate, in x and height. Its rows run level, squeezed together where the edge cuts them off, so that the turn inboard stays smooth. */
function endplatePoint(u: number, v: number) {
  const [x, base, top] = sectionAtX(rearEndplate, mix(plateNose, plateTail, mix(u, smooth(u), 0.5)));
  return [x, clamp(mix(plateBase, plateTop, v), base + 0.003 * v, top - 0.003 * (1 - v))] as const;
}
/** Where the endplate's painted outer face lies, on the z > 0 side. Its creases flatten out towards the plate's edges. */
function outerFace(x: number, y: number, u: number, v: number) {
  const edge = Math.min(1, 12 * u, 12 * (1 - u), 10 * v, 10 * (1 - v));
  return endplateBeam(y) + 0.004 + smooth(edge) * creases(x, y);
}
/** The same at a point in x and height. */
export function endplateFace(x: number, y: number) {
  const along = clamp((x - plateNose) / (plateTail - plateNose));
  let u = along;
  for (let i = 0; i < 4; i++) u -= (mix(u, smooth(u), 0.5) - along) / (0.5 + 3 * u * (1 - u));
  return outerFace(x, y, clamp(u), clamp((y - plateBase) / (plateTop - plateBase)));
}

/** Builds the whole car behind the flaps, one part between yields. */
export function* chassisSteps(car: Mesher) {
  const { panel, fairing, grid, tube, lathe, laminate } = car;
  yield* nose(car);
  panel();
  yield* floorBody(car);
  car.mark("fences");
  yield;
  for (const s of [-1, 1]) {
    panel();
    sidepod(car, s);
    car.mark("pod");
    panel([0, 0.21, 1.02 * s]);
    yield;
  }
  yield* cover(car);
  car.mark("fin");
  panel([0.4, 0.8, 0]);
  yield;
  // The gearbox casing's belly rises along the diffuser's roof.
  fairing(
    weave,
    [
      [-0.427, 0.278, 0, 0.22, 0.157],
      [-0.17, 0.279, 0, 0.2, 0.164],
      [-0.08, 0.27, 0, 0.162, 0.15],
      [0.05, 0.279, 0, 0.118, 0.138],
      [0.189, 0.292, 0, 0.097, 0.128],
      [0.32, 0.298, 0, 0.086, 0.095],
      [0.5, 0.301, 0, 0.081, 0.077],
      [0.69, 0.301, 0, 0.078, 0.066],
    ],
    1,
    0.62,
  );
  car.mark("gearbox");
  // A carbon shroud covers each driveshaft, and swells into the casing.
  for (const s of [-1, 1])
    grid(
      weave,
      24,
      32,
      (u, v) => {
        const flare = 0.03 * (1 - smooth(u / 0.35)) ** 2;
        return [
          diffCentre[0] + mix(0.012, 0, u) + (0.046 + flare) * Math.cos(tau * v),
          mix(diffCentre[1], hubHeight(rearTyre), u) + (0.031 + flare) * Math.sin(tau * v),
          s * mix(0.13, 0.5, u),
        ];
      },
      true,
      u => 1 - u,
    );
  car.mark("shaftCover");
  panel([0, 0, 0], "housing");
  const pipe: V = [0, tailpipeY, 0];
  lathe(
    bronze,
    pipe,
    0,
    [
      // Its front end hides inside the turbine's pipe.
      [-0.33, 0.04],
      [-0.222, 0.044],
      [-0.216, 0.05],
      [0.251, 0.05],
      [0.301, 0.05],
      [0.302, 0.049],
      [0.302, 0.0475],
      [0.298, 0.047],
      [0.27, 0.047],
    ],
    96,
  );
  lathe(
    carbon,
    pipe,
    0,
    [
      [0.27, 0.047],
      [0.195, 0.0465],
      [0.161, 0.0455],
      [0.159, 0.045],
      [0.159, 0.0001],
    ],
    96,
  );
  for (const x of [-0.05, 0.236])
    lathe(alloy, pipe, 0, [
      [x, 0.05],
      [x + 0.001, 0.052],
      [x + 0.004, 0.052],
      [x + 0.005, 0.05],
    ]);
  car.mark("exhaust");
  // The rain light closes the crash structure: an oval ring of lamps on a painted plate, set in a carbon housing.
  const lens = 0.738,
    lightY = 0.3;
  fairing(
    weave,
    [
      [0.686, lightY, 0, 0.081, 0.068],
      [0.726, lightY, 0, 0.081, 0.063],
      [0.735, lightY, 0, 0.078, 0.06],
      [lens, lightY, 0, 0.072, 0.054],
    ],
    1,
    0.4,
    weave,
  );
  const squared = (a: number) => Math.sign(a) * Math.abs(a) ** 0.4;
  grid(
    graphite,
    2,
    48,
    (u, v) => [lens + 0.0015 * smooth(2 - 2 * u), lightY + 0.067 * u * squared(Math.sin(tau * v)), 0.048 * u * squared(Math.cos(tau * v))],
    true,
  );
  grid(pearl, 1, 48, (u, v) => [lens + 0.0025, lightY + 0.055 * u * Math.sin(tau * v), 0.044 * u * Math.cos(tau * v)], true);
  grid(
    lamp,
    12,
    48,
    (u, v) => {
      const a = tau * v,
        b = tau * u,
        r = 0.0125 * Math.cos(b);
      return [lens + 0.0025 + 0.005 * Math.sin(b), lightY + (0.0395 + r) * Math.sin(a), (0.0295 + r) * Math.cos(a)];
    },
    true,
  );
  car.mark("light");
  car.removable = true;
  for (const s of [-1, 1]) {
    yield;
    // Swept pylons from the gearbox to the mainplane. At their feet they close in to stand either side of the tailpipe.
    grid(
      weave,
      28,
      32,
      (u, v) => {
        const t = (1 - Math.cos(tau * v)) / 2;
        const x = mix(0.068, 0.284, u) + 0.116 * t - 0.021 * Math.sin(pi * u);
        const y = mix(0.305, rearPoint(0, mix(0.48, 0.95, t), 0.094, 0, 0)[1], u);
        return [x, y, s * (0.058 + 0.036 * smooth((y - 0.36) / 0.2) + 0.01 * Math.sin(tau * v) * (1.32 - 0.75 * t))];
      },
      true,
    );
    car.mark("support");
    laminate(
      weave,
      (u, v) => {
        const [x, y] = endplatePoint(u, v);
        return [x, y, s * endplateBeam(y)];
      },
      2,
      0.0025,
      44,
      36,
    );
    // The painted outer face is moulded with creases that sweep down towards the leading edge.
    grid(rearPaint, 80, 56, (u, v) => {
      const [x, y] = endplatePoint(u, v);
      return [x, y, s * outerFace(x, y, u, v)];
    });
    grid(
      weave,
      42,
      32,
      (u, v) => {
        const [x, y, z, chord, thick] = station(rearStay, u) as [number, number, number, number, number];
        const turn = (pi / 2) * smooth((u - 0.56) / 0.34);
        const normal = thick * Math.sin(tau * v) * (1 + 0.35 * Math.cos(tau * v));
        const back = -chord * Math.cos(tau * v);
        return [x + back, y + stayRise * back + normal * Math.cos(turn), s * (z - normal * Math.sin(turn))];
      },
      true,
    );
    car.mark("rearPlate");
    // A thin rod braces the diffuser's lip from the pylon's foot.
    tube(steel, [0.21, 0.41, s * 0.075], [0.312, 0.24, s * 0.258], 0.0028);
    car.mark("diffuserStay");
    fairing(
      weave,
      [
        [0.268, 0.236, 0.33, 0.002, 0.008],
        [0.285, 0.241, 0.33, 0.009, 0.018],
        [0.318, 0.243, 0.33, 0.009, 0.018],
      ],
      s,
      0.5,
    );
    // Only the flaps' span inboard of here turns. The ends stay with the endplate and carry the bolt.
    for (const i of [1, 2]) {
      const end = (u: number, v: number, face: number) => rearPoint(i, (1 - Math.cos(pi * u)) / 2, s * mix(rearFlapEnd + 0.001, span / 2, v), face, 0);
      for (const face of [-1, 1]) grid(weave, 24, 2, (u, v) => end(u, v, face));
      grid(graphite, 24, 1, (u, v) => end(u, 0, 2 * v - 1));
    }
    const [boltX, boltY] = flapBolt;
    tube(black, [boltX, boltY - 0.03, s * 0.541], [boltX, boltY, s * 0.541], 0.016, 0.011, 16, 0.3);
    tube(graphite, [boltX, boltY, s * 0.518], [boltX, boltY, s * 0.549], 0.0062);
    // The endplate's own lights stay dark on a dry track.
    tube(graphite, [0.735, 0.725, s * endplateBeam(1)], [0.735, 0.868, s * endplateBeam(1)], 0.006);
    tube(black, [0.7385, 0.73, s * endplateBeam(1)], [0.7385, 0.863, s * endplateBeam(1)], 0.0045);
    car.mark("rearPlate");
  }
  // The actuator stands on the mainplane in a tall pod: upright and blunt ahead, its top falling away to an open back that
  // narrows towards the foot.
  const pod = (t: number, v: number): V => {
    const top = t < 0.36 ? 0.905 + 0.057 * Math.sqrt(1 - (1 - t / 0.36) ** 2) : 0.962 - 0.07 * ((t - 0.36) / 0.64) ** 1.7;
    const half = 0.0225 * Math.sqrt(1 - (1 - Math.min(1, t / 0.28)) ** 2) * (1 - 0.45 * smooth((t - 0.4) / 0.6));
    const y = mix(0.752, top, Math.sin(pi * v) ** 0.45),
      side = Math.cos(pi * v);
    const nose = mix(0.196, 0.184, smooth((y - 0.757) / 0.15)),
      tail = 0.303 + 0.027 * smooth((y - 0.757) / 0.13);
    return [mix(nose, tail, t), y, half * Math.sign(side) * Math.abs(side) ** 0.45];
  };
  grid(rearPaint, 40, 48, (u, v) => pod(u ** 1.6, v));
  grid(black, 2, 48, (u, v) => {
    const [x, y, z] = pod(1, v);
    return [x - 0.004 * (1 - u), y, z * u];
  });
  car.mark("actuator");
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
