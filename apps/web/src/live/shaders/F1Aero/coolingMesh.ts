import { intakePoint, podBed, podKeel, type Surface } from "./bodywork";
import { bankPoint, camHeight, camOffset } from "./drivetrain";
import { black, bright, carbon, cast, gold, rubber, steel, weave } from "./materials";
import { mix, smooth, tau, type V } from "./maths";
import { type UnitMesher, X, Y } from "./unitTools";

/** Fuel and oil, the radiators in the pods, and the airbox's three ducts to the turbo and the rear cooler. */
export function* cooling(kit: UnitMesher) {
  const { grid, tube, fairing, finish, block, drum, hose, pin } = kit;
  // Rubber fuel bladder behind the seat, over the energy store.
  fairing(
    rubber,
    [
      [-1.75, 0.262, 0, 0.058, 0.185],
      [-1.69, 0.278, 0, 0.075, 0.222],
      [-1.62, 0.31, 0, 0.105, 0.236],
      [-1.55, 0.366, 0, 0.16, 0.238],
      [-1.48, 0.414, 0, 0.198, 0.238],
      [-1.38, 0.42, 0, 0.2, 0.236],
      [-1.29, 0.418, 0, 0.192, 0.23],
      [-1.268, 0.418, 0, 0.176, 0.214],
    ],
    1,
    0.5,
    rubber,
  );
  drum(cast, [-1.4, 0.61, 0.1], Y, 0.014, 0.052, 0, 36);
  for (let i = 0; i < 10; i++) pin([-1.4 + 0.043 * Math.cos((tau * i) / 10), 0.622, 0.1 + 0.043 * Math.sin((tau * i) / 10)], Y, 0.004);
  // The oil tank stands in the recess between the fuel and the engine.
  const tank = (inset: number): Surface => (u, v) => {
    const end = (1 - Math.abs(2 * u - 1) ** 9) ** 0.5;
    return [
      -1.214 + (0.037 - inset) * end * Math.cos(tau * v),
      mix(0.168, 0.55, u),
      (0.108 - inset) * end * Math.sin(tau * v),
    ];
  };
  grid(bright, 28, 36, tank(0), true);
  for (const y of [0.24, 0.47]) grid(steel, 1, 36, (u, v) => {
    const p = tank(-0.0015)(0.5, v);
    return [p[0], y + 0.014 * u, p[2]];
  }, true);
  drum(cast, [-1.214, 0.546, 0.045], Y, 0.02, 0.021);
  drum(steel, [-1.18, 0.21, 0.05], X, 0.03, 0.013);
  const pump = bankPoint(-1.124, 1, camHeight, -camOffset);
  drum(cast, [-1.27, 0.5, 0.15], X, 0.024, 0.02);
  hose(black, [[-1.246, 0.5, 0.15], [-1.2, 0.48, 0.165], [-1.16, 0.37, 0.17], pump], 0.0075);
  yield;
  // Each pod's duct opens under a radiator that lies back towards the tail,
  // so air comes up through the core and leaves over the engine.
  const front = podBed(-1.6) - 0.045,
    rear = podBed(-1.24) - 0.063;
  const core = (x: number, out = 0) => mix(front, rear, (x + 1.6) / 0.36) + out;
  // It starts where the inlet's own duct ends. Rows give x, the share of the room between the radiator and the pod's
  // underside that it takes, and its inner and outer edges.
  const mouth = Array.from({ length: 64 }, (_, i) => intakePoint(1, i / 64, 1));
  const [x, ...ends] = [0, 1, 2].map(k => mouth.map(p => p[k]!)) as [number[], number[], number[]];
  const duct = [
    [x[0]!, ...ends.flatMap(end => [Math.min(...end), Math.max(...end)])],
    ...[
      [-1.6, 0.87, 0.325, 0.55],
      [-1.45, 0.87, 0.305, 0.57],
      [-1.31, 0.48, 0.3, 0.56],
      [-1.24, 0.12, 0.3, 0.54],
    ].map(([x, share, inner, outer]) => {
      const roof = core(x!, -0.017);
      return [x!, mix(roof, podKeel(x!), share!), roof, inner!, outer!];
    }),
  ];
  const between = (x: number) => {
    const i = Math.max(1, duct.findIndex(row => row[0]! >= x));
    const a = duct[i - 1]!,
      b = duct[i]!;
    return a.map((n, k) => mix(n, b[k]!, (x - a[0]!) / (b[0]! - a[0]!)));
  };
  for (const s of [-1, 1]) {
    yield;
    const tunnel = (x: number, v: number, out = 0): V => {
      const [, floor, roof, inner, outer] = between(x) as [number, number, number, number, number];
      const round = (n: number) => Math.sign(n) * Math.abs(n) ** 0.6;
      return [
        x,
        (floor + roof) / 2 + ((roof - floor) / 2 + out) * round(Math.sin(tau * v)),
        s * ((inner + outer) / 2 + ((outer - inner) / 2 + out) * round(Math.cos(tau * v))),
      ];
    };
    grid(weave, 32, 48, (u, v) => tunnel(mix(-1.65, -1.24, u), v), true);
    // Foil shields the duct's hot end.
    grid(gold, 12, 20, (u, v) => tunnel(mix(-1.42, -1.245, u), mix(0.6, 1.02, v), 0.0025 + 0.0012 * Math.sin(47 * u) * Math.sin(61 * v)));
    const slab = (z0: number, z1: number, thick: number): Surface => (u, v) => {
      const corner = [
        [z0, -thick],
        [z1, -thick],
        [z1, thick],
        [z0, thick],
        [z0, -thick],
      ][Math.round(4 * v)] as [number, number];
      const x = mix(-1.585, -1.255, u);
      return [x, core(x, corner[1]), s * corner[0]];
    };
    grid(black, 1, 4, slab(0.31, 0.582, 0.014));
    for (const z of [0.305, 0.585]) grid(cast, 1, 4, slab(z - 0.006, z + 0.006, 0.019));
    for (let j = 0; j < 44; j++) {
      const x = mix(-1.578, -1.262, j / 43);
      tube(steel, [x, core(x, 0.0145), s * 0.312], [x, core(x, 0.0145), s * 0.58], 0.0019, 0.0019, 6);
    }
    for (const x of [-1.6, -1.24]) {
      tube(cast, [x, core(x), s * 0.3], [x, core(x), s * 0.59], 0.021, 0.021, 20);
      for (const z of [0.3, 0.584]) drum(bright, [x, core(x), s * z], [0, 0, s], 0.007, 0.023);
    }
    hose(
      black,
      [
        [-1.6, core(-1.6), s * 0.31],
        [-1.5, core(-1.5, 0.028), s * 0.306],
        [-1.24, core(-1.24, 0.03), s * 0.302],
        [-1.12, 0.33, s * 0.27],
        [-1.05, 0.262, s * 0.18],
      ],
      0.011,
    );
    hose(
      black,
      [
        [-1.24, core(-1.24), s * 0.3],
        [-1.19, 0.27, s * 0.3],
        [-1.11, 0.2, s * 0.24],
        [-1.05, 0.17, s * 0.13],
      ],
      0.015,
    );
    // The electronics take their own small loop from the pod.
    hose(
      black,
      [
        [-1.356, 0.156, s * 0.2],
        [-1.36, 0.2, s * 0.26],
        [-1.42, 0.275, s * 0.3],
        [-1.5, 0.32, s * 0.308],
        [-1.585, core(-1.585, -0.025), s * 0.306],
      ],
      0.009,
    );
  }
  // The middle duct feeds the compressor. The outer two run down the spine to
  // a cooler over the gearbox, which breathes out either side of the tailpipe.
  hose(
    carbon,
    [
      [-1.33, 0.868, 0],
      [-1.15, 0.803, 0],
      [-0.93, 0.705, 0],
      [-0.785, 0.625, 0],
      [-0.716, 0.56, 0],
      [-0.683, 0.495, 0],
      [-0.669, 0.452, 0],
      [-0.654, 0.431, 0],
      [-0.634, 0.425, 0],
    ],
    u => mix(0.043, 0.036, smooth((u - 0.5) / 0.35)),
  );
  for (const s of [-1, 1]) {
    yield;
    hose(
      carbon,
      [
        [-1.33, 0.858, s * 0.082],
        [-1.15, 0.788, s * 0.078],
        [-0.93, 0.688, s * 0.083],
        [-0.78, 0.614, s * 0.088],
        [-0.71, 0.587, s * 0.086],
      ],
      0.031,
    );
    // Each one spreads to feed its half of the cooler's front edge.
    grid(
      carbon,
      16,
      48,
      (u, v) => {
        const t = smooth(u);
        const shape = (n: number) => Math.sign(n) * Math.abs(n) ** mix(1, 0.4, t);
        const rise = mix(0.031, 0.025, t) * shape(Math.cos(tau * v));
        return [
          mix(-0.71, -0.63, u) + 0.36 * rise * (1 - t),
          mix(0.587 - 0.03 * u, 0.554, t) + mix(0.933, 1, t) * rise,
          s * (mix(0.086, 0.051, t) + mix(0.031, 0.048, t) * shape(Math.sin(tau * v))),
        ];
      },
      true,
    );
    for (const [x, y] of [
      [-1.15, 0.788],
      [-0.9, 0.674],
    ] as const)
      drum(steel, [x, y, s * 0.0805], [1, -0.43, 0], 0.008, 0.0335, 0.03);
  }
  drum(steel, [-1.15, 0.803, 0], [1, -0.4, 0], 0.008, 0.0455, 0.042);
  const cooler: V = [-0.5, 0.554, 0];
  for (const s of [-1, 1]) {
    block(cast, [cooler[0], cooler[1], s * 0.1], 0.25, 0.052, 0.02);
    block(cast, [cooler[0] + s * 0.118, cooler[1], 0], 0.016, 0.052, 0.2);
    drum(bright, [cooler[0] + 0.09 * s, cooler[1] - 0.012, 0.108], [0, 0, 1], 0.02, 0.012, 0.007);
    tube(weave, [-0.42, cooler[1] - 0.02, s * 0.09], [-0.42, 0.305, s * 0.1], 0.009);
  }
  block(black, cooler, 0.226, 0.036, 0.186);
  for (let j = 0; j < 26; j++) block(steel, [cooler[0] - 0.105 + 0.0084 * j, cooler[1], 0], 0.0028, 0.046, 0.186);
  finish("cooling");
  yield;
}
