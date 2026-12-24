import { bell, clamp, mix, pi, smooth, table } from "./maths";

// Floor plan from the reference volumes in Appendix C2 of the FIA's 2026
// technical regulations. The outer floor sits one step above the reference
// plane under the chassis, where the plank mounts. The diffuser kicks up
// between two sidewalls and ends ahead of the rear wing.
export const floorPlan = { lead: -2.15, kick: -0.525, exit: 0.3, step: 0.05, wall: 0.345, corner: -0.335, skin: 0.012, cut: -0.7 };

// The regulations' outer edge runs straight between these two widths. The
// upgraded floor pinches in behind the bargeboard's foot.
export const floorHalf = (x: number) =>
  mix(0.77, 0.7, clamp((x - floorPlan.lead) / (floorPlan.corner - floorPlan.lead))) - 0.02 * bell((x + 1.84) / 0.17);

// Behind the cut, slots open the floor from here out to the fences on its edge.
export const slotRoot = (x: number) => mix(0.53, 0.485, clamp((x - floorPlan.cut) / (floorPlan.corner - floorPlan.cut)));

/** Half-width of the unbroken floor. */
const floorSolid = (x: number) => (x < floorPlan.cut ? floorHalf(x) : slotRoot(x));

type Fence = { x0: number; x1: number; low: number; high: number; curl: number; bow: number };

// Baku's two fences ahead of the rear tyre. Each starts curled in behind the
// one before, which leaves a slot, and bows away from the tyre it shields.
export const floorFences: Fence[] = [
  { x0: -0.715, x1: -0.55, low: 0.07, high: 0.102, curl: 0.034, bow: 0.005 },
  { x0: -0.556, x1: -0.336, low: 0.084, high: 0.116, curl: 0.046, bow: 0.019 },
];

export function fencePoint({ x0, x1, low, high, curl, bow }: Fence, u: number, v: number): [number, number, number] {
  const x = mix(x0 + 0.03 * v ** 3, x1, u);
  const crown = mix(low, high, smooth(u / 0.55));
  return [
    x,
    mix(floorPlan.step + 0.002, crown, v),
    floorHalf(x) - 0.004 - curl * (1 - smooth(u / 0.36)) ** 1.6 - bow * Math.sin(pi * v) * smooth(u / 0.5),
  ];
}

export const keelHalf = table([
  [-2.825, 0.051],
  [-2, 0.34],
  [-1.85, 0.39],
  [-1.05, 0.39],
  [-0.775, 0.35],
  [-0.625, 0.3],
  [-0.475, 0.24],
  [0.3, 0.075],
]);

// The leading edge rolls up, so air meets a rounded lip on its way under.
export const entry = (x: number) => 0.02 * (1 - smooth((x - floorPlan.lead) / 0.15)) ** 1.5;

// The kick is rounded over this length either side of it.
const throat = 0.05;
export const rampStart = floorPlan.kick - throat;

export const ramp = (x: number) => {
  const past = clamp(x, rampStart, floorPlan.exit) - floorPlan.kick;
  const rounded = past < throat ? (past + throat) ** 2 / (4 * throat) : past;
  return 0.155 * (rounded / (floorPlan.exit - floorPlan.kick)) ** 1.1;
};

/** Radius of the corner where the diffuser's roof turns down into its sidewalls. */
export const roofCorner = (x: number) => Math.min(0.045, 0.6 * ramp(x));

// Mean height gained by the channel between the sidewalls, net of the keel and the rounded corners.
export const channelRise = (x: number) =>
  (floorPlan.step + entry(x) + ramp(x)) * (1 - Math.min(1, keelHalf(x) / floorPlan.wall)) -
  ((1 - pi / 4) * roofCorner(x) ** 2) / floorPlan.wall;

// Each station of the bargeboard's two panels: x, foot, crown, z and cant.
// The second panel's crown drops off a shoulder, then sweeps out to a blunt tail.
export const boardPanels = [
  [
    [-2.515, 0.17, 0.366, 0.838, -0.018],
    [-2.507, 0.153, 0.398, 0.839, -0.02],
    [-2.492, 0.148, 0.412, 0.84, -0.022],
    [-2.447, 0.147, 0.417, 0.843, -0.025],
    [-2.398, 0.149, 0.42, 0.843, -0.028],
  ],
  [
    [-2.39, 0.15, 0.422, 0.84, -0.03],
    [-2.33, 0.156, 0.425, 0.832, -0.032],
    [-2.28, 0.163, 0.415, 0.823, -0.033],
    [-2.25, 0.168, 0.4, 0.818, -0.032],
    [-2.215, 0.174, 0.371, 0.811, -0.029],
    [-2.18, 0.18, 0.337, 0.804, -0.026],
    [-2.145, 0.186, 0.311, 0.797, -0.022],
    [-2.1, 0.194, 0.287, 0.788, -0.018],
    [-2.05, 0.203, 0.27, 0.777, -0.015],
    [-2.002, 0.211, 0.259, 0.766, -0.012],
  ],
] satisfies [number[][], number[][]];

export const boardLine = boardPanels.flat() as [number, number, number, number, number][];

const boardSide = table(boardLine.map(([x, , , z]) => [x, z]));
const boardFoot = table(boardLine.map(([x, foot]) => [x, foot]));

/** The bargeboard's lower edge at a station: x, height and half-width. */
export const boardFootAt = (x: number): [number, number, number] => [x, boardFoot(x), boardSide(x)];

/** Height of the stay from the tub to the board, by its distance from the centreline. */
export const boardBrace = (z: number) => 0.36 - 0.286 * (Math.abs(z) - 0.28);

// Circulation of the board over inlet speed, positive when it turns air
// inboard. Thin-aerofoil theory on its plan shape, with Helmbold's low-aspect
// correction, in the slower air behind the front tyre.
export const boardCirculation = (() => {
  const first = boardLine[0]!,
    last = boardLine.at(-1)!;
  const length = last[0] - first[0];
  let turning = 0,
    area = 0;
  for (let i = 0; i < 64; i++) {
    const theta = (pi * (i + 0.5)) / 64;
    const x = first[0] + (length * (1 - Math.cos(theta))) / 2;
    turning -= ((boardSide(x + 0.01) - boardSide(x - 0.01)) / 0.02) * (1 - Math.cos(theta)) * (pi / 64);
  }
  for (const [i, [x, foot, crown]] of boardLine.entries()) {
    const next = boardLine[i + 1];
    if (next) area += ((next[0] - x) * (crown - foot + next[2] - next[1])) / 2;
  }
  const aspect = area / length ** 2;
  const slower = 0.74;
  return slower * turning * length * (aspect / (2 + Math.sqrt(4 + aspect * aspect)));
})();

export const fence = 0.235;

export const floorLanes = [
  [0.012, fence],
  [fence, floorPlan.wall],
] as const;

// Underside height above the reference plane. The keel's rounded flank
// spreads its step over 60 mm.
export function deck(x: number, z: number) {
  const side = Math.abs(z);
  const flank = smooth((side - keelHalf(x) - 0.006) / 0.06);
  const radius = roofCorner(x);
  const corner = radius - Math.sqrt(Math.max(0, radius ** 2 - clamp(side - floorPlan.wall + radius, 0, radius) ** 2));
  return flank * (floorPlan.step + entry(x) + Math.max(0, ramp(x) - corner) * (1 - smooth((side - floorPlan.wall) / 0.02)));
}

export const floorTop = (x: number, z: number) =>
  floorPlan.step + floorPlan.skin + entry(x) + ramp(x) * (1 - smooth((Math.abs(z) - floorPlan.wall) / 0.07));

// Clearance of the reference plane at the skid block, in mm, when the 10 mm
// plank below it reaches the road.
export const plankContact = 10;

// Outboard of the diffuser walls the suction bleeds to ambient at the open
// floor edge, so that strip carries half the channel pressure on average.
export const floorStrips = Array.from({ length: 160 }, (_, i) => {
  const { lead, exit, wall, corner } = floorPlan;
  const dx = (exit - lead) / 160;
  const x = lead + (i + 0.5) * dx;
  const width = 2 * wall + Math.max(0, floorSolid(x) - wall) * (1 - smooth((x - corner + 0.12) / 0.12));
  return { x, dx, width, rise: channelRise(x), climb: channelRise(x + dx / 2) - channelRise(x - dx / 2) };
});

// The diffuser's shoulder swells ahead of the rear tyre, over a half-round section.
export const shoulderStart = -0.5,
  shoulderEnd = -0.175,
  shoulderZ = 0.34;

export function shoulderAt(x: number) {
  const swell = Math.sqrt(1 - (1 - clamp((x - shoulderStart) / (0.75 * (shoulderEnd - shoulderStart)))) ** 2);
  return { half: 0.02 + 0.09 * swell, rise: 0.082 * swell };
}

/** The top of the floor beside the rear tyre, over the shoulder where it covers the point or ends just ahead of it. */
export function shoulderTop(x: number, z: number) {
  const { half, rise } = shoulderAt(x);
  const across = (z - shoulderZ) / half;
  return floorTop(x, z) + (x < shoulderEnd + 0.04 && Math.abs(across) < 1 ? rise * Math.sqrt(1 - across * across) : 0);
}
