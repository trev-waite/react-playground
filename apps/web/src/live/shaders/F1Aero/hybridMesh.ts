import { crankY, engineFront } from "./drivetrain";
import { black, bright, bronze, cast, copper, hv, steel, weave } from "./materials";
import { mix, pi, tau, type V } from "./maths";
import { type UnitMesher, X, Y } from "./unitTools";

// The motor-generator lies ahead of the engine, in a recess in the back of the
// survival cell, and drives the crank's nose through a fixed train.
const motorZ = -0.1222,
  idlerZ = -0.078,
  train = engineFront - 0.022,
  inverter = -1.386;

/** The motor-generator and its gear train, the energy store and its power electronics. */
export function* hybrid(kit: UnitMesher) {
  const { grid, tube, finish, joint, still, block, drum, hose, pin, gear } = kit;
  joint(a => [0, crankY, 0, a]);
  gear(42, train, 0.014, 0.0026, 0.023);
  drum(cast, [train - 0.001, 0, 0], X, 0.016, 0.031, 0.02);
  joint(a => [0, crankY, idlerZ, (a * -42) / 18]);
  gear(18, train, 0.014, 0.0026, 0.012, bright, pi / 18);
  joint(a => [0, crankY, motorZ, (a * 42) / 16 + pi / 16]);
  gear(16, train, 0.014, 0.0026, 0.011, bronze);
  drum(steel, [train - 0.138, 0, 0], X, 0.156, 0.012);
  drum(copper, [train - 0.12, 0, 0], X, 0.096, 0.036, 0.011);
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12;
    block(bright, [train - 0.072, 0.036 * Math.cos(a), 0.036 * Math.sin(a)], 0.09, 0.003, 0.008, a);
  }
  still();
  for (const x of [train - 0.132, train - 0.018]) drum(cast, [x, crankY, motorZ], X, 0.009, 0.057, 0.013, 36);
  drum(steel, [train - 0.012, crankY, idlerZ], X, 0.036, 0.009);
  drum(bright, [train - 0.012, crankY, 0], X, 0.014, 0.018);
  for (const z of [0, idlerZ, motorZ]) drum(cast, [train + 0.015, crankY, z], X, 0.007, 0.019, 0.01);
  for (const s of [-1, 1]) {
    block(steel, [train - 0.07, 0.03, motorZ + s * 0.032], 0.118, 0.014, 0.013);
    pin([train - 0.022, 0.037, motorZ + s * 0.032], Y);
  }
  // The stator's steel stack and copper windings, with a window cut to show the rotor.
  const window = [0.35, 1.75] as const;
  const round = (x: number, r: number, v: number): V => {
    const a = mix(window[1], window[0] + tau, v);
    return [x, crankY + r * Math.cos(a), motorZ + r * Math.sin(a)];
  };
  const stack = [
    [-0.108, 0.0385],
    ...Array.from({ length: 25 }, (_, i) => [-0.108 + 0.003 * i, i % 2 ? 0.0488 : 0.05]),
    [-0.036, 0.0385],
    [-0.108, 0.0385],
  ];
  const ring = (u: number, v: number) => {
    const [x, r] = stack[Math.round(u * (stack.length - 1))] as [number, number];
    return round(train + x, r, v);
  };
  grid(steel, stack.length - 1, 64, ring);
  for (const end of [0, 1]) grid(steel, 1, 12, (u, v) => round(train + mix(-0.108, -0.036, v), mix(0.0385, 0.0494, u), end));
  for (const x of [train - 0.114, train - 0.03]) {
    const winding = (u: number, v: number, out = 1) => {
      const bulge = (0.0072 + 0.0008 * Math.cos(110 * v)) * out;
      return round(x + bulge * Math.cos(tau * u), 0.0445 + bulge * 0.8 * Math.sin(tau * u), v);
    };
    grid(copper, 12, 160, winding);
    for (const end of [0, 1]) grid(copper, 1, 16, (u, v) => winding(v, end, u));
  }
  finish("battery", false, "motor");
  yield;
  drum(black, [train - 0.123, crankY, motorZ], X, 0.106, 0.058, 0.053, 36);
  for (let i = 0; i < 8; i++) drum(steel, [train - 0.119 + i * 0.013, crankY, motorZ], X, 0.005, 0.061, 0.056, 36);
  for (const [z, r] of [
    [0, 0.061],
    [idlerZ, 0.031],
    [motorZ, 0.026],
  ] as const) {
    const face = train - 0.009;
    drum(cast, [face, crankY, z], X, 0.028, r);
    drum(bronze, [face - 0.005, crankY, z], X, 0.006, r * 0.87);
    drum(copper, [face - 0.007, crankY, z], X, 0.004, r * 0.69, r * 0.55);
    for (let j = 0; j < 6; j++)
      pin([face, crankY + 0.92 * r * Math.cos((j * pi) / 3), z + 0.92 * r * Math.sin((j * pi) / 3)], [-1, 0, 0], 0.003);
  }
  finish("battery", true, "motor");
  yield;
  // The energy store and the power electronics share one enclosure under the fuel cell.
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
    block(bright, [inverter, 0.178, s * 0.179], 0.126, 0.006, 0.008);
    block(steel, [inverter, 0.119, s * 0.182], 0.06, 0.038, 0.012);
  }
  block(cast, [inverter, 0.119, 0], 0.13, 0.188, 0.356);
  block(steel, [inverter, 0.215, 0], 0.127, 0.009, 0.35);
  block(black, [inverter, 0.22, 0], 0.1, 0.004, 0.289);
  for (const s of [-1, 1]) {
    yield;
    for (let i = 0; i < 5; i++) pin([inverter + (i - 2) * 0.027, 0.22, s * 0.161], Y, 0.004);
    drum(bright, [inverter + 0.03, 0.156, s * 0.176], [0, 0, s], 0.031, 0.014, 0.009, 18);
    drum(black, [inverter + 0.03, 0.156, s * 0.201], [0, 0, s], 0.009, 0.016, 0.009, 12);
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
    block(black, [inverter, 0.121, s * 0.18], 0.08, 0.062, 0.009);
    for (const x of [inverter - 0.045, inverter + 0.045]) pin([x, 0.12, s * 0.182], [0, 0, s]);
  }
  // Three short phases cross from the electronics to the motor just behind them.
  for (let i = 0; i < 3; i++) {
    const from = -0.05 - 0.036 * i,
      x = train - 0.106 + 0.036 * i;
    drum(black, [inverter + 0.055, 0.185, from], X, 0.02, 0.0125);
    hose(
      hv,
      [
        [inverter + 0.07, 0.185, from],
        [inverter + 0.094, 0.189, from],
        [x - 0.018, 0.186, (from + motorZ) / 2],
        [x, 0.172, motorZ],
        [x, 0.152, motorZ],
      ],
      0.0085,
    );
    drum(steel, [x, 0.146, motorZ], Y, 0.014, 0.0115);
  }
  finish("battery");
  yield;
  block(weave, [-1.711, 0.187, 0], 0.412, 0.016, 0.39);
  for (const s of [-1, 1]) block(hv, [-1.711, 0.196, s * 0.144], 0.393, 0.003, 0.009);
  finish("battery", true);
  yield;
}
