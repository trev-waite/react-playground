import { cellStations, cellWidth, haloRail, haloTop, sectionAtX, station, type Surface } from "./bodywork";
import { bankAngle, camBase, camHeight, camOffset, crankPose, crankX, crankY, driveRatio, finalDrive, inputTeeth, rodLength, selector, timingModule, valveLift, valveSeat, valveTilt } from "./drivetrain";
import { graphite, rubber, satin, steel, titanium, weave } from "./materials";
import { cross, minus, mix, pi, smooth, tau, unit, type V } from "./maths";
import { type Mesher, stride } from "./mesher";
import { jointLimit, rackHeight, rackX } from "./suspension";

type Motion = (
  angle: number,
  output: number,
  selected: number,
  turbo: number,
) => [number, number, number, number, number?];

type UnitPart = "exhaust" | "cooling" | "engine" | "battery" | "gearbox" | "cell" | "frame";

type UnitRange = { part: UnitPart; caseSide: number; start: number; end: number };

// Yields between parts, so a page can build the unit in short slices.
export function* powerUnitSteps(car: Mesher) {
  const { indices, vertices, grid, tube, fairing, lathe, ellipsoid } = car;
  const motion: Motion[] = [() => [0, 0, 0, 0]];
  const parts: UnitRange[] = [];
  car.ride = 0;
  let first = 0;
  function finish(part: UnitPart, caseOnly = false) {
    // Both shells have a tessellation seam at z = 0. Sort their triangles
    // once so the near half can be removed without a fragment discard.
    if (caseOnly && part !== "battery") {
      const right: number[] = [];
      let split = first;
      for (let i = first; i < indices.length; i += 3) {
        const a = indices[i]!,
          b = indices[i + 1]!,
          c = indices[i + 2]!;
        if (vertices[a * stride + 2]! + vertices[b * stride + 2]! + vertices[c * stride + 2]! > 0)
          right.push(a, b, c);
        else {
          indices[split++] = a;
          indices[split++] = b;
          indices[split++] = c;
        }
      }
      parts.push({ part, caseSide: -1, start: first, end: split });
      first = split;
      for (const index of right) indices[split++] = index;
    }
    parts.push({ part, caseSide: caseOnly ? (part === "battery" ? 2 : 1) : 0, start: first, end: indices.length });
    first = indices.length;
  }
  function joint(pose: Motion) {
    car.ride = motion.push(pose) - 1;
  }
  const bright = 41,
    black = 42,
    copper = 44,
    hv = 45,
    bronze = 47,
    cast = 48;
  // Rounded rectangular forgings with a small roll at both end faces.
  function block(m: number, c: V, a: number, b: number, d: number, angle = 0) {
    const co = Math.cos(angle),
      si = Math.sin(angle);
    const r = Math.min(0.003, a * 0.16, b * 0.16, d * 0.16);
    const corners = [
      [a / 2 - r, 1],
      [a / 2 - 0.29 * r, 0.71],
      [a / 2, 0],
    ] as const;
    const pt = (x: number, y: number, z: number): V => [c[0] + x, c[1] + co * y - si * z, c[2] + si * y + co * z];
    const pow = (t: number) => Math.sign(t) * Math.abs(t) ** 0.28;
    grid(
      m,
      7,
      24,
      (u, v) => {
        const j = Math.round(7 * u),
          i = Math.min(j, 7 - j),
          side = j <= 3 ? -1 : 1;
        if (i === 0) return pt((side * a) / 2, 0, 0);
        const [x, k] = corners[3 - i]!;
        return pt(
          side * x,
          (b * 0.5 - (1 - k) * r) * pow(Math.cos(tau * v)),
          (d * 0.5 - (1 - k) * r) * pow(Math.sin(tau * v)),
        );
      },
      true,
    );
  }
  // Revolve a closed section around an arbitrary axis.
  function drum(m: number, p: V, dir: V, len: number, r: number, hole = 0, n = 24) {
    const e = unit(dir),
      a = unit(cross(e, Math.abs(e[1]) > 0.96 ? [1, 0, 0] : [0, 1, 0])),
      b = cross(e, a);
    const bevel = Math.min(0.002, len * 0.17, (r - hole) * 0.24);
    const profile = [
      [0, hole],
      [0, r - bevel],
      [bevel, r],
      [len - bevel, r],
      [len, r - bevel],
      [len, hole],
      [0, hole],
    ];
    grid(
      m,
      hole ? 6 : 5,
      n,
      (u, v) => {
        const [t, w] = profile[Math.round((hole ? 6 : 5) * u)]! as [number, number];
        return p.map((x, i) => x + t * e[i]! + w * (Math.cos(tau * v) * a[i]! + Math.sin(tau * v) * b[i]!)) as V;
      },
      true,
    );
  }
  const X: V = [1, 0, 0],
    Y: V = [0, 1, 0],
    Z: V = [0, 0, 1];
  function hose(m: number, path: V[], radius: number) {
    // Parallel transport keeps hose seams continuous through compound bends.
    const steps = (path.length - 1) * 6;
    let normal: V = [0, 1, 0];
    const frames = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps,
        p = station(path, t) as V;
      const axis = unit(
        minus(station(path, Math.min(1, t + 0.001)) as V, station(path, Math.max(0, t - 0.001)) as V),
      );
      if (Math.abs(axis[0] * normal[0] + axis[1] * normal[1] + axis[2] * normal[2]) > 0.985) normal = [0, 0, 1];
      const across = unit(cross(axis, normal));
      normal = cross(across, axis);
      return { p, across, up: normal };
    });
    grid(
      m,
      steps,
      16,
      (u, v) => {
        const { p, across, up } = frames[Math.round(u * steps)]!;
        return p.map((x, i) => x + radius * (across[i]! * Math.sin(tau * v) + up[i]! * Math.cos(tau * v))) as V;
      },
      true,
    );
  }
  function pin(p: V, d: V, r = 0.005) {
    drum(bright, p, d, 0.004, r, 0, 6);
  }
  function bankPoint(x: number, s: number, h: number, w = 0): V {
    return [x, crankY + (h - w) * Math.SQRT1_2, s * (h + w) * Math.SQRT1_2];
  }
  function valveAxis(s: number, type: number): V {
    const a = bankAngle(s) + s * type * valveTilt;
    return [0, Math.cos(a), Math.sin(a)];
  }
  function valvePoint(x: number, s: number, type: number, d: number): V {
    const a = valveAxis(s, type);
    const center = bankPoint(x, s, camHeight, type * camOffset);
    return [x, center[1] - d * a[1], center[2] - d * a[2]];
  }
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
  drum(steel, [-1.113, 0, 0], X, 0.055, 0.008);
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
      car.ride = 0;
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
  car.ride = 0;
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
    const pump = bankPoint(-1.085, s, 0.19);
    drum(steel, pump, [-1, 0, 0], 0.035, 0.023);
    drum(bright, [-1.116, pump[1], pump[2]], [-1, 0, 0], 0.007, 0.019, 0.012);
    hose(
      steel,
      [
        [-1.109, pump[1], pump[2]],
        [-1.113, 0.255, 0.154 * s],
        [-1.097, 0.327, 0.158 * s],
        [-1.046, 0.346, 0.146 * s],
      ],
      0.005,
    );
    drum(copper, [-1.055, 0.346, 0.146 * s], X, 0.009, 0.012, 0, 6);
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
      hose(cast, [bankPoint(x, s, 0.213, -0.051), [x, 0.339, s * 0.081], [x, 0.398, s * 0.068]], 0.028);
      drum(bright, [x, 0.367, s * 0.071], Y, 0.012, 0.031);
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
      // One high-pressure direct injector per cylinder, inboard of the plug.
      const feed: V = [x, 0.346, s * 0.146];
      const head = bankPoint(x, s, 0.221, -0.029);
      const d = minus(head, feed);
      tube(steel, feed, head, 0.006);
      drum(bright, feed, d, 0.018, 0.01);
      drum(copper, feed, d, 0.006, 0.011, 0, 6);
    }
    tube(cast, [-1.052, 0.346, s * 0.146], [-0.719, 0.346, s * 0.146], 0.011);
    for (const x of [-1.051, -0.73]) drum(black, [x, 0.346, s * 0.146], X, 0.014, 0.014);
    for (const w of [-0.056, 0.056])
      tube(steel, bankPoint(-1.047, s, 0.298, w), bankPoint(-0.695, s, 0.298, w), 0.006);
  }
  fairing(
    weave,
    [
      [-1.084, 0.421, 0, 0.028, 0.085],
      [-1.045, 0.427, 0, 0.069, 0.135],
      [-0.823, 0.442, 0, 0.074, 0.127],
      [-0.694, 0.424, 0, 0.055, 0.107],
      [-0.677, 0.42, 0, 0.035, 0.086],
    ],
    1,
    0.6,
  );
  for (const s of [-1, 1]) {
    yield;
    block(steel, [-0.877, 0.425, s * 0.13], 0.313, 0.013, 0.012);
    for (let j = 0; j < 8; j++) pin([-0.999 + 0.037 * j, 0.425, s * 0.135], [0, 0, s], 0.004);
  }
  finish("engine", true);
  yield;
  // Machined spur profile. Roll each involute from the base circle to
  // the addendum, then close the flanks against the two annular faces.
  function gear(teeth: number, x: number, width: number, module: number, bore: number, m = steel, phase = 0) {
    const radius = (module * teeth) / 2,
      base = radius * Math.cos(pi / 9),
      tip = radius + module,
      root = radius - 1.18 * module;
    const inv = (r: number) => {
      const t = Math.acos(Math.min(1, base / r));
      return Math.tan(t) - t;
    };
    const rings = [bore, root, root, (root + tip) * 0.5, tip, tip, (root + tip) * 0.5, root, root, bore];
    const tooth = (j: number) => {
      const r = rings[j]!;
      const a = j < 2 || j > 7 ? pi / teeth : pi / (2 * teeth) + inv(radius) - inv(r);
      return j < 5 ? -a : a;
    };
    const contour = (u: number, v: number): V => {
      const step = Math.round(v * teeth * 7),
        j = (step % 7) + 1;
      const a = phase + (tau * Math.floor(step / 7)) / teeth + tooth(j);
      const r = rings[j]!;
      return [x + u * width, Math.cos(a) * r, Math.sin(a) * r];
    };
    grid(m, 1, teeth * 7, contour, true);
    for (const side of [0, 1])
      grid(
        m,
        1,
        teeth * 7,
        (u, v) => {
          const p = contour(side, v),
            k = mix(bore / Math.hypot(p[1], p[2]), 1, u);
          return [p[0], p[1] * k, p[2] * k];
        },
        true,
      );
    drum(cast, [x - 0.001, 0, 0], X, width + 0.002, bore + 0.002, bore - 0.004, 24);
  }
  // Permanent fixed-ratio take-off at the front of the crankcase.
  joint(a => [0, crankY, 0, a]);
  gear(42, -1.113, 0.014, 0.0026, 0.023);
  drum(cast, [-1.114, 0, 0], X, 0.015, 0.031, 0.02);
  joint(a => [0, crankY, -0.078, (a * -42) / 18]);
  gear(18, -1.113, 0.014, 0.0026, 0.012, bright, pi / 18);
  joint(a => [0, crankY, -0.1222, (a * 42) / 16 + pi / 16]);
  gear(16, -1.113, 0.014, 0.0026, 0.011, bronze);
  drum(steel, [-1.118, 0, 0], X, 0.193, 0.012);
  drum(copper, [-1.087, 0, 0], X, 0.142, 0.036, 0.011);
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12;
    block(bright, [-1.016, 0.036 * Math.cos(a), 0.036 * Math.sin(a)], 0.134, 0.003, 0.008, a);
  }
  car.ride = 0;
  for (const x of [-1.09, -0.944]) drum(cast, [x, crankY, -0.1222], X, 0.009, 0.057, 0.013, 36);
  drum(steel, [-1.118, crankY, -0.078], X, 0.036, 0.009);
  drum(bright, [-1.119, crankY, 0], X, 0.044, 0.018);
  for (const z of [0, -0.078, -0.1222]) drum(cast, [-1.097, crankY, z], X, 0.009, 0.019, 0.01);
  block(cast, [-1.092, crankY, -0.06], 0.01, 0.024, 0.157);
  for (const s of [-1, 1]) {
    yield;
    block(steel, [-1.192, 0.047, -0.122 + s * 0.032], 0.213, 0.017, 0.013);
    pin([-1.114, 0.056, -0.122 + s * 0.032], Y);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12;
    for (const x of [-1.081, -0.956])
      drum(copper, [x, crankY + 0.046 * Math.cos(a), -0.1222 + 0.046 * Math.sin(a)], X, 0.012, 0.009, 0, 10);
  }
  finish("battery");
  yield;
  drum(black, [-1.081, crankY, -0.1222], X, 0.137, 0.058, 0.038, 36);
  for (let i = 0; i < 10; i++) drum(steel, [-1.076 + i * 0.013, crankY, -0.1222], X, 0.005, 0.061, 0.056, 36);
  for (const [z, r] of [
    [0, 0.061],
    [-0.078, 0.031],
    [-0.1222, 0.026],
  ] as const) {
    drum(cast, [-1.126, crankY, z], X, 0.028, r);
    drum(bronze, [-1.132, crankY, z], X, 0.007, r * 0.87);
    drum(copper, [-1.134, crankY, z], X, 0.004, r * 0.69, r * 0.55);
    for (let j = 0; j < 6; j++)
      pin(
        [-1.126, crankY + 0.92 * r * Math.cos((j * pi) / 3), z + 0.92 * r * Math.sin((j * pi) / 3)],
        [-1, 0, 0],
        0.003,
      );
  }
  finish("battery", true);
  yield;
  // Split high-voltage pack and power electronics below the survival cell.
  block(black, [-1.681, 0.046, 0], 0.466, 0.042, 0.39);
  for (const s of [-1, 1]) {
    yield;
    block(cast, [-1.681, 0.106, s * 0.193], 0.463, 0.136, 0.012);
    block(bright, [-1.681, 0.172, s * 0.193], 0.466, 0.008, 0.015);
    for (let i = 0; i < 10; i++) pin([-1.896 + i * 0.048, 0.176, s * 0.193], Y);
    for (let i = 0; i < 5; i++) {
      const x = -1.865 + i * 0.082;
      block(steel, [x, 0.108, s * 0.096], 0.078, 0.092, 0.164);
      for (let k = 0; k < 7; k++)
        block(k % 2 === 0 ? black : cast, [x - 0.031 + k * 0.0103, 0.155, s * 0.096], 0.009, 0.009, 0.153);
      for (const z of [0.043, 0.147]) {
        block(copper, [x, 0.162, s * z], 0.057, 0.006, 0.022);
        for (const dx of [-0.019, 0.019]) pin([x + dx, 0.165, s * z], Y);
      }
      if (i < 4) block(copper, [x + 0.041, 0.167, s * (i % 2 ? 0.043 : 0.147)], 0.051, 0.005, 0.013);
    }
    block(copper, [-1.508, 0.165, s * 0.053], 0.057, 0.006, 0.013);
    block(copper, [-1.48, 0.17, s * 0.0945], 0.016, 0.004, 0.083);
    drum(cast, [-1.48, 0.168, s * 0.053], Y, 0.005, 0.016);
    block(hv, [-1.48, 0.125, s * 0.093], 0.046, 0.086, 0.158);
    for (const z of [0.053, 0.136]) drum(black, [-1.48, 0.159, s * z], Y, 0.021, 0.014);
  }
  block(copper, [-1.865, 0.17, 0], 0.013, 0.005, 0.09);
  for (const s of [-1, 1]) {
    yield;
    block(steel, [-1.462, 0.048, s * 0.132], 0.146, 0.021, 0.04);
    block(black, [-1.695, 0.168, s * 0.009], 0.436, 0.009, 0.013);
    for (const x of [-1.879, -1.69, -1.525]) pin([x, 0.174, s * 0.009], Y, 0.003);
    for (let j = 0; j < 5; j++) {
      const x = -1.884 + j * 0.082;
      tube(black, [x, 0.172, s * 0.012], [x, 0.171, s * 0.034], 0.0018);
    }
    block(bright, [-1.363, 0.178, s * 0.179], 0.164, 0.006, 0.008);
    block(steel, [-1.362, 0.119, s * 0.182], 0.067, 0.038, 0.012);
  }
  block(cast, [-1.361, 0.119, 0], 0.169, 0.188, 0.356);
  block(steel, [-1.361, 0.215, 0], 0.166, 0.009, 0.35);
  block(black, [-1.361, 0.22, 0], 0.135, 0.004, 0.289);
  for (const s of [-1, 1]) {
    yield;
    for (let i = 0; i < 5; i++) pin([-1.432 + i * 0.035, 0.22, s * 0.161], Y, 0.004);
    drum(bright, [-1.321, 0.156, s * 0.176], [0, 0, s], 0.031, 0.014, 0.009, 18);
    drum(black, [-1.321, 0.156, s * 0.201], [0, 0, s], 0.009, 0.016, 0.009, 12);
  }
  for (const s of [-1, 1]) {
    yield;
    hose(
      hv,
      [
        [-1.48, 0.176, s * 0.136],
        [-1.48, 0.202, s * 0.136],
        [-1.468, 0.212, s * 0.136],
        [-1.456, 0.203, s * 0.136],
        [-1.454, 0.191, s * 0.136],
        [-1.443, 0.189, s * 0.136],
      ],
      0.008,
    );
    drum(steel, [-1.48, 0.174, s * 0.136], Y, 0.011, 0.011, 0.007);
    drum(black, [-1.458, 0.189, s * 0.136], X, 0.018, 0.014, 0.007);
    drum(bright, [-1.456, 0.189, s * 0.136], X, 0.005, 0.015, 0.012);
    block(black, [-1.362, 0.121, s * 0.18], 0.088, 0.062, 0.009);
    for (const x of [-1.411, -1.313]) pin([x, 0.12, s * 0.182], [0, 0, s]);
  }
  for (let i = 0; i < 3; i++) {
    const h = 0.09 + 0.027 * i,
      z = -0.14 + 0.023 * i;
    drum(black, [-1.28, h, z], X, 0.031, 0.013);
    hose(
      hv,
      [
        [-1.259, h, z],
        [-1.199, h, z],
        [-1.158, h, -0.186 - 0.017 * i],
        [-1.047 + 0.028 * i, h, -0.214],
        [-1.045 + 0.028 * i, 0.11, -0.168],
      ],
      0.009,
    );
    drum(steel, [-1.045 + 0.028 * i, 0.11, -0.189], Z, 0.025, 0.013);
  }
  finish("battery");
  yield;
  block(weave, [-1.711, 0.187, 0], 0.412, 0.016, 0.39);
  for (const s of [-1, 1]) block(hv, [-1.711, 0.196, s * 0.144], 0.393, 0.003, 0.009);
  finish("battery", true);
  yield;
  // One input shaft. All eight output gears freewheel until selected.
  joint(a => [0, crankY, 0, a]);
  drum(steel, [-0.703, 0, 0], X, 0.591, 0.014, 0, 32);
  for (let i = 0; i < 9; i++) drum(i % 2 ? black : bright, [-0.665 + i * 0.005, 0, 0], X, 0.004, 0.06, 0.013, 36);
  for (let i = 0; i < 6; i++) {
    const t = (tau * i) / 6;
    drum(cast, [-0.674, 0.049 * Math.cos(t), 0.049 * Math.sin(t)], X, 0.062, 0.005, 0, 8);
  }
  for (let i = 0; i < 8; i++) gear(inputTeeth[i]!, -0.567 + 0.048 * i, 0.023, 0.0035, 0.018);
  for (let i = 0; i < 8; i++) {
    const n = 60 - inputTeeth[i]!;
    joint(a => [0, 0.195, 0, pi + pi / n - a * driveRatio(i + 1)]);
    gear(n, -0.567 + 0.048 * i, 0.023, 0.0035, 0.023, 51 + i);
  }
  joint((_, o) => [0, 0.195, 0, -o]);
  drum(cast, [-0.6, 0, 0], X, 0.496, 0.019);
  for (let i = 0; i < 4; i++) {
    joint((_, o, g) => [selector(i, g), 0.195, 0, -o]);
    const x = -0.541 + i * 0.096;
    drum(bronze, [x, 0, 0], X, 0.018, 0.031, 0.019);
    drum(steel, [x + 0.006, 0, 0], X, 0.006, 0.034, 0.029);
  }
  joint((_, o) => [0, 0.195, 0, -o]);
  gear(24, -0.184, 0.017, 0.0041, 0.021);
  joint((_, o) => [0, 0.318, 0, (o * 24) / 36 + pi / 36]);
  gear(36, -0.184, 0.017, 0.0041, 0.021);
  drum(steel, [-0.192, 0, 0], X, 0.073, 0.017);
  lathe(
    bright,
    [0, 0, 0],
    0,
    [
      [-0.138, 0.011],
      [-0.137, 0.026],
      [-0.119, 0.019],
      [-0.119, 0.003],
    ],
    32,
  );
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    tube(
      steel,
      [-0.137, 0.027 * Math.cos(a), 0.027 * Math.sin(a)],
      [-0.119, 0.019 * Math.cos(a + 0.1), 0.019 * Math.sin(a + 0.1)],
      0.005,
      0.004,
      6,
    );
  }
  joint((_, o) => [-0.055, 0.318, 0, 0, o / finalDrive]);
  drum(cast, [0, 0, -0.133], Z, 0.266, 0.023);
  for (const s of [-1, 1]) {
    yield;
    const axis: V = [0, 0, s];
    drum(steel, [0, 0, 0.094 * s], axis, 0.046, 0.029, 0.022);
    for (let j = 0; j < 4; j++) drum(black, [0, 0, (0.11 + 0.008 * j) * s], axis, 0.007, 0.036 - j * 0.002, 0.025);
    for (let j = 0; j < 6; j++)
      pin([0.025 * Math.cos((j * pi) / 3), 0.025 * Math.sin((j * pi) / 3), 0.14 * s], axis, 0.003);
  }
  drum(steel, [0, 0, -0.063], Z, 0.126, 0.052, 0.022, 36);
  drum(cast, [0, 0, 0.022], Z, 0.018, 0.084, 0.048, 48);
  for (let i = 0; i < 36; i++) {
    const a = (i * tau) / 36;
    tube(
      bright,
      [0.081 * Math.cos(a), 0.081 * Math.sin(a), 0.021],
      [0.064 * Math.cos(a + 0.035), 0.064 * Math.sin(a + 0.035), 0.021],
      0.005,
      0.004,
      6,
    );
    if (i % 3 === 0) pin([0.057 * Math.cos(a), 0.057 * Math.sin(a), 0.04], Z);
  }
  car.ride = 0;
  const forks = Array.from({ length: 4 }, (_, j) => motion.push((_, __, g) => [selector(j, g), 0, 0, 0]) - 1);
  for (const s of [-1, 1]) {
    yield;
    drum(cast, [-0.055, 0.318, s * 0.069], [0, 0, s], 0.027, 0.047, 0.026);
    tube(steel, [-0.055, 0.318, 0.095 * s], [-0.163, 0.427, s * 0.097], 0.013);
    tube(steel, [-0.055, 0.318, 0.095 * s], [0.134, 0.301, s * 0.097], 0.013);
    block(cast, [-0.299, 0.153, 0.092 * s], 0.49, 0.017, 0.02);
    for (let j = 0; j < 4; j++) {
      const x = -0.532 + j * 0.096;
      car.ride = forks[j]!;
      tube(steel, [x, 0.195, 0.026 * s], [x, 0.152, 0.09 * s], 0.006);
      pin([x, 0.152, 0.103 * s], [0, 0, s]);
      drum(cast, [x - 0.006, 0.153, 0.092 * s], X, 0.012, 0.014, 0.008);
      car.ride = 0;
    }
    for (const x of [-0.163, 0.134]) {
      const y = x < 0 ? 0.427 : 0.301;
      drum(cast, [x, y, s * 0.08], [0, 0, s], 0.036, 0.021, 0.007);
      pin([x, y, s * 0.116], [0, 0, s], 0.009);
      tube(cast, [x, y, s * 0.097], [-0.089, 0.15, s * 0.092], 0.009);
    }
    tube(steel, [-0.18, 0.26, s * 0.048], [-0.055, 0.318, s * 0.09], 0.012);
    drum(cast, [-0.178, 0.318, s * 0.07], [0, 0, s], 0.02, 0.023);
    tube(cast, [-0.163, 0.427, s * 0.097], [-0.18, 0.25, s * 0.078], 0.012);
  }
  for (const x of [-0.603, -0.206]) {
    for (const h of [0.09, 0.195]) drum(cast, [x, h, 0], X, 0.016, 0.043, 0.019);
    for (const s of [-1, 1]) tube(cast, [x, 0.09, s * 0.032], [x, 0.195, s * 0.032], 0.011);
  }
  finish("gearbox");
  yield;
  fairing(
    weave,
    [
      [-0.673, 0.13, 0, 0.107, 0.12],
      [-0.602, 0.158, 0, 0.13, 0.142],
      [-0.33, 0.163, 0, 0.128, 0.121],
      [-0.166, 0.216, 0, 0.177, 0.129],
      [-0.064, 0.244, 0, 0.17, 0.127],
      [0.105, 0.273, 0, 0.13, 0.13],
    ],
    1,
    0.55,
  );
  for (const s of [-1, 1]) {
    yield;
    const axis: V = [0, 0, s];
    tube(cast, [0.09, 0.29, s * 0.088], [0.134, 0.301, s * 0.096], 0.026, 0.019);
    drum(cast, [-0.055, 0.318, s * 0.102], axis, 0.032, 0.065, 0.032, 36);
    drum(steel, [-0.055, 0.318, s * 0.134], axis, 0.005, 0.05, 0.032, 36);
    for (let j = 0; j < 10; j++)
      pin(
        [-0.055 + 0.056 * Math.cos((j * tau) / 10), 0.318 + 0.056 * Math.sin((j * tau) / 10), s * 0.134],
        axis,
        0.004,
      );
    for (const h of [0.11, 0.211]) tube(cast, [-0.59, h, s * 0.14], [-0.21, h, s * 0.121], 0.006);
    for (let i = 0; i < 8; i++) {
      const x = -0.578 + i * 0.05,
        z = 0.14 - (0.019 * i) / 7;
      tube(steel, [x - 0.012, 0.11, s * z], [x + 0.012, 0.211, s * z], 0.005);
      for (const k of [-1, 1]) {
        const pt: V = [x + 0.012 * k, 0.1605 + 0.0505 * k, s * (z - 0.011)];
        drum(cast, pt, axis, 0.017, 0.011);
        pin([pt[0], pt[1], s * (z + 0.006)], axis);
      }
    }
  }
  finish("gearbox", true);
  yield;
  // Outboard primaries feed the hot scroll, with a short common turbo shaft.
  for (const s of [-1, 1]) {
    yield;
    for (let j = 0; j < 3; j++) {
      const x = crankX(j) + s * 0.0115;
      const path: V[] = [
        bankPoint(x, s, 0.204, 0.054),
        bankPoint(x, s, 0.204, 0.089),
        [x + 0.006, 0.157, s * (0.222 + 0.021 * (2 - j))],
        [x + 0.061, 0.146 + 0.033 * j, s * (0.26 - 0.032 * j)],
        [-0.637, 0.186 + 0.033 * j, s * (0.214 - 0.032 * j)],
        [-0.543, 0.244 + 0.027 * j, s * (0.19 - 0.028 * j)],
        [-0.46, 0.332, s * 0.107],
      ];
      hose(bronze, path, 0.023);
      drum(steel, path[0]!, [0, -1, s], 0.03, 0.03, 0.022);
      drum(bright, path[4]!, minus(path[5]!, path[3]!), 0.008, 0.024, 0.021);
    }
    hose(
      bronze,
      [
        [-0.46, 0.332, s * 0.107],
        [-0.45, 0.37, s * 0.092],
        [-0.45, 0.41, s * 0.082],
      ],
      0.026,
    );
    drum(steel, [-0.45, 0.365, s * 0.093], [0, 1, -s * 0.26], 0.01, 0.032, 0.024);
  }
  for (const hot of [false, true]) {
    const x = hot ? -0.45 : -0.578;
    const scroll = hot ? bronze : bright;
    drum(scroll, [x - 0.032, 0.405, 0], X, 0.064, 0.079, 0.055, 48);
    grid(
      scroll,
      56,
      18,
      (u, v) => {
        const a = tau * u,
          r = 0.072 + (0.015 + 0.013 * u) * Math.sin(tau * v);
        return [x + (0.02 + 0.015 * u) * Math.cos(tau * v), 0.405 + r * Math.cos(a), r * Math.sin(a)];
      },
      true,
    );
    drum(bright, [x - 0.038, 0.405, 0], X, 0.009, 0.076, 0.055, 48);
    for (let i = 0; i < 10; i++)
      pin([x - 0.038, 0.405 + 0.066 * Math.sin((tau * i) / 10), 0.066 * Math.cos((tau * i) / 10)], [-1, 0, 0]);
  }
  drum(bright, [-0.616, 0.405, 0], X, 0.012, 0.061, 0.053, 48);
  drum(cast, [-0.55, 0.405, 0], X, 0.072, 0.042);
  for (const x of [-0.543, -0.495]) {
    drum(bright, [x, 0.405, 0], X, 0.009, 0.048, 0.04);
    drum(black, [x + 0.002, 0.405, 0], X, 0.004, 0.049, 0.047);
  }
  for (const s of [-1, 1]) {
    yield;
    drum(cast, [-0.446, 0.373, s * 0.091], [0, 0, s], 0.047, 0.02);
    drum(steel, [-0.446, 0.373, s * 0.135], [0, 0, s], 0.007, 0.025);
    drum(black, [-0.446, 0.373, s * 0.142], [0, 0, s], 0.008, 0.02);
    hose(
      bronze,
      [
        [-0.459, 0.357, s * 0.102],
        [-0.425, 0.379, s * 0.09],
        [-0.402, 0.407, s * 0.069],
        [-0.358, 0.413, s * 0.041],
      ],
      0.014,
    );
    drum(steel, [-0.427, 0.379, s * 0.09], [1, 0.65, -s * 0.72], 0.022, 0.021, 0.013);
  }
  hose(
    bronze,
    [
      [-0.423, 0.405, 0],
      [-0.349, 0.415, 0],
      [-0.204, 0.449, 0],
      [-0.066, 0.465, 0],
      [0.098, 0.493, 0],
    ],
    0.048,
  );
  for (const x of [-0.318, -0.066]) drum(steel, [x, x < -0.2 ? 0.423 : 0.465, 0], [1, 0.17, 0], 0.01, 0.052, 0.046);
  drum(bronze, [0.092, 0.493, 0], X, 0.007, 0.048, 0.044, 48);
  drum(black, [0.099, 0.493, 0], [-1, 0, 0], 0.033, 0.044, 0.043, 48);
  joint((_, __, ___, turbo) => [0, 0.405, 0, turbo]);
  drum(bright, [-0.609, 0, 0], X, 0.188, 0.012);
  for (const hot of [false, true]) {
    const count = hot ? 11 : 14;
    for (let blade = 0; blade < count; blade++) {
      grid(hot ? steel : bright, 10, 6, (u, v) => {
        const chord = hot || blade % 2 === 0 ? v : 0.46 + 0.54 * v;
        const theta = (tau * blade) / count + (hot ? -0.55 : 0.58) * (u + 0.8 * chord);
        const rim = hot ? 0.048 - 0.016 * chord : 0.031 + 0.022 * chord * chord;
        const r = mix(0.011, rim, u);
        return [(hot ? -0.47 : -0.604) + (hot ? 0.038 : 0.033) * chord, r * Math.cos(theta), r * Math.sin(theta)];
      });
    }
  }
  car.ride = 0;
  finish("exhaust");
  yield;
  // Rubber fuel bladder behind the seat, over the energy store.
  fairing(
    rubber,
    [
      [-1.73, 0.262, 0, 0.058, 0.185],
      [-1.67, 0.278, 0, 0.075, 0.222],
      [-1.6, 0.31, 0, 0.105, 0.23],
      [-1.53, 0.366, 0, 0.16, 0.232],
      [-1.46, 0.414, 0, 0.196, 0.231],
      [-1.33, 0.42, 0, 0.198, 0.228],
      [-1.2, 0.415, 0, 0.186, 0.222],
      [-1.176, 0.415, 0, 0.17, 0.205],
    ],
    1,
    0.5,
    rubber,
  );
  for (const s of [-1, 1]) {
    yield;
    block(graphite, [-1.321, 0.384, s * 0.26], 0.341, 0.022, 0.014);
    drum(cast, [-1.154, 0.427, s * 0.144], X, 0.04, 0.024);
    hose(
      black,
      [
        [-1.122, 0.427, s * 0.144],
        [-1.069, 0.391, s * 0.153],
        [-0.957, 0.359, s * 0.146],
        [-0.738, 0.346, s * 0.146],
      ],
      0.009,
    );
    hose(
      black,
      [
        [-1.321, 0.156, s * 0.199],
        [-1.321, 0.156, s * 0.31],
        [-1.415, 0.176, s * 0.361],
        [-1.45, 0.196, s * 0.376],
      ],
      0.011,
    );
    drum(bright, [-1.45, 0.186, s * 0.376], Y, 0.026, 0.016, 0.01);
    block(black, [-1.471, 0.282, s * 0.426], 0.362, 0.18, 0.083, s * 0.47);
    for (let j = 0; j < 42; j++) {
      const x = -1.64 + 0.0082 * j;
      tube(steel, [x, 0.198, s * 0.426], [x, 0.356, s * 0.507], 0.0025, 0.0025, 6);
    }
    for (const t of [-1, 1]) {
      const p: V = [-1.47, 0.282 + t * 0.081, s * (0.426 + t * 0.041)];
      block(cast, p, 0.387, 0.026, 0.103, s * 0.47);
      const h = 0.255 + t * 0.052;
      hose(
        black,
        [
          [-1.281, p[1], p[2]],
          [-1.18, p[1], s * 0.358],
          [-1.1, h, s * 0.236],
          [-1.039, h, s * 0.155],
        ],
        0.017,
      );
      drum(bright, [-1.296, p[1], p[2]], X, 0.024, 0.022, 0.015);
    }
  }
  hose(
    black,
    [
      [-0.61, 0.405, 0],
      [-0.663, 0.49, 0],
      [-0.762, 0.562, 0],
      [-1.083, 0.651, 0],
      [-1.381, 0.78, 0],
    ],
    0.05,
  );
  drum(weave, [-1.425, 0.78, 0], X, 0.061, 0.069, 0.046, 48);
  drum(cast, [-1.429, 0.78, 0], X, 0.008, 0.066, 0.047, 48);
  for (const s of [-1, 1]) {
    yield;
    tube(weave, [-1.394, 0.727, s * 0.05], [-1.417, 0.61, s * 0.171], 0.021, 0.029);
    drum(black, [-1.414, 0.724, s * 0.092], X, 0.073, 0.034, 0.029);
    hose(
      black,
      [
        [-1.349, 0.724, s * 0.092],
        [-1.264, 0.685, s * 0.098],
        [-1.163, 0.58, s * 0.083],
      ],
      0.032,
    );
  }
  finish("cooling");
  yield;
  hose(
    steel,
    [
      [-0.58, 0.487, 0],
      [-0.615, 0.498, -0.081],
      [-0.673, 0.445, -0.114],
    ],
    0.027,
  );
  block(cast, [-0.773, 0.439, -0.128], 0.196, 0.109, 0.088);
  for (let j = 0; j < 21; j++) block(steel, [-0.864 + 0.009 * j, 0.439, -0.172], 0.004, 0.098, 0.008);
  for (const x of [-0.851, -0.699]) drum(bright, [x, 0.484, -0.142], Y, 0.018, 0.011, 0.006);
  hose(
    steel,
    [
      [-0.692, 0.444, -0.107],
      [-0.654, 0.428, -0.087],
      [-0.644, 0.42, -0.034],
      [-0.656, 0.42, 0],
      [-0.693, 0.42, 0],
    ],
    0.026,
  );
  drum(black, [-0.694, 0.42, 0], X, 0.022, 0.036, 0.028);
  drum(bright, [-0.681, 0.42, 0], X, 0.005, 0.038, 0.033);
  finish("exhaust");
  yield;
  car.ride = 0;
  first = indices.length;
  // The survival cell: carbon skins over an aluminium honeycomb core.
  const wall = (x: number, inset: number, t: number, s: number): V => {
    const [, top, base, width] = sectionAtX(cellStations, x);
    const open = 0.185 * smooth((x + 2.37) / 0.14) * smooth((-1.56 - x) / 0.1);
    const half = width - inset;
    const angle = pi * (t - 0.5) - Math.asin((open / half) ** (1 / 0.72)) * smooth(2 * t - 1);
    const h = Math.sin(angle),
      mid = mix(base, top, 0.59);
    return [
      x,
      mid + (h < 0 ? mid - base - inset : top - inset - mid) * Math.sign(h) * Math.abs(h) ** 0.78,
      s * half * Math.max(0, Math.cos(angle)) ** 0.72,
    ];
  };
  const bow = -3.615,
    stern = -1.148;
  for (const s of [-1, 1]) {
    yield;
    grid(weave, 72, 36, (u, v) => wall(mix(bow, stern, u), 0.007, v, s));
    yield;
    grid(satin, 72, 36, (u, v) => wall(mix(bow, stern, u), 0.028, v, s));
    for (const [m, a, b] of [
      [weave, 0.007, 0.01],
      [cast, 0.01, 0.025],
      [weave, 0.025, 0.028],
    ] as const)
      for (const end of [0, 1]) grid(m, 72, 1, (u, v) => wall(mix(bow, stern, u), mix(a, b, v), end, s));
  }
  finish("cell", true);
  yield;
  // Ring frames sit under each load path: suspension legs, dash, seat back, engine.
  const frame = (m: number, x: number, depth: number, thick: number, solid = false) => {
    for (const s of [-1, 1]) {
      const at = (t: number, inner: number, dx: number): V => {
        const p = wall(x, 0.0285, t, s);
        if (!inner) return [x + dx, p[1], p[2]];
        if (solid) return [x + dx, mix(p[1], sectionAtX(cellStations, x)[1] * 0.62, inner), p[2] * (1 - inner)];
        const q = wall(x, 0.0285 + depth, t, s);
        return [x + dx, q[1], q[2]];
      };
      for (const side of [-1, 1]) grid(m, 1, 40, (u, v) => at(v, u, (side * thick) / 2));
      if (!solid) grid(m, 1, 40, (u, v) => at(v, 1, (u - 0.5) * thick));
    }
  };
  frame(cast, bow + 0.01, 0, 0.018, true);
  for (const x of [-3.47, -3.1, -2.82]) frame(cast, x, 0.024, 0.016);
  // Twin master cylinders reach forward from the pedals through the bulkhead.
  for (const s of [-1, 1]) {
    yield;
    drum(bright, [-3.695, 0.352, s * 0.034], X, 0.085, 0.0145);
    drum(cast, [-3.622, 0.352, s * 0.034], X, 0.012, 0.022);
    drum(black, [-3.672, 0.383, s * 0.034], Y, 0.036, 0.0135);
    tube(bright, [-3.61, 0.352, s * 0.034], [-3.235, 0.375, s * 0.03], 0.0055);
    hose(
      black,
      [
        [-3.692, 0.338, s * 0.034],
        [-3.685, 0.318, s * 0.062],
        [-3.64, 0.305, s * 0.076],
        [-3.55, 0.292, s * 0.083],
        [-3.47, 0.283, s * 0.09],
      ],
      0.0035,
    );
    // Throttle on the right, brake on the left. Both pivot at the floor.
    const pedal: V = [-3.21, 0.288, s * 0.052];
    drum(steel, pedal, [0, 0, 1], 0.03, 0.009);
    tube(cast, pedal, [-3.25, 0.43, s * 0.05], 0.009, 0.007, 12, 0.6);
    block(black, [-3.246, 0.432, s * 0.05], 0.009, 0.074, 0.056, 0);
    tube(steel, [-3.61, 0.236, s * 0.06], [-3.64, 0.236, s * 0.06], 0.007);
    tube(steel, [-3.61, 0.398, s * 0.066], [-3.64, 0.398, s * 0.066], 0.007);
  }
  // Rack, pinion and jointed column.
  const rack: V = [rackX, rackHeight, 0];
  tube(cast, [rackX, rackHeight, -0.07], [rackX, rackHeight, 0.07], 0.017, 0.017, 20);
  for (const s of [-1, 1]) {
    drum(bright, [rackX, rackHeight, s * 0.066], [0, 0, s], 0.007, 0.021);
    for (let i = 0; i < 5; i++)
      drum(black, [rackX, rackHeight, s * (0.075 + i * 0.005)], [0, 0, s], 0.0035, 0.0165 - 0.001 * i);
    drum(steel, [rackX, rackHeight, s * 0.1], [0, 0, s], 0.012, 0.009);
  }
  drum(cast, [rack[0] + 0.012, rack[1] + 0.026, 0], [1, 0.16, 0], 0.052, 0.022);
  const joints: V[] = [
    [rackX + 0.06, 0.352, 0],
    [-2.87, 0.424, 0],
    [-2.36, 0.46, 0],
  ];
  for (let i = 0; i < 2; i++) tube(steel, joints[i]!, joints[i + 1]!, 0.0115, 0.0115, 18);
  for (const p of joints) {
    ellipsoid(bright, p, 0.017, 0.014, 0.014);
    drum(cast, [p[0] + 0.018, p[1] + 0.002, 0], [1, 0.08, 0], 0.02, 0.0165);
  }
  finish("cell");
  yield;
  frame(satin, -2.37, 0.05, 0.02);
  frame(satin, -1.64, 0.036, 0.022);
  frame(satin, stern - 0.01, 0, 0.022, true);
  // Six studs carry the engine as a stressed member.
  for (const [y, z] of [
    [0.075, 0.17],
    [0.075, -0.17],
    [0.36, 0.2],
    [0.36, -0.2],
    [0.6, 0.1],
    [0.6, -0.1],
  ] as const) {
    drum(cast, [stern + 0.006, y, z], X, 0.012, 0.021);
    drum(steel, [stern + 0.026, y, z], X, 0.05, 0.0085);
  }
  // Seat shell, moulded to the driver.
  const back = [
    [-2.22, 0.33, 0.19],
    [-2.09, 0.262, 0.2],
    [-1.955, 0.212, 0.205],
    [-1.86, 0.224, 0.205],
    [-1.79, 0.32, 0.205],
    [-1.72, 0.45, 0.21],
    [-1.665, 0.575, 0.2],
  ];
  for (const thick of [0, 0.006])
    grid(weave, 40, 28, (u, v) => {
      const [x, y, half] = station(back, u) as V;
      const t = 2 * v - 1,
        rise = 0.13 * Math.abs(t) ** 3.4 * Math.sin(pi * mix(0.16, 0.8, u));
      return [x + thick * u - rise * 0.55 * u, y + rise - thick * (1 - u), t * half];
    });
  yield;
  // Titanium halo and roll hoop. The painted fairings lift away from them.
  const bent = (m: number, path: number[][], r: number, s: number) =>
    grid(
      m,
      path.length * 7,
      18,
      (u, v) => {
        const p = station(path, u) as V;
        const t = unit(minus(station(path, Math.min(1, u + 0.002)) as V, station(path, Math.max(0, u - 0.002)) as V));
        const a = unit(cross(t, Math.abs(t[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])),
          b = cross(a, t);
        const c = r * Math.cos(tau * v),
          d = r * Math.sin(tau * v);
        return [p[0] + c * a[0] + d * b[0], p[1] + c * a[1] + d * b[1], s * (p[2] + c * a[2] + d * b[2])];
      },
      true,
    );
  for (const s of [-1, 1]) {
    yield;
    bent(titanium, haloRail.slice(2), 0.0185, s);
    tube(titanium, [-1.42, 0.79, s * 0.213], [-1.372, 0.63, s * 0.216], 0.019, 0.022, 20);
    drum(cast, [-1.372, 0.622, s * 0.216], Y, 0.018, 0.027);
    bent(
      titanium,
      [
        [-1.44, 0.66, 0.196],
        [-1.4, 0.78, 0.14],
        [-1.372, 0.88, 0.09],
        [-1.36, 0.918, 0.05],
        [-1.358, 0.93, 0],
      ],
      0.016,
      s,
    );
    tube(titanium, [-1.366, 0.9, s * 0.078], [-1.18, 0.64, s * 0.15], 0.013, 0.015, 16);
    drum(cast, [-1.44, 0.655, s * 0.197], Y, 0.016, 0.034);
    drum(cast, [-1.18, 0.638, s * 0.151], Y, 0.014, 0.028);
    // Side impact tubes, crushed end outboard.
    for (const [x, y, r, end] of [
      [-1.975, 0.452, 0.05, 0.6],
      [-1.99, 0.1, 0.04, 0.56],
    ] as const) {
      const root = cellWidth(x) - 0.012;
      tube(weave, [x, y, s * root], [x + 0.03, y, s * end], r, r * 0.66, 28, 0.74);
      tube(satin, [x + 0.03, y, s * end], [x + 0.03, y, s * (end + 0.002)], r * 0.66, 0.001, 28, 0.74);
      drum(cast, [x, y, s * (root + 0.004)], [0, 0, s], 0.01, r * 1.22, r * 0.9, 28);
      for (let i = 0; i < 6; i++) {
        const a = (tau * i) / 6;
        pin([x + r * 1.1 * Math.cos(a), y + r * 1.1 * Math.sin(a), s * (root + 0.01)], [0, 0, s], 0.004);
      }
    }
  }
  tube(titanium, haloTop, [-2.497, 0.664, 0], 0.017, 0.026, 20, 0.6);
  drum(cast, [-2.5, 0.66, 0], Y, 0.014, 0.036);
  // Crush structures bolt to the front bulkhead and the gearbox.
  fairing(
    weave,
    [
      [-4.4, 0.172, 0, 0.026, 0.044],
      [-4.29, 0.189, 0, 0.041, 0.075],
      [-4.07, 0.248, 0, 0.066, 0.088],
      [-3.85, 0.292, 0, 0.081, 0.093],
      [-3.65, 0.342, 0, 0.097, 0.098],
    ],
    1,
    0.62,
    satin,
  );
  fairing(
    weave,
    [
      [0.112, 0.277, 0, 0.112, 0.112],
      [0.19, 0.277, 0, 0.104, 0.108],
      [0.339, 0.267, 0, 0.083, 0.08],
      [0.532, 0.253, 0, 0.061, 0.062],
    ],
    1,
    0.6,
    satin,
  );
  finish("frame");
  yield;
  if (motion.length > jointLimit) throw new Error("Power unit exceeds the joint palette");
  const palette = new Float32Array(16 * motion.length);
  function pose(angle: number, output: number, selected: number, turbo = 0) {
    motion.forEach((fn, i) => {
      const [x, y, z, a, b = 0] = fn(angle, output, selected, turbo),
        c = Math.cos(a),
        s = Math.sin(a),
        u = Math.cos(b),
        v = Math.sin(b);
      palette.set([u, v, 0, 0, -v * c, u * c, s, 0, v * s, -u * s, c, 0, x, y, z, 1], 16 * i);
    });
    return palette;
  }
  return { parts, pose };
}
