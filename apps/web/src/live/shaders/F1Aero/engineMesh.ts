import { bankAngle, bankPoint, camBase, camHeight, camOffset, chassisMounts, crankPose, crankX, crankY, engineFront, engineRear, gearboxMounts, rodLength, timingModule, valveLift, valveSeat, valveTilt } from "./drivetrain";
import type { Surface } from "./bodywork";
import { black, bright, bronze, cast, copper, steel, titanium, weave } from "./materials";
import { minus, pi, tau, type V } from "./maths";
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
  const timingX = -1.078;
  gear(16, timingX, 0.011, timingModule, 0.008);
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
      joint(a => [...bankPoint(x, s, crankPose(a, pair, s).height), bankAngle(s)]);
      drum(bright, [0, -0.014, 0], Y, 0.036, 0.03994, 0.029, 36);
      drum(steel, [0, 0.021, 0], Y, 0.004, 0.03994, 0, 36);
      drum(cast, [-0.037, 0, 0], X, 0.074, 0.009, 0.0055);
      for (const side of [-1, 1]) drum(steel, [0.036 * side, 0, 0], [side, 0, 0], 0.004, 0.011, 0.006);
      drum(bright, [0, -0.014, 0], Y, 0.003, 0.03995, 0.035, 36);
      for (const y of [0.009, 0.014, 0.018]) drum(black, [0, y, 0], Y, 0.0017, 0.04, 0.039, 32);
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
  for (const s of [-1, 1]) {
    yield;
    const base = bankPoint(-1.058, s, 0.144);
    block(steel, base, 0.046, 0.256, 0.083, bankAngle(s));
    for (const h of [0.047, 0.117, 0.19, 0.25]) {
      const p = bankPoint(-1.082, s, h);
      drum(cast, p, [-1, 0, 0], 0.006, 0.036);
      drum(bronze, [p[0] - 0.006, p[1], p[2]], [-1, 0, 0], 0.004, 0.029);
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
      drum(bronze, [x + end * 0.018, 0.188, s * 0.067], [end, 0, 0], 0.006, 0.024);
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
    block(black, bankPoint(-0.87, s, 0.27), 0.36, 0.046, 0.122, bankAngle(s));
    for (const w of [-0.058, 0.058]) {
      block(bright, bankPoint(-0.87, s, 0.286, w), 0.355, 0.012, 0.008, bankAngle(s));
      for (let j = 0; j < 7; j++) pin(bankPoint(-1.036 + j * 0.055, s, 0.293, w), axis);
    }
    for (let j = 0; j < 3; j++) {
      const x = crankX(j) + s * 0.0115;
      drum(steel, bankPoint(x, s, 0.292), axis, 0.012, 0.018);
      block(black, bankPoint(x, s, 0.306), 0.045, 0.018, 0.023, bankAngle(s));
      hose(
        black,
        [bankPoint(x, s, 0.307), bankPoint(x + 0.026, s, 0.32, -0.013), bankPoint(x + 0.042, s, 0.305, -0.051)],
        0.004,
      );
      hose(cast, [bankPoint(x, s, 0.218, -0.05), bankPoint(x, s, 0.262, -0.098), [x, 0.392, s * 0.1]], 0.024);
      drum(bright, [x, 0.366, s * 0.112], [0, 1, -0.3 * s], 0.01, 0.027);
    }
    block(weave, bankPoint(-0.87, s, 0.303, 0.028), 0.34, 0.019, 0.047, bankAngle(s));
    for (const end of [-1, 1]) {
      const x = -0.87 + end * 0.166;
      const side: V = [end, 0, 0];
      drum(cast, bankPoint(x, s, 0.257), side, 0.029, 0.043);
      drum(steel, bankPoint(x + end * 0.028, s, 0.257), side, 0.005, 0.037, 0.023);
      drum(bronze, bankPoint(x + end * 0.029, s, 0.257), side, 0.006, 0.025);
      for (let k = 0; k < 6; k++) {
        const t = (tau * k) / 6;
        pin(bankPoint(x + end * 0.033, s, 0.257 + 0.031 * Math.cos(t), 0.031 * Math.sin(t)), side, 0.003);
      }
    }
    const rail = bankPoint(-0.87, s, 0.337, -0.031);
    block(steel, rail, 0.372, 0.015, 0.023, bankAngle(s));
    for (const side of [-1, 1]) {
      const x = -0.87 + side * 0.176;
      const boss = bankPoint(x, s, 0.337, -0.031);
      tube(bright, boss, bankPoint(x - 0.064 * side, s, 0.295, 0.06), 0.014, 0.009, 12, 0.64);
      tube(steel, boss, bankPoint(x, s, 0.266, -0.05), 0.012, 0.017);
      drum(steel, boss, axis, 0.01, 0.014, 0.006);
      pin(bankPoint(x, s, 0.347, -0.031), axis, 0.006);
    }
    for (let j = 0; j < 3; j++) {
      const x = crankX(j) + s * 0.0115;
      for (const k of [-1, 1]) {
        const at = bankPoint(x + 0.034 * k, s, 0.314, 0.028);
        drum(cast, at, axis, 0.004, 0.009);
        pin(bankPoint(x + 0.034 * k, s, 0.318, 0.028), axis, 0.004);
      }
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
    for (const w of [-0.056, 0.056])
      tube(steel, bankPoint(-1.047, s, 0.298, w), bankPoint(-0.695, s, 0.298, w), 0.006);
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
  fairing(
    weave,
    [
      [-1.082, 0.428, 0, 0.034, 0.1],
      [-1.055, 0.436, 0, 0.062, 0.146],
      [-0.96, 0.447, 0, 0.078, 0.164],
      [-0.8, 0.447, 0, 0.076, 0.16],
      [-0.7, 0.436, 0, 0.058, 0.137],
      [-0.677, 0.428, 0, 0.038, 0.1],
    ],
    1,
    0.56,
  );
  for (const s of [-1, 1]) {
    yield;
    block(steel, [-0.877, 0.416, s * 0.165], 0.31, 0.012, 0.014);
    for (let j = 0; j < 8; j++) pin([-1.007 + 0.037 * j, 0.422, s * 0.166], Y, 0.004);
    tube(black, [-1.02, 0.5, s * 0.06], [-0.74, 0.496, s * 0.06], 0.006);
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
