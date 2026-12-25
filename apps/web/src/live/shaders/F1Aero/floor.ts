import { bell, clamp, mix, pi, smooth, table } from "./maths";

// Floor plan from the reference volumes in Appendix C2 of the FIA's 2026
// technical regulations. The outer floor sits one step above the reference
// plane under the chassis, where the plank mounts. The diffuser kicks up
// between two sidewalls and ends ahead of the rear wing.
export const floorPlan = { lead: -2.15, kick: -0.525, exit: 0.3, step: 0.05, wall: 0.345, corner: -0.335, skin: 0.012, cut: -0.715 };

// The regulations' outer edge runs straight between these two widths. The
// upgraded floor pinches in behind the bargeboard's foot.
export const floorHalf = (x: number) =>
  mix(0.77, 0.7, clamp((x - floorPlan.lead) / (floorPlan.corner - floorPlan.lead))) - 0.02 * bell((x + 1.84) / 0.17);

// Behind the cut, slots open the floor from here out to the fences on its edge.
export const slotRoot = (x: number) => mix(0.53, 0.485, clamp((x - floorPlan.cut) / (floorPlan.corner - floorPlan.cut)));

/** Half-width of the unbroken floor. */
const floorSolid = (x: number) => (x < floorPlan.cut ? floorHalf(x) : slotRoot(x));

type Fence = { front: [number, number]; back: [number, number]; low: number; high: number; curl: number; bow: number };

// Baku's two fences ahead of the rear tyre, front and rear edges given at the
// foot and the crown. The first stands alone. The second starts on a slanted
// line behind the last slot's flank, and hollows into a gutter with a blunt tail.
export const floorFences: Fence[] = [
  { front: [-0.706, -0.672], back: [-0.556, -0.606], low: 0.089, high: 0.093, curl: 0.012, bow: -0.002 },
  { front: [-0.445, -0.512], back: [-0.334, -0.332], low: 0.092, high: 0.114, curl: 0, bow: 0.021 },
];

export function fencePoint({ front, back, low, high, curl, bow }: Fence, u: number, v: number): [number, number, number] {
  const x = mix(mix(front[0], front[1], v * v), mix(back[0], back[1], v), u);
  return [
    x,
    mix(floorPlan.step + 0.002, mix(low, high, smooth(u)), v),
    floorHalf(x) - 0.001 - curl * v * v * (1 - smooth(u / 0.3)) - bow * Math.sin(pi * v) * smooth(u / 0.35),
  ];
}

const keelBow = table([
  [-2.825, 0.051],
  [-2.25, 0.279],
  [-2.1, 0.33],
  [-2, 0.358],
  [-1.85, 0.39],
]);
/** The keel's boat tail wraps the gearbox, then rounds off from its shoulder to its end under the diffuser's roof. */
export const keelTail = { shoulder: -0.05, end: 0.2 };
export const keelHalf = (x: number) => {
  const closing = clamp((x - keelTail.shoulder) / (keelTail.end - keelTail.shoulder));
  return mix(keelBow(x), 0.15, smooth((x + 1.1) / 0.95)) * Math.sqrt(1 - closing * closing);
};
/** The tail's foot sweeps up from the reference plane at 0 to the diffuser's roof at 1, so the exit is open across the middle. */
export const keelSweep = (x: number) => smooth((x + 0.3) / (keelTail.end + 0.3)) ** 1.5;

// The leading edge rolls up, so air meets a rounded lip on its way under.
export const entry = (x: number) => 0.02 * (1 - smooth((x - floorPlan.lead) / 0.15)) ** 1.5;

// The floor's leading edge stands up over the inlet, as raced from Silverstone.
// The hump closes over the air it takes in: it falls to the flat floor behind,
// slopes to the floor's edge outboard, and dies inside the survival cell's wall.
export const inletEnd = floorPlan.lead + 0.55;
const hump = (x: number, z: number) => {
  if (x >= inletEnd) return 0;
  const back = clamp((x - floorPlan.lead) / (inletEnd - floorPlan.lead));
  const crest = mix(0.6, 0.42, back),
    foot = mix(0.735, 0.66, back);
  const side = Math.abs(z);
  return 0.135 * (1 - smooth(back)) * smooth((side - 0.262) / 0.022) * (1 - smooth((side - crest) / (foot - crest)));
};
/** How far the inlet's roof stands above the flat floor's underside. Its lip is thicker than the skin behind it. */
const inletRise = (x: number, z: number) => Math.max(0, hump(x, z) - 0.014 * (1 - smooth((x - floorPlan.lead) / 0.14)));

/** The floor's underside ahead of the diffuser, outboard of the keel. */
export const floorUnder = (x: number, z: number) => floorPlan.step + entry(x) + inletRise(x, z);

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

// The inlet's height averaged across the whole floor, which feeds the channel.
const inletMean = table(
  Array.from({ length: 23 }, (_, i): [number, number] => {
    const x = mix(floorPlan.lead, inletEnd, i / 22);
    let sum = 0;
    for (let k = 0; k < 64; k++) {
      const z = (floorHalf(x) * (k + 0.5)) / 64;
      if (z > keelHalf(x)) sum += inletRise(x, z) / 64;
    }
    return [x, sum];
  }),
);

// Mean height gained by the channel between the sidewalls, net of the keel and the rounded corners.
export const channelRise = (x: number) =>
  inletMean(x) +
  (floorPlan.step + entry(x) + ramp(x)) * (1 - (1 - keelSweep(x)) * Math.min(1, keelHalf(x) / floorPlan.wall)) -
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

// Height of the air's way under the car above the reference plane, below the
// inlet's vanes. The keel's rounded flank spreads its step over 60 mm.
export function channelRoof(x: number, z: number) {
  const side = Math.abs(z);
  const flank = mix(smooth((side - keelHalf(x) - 0.006) / 0.06), 1, keelSweep(x));
  const radius = roofCorner(x);
  const corner = radius - Math.sqrt(Math.max(0, radius ** 2 - clamp(side - floorPlan.wall + radius, 0, radius) ** 2));
  return flank * (floorPlan.step + entry(x) + Math.max(0, ramp(x) - corner) * (1 - smooth((side - floorPlan.wall) / 0.02)));
}

/** Underside height above the reference plane. */
export const deck = (x: number, z: number) => channelRoof(x, z) + smooth((Math.abs(z) - keelHalf(x) - 0.006) / 0.06) * inletRise(x, z);

export const floorTop = (x: number, z: number) =>
  floorPlan.step + floorPlan.skin + entry(x) + hump(x, z) + ramp(x) * (1 - smooth((Math.abs(z) - floorPlan.wall) / 0.07));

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
  const climb = channelRise(x + dx / 2) - channelRise(x - dx / 2);
  // The inlet's roof spans the floor, the diffuser's only the space between its walls.
  const inlet = inletMean(x + dx / 2) - inletMean(x - dx / 2);
  return { x, dx, width, rise: channelRise(x), climb: climb + inlet * (floorHalf(x) / wall - 1) };
});

// The diffuser's shoulder swells ahead of the rear tyre, beside the sidepod's
// tail. Its flank scoops back in to the sidewall at `scoop`.
export const podSpan = { start: -0.6, scoop: -0.265, end: floorPlan.exit };
export const podBase = 0.33;
/** How far the sidewall stands outboard of the crest, and the radius of the shoulder between them. */
export const wallGap = 0.0305;

/** The line where the shoulder's flank has flared out flat, and the slots' inner wall starts to climb. */
export const podToe = (x: number) => mix(0.478, 0.408, smooth((x - floorPlan.cut) / 0.4));

const swell = (x: number) => smooth((x - podSpan.start) / 0.2);

export const podCrest = (x: number) => {
  const roof = floorTop(x, 0);
  // The crown levels off, then takes up the diffuser's slope with no crease between them.
  const over = (0.188 - roof) / 2;
  const blend = 0.012 * smooth((podSpan.end - x) / 0.25);
  return roof + 0.0006 + (over + Math.hypot(over, blend)) * swell(x);
};

/** Where the crown's inboard side meets the roof, under the gearbox. */
export const podInside = (x: number) => mix(0.1, 0.03, smooth((x + 0.35) / 0.4));
/** The crown's height over its inboard side, from the roof at 0 to the full crest at 1. */
export const podCrown = (t: number) => smooth(t / 0.7);

/** The flank's height and half-width, `t` of the way from the crest to its foot. */
export function podFlank(x: number, t: number): [number, number] {
  const base = floorTop(x, 0.5) - 0.002,
    height = podCrest(x) - base;
  // A round shoulder, then a wide flare into the floor. The toe rises later than the crest, so it sweeps back.
  const late = x > podSpan.start ? swell(x - 0.14 * t ** 1.25) / swell(x) : 0;
  const flare = base + height * (1 - smooth(t ** 1.15)) * late;
  // It scoops in to the sidewall behind, upright under its rounded shoulder, the foot ahead of the crest.
  const scooped = smooth((x - podSpan.scoop + 0.135 - 0.04 * (1 - t)) / 0.095);
  const run = t * (height + (pi / 2 - 1) * wallGap);
  const turn = Math.min(run / wallGap, pi / 2);
  const upright = podCrest(x) - wallGap * (1 - Math.cos(turn)) - Math.max(0, run - (pi / 2) * wallGap);
  return [mix(flare, upright, scooped), podBase + mix(t * (podToe(x) - 0.002 - podBase), wallGap * Math.sin(turn), scooped)];
}

/** The top of the floor beside the rear tyre, over the shoulder where it covers the point and the crest outboard of it. */
export function shoulderTop(x: number, z: number) {
  const crest = 0.09 * smooth((x + 0.5) / 0.17) * (1 - smooth((x + 0.3) / 0.06)) * smooth((z - 0.36) / 0.04) * (1 - 0.4 * smooth((z - 0.5) / 0.2));
  const top = floorTop(x, z) + crest;
  if (x < podSpan.start || x > podSpan.end) return top;
  if (z > podBase) {
    let inner = podFlank(x, 0);
    for (let t = 0.1; t < 1.05; t += 0.1) {
      const outer = podFlank(x, Math.min(1, t));
      if (outer[1] >= z) return Math.max(top, mix(inner[0], outer[0], (z - inner[1]) / Math.max(1e-6, outer[1] - inner[1])));
      inner = outer;
    }
    return top;
  }
  const cover = podCrown((z - podInside(x)) / (podBase - podInside(x)));
  return mix(top, Math.max(top, podCrest(x)), cover);
}
