import { sectionAtX, station } from "./bodywork";
import { crankY, crownRadius, diffCentre, driveRatio, engineRear, finalDrive, finalModule, gearboxMounts, gearFace, gearPitch, gearWidth, inputTeeth, outputY, selector, shaftY } from "./drivetrain";
import { black, bright, bronze, cast, steel, weave } from "./materials";
import { mix, pi, smooth, tau, type V } from "./maths";
import { suspensionPose } from "./suspension";
import { type UnitMesher, X, Y, Z } from "./unitTools";

// The carbon casing: a tall mounting face, a waist at the clutch, and a drum about the final drive.
const casing = [
  [engineRear + 0.004, 0.178, 0, 0.158, 0.128],
  [-0.6, 0.163, 0, 0.143, 0.13],
  [-0.5, 0.175, 0, 0.155, 0.124],
  [-0.42, 0.176, 0, 0.154, 0.121],
  [-0.33, 0.179, 0, 0.155, 0.118],
  [-0.2, 0.19, 0, 0.162, 0.119],
  [-0.125, 0.203, 0, 0.163, 0.122],
  [-0.06, 0.25, 0, 0.148, 0.126],
  [-0.02, 0.274, 0, 0.132, 0.126],
  [0.105, 0.28, 0, 0.12, 0.124],
];
const casingCorner = 0.55;

/** The clutch, the eight forward gears, the final drive and differential, and the casing round them. */
export function* gearbox(kit: UnitMesher) {
  const { grid, tube, fairing, lathe, finish, joint, still, drum, pin, gear } = kit;
  // One input shaft. All eight output gears freewheel until selected.
  joint(a => [0, crankY, 0, a]);
  drum(steel, [-0.703, 0, 0], X, 0.55, 0.014, 0, 32);
  finish("gearbox");
  for (let i = 0; i < 9; i++) drum(i % 2 ? black : bright, [-0.665 + i * 0.005, 0, 0], X, 0.004, 0.06, 0.013, 36);
  for (let i = 0; i < 6; i++) {
    const t = (tau * i) / 6;
    drum(cast, [-0.674, 0.049 * Math.cos(t), 0.049 * Math.sin(t)], X, 0.062, 0.005, 0, 8);
  }
  finish("gearbox", false, "clutch");
  for (let i = 0; i < 8; i++) gear(inputTeeth[i]!, gearFace(i), gearWidth, 0.0035, 0.018);
  for (let i = 0; i < 8; i++) {
    const n = 60 - inputTeeth[i]!;
    joint(a => [0, outputY, 0, pi + pi / n - a * driveRatio(i + 1)]);
    gear(n, gearFace(i), gearWidth, 0.0035, 0.023, 51 + i);
  }
  joint((_, o) => [0, outputY, 0, -o]);
  drum(cast, [-0.503, 0, 0], X, 0.362, 0.019);
  finish("gearbox");
  const dogs = Array.from({ length: 4 }, (_, i) => gearFace(2 * i) + (gearPitch + gearWidth) / 2);
  for (const [i, x] of dogs.entries()) {
    joint((_, o, g) => [selector(i, g), outputY, 0, -o]);
    drum(bronze, [x - 0.006, 0, 0], X, 0.012, 0.031, 0.019);
    drum(steel, [x - 0.002, 0, 0], X, 0.004, 0.034, 0.029);
  }
  finish("gearbox", false, "dogRing");
  const spur = gearFace(8) - 0.004;
  joint((_, o) => [0, outputY, 0, -o]);
  gear(24, spur, 0.017, finalModule, 0.021);
  const [axle, axleY] = diffCentre;
  joint((_, o) => [0, axleY, 0, (o * 24) / 36 + pi / 36]);
  gear(36, spur, 0.017, finalModule, 0.021);
  // The bevel pinion on the same shaft turns the drive across the car.
  const pinion = axle - crownRadius;
  drum(steel, [spur - 0.008, 0, 0], X, pinion - spur + 0.01, 0.017);
  lathe(
    bright,
    [0, 0, 0],
    0,
    [
      [pinion, 0.012],
      [pinion + 0.001, 0.033],
      [pinion + 0.024, 0.024],
      [pinion + 0.024, 0.003],
    ],
    32,
  );
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    tube(
      steel,
      [pinion + 0.001, 0.034 * Math.cos(a), 0.034 * Math.sin(a)],
      [pinion + 0.024, 0.024 * Math.cos(a + 0.1), 0.024 * Math.sin(a + 0.1)],
      0.006,
      0.005,
      6,
    );
  }
  finish("gearbox", false, "finalDrive");
  joint((_, o) => [...diffCentre, 0, o / finalDrive]);
  drum(cast, [0, 0, -0.133], Z, 0.266, 0.023);
  for (const s of [-1, 1]) {
    yield;
    const axis: V = [0, 0, s];
    drum(steel, [0, 0, 0.094 * s], axis, 0.046, 0.029, 0.022);
    for (let j = 0; j < 4; j++) drum(black, [0, 0, (0.11 + 0.008 * j) * s], axis, 0.007, 0.036 - j * 0.002, 0.025);
    for (let j = 0; j < 6; j++)
      pin([0.025 * Math.cos((j * pi) / 3), 0.025 * Math.sin((j * pi) / 3), 0.14 * s], axis, 0.003);
  }
  drum(steel, [0, 0, -0.063], Z, 0.126, 0.06, 0.022, 36);
  drum(cast, [0, 0, 0.028], Z, 0.018, crownRadius, 0.056, 48);
  for (let i = 0; i < 36; i++) {
    const a = (i * tau) / 36;
    tube(
      bright,
      [(crownRadius - 0.004) * Math.cos(a), (crownRadius - 0.004) * Math.sin(a), 0.027],
      [0.079 * Math.cos(a + 0.035), 0.079 * Math.sin(a + 0.035), 0.027],
      0.006,
      0.005,
      6,
    );
    if (i % 3 === 0) pin([0.068 * Math.cos(a), 0.068 * Math.sin(a), 0.046], Z);
  }
  finish("gearbox", false, "differential");
  // A grooved barrel over the output shaft steps round one notch a shift and
  // walks the four forks along their rails.
  const barrelY = outputY + 0.105,
    notch = pi / 5;
  joint((_, __, g) => [0, barrelY, 0, g * notch]);
  const front = gearFace(0) - 0.018,
    reach = spur - front - 0.012;
  drum(steel, [front, 0, 0], X, reach, 0.0135);
  for (const [i, x] of dogs.entries()) {
    for (const side of [-1, 1])
      grid(
        cast,
        1,
        60,
        (u, v) => {
          const a = tau * v;
          const g = (((-a / notch) % 10) + 10) % 10;
          const near = Math.round(g);
          const track = mix(selector(i, near), selector(i, near + Math.sign(g - near)), smooth(Math.abs(g - near)));
          const r = u ? 0.0185 : 0.0135;
          return [x + track + side * 0.004, r * Math.sin(a), r * Math.cos(a)];
        },
        true,
      );
    for (const side of [-1, 1]) drum(cast, [x + side * 0.0115 - 0.003, 0, 0], X, 0.006, 0.0185, 0.0135);
  }
  for (let i = 0; i < 10; i++)
    pin([front - 0.004, 0.0125 * Math.cos((i * tau) / 10), 0.0125 * Math.sin((i * tau) / 10)], X, 0.0028);
  still();
  for (const [i, x] of dogs.entries()) {
    joint((_, __, g) => [selector(i, g), 0, 0, 0]);
    tube(bright, [x, barrelY - 0.012, 0], [x, barrelY - 0.03, 0], 0.003);
    grid(
      steel,
      20,
      12,
      (u, v) => {
        const a = mix(-0.32, pi + 0.32, u);
        const r = 0.0405 + 0.0065 * Math.cos(tau * v);
        return [x + 0.0028 * Math.sin(tau * v), outputY + r * Math.sin(a), r * Math.cos(a)];
      },
      true,
    );
    tube(steel, [x, outputY + 0.044, 0], [x, barrelY - 0.024, 0], 0.0095, 0.007, 14);
    for (const s of [-1, 1]) {
      tube(steel, [x, barrelY - 0.03, 0], [x, barrelY - 0.018, s * 0.036], 0.0055);
      drum(cast, [x - 0.007, barrelY - 0.018, s * 0.036], X, 0.014, 0.0095, 0.0055);
    }
  }
  finish("gearbox", false, "selector");
  still();
  for (const s of [-1, 1]) {
    yield;
    tube(bright, [front, barrelY - 0.018, s * 0.036], [front + reach, barrelY - 0.018, s * 0.036], 0.0052);
    drum(cast, [axle, axleY, s * 0.069], [0, 0, s], 0.027, 0.047, 0.026);
    const brace = suspensionPose(false, s, 0).pivot;
    for (const [x, y] of [
      [brace[0], brace[1] + 0.03],
      [0.134, 0.301],
    ] as const) {
      tube(steel, [axle, axleY, 0.095 * s], [x, y, s * 0.097], 0.013);
      drum(cast, [x, y, s * 0.08], [0, 0, s], 0.036, 0.021, 0.007);
      pin([x, y, s * 0.116], [0, 0, s], 0.009);
    }
  }
  for (const x of [front - 0.012, spur + 0.021]) {
    for (const [h, r] of [
      [crankY, 0.043],
      [outputY, 0.043],
      [barrelY, 0.026],
    ] as const)
      drum(cast, [x, h, 0], X, 0.012, r, 0.0145);
    for (const s of [-1, 1]) tube(cast, [x + 0.006, crankY, s * 0.032], [x + 0.006, barrelY, s * 0.026], 0.008);
  }
  finish("gearbox");
  yield;
  fairing(weave, casing, 1, casingCorner);
  /** The casing's skin at a height, `out` off its side. */
  const flank = (x: number, y: number, s: number, out: number): V => {
    const [, mid, , tall, wide] = sectionAtX(casing, x) as [number, number, number, number, number];
    const rise = Math.min(1, Math.abs((y - mid) / tall)) ** (1 / casingCorner);
    return [x, y, s * (wide * (1 - rise * rise) ** (casingCorner / 2) + out)];
  };
  // Bolted flanges join it to the engine and the crash structure.
  for (const [x, face] of [
    [engineRear + 0.004, 1],
    [0.105, -1],
  ] as const) {
    const [, mid, , tall, wide] = station(casing, face > 0 ? 0 : 1) as [number, number, number, number, number];
    const rim = (v: number, out: number, along: number): V => {
      const round = (n: number) => Math.sign(n) * Math.abs(n) ** casingCorner;
      return [x + face * along, mid + (tall + out) * round(Math.sin(tau * v)), (wide + out) * round(Math.cos(tau * v))];
    };
    const lip = [
      [-0.004, 0],
      [0.007, 0],
      [0.009, 0.002],
      [0.009, 0.008],
      [0.007, 0.01],
      [-0.004, 0.01],
    ] as const;
    grid(
      cast,
      5,
      96,
      (u, v) => {
        const [along, out] = lip[Math.round(5 * u)]!;
        return rim(v, out, along);
      },
      true,
    );
    for (let i = 0; i < 20; i++) pin(rim((i + 0.5) / 20, 0.0035, 0.01), [face, 0, 0], 0.0036);
  }
  for (const s of [-1, 1]) {
    yield;
    const side: V = [0, 0, s];
    // Its arms reach the engine's mounts.
    for (const [y, z] of gearboxMounts) {
      drum(cast, [engineRear + 0.001, y, s * z], X, 0.022, 0.02, 0.007);
      tube(weave, [engineRear + 0.016, y, s * z], y > 0.2 ? [-0.6, 0.296, s * 0.108] : [-0.545, 0.1025, s * 0.112], 0.015, 0.026, 18);
      pin([engineRear + 0.023, y, s * z], X, 0.01);
    }
    tube(cast, [0.09, 0.29, s * 0.088], [0.134, 0.301, s * 0.096], 0.026, 0.019);
    drum(cast, [axle, axleY, s * 0.102], side, 0.032, 0.065, 0.032, 36);
    drum(steel, [axle, axleY, s * 0.134], side, 0.005, 0.05, 0.032, 36);
    for (let j = 0; j < 10; j++)
      pin(
        [axle + 0.056 * Math.cos((j * tau) / 10), axleY + 0.056 * Math.sin((j * tau) / 10), s * 0.134],
        side,
        0.004,
      );
    // A strut on each side carries the turbocharger by its bearing housing.
    tube(steel, [-0.5215, 0.31, s * 0.062], [-0.5215, shaftY - 0.02, s * 0.026], 0.006, 0.006, 12);
    drum(cast, [-0.5215, 0.306, s * 0.063], Y, 0.014, 0.013);
    // A bolted cover over the gear cluster.
    const cover = (u: number, v: number, out: number) => {
      const round = (n: number) => 0.5 + 0.5 * Math.sign(n) * Math.abs(n) ** 0.3;
      const [c, d] = [Math.cos(tau * v) * u, Math.sin(tau * v) * u];
      return flank(mix(-0.475, -0.175, round(c)), mix(0.105, 0.265, round(d)), s, out);
    };
    grid(cast, 9, 72, (u, v) => cover(Math.min(1, 1.125 * (1 - u)), v, u ? 0.0045 : 0), true);
    for (let j = 0; j < 10; j++) {
      const x = j < 8 ? -0.456 + 0.0873 * (j % 4) : j < 9 ? -0.466 : -0.184;
      pin(flank(x, j < 8 ? (j < 4 ? 0.115 : 0.255) : 0.185, s, 0.0045), side, 0.004);
    }
  }
  finish("gearbox", true);
  yield;
}
