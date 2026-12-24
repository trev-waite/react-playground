import { bankPoint, crankX, tailpipeY } from "./drivetrain";
import { black, bright, bronze, cast, steel } from "./materials";
import { minus, mix, tau, type V } from "./maths";
import { type UnitMesher, X } from "./unitTools";

const shaftY = 0.405;

/** The exhaust primaries, the turbocharger behind the engine, the charge cooler and the tailpipe. */
export function* turbo(kit: UnitMesher) {
  const { grid, finish, joint, still, block, drum, hose, pin } = kit;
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
    drum(scroll, [x - 0.032, shaftY, 0], X, 0.064, 0.079, 0.055, 48);
    grid(
      scroll,
      56,
      18,
      (u, v) => {
        const a = tau * u,
          r = 0.072 + (0.015 + 0.013 * u) * Math.sin(tau * v);
        return [x + (0.02 + 0.015 * u) * Math.cos(tau * v), shaftY + r * Math.cos(a), r * Math.sin(a)];
      },
      true,
    );
    drum(bright, [x - 0.038, shaftY, 0], X, 0.009, 0.076, 0.055, 48);
    for (let i = 0; i < 10; i++)
      pin([x - 0.038, shaftY + 0.066 * Math.sin((tau * i) / 10), 0.066 * Math.cos((tau * i) / 10)], [-1, 0, 0]);
  }
  drum(bright, [-0.616, shaftY, 0], X, 0.012, 0.061, 0.053, 48);
  drum(cast, [-0.55, shaftY, 0], X, 0.072, 0.042);
  for (const x of [-0.543, -0.495]) {
    drum(bright, [x, shaftY, 0], X, 0.009, 0.048, 0.04);
    drum(black, [x + 0.002, shaftY, 0], X, 0.004, 0.049, 0.047);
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
      [-0.423, shaftY, 0],
      [-0.37, 0.418, 0],
      [-0.31, 0.468, 0],
      [-0.23, tailpipeY, 0],
      [-0.066, tailpipeY, 0],
      [0.098, tailpipeY, 0],
    ],
    0.048,
  );
  drum(steel, [-0.385, 0.411, 0], [1, 0.3, 0], 0.01, 0.052, 0.046);
  drum(bronze, [0.092, tailpipeY, 0], X, 0.007, 0.048, 0.044, 48);
  drum(black, [0.099, tailpipeY, 0], [-1, 0, 0], 0.033, 0.044, 0.043, 48);
  joint((_, __, ___, turbo) => [0, shaftY, 0, turbo]);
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
  still();
  // The compressor blows through a water-cooled charge cooler into the back of the plenum.
  hose(
    steel,
    [
      [-0.58, 0.487, 0],
      [-0.592, 0.51, -0.06],
      [-0.592, 0.498, -0.125],
      [-0.592, 0.45, -0.15],
    ],
    0.026,
  );
  block(cast, [-0.592, 0.402, -0.15], 0.112, 0.1, 0.084);
  for (let j = 0; j < 12; j++) block(steel, [-0.641 + 0.009 * j, 0.402, -0.192], 0.004, 0.09, 0.008);
  for (const x of [-0.622, -0.562]) drum(bright, [x, 0.36, -0.19], [0, 0, -1], 0.018, 0.011, 0.006);
  hose(
    steel,
    [
      [-0.645, 0.41, -0.142],
      [-0.672, 0.418, -0.12],
      [-0.678, 0.428, -0.07],
      [-0.684, 0.428, -0.04],
      [-0.712, 0.43, -0.03],
    ],
    0.026,
  );
  drum(black, [-0.7, 0.43, -0.03], X, 0.022, 0.034, 0.027);
  finish("exhaust");
  yield;
}
