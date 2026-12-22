import { clamp, pi, smooth, table } from "./maths";

// Floor plan from the reference volumes in Appendix C2 of the FIA's 2026
// technical regulations. The outer floor sits one step above the reference
// plane under the chassis, where the plank mounts. The diffuser kicks up
// between two sidewalls and ends ahead of the rear wing.
export const floorPlan = { lead: -2.15, kick: -0.525, exit: 0.3, step: 0.05, wall: 0.345, corner: -0.335, skin: 0.012 };

export const floorHalf = table([
  [-2.15, 0.77],
  [-0.335, 0.7],
]);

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

export const ramp = (x: number) => 0.155 * clamp((x - floorPlan.kick) / (floorPlan.exit - floorPlan.kick)) ** 1.1;

// Mean height gained by the channel between the sidewalls, net of the keel.
export const channelRise = (x: number) => (floorPlan.step + ramp(x)) * (1 - Math.min(1, keelHalf(x) / floorPlan.wall));

// Each station of the bargeboard's two panels: x, foot, crown, z and cant.
export const boardPanels = [
  [
    [-2.556, 0.168, 0.372, 0.866, -0.02],
    [-2.548, 0.152, 0.402, 0.867, -0.022],
    [-2.532, 0.148, 0.413, 0.867, -0.024],
    [-2.47, 0.147, 0.417, 0.868, -0.026],
    [-2.408, 0.149, 0.42, 0.865, -0.028],
  ],
  [
    [-2.4, 0.15, 0.421, 0.86, -0.03],
    [-2.35, 0.152, 0.423, 0.85, -0.032],
    [-2.295, 0.156, 0.421, 0.838, -0.033],
    [-2.26, 0.163, 0.391, 0.829, -0.032],
    [-2.195, 0.174, 0.318, 0.812, -0.027],
    [-2.13, 0.184, 0.278, 0.796, -0.021],
    [-2.06, 0.193, 0.262, 0.78, -0.015],
    [-2.002, 0.2, 0.256, 0.766, -0.012],
  ],
] satisfies [number[][], number[][]];

// Circulation of the board over inlet speed, positive when it turns air
// inboard. Thin-aerofoil theory on its plan shape, with Helmbold's low-aspect
// correction, in the slower air behind the front tyre.
export const boardLine = boardPanels.flat() as [number, number, number, number, number][];

export const boardCirculation = (() => {
  const first = boardLine[0]!,
    last = boardLine.at(-1)!;
  const length = last[0] - first[0];
  const side = table(boardLine.map(([x, , , z]) => [x, z]));
  let turning = 0,
    area = 0;
  for (let i = 0; i < 64; i++) {
    const theta = (pi * (i + 0.5)) / 64;
    const x = first[0] + (length * (1 - Math.cos(theta))) / 2;
    turning -= ((side(x + 0.01) - side(x - 0.01)) / 0.02) * (1 - Math.cos(theta)) * (pi / 64);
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
  return flank * (floorPlan.step + ramp(x) * (1 - smooth((side - floorPlan.wall) / 0.02)));
}

export const floorTop = (x: number, z: number) =>
  floorPlan.step + floorPlan.skin + ramp(x) * (1 - smooth((Math.abs(z) - floorPlan.wall) / 0.07));

// Clearance of the reference plane at the skid block, in mm, when the 10 mm
// plank below it reaches the road.
export const plankContact = 10;

// Outboard of the diffuser walls the suction bleeds to ambient at the open
// floor edge, so that strip carries half the channel pressure on average.
export const floorStrips = Array.from({ length: 160 }, (_, i) => {
  const { lead, exit, wall, corner } = floorPlan;
  const dx = (exit - lead) / 160;
  const x = lead + (i + 0.5) * dx;
  const width = 2 * wall + Math.max(0, floorHalf(x) - wall) * (1 - smooth((x - corner + 0.12) / 0.12));
  return { x, dx, width, rise: channelRise(x), climb: channelRise(x + dx / 2) - channelRise(x - dx / 2) };
});
