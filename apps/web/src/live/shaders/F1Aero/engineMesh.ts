import { bankAngle, bankPoint, camBase, camHeight, camOffset, chassisMounts, crankPose, crankX, crankY, engineFront, engineRear, gearboxMounts, rodLength, timingModule, valveLift, valveSeat, valveTilt } from "./drivetrain";
import { sectionAtX, station, type Surface } from "./bodywork";
import { black, bright, cast, copper, steel, titanium, weave } from "./materials";
import { clamp, minus, mix, pi, tau, type V } from "./maths";
import { type UnitMesher, X, Y } from "./unitTools";

function valveAxis(s: number, type: number): V {
  const a = bankAngle(s) + s * type * valveTilt;
  return [0, Math.cos(a), Math.sin(a)];
}

function valvePoint(x: number, s: number, type: number, d: number): V {
  const a = valveAxis(s, type);
  const center = bankPoint(x, s, camHeight, type * camOffset);
  return [x, center[1] - d * a[1], center[2] - d * a[2]];
}

// Half the outline of a bank's timing case, from the crank up past the cams: height up the bank and half-width.
const timingOutline = [
  [0.004, 0],
  [0.0045, 0.016],
  [0.016, 0.032],
  [0.042, 0.0415],
  [0.08, 0.0435],
  [0.121, 0.0465],
  [0.16, 0.045],
  [0.196, 0.0465],
  [0.222, 0.0545],
  [0.25, 0.06],
  [0.27, 0.0535],
  [0.281, 0.036],
  [0.2825, 0.016],
  [0.2825, 0],
];
const plenum = [
  [-1.092, 0.433, 0, 0.012, 0.05],
  [-1.088, 0.434, 0, 0.03, 0.09],
  [-1.075, 0.437, 0, 0.052, 0.128],
  [-1.04, 0.443, 0, 0.07, 0.154],
  [-0.96, 0.447, 0, 0.078, 0.164],
  [-0.84, 0.447, 0, 0.077, 0.162],
  [-0.77, 0.443, 0, 0.069, 0.151],
  [-0.733, 0.438, 0, 0.052, 0.127],
  [-0.72, 0.435, 0, 0.03, 0.089],
  [-0.716, 0.434, 0, 0.012, 0.049],
];

/** The V6, from its crank to its plenum. */
export function* engine(kit: UnitMesher) {
  const { grid, tube, fairing, finish, joint, still, block, drum, hose, pin, gear } = kit;
  // Crank webs, offset pins and plain main journals.
  joint(a => [0, crankY, 0, a]);
  for (let pair = 0; pair < 3; pair++) {
    const x = crankX(pair),
      p = crankPose(0, pair, 1);
    drum(steel, [x - 0.024, p.y, p.z], X, 0.048, 0.021);
    for (const s of [-1, 1]) {
      const c = x + s * 0.031;
      block(steel, [c, 0, 0], 0.014, 0.082, 0.041, p.pin);
      drum(steel, [c - 0.007, -p.y * 1.1, -p.z * 1.1], X, 0.014, 0.023);
    }
  }
  for (let i = 0; i < 4; i++) drum(bright, [crankX(0) - 0.064 + 0.101 * i, 0, 0], X, 0.027, 0.0225);
  drum(steel, [-1.187, 0, 0], X, 0.129, 0.008);
  drum(steel, [-1.064, 0, 0], X, 0.032, 0.021);
  drum(black, [-1.099, 0, 0], X, 0.013, 0.045, 0.019, 36);
  drum(steel, [-0.71, 0, 0], X, 0.038, 0.021);
  drum(bright, [-0.692, 0, 0], X, 0.016, 0.055, 0.018, 40);
  drum(steel, [-0.676, 0, 0], X, 0.009, 0.042, 0.014, 32);
  for (let i = 0; i < 8; i++)
    pin([-0.676, 0.047 * Math.cos((tau * i) / 8), 0.047 * Math.sin((tau * i) / 8)], X, 0.004);
  finish("engine", false, "crank");
  const timingX = -1.078;
  gear(16, timingX, 0.011, timingModule, 0.008);
  finish("engine", false, "timing");
  for (let pair = 0; pair < 3; pair++)
    for (const s of [-1, 1]) {
      const x = crankX(pair) + s * 0.0115;
      joint(a => {
        const p = crankPose(a, pair, s);
        return [x, crankY + p.y, p.z, p.tilt];
      });
      drum(cast, [-0.0105, 0, 0], X, 0.021, 0.028, 0.021);
      block(titanium, [0, 0.068, 0], 0.013, 0.093, 0.011);
      for (const k of [-1, 1]) {
        block(cast, [0, -0.003, 0.023 * k], 0.02, 0.011, 0.012);
        drum(bright, [0, -0.017, 0.023 * k], Y, 0.031, 0.0032, 0, 10);
        pin([0, -0.016, 0.023 * k], [0, -1, 0], 0.0045);
      }
      for (const side of [-1, 1]) block(titanium, [0, 0.065, side * 0.006], 0.019, 0.088, 0.0035);
      drum(bright, [-0.01, rodLength, 0], X, 0.02, 0.014, 0.009);
      finish("engine", false, "connectingRod");
      joint(a => [...bankPoint(x, s, crankPose(a, pair, s).height), bankAngle(s)]);
      drum(bright, [0, -0.014, 0], Y, 0.036, 0.03994, 0.029, 36);
      drum(steel, [0, 0.021, 0], Y, 0.004, 0.03994, 0, 36);
      drum(cast, [-0.037, 0, 0], X, 0.074, 0.009, 0.0055);
      for (const side of [-1, 1]) drum(steel, [0.036 * side, 0, 0], [side, 0, 0], 0.004, 0.011, 0.006);
      drum(bright, [0, -0.014, 0], Y, 0.003, 0.03995, 0.035, 36);
      for (const y of [0.009, 0.014, 0.018]) drum(black, [0, y, 0], Y, 0.0017, 0.04, 0.039, 32);
      finish("engine", false, "enginePiston");
      for (const type of [-1, 1]) {
        const dir = valveAxis(s, type);
        joint(a => {
          const t = crankPose(a, pair, s).cycle;
          const stroke = valveLift(t, type);
          return [0, -dir[1] * stroke, -dir[2] * stroke, 0];
        });
        for (const dx of [-0.017, 0.017]) {
          const at = (d: number) => valvePoint(x + dx, s, type, d);
          const reach = (camHeight - valveSeat) / Math.cos(valveTilt);
          drum(steel, at(reach), dir, 0.003, type === 1 ? 0.014 : 0.0165, 0, 20);
          drum(bright, at(reach - 0.003), dir, reach - 0.003 - camBase, 0.003, 0, 10);
          drum(cast, at(camBase + 0.019), dir, 0.018, 0.008);
          drum(bright, at(camBase + 0.003), dir, 0.003, 0.0105, 0, 16);
        }
      }
      finish("engine", false, "valves");
    }
  // Three idlers per bank keep the cams turning in the crank direction.
  // Choose the tooth module from the final triangular mesh to both cams.
  for (const s of [-1, 1]) {
    yield;
    let height = 0,
      phase = 0,
      teeth = 16;
    const meshPhase = (a: number, n: number) => a + pi - pi / n - ((phase - a) * teeth) / n;
    for (const n of [45, 51, 46]) {
      height += (timingModule * (teeth + n)) / 2;
      phase = meshPhase(bankAngle(s), n);
      teeth = n;
      const c = bankPoint(timingX, s, height);
      const ratio = (n === 51 ? 16 : -16) / n,
        clock = phase;
      joint(a => [...c, clock + ratio * a]);
      gear(n, 0, 0.011, timingModule, 0.011);
      for (let j = 0; j < 5; j++) {
        const theta = (tau * j) / 5;
        drum(black, [-0.0004, 0.021 * Math.cos(theta), 0.021 * Math.sin(theta)], X, 0.001, 0.005, 0, 12);
      }
      still();
      drum(cast, [timingX - 0.004, c[1], c[2]], X, 0.044, 0.007);
      pin([timingX - 0.004, c[1], c[2]], [-1, 0, 0]);
      tube(cast, [timingX + 0.025, c[1], c[2]], bankPoint(-1.031, s, height), 0.009);
    }
    for (const type of [-1, 1]) {
      const c = bankPoint(timingX, s, camHeight, type * camOffset);
      joint(a => [...c, a / 2]);
      gear(
        32,
        0,
        0.011,
        timingModule,
        0.012,
        bright,
        meshPhase(bankAngle(s) + Math.atan2(s * type * camOffset, camHeight - height), 32),
      );
      drum(steel, [-0.003, 0, 0], X, 0.017, 0.012);
      pin([-0.003, 0, 0], [-1, 0, 0], 0.006);
      drum(bright, [0.011, 0, 0], X, 0.375, 0.0085);
      for (let pair = 0; pair < 3; pair++)
        for (const dx of [-0.017, 0.017]) {
          const t = bankAngle(s) + (pair * tau) / 3 + pair * tau + (type === 1 ? 1.5 : 2.5) * pi;
          const phi = bankAngle(s) + s * type * valveTilt + pi - t / 2;
          const x = crankX(pair) + s * 0.0115 + dx - c[0];
          grid(
            steel,
            3,
            40,
            (u, v) => {
              const theta = tau * v,
                r = u === 0 || u === 1 ? 0.0084 : camBase + valveLift(2 * theta + 1.5 * pi, 1);
              return [x + (u < 0.5 ? -0.005 : 0.005), r * Math.cos(theta + phi), r * Math.sin(theta + phi)];
            },
            true,
          );
        }
    }
  }
  still();
  for (let i = 0; i < 4; i++) {
    const x = crankX(0) - 0.05 + i * 0.101;
    drum(cast, [x - 0.0095, crankY, 0], X, 0.019, 0.033, 0.023);
    block(cast, [x, 0.05, 0], 0.019, 0.044, 0.072);
  }
  block(black, [-0.871, 0.026, 0], 0.404, 0.011, 0.195);
  finish("engine", false, "timing");
  // Bearing ladders keep the exposed cams and mains supported in cutaway.
  for (const s of [-1, 1]) {
    yield;
    for (const w of [-camOffset, camOffset]) {
      for (const x of [-1.044, -0.922, -0.821, -0.706]) {
        drum(cast, bankPoint(x, s, camHeight, w), X, 0.012, 0.015, 0.009);
        tube(cast, bankPoint(x + 0.006, s, 0.25, w), bankPoint(x + 0.006, s, 0.204, w), 0.005);
      }
    }
    block(cast, bankPoint(-0.872, s, 0.201, -0.032), 0.36, 0.013, 0.013, bankAngle(s));
    for (const x of [-1.038, -0.916, -0.815, -0.7]) {
      tube(steel, bankPoint(x, s, 0.207, -0.033), bankPoint(x, s, 0.207, 0.029), 0.006);
      pin(bankPoint(x, s, 0.216, 0.027), [0, 1, s], 0.004);
      tube(cast, bankPoint(x, s, 0.203, -0.028), [x, 0.052, s * 0.074], 0.007);
    }
    for (let pair = 0; pair < 3; pair++) {
      const x = crankX(pair) + s * 0.0115;
      const wall: Surface = (u, v) => {
        const t = pi * (0.09 + 0.82 * v);
        return bankPoint(x + 0.043 * Math.cos(t), s, 0.081 + 0.091 * u, -0.043 * Math.sin(t));
      };
      grid(cast, 1, 24, wall);
      for (const e of [0, 1])
        grid(bright, 1, 24, (u, v) => {
          const a = pi * (0.09 + 0.82 * v),
            r = 0.04 + 0.004 * u;
          return bankPoint(x + r * Math.cos(a), s, 0.081 + 0.091 * e, -r * Math.sin(a));
        });
    }
  }
  for (const s of [-1, 1]) {
    yield;
    block(cast, [-0.872, 0.043, s * 0.082], 0.394, 0.024, 0.023);
    for (let j = 0; j < 8; j++) pin([-1.043 + 0.049 * j, 0.055, s * 0.083], Y, 0.004);
    for (let i = 0; i < 3; i++) {
      const x = crankX(i) + s * 0.0115;
      for (const type of [-1, 1])
        for (const dx of [-0.017, 0.017]) {
          const dir = valveAxis(s, type);
          drum(steel, valvePoint(x + dx, s, type, 0.061), dir, 0.014, 0.009, 0.004, 16);
          drum(copper, valvePoint(x + dx, s, type, 0.051), dir, 0.003, 0.0094, 0.004, 16);
          tube(cast, valvePoint(x + dx, s, type, 0.054), bankPoint(x + dx, s, 0.196, -0.033), 0.004);
        }
    }
  }
  finish("engine");
  yield;
  // A cast case, as wide as the gears it hides, closes the front of each bank.
  for (const s of [-1, 1]) {
    yield;
    const edge = (v: number, inset: number): [number, number] => {
      const [h, w] = station(timingOutline, 1 - Math.abs(2 * v - 1)) as [number, number];
      const [a, b] = [0.02, -0.02].map(d => station(timingOutline, clamp(1 - Math.abs(2 * v - 1) + d))) as [number[], number[]];
      const along = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
      return [h - (inset * (b[1]! - a[1]!)) / along, (v < 0.5 ? -1 : 1) * Math.max(0, w - (inset * (a[0]! - b[0]!)) / along)];
    };
    const rows = [
      [-1.0835, 0.03],
      [-1.0835, 0.003],
      [-1.0805, 0],
      [-1.037, 0],
      [-1.034, 0.003],
      [-1.034, 0.03],
    ];
    grid(
      cast,
      5,
      96,
      (u, v) => {
        const row = Math.round(5 * u),
          [x, inset] = rows[row] as [number, number];
        const [h, w] = edge(v, Math.min(inset, 0.003));
        return bankPoint(x, s, h, row % 5 ? w : 0);
      },
      true,
    );
    for (let i = 0; i < 16; i++) {
      const [h, w] = edge((i + 0.5) / 16, 0.0065);
      pin(bankPoint(-1.0835, s, h, w), [-1, 0, 0], 0.0036);
    }
    for (const [h, w, r] of [
      [0.0472, 0, 0.021],
      [0.1214, 0, 0.024],
      [0.1965, 0, 0.021],
      [camHeight, -camOffset, 0.018],
      [camHeight, camOffset, 0.018],
    ] as const) {
      const c = bankPoint(-1.0825, s, h, w);
      drum(steel, c, [-1, 0, 0], 0.006, r, 0, 32);
      drum(bright, [c[0] - 0.006, c[1], c[2]], [-1, 0, 0], 0.003, 0.008, 0, 6);
    }
  }
  // Split crankcase with webs tying each bearing bulkhead to the decks.
  for (const s of [-1, 1]) {
    yield;
    const normal: V = [0, 0, s];
    block(cast, [-0.872, 0.094, s * 0.077], 0.385, 0.093, 0.028);
    block(steel, [-0.872, 0.062, s * 0.091], 0.394, 0.012, 0.013);
    for (let j = 0; j < 4; j++) {
      const x = -1.024 + 0.101 * j;
      tube(cast, [x, 0.06, s * 0.09], bankPoint(x, s, 0.181, 0.054), 0.011, 0.008);
      drum(steel, [x, 0.082, s * 0.088], normal, 0.012, 0.015, 0.005);
      pin([x, 0.082, s * 0.1], normal, 0.007);
    }
    for (const end of [-1, 1]) {
      const x = -0.872 + end * 0.183;
      block(cast, [x, 0.134, s * 0.048], 0.021, 0.177, 0.098);
      drum(steel, [x, 0.188, s * 0.067], [end, 0, 0], 0.019, 0.034, 0.021);
      drum(cast, [x + end * 0.018, 0.188, s * 0.067], [end, 0, 0], 0.005, 0.026);
      for (let j = 0; j < 6; j++) {
        const t = (tau * j) / 6;
        pin([x + end * 0.022, 0.188 + 0.021 * Math.cos(t), s * 0.067 + 0.021 * Math.sin(t)], [end, 0, 0], 0.003);
      }
    }
  }
  for (const s of [-1, 1]) {
    yield;
    const axis: V = [0, Math.SQRT1_2, s * Math.SQRT1_2];
    for (let i = 0; i < 3; i++) {
      const x = crankX(i) + s * 0.0115;
      drum(cast, bankPoint(x, s, 0.068), axis, 0.107, 0.049, 0.04, 36);
      drum(steel, bankPoint(x, s, 0.163), axis, 0.012, 0.05, 0.04, 36);
    }
    block(steel, bankPoint(-0.87, s, 0.209), 0.37, 0.067, 0.146, bankAngle(s));
    block(steel, bankPoint(-0.87, s, 0.244), 0.382, 0.009, 0.152, bankAngle(s));
    block(cast, bankPoint(-0.861, s, 0.2505), 0.348, 0.005, 0.138, bankAngle(s));
    for (const w of [-0.0655, 0.0655])
      for (let j = 0; j < 7; j++) pin(bankPoint(-1.02 + j * 0.053, s, 0.252, w), axis, 0.0036);
    // The cover rises over each camshaft, and the coils stand in the valley between.
    grid(black, 28, 32, (u, v) => {
      const w = 0.0618 * Math.sin(pi * (v - 0.5));
      const x = mix(-1.034, -0.688, u);
      const end = Math.sqrt(1 - (1 - clamp((-0.688 - x) / 0.012)) ** 2);
      const hump = Math.sqrt(Math.max(0, 1 - ((Math.abs(w) - camOffset) / 0.034) ** 2));
      return bankPoint(x, s, 0.252 + 0.031 * hump * end, w);
    });
    for (const w of [-camOffset, camOffset]) {
      drum(cast, bankPoint(-0.69, s, camHeight + 0.004, w), X, 0.009, 0.0175, 0, 32);
      pin(bankPoint(-0.681, s, camHeight + 0.004, w), X, 0.006);
    }
    for (let j = 0; j < 3; j++) {
      const x = crankX(j) + s * 0.0115;
      drum(steel, bankPoint(x, s, 0.262), axis, 0.016, 0.0125);
      drum(black, bankPoint(x, s, 0.276), axis, 0.017, 0.0105);
      block(black, bankPoint(x + 0.006, s, 0.2945), 0.034, 0.011, 0.018, bankAngle(s));
      hose(cast, [bankPoint(x, s, 0.218, -0.05), bankPoint(x, s, 0.262, -0.098), [x - 0.014, 0.392, s * 0.1]], 0.024);
      drum(bright, [x - 0.01, 0.366, s * 0.112], [0, 1, -0.3 * s], 0.01, 0.027);
    }
    tube(black, bankPoint(-1.02, s, 0.2945), bankPoint(-0.75, s, 0.2945), 0.0035);
    for (let j = 0; j < 3; j++) {
      const x = crankX(j) + s * 0.0115;
      // One direct injector per cylinder, laid over at 70° to its bore.
      const feed = bankPoint(x, s, 0.212, -0.119),
        tip = bankPoint(x, s, 0.183, -0.039);
      const towards = minus(tip, feed);
      tube(steel, feed, tip, 0.0055, 0.0035);
      drum(bright, feed, towards, 0.03, 0.0085);
      drum(black, feed, towards, 0.012, 0.0105);
    }
    tube(steel, bankPoint(-1.052, s, 0.214, -0.125), bankPoint(-0.7, s, 0.214, -0.125), 0.0095);
    for (const x of [-1.054, -0.708]) drum(bright, bankPoint(x, s, 0.214, -0.125), X, 0.01, 0.0125, 0, 6);
  }
  // One high-pressure pump, on the end of a single camshaft, feeds both rails.
  const pump = bankPoint(-1.085, 1, camHeight, -camOffset);
  drum(steel, pump, [-1, 0, 0], 0.034, 0.025);
  drum(bright, [-1.117, pump[1], pump[2]], [-1, 0, 0], 0.007, 0.02, 0.012);
  drum(cast, [-1.103, pump[1] + 0.018, pump[2]], Y, 0.026, 0.013);
  for (const s of [-1, 1]) {
    const rail = bankPoint(-1.054, s, 0.214, -0.125);
    hose(
      steel,
      [
        [-1.103, pump[1] + 0.043, pump[2]],
        [-1.109, 0.375, 0.09 + 0.02 * s],
        [-1.106, 0.352, 0.062 * s],
        rail,
      ],
      0.004,
    );
  }
  // The carbon plenum spans the vee, over the inlet trumpets.
  fairing(weave, plenum, 1, 0.56, weave);
  for (const s of [-1, 1]) {
    yield;
    // Its two halves bolt together along this lip.
    const lip = (x: number, out: number, y: number): V => [x, 0.418 + y, s * (sectionAtX(plenum, x)[4]! * 0.985 + out)];
    grid(steel, 40, 4, (u, v) => {
      const [out, y] = [
        [-0.006, 0.0045],
        [0.009, 0.0045],
        [0.009, -0.0045],
        [-0.006, -0.0045],
        [-0.006, 0.0045],
      ][Math.round(4 * v)] as [number, number];
      return lip(mix(-1.06, -0.745, u), out, y);
    });
    for (let j = 0; j < 8; j++) pin(lip(-1.035 + 0.038 * j, 0.004, 0.0045), Y, 0.0036);
  }
  // Legs carry the block's loads out to the mounts the rules fix on both faces.
  for (const s of [-1, 1]) {
    yield;
    for (const [face, mounts] of [
      [engineFront, chassisMounts],
      [engineRear, gearboxMounts],
    ] as const) {
      const inward = face === engineFront ? 1 : -1;
      for (const [y, z, h, w] of mounts) {
        const root = bankPoint(face + (inward > 0 ? 0.095 : -0.045), s, h, w);
        drum(steel, [face, y, s * z], [inward, 0, 0], 0.026, 0.019, 0.007);
        tube(cast, [face + 0.018 * inward, y, s * z], root, 0.013, 0.02, 14);
        pin([face + 0.026 * inward, y, s * z], [inward, 0, 0], 0.011);
      }
    }
  }
  finish("engine", true);
  yield;
}
