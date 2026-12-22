import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { linkProgram, startGlCanvas, uniformsOf } from "@/live/kit/glCanvas";
import { watchTone } from "@/live/kit/Stage/tone";
import {
  endplateFlow,
  diveSection,
  diveSpan,
  diveTip,
  endplateWall,
  footplate,
  footSkin,
  tipWidth,
} from "@/live/kit/frontEndplate";
import { type Filament, type VortexSource, vortexFragment, vortexPass, vortexVertex, wingPair } from "@/live/kit/vortexFilaments";
import {
  carFlow,
  chordSamples,
  decodePressure,
  elementRows,
  fieldRide,
  floorSamples,
  surfacePressure,
  washBoxes,
  washSize,
} from "@/live/kit/surfacePressure";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { carBox, isAir, sampleCarField } from "@/live/kit/carField";
import { axleLoads, heaveStiffness, settle, tyreLoads } from "@/live/kit/aeroPlatform";

const SLIDERS = {"density":1225,"traces":36,"playback":40};

// frontRide is the clearance the front wing sees once the car pitches.
type Setup = { frontOpening?: number; ride: number; opening: number; speed: number; frontRide?: number };
// Static ride is set so the floor works near its peak once loaded at speed.
const baseline: Setup = { frontOpening: 0, ride: 55, opening: 0, speed: 240 };
const pi = Math.PI;
const tau = 2 * pi;
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const bell = (x: number) => Math.exp(-x * x);
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
type V = [number, number, number];
const minus = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = ([x, y, z]: V, [a, b, c]: V): V => [y * c - z * b, z * a - x * c, x * b - y * a];
function unit(v: V): V {
  const d = Math.hypot(...v) || 1;
  return [v[0] / d, v[1] / d, v[2] / d];
}

// Metres, rear axle at x=0, positive x downstream. The two flaps share a hinge line.
const span = 1.19;
// FIA C10.7.2 rim dimensions and nominal slick treads, in metres.
// The inflated section beyond the lip is estimated from rear and plan views.
const frontTyre = { tread: 0.28, radius: 0.3525, seat: 0.315, rim: 0.334, width: 0.335 };
const rearTyre = { tread: 0.375, radius: 0.355, seat: 0.4013, rim: 0.4203, width: 0.421 };
type Tyre = typeof rearTyre;
// Static tyre deflection in metres. The tread flattens while the rim
// and the outboard suspension pickups translate with the hub.
const deflection = 0.007;
const hubHeight = (tyre: Tyre) => tyre.radius - deflection;
export function loadedTread(y: number) {
  const h = y - deflection;
  return h <= 0 ? 0 : h < 0.006 ? h * smooth(h / 0.006) : h;
}
const outboard = (tyre: Tyre) => (tyre === frontTyre ? 0.931 : 0.949);
const wheelCenter = (tyre: Tyre) => outboard(tyre) - tyre.width / 2;
const tyreArea = (tyre: Tyre) => 2 * tyre.width * tyre.radius;
export function slickProfile(front: boolean): [number, number][] {
  const { seat, width, radius, tread } = front ? frontTyre : rearTyre;
  const half = width / 2,
    edge = tread / 2;
  return [
    [seat / 2, 0.2314],
    [seat / 2, 0.247],
    [half - 0.004, 0.257],
    [half - 0.001, 0.269],
    [half, 0.283],
    [half - 0.001, 0.308],
    [half - 0.004, radius - 0.031],
    [half - 0.008, radius - 0.02],
    [edge + 0.011, radius - 0.011],
    [edge + 0.006, radius - 0.006],
    [edge, radius - 0.003],
    [edge - 0.012, radius - 0.001],
    [edge * 0.68, radius - 0.0004],
    [0, radius],
  ];
}
export const sections = [
  { x: 0.218, y: 0.702, c: 0.233, angle: 8, camber: 0.046, thickness: 0.114 },
  { x: 0.426, y: 0.761, c: 0.124, angle: 32, camber: 0.032, thickness: 0.091 },
  { x: 0.518, y: 0.844, c: 0.113, angle: 38, camber: 0.024, thickness: 0.079 },
];
// Lower and upper edge of the rear endplate at each station.
const rearEndplate = [
  [0.212, 0.737, 0.765],
  [0.27, 0.64, 0.83],
  [0.34, 0.55, 0.9],
  [0.39, 0.45, 0.935],
  [0.42, 0.36, 0.945],
  [0.47, 0.34, 0.956],
  [0.572, 0.34, 0.96],
  [0.65, 0.34, 0.959],
  [0.673, 0.35, 0.943],
];
const spoon = (z: number) => 0.03 * smooth((Math.abs(z) / (span / 2)) ** 1.6);
const topFlap = sections[2]!;
const pivotX = topFlap.x + topFlap.c * Math.cos((topFlap.angle * pi) / 180);
const pivotY = topFlap.y + topFlap.c * Math.sin((topFlap.angle * pi) / 180) + spoon(span / 2);
const rearRotation = (opening: number) => (((34 * pi) / 180) * opening) / 100;
export const frontSections = [
  { x: -4.53, y: 0.059, c: 0.346, angle: 3.4, camber: 0.049, thickness: 0.103 },
  { x: -4.205, y: 0.098, c: 0.124, angle: 19, camber: 0.036, thickness: 0.084 },
  { x: -4.096, y: 0.155, c: 0.109, angle: 25, camber: 0.031, thickness: 0.076 },
];
const frontHalf = 0.715;
function cant(z: number, slope: number, t: number) {
  return z + slope * smooth(t) + 0.003 * Math.sin(pi * t);
}
const sweep = (v: number) => 0.105 * smooth((v - 0.12) / 0.88);
function frontRise(v: number, i: number) {
  const crown = bell((v - 0.811) / 0.215);
  return (
    0.045 * smooth((v - 0.36) / 0.59) -
    0.009 * bell((v - 0.265) / 0.24) +
    0.008 * crown +
    0.047 * smooth((v - 0.62) / 0.36) +
    i * (0.021 * crown - 0.01 * v ** 5 - 0.006 * bell((v - 0.19) / 0.247))
  );
}
export function frontPoint(i: number, t: number, v: number, face: number, s: number, opening = 0): V {
  if (v >= flapTip) opening = 0;
  const [x, y] = foil(i, t, opening, face, frontSections);
  // Broaden the upper flap into the fixed outer shoulder, leaving the hinge line unchanged.
  const shoulder = i === 2 ? 0.051 * bell((v - 0.755) / 0.163) * t * t : 0;
  const theta = (opening * 0.18 * pi) / 180;
  const px = x + sweep(v) + shoulder * Math.cos(theta),
    py = y + frontRise(v, i) - shoulder * Math.sin(theta);
  const z = v <= flapTip ? frontHalf * v : mix(frontHalf * flapTip, tipWidth(px, py), (v - flapTip) / (1 - flapTip));
  return [px, py, s * z];
}
function foil(index: number, t: number, opening: number, side = 0, profiles = sections): V {
  const f = profiles[index]!;
  const angle = (f.angle * pi) / 180;
  const half =
    5 * f.thickness * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
  const h = f.c * (-4 * f.camber * t * (1 - t) + side * half);
  const x = f.x + f.c * t * Math.cos(angle) - h * Math.sin(angle);
  const y = f.y + f.c * t * Math.sin(angle) + h * Math.cos(angle);
  const front = profiles === frontSections;
  const px = front ? frontSections[1]!.x : pivotX,
    py = front ? frontSections[1]!.y : pivotY;
  const a = index === 0 ? 0 : front ? (opening * pi) / 1000 : rearRotation(opening);
  return [
    px + (x - px) * Math.cos(a) + (y - py) * Math.sin(a),
    py - (x - px) * Math.sin(a) + (y - py) * Math.cos(a),
    0,
  ];
}

export function rearPoint(i: number, t: number, z: number, face: number, opening: number): V {
  const [x, y] = foil(i, t, opening, face);
  const rise = spoon(z);
  if (i === 0) return [x, y + rise * (1 + 0.82 * (1 - t) ** 2), z];
  // Both blades turn as one rigid assembly about the two outboard bearings.

  const angle = rearRotation(opening);
  return [x + rise * Math.sin(angle), y + rise * Math.cos(angle), z];
}
// Floor plan from the reference volumes in Appendix C2 of the FIA's 2026
// technical regulations. The outer floor sits one step above the reference
// plane under the chassis, where the plank mounts. The diffuser kicks up
// between two sidewalls and ends ahead of the rear wing.
export const floorPlan = { lead: -2.3, kick: -0.525, exit: 0.3, step: 0.05, wall: 0.345, corner: -0.335, skin: 0.012 };
const table = (points: [number, number][]) => (x: number) => {
  const k = points.findIndex(([end]) => x < end);
  if (k <= 0) return points[k ? points.length - 1 : 0]![1];
  const [a, b] = [points[k - 1]!, points[k]!];
  return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
};
const floorHalf = table([
  [-2.3, 0.77],
  [-0.335, 0.7],
]);
export const keelHalf = table([
  [-3.05, 0.025],
  [-2.15, 0.34],
  [-2, 0.39],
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
const boardPanels = [
  [
    [-2.706, 0.168, 0.372, 0.866, -0.02],
    [-2.698, 0.152, 0.402, 0.867, -0.022],
    [-2.682, 0.148, 0.413, 0.867, -0.024],
    [-2.62, 0.147, 0.417, 0.868, -0.026],
    [-2.558, 0.149, 0.42, 0.865, -0.028],
  ],
  [
    [-2.55, 0.15, 0.421, 0.86, -0.03],
    [-2.5, 0.152, 0.423, 0.85, -0.032],
    [-2.445, 0.156, 0.421, 0.838, -0.033],
    [-2.41, 0.163, 0.391, 0.829, -0.032],
    [-2.345, 0.174, 0.318, 0.812, -0.027],
    [-2.28, 0.184, 0.278, 0.796, -0.021],
    [-2.21, 0.193, 0.262, 0.78, -0.015],
    [-2.152, 0.2, 0.256, 0.766, -0.012],
  ],
] satisfies [number[][], number[][]];
// Circulation of the board over inlet speed, positive when it turns air
// inboard. Thin-aerofoil theory on its plan shape, with Helmbold's low-aspect
// correction, in the slower air behind the front tyre.
const boardLine = boardPanels.flat() as [number, number, number, number, number][];
const boardCirculation = (() => {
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
const fence = 0.235;
const floorLanes = [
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
const chord = sections.reduce((sum, s) => sum + s.c, 0);

const efficiency = 0.83;
type Vortex = { x: number; y: number; strength: number };
const kinematicViscosity = 1.5e-5;
const referenceDisplacement = (length: number) =>
  0.046 * length * ((length * (baseline.speed / 3.6)) / kinematicViscosity) ** -0.2;
type FlowRegime = { layerScale: number; beta: number; speed?: number };

// Discrete vortex method. Bound circulation at quarter-panel, no normal velocity
// at three quarters. Strengths are divided by freestream speed, so have units of m.
function wing(
  opening: number,
  profiles: typeof sections,
  width: number,
  { layerScale, beta }: FlowRegime,
  groundGap?: number,
  onset = 0,
) {
  // Estimate the change in slot mass flow from boundary-layer displacement
  // on the upstream lip. Scale only the turning of the slot-fed elements.
  const turning = profiles.map((_, k) => {
    if (!k || layerScale <= 1) return 1;
    const [x, y] = foil(k - 1, 1, opening, 1, profiles);
    let gap = Infinity;
    for (let j = 0; j <= 20; j++) {
      const [a, b] = foil(k, 0.015 * j, opening, -1, profiles);
      gap = Math.min(gap, Math.hypot(a - x, b - y));
    }
    const displacement = referenceDisplacement(profiles[k - 1]!.c);
    return 1 - ((layerScale - 1) * displacement) / Math.max(gap - displacement, displacement * 2);
  });
  // Scale the transverse coordinate by Prandtl–Glauert beta in both
  // the collocation and sampling kernels for linear subsonic flow.
  const beta2 = beta * beta;
  function velocity(x: number, y: number, p: Vortex) {
    const dx = x - p.x,
      dy = y - p.y;
    const direct = (beta * p.strength) / (tau * (dx * dx + beta2 * dy * dy));
    const v = { u: -dy * direct, w: dx * direct };
    if (groundGap !== undefined) {
      // Opposite image circulation enforces zero through-flow at the road.
      const imageY = y + p.y + 2 * groundGap;
      const k = (beta * p.strength) / (tau * (dx * dx + beta2 * imageY * imageY));
      v.u += imageY * k;
      v.w -= dx * k;
    }
    return v;
  }
  const length = profiles.reduce((a, b) => a + b.c, 0);
  const aspect = width / length;
  const panels = profiles.flatMap((_, k) =>
    Array.from({ length: 10 }, (_, i) => {
      const a = foil(k, i / 10, opening, 0, profiles),
        b = foil(k, (i + 1) / 10, opening, 0, profiles);
      return {
        x: mix(a[0], b[0], 0.25),
        y: mix(a[1], b[1], 0.25),
        strength: 1,
        cx: mix(a[0], b[0], 0.75),
        cy: mix(a[1], b[1], 0.75),
        slope: (turning[k]! * (b[1] - a[1])) / (b[0] - a[0]),
      };
    }),
  );
  // Apply the same finite-span upwash at collocation and in the sampled
  // field. Localise it to the wing before handing off to the trailing pair.
  const leading = profiles[0]!.x,
    height = profiles[0]!.y;
  const spanFactor = (x: number, y: number) => {
    const range = smooth(1 + (x - leading) / length) * (1 - smooth((x - leading - length) / width));
    const vertical = 1 - smooth((Math.abs(y - height) - length / 2) / (width / 2));
    return range * vertical * (groundGap === undefined ? 1 : smooth((y + groundGap) / 0.074));
  };
  const n = panels.length;
  const matrix = panels.map((p) => {
    const row = panels.map((q) => {
      const { u, w } = velocity(p.cx, p.cy, q);
      return w - u * p.slope + (2 * spanFactor(p.cx, p.cy)) / (pi * efficiency * width);
    });
    return [...row, p.slope - onset * spanFactor(p.cx, p.cy)];
  });
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(matrix[i]![j]!) > Math.abs(matrix[pivot]![j]!)) pivot = i;
    const row = matrix[pivot]!;
    matrix[pivot] = matrix[j]!;
    matrix[j] = row;
    const d = row[j]!;
    for (let k = j; k <= n; k++) row[k] = row[k]! / d;
    for (let i = 0; i < n; i++)
      if (i !== j) {
        const other = matrix[i]!,
          f = other[j]!;
        for (let k = j; k <= n; k++) other[k] = other[k]! - row[k]! * f;
      }
  }
  let circulation = 0;
  for (const [i, p] of panels.entries()) {
    p.strength = matrix[i]![n]!;
    circulation += p.strength;
  }
  const cl = (2 * circulation) / length;
  const induced = cl / (pi * efficiency * aspect);
  // Use a finite core only for display. The collocation equations above
  // use the singular kernel at distinct control points.
  function field(x: number, y: number) {
    let u = 1,
      w = 0;
    // Accumulate directly in the hot loop, including the road image.
    const core2 = 0.019 ** 2;
    for (let i = 0; i < n; i++) {
      const panel = panels[i]!,
        dx = x - panel.x,
        dy = y - panel.y;
      const r = dx * dx + core2,
        k = (beta * panel.strength) / tau;
      const direct = k / (r + beta2 * dy * dy);
      u -= dy * direct;
      w += dx * direct;
      if (groundGap !== undefined) {
        const imageY = y + panel.y + 2 * groundGap;
        const image = k / (r + beta2 * imageY * imageY);
        u += imageY * image;
        w -= dx * image;
      }
    }
    w += (induced + onset) * spanFactor(x, y);
    return { u, w, cp: 1 - u * u - w * w };
  }
  return { cl, induced, panels, field };
}

const flapRoot = 0.155,
  flapTip = 0.91;
// Kutta–Joukowski: each panel carries load in proportion to its circulation.
function centroid(panels: { x: number; y: number; strength: number }[]) {
  let sum = 0,
    x = 0,
    y = 0;
  for (const p of panels) {
    sum += p.strength;
    x += p.x * p.strength;
    y += p.y * p.strength;
  }
  return { x: x / sum, y: y / sum };
}
// The front tip load leaves in two parts, over the endplate and round the
// footplate. The split is an estimate.
const topShare = 0.6;
const tipEdges = [
  { share: topShare, at: (u: number) => endplateWall(u, 1, 1) },
  { share: 1 - topShare, at: (u: number) => footplate(u, 1, 1) },
];
// Vertical velocity a straight vortex from a to b adds at p (Biot–Savart).
function lift(p: V, a: V, b: V, strength: number) {
  const from = minus(p, a),
    to = minus(p, b),
    along = minus(b, a);
  const turn = cross(along, from);
  const unitFrom = 1 / Math.hypot(...from),
    unitTo = 1 / Math.hypot(...to);
  const reach = along.reduce((sum, d, i) => sum + d * (from[i]! * unitFrom - to[i]! * unitTo), 0);
  // The core keeps the velocity finite close to the line.
  const core = 0.02 ** 2 * along.reduce((sum, d) => sum + d * d, 0);
  return (strength * reach * turn[1]) / (4 * pi * (turn.reduce((sum, d) => sum + d * d, 0) + core));
}
// Downwash that the front wing's horseshoe of vortices puts on the diveplane,
// with its mirror image under the road.
function diveOnset([x, y, z]: V, circulation: number, gap: number) {
  const parts = 6;
  let w = 0;
  for (const [level, sign] of [
    [y, 1],
    [-y - 2 * gap, -1],
  ] as const) {
    const p: V = [x, level, z];
    for (const { share, at } of tipEdges)
      for (let i = 0; i < parts; i++) {
        const [a, b, c] = at((i + 0.5) / parts);
        const strength = (sign * share * circulation) / parts;
        for (const side of [1, -1]) w += lift(p, [a, b, side * c], [a + 6, b, side * c], side * strength);
        w += lift(p, [a, b, -c], [a, b, c], strength);
      }
  }
  return w;
}
const meanSweep = Array.from({ length: 65 }, (_, i) => sweep(i / 64)).reduce((a, b) => a + b) / 65;
const meanSpoon = Array.from({ length: 65 }, (_, i) => spoon((span / 2) * (i / 64))).reduce((a, b) => a + b) / 65;
// Clearance of the reference plane at the skid block, in mm, when the 10 mm
// plank below it reaches the road.
export const plankContact = 10;
// The floor reads its clearance at the diffuser throat and the front wing
// at its load centre in the baseline setup.
const throatX = -0.6,
  frontWingX = -4.37;
export const platform = { contact: plankContact, stiffness: heaveStiffness(deflection), throat: throatX, wing: frontWingX };
const frontChord = frontSections.reduce((a, b) => a + b.c, 0);
const foreArea = 2 * frontHalf * frontChord;

// At fixed geometry Re varies with U. The turbulent flat-plate estimates for
// displacement thickness and skin friction both scale as Re^(-1/5).
const layerRatio = (speed: number) => (baseline.speed / speed) ** 0.2;
export function operatingLoads(setup: Setup, density = 1.225) {
  const mach = setup.speed / (3.6 * 343);
  return loads(setup, density, {
    speed: setup.speed,
    layerScale: layerRatio(setup.speed),
    beta: Math.sqrt(1 - mach * mach),
  });
}

// Hold the reference coefficients fixed for pure dynamic-pressure comparisons.
export function loads(
  { ride, opening, speed, frontOpening = 0, frontRide = ride }: Setup,
  density = 1.225,
  regime: FlowRegime = { layerScale: 1, beta: 1 },
) {
  const { layerScale } = regime;
  const v = speed / 3.6,
    q = 0.5 * density * v * v,
    gap = ride / 1000,
    wingGap = frontRide / 1000;
  const { cl, induced, panels, field } = wing(opening, sections, span, regime);
  const foreWing = wing(frontOpening, frontSections, 2 * frontHalf, regime, wingGap);
  const locked = frontOpening === 0 ? foreWing : wing(0, frontSections, 2 * frontHalf, regime, wingGap);
  const lift = mix(locked.cl, foreWing.cl, flapTip - flapRoot);
  const inducedDrag = mix(locked.cl * locked.induced, foreWing.cl * foreWing.induced, flapTip - flapRoot);
  const foreCirculation = (foreWing.cl * frontChord) / 2;
  // Integrate the fixed diveplanes separately. Mirror each blade across its
  // endplate for the finite-span correction, then sum both physical sides.
  const dive = [0.16, 0.5, 0.84].map((v) => {
    const profile = diveSection(v);
    const width = 2 * (diveTip - tipWidth(profile.x + profile.c * 0.5, profile.y));
    const area = (width * profile.c) / 3;
    const x = profile.x + profile.c / 2;
    const onset = diveOnset([x, profile.y, diveSpan(x, profile.y, v)], foreCirculation, wingGap);
    return { v, profile, area, onset, ...wing(0, [profile], width, regime, wingGap, onset) };
  });
  const bladeLoad = dive.reduce((sum, s) => sum + s.area * s.cl, 0);
  const bladeDrag = dive.reduce((sum, s) => sum + s.area * (s.cl * s.induced + 0.008 * layerScale), 0);
  const wingLoad = q * span * chord * cl;
  // Quasi-1D moving-ground channel. Bernoulli with entrance and wall losses,
  // limited diffuser recovery and loss of attachment at excessive expansion.
  const { lead, kick, exit, wall, corner } = floorPlan;
  const runup = kick - lead;
  const displacementChange = referenceDisplacement(runup) * (layerScale - 1);
  const effective = gap - displacementChange;
  // The stepped outer floor gives the air more height than the throat does,
  // so wall friction acts over the clearance averaged across the floor.
  const { step } = floorPlan;
  const friction = (0.008 * layerScale * runup) / (2 * (effective + step * (1 - keelHalf(-1.2) / floorHalf(-1.2))));
  // Below the peak a diffuser in ground effect loses force progressively
  // (Senior & Zhang 2001; Ruhrmann & Zhang 2003): about a third
  // remains at skid-block contact rather than a complete stall.
  const efficiency = 0.77 / (1 + (0.009 / effective) ** 3 + (effective / 0.115) ** 2);
  const expansion = (height: number) => 1 - (effective / (effective + height)) ** 2;
  const coreVelocity = (exit: number) => 1 / Math.sqrt(1.06 + friction - efficiency * expansion(exit));
  // Predict attachment with the full roof, then use the released shear
  // layer as the effective expansion for both pressure recovery and flux.
  const predicted = coreVelocity(channelRise(exit));
  const diffuserFlow = diffuserLayer(
    regime.speed ?? baseline.speed,
    (x) => (predicted * effective) / (effective + channelRise(x)),
  );
  const core = coreVelocity(diffuserFlow.mean(exit));
  const throat = (core * effective) / gap;
  const floorCp = (x: number) => {
    const losses = 0.06 + friction * clamp((x - lead) / runup);
    const recovered = efficiency * expansion(diffuserFlow.mean(Math.min(exit, x)));
    // Suction builds behind the leading edge as the edge vortices seal the floor.
    return (smooth((x - lead) / 0.5) * (1 - core ** 2 * (1 + losses - recovered))) / regime.beta;
  };
  // Section mean includes the stagnant region above the separated core.
  const floorSpeed = (x: number) => (throat * gap) / (gap + channelRise(x));
  let floorLoad = 0,
    floorMoment = 0,
    pressureDrag = 0;
  // Outboard of the diffuser walls the suction bleeds to ambient at the open
  // floor edge, so that strip carries half the channel pressure on average.
  const loadedWidth = (x: number) =>
    2 * wall + Math.max(0, floorHalf(x) - wall) * (1 - smooth((x - corner + 0.12) / 0.12));
  const dx = (exit - lead) / 160;
  let floorArea = 0;
  for (let i = 0; i < 160; i++) {
    const x = lead + (i + 0.5) * dx;
    const width = loadedWidth(x);
    const suction = -q * floorCp(x);
    floorArea += width * dx;
    floorLoad += suction * width * dx;
    floorMoment += suction * width * dx * x;
    pressureDrag += suction * 2 * wall * (channelRise(x + dx / 2) - channelRise(x - dx / 2));
  }
  // Only the skin-friction portion of profile drag follows the wall law.
  const profileDrag = 0.031 + 2 * 0.004 * (layerScale - 1);
  const wingDrag = wingLoad * induced + q * span * chord * profileDrag;
  // Projected tyre drag and residual body drag area are estimates, not team data.
  const rearTyreDrag = q * 2 * tyreArea(rearTyre) * 0.56,
    frontTyreDrag = q * 2 * tyreArea(frontTyre) * 0.56;
  const floorFriction = q * 0.004 * layerScale * floorArea * throat ** 2;
  const drag = wingDrag + pressureDrag + rearTyreDrag + q * 0.077 + floorFriction;
  const frontWingDrag = q * (foreArea * (inducedDrag + profileDrag) + bladeDrag);
  const mainFrontLoad = q * foreArea * lift;
  // Load centres: the flap-weighted front sheet plus its mean sweep, each
  // diveplane section, the rear sheet and the integrated floor suction.
  const w = flapTip - flapRoot;
  const frontX =
    (mix(locked.cl * centroid(locked.panels).x, foreWing.cl * centroid(foreWing.panels).x, w) / lift || 0) + meanSweep;
  const rearCentre = centroid(panels);
  // Drag heights: tyres at the hub, the rear wing at its load centre, the
  // diffuser at half its exit height and residual body drag at an estimated
  // frontal-area centroid.
  const axles = axleLoads(
    [
      { force: mainFrontLoad, x: frontX },
      ...dive.map((s) => ({ force: q * s.area * s.cl, x: s.profile.x + 0.25 * s.profile.c })),
      { force: wingLoad, x: rearCentre.x },
      { force: floorLoad, x: floorLoad ? floorMoment / floorLoad : 0 },
    ],
    [
      { force: wingDrag, height: gap + rearCentre.y + meanSpoon },
      { force: frontWingDrag, height: wingGap + frontSections[0]!.y + 0.05 },
      { force: pressureDrag + floorFriction, height: gap + channelRise(exit) / 2 },
      { force: rearTyreDrag, height: hubHeight(rearTyre) },
      { force: frontTyreDrag, height: hubHeight(frontTyre) },
      { force: q * (0.077 + 0.047), height: 0.45 },
    ],
  );
  return {
    axles,
    displacementChange,
    diffuserFlow,
    profileDrag,
    foreWing,
    locked,
    foreCirculation,
    dive,
    mainFrontLoad,
    frontLoad: q * (foreArea * lift + bladeLoad),
    frontDrag: frontWingDrag + frontTyreDrag + q * 0.047,
    down: wingLoad + floorLoad,
    drag,
    wingLoad,
    floorLoad,
    wingDrag,
    cl,
    q,
    throat,
    panels,
    induced,
    field,
    floorCp,
    floorSpeed,
  };
}

const carbon = 0,
  pearl = 1,
  rubber = 2,
  alloy = 3,
  orange = 4,
  lamp = 5,
  graphite = 6,
  titanium = 7,
  decal = 8,
  sidewall = 9,
  lettering = 10,
  ground = 11,
  weave = 12,
  paint = 13,
  podPaint = 14,
  wingPaint = 15,
  boardCarbon = 16,
  wheelRing = 17,
  rearPaint = 18,
  mirrorGlass = 19,
  steel = 43,
  satin = 49;
const stride = 10;
type Surface = (u: number, v: number) => V;

// Fair a set of longitudinal stations with a Catmull-Rom spline.
function station(path: number[][], u: number) {
  const t = u * (path.length - 1),
    i = Math.min(path.length - 2, Math.floor(t)),
    f = t - i;
  return path[i]!.map((b, k) => {
    const a = path[Math.max(0, i - 1)]![k]!,
      c = path[i + 1]![k]!,
      d = path[Math.min(i + 2, path.length - 1)]![k]!;
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  });
}

// One skin runs from the tip into both cockpit rails. Stations give x,
// crown, keel, half-beam and half-width of the cockpit opening.
const openingStart = 9;
const tub = [
  [-4.594, 0.142, 0.126, 0.039, 0],
  [-4.565, 0.17, 0.106, 0.069, 0],
  [-4.46, 0.196, 0.106, 0.087, 0],
  [-4.22, 0.287, 0.127, 0.101, 0],
  [-3.84, 0.403, 0.181, 0.109, 0],
  [-3.48, 0.521, 0.239, 0.147, 0],
  [-3.03, 0.638, 0.249, 0.197, 0],
  [-2.837, 0.65, 0.16, 0.255, 0],
  [-2.667, 0.645, 0.063, 0.282, 0],
  [-2.539, 0.65, 0.025, 0.296, 0],
  [-2.33, 0.655, 0.017, 0.313, 0.179],
  [-2.125, 0.665, 0.017, 0.317, 0.192],
  [-1.84, 0.685, 0.018, 0.312, 0.176],
  [-1.484, 0.72, 0.019, 0.297, 0.129],
];
function sectionAtX(path: number[][], x: number, lo = 0) {
  let hi = path.length - 1;
  for (let i = 0; i < 13; i++) {
    const t = (lo + hi) / 2;
    if (station(path, t / (path.length - 1))[0]! < x) lo = t;
    else hi = t;
  }
  return station(path, hi / (path.length - 1)) as [number, number, number, number, number];
}
// Invert the tub cross-section to seat the sidepod fillets against the actual wall.
export function wallWidth(x: number, y: number) {
  const [, top, base, width] = sectionAtX(tub, x, openingStart);
  const mid = mix(base, top, 0.59);
  const h = clamp(Math.abs(y - mid) / (y > mid ? top - mid : mid - base));
  return width * (1 - h ** (2 / 0.78)) ** 0.36;
}
const coverShape = 0.81;
const engineCover = [
  [-1.692, 0.412, 0, 0.101, 0.133],
  [-1.644, 0.417, 0, 0.176, 0.196],
  [-1.565, 0.426, 0, 0.281, 0.263],
  [-1.49, 0.42, 0, 0.397, 0.299],
  [-1.29, 0.434, 0, 0.405, 0.305],
  [-1.038, 0.409, 0, 0.372, 0.303],
  [-0.695, 0.367, 0, 0.307, 0.301],
  [-0.383, 0.337, 0, 0.249, 0.3],
  [-0.137, 0.324, 0, 0.21, 0.302],
  [-0.036, 0.32, 0, 0.197, 0.302],
  [0.008, 0.32, 0, 0.19, 0.289],
];
function coverWidth(x: number, y: number) {
  const [, mid, , ry, rz] = sectionAtX(engineCover, x);
  return rz * (1 - clamp(Math.abs(y - mid) / ry) ** (2 / coverShape)) ** (coverShape / 2);
}

// x, shoulder height, undercut height, outer beam, inner edge, downwash channel depth.
const podStations = [
  [-2.03, 0.556, 0.34, 0.668, 0.325, 0.006],
  [-1.93, 0.56, 0.328, 0.686, 0.323, 0.014],
  [-1.7, 0.533, 0.3, 0.69, 0.324, 0.036],
  [-1.29, 0.468, 0.246, 0.682, 0.178, 0.054],
  [-1.05, 0.426, 0.215, 0.658, 0.167, 0.064],
  [-0.83, 0.386, 0.197, 0.604, 0.151, 0.062],
  [-0.63, 0.356, 0.204, 0.508, 0.152, 0.044],
  [-0.48, 0.334, 0.23, 0.4, 0.127, 0.02],
  [-0.32, 0.31, 0.23, 0.29, 0.088, 0.006],
  [0.064, 0.27, 0.17, 0.22, 0.069, 0.002],
];
function podSurface(u: number, v: number, s: number): V {
  const [x, top, bottom, outer, inner, depth] = station(podStations, u) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const h = top - bottom,
    w = outer - inner;
  // Continuous section, starting at the outboard shoulder and going over the crown.
  const join = 1 - smooth((x + 1.51) / 0.19);
  const section = [
    [0.985, 0.63],
    [1, 0.838],
    [0.973, 0.974],
    [0.896, 1],
    [0.74, 0.975 - (depth / h) * 0.43],
    [0.46, 0.944 - depth / h],
    [0.19, 0.974 - (depth / h) * 0.52 - (0.032 * join) / h],
    [0.025, 0.98 - (0.047 * join) / h],
    [0, 0.74],
    [0, 0.34],
    [0.05, 0.054],
    [0.26 - 0.12 * join, 0.028 * join],
    [0.5 - 0.115 * join, 0.061 + 0.066 * join],
    [0.691, 0.183],
    [0.846, 0.329],
    [0.942, 0.48],
  ];
  const t = ((v + 1) % 1) * 16;
  const [z, y] = station([section[15]!, ...section, section[0]!, section[1]!], (t + 1) / 18) as [number, number];
  const height = bottom + y * h;
  const blend = join * smooth((t - 6) / 1.65) * smooth((11 - t) / 1.65);
  const beam = inner + z * w;
  return [x, height, s * (blend ? mix(beam, wallWidth(x, height) + 0.003, blend) : beam)];
}
// A radiused carbon sill follows the underside and turns out onto the floor.
export function podFoot(u: number, v: number, s: number): V {
  const [x, y] = podSurface((7 + 60 * u) / 72, 11.5 / 16, s);
  // One long flare leaves the chassis, runs level, then closes to the tail.
  const t = smooth(u / 0.4) * (1 - smooth((u - 0.76) / 0.24));
  const beam = 0.385 - 0.09 * smooth((u - 0.25) / 0.5);
  const start = mix(0.135 * (1 - smooth((u - 0.9) / 0.1)), beam, t);
  const waist = start - 0.077 * t;
  const heel = waist + 0.043 * t;
  const floor = floorTop(x, heel);
  const section = [
    [y + 0.02, start],
    [mix(y, floor, 0.1), mix(start, waist, 0.66)],
    [mix(y, floor, 0.39), waist],
    [mix(y, floor, 0.84), waist - 0.006 * t],
    [floor + 0.003, heel - 0.021 * t],
    [floor, heel],
  ];
  const [h, w] = station(section, v) as [number, number];
  return [x, Math.max(h, floor), s * w];
}
// The upright opening Baku brought. Points match the shoulder, crown and
// undercut landmarks on the outer shell.
const mouth = [
  [-2.066, 0.46, 0.497],
  [-2.082, 0.498, 0.508],
  [-2.103, 0.519, 0.506],
  [-2.125, 0.527, 0.488],
  [-2.145, 0.528, 0.458],
  [-2.16, 0.526, 0.425],
  [-2.172, 0.521, 0.383],
  [-2.18, 0.51, 0.344],
  [-2.172, 0.468, 0.327],
  [-2.155, 0.37, 0.325],
  [-2.142, 0.299, 0.331],
  [-2.128, 0.279, 0.355],
  [-2.108, 0.276, 0.386],
  [-2.086, 0.287, 0.417],
  [-2.068, 0.323, 0.442],
  [-2.06, 0.392, 0.471],
];
function inlet(v: number, s: number): V {
  const [x, y, z] = station([mouth[15]!, ...mouth, mouth[0]!, mouth[1]!], (1 + 16 * v) / 18) as V;
  return [x, y, s * z];
}
// Roll the external shoulder around the leading edge and into the throat.
export function intakePoint(u: number, v: number, s: number): V {
  const a = podSurface(0, v, s),
    b = inlet(v, s);
  const before = inlet((v + 0.999) % 1, s),
    after = inlet((v + 0.001) % 1, s);
  const normal = Math.atan2(s * (before[2] - after[2]), after[1] - before[1]);
  const rim = (r: number, dx: number): V => [b[0] + dx, b[1] + r * Math.sin(normal), b[2] + s * r * Math.cos(normal)];
  const back: V = [-1.59, 0.409 + 0.76 * (b[1] - 0.425), s * 0.494 + 0.85 * (b[2] - s * 0.47)];
  const rings = [
    a,
    [mix(a[0], b[0], 0.41), mix(a[1], b[1], 0.13), mix(a[2], b[2], 0.2)],
    rim(0.019, 0.015),
    rim(0.012, 0.003),
    rim(0.006, 0),
    rim(0.001, 0.004),
    rim(0, 0.018),
    [mix(b[0], back[0], 0.22), mix(b[1], back[1], 0.14), mix(b[2], back[2], 0.14)],
    back,
  ];
  const p = station(rings, u) as V;
  if (v > 0.375 && v < 0.75 && u < 0.75) {
    const wall = wallWidth(p[0], p[1]) + 0.002;
    p[2] = s * Math.max(wall, Math.abs(p[2]));
  }
  return p;
}

const crankY = 0.09,
  throwRadius = 0.0265,
  rodLength = 0.12;
const camHeight = 0.25,
  camBase = 0.012,
  valveSeat = 0.178;
const timingModule = camHeight / (8 + 45 + 51 + 23 + Math.sqrt(39 ** 2 - 18 ** 2));
const camOffset = 18 * timingModule;
const valveTilt = Math.atan((camOffset - 0.016) / (camHeight - valveSeat));
const inputTeeth = [15, 18, 21, 23, 25, 27, 29, 30];
const rollingRatio = hubHeight(rearTyre) / hubHeight(frontTyre);
const finalDrive = (36 / 24) * (36 / 12);
const jointLimit = 62;
export function selector(i: number, gear: number) {
  return gear === 2 * i + 1 ? -0.003 : gear === 2 * i + 2 ? 0.004 : 0;
}
export const driveRatio = (gear: number) => inputTeeth[gear - 1]! / (60 - inputTeeth[gear - 1]!);
const driveViews = {
  Assembly: { target: -1.05, yaw: 0.08, pitch: 0.54, zoom: 1.1 },
  V6: { target: -0.878, yaw: -0.29, pitch: 0.24, zoom: 3.26 },
  Battery: { target: -1.537, yaw: -0.29, pitch: 0.88, zoom: 2.94 },
  Gearbox: { target: -0.282, yaw: 0.31, pitch: 0.41, zoom: 2.94 },
  "Front axle": { target: -3.36, yaw: -1.16, pitch: 0.38, zoom: 1.68 },
  "Rear axle": { target: -0.12, yaw: 1.16, pitch: 0.38, zoom: 1.68 },
};
type Study = keyof typeof driveViews;
function inspectionView(study: Study, brakes = false) {
  if (!brakes) return driveViews[study];
  return { target: study === "Front axle" ? -3.435 : -0.035, yaw: -1.84, pitch: 0.145, zoom: 4.17 };
}
const driveDefaults = { spread: 100, rpm: 9600, gear: 5, play: 1, brakes: false };
type Drive = typeof driveDefaults & { study: Study; cutaway: boolean };
const crankX = (pair: number) => -0.872 + 0.101 * (pair - 1);
const bankAngle = (bank: number) => (bank * pi) / 4;
// Shared journals give the two banks alternating 90° and 150° firing intervals.
export function valveLift(angle: number, type: number) {
  const phase = angle - (type === 1 ? 1.5 : 2.5) * pi;
  const distance = 2 * Math.acos(clamp(Math.cos(phase / 2), -1, 1));
  return 0.01 * Math.cos(Math.min(pi / 2, distance * 0.83)) ** 2;
}
export function crankPose(angle: number, pair: number, bank: number) {
  const pin = angle - (pair * tau) / 3;
  const bankAxis = bankAngle(bank),
    relative = pin - bankAxis;
  const tilt = -Math.asin((throwRadius * Math.sin(relative)) / rodLength);
  return {
    pin,
    y: throwRadius * Math.cos(pin),
    z: throwRadius * Math.sin(pin),
    height: throwRadius * Math.cos(relative) + rodLength * Math.cos(tilt),
    tilt: bankAxis + tilt,
    cycle: relative - pair * tau,
  };
}
type Motion = (
  angle: number,
  output: number,
  selected: number,
  turbo: number,
) => [number, number, number, number, number?];
type UnitPart = "exhaust" | "cooling" | "engine" | "battery" | "gearbox";
type UnitRange = { part: UnitPart; caseSide: number; start: number; end: number };
type Panel = { start: number; end: number; delta: V; housing: boolean; wheels: boolean };

export const brakeOpening = (front: boolean) =>
  front
    ? { width: 0.066, height: 0.114, x: 0.203, y: 0.065, diameter: 0.335 }
    : { width: 0.05, height: 0.088, x: 0.184, y: 0.056, diameter: 0.27 };
type RunningPart =
  | "bulkhead"
  | "duct"
  | "carcass"
  | "tread"
  | "rim"
  | "hub"
  | "brake"
  | "carrier"
  | "arms"
  | "halfshaft"
  | "pushrod"
  | "mount"
  | "rocker"
  | "damper"
  | "piston";
type AxleRange = { front: boolean; side: number; kind: RunningPart; start: number; end: number };
const along = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const axleName = (view?: Study) => view === "Front axle" || view === "Rear axle";
// The pushrod fixes the distance to a point on the rocker. Solve the
// intersection in the rocker's plane, choosing the outboard branch.
export function suspensionPose(front: boolean, s: number, mm: number) {
  const tyre = front ? frontTyre : rearTyre;
  const gap = mm * 0.001;
  const hub: V = [front ? -3.4 : 0, hubHeight(tyre), s * (wheelCenter(tyre) - tyre.rim * 0.56)];
  const diff: V = [-0.055, 0.318 + gap, s * 0.137];
  const mount = hub[2] + s * 0.041;
  const apex: V = [hub[0] - 0.012, hub[1] + (front ? 0.116 : 0.104), mount];
  const base: V = [hub[0] - (front ? 0.041 : 0.061), hub[1] - (front ? 0.086 : 0.031), mount];
  const foot: V = [base[0] - 0.014, base[1] + 0.011, mount - s * 0.013];
  const toe: V = [hub[0] + 0.09, hub[1] - 0.012, mount];
  const pivot: V = front ? [-3.25, 0.368 + gap, s * 0.084] : [-0.163, 0.376 + gap, s * 0.07];
  const dy = foot[1] - pivot[1],
    dz = Math.abs(foot[2]) - Math.abs(pivot[2]);
  const length = Math.hypot(dy + gap - 0.045 - 0.048, dz - 0.05);
  const radius = Math.hypot(0.048, 0.05);
  const theta =
    Math.atan2(dz, dy) -
    Math.acos(
      clamp((dy * dy + dz * dz + radius * radius - length * length) / (2 * radius * Math.hypot(dy, dz)), -1, 1),
    );
  const angle = theta - Math.atan2(0.05, 0.048);
  function turn(y: number, z: number): V {
    return [
      pivot[0],
      pivot[1] + y * Math.cos(angle) - z * Math.sin(angle),
      pivot[2] + s * (y * Math.sin(angle) + z * Math.cos(angle)),
    ];
  }
  const head = turn(0.048, 0.05),
    pin = turn(0.047, -0.035);
  const anchor: V = [
    pivot[0] + (front ? -0.238 : 0.216),
    pivot[1] - (front ? 0.085 : 0.114),
    s * (front ? 0.077 : 0.071),
  ];
  return { hub, diff, foot, pivot, head, pin, anchor, apex, base, toe };
}
const identityFrame = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
// Align the part's axis to its current pair of hardpoints. Only sliding
// shafts change length. The fork, rocker and pushrod stay rigid.
function axisFrame(a: V, b: V, c: V, d: V, spin = 0, rigid = false) {
  const source = minus(b, a),
    dest = minus(d, c);
  const frame = (delta: V) => {
    const w = unit(delta),
      u = unit(cross(w, [0, 1, 0]));
    return [u, cross(w, u), w] as const;
  };
  const [x, y, z] = frame(source),
    [u, v, w] = frame(dest);
  const cos = Math.cos(spin),
    sin = Math.sin(spin),
    scale = rigid ? 1 : Math.hypot(...dest) / Math.hypot(...source);
  const m = new Float32Array(16);
  for (let i = 0; i < 3; i++) {
    let shift = c[i]!;
    for (let j = 0; j < 3; j++) {
      const value = (x[j]! * cos - y[j]! * sin) * u[i]! + (x[j]! * sin + y[j]! * cos) * v[i]! + z[j]! * scale * w[i]!;
      m[4 * j + i] = value;
      shift -= a[j]! * value;
    }
    m[12 + i] = shift;
  }
  m[15] = 1;
  return m;
}

// Share each corner's articulation between shadow and colour passes.
function runningFrames(front: boolean, side: number) {
  const rest = suspensionPose(front, side, 0);
  const h = rest.hub,
    axis: V = [h[0], h[1], h[2] + 1];
  const frames: Partial<Record<RunningPart, Float32Array>> = {};
  let last = -1,
    pose = rest;
  return {
    frames,
    update(ride: number, angle: number) {
      if (ride !== last) {
        last = ride;
        pose = suspensionPose(front, side, ride);
        frames.pushrod = axisFrame(rest.head, rest.foot, pose.head, pose.foot);
        frames.rocker = axisFrame(rest.pivot, rest.head, pose.pivot, pose.head);
        frames.damper = axisFrame(rest.anchor, rest.pin, pose.anchor, pose.pin, 0, true);
        frames.piston = axisFrame(rest.pin, rest.anchor, pose.pin, pose.anchor, 0, true);
      }
      if (!front) frames.halfshaft = axisFrame(rest.diff, rest.hub, pose.diff, pose.hub, side * angle);
      frames.rim = frames.brake = frames.hub = axisFrame(h, axis, h, axis, front ? angle * rollingRatio : angle);
    },
  };
}
export function geometry() {
  const vertices: number[] = [],
    indices: number[] = [];
  let ride = 1,
    removable = false;
  let wheelHardware: Tyre | undefined;
  function grid(
    material: number,
    rows: number,
    cols: number,
    point: Surface,
    wrap = false,
    move?: (u: number, v: number) => number,
  ) {
    const offset = vertices.length / stride;
    const pts: V[] = [];
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const q = point(i / rows, j / cols);
        if (wheelHardware) {
          if (wheelHardware === frontTyre) q[0] -= 3.4;
          q[1] += hubHeight(wheelHardware) - rearTyre.radius;
          const depth = (Math.abs(q[2]) - 0.757) / 0.181;
          q[2] = Math.sign(q[2]) * (wheelCenter(wheelHardware) + (depth * wheelHardware.rim) / 2);
        }
        pts.push(q);
      }
    const at = (i: number, j: number) =>
      pts[clamp(i, 0, rows) * (cols + 1) + (wrap ? (j + cols) % cols : clamp(j, 0, cols))]!;
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const k = i * (cols + 1) + j;
        const n = unit(cross(minus(at(i + 1, j), at(i - 1, j)), minus(at(i, j + 1), at(i, j - 1))));
        vertices.push(
          ...pts[k]!,
          ...n,
          material + (removable && material < 20 ? 20 : 0),
          i / rows,
          j / cols,
          move ? move(i / rows, j / cols) : ride,
        );
        if (i < rows && j < cols) {
          const a = offset + k,
            b = a + cols + 1;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
  }
  function tube(m: number, a: V, b: V, r: number, end = r, sides = 16, flat = 1, axle = false) {
    const axis = unit(minus(b, a));
    const up = unit(cross(axis, Math.abs(axis[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
    const right = cross(axis, up);
    grid(
      m,
      1,
      sides,
      (u, v) => {
        const w = mix(r, end, u),
          x = w * Math.cos(v * tau),
          y = w * Math.sin(v * tau) * flat;
        return [
          mix(a[0], b[0], u) + x * up[0] + y * right[0],
          mix(a[1], b[1], u) + x * up[1] + y * right[1],
          mix(a[2], b[2], u) + x * up[2] + y * right[2],
        ];
      },
      true,
      axle ? (u) => 1 - u : undefined,
    );
  }
  function lathe(m: number, center: V, axis: 0 | 2, profile: number[][], n = 64) {
    grid(
      m,
      profile.length - 1,
      n,
      (u, v) => {
        const [t, r] = profile[Math.round(u * (profile.length - 1))]! as [number, number];
        const p: V = [...center];
        p[axis] += t;
        p[1] += r * Math.sin(tau * v);
        if (axis === 2 && m === rubber) p[1] = loadedTread(p[1] + deflection);
        if (axis === 2) p[0] += r * Math.cos(tau * v);
        else p[2] += r * Math.cos(tau * v);
        return p;
      },
      true,
    );
  }
  function plate(m: number, outline: [number, number][], z: number, w: number) {
    const center = outline.reduce(
      (p, [x, y]) => [p[0] + x / outline.length, p[1] + y / outline.length] as [number, number],
      [0, 0] as [number, number],
    );
    for (let j = 0; j < outline.length; j++) {
      const a = outline[j]!,
        b = outline[(j + 1) % outline.length]!;
      const edge = (t: number): [number, number] => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
      grid(m, 1, 1, (u, v) => [...edge(u), z + w * (v - 0.5)]);
      for (const s of [-1, 1])
        grid(m, 1, 1, (u, v) => [mix(center[0], edge(u)[0], v), mix(center[1], edge(u)[1], v), z + s * w * 0.5]);
    }
  }
  function ellipsoid(m: number, [x, y, z]: V, rx: number, ry: number, rz: number) {
    const detail = Math.max(rx, ry, rz) <= 0.012 ? 6 : 14;
    grid(
      m,
      detail,
      detail === 6 ? 12 : 24,
      (u, v) => {
        const a = (u - 0.5) * pi;
        return [
          x + rx * Math.cos(a) * Math.cos(tau * v),
          y + ry * Math.sin(a),
          z + rz * Math.cos(a) * Math.sin(tau * v),
        ];
      },
      true,
    );
  }
  const axleParts: AxleRange[] = [];
  function recordAxle(front: boolean, side: number) {
    let start = indices.length;
    return (kind: RunningPart) => {
      axleParts.push({ front, side, kind, start, end: indices.length });
      start = indices.length;
    };
  }
  // Stationary carbon scroll, referenced to the upright rather than the rim.
  // Each row gives x, height, lateral offset, section radii and local lean.
  function brakeDuct(front: boolean, s: number, hub: V) {
    const [x, y, z] = hub;
    const drumRadius = front ? 0.194 : 0.174;

    // The feed and return terminate separately in the annular gallery outside
    // the rotating disc. Keep the exit of the bend beyond the 50 mm plane.
    const crown = front ? 0.177 : 0.15;
    const mouth = brakeOpening(front);
    const { width, height } = mouth;
    const vent = (out: boolean) => {
      const side = out ? 1 : -1,
        w = width / 2,
        h = height / 2;
      const offset = front ? -0.048 : -0.032;
      const path = [
        [mouth.x, mouth.y, offset, h, w, 0],
        [mouth.x - 0.008, mouth.y, offset, h + 0.002, w + 0.002, 0],
        [mouth.x - 0.033, mouth.y + 0.008, offset + 0.003, h + 0.002, w + 0.004, 0.09],
        [0.137, front ? 0.108 : 0.097, offset + 0.008, h * 0.84, w + 0.006, 0.37],
        [0.105, front ? 0.129 : 0.118, -0.01, h * 0.65, w + 0.006, 0.79],
        [0.081, front ? 0.15 : 0.136, 0.014, h * 0.49, w + 0.002, 1.06],
        [0.063, crown - 0.008, 0.046, 0.012, 0.024, 1.18],
        [0.055, crown - 0.004, 0.069, 0.009, 0.021, 1.31],
        [0.05, crown, 0.091, 0.008, 0.019, 1.42],
        [0.043, crown, 0.107, 0.008, 0.018, 1.5],
      ];
      const edge = (u: number, v: number, r: number, fold = 0): V => {
        const [a, b, c, ry, rz, tilt] = station(path, u) as [number, number, number, number, number, number];
        const theta = tau * v;
        const rounded = (n: number) => Math.sign(n) * Math.abs(n) ** 0.78;
        const vertical = rounded(Math.sin(theta)),
          across = rounded(Math.cos(theta));
        const rise = (ry + r) * vertical;
        const lateral = (rz + r) * across;
        const t = tilt * (1 - smooth((u - 0.64) / 0.36));
        const turn = 1.26 * smooth((u - 0.32) / 0.4);
        const crossX = rise * Math.sin(t);
        return [
          x + side * (a + fold + crossX * Math.cos(turn) + lateral * Math.sin(turn) + (1 - u) ** 4 * 0.008 * across),
          y + b + rise * Math.cos(t),
          z + s * (c + lateral * Math.cos(turn) - crossX * Math.sin(turn) + 0.007 * vertical * (1 - u) ** 3),
        ];
      };
      grid(weave, 36, 28, (u, v) => edge(u, v, 0), true);
      grid(carbon, 36, 28, (u, v) => edge(u, v, -0.0026), true);
      grid(weave, 6, 28, (u, v) => edge(0, v, 0.0013 * (Math.cos(pi * u) - 1), 0.0013 * Math.sin(pi * u)), true);

      grid(satin, 1, 28, (u, v) => edge(1, v, -0.0026 * u), true);
      for (const f of [-0.49, 0, 0.49]) {
        const v = Math.asin(Math.sign(f) * Math.abs(f) ** (1 / 0.78)) / tau;
        const ends = (u: number) => [edge(u, v, -0.001), edge(u, 0.5 - v, -0.001)] as const;
        if (!out) tube(satin, ...ends(0.037), 0.006, 0.006, 12, 0.29);
        else
          grid(satin, 6, 8, (u, t) => {
            const [a, b] = ends(0.034 + 0.137 * u);
            const p = along(a, b, t);
            p[1] += 0.002 * Math.sin(pi * u);
            return p;
          });
      }
      if (!out) tube(satin, edge(0.041, 0.25, -0.001), edge(0.041, 0.75, -0.001), 0.002, 0.002, 12);
    };
    vent(false);
    vent(true);
    const arc = (m: number, r1: number, r2: number, a: number, b: number) => {
      grid(
        m,
        1,
        64,
        (u, v) => {
          const r = mix(r1, r2, u);
          return [x + r * Math.cos(tau * v), y + r * Math.sin(tau * v), z + s * mix(a, b, u)];
        },
        true,
      );
    };
    arc(weave, 0.069, 0.083, 0.021, 0.009);
    for (const side of [-1, 1]) {
      const pad: V = [x + side * 0.118, y + 0.103, z + s * 0.006];
      tube(satin, pad, [x + side * 0.127, y + 0.102, z - s * 0.023], 0.018, 0.012, 16, 0.72);
      tube(titanium, [x + side * 0.115, y + 0.079, z + s * 0.037], pad, 0.009, 0.008);
    }
    const port = (a: number) =>
      a >= pi ? 0 : smooth((0.4 - Math.abs(Math.acos(Math.abs(Math.cos(a))) - 0.91)) / 0.15);
    grid(
      weave,
      1,
      96,
      (u, v) => {
        const a = tau * v,
          r = mix(0.083, drumRadius - 0.004 - 0.062 * port(a), u);
        return [x + r * Math.cos(a), y + r * Math.sin(a), z + s * mix(0.009, 0.005, u)];
      },
      true,
    );
    arc(alloy, drumRadius - 0.004, drumRadius, 0.005, 0.009);
    const barrelEnd = 0.126;
    arc(weave, drumRadius, drumRadius, 0.009, barrelEnd);
    arc(carbon, drumRadius - 0.002, drumRadius - 0.002, 0.01, barrelEnd);
    arc(graphite, drumRadius - 0.002, drumRadius, barrelEnd, barrelEnd);
    arc(satin, drumRadius - 0.002, drumRadius - 0.006, barrelEnd, barrelEnd + 0.003);
    arc(weave, drumRadius - 0.006, drumRadius - 0.013, barrelEnd + 0.003, barrelEnd + 0.003);
    arc(graphite, drumRadius - 0.013, drumRadius - 0.014, barrelEnd + 0.003, barrelEnd);
    arc(satin, drumRadius - 0.014, drumRadius - 0.014, barrelEnd, barrelEnd - 0.006);

    for (let j = 0; j < 10; j++) {
      const a = (tau * (j + 0.5)) / 10;
      if (port(a) > 0.15) continue;
      const boss: V = [x + (drumRadius - 0.014) * Math.cos(a), y + (drumRadius - 0.014) * Math.sin(a), z + s * 0.006];
      lathe(
        titanium,
        boss,
        2,
        [
          [0, 0.004],
          [-0.002 * s, 0.004],
          [-0.002 * s, 0.0018],
        ],
        8,
      );
    }
  }
  function wheel(s: number, front = false) {
    const mark = recordAxle(front, s);
    ride = 0;
    const tyre = front ? frontTyre : rearTyre;
    const center: V = [front ? -3.4 : 0, hubHeight(tyre), s * wheelCenter(tyre)];
    const ring = (m: number, profile: [number, number][]) =>
      lathe(
        m,
        center,
        2,
        profile.map(([z, r]) => [s * z, r]),
        112,
      );
    const shoulder = slickProfile(front);
    const inside = shoulder.map(([z, r]): [number, number] => [-z, r]);
    ring(rubber, [...inside, ...shoulder.slice(7, -1).reverse()]);
    mark("carcass");
    ring(sidewall, shoulder.slice(0, 8));
    mark("tread");
    const lip = tyre.rim / 2,
      seat = tyre.seat / 2;
    ring(graphite, [
      [-seat, 0.2314],
      [-seat, 0.247],
      [-lip + 0.002, 0.248],
      [-lip, 0.245],
      [-lip, 0.225],
      [-lip + 0.005, 0.206],
      [seat - 0.026, 0.193],
      [lip - 0.002, 0.209],
      [lip, 0.224],
      [lip, 0.245],
      [lip - 0.002, 0.248],
      [seat, 0.247],
      [seat, 0.2314],
    ]);
    wheelHardware = tyre;
    const barrelCenter: V = [0, 0.355, s * 0.757];
    const barrel = (m: number, profile: [number, number][], n = 96) =>
      lathe(
        m,
        barrelCenter,
        2,
        profile.map(([z, r]) => [s * z, r]),
        n,
      );
    barrel(alloy, [
      [0.181, 0.224],
      [0.183, 0.226],
      [0.182, 0.23],
    ]);
    barrel(carbon, [
      [0.139, 0.043],
      [0.136, 0.129],
      [0.138, 0.16],
      [0.154, 0.205],
      [0.164, 0.211],
    ]);
    // The backing drum is dished away from the vent ring.
    barrel(titanium, [
      [0.146, 0.111],
      [0.149, 0.114],
    ]);
    barrel(titanium, [
      [0.149, 0.155],
      [0.148, 0.158],
    ]);
    barrel(wheelRing, [
      [0.164, 0.211],
      [0.18, 0.211],
      [0.185, 0.206],
      [0.186, 0.176],
      [0.183, 0.166],
      [0.168, 0.164],
    ]);
    barrel(alloy, [
      [0.185, 0.174],
      [0.187, 0.175],
      [0.186, 0.177],
    ]);
    barrel(graphite, [
      [0.143, 0.051],
      [0.174, 0.069],
      [0.185, 0.067],
      [0.1905, 0.053],
    ]);
    for (let i = 0; i < 6; i++) {
      const angle = (tau * i) / 6;
      const spoke = (t: number, a: number, r: number, z: number): V => [
        r * Math.cos(angle + a + t * 0.124),
        0.355 + r * Math.sin(angle + a + t * 0.124),
        s * (0.757 + z),
      ];
      grid(
        graphite,
        7,
        8,
        (u, v) =>
          spoke(
            u,
            0.34 * Math.cos(tau * v) * (1 - 0.59 * u),
            0.052 + 0.124 * u,
            0.163 + 0.012 * Math.sin(tau * v) + 0.009 * Math.sin(pi * u),
          ),
        true,
      );
      const a = spoke(0, 0, 0.156, 0.174);
      tube(alloy, a, [a[0], a[1], a[2] + s * 0.005], 0.003, 0.003, 6);
    }
    barrel(alloy, [
      [0.146, 0.057],
      [0.18, 0.057],
      [0.185, 0.053],
      [0.185, 0.043],
      [0.174, 0.039],
    ]);
    barrel(
      s > 0 ? orange : titanium,
      [
        [0.174, 0.042],
        [0.19, 0.04],
        [0.19, 0.029],
        [0.175, 0.028],
      ],
      12,
    );
    barrel(graphite, [
      [0.176, 0.03],
      [0.179, 0.019],
      [0.179, 0.0001],
    ]);
    // Pierced annulus. Each sector runs from its shared radial edges to
    // a chamfered bore with a recessed carbon backing.
    for (let i = 0; i < 24; i++) {
      function vent(v: number, scale: number, depth: number, outer = false): V {
        const a = tau * v,
          c = Math.cos(a),
          d = Math.sin(a);
        const f = 1 / Math.max(Math.abs(c), Math.abs(d));
        const theta = (tau * i) / 24 + c * (outer ? (pi / 24) * f : scale * 0.048);
        const r = 0.1345 + d * (outer ? 0.0205 * f : 0.008 * scale);
        return [r * Math.cos(theta), 0.355 + r * Math.sin(theta), s * (0.757 + depth)];
      }
      grid(titanium, 1, 16, (u, v) => vent(v, 1, 0.149, u === 0), true);
      grid(alloy, 1, 16, (u, v) => vent(v, 1 - 0.18 * u, 0.149 - 0.0015 * u), true);
      grid(graphite, 1, 16, (u, v) => vent(v, 0.82, 0.1475 - 0.006 * u), true);
      grid(carbon, 1, 16, (u, v) => vent(v, 0.82 * (1 - u), 0.1415), true);
    }
    mark("rim");
    wheelHardware = undefined;
    const { hub, foot, head, diff, apex, base, toe } = suspensionPose(front, s, 0);
    brakeDuct(front, s, hub);
    mark("duct");
    const [hx, hy, hz] = hub;
    const plane = (z: number) => hz + s * z;
    const spindle = (m: number, points: number[][], n = 48) =>
      lathe(
        m,
        hub,
        2,
        points.map(([z, r]) => [s * z!, r!]),
        n,
      );
    spindle(graphite, [
      [-0.013, 0.024],
      [-0.015, 0.055],
      [0.004, 0.076],
      [0.054, 0.078],
      [0.065, 0.056],
      [0.065, 0.032],
    ]);
    // Forged upright. A continuous web flares into the bearing and the steering boss.
    const web = [
      [base[1] - 0.019, base[0], 0.004, 0.006],
      [base[1] - 0.013, base[0], 0.023, 0.015],
      [base[1], base[0] + 0.012, 0.04, 0.018],
      [mix(base[1], hy, 0.6), hx, 0.068, 0.019],
      [hy - 0.012, hx + 0.021, 0.085, 0.019],
      [hy + 0.016, hx + 0.01, 0.073, 0.018],
      [hy + 0.053, hx, 0.049, 0.017],
      [apex[1] - 0.015, apex[0], 0.026, 0.016],
      [apex[1] + 0.01, apex[0], 0.022, 0.014],
      [apex[1] + 0.019, apex[0], 0, 0],
    ];
    grid(
      titanium,
      36,
      28,
      (u, v) => {
        const [y, x, rx, rz] = station(web, u) as [number, number, number, number];
        const curve = (a: number) => Math.sign(a) * Math.abs(a) ** 0.53;
        return [x + rx * curve(Math.cos(tau * v)), y, plane(0.037 + rz * curve(Math.sin(tau * v)))];
      },
      true,
    );
    for (const end of [apex, base, toe]) {
      ellipsoid(graphite, end, 0.024, 0.021, 0.023);
      lathe(
        titanium,
        end,
        2,
        [
          [s * 0.005, 0.018],
          [s * 0.018, 0.016],
          [s * 0.02, 0.011],
          [s * 0.02, 0.003],
        ],
        16,
      );
    }
    const radius = brakeOpening(front).diameter * 0.5;
    const calX = hx + (front ? 1 : -1) * (radius - 0.022);
    for (const z of [0.055, 0.109]) {
      const dx = front ? 1 : -1;
      plate(
        graphite,
        [
          [-0.017, -0.052],
          [0.009, -0.061],
          [0.015, 0],
          [0.009, 0.061],
          [-0.017, 0.052],
        ].map(([a, b]) => [calX + dx * a!, hy + b!]),
        plane(z < 0.08 ? 0.0645 : 0.0995),
        0.0027,
      );
      const shape: [number, number][] = [
        [-0.024, -0.055],
        [-0.009, -0.087],
        [0.018, -0.077],
        [0.035, -0.031],
        [0.035, 0.031],
        [0.018, 0.077],
        [-0.009, 0.087],
        [-0.024, 0.055],
      ];
      plate(
        alloy,
        shape.map(([x, y]) => [calX + x * dx, hy + y]),
        plane(z),
        0.017,
      );
      for (const dy of [-0.047, 0, 0.047]) {
        const boss: V = [calX - (dx * 0.005 * Math.abs(dy)) / 0.047, hy + dy, plane(z)];
        const face = z < 0.08 ? -s : s;
        lathe(
          titanium,
          boss,
          2,
          [
            [0, 0.019],
            [face * 0.012, 0.019],
            [face * 0.014, 0.016],
            [face * 0.014, 0.01],
            [face * 0.012, 0.009],
            [face * 0.012, 0],
          ],
          18,
        );
      }
    }
    const out = front ? 1 : -1;
    for (const m of [-1, 1]) {
      const bleed: V = [calX + out * 0.01, hy + m * 0.065, plane(0.112)];
      lathe(
        steel,
        bleed,
        2,
        [
          [0, 0.006],
          [s * 0.009, 0.006],
          [s * 0.01, 0.004],
          [s * 0.012, 0.004],
          [s * 0.012, 0],
        ],
        6,
      );
      const a: V = [calX - out * 0.016, hy + m * 0.04, plane(0.11)];
      const b: V = [calX - out * 0.017, hy + m * 0.02, plane(0.11)];
      tube(alloy, a, b, 0.005);
    }
    for (const y of [-0.047, 0.047]) {
      const x = calX + (front ? 1 : -1) * 0.027;
      tube(graphite, [x, hy + y, plane(0.054)], [x, hy + y, plane(0.12)], 0.009);
      tube(alloy, [calX, hy + y, plane(0.054)], [hx + (front ? 0.047 : -0.047), hy + y * 0.65, plane(0.035)], 0.012);
    }
    mark("carrier");
    spindle(titanium, [
      [0.027, 0.026],
      [0.044, 0.044],
      [0.064, 0.045],
      [0.068, 0.074],
      [0.083, 0.078],
      [0.094, 0.057],
      [0.093, 0.042],
      [0.13, 0.041],
      [0.134, 0.036],
      [0.134, 0.025],
      [0.027, 0.026],
    ]);
    spindle(
      alloy,
      [
        [0.118, 0.036],
        [0.145, 0.038],
        [0.15, 0.03],
        [0.15, 0.023],
        [0.118, 0.024],
      ],
      12,
    );
    spindle(
      graphite,
      [
        [0.111, 0.023],
        [0.111, 0],
      ],
      24,
    );
    for (let j = 0; j < 10; j++) {
      const a = (tau * j) / 10;
      const p: V = [hx + 0.062 * Math.cos(a), hy + 0.062 * Math.sin(a), plane(0.09)];
      lathe(
        alloy,
        p,
        2,
        [
          [0, 0.006],
          [0.009 * s, 0.006],
          [0.009 * s, 0],
        ],
        6,
      );
    }
    mark("hub");
    const bore = front ? 0.108 : 0.084;
    spindle(
      boardCarbon,
      [
        [0.066, bore],
        [0.066, radius - 0.002],
        [0.068, radius],
        [0.072, radius],
        [0.072, bore],
        [0.066, bore],
      ],
      80,
    );
    spindle(
      boardCarbon,
      [
        [0.092, bore],
        [0.092, radius],
        [0.096, radius],
        [0.098, radius - 0.002],
        [0.098, bore],
        [0.092, bore],
      ],
      80,
    );
    for (let j = 0; j < 60; j++) {
      const a = (tau * j) / 60;
      grid(
        carbon,
        1,
        8,
        (u, v) => {
          const r = mix(bore, radius - 0.001, u);
          const theta = a + s * (0.059 * u + 0.026 * Math.cos(tau * v));
          return [hx + r * Math.cos(theta), hy + r * Math.sin(theta), plane(0.082 + 0.011 * Math.sin(tau * v))];
        },
        true,
      );
      if (j % 5 === 0) {
        const pos = (r: number): V => [hx + r * Math.cos(a), hy + r * Math.sin(a), plane(0.083)];
        tube(graphite, pos(0.063), pos(bore + 0.006), 0.01, 0.008, 8);
        lathe(
          titanium,
          pos(bore - 0.006),
          2,
          [
            [0, 0.009],
            [0.013 * s, 0.009],
            [0.014 * s, 0.004],
          ],
          10,
        );
      }
    }
    mark("brake");
    if (!front) {
      const axis = unit(minus(hub, diff)),
        x = unit(cross(axis, [0, 1, 0])),
        y = cross(axis, x);
      const length = Math.hypot(...minus(hub, diff));
      const wrap = (m: number, from: number, to: number, r: number, r2 = r, n = 18) => {
        grid(
          m,
          1,
          n,
          (u, v) => {
            const t = mix(from, to, u) / length;
            const a = along(diff, hub, t);
            return a.map((p, i) => p + mix(r, r2, u) * (x[i]! * Math.cos(tau * v) + y[i]! * Math.sin(tau * v))) as V;
          },
          true,
          (u) => 1 - mix(from, to, u) / length,
        );
      };
      wrap(steel, 0, length, 0.014);
      for (const reverse of [false, true]) {
        const end = (t: number) => (reverse ? length - t : t);
        wrap(titanium, end(-0.008), end(0.018), 0.032, 0.035);
        wrap(graphite, end(0.018), end(0.026), 0.035, 0.032);
        for (let j = 0; j < 5; j++) {
          const d = 0.026 + j * 0.009,
            r = 0.031 - 0.003 * j;
          wrap(rubber, end(d), end(d + 0.004), r - 0.005, r);
          wrap(rubber, end(d + 0.004), end(d + 0.009), r, r - 0.008);
        }
        wrap(titanium, end(0.071), end(0.079), 0.016);
        wrap(graphite, end(0.079), end(0.084), 0.015);
      }
      mark("halfshaft");
    }
    // Bonded titanium end fittings with flats, sleeves and exposed pivot pins.
    const link = (a: V, b: V, width: number, flat: number) => {
      const sleeve = (m: number, t: number, u: number, r: number, r2 = r, ratio = 1, n = 16) => {
        ride = 1 - t;
        const i = vertices.length;
        tube(m, along(a, b, t), along(a, b, u), r, r2, n, ratio);
        for (let j = i + 9 + (n + 1) * stride; j < vertices.length; j += stride) vertices[j] = 1 - u;
      };
      sleeve(satin, 0.043, 0.953, width, width, flat, 24);
      for (const reverse of [true, false]) {
        const t = (d: number) => (reverse ? 1 - d : d);
        sleeve(titanium, t(0), t(0.05), 0.012, width * 0.96, flat + 0.11);
        sleeve(graphite, t(0.048), t(0.065), width * 1.03, width * 1.02, flat + 0.025);
        sleeve(alloy, t(0.019), t(0.032), 0.014, 0.014, 1, 8);
      }
    };
    ride = 1;
    for (const [x, y, z, end, width] of front
      ? ([
          [-3.69, 0.36, 0.103, apex, 0.033],
          [-3.037, 0.432, 0.157, apex, 0.034],
          [-3.58, 0.265, 0.103, base, 0.038],
          [-2.906, 0.257, 0.157, base, 0.035],
          [-3.115, 0.302, 0.157, toe, 0.018],
        ] as const)
      : ([
          [-0.432, 0.335, 0.151, apex, 0.038],
          [0.169, 0.365, 0.112, apex, 0.035],
          [-0.47, 0.19, 0.165, base, 0.041],
          [0.267, 0.228, 0.087, base, 0.038],
          [0.264, 0.31, 0.088, toe, 0.023],
        ] as const)) {
      const a: V = [x, y, s * z];
      ride = 1;
      if (front) tube(graphite, [x, y, 0], a, 0.021, 0.018, 12, 0.73);
      else {
        for (const dx of [-0.014, 0.014]) {
          const support: V = [x + dx, y, s * (z - 0.056)];
          tube(titanium, support, [x + dx, y, s * z], 0.025, 0.015, 16, 0.46);
        }
      }
      ellipsoid(alloy, a, 0.019, 0.017, 0.016);
      lathe(
        titanium,
        a,
        0,
        [
          [-0.02, 0.009],
          [0.02, 0.009],
          [0.02, 0],
        ],
        8,
      );
      link(a, end, width, width < 0.025 ? 0.53 : 0.286);
    }
    mark("arms");
    link(head, foot, 0.019, 0.58);
    ride = 0;
    ellipsoid(titanium, foot, 0.015, 0.016, 0.015);
    ride = 1;
    mark("pushrod");
  }
  function suspension() {
    for (const front of [true, false])
      for (const s of [-1, 1]) {
        const mark = recordAxle(front, s);
        const { pivot, head, pin, anchor } = suspensionPose(front, s, 0);
        const [x, y, z] = pivot;
        const dx = front ? -0.28 : 0.245;
        ride = 1;
        if (front) {
          if (s === 1) {
            fairing(
              weave,
              [
                [-3.755, 0.31, 0, 0.062, 0.089],
                [-3.57, 0.325, 0, 0.107, 0.102],
                [-3.2, 0.338, 0, 0.124, 0.136],
                [-2.881, 0.33, 0, 0.11, 0.155],
              ],
              s,
              0.52,
            );
            mark("bulkhead");
          }
          if (s === 1) tube(alloy, [-3.115, 0.302, -0.166], [-3.115, 0.302, 0.166], 0.023);
        } else if (s === 1) {
          fairing(
            satin,
            [
              [0.079, 0.271, 0, 0.123, 0.119],
              [0.137, 0.278, 0, 0.117, 0.113],
              [0.206, 0.278, 0, 0.102, 0.098],
              [0.282, 0.273, 0, 0.088, 0.084],
              [0.326, 0.27, 0, 0.077, 0.074],
            ],
            1,
            0.44,
          );
          for (const side of [-1, 1]) {
            fairing(
              satin,
              [
                [-0.536, 0.236, 0.11, 0.045, 0.025],
                [-0.455, 0.256, 0.109, 0.097, 0.037],
                [-0.405, 0.254, 0.108, 0.106, 0.038],
                [-0.251, 0.265, 0.105, 0.089, 0.029],
                [-0.12, 0.288, 0.1, 0.07, 0.026],
              ],
              side,
              0.58,
            );
            tube(graphite, [-0.45, 0.316, 0.119 * side], [-0.143, 0.354, 0.084 * side], 0.016, 0.024);
          }
        }
        if (front) {
          fairing(
            satin,
            [
              [-3.737, 0.287, 0.061, 0.012, 0.016],
              [-3.706, 0.287, 0.061, 0.021, 0.027],
              [-3.345, 0.287, 0.061, 0.026, 0.037],
              [-2.923, 0.287, 0.061, 0.032, 0.045],
              [-2.902, 0.287, 0.061, 0.027, 0.041],
            ],
            s,
            0.53,
          );
          for (const [a, b, c] of [
            [-3.69, 0.36, 0.103],
            [-3.037, 0.432, 0.157],
            [-3.58, 0.265, 0.103],
            [-2.906, 0.257, 0.157],
          ] as const) {
            tube(alloy, [a, b, c * s], [a, 0.287, s * 0.061], 0.016, 0.024);
          }
          for (const a of [x, x + dx]) {
            tube(carbon, [a, 0.287, s * 0.06], [a, 0.287, 0], 0.018);
          }
        }
        const bar: V = [x + dx, y, z];
        tube(titanium, pivot, bar, 0.012);
        for (const t of [0, 0.85, 1]) {
          const pt = along(pivot, bar, t);
          lathe(
            alloy,
            pt,
            0,
            [
              [-0.012, 0.014],
              [-0.012, 0.022],
              [0.012, 0.022],
              [0.012, 0.014],
            ],
            20,
          );
          const seat: V = [pt[0], front ? 0.287 : 0.282, front ? s * 0.061 : s * 0.102];
          tube(graphite, pt, seat, 0.015, 0.023);
          ellipsoid(titanium, seat, 0.023, 0.024, 0.023);
          if (!front) tube(graphite, seat, [pt[0], 0.26, 0], 0.024, 0.023);
        }
        for (const k of [-1, 1])
          tube(alloy, anchor, [anchor[0] + k * 0.04, front ? 0.287 : 0.24, s * (front ? 0.061 : 0.093)], 0.012);
        mark("mount");
        ride = 0;
        for (const end of [head, pin]) {
          tube(alloy, pivot, end, 0.019, 0.014, 12, 0.84);
          lathe(
            titanium,
            end,
            0,
            [
              [-0.017, 0.007],
              [-0.017, 0.014],
              [0.017, 0.014],
              [0.017, 0.007],
            ],
            16,
          );
          lathe(
            graphite,
            end,
            0,
            [
              [-0.019, 0.008],
              [0.019, 0.008],
              [0.019, 0],
            ],
            6,
          );
        }
        tube(titanium, pin, head, 0.008);
        mark("rocker");
        tube(weave, anchor, along(anchor, pin, 0.59), 0.022, 0.022, 20);
        for (const f of [0.03, 0.13, 0.52, 0.56])
          tube(titanium, along(anchor, pin, f), along(anchor, pin, f + 0.024), 0.023, 0.023, 20);

        ellipsoid(titanium, anchor, 0.018, 0.018, 0.018);
        mark("damper");
        tube(steel, along(anchor, pin, 0.32), pin, 0.008);
        mark("piston");
      }
  }
  function fairing(m: number, path: number[][], s: number, exponent: number, cap = graphite, taper = 0) {
    const shape = (x: number) => Math.sign(x) * Math.abs(x) ** exponent;
    const surface: Surface = (u, v) => {
      const [x, y, z, ry, rz] = station(path, u) as [number, number, number, number, number];
      const a = tau * v;
      return [x, y + ry * shape(Math.sin(a)), s * (z + rz * shape(Math.cos(a)) * (1 - taper * Math.sin(a)))];
    };
    grid(m, path.length * 5, 48, surface, true);
    for (const end of [0, 1]) {
      const [x, y, z] = station(path, end) as [number, number, number];
      grid(
        cap,
        1,
        48,
        (u, v) => {
          const p = surface(end, v);
          return [x, mix(y, p[1], u), mix(s * z, p[2], u)];
        },
        true,
      );
    }
    return surface;
  }

  // A paired skin and rounded perimeter keep thin composite panels solid at grazing angles.
  function laminate(m: number, surface: Surface, axis: 1 | 2, r: number, rows = 40, cols = 16) {
    const skin = (u: number, v: number, sign: number) => {
      const p = surface(u, v);
      p[axis] += r * sign;
      return p;
    };
    for (const sign of [-1, 1]) grid(m, rows, cols, (u, v) => skin(u, v, sign));
    for (const end of [0, 1])
      for (const vertical of [true, false]) {
        grid(weave, vertical ? cols : rows, 6, (t, v) => {
          const sample = (q: number) => (vertical ? surface(q, t) : surface(t, q));
          const p = sample(end),
            dir = unit(minus(p, sample(end === 0 ? 0.01 : 0.99)));
          const offset = r * Math.sin(pi * v);
          for (const k of [0, 1, 2] as const) p[k] += dir[k] * offset;
          p[axis] += r * Math.cos(pi * v);
          return p;
        });
      }
  }
  // Stations carry the bottom and crown of each upright, plus lateral offset and cant.
  function upright(m: number, s: number, path: number[][], r: number) {
    const surface: Surface = (u, v) => {
      const [x, base, top, z, tilt] = station(path, u) as [number, number, number, number, number];
      return [x, mix(base, top, v), s * cant(z, tilt, v)];
    };
    laminate(m, surface, 2, r);
    return surface;
  }
  function fastener(p: V, s: number, r: number) {
    const [x, y, z] = p;
    tube(titanium, p, [x, y, z + s * 0.006], r, r * 0.92, 16);
    tube(graphite, [x, y, z + s * 0.005], [x, y, z + s * 0.007], r * 0.48, r * 0.48, 6);
  }
  function endplate(s: number) {
    const wall = (u: number, v: number) => endplateWall(u, v, s);
    laminate(wingPaint, wall, 2, 0.003, 56, 24);
    laminate(weave, (u, v) => footplate(u, v, s), 1, footSkin, 44, 36);
    // Cosine spacing resolves the nose radius and the rounded outer corners.
    const blade = (u: number, v: number, face: number): V => {
      const f = (1 - Math.cos(pi * v)) / 2;
      const [x, y] = foil(0, (1 - Math.cos(pi * u)) / 2, 0, face, [diveSection(f)]);
      return [x, y, s * diveSpan(x, y, f)];
    };
    for (const face of [-1, 1])
      grid(weave, 36, 26, (u, v) => {
        const [x, y, z] = blade(u, v, face);
        const h = y + face * 0.0065 * (1 - smooth(v / 0.14)) * Math.sin(pi * u);
        return [x, h, z + s * (tipWidth(x, h) - tipWidth(x, y))];
      });
    grid(carbon, 36, 6, (u, v) => blade(u, 1, 2 * v - 1));
    // Concave radius at the floor of the tunnel.
    grid(weave, 44, 10, (u, v) => {
      const a = wall(u, 0.065),
        b = footplate(u, 0.09, s),
        c = wall(u, 0);
      return [a[0], mix(mix(a[1], c[1], v), b[1], v), mix(mix(a[2], c[2], v), b[2], v)];
    });
    for (const u of [0.15, 0.67, 0.91]) fastener(wall(u, 0.085), s, 0.004);
  }
  // The MCL40's upgraded board, raced from Silverstone 2026 onwards.
  function bargeboard(s: number) {
    const edge = (x: number) => 0.886 - 0.134 * clamp((x + 2.575) / 0.525);
    laminate(
      weave,
      (u, v) => {
        const x = mix(-2.745 + 0.075 * v ** 1.6, -2.08, u);
        return [x, 0.056 + 0.008 * Math.sin(pi * u) * v, s * mix(mix(0.69, 0.6, u), edge(x), v)];
      },
      1,
      0.003,
      36,
      14,
    );
    // Each slat starts as a flat scoop, then rolls into a rising turning vane.
    const slats = [
      [0.08, 0.106],
      [0.111, 0.153],
    ].map(([front, back]): Surface => (u, v) => {
      const x = mix(-2.742 + 0.03 * v ** 2, -2.15, u);
      const turn = smooth((u - 0.14) / 0.3);
      const roll = mix(0.08, 0.95, turn),
        width = mix(0.08, 0.028, turn);
      return [
        x,
        mix(front!, back!, smooth(u)) + width * (1 - v) * Math.sin(roll) + 0.008 * (1 - turn) * (1 - 2 * v) ** 2,
        s * (edge(x) - width * (1 - v) * Math.cos(roll)),
      ];
    });
    for (const slat of slats) laminate(weave, slat, 1, 0.0018, 48, 10);
    const blade = upright(
      boardCarbon,
      s,
      boardPanels[0],
      0.003,
    );
    const fence = upright(
      boardCarbon,
      s,
      boardPanels[1],
      0.0025,
    );
    for (const v of [0.12, 0.88]) tube(carbon, blade(0.97, v), fence(0.02, v), 0.004);
    for (const v of [0.3, 0.42]) fastener(blade(0.14, v), s, 0.007);
    // Posts tie the board to both slats and the foot.
    for (const x of [-2.6, -2.4, -2.22]) {
      const u = (x + 2.742) / 0.592;
      const base = slats[0]!(u, 0.5);
      tube(carbon, [x, 0.056, base[2]], base, 0.006, 0.005, 12, 0.5);
      tube(carbon, base, slats[1]!(u, 0.5), 0.005, 0.005, 12, 0.5);
      tube(carbon, slats[1]!(u, 0.3), x < -2.55 ? blade((x + 2.706) / 0.148, 0.02) : fence((x + 2.55) / 0.398, 0.02), 0.005);
    }
    const brace = blade(0.5, 0.2);
    tube(weave, [-2.74, 0.27, s * (wallWidth(-2.74, 0.27) - 0.01)], brace, 0.009, 0.007, 16, 0.6);
    ellipsoid(carbon, brace, 0.016, 0.012, 0.008);
    ellipsoid(carbon, [-2.74, 0.27, s * wallWidth(-2.74, 0.27)], 0.019, 0.014, 0.008);
  }
  function mirror(s: number, shell: Surface) {
    // The outer foot follows the sidepod crown. The inboard stay runs above the duct.
    function stay(u0: number, v0: number, du: number, dv: number, path: number[][]) {
      // Loft corresponding perimeter points from the real seat to the mirror.
      // Collapsing the root to the stay axis would pinch the carbon skin.
      const rings = Array.from({ length: 32 }, (_, i) => {
        const t = Math.cos((tau * i) / 32);
        const d = Math.sin((tau * i) / 32) * (1 - 0.3 * t);
        const seat = shell(u0 + du * t, v0 + dv * d);
        seat[1] -= 0.0015;
        return [
          seat,
          ...path.map((row, k) => {
            const [x, y, z, c, h] = row as [number, number, number, number, number];
            const a = path[Math.max(0, k - 1)]!,
              b = path[Math.min(k + 1, path.length - 1)]!;
            const dy = b[1]! - a[1]!,
              dz = b[2]! - a[2]!;
            const offset = (h * d) / Math.hypot(dy, dz);
            return [x + c * t, y + offset * dz, s * (z - offset * dy)];
          }),
        ];
      });
      grid(
        weave,
        32,
        rings.length,
        (u, v) => station(rings[Math.round(v * rings.length) % rings.length]!, u) as V,
        true,
      );
    }
    stay(0.071, 0.208, 0.04, 0.016, [
      [-2.055, 0.593, 0.612, 0.028, 0.008],
      [-2.144, 0.62, 0.607, 0.026, 0.008],
      [-2.267, 0.65, 0.599, 0.023, 0.008],
      [-2.333, 0.682, 0.595, 0.024, 0.01],
    ]);
    stay(0.096, 0.384, 0.028, 0.013, [
      [-2.042, 0.56, 0.402, 0.031, 0.009],
      [-2.155, 0.603, 0.445, 0.03, 0.007],
      [-2.278, 0.644, 0.487, 0.027, 0.007],
      [-2.352, 0.682, 0.536, 0.024, 0.01],
    ]);
    const sections = [
      [-2.4, 0.0001, 0.0001],
      [-2.395, 0.018, 0.073],
      [-2.375, 0.034, 0.103],
      [-2.342, 0.039, 0.112],
      [-2.304, 0.038, 0.113],
      [-2.296, 0.035, 0.11],
      [-2.296, 0.03, 0.104],
      [-2.303, 0.028, 0.101],
    ];
    const shape = (q: number) => Math.sign(q) * Math.abs(q) ** 0.55;
    const casing: Surface = (u, v) => {
      const [x, h, w] = station(sections, u) as V;
      const z = w * shape(Math.cos(tau * v));
      return [x + 0.19 * z + 0.016 * (z / 0.112) ** 2, 0.7 + 0.049 * z + h * shape(Math.sin(tau * v)), s * (0.595 + z)];
    };
    grid(weave, 35, 64, casing, true);
    grid(
      mirrorGlass,
      10,
      64,
      (u, v) => {
        const [x, y, z] = casing(1, v);
        const bow = 0.016 * ((z - 0.595 * s) / 0.112) ** 2;
        return [mix(-2.3, x, u) - bow * u * (1 - u), mix(0.7, y, u), mix(0.595 * s, z, u)];
      },
      true,
    );
  }
  function front() {
    // Cut the opening out of the crown without pulling the outer shoulder inwards.
    const split = 0.6;
    const body = (u: number, v: number, s: number): V => {
      const end = tub.length - 1;
      const t = u <= split ? (openingStart * u) / split : mix(openingStart, end, (u - split) / (1 - split));
      const [x, top, base, width, edge] = station(tub, t / end) as [number, number, number, number, number];
      const arc = clamp(t - openingStart);
      const gap = arc < 1 ? tub[openingStart + 1]![4]! * Math.sqrt(arc * (2 - arc)) : edge;
      const angle = pi * (v - 0.5) - Math.asin((gap / width) ** (1 / 0.72)) * smooth(2 * v - 1);
      const h = Math.sin(angle),
        w = Math.max(0, Math.cos(angle));
      const mid = mix(base, top, 0.59);
      const y = mid + (h < 0 ? mid - base : top - mid) * Math.sign(h) * Math.abs(h) ** 0.78;
      return [x, y, s * width * w ** 0.72];
    };
    for (const s of [-1, 1]) {
      grid(pearl, 120, 56, (u, v) => body(u, v, s));
      grid(carbon, 1, 56, (u, v) => {
        const [x, y, z] = body(0, v, s);
        return [x, y, u * z];
      });
      grid(weave, 1, 56, (u, v) => {
        const [x, y, z] = body(1, v, s);
        return [x, y, z * u];
      });
      grid(weave, 48, 20, (u, v) => {
        const [x, y, z] = body(mix(split, 1, u), 1, s);
        const roll = Math.min(1, Math.abs(z) / 0.075);
        return [
          x + 0.014 * (1 - roll) * Math.sin(pi * v),
          mix(y, 0.355, v ** 3) - 0.012 * (1 - Math.cos(pi * v)) * (1 - v ** 3),
          z - s * roll * (0.016 * Math.sin(pi * 0.65 * v) + 0.012 * v),
        ];
      });
    }
    grid(carbon, 1, 1, (u, v) => [mix(-2.334, -1.484, u), 0.365, (v - 0.5) * 0.414]);
    const nose: Surface = (u, v) => body(split * u, 1 - 2 * Math.abs(v - 0.25), v > 0.25 ? -1 : 1);
    ellipsoid(carbon, [-4.594, 0.134, 0], 0.004, 0.009, 0.038);
    const probe = nose(0.739, 0.25);
    const mast: V = [probe[0] + 0.016, probe[1] + 0.074, 0];
    ellipsoid(graphite, probe, 0.04, 0.008, 0.016);
    tube(carbon, probe, mast, 0.012, 0.006, 16, 0.53);
    tube(titanium, mast, [mast[0] - 0.084, mast[1], 0], 0.006, 0.003, 12);
    for (const u of [0.313, 0.717, 0.881])
      for (const v of [0.126, 0.374]) {
        const seat = nose(u, v);
        ellipsoid(titanium, seat, 0.008, 0.004, 0.006);
      }
    // Dorsal stripe lies on the nose skin.
    grid(orange, 36, 2, (u, v) => {
      const p = nose(0.14 + 0.65 * u, 0.238 + 0.024 * v);
      return [p[0], p[1] + 0.0015, p[2]];
    });
    ellipsoid(graphite, [-1.68, 0.49, 0], 0.115, 0.156, 0.191);
    ellipsoid(carbon, [-1.608, 0.627, 0], 0.092, 0.065, 0.144);
    tube(graphite, [-2.46, 0.46, 0], [-2.288, 0.516, 0], 0.023);
    fairing(
      weave,
      [
        [-2.311, 0.523, 0, 0.059, 0.102],
        [-2.291, 0.523, 0, 0.074, 0.119],
        [-2.269, 0.523, 0, 0.071, 0.116],
      ],
      1,
      0.39,
    );
    fairing(
      carbon,
      [
        [-2.27, 0.54, 0, 0.038, 0.064],
        [-2.265, 0.54, 0, 0.035, 0.062],
      ],
      1,
      0.22,
    );
    for (let i = -5; i <= 5; i++) ellipsoid(i < 1 ? alloy : orange, [-2.268, 0.584, 0.009 * i], 0.003, 0.003, 0.003);
    for (const s of [-1, 1]) {
      tube(rubber, [-2.29, 0.47, 0.114 * s], [-2.29, 0.58, 0.114 * s], 0.02);
      tube(orange, [-2.27, 0.5, s * 0.065], [-2.259, 0.5, s * 0.065], 0.012);
      for (const h of [0.4, 0.565]) ellipsoid(alloy, [-2.268, h, s * 0.084], 0.006, 0.009, 0.009);
      tube(graphite, [-1.73, 0.61, 0.105 * s], [-1.91, 0.416, 0.067 * s], 0.027, 0.027, 12, 0.32);
      // Continuous halo arc from the rear mounts to the central pillar.
      const rail = [
        [-1.555, 0.704, 0.239],
        [-1.541, 0.771, 0.244],
        [-1.563, 0.819, 0.25],
        [-1.637, 0.834, 0.263],
        [-1.82, 0.818, 0.273],
        [-2.011, 0.795, 0.274],
        [-2.334, 0.772, 0.22],
        [-2.49, 0.752, 0.107],
        [-2.528, 0.748, 0],
      ];
      grid(
        weave,
        48,
        16,
        (u, v) => {
          const [x, y, z] = station(rail, u) as V;
          const a = station(rail, Math.max(0, u - 0.001)) as V,
            b = station(rail, Math.min(1, u + 0.001)) as V;
          const t = unit(minus(b, a)),
            bend = smooth(u / 0.36);
          const across = unit(cross(t, [1 - bend, bend, 0])),
            up = cross(across, t);
          const r = mix(0.031, 0.043, bend) * Math.cos(tau * v),
            h = 0.022 * Math.sin(tau * v);
          return [x + r * across[0] + h * up[0], y + r * across[1] + h * up[1], s * (z + r * across[2] + h * up[2])];
        },
        true,
      );
      const pedestal = [
        [-1.59, 0.593, 0.234, 0.076, 0.051],
        [-1.572, 0.645, 0.239, 0.062, 0.043],
        [-1.56, 0.689, 0.239, 0.038, 0.036],
        [-1.551, 0.724, 0.24, 0.024, 0.032],
      ];
      grid(
        weave,
        32,
        32,
        (u, v) => {
          const [x, y, z, a, b] = station(pedestal, u) as [number, number, number, number, number];
          return [x + a * Math.cos(tau * v), y, s * (z + b * Math.sin(tau * v))];
        },
        true,
      );
    }
    tube(weave, [-2.528, 0.748, 0], [-2.63, 0.595, 0], 0.037, 0.052, 24, 0.44);
    ellipsoid(weave, [-2.528, 0.748, 0], 0.029, 0.024, 0.027);
    // Lift the monocoque clear of the pack. Keep floor, wings, suspension
    // and wheels in their original chassis coordinates.
    panel([-0.53, 0.43, 0]);
    for (const s of [-1, 1]) {
      // Fixed centre and tips carry the flap pivots.
      frontPlanes(s, 0, 1, 0, 0);
      frontPlanes(s, 0, flapRoot, 1, 0);
      frontPlanes(s, flapTip, 1, 1, 0);
      endplate(s);
      for (const v of [flapRoot, flapTip]) {
        const a = frontPoint(1, 0, v, 0, s);
        tube(graphite, frontPoint(0, 0.87, v, 0, s), a, 0.009);
        tube(alloy, [a[0], a[1], a[2] - 0.014], [a[0], a[1], a[2] + 0.014], 0.006);
      }
      // Arched nose pylons with a broad bonded shoe at each root.
      grid(
        weave,
        24,
        24,
        (u, v) => {
          const r = 0.037 + 0.015 * (1 - Math.sin(pi * u));
          return [
            -4.377 + 0.085 * u + r * Math.cos(tau * v),
            0.064 + 0.102 * u,
            s * (0.113 - 0.052 * u + 0.014 * Math.sin(pi * u) + 0.009 * Math.sin(tau * v)),
          ];
        },
        true,
      );
      ellipsoid(carbon, [-4.378, 0.063, s * 0.113], 0.047, 0.011, 0.018);
      panel();
      removable = true;
      wheel(s, true);
      panel([0, 0, 0], false, true);
      removable = false;
    }
  }
  function sidepod(s: number) {
    const shell: Surface = (u, v) => podSurface(u, v, s);
    // Share vertices and normals across the shoulder and the painted inlet return.
    grid(
      podPaint,
      90,
      96,
      (u, v) => (u < 0.2 ? intakePoint(0.375 * (1 - u / 0.2), v, s) : shell((u - 0.2) / 0.8, v)),
      true,
    );
    // The return tapers into the tub, then widens around the engine cover.
    grid(weave, 54, 12, (u, v) => {
      const t = (u * 54) / 72;
      const turn = smooth((t - 0.135) / 0.125);
      const [x, y, z] = shell(t, (7 - turn) / 16);
      const blend = smooth((x + 2.065) / 0.12) * (1 - smooth((x + 0.785) / 0.29));
      const h = y + mix(0.008, 0.031, turn) * v * v * blend;
      const width = Math.max(x < -1.484 ? wallWidth(x, h) : 0, x > -1.64 ? coverWidth(x, h) : 0);
      return [x, h, s * mix(Math.abs(z), width - 0.003, blend * v * (2 - v))];
    });
    grid(
      weave,
      1,
      96,
      (u, v) => {
        const [x, y, z] = shell(1, v);
        return [x, mix(0.105, y, u), mix(0.1 * s, z, u)];
      },
      true,
    );
    const intake: Surface = (u, v) => intakePoint(u, v, s);
    grid(weave, 18, 96, (u, v) => intake(0.375 + u * 0.375, v), true);
    grid(carbon, 16, 96, (u, v) => intake(0.75 + 0.25 * u, v), true);
    grid(
      carbon,
      1,
      96,
      (u, v) => {
        const [, y, z] = intake(1, v);
        return [-1.59, mix(0.409, y, u), mix(0.494 * s, z, u)];
      },
      true,
    );
    for (let i = 0; i < 31; i++) {
      const z = s * (0.413 + i * 0.0054);
      tube(graphite, [-1.594, 0.36, z], [-1.594, 0.464, z], 0.0014, 0.0014, 6);
    }
    mirror(s, shell);
    // The louvres turn out of the panel at their leading and side edges.
    for (let i = 0; i < 5; i++) {
      const vent: Surface = (u, v) => {
        const q = shell(0.35 + 0.028 * i + 0.019 * u + 0.012 * v, 0.263 + 0.084 * v);
        const flare = Math.sin(pi * v) ** 0.72;
        return [q[0], q[1] - 0.001 + 0.014 * flare * u ** 1.45, q[2]];
      };
      grid(weave, 10, 24, vent);
      grid(carbon, 4, 24, (u, v) => {
        const q = vent(1, v);
        return [q[0] - 0.004 * u, q[1] - 0.014 * u * Math.sin(pi * v) ** 0.72, q[2]];
      });
    }
    bargeboard(s);
    grid(carbon, 60, 20, (u, v) => podFoot(u, v, s));
  }
  const panels: Panel[] = [];
  function panel(delta: V = [0, 0, 0], housing = false, wheels = false) {
    panels.push({ start: panels.at(-1)?.end ?? 0, end: indices.length, delta, housing, wheels });
  }
  // Skins share the solver's step, keel and expansion curve.
  function floorBody() {
    const { lead, kick, exit, step, wall, corner, skin } = floorPlan;
    const flat = (x: number, v: number): V => [x, step, mix(-1, 1, v) * floorHalf(x)];
    grid(weave, 56, 48, (u, v) => flat(mix(lead, kick, u), v));
    // Between kick and corner the tunnel rises inside the flat outer floor.
    const roof = (x: number, v: number): V => [x, step + ramp(x), mix(-wall, wall, v)];
    grid(weave, 40, 24, (u, v) => roof(mix(kick, exit, u), v));
    for (const s of [-1, 1]) {
      const outer = (u: number, v: number): V => {
        const x = mix(kick, corner, u);
        // The rear corner tucks in ahead of the tyre.
        return [x, step, s * mix(wall, floorHalf(x) - 0.17 * smooth((x + 0.44) / 0.105) ** 2, v)];
      };
      grid(weave, 16, 14, outer);
      grid(weave, 16, 14, (u, v) => {
        const [x, , z] = outer(u, v);
        return [x, floorTop(x, z), z];
      });
      grid(carbon, 1, 14, (u, v) => {
        const [x, y, z] = outer(1, v);
        return [x, mix(y, floorTop(x, z), u), z];
      });
      grid(carbon, 48, 1, (u, v) => {
        const x = mix(kick, exit, u);
        return [x, mix(x < corner ? step : 0.035, step + ramp(x), v), s * wall];
      });
      // Thicken the sidewall behind the corner, with a rolled lower lip.
      laminate(
        weave,
        (u, v) => {
          const x = mix(corner, exit + 0.03, u);
          return [x, mix(0.037, floorTop(x, 0), v), s * (wall + 0.008)];
        },
        2,
        0.007,
        24,
        10,
      );
      laminate(
        weave,
        (u, v) => {
          const x = mix(-0.16, exit - 0.012, u) - 0.05 * u ** 4 * (1 - v);
          return [x, mix(0.03 + 0.02 * u, step + ramp(x), v), s * (fence - 0.012 * (1 - u))];
        },
        2,
        0.0025,
        24,
        8,
      );
      // Upturned outer edge, with a slot ahead of the rear corner.
      grid(weave, 72, 8, (u, v) => {
        const x = mix(lead + 0.02, -0.46, u);
        const roll = pi * v;
        const rise = 0.016 * smooth((x + 2.05) / 0.3);
        return [
          x,
          step + skin / 2 - (skin / 2) * Math.cos(roll) + rise * v,
          s * (floorHalf(x) + 0.009 * Math.sin(roll) - 0.012 * v),
        ];
      });
      // Four L-shaped vanes and their slots turn tyre squirt away from the diffuser.
      for (let i = 0; i < 4; i++) {
        const x0 = -0.805 + 0.092 * i;
        const path = (u: number) => [x0 + 0.1 * u, floorHalf(x0 + 0.1 * u) - 0.128 * (1 - u) ** 2.4] as const;
        laminate(
          weave,
          (u, v) => {
            const [x, z] = path(u);
            return [x - 0.012 * v, floorTop(x, z) + (0.01 + 0.052 * smooth(u / 0.75)) * v, s * (z + 0.01 * v * (1 - u))];
          },
          2,
          0.0016,
          24,
          6,
        );
        grid(graphite, 24, 1, (u, v) => {
          const [x, z] = path(0.92 * u);
          return [x + 0.004 + 0.02 * v * Math.sin(pi * mix(0.12, 0.9, u)), floorTop(x, z) + 0.0008, s * z];
        });
      }
    }
    grid(weave, 72, 48, (u, v) => {
      const [x, , z] = flat(mix(lead, kick, u), v);
      return [x, floorTop(x, z), z];
    });
    grid(weave, 40, 24, (u, v) => {
      const [x, , z] = roof(mix(kick, exit, u), v);
      return [x, floorTop(x, z), z];
    });
    grid(graphite, 1, 24, (u, v) => {
      const [x, y, z] = roof(exit, v);
      return [x, y + skin * u, z];
    });
    grid(carbon, 6, 48, (u, v) => {
      const [x, , z] = flat(lead, v);
      return [x - 0.006 * Math.sin(pi * u), step + (skin * (1 - Math.cos(pi * u))) / 2, z];
    });
    // Reference plane: the bib, the body under the chassis and its boat tail.
    const keel = (x: number, v: number): V => {
      const t = 2 * v - 1,
        half = keelHalf(x);
      const z = half * Math.min(1, Math.abs(t) / 0.8);
      const flank = smooth((Math.abs(t) - 0.8) / 0.2);
      const top = x < lead ? 0.028 : step + ramp(x);
      return [x, mix(0.08 * Math.max(0, z - 0.25), top, flank), Math.sign(t) * (z + 0.006 * flank)];
    };
    grid(carbon, 96, 60, (u, v) => keel(mix(-3.05, exit, u), v));
    grid(weave, 24, 24, (u, v) => {
      const x = mix(-3.05, lead + 0.03, u);
      return [x, 0.028, mix(-1, 1, v) * (keelHalf(x) + 0.006)];
    });
    for (const x of [-3.05, exit])
      grid(carbon, 1, 60, (u, v) => {
        const [, y, z] = keel(x, v);
        return [x, mix(y, x < lead ? 0.028 : step + ramp(x), u), z];
      });
    tube(carbon, [-2.86, 0.027, 0], [-2.83, 0.17, 0], 0.009, 0.007, 14, 0.5);
    // Plank, 10 mm thick, with its skid blocks flush in the lower face.
    const plankHalf = table([
      [-2.97, 0.075],
      [-2.71, 0.125],
      [-1.3, 0.125],
      [-0.35, 0.05],
    ]);
    const plank = (x: number, v: number): V => {
      const t = 2 * v - 1;
      return [x, -0.01 * (1 - smooth((Math.abs(t) - 0.96) / 0.04)), plankHalf(x) * clamp(t / 0.96, -1, 1)];
    };
    grid(satin, 48, 50, (u, v) => plank(mix(-2.97, -0.35, u), v));
    for (const x of [-2.97, -0.35])
      grid(satin, 1, 50, (u, v) => {
        const [, y, z] = plank(x, v);
        return [x, y * u, z];
      });
    for (const [x, half] of [
      [-2.72, 0.05],
      [-1.5, 0.05],
      [-0.75, 0.035],
    ] as const)
      for (const s of [-1, 1])
        grid(titanium, 1, 1, (u, v) => [x + (u - 0.5) * 0.13, -0.0104, s * (0.028 + half * v)]);
    // Floor inlet: four strakes under one thick partition.
    for (const s of [-1, 1]) {
      const partition: Surface = (u, v) => [
        mix(-2.32 + 0.05 * (2 * v - 1) ** 2, -2.18, u),
        0.132 + 0.01 * Math.sin(pi * u) - 0.062 * smooth((v - 0.8) / 0.2),
        s * mix(0.318, 0.594, v),
      ];
      laminate(weave, partition, 1, 0.0055, 14, 28);
      for (let i = 0; i < 4; i++) {
        const v0 = 0.12 + 0.2 * i;
        laminate(
          weave,
          (u, v) => {
            const [x, y, z] = partition(mix(0.06, 0.96, u), v0 + 0.08 * u * u);
            return [x, mix(floorPlan.step + floorPlan.skin, y, v), z];
          },
          2,
          0.002,
          12,
          6,
        );
      }
    }
  }
  function chassis() {
    front();
    panel();
    floorBody();
    for (const s of [-1, 1]) {
      panel();
      sidepod(s);
      panel([0, 0.21, 1.02 * s]);
    }
    fairing(pearl, engineCover, 1, coverShape);
    plate(
      paint,
      [
        [-1.453, 0.782],
        [-1.382, 0.997],
        [-1.205, 0.98],
        [-0.44, 0.889],
        [-0.201, 0.855],
        [-0.157, 0.841],
        [-0.152, 0.719],
        [-0.096, 0.49],
        [-0.51, 0.475],
        [-1.347, 0.581],
      ],
      0,
      0.018,
    );
    fairing(
      graphite,
      [
        [-1.493, 0.864, 0, 0.139, 0.128],
        [-1.363, 0.873, 0, 0.14, 0.128],
        [-1.04, 0.8, 0, 0.096, 0.094],
        [-0.718, 0.686, 0, 0.071, 0.058],
        [-0.415, 0.562, 0, 0.046, 0.028],
        [-0.191, 0.484, 0, 0.018, 0.01],
      ],
      1,
      0.88,
      graphite,
      0.24,
    );
    // Rounded triangular airbox lip and duct, split by two raked struts.
    const lip = [
      [-1.493, 0.139, 0.128],
      [-1.509, 0.134, 0.123],
      [-1.516, 0.12, 0.109],
      [-1.498, 0.108, 0.097],
      [-1.44, 0.1, 0.09],
    ];
    const throat: Surface = (u, v) => {
      const [x, ry, rz] = station(lip, u) as V;
      const a = tau * v,
        round = (n: number) => Math.sign(n) * Math.abs(n) ** 0.88;
      return [x, 0.864 + ry * round(Math.sin(a)), rz * round(Math.cos(a)) * (1 - 0.24 * Math.sin(a))];
    };
    grid(carbon, 24, 64, throat, true);
    for (const s of [-1, 1]) tube(carbon, [-1.49, 0.762, 0.045 * s], [-1.47, 0.966, 0.02 * s], 0.007, 0.006, 12, 0.6);
    for (const s of [-1, 1]) {
      grid(decal, 18, 4, (u, v) => [
        -0.959 + 0.459 * (s > 0 ? u : 1 - u),
        0.846 + 0.072 * v - 0.04 * (s > 0 ? u : 1 - u),
        s * 0.0101,
      ]);
    }
    tube(carbon, [-1.446, 0.97, 0], [-1.446, 1.06, 0], 0.019);
    tube(graphite, [-1.446, 1.063, -0.131], [-1.446, 1.063, 0.131], 0.026, 0.026, 20, 0.78);
    tube(orange, [-1.446, 1.063, -0.033], [-1.446, 1.063, 0.033], 0.027, 0.027, 20, 0.8);
    panel([0, 0.79, 0]);
    fairing(
      weave,
      [
        [-0.427, 0.278, 0, 0.22, 0.157],
        [-0.069, 0.29, 0, 0.196, 0.155],
        [0.189, 0.279, 0, 0.123, 0.132],
        [0.339, 0.269, 0, 0.097, 0.094],
        [0.535, 0.253, 0, 0.072, 0.075],
      ],
      1,
      0.62,
    );
    panel([0, 0, 0], true);
    // The outlet clears the gearbox crown and the bore terminates inside the collector.
    const pipe: V = [0, 0.493, 0];
    lathe(weave, pipe, 0, [
      [-0.018, 0.104],
      [0.083, 0.086],
      [0.118, 0.072],
      [0.121, 0.063],
    ]);
    lathe(
      titanium,
      pipe,
      0,
      [
        [0.089, 0.067],
        [0.137, 0.063],
        [0.251, 0.062],
        [0.301, 0.062],
        [0.302, 0.061],
        [0.302, 0.0595],
        [0.298, 0.059],
        [0.27, 0.059],
      ],
      96,
    );
    lathe(
      carbon,
      pipe,
      0,
      [
        [0.27, 0.059],
        [0.195, 0.057],
        [0.161, 0.051],
        [0.159, 0.05],
        [0.159, 0.0001],
      ],
      96,
    );
    for (const x of [0.138, 0.236])
      lathe(alloy, pipe, 0, [
        [x, 0.062],
        [x + 0.001, 0.064],
        [x + 0.004, 0.064],
        [x + 0.005, 0.062],
      ]);
    fairing(
      carbon,
      [
        [0.491, 0.257, 0, 0.074, 0.078],
        [0.538, 0.255, 0, 0.075, 0.071],
        [0.561, 0.255, 0, 0.071, 0.066],
      ],
      1,
      0.26,
    );
    fairing(
      pearl,
      [
        [0.559, 0.255, 0, 0.068, 0.061],
        [0.565, 0.255, 0, 0.065, 0.058],
      ],
      1,
      0.32,
      pearl,
    );
    const light: V = [0, 0.255, 0];
    lathe(graphite, light, 0, [
      [0.565, 0.051],
      [0.571, 0.049],
      [0.573, 0.045],
      [0.573, 0.002],
    ]);
    for (let row = -3; row <= 3; row++)
      for (let col = -3; col <= 3; col++)
        if (row * row + col * col <= 10)
          ellipsoid(lamp, [0.574, 0.255 + row * 0.012, col * 0.012], 0.003, 0.004, 0.004);
    for (const side of [-1, 1])
      for (const y of [0.207, 0.303]) ellipsoid(titanium, [0.561, y, side * 0.056], 0.003, 0.004, 0.004);
    removable = true;
    for (const s of [-1, 1]) {
      // Swept pylons from the gearbox to the mainplane.
      grid(
        weave,
        28,
        32,
        (u, v) => {
          const t = (1 - Math.cos(tau * v)) / 2;
          const x = mix(0.068, 0.284, u) + 0.116 * t - 0.021 * Math.sin(pi * u);
          const y = mix(0.305, 0.705 + 0.015 * t, u);
          return [x, y, s * (0.104 + 0.011 * u + 0.013 * Math.sin(tau * v) * (1.32 - 0.75 * t))];
        },
        true,
      );
      const edge = span / 2 + 0.005;
      laminate(
        rearPaint,
        (u, v) => {
          const [x, base, top] = station(rearEndplate, u) as V;
          return [x, mix(base, top, v), s * edge];
        },
        2,
        0.005,
      );
      // Carbon stays turn inboard below the endplates and seat in the crash structure.
      const stay = [
        [0.371, 0.287, 0.052, 0.055, 0.008],
        [0.43, 0.3, 0.25, 0.07, 0.009],
        [0.5, 0.32, 0.45, 0.09, 0.008],
        [0.56, 0.333, 0.575, 0.098, 0.006],
        [0.566, 0.342, 0.598, 0.096, 0.005],
        [0.566, 0.36, 0.6, 0.096, 0.004],
      ];
      grid(
        weave,
        42,
        32,
        (u, v) => {
          const [x, y, z, chord, thick] = station(stay, u) as [number, number, number, number, number];
          const turn = (pi / 2) * smooth((u - 0.56) / 0.34);
          const normal = thick * Math.sin(tau * v) * (1 + 0.35 * Math.cos(tau * v));
          return [x - chord * Math.cos(tau * v), y + normal * Math.cos(turn), s * (z - normal * Math.sin(turn))];
        },
        true,
      );
      const hinge = rearPoint(2, 1, span / 2, 0, 0);
      tube(alloy, [hinge[0], hinge[1], s * 0.58], [hinge[0], hinge[1], s * 0.607], 0.008);
      for (const [x, y] of [
        [hinge[0], hinge[1]],
        [0.288, 0.752],
        [0.429, 0.759],
        [0.575, 0.37],
      ] as const)
        fastener([x, y, s * (edge + 0.004)], s, 0.008);
      tube(graphite, [0.673, 0.36, s * edge], [0.673, 0.934, s * edge], 0.008);
      tube(lamp, [0.678, 0.38, s * edge], [0.678, 0.923, s * edge], 0.005);
    }
    grid(
      weave,
      24,
      24,
      (u, v) => [
        0.289 + 0.046 * Math.cos(tau * v) * (1 - 0.46 * u) + 0.013 * u,
        mix(0.699, 0.925, u),
        0.009 * Math.sin(tau * v),
      ],
      true,
    );
    fairing(
      graphite,
      [
        [0.258, 0.923, 0, 0.003, 0.004],
        [0.264, 0.922, 0, 0.017, 0.014],
        [0.286, 0.925, 0, 0.026, 0.022],
        [0.319, 0.929, 0, 0.024, 0.021],
        [0.35, 0.934, 0, 0.015, 0.014],
        [0.364, 0.936, 0, 0.011, 0.01],
      ],
      1,
      0.78,
    );
    panel();
    wheel(-1);
    wheel(1);
    panel([0, 0, 0], false, true);
    removable = false;
    ride = 0;
    grid(ground, 1, 1, (u, v) => [(u - 0.5) * 14, -0.001, (v - 0.5) * 14]);
    panel();
  }
  function frontPlanes(s: number, start: number, end: number, first: number, angle: number) {
    for (let i = first; i <= (first === 0 ? 0 : 2); i++) {
      const section = (u: number, v: number, face: number) =>
        frontPoint(i, (1 - Math.cos(pi * u)) / 2, mix(start, end, v), face, s, angle);
      for (const face of [-1, 1])
        grid(i === 0 && face === 1 ? wingPaint : weave, 32, Math.ceil((end - start) * 64), (u, v) =>
          section(u, v, face),
        );
      for (const v of [0, 1]) grid(carbon, 32, 1, (u, t) => section(u, v, 2 * t - 1));
    }
  }
  function linkages(opening: number, frontOpening: number) {
    for (const s of [-1, 1]) {
      for (const v of [0.19, 0.55, 0.886]) {
        const a = frontPoint(1, 0.88, v, 0, s, frontOpening),
          b = frontPoint(2, 0.17, v, 0, s, frontOpening);
        tube(graphite, a, b, 0.006, 0.005, 12, 0.46);
        const shoe = frontPoint(0, 0.938, v, 1, s);
        const pin = frontPoint(1, 0.082, v, 0, s, frontOpening);
        tube(graphite, shoe, pin, 0.004, 0.003, 10, 0.65);
      }
      const joint = frontPoint(2, 0.42, 0.178, 1, s, frontOpening);
      tube(graphite, [-4.04, 0.205, 0.088 * s], joint, 0.006);
    }
    const horn = rearPoint(2, 0.12, 0, 1, opening);
    const clevis: V = [horn[0] - 0.007, horn[1] + 0.018, 0];
    tube(weave, horn, clevis, 0.012, 0.009);
    tube(alloy, [0.357, 0.937, 0], clevis, 0.006);
    tube(titanium, [clevis[0], clevis[1], -0.014], [clevis[0], clevis[1], 0.014], 0.009);
    for (const side of [-1, 1]) {
      for (const z of [0.255, 0.511]) {
        const a = rearPoint(1, 0.87, side * z, 0, opening),
          b = rearPoint(2, 0.18, side * z, 0, opening);
        tube(weave, a, b, 0.008, 0.007, 12, 0.48);
      }
    }
  }
  function flaps(opening: number, frontOpening: number) {
    for (const s of [-1, 1]) {
      const clearance = 0.0015 / frontHalf;
      frontPlanes(s, flapRoot + clearance, flapTip - clearance, 1, frontOpening);
      for (const v of [0.19, 0.55, 0.886]) {
        const a = frontPoint(1, 0.88, v, 0, s, frontOpening),
          b = frontPoint(2, 0.17, v, 0, s, frontOpening);
        const shoe = frontPoint(0, 0.938, v, 1, s);
        ellipsoid(graphite, shoe, 0.01, 0.004, 0.006);
        for (const p of [a, b]) ellipsoid(graphite, p, 0.012, 0.006, 0.006);
      }
      const joint = frontPoint(2, 0.42, 0.178, 1, s, frontOpening);
      ellipsoid(graphite, joint, 0.012, 0.01, 0.011);
    }
    const rearStart = vertices.length;
    for (let i = 0; i < 3; i++) {
      const surface = (u: number, v: number, face: number) =>
        rearPoint(i, (1 - Math.cos(u * pi)) * 0.5, span * (v - 0.5), face, opening);
      for (const end of [0, 1]) grid(graphite, 36, 1, (u, v) => surface(u, end, 2 * v - 1));
      for (const side of [-1, 1])
        grid(i === 2 && side === -1 ? lettering : i === 1 ? graphite : weave, 36, 40, (u, v) => surface(u, v, side));
    }
    const links = vertices.length;
    linkages(opening, frontOpening);
    return { rearStart, links };
  }
  function powerUnit() {
    const motion: Motion[] = [() => [0, 0, 0, 0]];
    const parts: UnitRange[] = [];
    ride = 0;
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
      ride = motion.push(pose) - 1;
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
    joint((a) => [0, crankY, 0, a]);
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
        joint((a) => {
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
        joint((a) => [...bankPoint(x, s, crankPose(a, pair, s).height), bankAngle(s)]);
        drum(bright, [0, -0.014, 0], Y, 0.036, 0.03994, 0.029, 36);
        drum(steel, [0, 0.021, 0], Y, 0.004, 0.03994, 0, 36);
        drum(cast, [-0.037, 0, 0], X, 0.074, 0.009, 0.0055);
        for (const side of [-1, 1]) drum(steel, [0.036 * side, 0, 0], [side, 0, 0], 0.004, 0.011, 0.006);
        drum(bright, [0, -0.014, 0], Y, 0.003, 0.03995, 0.035, 36);
        for (const y of [0.009, 0.014, 0.018]) drum(black, [0, y, 0], Y, 0.0017, 0.04, 0.039, 32);
        for (const type of [-1, 1]) {
          const dir = valveAxis(s, type);
          joint((a) => {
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
        joint((a) => [...c, clock + ratio * a]);
        gear(n, 0, 0.011, timingModule, 0.011);
        for (let j = 0; j < 5; j++) {
          const theta = (tau * j) / 5;
          drum(black, [-0.0004, 0.021 * Math.cos(theta), 0.021 * Math.sin(theta)], X, 0.001, 0.005, 0, 12);
        }
        ride = 0;
        drum(cast, [timingX - 0.004, c[1], c[2]], X, 0.044, 0.007);
        pin([timingX - 0.004, c[1], c[2]], [-1, 0, 0]);
        tube(cast, [timingX + 0.025, c[1], c[2]], bankPoint(-1.031, s, height), 0.009);
      }
      for (const type of [-1, 1]) {
        const c = bankPoint(timingX, s, camHeight, type * camOffset);
        joint((a) => [...c, a / 2]);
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
    ride = 0;
    for (let i = 0; i < 4; i++) {
      const x = crankX(0) - 0.05 + i * 0.101;
      drum(cast, [x - 0.0095, crankY, 0], X, 0.019, 0.033, 0.023);
      block(cast, [x, 0.05, 0], 0.019, 0.044, 0.072);
    }
    block(black, [-0.871, 0.026, 0], 0.404, 0.011, 0.195);
    // Bearing ladders keep the exposed cams and mains supported in cutaway.
    for (const s of [-1, 1]) {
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
    for (const s of [-1, 1]) {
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
      block(steel, [-0.877, 0.425, s * 0.13], 0.313, 0.013, 0.012);
      for (let j = 0; j < 8; j++) pin([-0.999 + 0.037 * j, 0.425, s * 0.135], [0, 0, s], 0.004);
    }
    finish("engine", true);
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
    joint((a) => [0, crankY, 0, a]);
    gear(42, -1.113, 0.014, 0.0026, 0.023);
    drum(cast, [-1.114, 0, 0], X, 0.015, 0.031, 0.02);
    joint((a) => [0, crankY, -0.078, (a * -42) / 18]);
    gear(18, -1.113, 0.014, 0.0026, 0.012, bright, pi / 18);
    joint((a) => [0, crankY, -0.1222, (a * 42) / 16 + pi / 16]);
    gear(16, -1.113, 0.014, 0.0026, 0.011, bronze);
    drum(steel, [-1.118, 0, 0], X, 0.193, 0.012);
    drum(copper, [-1.087, 0, 0], X, 0.142, 0.036, 0.011);
    for (let i = 0; i < 12; i++) {
      const a = (i * tau) / 12;
      block(bright, [-1.016, 0.036 * Math.cos(a), 0.036 * Math.sin(a)], 0.134, 0.003, 0.008, a);
    }
    ride = 0;
    for (const x of [-1.09, -0.944]) drum(cast, [x, crankY, -0.1222], X, 0.009, 0.057, 0.013, 36);
    drum(steel, [-1.118, crankY, -0.078], X, 0.036, 0.009);
    drum(bright, [-1.119, crankY, 0], X, 0.044, 0.018);
    for (const z of [0, -0.078, -0.1222]) drum(cast, [-1.097, crankY, z], X, 0.009, 0.019, 0.01);
    block(cast, [-1.092, crankY, -0.06], 0.01, 0.024, 0.157);
    for (const s of [-1, 1]) {
      block(steel, [-1.192, 0.047, -0.122 + s * 0.032], 0.213, 0.017, 0.013);
      pin([-1.114, 0.056, -0.122 + s * 0.032], Y);
    }
    for (let i = 0; i < 12; i++) {
      const a = (i * tau) / 12;
      for (const x of [-1.081, -0.956])
        drum(copper, [x, crankY + 0.046 * Math.cos(a), -0.1222 + 0.046 * Math.sin(a)], X, 0.012, 0.009, 0, 10);
    }
    finish("battery");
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
    // Split high-voltage pack and power electronics below the survival cell.
    block(black, [-1.681, 0.046, 0], 0.466, 0.042, 0.39);
    for (const s of [-1, 1]) {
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
      for (let i = 0; i < 5; i++) pin([-1.432 + i * 0.035, 0.22, s * 0.161], Y, 0.004);
      drum(bright, [-1.321, 0.156, s * 0.176], [0, 0, s], 0.031, 0.014, 0.009, 18);
      drum(black, [-1.321, 0.156, s * 0.201], [0, 0, s], 0.009, 0.016, 0.009, 12);
    }
    for (const s of [-1, 1]) {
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
    block(weave, [-1.711, 0.187, 0], 0.412, 0.016, 0.39);
    for (const s of [-1, 1]) block(hv, [-1.711, 0.196, s * 0.144], 0.393, 0.003, 0.009);
    finish("battery", true);
    // One input shaft. All eight output gears freewheel until selected.
    joint((a) => [0, crankY, 0, a]);
    drum(steel, [-0.703, 0, 0], X, 0.591, 0.014, 0, 32);
    for (let i = 0; i < 9; i++) drum(i % 2 ? black : bright, [-0.665 + i * 0.005, 0, 0], X, 0.004, 0.06, 0.013, 36);
    for (let i = 0; i < 6; i++) {
      const t = (tau * i) / 6;
      drum(cast, [-0.674, 0.049 * Math.cos(t), 0.049 * Math.sin(t)], X, 0.062, 0.005, 0, 8);
    }
    for (let i = 0; i < 8; i++) gear(inputTeeth[i]!, -0.567 + 0.048 * i, 0.023, 0.0035, 0.018);
    for (let i = 0; i < 8; i++) {
      const n = 60 - inputTeeth[i]!;
      joint((a) => [0, 0.195, 0, pi + pi / n - a * driveRatio(i + 1)]);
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
    ride = 0;
    const forks = Array.from({ length: 4 }, (_, j) => motion.push((_, __, g) => [selector(j, g), 0, 0, 0]) - 1);
    for (const s of [-1, 1]) {
      drum(cast, [-0.055, 0.318, s * 0.069], [0, 0, s], 0.027, 0.047, 0.026);
      tube(steel, [-0.055, 0.318, 0.095 * s], [-0.163, 0.427, s * 0.097], 0.013);
      tube(steel, [-0.055, 0.318, 0.095 * s], [0.134, 0.301, s * 0.097], 0.013);
      block(cast, [-0.299, 0.153, 0.092 * s], 0.49, 0.017, 0.02);
      for (let j = 0; j < 4; j++) {
        const x = -0.532 + j * 0.096;
        ride = forks[j]!;
        tube(steel, [x, 0.195, 0.026 * s], [x, 0.152, 0.09 * s], 0.006);
        pin([x, 0.152, 0.103 * s], [0, 0, s]);
        drum(cast, [x - 0.006, 0.153, 0.092 * s], X, 0.012, 0.014, 0.008);
        ride = 0;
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
    // Outboard primaries feed the hot scroll, with a short common turbo shaft.
    for (const s of [-1, 1]) {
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
    ride = 0;
    finish("exhaust");
    // Fuel bladder behind the seat, cooling stacks and insulated return lines.
    block(weave, [-1.321, 0.435, 0], 0.351, 0.404, 0.52);
    // Lower saddle behind the seat above the energy store.
    block(weave, [-1.616, 0.277, 0], 0.24, 0.145, 0.484);
    for (const s of [-1, 1]) {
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
          [-1.355, 0.181, s * 0.361],
          [-1.39, 0.205, s * 0.376],
        ],
        0.011,
      );
      drum(bright, [-1.39, 0.193, s * 0.376], Y, 0.026, 0.016, 0.01);
      block(black, [-1.411, 0.304, s * 0.426], 0.362, 0.217, 0.083, s * 0.47);
      for (let j = 0; j < 42; j++) {
        const x = -1.58 + 0.0082 * j;
        tube(steel, [x, 0.203, s * 0.418], [x, 0.393, s * 0.515], 0.0025, 0.0025, 6);
      }
      for (const t of [-1, 1]) {
        const p: V = [-1.41, 0.304 + t * 0.098, s * (0.426 + t * 0.049)];
        block(cast, p, 0.387, 0.026, 0.103, s * 0.47);
        const h = 0.262 + t * 0.061;
        hose(
          black,
          [
            [-1.221, p[1], p[2]],
            [-1.151, p[1], s * 0.358],
            [-1.1, h, s * 0.236],
            [-1.039, h, s * 0.155],
          ],
          0.017,
        );
        drum(bright, [-1.236, p[1], p[2]], X, 0.024, 0.022, 0.015);
      }
    }
    hose(
      black,
      [
        [-0.61, 0.405, 0],
        [-0.663, 0.49, 0],
        [-0.762, 0.562, 0],
        [-1.083, 0.651, 0],
        [-1.381, 0.741, 0],
      ],
      0.05,
    );
    drum(weave, [-1.425, 0.741, 0], X, 0.061, 0.069, 0.046, 48);
    drum(cast, [-1.429, 0.741, 0], X, 0.008, 0.066, 0.047, 48);
    for (const s of [-1, 1]) {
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
  return { vertices, indices, chassis, bargeboard, flaps, linkages, panels, powerUnit, axleParts, suspension };
}

// A fixed-axis rotation is affine in sin(theta) and cos(theta). Three
// poses span that basis for the blades. The stays change length and
// orientation independently, so rebuild them from their actual pins.
export function wingBuffer() {
  function pose(opening: number) {
    const part = geometry();
    const { rearStart, links } = part.flaps(opening, opening);
    return { rearStart, links, vertices: new Float32Array(part.vertices), indices: new Uint32Array(part.indices) };
  }
  const low = pose(0),
    mid = pose(50),
    high = pose(100);
  const vertices = low.vertices.slice();
  const stays = geometry();
  let previousFront = 0,
    previousRear = 0;
  function rotate(start: number, end: number, opening: number, half: number) {
    const delta = (opening / 50 - 1) * half;
    const even = (1 - Math.cos(delta)) / (1 - Math.cos(half));
    const odd = Math.sin(delta) / Math.sin(half);
    const a = (even - odd) * 0.5,
      b = 1 - even,
      c = (even + odd) * 0.5;
    for (let p = start; p < end; p += stride) {
      for (let k = p; k < p + 6; k++) vertices[k] = a * low.vertices[k]! + b * mid.vertices[k]! + c * high.vertices[k]!;
    }
  }
  return {
    vertices,
    indices: low.indices,
    update(front: number, rear: number) {
      if (previousFront !== front) rotate(0, low.rearStart, front, pi / 20);
      if (previousRear !== rear) rotate(low.rearStart, low.links, rear, rearRotation(50));
      stays.vertices.length = stays.indices.length = 0;
      stays.linkages(rear, front);
      vertices.set(stays.vertices, low.links);
      previousFront = front;
      previousRear = rear;
    },
  };
}

// Particle paths over and under the sidepod, traced through the solved 3D
// flow. Each passes through a seed spread across the crown, around the
// shoulder or along the undercut. Stations hold x, height above the reference
// plane, z and velocity over inlet speed.
type PodPath = { points: number[]; upper: boolean };
function* tracePod(air: Uint32Array, count: number): Generator<void, PodPath[]> {
  const lift = fieldRide / 1000;
  const v: V = [0, 0, 0];
  const open = (x: number, y: number, z: number) => z > 0 && isAir(air, x, y + lift, z);
  function trace([x, y, z]: V, step: number) {
    const points: number[] = [];
    for (let i = 0; i < 260 && open(x, y, z); i++) {
      sampleCarField(air, x, y + lift, z, v);
      const speed = Math.hypot(...v);
      if (speed < 0.12) break;
      points.push(x, y, z, speed);
      if (step > 0 ? x >= 0.75 : x <= -2.95) break;
      const half = step / speed / 2;
      sampleCarField(air, x + half * v[0], y + lift + half * v[1], z + half * v[2], v);
      const k = step / Math.hypot(...v);
      x += k * v[0];
      y += k * v[1];
      z += k * v[2];
    }
    return points;
  }
  const paths: PodPath[] = [];
  function add(seed: V, upper: boolean) {
    const back = trace(seed, -0.024),
      ahead = trace(seed, 0.024);
    if (ahead.length < 4 * 40 || back.length < 4 * 20) return;
    const points: number[] = [];
    for (let k = back.length - 4; k > 0; k -= 4) points.push(...back.slice(k, k + 4));
    paths.push({ points: points.concat(ahead), upper });
  }
  const over = Math.ceil(count * 0.7),
    under = Math.ceil(count / 4);
  for (let i = 0; i < over; i++) {
    yield;
    const f = (i + 0.5) / over;
    const u = mix(0.27, 0.36, (i * 0.618034) % 1);
    // Even steps from the outboard shoulder, across the scoop, to the engine cover.
    const across = mix(0.05, 0.41, f ** 0.7);
    const a = podSurface(u, across, 1),
      b = podSurface(u, across + 0.004, 1);
    const n = Math.hypot(b[1] - a[1], b[2] - a[2]);
    // Step off the skin to the nearest open air, then alternate two layers.
    let gap = 0.01;
    const at = (d: number): V => [a[0], a[1] - (d * (b[2] - a[2])) / n, a[2] + (d * (b[1] - a[1])) / n];
    while (gap < 0.08 && !open(...at(gap))) gap += 0.004;
    add(at(gap + 0.006 + 0.022 * (i % 2)), true);
  }
  for (let i = 0; i < under; i++) {
    yield;
    const f = (i + 0.5) / under;
    add([-1.3, mix(0.1, 0.21, (i * 0.618034 + 0.3) % 1), mix(0.42, 0.62, f)], false);
  }
  return paths;
}
const podPaths = new WeakMap<Uint32Array, { count: number; paths: PodPath[] }>();

// The GPU evaluates one tracer per cell of convective distance. Wrapping at
// a whole number of noise periods keeps motion continuous on long runs.
// Cross-plane velocities normalized by free-stream speed. The two finite-core
// vortices diffuse downstream, while the momentum deficit recovers more slowly.
export function tyreWake(distance: number, height: number, lateral: number, tyre: Tyre = rearTyre) {
  const d = Math.max(0, distance - tyre.radius);
  const spread = tyre.width * 0.52 + 0.093 * d;
  const decay = 1 / (1 + 0.78 * d);
  const deficit =
    0.56 * decay * bell(lateral / spread) * bell((height - 0.72 * tyre.radius) / (tyre.radius + 0.06 * d));
  const core = 0.051 + 0.039 * d;
  const center = 0.145 + 0.053 * d;
  const dy = height - center,
    imageY = height + center;
  let vertical = 0,
    transverse = 0,
    suction = 0;
  for (let sign = -1; sign <= 1; sign += 2) {
    const dz = lateral - sign * spread * 0.56;
    const kernel = (core * core) / (core * core + dy * dy + dz * dz);
    const strength = sign * 0.53 * core * decay;
    const spin = strength / (core * core + dy * dy + dz * dz);
    const image = strength / (core * core + imageY * imageY + dz * dz);
    vertical += (spin - image) * dz;
    transverse -= spin * dy - image * imageY;
    suction += kernel;
  }
  return {
    axial: 1 - deficit,
    vertical,
    transverse,
    cp: -0.32 * deficit - 0.49 * decay * suction,
  };
}
const wakeScales = [
  0.012077878779313695, 0.001921378721402386, 0.0026823444159950797, 0.005391017658503976, 0.0005824378156286525,
  0.00010182930699248952, 0.00010494450767209211, 0.0005468942048981434, 0.00000121215666372945, 1.5283223446898574e-7,
  2.2696404475865403e-7, 7.800229891078679e-7, 0.00009924751215093717, 0.00006339668230278285, 0.000042215018995164885,
  0.00006358348947810376,
];
const wakeMotion =
  "gICAfICAgHyAgYB8gIF/e4CBfXqAgXt6gIF4eoCBdnqAgHZ7f4B3fH6AeX19gHp/f4OAfX+EgH1/hH58gIR7fICEdnuBhHB7goRpeoKCZnqBgGd6fn9rfHt/b315gHJ/fYuBf32MgX5+i39+gIp8fYGIdnyDiG57hYVkeoWBX3mEfWB6gHxlfHx9aX13f25/fJSCf3yUhH9+koR9gI6BfIGKfHqEiXJ5h4RoeYl9YXmHd196hHdie356Zn14fmp/fJmDf32Yh35/lol9gZGIfIKKgniFh3Z3ioBteI13ZniMcGJ5iHFie4F2ZH16fGh/fpqEfn+Zi36Bl458gpKOe4OJh3eHgnp1j3lyd5JvbHeSamZ5jWxke4VzZH19emZ/gJeEfoGXjH2ClZF7g5GReoOHinWKfXt0lHF2dplocXeXZWt5kWhlfIhwY31+eGR/go+EfIOOi3uEjZB5hImSd4SBi3ONdXpxmml5dp5idXeaYm16kmdmfIhuYn5/dmN/hoKDeoiCiHmKgIx4i3yPdop0inGTaX9ynmJ8dp9fdniZYG17kGZmfIdtYn5/dWJ/iniBeox4hHmPd4d4knOLdpVsinaZY4V1nF9+eJpedXqUYGx8jGVlfYRsYn59c2J/inGBeoxxgnqPb4V5kmyGeZVnhniWYYN5ll57epJec3uNYWt9hmZlfoBsY397c2OAhmyBe4drgnuKaoR7jGeEe45kgnuOYH57jV94fIpgcH2GY2p+gWhlf31uZH96dGWAfoJ/eX6CfXl+gnt6f4J4en+BdXuAgXN8gIByfICAcn1/gHR+foB2fn2AeH98gHqAe4x9e3uMd3t9jHB7foppe4CIYnuChF18g4FafIJ/XH2BfWF9fn1nfnp9bH94fnCAeJl8fHqZdHx8l2t8f5NjfIOOWnuGh1N8iH9QfIh5UnyFd1h9gHdffnt5Zn92fGuAeKR9fXqidn19nm98gZhne4aQX3uKhVh6jXpTe41yU3uKbld8hXBdfn50Y393eWiAeal/fXumfHx/oXl7g5h0eoiNbXmOgGV5knNeepNpW3qQZlt8imhdfYJvYX96dmaAfKiCfH6lhHyBnoV6hpSCeYuGe3iReHJ4l2tpeZlhY3qXXmB7kGJffYZrYX98c2SAgKCEe4Kdi3qFlo95iYyOeI5+hniVb3t3nWJxeKBaanmcWWV7lF5hfYlnYH5+cGJ/hpKFeoeQjnqKipR5jYCUd5JyjHeaZYB3oVp2eKRVb3mfVmh7llxifYplYH5/bmF/i4KEeY2AjHmPe5J4knKTd5dnjXeeXIJ3pFR5eKRScXqeVWl7k1xjfYhkX35+bWB/jnSDeZByiHmTbo14lmeOd5tfinifVoJ4oVJ5eZ9ScXqYVWl8jlxifoVkX398bGCAjWqCeo5phXmRZYd5lWGIeZhbhnmaVYB5mlJ4epZTb3yPV2h9iF1ifoBlYH96bWCAh2WBe4ljg3uLYYR7jl2Ee5BagXuRVnx7j1V1fIxWbn2HWmd+gWBif3xnYH93bmGAfIJ+fXyCe319gnd+foJzfn6BcH9/gG+AgIBvgIB/cYF/f3OBfn92gX1/eIJ8f3qCd4x7f3iMcH96i2Z/fYldf3+FVn+CgVKAg35TgIN7WICBel+BfnpmgXp7bIF3fXGBd5p4gHmYaX98lVt/gJBQf4SJR3+IgER/inhGgIlzTICGcVWAgXJegHt1ZoF2eGyBeaV4gHuiaX9/nVt/hZRQfoqISX6Pe0Z+kW9HfpFoTH+NZlSAhmhcgH5tY4B3c2mBfKp6f3+mb36DnWR9iZFcfY+BVnyVclN8mGVSfZhdVH6UW1h/jF9dgINnYoB5bmeBgKd+foOieX2HmHR8jYlue5R4aXubZ2R7n1pgfJ9TXn2bU11+kllff4diYYB8a2WAhZyBfIiXg3yMjIN7kn2AeplsenqgXXJ6pVFre6ZMZnyhTWJ9l1Rgf4peYIB+aGOAi4yDe42HiXuRfox6l3CLeZ1hhHmkVHt5qUtyeqlIanujS2V9mFJhfotcX39/ZmGAkHqEepJ3i3qWb495m2SOeaFYiHmnTX95qkd1eqlGbXuhSmZ9llJhfolbXn9+ZV+AkmyDepRpiXqYY4x5nFuMeaFSh3mlSn96pkZ2e6NHbXybS2V9kFNgfoVcXX97ZV6Aj2KCe5FfhXqUW4d6mFWHepxPg3qeSn17nUh0fJhJbH2RTmR+iFVff39dXX94Zl6AiF2BfIlbg3yMWIR8j1SCfJFQf3ySTXl8kExyfYxOan6HU2N+gFlff3phXYB0aF6Ae4F+hHuBeoR8gXaEfYFyhH6Ab4R/gG6EgH9vhYB/cYV/f3SFfn93hH1/eoR8f3yDd4h6hXiIboR6h2KEfYVZhICCUoSDflCEhHtThIN5WISCeGCEf3hohHt6b4N4e3SDeJN3hXuSZYV+j1WFg4pJhIeDQYSLej+EjHNEhItuTISIbVaDg25gg3xxaIN2dG+CfZ12hYCaYoSElFGEiotFg49/P4OUcj6DlWdDg5RhS4OPX1WDiGJeg4BnZoJ3bWyCg6J3hIaeZoOLlFiCkYdOgpd3SoGcZ0mBnlpNgZxTUoGXU1mCjldfgoRfZYJ5Z2qCiaB6gouZb4GQjmaAln1ggJ1rW3+jWlp/pk5agKRIW4CeSV6BlFBhgYhZZIF8YmiBjpV+gJGOeoCVgXZ/nHFyfqNfbX6pT2l+rERlfqtBY3+kQ2KAmEtigYtVY4F+X2WBk4SBf5Z+g36ac4J9oGOAfadUenytRnR9sD5tfa49aH6mQWR/mkligIxUYYB+XmKBl3OCfpluh32dZIh9o1iGfKlLgXyuQXl8sDxxfaw8aX6kQWR/l0lgf4lTX4B9XmCAlmSCfZlhhn2cWYh8oVCHfKZHgXyqQHp8qj1xfaU+aX6cQ2N/kUtef4RVXYB5Xl6AkVuCfZNYhH2XU4V9m02DfZ5Hf32gQnh9n0BwfppCaH6SR2F/iE5df35XW4B1YFyAiFeBfolVgn6MUoJ+j05/fpJKe36TR3V+kUZtfoxIZn+GTV9/flRbgHdbWYBxY1uAe4F+inyBeop9gXaKfoBziX+AcYmAf3CJgH9xiYB/c4mAf3aIf396h35/fIZ9f36FeIR6i3qEbop8hGSKf4JbioJ/VYmEfFSJhXlXiYV3XYiDd2WHgHdth314dIZ5enmFfYt3i3+KZYuCiFWKhoRKiYt+Q4mOdkOIj3BIiI5rUYeKaluHhWtlhn9uboV4cXSEhJJ1ioeQYIqLi0+JkINDiZV4PoiYbT+HmWNFh5ddT4aSW1mGi15jhYJia4R5aHGDjJd1iY+TYomTilKImH5Ih55vRYaiYUaGo1VMhaBOVIWaTl2FkFJlhIZZa4R7YHCDlJV4h5aPaYeahF2GoHVWhaVjU4SqU1SEq0hXhKhCXIShQ2GElklmg4lSaoN8W22CmYx7hZyFcoWgeWuEpmhmg6tXY4KwSGKCsT1igq46Y4KmPWSDmkRmg4tOaIJ+WGqCnX5+g593e4Oka3iCqVx0gq9McIG0P2yBtThpgbE2ZoGoOmWCmkNkgotNZYJ9V2aBnm6AgqFogIKlXn+BqlF8ga9FeICzO3KAszZsgK42Z4GlO2SBl0NhgYlNYYF7V2KBnGGBgZ5cgoGhVYKBpkt/gKtCeoCtO3OArDhsgKc5ZoCdPmGBkEZegYNPXYF3WV6AlFiBgZZVgYGZUIGBnUl+gKBCeYCiPnKAoDxrgJo+ZICRQ16Ah0pbgHxTWoByXFuAh1WAgYlTgIGMUH6Bj0t7gZJHdoGSRG+BkENogItFYYCESluAfFFYgHRYV4BtYFmAfYB+kH2Ae5B+gHiPf4B1j4CAdI6Bf3OOgX90jYF/d42BfnqMgH59in9/f4l+f4GHfIF7kH2BcZB/gWiPgoBhj4V+XI6He1yOiHlfjYd3ZYyGdmyLg3Z0iYB3eoh8eX6HgoN4kISDaJCHglqPi39Qj456S46RdEuNkm5QjJFqWYuNaWOKiGltiYJsdYd8b3uGjId2kI6GYo+Sg1KPln1Ijpp0Q42ca0WMnWJMi5pcVoqVWmGJjltriIVfc4Z8ZXmFl4p1j5iHYY6cgVKNoHhIjKRsRYunX0mKp1RQiqNNWomdTGOIk09sh4hVcoZ9XHeFn4l3jaGEZYykfFiLqG9QiqxgT4mvUlKJr0dYiKtBX4ijQWeHl0ZthopNcYV9VnWEpoN5i6d9bIqqc2KJr2RciLNVW4i1R1yHtT1gh7A5ZIanO2iGmkFshYxJb4R9UnGDqHh8iapydIitZ22Islloh7ZLZoa4P2WGtzdlhbI1ZoWoOGiFmkBphItJaoN8UmyCp2x+h6lmeYesXXWGsVBxhrREboW2O2qFtTZohK81ZoSkOmWElkFkg4dKZYJ5U2eComF/hqNcfIanVXmFqkt2ha5CcYSvO2yErThohKY5ZIOcPmGDj0VfgoFNX4J0VmGBl1p/hphXfYWbUXqFn0p2hKJDcYSiP2uEoD1lg5k/YIOQQ1yChEpagnlSWoFuWlyAiFh/hYlWfYWMUnmFj011hJFIb4SRRWmDj0Vig4lGXIKCS1iCeVFVgXBYVYFoX1iAf39/ln+AfZaAgHuVgYB5lIF/eJSCf3iTg395koN/e5GCfn2Pgn6AjoF/goyAf4OKgX58loJ+dZaDfm+Vhn5plIh9ZpOJe2aSinlpkYp3b5CJdnaPhnZ8jYN3gouAeIWJiXx6lop9bZaNfWOVj3tblJJ4V5OUdFiSlW9dkZNrZY+QaW+OjGp4jIZsf4qAboOJlX13lZZ8Z5WYe1qUm3hRk55yTpKga1GRoGRYkJ1eYo6YW2yNkVx2i4lffYqAY4GIoX12lKJ8ZJSkeVaTp3NOkqlrTJGqYVCQqVdYj6ZRY42fTm2MlVB2iotUfImAWoCHq3x2k6x6ZJKudFeRsGxQkLJhT4+zVlSOsUxcjaxGZoykRG+LmEd2iYxNe4h/VH6Gsnl4kbJ1aJC0bl2PtmNXjrhXVo25TFqMtkNgjLA+aIunPm6JmkJ0iItJd4d9UXqFtHJ5j7VubY+2ZmSOuVtfjbtPXoy7RF+LuD1jirE7aImnPGyImUJvh4lJcoZ6UXSEsWt7jbJmco20XmuMtlRmi7hKZIu4QWOKtTxkia47ZoiiPmiHlERphoVLa4R2U22DqGN9jKpgdoysWXCLrlBrirBIZ4qwQmWJrD5jiKU/YoeaQmKGjEhihX5QZINwV2aCm199i5xceIueV3OKoVBtiaJKaYmiRWSInkNgh5dFXoaNSFyFgU5bhHVVXIJqXF+BiV59iotceIqNWHOJj1NuiZBPaIiQTGKHjUtdhodMWYV/UFaEdVVUg2tbVYFiYVmAgX+AnYF/f52Bf36cgn99m4N/fZqDf32ZhH9+mIR/gJaEf4KUg3+EkoJ/hpCBf4eOhnt+nYZ7epyHfHeciXx0m4t8c5qMe3SYjXl3l414e5WLd4GTiXeHkYd4i4+EeY2NkHZ8nZF3dJySeG6blHlqmpZ3aJmXdWmYl3FulpZudZWTbH2Tj2yFkYptio6Fb42MnXN6nJ50bpufdWWboHRgmqJyXpiibWGXomholp9jcZSbYHuSlGCDkI1iiY6FZYyLqnF4m6txaZqrcl6arHBYma1sWJesZV2Wq15mlKdYcJOgVXqRl1WDj41YiI2DXIuLtXB3mbVwZ5m1bluYtmtVl7ZlVpa0XVyVslVlk6xPcJKkTXqQmU6Bjo1ShoyBV4mJvG93mLxtZ5e8aluXvGVWlrteVpS6VVyTtk5lkq9Jb5ClSHiOmUp+jItPgop9VYSIvm14lr5raZa+Zl+VvmBZlL1YWZO7UF2St0pkkK9HbI+kR3ONlkp5i4dPfIl5Vn6Hump5lbpnbZS6YmOTulxekrpUXJG4Tl+Qs0ljj6pHaI2fSW2LkU1xiYJTdIdzWXaFr2h6k7BlcJOxYGeSsVpikbFUX5CvTl+PqktgjaFLY4yWTWaKiFJpiHpXa4VsXW6Dn2Z7kqBkcpGhYGuRoltkkKJWYI+gUl6NnFBdjJRRXYqJU16IfVhghnBdYoRlYmWCjGd8kI1ldJCOYmyPj15mjpBaYI2OWFyMildZioNYV4h7WlaGcV5XhGZjWYJdaF2Agn+Ap4N/gaaDf4Klg3+CpIR/g6OEf4OhhX+En4V/hp2Ff4ibhH+JmYR/ipaDf4qUinmApop6gaaLe4GljHyCpI18gqKOfIShj3uHn496i52OeY+bjHmTmIp5lpWIepaTlnF/ppZyfaWXdXykl3d8o5h3fKKZd3+gmXWEnphyipyWcZCak3CVl49xmZWKc5qSpGp9paRseKWkb3SkpHJzo6RzdKGjcXigom5+nqBrhpycaI6Zl2eVl5BomZSKa5qRsmZ7pLFocqSwa2yjr25poq5va6CtbHCfqmh5naZkg5ugYYyYmWCUlpBhmJOHZJmQvmV5o71nbaK7aWWiuWthobdrY5+0Z2qesGN0nKpef5miW4mXmFuRlI1dlZGCYJaPxWZ4ocRnaqHCaGCgv2lcn7xnXp64Y2Wcs19wmqxbe5iiWYWVllmNk4lckZB9YJKNx2h4oMVoaaDDaF6fwWdanr5kW5y5YGKas1xrmKpadpafWX+UklqGkYReio53YouKwmt4nsFqap6/aV+dvWdanLpjWpu1YF+Zr11nl6Zbb5SaXHeRjF59jn5hgYtwZoOItm15nbVsbJ20amKcs2hcmrBkW5msYV2Xpl9ilZxfaJKRYG6Pg2NzjHVmd4loa3mFpXB6m6RvbpukbWSao2pemaFnW5eeZVuVmGNeko9jYY+EZWWMeGhpiWxsbIZgb2+DkHJ6mZBxcJmQcGeYkG1glo9rW5WMaVmSh2hZkIBpWo12a1yKbG1fhmFxYoNYdGaAhH+BtYR/hLSEf4azhH+IsoR/irCFf4uuhX+Mq4V/jamGf4+mhX+Po4V/kKCFgI+djneDtI54iLOOeo2yjnuRsY58la+PfZitkH2bq5B8nqiQfKGmj3yjoo58o5+MfaKcmm2Ds5pviLOaco2ymXaSsZl4lq+ZepqtmXmfq5l4o6iXd6ellXeqopJ4q5+PeamcqWSBsqhnhLKna4ixpXGLsKR1kK6jd5WsoXebqp91oqecdKekmHOroZNzrZ6Odaubt15/sbVhfrGzaH+wsG6Br61zha6rdoysqHWUqaRznaafcaSjmHCqoJFxrJyKc6qZwlx9sMFgd7C9Z3WvuW51rrVzeq2xdYKrrHSMqKZyl6WfcKCilm+mno1wqZuEcqiXyl97r8hjca/EaWyuv29rrbp0b6u0dXiprnSDpqZyj6OdcZqgk3ChnIhypJh8dKOUy2V5rsloba7FbWWtwHJjrLt1Z6q0dnCnrXV7pKR0h6Gac5KdjnSZmYF1nZV1eJyRxm15rcRva6zBcmKrvHVfqrd3YaiweGmlqHhzop93f56Td4iah3iPlnp6k5FtfZSNunV5q7l2a6u2eGKpsnpdqK57XqWoe2SioHptn5Z7dpuLe36Xfn2FknF/iI1lgYqJqXx5qah9bKimfWOno35epaB+XaKafmCfk35mnIp+bZd/f3STdIF5jmiDfYldhX+ElIF6ppSBbqWTgWWkkYFfoo6BXJ+KgF2chIBgmHyBZZNygmqPaIRuil6GcoVUh3WAhH+CyoR/h8mEf4zIhH+PxoSAksSFgJTBhYCWvoWAl7qGgJe3hoCXs4aAlq+GgJSsj3eGyY94kciOeZzHjnukxY59q8OOf7DBj4CzvZCAtrqQgLe3kIG2s5CBtK+Pgq+snGuHyJttlseacaLGmXatxZh6tcOYfrvAmIDAvZeBw7qXgcS2loLEspWDwa+ThLurqmCHx6hjlMamaqHGo3KrxKF5tMKff7vAnoLAvZ2DxbmbhMe1mITIsZWFxa2Rh7+pt1iFxrVej8axZ5jFrXGhxKl7qsKmgrK/o4a6vJ+HwLibiMW0l4jHsJKJxauMi7+nwleCxb9dh8W7aI3EtXSUw7B/nMGqh6W+pYuvu6CNuLeajb+yk43DrYyOwqiFkL2kyV1/xMZjf8TBboHDunqFwrSFjb+tjJi8ppCkuZ+Sr7SXkrivjpO9qoWUvaR8lrmfy2d9xMhteMPCd3fCvIF5wLSLgb6tkoy6pZaYtpyXpbGTmK+riJi1pX6atqB0m7OaxnV7wsN5dMK+gXDAuIpxvrGSd7upl4G3oJqOspecmq2MnaWngZ6roHafrZproauUu4J7wLmGcb+1i2y+r5Jsu6iXcLihnHqzmJ6Fro+gkKiEoZqheaKgmm6jo5RjpKKNq417vamQcbymk2u6ophpt5ycbLOVnnOvjqB9qYSihqJ6o4+bcKSVlGWlmI1bppiGmJR7uZeWcbiUmGu2kZtos42daq6Hn26pgKB1o3ihfZxvooSVZqOJjlykjIdUpI2AgICAe4CBgHuAgYB6gIF+eYCBfHiAgXh4gIF0d4CBcneAgXF4foByen2AdHx7gHd+foWAfX+FgHx/hn57gIZ5eoGGcnmChmh4g4Zed4SDWXeCgFt4fn9genl/ZXx2f2p+fJCCgHyRgn9+kH99gI56fIGMcXqEi2R5h4hWd4iBT3aGe1B3gXpWenp8Xnx0fmR+ep6DgHudhn99moZ9gJSCe4KOeniGjWt2i4ZcdY17UXWMck53hnJSeX13WXx1fV9+eqWEf3uki35+oI98gpiNe4OOhHWIiXJzj4BkdJNyWXSSaFN2jGlTeYJyVnx4elx+faaGf36lkH6BoZZ7hJmVeoSMjHSLg3dwlXZsc5tnYnOaX1p2k2JVeYhsVXx7d1l+gKOHfoGiknyDn5p5hZiaeIWKj3GPe3lunmpxcaVcanOiV2B2mV1YeotoVXx+dFZ+g5eGe4SWkHqFk5h3ho6bdIaCkW6TcHhqpl12caxTcHOnU2R3m1paeoxlVHx/cVV/iYSEeYuEjHeOgZJ1j3uWc49vkGucXn9sq1R7cq1PcnWlUWV4mFlae4pjVH1+blR/jnaCd5F2hneVdIt1mW6Qc55kkHKkVohxqU99dKZNcXedUWN6kVhZfIZiVH58bVV/jWuBeJBrhHeUaYd3mWSKdp5cinWgVIV2n056d5tObXmTUmJ7iVlafYFjVn95bVeAiGSBeYpjhHmOYIZ5kVyGeZRXhHmVUn55k1B1eo5RanuIVWF9gl1afnxlWH93blmAfYN/d32De3d+g3h3foN0eH+CcHh/gWx5gIFreoCAa3t/gG18fn9wfnyAc397gHaAeJN8eXmScnl7kWh5fY9eeYCLU3mCh0t6hIJHe4R+SnuBfFB8fXxZfXh8YX90fWeAdKZ6e3albnt6omF6f5xUeoSUR3mJijx5jIA3eox3OnqIc0N7gXNNfXl2V35yemCAdLZ7fXa0cXx7rmZ7gqRbeYiXT3iPiEN4k3g8eJRsO3mQZkF7iGhKfH1uU35zdVuAdb9+fHm6e3t+snV6haRueI2TY3aUgFd2mm1MdpxfR3iZWUd6j11LfINnUX53cViAer2De324h3qCroh4iZ6EdpGKeXWadWp0omFddaZTVHaiT095l1ROfIlgUH57bFV/gLKGeoKtkXmHo5d3jZOVdZV9inSfZ3hzqlVpdK9JX3aqR1d5nk5Se45bUH5+aFN/iJ6IeYqalXiNkJ52k4GedJptk3SlWYBzsUlxdLVBZnauQlx5oEtUe49YUH1/ZVF/j4aHd5KCk3aVe5t1mm6ddKFclHOrS4RztEB2dLQ9anerQV55nEpVfIxWUH5+Y1B/lHGEd5ZujXabaJN1oF6WdKZQkHStRIR0sDx3dq08anijQV56lUpVfIdWUH57YlF/kmKCd5Rgh3eZW4t2nlSNdqNKiXamQoF3pT11eKA+aHqWQ117i0xVfYBXUX93Y1KAilqCeYxYhHiQVIZ4lE+GeJdJg3mYRHt5lkFxepFDZnyJSFx9gVFVfnpbUn9zZVSAeoN9fHqDeHx7g3J9fIJtfX6CaH5/gWZ/f4BmgH9/aYF/f2yCfX9wgnx/dIJ6f3eDc5N4fnWSaH54kFh+e41Lf3+IQH+DgzuAhH08gIR6Q4GBeE2BfXhXgXh6YIJze2iCcqh0gHWmXYB6oUh/gJk2f4eOKn+MgSR/j3Ynf45uMICJaz2AgmxKgXlwVoFxdGCCdbp0gHm1XIB/rEd/h543fo+NK32Weid9mmkofpleMH6TWzt/il5HgH5lUoFzbVuBesJ3f367ZX6FrlZ9jptJe5eEQHufbTp7pFo4e6ROO32eS0F+klFIf4RbUIB2ZliBgL58fYO2dXyKpm17lJBkeZ52XHioXVN4rkpNeq8/SnuoP0l9m0dMf4tTUIB6YFWBh66Ce4qmhHqRloN5mn9+d6VmdXevTml3tz1eeLg1VnqwNlF8oUBPfo9OT399XFOAj5aFeZOPjnmZgJJ3oWyPdqtVhXa1QXd2vTNpd70uXnm0MlZ7oz1QfZBLTn9+WVCAl3yGeJp2kHefapZ3p1qVdrBHjHa4N312vi5vd7ssYnmxMVh7oDxQfY1KTX99WE6AmmaFeJ1hjXeiWJJ3qUyRdrA+ina1M353tyxweLIsY3qnM1h8lz1QfYdKTH95V06AllaDeJhTiHidTYt4o0SKeKg7hXirM3t5qi9veqMwYnuZNld9jEBQfn9MTH90WU6Ai0+Ceo1MhHqRSIV6lUKEepk8f3qaN3Z7mDVre5I3YHyKPVZ+gEZPf3dRTX9vXU6AeIJ9hnmCdoZ6gnCGfIFrhn2BZ4Z/gGWHgH9mh4B/aYd/fm6Hfn5yh3x/doZ6f3mFco12h3SNZId3i1KHfIhEh4CDO4eEfjeHhXk7h4V2Q4eCdU+GfnZahnl3ZIVzeWyFdJ9yiHicVoh9mD6HhI8rh4qFIIaQeR2Gkm4jhpFnL4aMZT6FhGdNhXprWoRyb2SEfK9wiH+qUoeGoTiGj5IlhZeAG4SdbRqEoF4hhJ5VLYSXUjuEjFZJhH9dVYRzZV+DhLhyhoiwWIWPoUKEmYwzg6J0K4KpXSqBrUsugqpBNoKiQECDlUZLg4ZRVIN2XFyDjLR3g5CqZoOYmFiBoX9NgKtkRn+0S0J/uDlCf7YxRICtMkiBnjtNgoxIU4J6VVmClKR9gZiad4Cfh3B/qW1pfbNSYX28O1l9wStTfr8mUH+1KU6ApDRPgZBCUYF9UFWCm4yBfp+Cg36mcYJ8r1p9e7lCdXvCLmp7xyJgfMQgWH24JVJ/pjBPgJE/T4B9TlKBoXKEfaRqiXyqXIt7s0mIerw2f3rDJ3J7xh5mfMEeW320JVN+ojBOf44+TIB7TU6AoVyDfKRWiXuqS4t7sT2IergvgHq9JHR7vR9nfLYgXH2pJ1N+mDNMf4ZASoB2TkyAmU2CfJxJhnyhQYd7pziEe6wufXuvJ3J8rSRmfKYmW32aLVF+izdKf31ESIBwUEqAi0eBfY5Egn2SP4J9ljh+fZoyeH2bLW59mCxjfpIuWH6INU9/fj9Jf3NKRoBqVUmAeYF9j3qBd497gXGPfYFsjn6AaY6Af2iOgH9pjoB+bY2AfnGMfn51i31+eYp7f3yIdId3kHaHZJB6hlSPfoNHj4N/Po6Gez2OiHdBjYd0SoyEc1aLgHRhint1a4l1d3OHepNxkX2RVpCDjT6PiYYsj499Io6UciKNlmkpjJRjNouOYUWKh2NUiX1nYYh0a2uGhp9vkImbT4+QkzSOl4YijZ52GoykZRuLpVcjiqJPMYqaTUGJj1BQiIJXXYd1XmaGkqdwjpagUo2ckjqMpH8qi6xpI4myVCWJtEMtiLA6OIimOUWHmD9Rh4hJW4Z4U2OFnKR0i6CbXYqniUqJr3I+iLhYOIa+QTiGwDE8hrspQ4awKkuGoDJThY0+WoV7S2CEpZd5iKiNa4eveV+GuGFWhcFHUITHME2DySJMhMQdTYS4IU+EpitThJE4V4R8RluDq4J9ha54eIW1ZXKDvU5rgsY3ZILMJF2BzhlXgsgXU4K6HVGDpyhRg5E2UoJ8RFaCrWqAg7BhgIO2Un2Cvj94gcYsb4DLHmaAyxZdgcQWVYG2HVCBoilOgo03ToJ5RVGBqVaBgqxPgoGyRIGBuDV8gL8nc4DCHWmAwRhegLkaVYCqIU6BmCxKgYQ5SYFzR0yBnUmBgaBEgYGlPH+BqzJ6gLAocoCyIWeArx5cgKYhUoCZKEuAijJGgXo+RYBrS0eAjESAgo5Bf4GSO3yBlzR2gZouboGbKWSAmChZgJErT4CGMUeAejtCgG5GQYBkUUSAe4B9mHyAeJh9gHOXfoBvl4B/bZaBf22Vgn5ulIJ+cpOBfnaSgH56kH5+fo19foCLeoJ4mXuCaJh/gVqYg39Pl4Z9SZaJeUiVi3VNk4pzVpKHcmGQg3Nsjn50dYx5dnuKg4dzmYaGWpiKhEWXkH82lpV3LpWYby+Ummc2kpdiQ5GSYFKPimFgjYFkbIt4aXWJko9wmJWMUpiahjmWoHwplaZvIpSqYSWSqlUukaZNPY+eS02Ok05cjIZTaIp5WnCIoZNwlqSOUZWphDmUsHUqk7ZiJZG5UCmQuUIzj7Q5QI6qOE+Mmzxbi4tEZol6Tm2HrpJyk7GKV5O2fEORvWg3kMNTM47GPjWNxi89jL8oSIyzKFKLoi9ciY85Y4h7RWmGt4h2kLp/Yo+/blOOxllJjcxCRIzQLkWLzyFIisccTom5H1SJpihaiJE0X4Z8QGSFvHd5jb9ubY3EXmKLyklaitA0VYnUI1GI0hlQiMoWUYi7G1OHpiVWhpAyWYV6P12Eu2R8i71cdYrDTm6JyTxniM4rYIfRHVmHzxZUhsUWUYa1HFCFoSdQhYo0UoR1QFWDslR+ibVNeYi6QnSIwDRth8QnZYbGHVyGwxlVhbkbT4WpIUuElixJhIE4SoNuRE6Co0l+iKVEeoiqPHWHrjJuhrIpZYazIlyFryBShaUiS4SXKUWDhjJDg3U+Q4JlSUeBjUZ+h49DeYeTPXOHlzZshpowY4WaK1mFlipPhI4tRoSDMz+DdTw8gmhGPYFcUEGAfn9+on5/e6F/f3eggH90n4J/c56Df3Odg351m4N+eJmDfnyXgn6AlYB+g5J/foSPgX16oYJ9bqGFfWSgiHxcn4t7WJ6NeFicjnVdmo1zZpiLcnCWh3N5k4N0gZF+doaOjX12oY99YqGSe1Ggl3lGnpp0QZ2dbUKbnmdKmZtiVpeWYWSVj2FxkoZke49+aIKNn35yoaF9WaCkekWfqXQ4na1rM5yvYDearlZBmKpQT5aiTV6Ul09skYtTd45+WX6MsH9xn7J9VZ62dkCdumwzm71fMJm/UTWYvUVAlrc9T5SsO16Snj5rkI5EdI1+THuLv35ynMF5V5vEb0OayGI3mctRNZfMQTqVyTVFlMEuUpK0LV6QozJpjpA6cYx9RHaJyXh0mctxXZjOZUyX0lVCltVEP5TVNEKT0ShKksgjVJC5JV2OpitljJA1a4p7P3CIzW12ls9mZZXSWVeU1UlNk9g4SZLZKkqQ1CFOj8oeU465IlmMpCpfio00Y4h3P2eGyWB5lMtabJPOTmCS0j9XkdUwUpDUJU+Pzx9PjcQeUIyzI1OKnSxWiYc3WYdxQl6FvVV7kb9PcJHCRmaQxjpej8guVo7IJlGNwiJNjLcjS4qmKUuJkjJMh3w8T4VoR1SDqU58kKtKco+uQmmPsjlgjrQxWI2zK1CLrSlKiqMrRYmTMUOHgjlDhW9DRYNeTUqBkEx8j5JJc46VRGqNmD5gjZo4V4yZNE2KlDNFiYo2P4d+OzuGcEM5hGFLPIJUVEGAgX9/rIF/fayCf3yrg397qYR/eqiEf3umhX59pIV+gKGEfoOehH6Gm4J+iZiBfoqUiHl9rIl6dquLenCqjXpsqY95a6eReGylknZyo5F0eaCPc4KdjHSKmoh1kJeDdpKTl3N5q5h0bauadGKqnXRbqKBxWaahbV2koWlkop9lb5+aZHuclGSGmYxmjpaEaZKSq292qqxvZKqub1apsG1Np7JpTKWzYlCjsVtboa1VaJ6lU3abm1OCmJBXi5SEXI+Rv210qb9sXqjBak2nwmZEpcNfQ6PCVkqhv01Wn7hGZJ2uRHOaoEV/lpFKh5OCUIyQz2tzptBpW6bQZUql0V5Bo9FUQKHPSUifykBUncE6Y5u0OHCYozt8lZFBg5F+SYeO2mdzpNpkXaPbXkui21VCodpKQp/YP0id0TZTm8YyYJm3MmyWozZ2k44+fI96RoCM3WN1od1fYKHeV1Cf3k1Hnt1CRZzaOEmb0zFRmcYuW5a1MWWUoDZtkIo/co10R3aK1112n9hZZJ7YUVad2UdNnNg9SZrVNUqYzTBOlsAwVZSuM1uRmDphjoJDZotsTGuHyFh4nMlUaJzKTVuby0VRmcs9TJjHNkmWvzNKlLI1TZGhOVCPjEBVi3ZJWYhiUV6FsVZ5mrJTa5q0TV+ZtUZUl7VATZayPEeUqjpFkZ48RI+OQUWMfEhIiWlQTIZXWFKClFd5mJVVbZiXUGCXmUxVlZlHTJSXRESSkEQ/j4ZGPIx4SzuJaVE8hlpYQINMX0eAg36Au4R+gbqEf4G5hX+Ct4V/g7WGf4Wyhn+HsIZ+iayGfoyphn6PpYV/kKGEf5Cdj3aAuo93f7mQeH+4kXmAtpN5gbSUeIWylHeLr5R2kauSdpiokHaepI13oqCJeKKcoWt+uaFteriib3e3o3B2taNxeLOkb32xo22FrqFqj6ueaZmnmGqho5JrpZ+LbqabtmJ7uLZkcre2Z2y2tmlqtLVpbLK0ZnOwsmJ9ra5fiaqnXZWmnl2eopRgpJ6KZKWZy1x4tspea7bJYGG1yGJes8ZhYLHDXmmvv1l1rLhUg6iuUpClolOboJRWoZyGW6KY3Fl2tNtbZbTZXFmz11xUsdNaV6/PVmCtyFFuqr5NfaayS4ujok2VnpFRm5qAV52W51l1suZZYrLjWVSx4FhOr9xVUK3WUFmrzktnqMJIdaSySIOgoEuNnIxQk5d5V5WT6lp1sOhZYa/mWFKu41VLrd5RTKvYTVOozklfpcBIbKKvSXmem02CmYVTiJRxWoqQ41x1ruJbYq3gWFOs3VRLqtlQSajSTE6lyEpXorlKYp6nTWyaklJ0lnxZepFnX36M0l52q9FdZKvQWlWpzlZMqMtSSKXET0qiuk5Pn6xQV5uaU1+XhVllknBfa41cZnCIuGF3qbhgZqi4XVent1pNpbRXR6KvVUafpVVInJhXTJeHW1GTdWBWjmJmXIlQbGGEmmV4pppkaKWbYlmkml9OopldRp+UXEKcjFxAmIFeQZNzYkSPY2dIilNsTYVEcVSAhX6C0IV+hc+GfojNhn+Ly4Z/jciHf5DFh3+TwYd/lb2Hf5e5h3+YtId/ma+Gf5eqlHSDzpR1is6Ud5HMlHiXypV5nciWeqPElnqpwZZ5r7yVebS4k3q3s5F7uK6PfLSpqGaDzadoisyma5DLpm+XyaVynselc6bEpHOuwKNytrygcr23nHPCspd1wq2Sd7+ovVmBzLxchcu6YYnKuGePyLZrlsa0baDDsW2qv61stLunbL22oGzCsZhvxKyQc8Cn0lB/ytBUfcrNWn7JyWKCx8VnicXBaZTCu2mgvrRorbqsaLi1oWm/r5ZswaqKcL6k5E18yeFRdcjdWHHH119zxtFlesPLZ4bAw2iVvLlno7itZ7Czn2i4rZBsu6eCcLmh7095x+xTbcfnWWbG4WBmxNllbMHRZ3m+x2iIurpomLWsaaWwm2uuqolvsqN4dLGd8VZ3xe5ZaMXpXl7E42NcwttnYb/RaWy7xmp7t7hri7KnbZislHCipYF1pp9ueqaY6l93w+dhZsPjZVrB3WhVv9VrWLzLbWK4v25vs7Bwfa6ec4mnineToHZ7mJljgJmT2Gl2wdZrZcDTbFi+zm9SvMdwUri+clm0snRjr6N2b6mRenmifn6Cm2qCh5NXh4qMvnJ3vb1zZby7dFi6t3VQuLJ2TrSqd1Gvn3lYqpF8YaOAf2mcboNxlVyHd41Li3uGn3p3uZ96Z7ieelm2nHtQs5h7S6+RfEuqiH5OpHuAVJ1thFqWXYdhj06LZoc/jmyAhn6D74Z+iu6GfpDshn+V6YZ/muaHf57hh4Ch3YiAo9eIgKTRiICly4iAo8WIgaC/lnOI7pZ0mO2VdqbrlXiz6JV7vuWVfMfhln3O3JZ+09eWf9bRlYDWy5SB0sWTg8u/qmOK7KlmnuunarDqpXDA56R1zeSjedjgonzh3KF959agf+vQnoHrypuD5sSXh92+v1OK671Yneq6X67ptmm+5rNxzOSweNngrXzj26l/69WlgfDPoITwyZuH7MKVi+K800mH6dBPlunLWqTnxWay5sBywOO6e87ftIDa2q6E5dSnhuvNn4ntxpaN6r+NkuG440eE6OBOjOfaW5bm0mmh5Mp2r+HCgL3duYbM2LCK2dKmjeLLm5Hnw4+V5buDmtyz7k2A5+pVgubjYYbl2nCP49B9nN/Gh6vbvI681bCTy86jltfGlJrdvoae3LV4o9Wt8Ft95uxieeXlbXnj3Hp/4dKHit3GkJrYuper0aybvMqdn8jBjaPQuHyn0a5srMyl6Wx74+Zyc+Pfe2/h1oZy3syQfNnBmYrTtJ+bzKWkq8SUqLi6g6zAsHGvw6Zhs7+d2X564NaCb9/QiWndyZJq2cCacdS1oX3NqKaMxpmqm7yIrqeyd7KvqGa1s51VubGTwY153L+Qbtq6lWbYtZtk062hac6jpnLGl6t+vomui7R6spaqabWen1m4oZRKuqGJpJd51qOZbdSgnGTRm6BhzJWkY8aNqGm+g6xytXevfKtpsYWgWrSMlUy2kIo/uJKAgICAe4CBgHuAgYB6gIF+eYCBe3iAgXd4gIFzd4CBcHd/gXB4foByenyAdHx6gHZ/foWBfX6GgH1/hn58gIZ4eoGGcHqCh2V5g4Zbd4SEVneBgVh4fIBdeneAY3xzgWh/e5KCgXyTg399kYB+gI95fIKNcHuFjGF5iIlRd4mBSXaGfEt3f3xSend/WXxxgWB/eaCDgXqgiIB9nYh+gJaDe4KPeniHjmh3jIdXdY57S3WLc0h3hXRMeXt7U3xygVp/eamFgHunjn9+o5J9gpqQe4OPhXWJinBzkIBhdJRyU3STaUx2jGxLeYF3T3x1gFV/fKqHgH6pk3+BpZp8hJyZe4WOjnSMg3Zwl3Vpcp1mXXOcX1N2k2VNeYZyTXx5flF/gKeIf4Gmln2Do556hZufeIWKknGQenltoGlvcadbZnOkV1p2mWBQeotuTHx8e05/gpqHe4OZk3qFlpx3ho+fdIeClG6Ub3lpqVt0cK9Sa3OpU113m11ReoxrS31+eEx/iIaFeYuFjneOgpZ0kHuaco9uk2qdXIBrrVF6ca9NbnWmUV54mVtRe4poS319dEx/jnaDd5F1iHaWc490m22Ucp9hk3GmU4lwq0x8c6hMbHaeUV15klpRfIVmTH57ck5/jmmCd5FphneVZop2m2GNdZ9ZjHSiUIV1oUx4dpxNaXmUUlx7iltSfYBmT355cVCAiWGCeItfhXiPXYd4k1mId5ZUhXiWT314lE5yeZBQZnuJVlt8gl5UfnxoUn92cVSAfYR+dn2Ee3d+g3d3foNyeH+Cbnl/gWp6gIFpe3+AaXx+gGx9fYBvfnuAcn95gHWBd5V7eXiVcXl7k2V5fZFZeYCMTXqDh0V6hIJBe4R+RHyAfEx8e3xVfnV9XX9wfmSAc6t5fHWqa3t6pl17f6BOeoWWQHqKizR6jX8veox2MnuHcjx8f3RIfXZ4Un9tfFuAcr17fXW6cH17s2R7gqhXeoqZSnmRiD14lXY0eJVpM3mQZDl7hmhCfXpxTH9veVWAc8d/fXfCe3x+uHZ6hqlueI+VYneXf1N2nWpHd59bQHiaVz96j11DfYFqSX9zdVCAeMWEfHvAiXuCtIt5iqKHdpOLe3Wdc2p0pl1adalPT3ekTEh5mFRGfIhjSH54ck2Af7mIeoKzlXmHp513jpWbdZd9j3SjZHtzrlBodLNEW3atQ1B5n05JfI1eR358bkqAh6KJeYmemneOk6R2lIKldJ1rmXOpVIRytUNxdLk8Y3axP1Z5oUtLe45bR359akiAj4eId5KDl3aXe6J0nGykc6RYmnKvRYhzuDp2dLg3Z3auPVh5nklMfIxYR359aEiAlG+GdpdskHWcZZl0olqcc6lLlnOwPYhztDZ3dbA2Z3elPVh6lklNfIdXSH56ZkmAkl2EdpVbinaaVpB1oE6RdaVEjnWpO4N2qDd1d6I5ZnmYQFh7jEtOfYBYSn93ZkyAi1SCeI1Sh3iRTYp3lkiKd5lChniaPX14mDtxepM+ZHuLRlh9glBQfnpcTX9zZ0+AeYR9fXqEdn17g3B9fINqfn2CZX9/gWOAf4BjgX9/ZoJ+f2qDfH9vg3p/coN5f3aDcZZ3f3OVZH93klJ/e49Df3+JN4CDgzKBhX00gYR5PIKAd0eCenhTgnR6XYNve2WDcK5ygXOrWIB5pkCAgZwsgIiPHoCOgRmAkHQcgI9rJoGIaTWBf2tEgnVwUYJsdVuDc8NygXe9WIB/s0B/iKItfpKOIX6ZeBx+nWUefptZJn+UVjKAiFw/gXplS4JtblWCeMx2gHzFY3+FtVJ9j55EfJqEOXukaTN7qVMxfKhHM32gRTl/kk1AgIJbSYFyaFGCfsh8foK+dX2LrG17lpJkeaJ0W3mtWFF5tEJJerQ3RHusN0J+nEJEf4lTR4F3Y02BhraDfIqsh3uSmYh5nX+Dd6lieHe1R2t3vTRdeL4rUnq1Lkt8pDtHfo9NRoB7XkqBj5qHepORknmagJl3pGmWdrBPjHW8OHt2xClqd8MkXHm5KlB7pjhJfpFJRX99W0eAl3yIeJt1lXeiZ512qlSddbU/k3W+LYN1xCJxd8EhYXm1KVN7ojZJfY5HRX98WUaAm2GGd55ckXekUpl2rESZdbQ0kXW7J4N2vSByeLciYnmqKlR7mTdKfYhHRX94WEaAlk+EeJlLjHefRJF3pjqRd6wwi3evJ394riNxeacmYXubLlR8jTtLfn9KRn90WUiAi0aDeY5Dh3mSPop5lzeJeZswhHmdK3p6mipte5QuYHyLNlR9gUFMfndPSH9vXEqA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5UBHoOUzQp7iJ0Kc2iBGmsweTJe3IVOUnihakIQxX4xrO2SJzlZ3odBRZqDSSFif1T1NndUxRpvSKEKZyiNCl7wjRJSoJ0iRkC5MjXg4UYlhQVaGtFJ4nrVOap64R1yduz5Rm7w1SJm5LkGXsSs9lKQsPJGSMDyOfjc+imhAQoZUSUiDk1J5nJVPbJuXSV+amkNSmZs8SJeZNz6UkzY3kYg3M455OzCLaEIxh1dKNYNIUjyAg36Aw4R+gMKEf4DBhX+Bv4Z/gr2GfoS6h36Gt4d+irSHfo2vhn6Qq4V+kaaDfpGikHZ/wpB3fcGReHzAk3h8vpV4fryWd4K5l3aItpZ0kLKUc5mukXSgqo11pKWIdqWgo2x9waRtdsGlbnK/p29wvqhvcrupbHi5qGmBtaZmjbKhZJitm2SiqZNmp6SLaamfu2N6wLtkbr+8Zma+vWdivL1mZLq8Ymy3ulx4tLVYhrCtVZOsolWep5ZXpaOKW6ee0113vtNfZr7SYFq90mBVu9FdV7jOWGC2yVFus8FLfq+1SI6qpkiZppZLoaGGUKOc5lt0vOZcYLzlXFG641pKueBVTbbcT1e01UhmsMpCd626P4eoqECTo5REmp6ASp2Z81tzuvJaXLnwWEy47lVEtutPRrTlSFCx3EFers48b6q8O36lpj2KoI9CkZt4SJOW9ltzt/VaXLb0Vkq18VFCs+1KQrHnREqu3D5Wq807Zae5O3KioT99nYhEhJhwS4eS7lx0tO1aXbTsVkyy6lBCsedJQK7gQ0Wr1T9Op8U9WaOwP2Sel0RtmX5KdJNlUXiO2l51stpbYLHaV0+v2VFErdZLP6vPRkCoxUNFpLVDTZ+gRlWaiUtclXBSYo9ZWGiJvWB2rr1eY66+WlKsvlRGqrxPP6e2TDykrEo9oJ5LQJuLTkWWdlRLkGBaUYpMYFeFmWN3q5piZaqcXlWpnFpIpptWPqOXUzigj1M1m4JUNJZzVzaRYVw6i09iQIU+Z0iAhn6C24Z+hdqGfojZhn+L1od/jtOHf5HQiH+UzIh/l8eIf5rCiH+bvId/nLaGf5qxlXSD2pZ1itmWdpDXlneW1Zd4ndKYeKTPmXiry5h4s8aXd7nBlXi9u5N5vrWPe7uwq2WD2Ktnidiqao/Wqm2W1KpwntKqcKfOqW+xyqduu8WkbsPAn2/IuplxyrSTc8avxFeB18Nag9bBX4fVv2WN075oldG8aZ/NuGirybRnuMStZsK/pWbJuZtpy7ORbcet3E5+1dpSe9XXWXrU1F9+0tBjhs/LZZLMxWSgyL1ir8OzYLu9p2HEt5lkxrGLaMOq8Ex71O1QcdPpVm3S5F1u0N5hds3YYoPKz2GTxsRgo8G1X7K7pWC7tJNjv62CZ72n/E940vpSadH1WGHQ711fzuhhZsvfYnPI1GKEw8Zglr61YKW3oWKwsIxmtKl3a7Oi/1Z20PxZZM/4XVjO8mFUy+pjWcjgZGXE02R1wMNkhrqwZZazmmigrINspqRscaac9mB1zfRhYczwZFPL62ZNyONoT8XZaFnBzGlnu7tqdrWmbISuj2+OpndzlZ5geJaW4mp1yuFrYcnebFHH2W1JxdNtScHJbk+8vG9ZtqtwZq+Xc3GngHd7n2l7gZdTf4WPxHN1xsRzYcXCdFLDv3RIwLp0RLyydEa2pnVNsJZ3VqmDel+hbn5nmFmCbo9FhXOHoHt2waB6Y8CgelO+nnpHupt5QbaUej+wintCqX19R6Jsf02aWoNUkUiGWog4iWGAhn6E/4Z+i/6GfpH8h3+X+Yd/nPWHf6HwiH+k64h/p+WJgKneiYCq14mAqNCIgKXJmHOJ/Zh0mfyXdan7l3i3+Jd6xPSYe87wmHzX6pl93eSZfuHemH/h15eA3tCVgtbJrmGL/K1koPuraLP5qm7F96lz1POod+Hvp3ns6qZ79OSkfPndoX/51p6C9M+ZherIxlCK+sRVnvrBXbL4vWbD9rpv1PO3deLutHnu6bB8+OOrfv7cpYH/1J6F+s2Xie/F3UWI+dpMl/jVV6f3z2O29clvxvLEeNbtvX3k6LaB8eGug/napIb70pmL+MmPkO3B8EOE9+xLjPfmWJb23maj89Z0svDNfsPrxITU5rqI49+ui+7WoI/zzpKT8cWDmOe8/EuA9vhSgfXxYIX06G+O8t58nO7Thq7px43B4rqS0turld/SmpnmyIid5r53ot60/1p89fthd/T0bXby6np87+CHiOvUkJnlxpet3racv9WloM7MkaTWwX2o2LZqrNKr92168vNzcPHtfGvv5Ihu7NqSeOfNm4fgv6Ga2K6mrM+bqrrEhq3EuHGxx61dtcOh5IF57+GFbO3cjGTr1JVk58uda+G/pHfasamI0aCumMaNsaa7eLWvrmS4s6JQu7KWyJF46caUaujCmWDlvJ9d4LWlYdmqqmrRna93yI6zhb18tpGxaLmapFW7n5dDvZ+Lppx44qWeaeCjoV7dn6VZ2JmpWtGRrV/IhrBpvnizc7Jotn2mV7iFmUa6iow2u42AgICAeoCAgHqAgX95gIF+eYCBfHmAgXp5gIF4eICBd3h/gXd4foF3enyBeHt8gXl9f4OAe3+EgHuAhH57gIR6eoGEdHqBhG15goRoeYGDZXh/gmd4e4NqeniDbXx1g299fYyCfn2Mgn1+jIB8gIp7e4GIdHuDiGp6hIZgeYSCXHiBgV15fINheneGZXxziGl9e5aDfnyWhn5+k4Z8gI+De4GKe3mEiW95h4VjeIiAWniFflh5gIJaenqIX3x0jGN+e5yEfnybi35/mI58gZKMe4KKg3iGiHV3ioJoeIx8XniKelh5hYBXe32IWnx3jl5+fZ6Ffn6dj36AmpR8g5OTe4OKineIhHl1jn1ud5F3Y3iPdlp5in1We4GHVn16jlp+f5yGfoCbkH2CmZZ7hJOWeoSIjXWKf3t0k3ZxdpdxaHiUc115jXtVe4SGVH18jVd+gZWFfIGUj3uDkZV5hIyWeISDjXSMeHtxmG90dpptaneWcV56jnpVfIWDU319i1Z/hIiEeoWHi3mHhZF4iYCSdol3jHKRbn5zmmp2dppqa3iUcF56jHhVfISBU359iFZ/h3yDeYl8h3iMeot3j3eNdpJwinaWaYF1mGd2d5ZqaXmQb157iXdXfYJ/VX58hVh/iHOCeYpzhXiNcYd4kG+Hd5JrhHeUaH14k2hyeZBqZ3uLcF58hXZZfoB9WH97gluAiG6BeYltg3mLbIN5jWuCeY5pfnmOaHd6jWlue4psZnyGcV99gnZcfn58XH96gF+AfoN/dn6DfHd+gnl3f4J2eH+Bc3l/gXF6f4Bxe3+Acnt+gHR8fIB2fHuAd316gHh+eo98eHuOdXh9jW15fotkeYCIXXqChFh6goFXe4B/Wnt9f2B7eYBlfHWBan1ygm1+d597enmdcnp8mmh6gJVeeoOOVHqGhk16h35Ke4V6TXuBelN7en5afHSCYH1vhWV/dax9fHipdnt8pG56gpxmeoeRXHmLhFN5jXlNeoxzS3uHdE58f3pUfXeCWn5wh19/drKAfHmvf3t+p3x6hJx3eYqObniQf2N4k3NZeZNsUnqObVB7hXZRfXyAVX5ziVp/ebKEe3utiXuApYx5h5iKeI2IgXeUeHN3mWtmeJllW3mVaFR7jHJRfYF/Un53iFZ/faqGen+lknmEnZh4iZCYd5CAj3eXcH93nmRvd59gYnmaZFh7kG9RfYV8UH56h1N/gpuHeYSXlXiIkJ13jYSedpN1lXaaZoV2ol11d6NcZ3mdYlp7km1SfIZ6T358hVJ/iIiHeIqFk3eNf5t2knWcdpdplXadXoZ2olh3d6JaaHmbYVt7kGxTfYV3T358glJ/i3aFd410jneRcJR2lWiVdZpgkHaeWIR2n1Z2eJ1ZaHmVYVx7jGtUfYN1Un57f1R/i2mDd41niXeQZI13lGCNd5hbiXeZV4B4mVd0eZVbZ3qOYl18h2tXfoB0VX96fViAiGKCeIphhXiMXod4j1yGeJFZgnmSWHp6kFpwe4xeZnyHZF59gmxafn10WX94fFyAe4N+e3yDeXt8gnR7fYJwfH6BbX1/gGx+f4Btf35/b4B9f3OAfH91gHqAeIB5gHmAdpB5fHePbH16jV99fYpUfYCGTX6BgUp/gn1Nf4B7VH98e1x/eHxkgHN+aoBvgG6AdaJ2fnegZH57m1N9gZNFfoWJPH6Jfjp+iXY9foZxRX+Bck9/eXZZf3J7YIBrgGaAdrF3fnmtZX5/pFV9hpdIfYyIQH2ReD19kms+fY9mRH6IZ0t/f29Tf3V4WoBsf2CAeLh6fXyybn2CpmR8ipVbe5KBVHuYbk97m2BMfJlaTH2RXk1+h2hRf3t1VYBwf1qAe7R/fH+tfXyGn3l7j4x0eph2bXmfYmV6o1Vde6FRV3yaVlJ+jmNRf4FyUoB1flaAgKeEe4SfinqLkY15k3+LeJxqg3ikWHh5qU1reqhLYHugUld9lF9RfoZvUH95fFOAh5KHeYqMknmQgJl4mG+Zd6BekXeoT4R4rUZ0eatHZnujT1p8ll1SfohsT397elGAjXyHeI93k3eVbpt3m2GcdqNTlXepSIh3rEN4eapFaXqhT1x8lFxTfodqT397d1GAj2iGeJJlkHeXXpd3nFWYd6JLknemRIZ4p0J4eaNGaXuaT118j1tUfoRpUX96dVOAjlqEeJBYjHiUU5B4mU2ReJ1HjHifRIJ5nkR2eplIaXuRUV59iF1XfoBoVH94dFaAiFODeYpRiHmNTot5kUuKeZNIhnqUR357kkhzfI5OaX2IVmB+gl9af3xqWH92c1qAeoJ9gnuCd4J8gnKCfYFug36Aa4N/gGqEf39shX5/b4V9f3OEfH92hHp/eYN5gHuDdI14g3aMZ4N5ilmDfYdNg4CCR4SCfUaEgnlKhIB3U4R9d12EeHllg3N7bINufXGCdp10hHmaXYR9lUmEg406g4iCMoOLdzKDjG84g4hqQ4OCa0+Dem9ag3F0Y4JqeWmCeqtzhH6nW4SEnUeDi485gpJ9MoKXbTKCl2A4gpNaQYKLXEyCgGNWgnVtXYJrdWOCf7N2g4OrY4KKnVOBk4lJgZtzQ4ChX0KAolBFgZ5LSYGVTk+BiVlVgntmWoJucl+BhK97gYmmcYCQlWl/mX5ifqJlXX6pUFp+rEJXf6g+VYCfRFWBkVFVgYJhV4Fzb1qBiZ+Af46WgH6VhX99nm58fKhWd3ywQ298szdnfbA2YH6mPlp/l01WgIdeVYF4bVeBj4mEfZOAjH2acZB8o12Pe6xJiXu0OX97tzFzfLMyZ32pO11/mkpWf4lbU4B6a1SAk3GGfJZqkXudXpd7pU6Xeq0+kXqzM4Z7tS54fLExan2mO15+mElWf4haUoB7aVOAlFyGe5dXkHucTpZ7o0OXeqo4knquMId7ri55fKkya32fPF9+kkpXf4RZU395Z1SAj02FfJJKjXyXRJJ7nD2Se6E2jnujMYR8ojF4fJ02bH2UQGB+ikxZf39aVX93Z1aAh0eDfYlFiX2NQY19kTyNfZQ4iX2VN4F9lDh2fo89a36JRmJ/gVFbf3pdWYB0aVqAeoF9inuBd4l8gXKKfYFuin6AbIp/f2uKf39tin9+cYp+fnWJfH54iHt/e4Z5f32Fdol4i3iIZ4p7hlmKfoNOioJ/R4qEe0eKhHdNiYJ1Vol+dWCIeXZph3R4cYZvenaFepVzi32TW4uBjkeLh4Y4iox9MYmPcjKJj2o6iItlRoiFZVOHfGhfhnNtaIVrc2+EgqFyi4WdV4qLlEKKkoYziZl2LYicZS+InFk3h5dSQ4ePU1CGg1lbhXdiZIRra2qDiqh0io6hXImUk0qInIA+h6RqOoapVTyGqUZChaRAS4WZQlOFjEtbhH1XYYRvZGWDkaV4iJWcaIeci1yGpXNVha1aUYSzRFGDszVThK4wVoSjNVmElEFcg4NQXoNzXmGClph9hZqOd4Whe3KEq2NugrNKaoK6NWeCuylkgrYmYYKrLV6CmjtcgohLXIJ4W12CmoKBg555g4OlaISCrlKCgbc8foC9KneAvyFwgLkhaIGtKmGBnThcgYtJWYF6WVqBm2uEgp9ji4GmVI+BrkOOgLYxin+8JIF/vB52f7Yga4CqKWKAmjhbgYlIV4F6WFeBmVaFgZxQjYGiRZKAqTiSf7ArjX+0IoR/sx95f60jbYCiLGKAlDlagIVJVoB4WFeAkUiEgZRDjIGZPJCAnzOQgKQqjICmJYN/pSR4f58obYCWMWKAij1bgH5LV4B0WVeAhUKDgoc/iYKLOo2BkDSMgZQviIGVLIGAlCx3gI8wbICIOWOAgERcgHdQWYBwXVmAe4F9kXyBeJF9gHSRfoBwkICAbpCAf26QgX5wj4B+c49/fneNfX57jHx+fop6f4CIeYV4knuEaZF+g1yRgYFSkYV9TZCHeU2Ph3ZTj4V0XI6Bc2aMfHRwi3d2d4lyeHyHgI10koOLXpKHh0uRjIE9kJF5N4+TcDiPk2hAjo9jTI2JYlqLgGRmindocIhubXaHi5Zyko6SWJGTi0OQmX81j59xMI6iYjONoVY8jJxPSYuTTVeKh1FjiXpZbIduYXKGlptzkJmVWpCfikaPpnk7jaxlN4ywUjuLr0NDi6k7T4qeOlqJkEFjiIBLaoZxVm6Fnpp1jqKSYo6oglOMsG1Li7dWSYq7QEuJujFRibQqWIioLF+HmDRkhoZBaIV1TmqEpJB6jKiGboyudWWKtl5gib5GXojCMV6HwiNgh7seYYavImOGnS1khYo7ZYR4SmaDp35+iqt1eoqxZHaIuU5zh8A4cYbFJm6GxRprhb4YaIWxHmWFnypihIw5YYN6SGGCpWqBialhgoivUoOHt0CBhr4ufYXCH3iEwRdxhLoXa4StHmSDnCpgg4o5XYJ5SF2Bn1eDiKJQh4eoRYmGrzaIhbUohIW4HX2Etxh0g7Aaa4OkIWODlC1dgoQ7WoJ2SlqBk0qDh5ZFiIebPIqGoTKJhaYohYWoIX6Epx50g6Aga4OWKGKCiTNbgn1AWIFxTViAg0SCh4VBh4eJO4mGjjSIhpMtg4WUKHyEkydzg44qaYOGMWGCfTtagXRGV4FsUliAfYB+mX6Aeph/gHaYgIBzl4F/cpeCf3KWgn50lYF+d5SAfnuTf35/kX1+go58f4OMfoF6mYCBbZmCgGOYhX9bl4h8V5eKeViWinZdlIhzZZOFc2+RgHN4j3t0f412doOLh4V2mYmEY5mNgVOYkX1Hl5V2Q5aXb0SVl2hMlJRjWJKOYWWQhWFwjnxleoxzaYCKlIpzmZeIXJibg0mXoHo9lqVvOZWnYjyUpldGkqFPU5GYTGGPjU5tjYBTdotzWnyJoo5zl6SKW5epgUiWrnQ9lLNkO5O1Uz+StEVJka08Vo+jOWKOlDxtjIVDdIp1THmIrI50lq+IX5W0fE+UumtGkr9XRZHBQ0qQvzRSj7grXI2rKmaMmy9tiok4col3Q3WHs4d3lLaAZ5O7cVuSwV5VkMZJVI/INVeOxiddjb8fY4yxIGiKnydsiYwxbod5PnCFtXt7krhzcZG9ZGmQw1Fkjsg8Y43LKmOMyR5li8AZZ4qyHGiJoCRph4wvaYZ5PGqEsWx+kLRkeY+5VnWOv0VxjcQzb4zHJGyLxBtqirwYaImuHGaHnCVkhokwY4V3PWODpl1/j6lXfo6uS3yNtD16jLkudou7I3GKuRxsibEbZ4ikIGKGlClfhYM0XYNzQV6CllOAjplOgY6eRYCNozp9i6cveYqpJnOJpyJsiKAiZYeVJ16Fhy9ahHo6WIJtRlmBgk6BjYRKgY2JRIGMjTx+i5E0eYqTLnKJkStqh4wsYoaEMVuEejlWg29CVIFmTVWAf4B/ooCAfKGBgHqhgX94oIJ/d5+Df3ieg356nYN+fZuCfoCZgX6Dl4B+hpR+foeRhH58oYV+c6GHfmygiX1noIt7ZJ6NeWadjXZrnIx0cpqJc3uYhXODlYB0iZN8doyQj314oZB9aqGTfF+gl3pXn5l1VJ6bb1acm2lem5hlaJmTYnSXi2J+lINkhpJ7Z4uPnn92oaB+Y6Cje1WfpnZMnqpuSZ2rZE2bqVtXmqVTY5idT3CWkk97k4ZShJF6V4iOrYB1oK9+YJ+yeVCetnFHnbhlRZu5WEuat0xWmLFDY5amPnCUmT56kopDgo97SYaNuoF1nrt9YJ2+dlCcwmpIm8RbSJnFTE+Ywj5Zlro0ZZWtMHCTnjJ5kIw3f457P4KLwX52nMN5Y5zGb1aayWFPmcxRT5jMQFWWyDNdlMAqZ5OyKHCRoCp2jo0xeox6OnyJwnh4msRyaZrHZ16Zy1hZl85HWJbON1uUyithk8AlZ5GyJG2PoChxjYwwc4p4OXSIvG96mb5pcJjCXmeXxU9ilshAYJTJMmGTxSljkbskZY+tJWiNmyppi4cyaoh1O2yGr2Z8l7FhdZe1V2+WuUpqlLw9ZpO8MmSRuCpjj68oYo2iKWGLkS9hiX83YYZvQGOEm2B9lp1beJWhU3OUpUhvk6g+apGpNWWQpTBhjp4uXYySMVqJhDZZh3U+WIRoR1qCg11+lYVZepSJU3aTjUtxkpBDa5CRPGSOjzhejIk4WIqAOlSHdUBRhWpHUIJgT1OAgX+ArYJ/f62Cf36sg39+q4R/fqqEf3+ohX+Bp4R+hKSEfoeig36Jn4J+i5yBfouZiXt+rYl8eqyLfHesjXx2q457dqmQeXiokHd9po92hKSNdYuhinSSnoZ1lpuCdpiYlnd8rJd4dKyZeG+rm3drqp11a6mecW+nnm12pZtpgKOXZomgkWaSnYpnmJqDaZqXpnR6rKd1bqupdWWrq3Nhqa1vYaitaWemq2JwpKdbe6KhV4efl1aQnI1XlpmCWpmVt3N4q7hzaaq5c16pum9YqLtpWqe7YGCluFdro7JPeKCoSoSenEiOm49KlJeBTpaUxHR2qcVzZanGcVmox2tTp8djVaXGWF2jwk5pobpFdp+uQIKcnz6LmY9BkJV+RZKSzXV2qM1zZKfOblemz2dSpc9dVKPNUVuhx0Zmn74+c52wOn2aoDmFlo08ipN7QYuPznR3ps5xZqbPa1qk0GJUo9BXVaHOTFufyEJknb47bpqvOHeXnTl9lIo9gZB3QoONx3N4pMdvaaTJaF6jyl9YocpUWJ/ISVudwkFhm7g8aJipOm6VlzxzkYRAdo1xRniKt3F5o7htbaK6ZmOhvF1dn71TW527SlubtkNemKs/YZWdP2SSjUJnjntGaopqTGyGoW97oaNscaClZWifp11hnalVXZuoTlqYo0hZlppGWZKORlqPf0lci3BOXodiU2GDh258nohsc56LZmucjmBkm5BZXZiPU1iWjE9Uk4VOUo97T1CMcFFQiGRWUoRZW1aAg3+BvoN/gr6Df4O9hH+FvIV/hrqFf4i4hX+KtoZ/jbOFf4+whX+RrIR/kqiDf5GkjXmBvo16g72Oe4a8j3uJu5B7jLmRe5C3knmWtZJ4nLKQd6Gvjnemq4x4qKeJeaekm3KAvZtzgr2cdYO8nXaGup52irmfdZC3n3KXtJ1vn7Gabaeulm2tqpFtr6aLb66jrGt/vKxtfbyscH27rXJ/uq1yg7itcIq2q2uTtKhnnbGjZKatm2KtqZNjsKWKZa6hvWh9u71qd7u8bnO6vHB0ubtvebe5bIG1tmaNsrBhmK+oXKOsnlqqqJJbraOHXayfy2l6ustrcLrKbmq5yG9pt8ZubrbDaXi0vmOEsbZdkq6sWJ2qn1alppBWqaGCWaic1Gx4udNua7jSb2O30G9gts1tZbTJaG+yw2F8r7lbiqusV5WnnVWdo4xWoZ58WKGZ1XJ4t9VyaLfTcl620nFbtM9tXrLKaGevw2F0rLhcgKiqWYukmVeTn4dZl5p1W5eUznh4ts53aLXNdl20zHNZssluW7DEaWGtvWNrqbFfdqWjXX+gkVyGm39eipVuYIuQvn14s758arO+el+xvnZZr7xxWa24bF2psWdkpqZka6GXYnKch2N4lnZkfJBlZ36Lp4F5saiAbLCpfWGuqXlbrKh0WKmlb1mmn2tcoZVpYJyIaGWXeWlpkWprbItcbW+FjIR6rY2CbqyOf2SqkHtcqJB3V6WOc1WhiXBUnIFuVpd2bliSam9ajF5xXoZSc2KAg3+C2IR/htiEf4rXhH+N1YV/kdOFf5PQhn+WzYZ/mMmGf5rFhn+bwIaAm7yFgJm3jniF1455j9ePepjWj3ug1JB8qNKRfa7Pkn21zJJ8usmSfL7EkXzAwJB9v7uOfrq3nW6G1p1wktadc57VnXao1J15stKderrPnnrCzJ15ycicec7EmXnQv5Z6zrqSfMi2rmWG1a1okdWsbZzUq3Om06p3sNGpebrOqHnDy6Z4y8eid9HDnXfUvpd40rmQesy0vl+E1b1ki9S7a5PTuXOc0rZ5ptC0e7HNsHu8yqx6xsameM7BnnfSvJV40LaLe8qxzGCB1MtmgtPIbobSxHaN0cB9l8+8gKTMt4CxybB+vcSnfMa/nHvMuZB7zLOEfcat1Wh+09NtetLQdXrRzH1+0MeDiM7BhpXKuoWjxrGDscGlgby7mIDDtYqAxK58gr+n13R70dV4c9HSf3DQzYVyzsiKesvCjIfIuYuWw6+KpL2iiLC3k4e3sIOHuah0iLag0IJ60M6Fb8/MimnOyI5py8ORcMi9knvEtJKJv6mQlribj6Kxi46pqXuOrKFrj6qZwY95zcCRbsy+lGbKu5ZlyLeYacSxmHG/qZd9uZ6WiLKQlZKqgZSZonGUnJlilZyRq5p6yauabsiqnGbGqJxiw6WdZL6hnGm5mZtyso+aequCmYKjdJmImmaZjJFZmY2IkZ96w5Gfb8KSn2bAkZ9hvJCfYLiMnmKyhpxnq32bbaNzm3ObZ5p4kluae4lPmn2AgICAfYCAgH2AgH99gIB+fYCAfn6AgH5+gIB+fn+Afn1/gX99foF+fn6Bfn5+gX1/gIGAfoCBgH6Agn5+gIJ8foCBen6AgXl+gIF5fn+Cen59g3p+fIV6fnuFen97hXmAf4SBf3+FgX6AhIB+gIR+foGDe36Bgnd+gYJ1fn+EdH5+hnR+fIp1fnuLdX96i3WAfoiBf36Ig39/h4N+gIWBfoGDfn6Bg3h/goRzf4GFcH5/iW5+fY5vf3uRcH96kXGAfYuCf36Lhn9/iYd+gYeFfoGEgX6ChHp+goV0f4KHbn+BjGt/f5Jqf32Va4B8lW6Afo2Df3+Mh3+Ai4l/gYiIf4GEg36ChHx+g4Z1f4OJbn+Bjmh/gJRmf36XZ4B9l2uAf42Df4CNh3+Bi4p/gYmJfoGFhH6ChH1+g4Z2f4OKbX+Bj2d/gJVkf36YZYB9mGmAf42Cfn+Mhn6Ai4h+gYiIfoGEhH2ChHx+g4d1foKLbH6AkGZ/f5Rjf36XZIB+lmiAf4mCfX+IhX2Ah4Z9gYWFfYGDgX2ChHp9gohzfoGLa36AkGV/f5Njf36VZYB+lGmAgIWBe4CEg3uBhIR7gYOCfIKDfXyChXd8gohwfYGMan6Aj2Z+f5Jlf3+SZ4B+kWuAgoGBe4KBgXuDgYB7g4J+e4ODeXuChXR8gohufYGLaX2Ajmd+f49nf3+Pan9+jm6AhYCAeoWAf3qFgX17hIJ6e4SEdnuDhnF8g4htfYKLan2BjGl+gI1rf3+MbX9/i3CAf4F/e4CBfnuAgXx8gIF7fYCAe32AgHt+f4B8fn+AfX5+gH5+fYF+fn2BfX99gX1/foZ+fH6Ge3x/hXd9gIR0fYCCcn6AgHJ+f4B0fn2Bdn57gnh+eoR5f3iFeX94hXiAfI1+fX2Men1/i3Z9gIhzfYGEb36CgW5+gH9ufn6Bb397hXF/eYlyf3eLc4B2i3SAe5N/fXyRfX1/j3t9gYp4foOFdH6EgXB+g39tf4GBa39+h2t/eo1sgHiRbYB2km+BepaBfnyUgn5/kYJ9gouAfYSFfH6FgXZ+hX9vf4OCan+AiWeAfZBmgHqWaIB4mGqBe5eDfX2Vh31/kYl9gouIfYWFhH2HgXx+h4Bzf4WDa3+CimWAf5JjgHyYZIB6mmeBfJWEfX6Tin2Aj458g4qOfYWEiX2HgIB+iIB2foaEbH+Di2R/gJNhgH2ZYYB7m2WBfpCEfH+Oi3yBi498hIePfIaCin2HgIF9iIF2foaFbH6DjGR/gJNggH6YYIB8mmSBgImDe4GIiXuCho17hIOMe4aAh3yHf398h4F1fYWFa36Di2R+gJFgf36WYYB9l2WAgoKCeoKBh3qDgIl6hX6HeoZ+g3uGfnt8hoFyfISFan2Ci2R+gJBif36TY4B9lGeAhHyBeYR8hHmFe4R5hXuCeoZ8fnuGfnd7hYFwfISFan2CimZ+gI1lf3+QZ4B+kWuAhnmAeYZ5gXmGeYB6hnp+eoZ8enuGfnR7hYFvfISFa32CiGl+gYtpf4CNa39+jW6AfoF/fH+BfH1/gXp9f4F5fn+AeH9/gHl/f4B6gH6AfIB9gH1/fIB+f3yBfoB8gX6AfIh9fX2Hdn1+hnF+f4RtfoCBa39/f21/fn5wgHx+dIB6gHeAd4J5gHaEeYB1hHmAe5F8fnyPdH5+jG1+gIdofoKCZn+CfWd/gHtqgH18bYB6gHGAdoVzgHOIdIBxinSBeph9fnyVdn5/kHF+goltfoWBan+Feml/hHdpgIF6aoB8gGyAeIhtgHSOboFxkW+Bept/fnyXfH6AkXp+hIh3fod/dH6Jd3F/iHVuf4V4a4CAgWiAe4pngXeSaIF0lmqBepmBfX2VhH2BjoV9hYWEfYl8gX2LdXt+i3R0f4l4bYCEgWeAf4xkgXqVZIF3mmaBfJKEfH6PinyCiY58hoGOfIp5in2NdIJ9jXR4fot5bn+GgmaAgY1igHyVYYF5mmOBfoqFe4CHjXuDgpJ7h3yTe4t2jnyNc4Z9jXR6fot6b3+Hg2Z/goxhgH6UYIF7mWOBgYCEeoJ+jHqFe5F6iHaSeotzjXuMcoV8jHR6fYp6b36GgmZ/gothgH+SYIB8l2SBg3eEeYR2inmGdI55iHKOeopwiXqLcYJ7inR4fIh6bn2FgWd+goljf3+PY4B9k2aAhHGDeYVwh3mHb4l5iG+IeolvhHqJcX57iHV2fId6bn2EgWl+godmf3+MZ4B+kGqAhm2CeYZthHmHbYV6iG6EeohvgHuIcnt8h3Z1fIV7b32EgGx+goZqf4CKa4B+jW6AfoF+f36BfH9+gXl/f4F3gH+Ad4F/gHeBf395gn5/e4J9gH2BfIB+gXuAf4F7gH+Ae4d8gHyHdIB9hW6Af4NpgH+AaIF/fWmBfnxtgXx8c4F5fneBdoB6gXSCe4Fyg3uBe5B7gHyOcIB/imiAgYVjgIN/YYGDeWOBgXZngX53bYF5enGBdH90gXCEdoFuh3aBfJd7gH2UcoCBjmqAhIVlgId8ZICHc2WBhnBogYJxa4F8d26Bdn9wgXGGcIFujHGBfJp9f36WeH+CjnN/h4Jxf4p3b4CMbW6Ai2pugYdsbYGBdWyBe39sgXWJa4FwkGyBfZeAf3+SgH6EiYB+iX2Afo1xfn+QaHp/j2Z2gIxqcYGGdGyBf4BpgXmLZ4F0k2iBfo+DfoGKiH2FgYx9inaNfY9ri36SZIV+kmN9f49pdICKdGyBg4BngXyLZIF3lGWBgIOFfIJ/jnyGd5R8i2+VfJBnkn2TYot9k2OBfpBpdn+LdGyAhYBmgH+KY4F6k2SBgnaFe4Rzj3uIbpV7jGiXe5BjlHySYYx9kmOCfo9qdn6KdG1/hX5mgICJZIB8kGWBhGuFe4VpjXuIZpN7jGOVe45gknyQYIp8j2SAfY1qdn6Jc25/hH1of4CGZoB9jWiAhGSEe4Vji3uIYY97imCQe4xfjXyNYYd8jGV/fYprd36HdHB/g3xrf4CEaoB+imyAhGGDe4VgiHuGYIt7iGCLfIlhiXyKY4R9iWd+fYdteH6FdHN/g3xwf4CCb4B/h3GAfYF+gn6Be4J+gXmCf4B3g3+AdoN/f3eEf395hH5/e4R9f32DfIB/g3uAgIJ6gICCe4Z8g3yFc4N+hGyDf4Jog4B/ZoOAfGiDf3tsg3x6coN5e3eDdn17gnN/fYJxgX2CfI56g32Mb4OAiGaDg4Ngg4R8XoOEdmCDg3Nmg39ybIN6dXKDdHl2gnB+eYJsgnqCfpV6g4CSb4ODi2aDh4Jhgop4YIKKb2KDiGlng4RpbIN+bnCCd3VzgnB9dIJrg3WCgJh8goKTdIKGim6Ci35rgo5xa4KQZmyCjmBugophcIKDaHGCe3JxgnR8cYJuhXGCgZV/gYSPfYGIhXuBjnd7gZJpeoGUXnqBlFl4gZBbdoKJZHKCgXBvgnl8bYJyhm2CgoyCgYWGhoCKfImAj26KgJRhioCXV4eAl1SBgZRYe4GNYnSBhW9ugX18a4F3h2qBg3+EgIZ5jX+KcJN/kGWWf5ValH+YU49/mVKHgJVXfoCPYXWBiG5ugYB7aYF6hmmBhHCGf4ZskH+LZZd+kF2bfpRVmX6XUZN/l1KKf5RXf4CPYXaAiG5ugIJ6aoF8hGmBhGSGfoZhkH6KXJh+jlebfpJSmX6UUJN+lFKKf5FZgH+NYneAh21wgIJ4bIB+gmyAg1uFfoVZjn6IV5V+i1OYfo5Rln6PUpF+j1WKf41bgX+JY3mAhW1zgIF3cIB+gG+AgViEf4JXjH+EVZF/h1SUf4lTk3+KVY9/ilmJf4legn+GZnyAg253gIF3dYB/fnSAfoF+hX6Be4V+gHmFf4B3hn+AdoaAf3eGf395hn5/e4Z9f32FfH9/hXuAgIR6gIGDfIV8hX2EdIZ+g22GgIFohoF+ZoaBfGiGgHpshn55coV7eXeFd3t8hHR9f4RxfoCDfot6hn+KboaChmWGhYFfhoZ7XYWHdWCFhXFlhYFvbIV8cHOEdnN5hHF4fINsfH2DgZJ6hoOPboaGiWSFioBfhY12XoWNbGGFjGVmhYdjbYSAZXOEeWt3g3JyeYNreXqChJV7hYeRcYWLiGqFj3xnhJNuZ4SUYmqEklpuhI5YcoSHXHWDfmR2g3VudoNud3aChpN9hYmOeYSNg3aEk3V1g5dldoOZWHeDmFB4g5RPeYONVXiDhF92g3prdIJydnOCh4yAhIqFgYSPeoODlGuEgppchYKdUIWCnEmDgphKf4KRUXuCiFx2gn9pcoJ3dXCCh3+Dg4p5iYOPbo6ClWGSgppUkoGdSpCBnkWLgppHhIKUT32Ci1t2goJocYF7dG+Bh3GFg4lsjoKOY5aCk1iagZlNmoGcRpeBnESQgZlHh4GTUH6BjFt2gYRncYF9c2+BhWSGgodgkIKLWZmCkFGdgZVKnYGXRZmBmEWSgZVJiYGQUX+Bilx4gYRnc4F/cnCAgVqGgoNXkIKHU5iCi02cgY9JnYGRR5mBkUeSgY9MioGMVIGBh116gINodoB/cXSAfVaFg39Uj4KBUZaChU6agohLmoGKS5eBikySgYlRi4GHWISBhGB+gIFpeoB/cniAfoF/iH6AfIh/gHqIgIB4iICAd4mAf3iJgH95iX9/e4l+f36IfX+Ah3x/gYZ7f4KFfYN8iX6DdImAgm6JgYBpiYN+aImDfGmIgnltiIB4coh9eHiHeXl9h3Z6gYZyfIOFgIl6iYKIb4mEhWaJh4FgiIl7XoiJdWCIiHBmiIRtbYd/bXSHeW97hnNyf4VudoGEhY56iYeMbYmKh2SIjYBeiJB2XYiRbGCHj2Rmh4tgbYeEYHSGfWR6hXVpfYVub36EiZJ6iYuPb4iPh2iIk3xkh5dvZIeYYmeHllhthpJTcoaLVHeFgll6hXhhfIRwaXyDjJJ8iI6NdYiTg3CHl3ZvhptmcIaeWHOGnU13hZhJeoWRS3uFh1J8hH1be4N0ZXqDjY1/h5CHfIeUfHuGmW18hp5dfoWhToCFoUWBhZ1CgYSVRX+EjE18hIJXeYN5YneCjYOBh498hIaUcYeGmWOKhZ9UjISiR4yEoj+KhJ4+hoSXQoKDjkt9g4VWeIJ8YXWCinaEh41wioaRZpCFl1qUhZxNlYSfQ5SEoD2Qg509ioOXQoODj0t9goZWd4J+YXSBhmqFhohljoaNXZWFklOahJdJm4SaQZiDmj6Tg5g/jIOTRISCjE19goVXeIF/YXWBgGCFhoJdj4aGV5eFi0+chI9InYSSQ5qDk0GUg5FCjYKNSIaCiFB/gYRZeYF/Y3aAeVuFhntZj4Z+VJaFgk+bhYZKnISIR5qDikaVg4lIjoKHTYeChFSBgYFdfIF/ZXmAf4B/jH+AfYyAgHuMgIB5jIGAeIyBf3mMgX96jIB/fIx/f36Lfn+Bin1/gol8f4OIf4J9jICCdoyBgnGMg4BtjIR+a4yFfGyMhHpvjIJ4dIuAd3qKfHh/inl5g4l1eoWIg4Z7jISGcYyGhGmMiYBkjIt8YoyMdmSLi3Fpi4htb4uDbHeKfmx9iXhugohycYSHiIt6jIqJb4yNhmaMkIBgi5N4X4uUbmKLkmZoio9gb4qJXneJgV99iHligYdyZ4OGjo96jJCMb4yTh2eLl35ii5pyY4qbZmaKmlttiZZUc4mPUXqIhlN+h31YgYZ0XoKFkpB7jJSMcouXhGyLm3lpip9ra4mhXG+JoFB0iZxJeoiUR36Hi0qAh4FQgIZ3V4CFk459i5WJd4uZf3SKnnJ0iaJidomkU3qIpEh9iKBBgIeYQIGHj0SBhoVLf4V7U36Ekod/i5SCfoqZeH6Jnmp/iaJagYilTISHpUKFh6E9hYaaPYOGkUGBhYdJfoR+UnuDjn6BipF5hIqVb4eJmmKJiJ9Ui4eiSIyHoj+Lhp87iIaZPISFkUKAhIhJfIN/UnmCiHSDiopwiImOZ42JlFuRiJhQkoebRpGGnD+Ohpo9ioWVP4SEjkR/g4ZMeoJ/VHeBf2yEiYJoi4mGYZGIiliUiI9PloeSR5SGk0KQhZJBioSOQ4SDiUh+goNQeYJ/V3aBdmeEiXhkjIl7X5KIf1iWh4RRl4aHS5SFiEiQhYhHioSGSoSDg09+goBVeYF9XHeAf4B/kYCAfpGAgHyRgYB7kIGAepGBf3uRgX98kYF/fpCAf4CQf3+Cj35/g459f4SMgYF+kYGBeZGDgXWRhIBxkYZ/cJCGfXGQhnp0kIV5eZCDeH6PgHeDjn14ho15eYiLhYR8kYaEdZGIg26Ri4BqkI19aZCNeGqQjXNvkItvdY+HbHyOgmyCjX1thox4bomLi4d7kY2HcpGPhWqQkoFmkJR6ZZCWcmiPlWptj5JjdY6NYHyOhl6CjH9ghot4Y4iKkot6kZOKcJCWhmmQmYBlj5x3ZY+dbGmPnGFwjplZd46SVH6Ni1KDjIJUhop5WIeJl457kJiLcZCbhmqPnn1oj6FyaY6jZW6Oolh0jZ5Pe42XSoGMjkmEi4VLhol7UIaImY57kJuLc4+ehG6PoXltjqVsb42mXnSNpVF6jKFIf4ubRIOLkUOFiYdGhYh9S4SHmIx9j5mIeI+df3WOoXR1jaRmd4ynWHuMpkx/i6JEgoqbQYOJkkGDiIhFgod/SoGFk4d/j5WDfY6YenyOnW59jaFhf4yjVIGLo0qDiqBDg4maQYOIkUKBh4hGf4V/S32Ei4GAjo19gY6RdIONlWmEjJlehYucU4aKnEqFiZpFhIiVQ4GHjkV+hoZJe4R+T3mDgHuCjYJ3hY2GcIeMi2eJi49dioqSVImJk02GiJFJg4eNSH6GiEp6hIJOd4N9U3WBdHeCjHZzh4x6boqLfmaLioJei4mGV4mIh1KGh4dPgYaFT3yEgVF3g35VdIF6WXKAgICAmICAf5iAgH6XgYB+l4GAfZeCgH6Xgn9/l4J/gJeBf4KWgX+ElYB/hZR/f4aSgoB/mIOAfJiEgXqXhYB5l4Z/eJeHfnmXh3x8l4d6gJaFeYWVg3iJlIF4jJN+eY2Rh4F+mIiCepiKgnaXi4F0l41+dJeOenaXjnZ6lo1yf5aLb4WVh26KlINujpJ+b4+RjoN9l4+Ed5eRg3OXk4Jwl5V9cJaWd3OWlnB5lpRqf5WQZYaUi2KLk4Vij5F+Y5CQlYZ8l5aHdZeYhm+XmoJtlpx8bpaddHKVnWp5lZpigJSVXIeTjliMkoZYj5B/WY+Omop7l5uKc5edh22WoINrlqJ7bZWjcHKVomV5lJ9cgZOZVYeSkVGMkYhQjo9/Uo6NnY17lp6McpagiG2Vo4JrlaV4bpSmbXOUpWF6k6FXgZKbUIeRkk2Lj4lMjI1/ToyLnJB8lp2NdJWgiG+Vo4BulKV1cZOmanaSpV58kqFVgZCbT4WPkkyIjYlMiIt/ToeJl5B9lZmNd5Sbh3OUnn5zk6FzdZKjaHiRol19kJ9VgI+YUIKNkE6Di4dOg4l+UIKHjo5+lJCLe5OThHmTlnx4kppxeZGcZ3uQm159jplXfo2TU36LjFF+iYRSfYd8VHyFgot/koSIfpKHgn2Ri3p9kI9xfI+RaHyOkmB8jJBbe4uMV3mJhlZ4h4BXdoV6WnaCdYiAkHeFgJB6gICPfnl/joJxfo2FanyMhmR6ioVgd4iDXXSGf11yhHtecIJ3YHCAgICAooCAgaKBgIGigYCBooKAgaKCgIKhgoCDoYJ/haGCf4aggn+InoF/iZ2Bf4mbgn+AooOAgaKEgIKihYCCooaAg6KHf4WhiH2IoYh8i6CHe4+fhnqTnoV6lZyDe5WaiH+Aooh/gaKKgYGii4GCoo2AhKGOfoehj3uKoY53j6CNdJSfi3OYnYdympuEc5qaj3+Aoo+Af6KQgn+ikoOAoZSBgqGVfoahlXiLoJRzkJ+SbpaejmyanYlqnJuEa5uZloF+oZaDfKGXhXuhmYV7oZqDfqGbfoOgm3eJoJlwkJ+VapadkGaam4pknJmEZJyXnIZ9oZyHeKGdiXWhnoh1oKCFeaCgf3+fn3eGn51ujp2YZ5WckWOZmopgm5iCYJqVn4x8oKCNdaChjXGgooxwoKOHdJ+jgHueoneDnZ9ujJyZZ5KakmKXmIlfmJWAXpeSn5N7oJ+TdJ+hkW+foo5unqOJcp6kgXidoniAnJ5viJqYaI6YkGOSlYhhlJJ/YJOPmpl8n5uXdJ6clW+enpBvnaCKcZyggnebn3l9mZtxhJiVa4mVjmeMkoVkjY99Y4yMkZx8nZKbdpyUl3Kcl5Jxm5mLcpqag3aYmXt6l5Z0f5SQboKSiWuEj4JphYt6aIWIhZ59moeceJqJmHWZjJJzmI+LdJeQhHWVkH13k413eZGJcnuOg298i31tfId3bXyEeJx+l3maepZ8lniWf5F1lYKLdJOEhXSRhX9zj4R6c42BdnOKfHNzh3hyc4NzcXSAgICAg4CAgIOAgH+DgIB/g4CAf4OAgIGDgICCg3+Ag4J/gYOCf4GCgYCBgYGAgYCBgH+AgoB/f4OAf3+DgH9/g4B/f4OAf4GDf3+Eg36BhYJ+hIWCfoWDgn+FgYKAhH+CgH+AgoB/gIOAf4CDgH9/g4B/f4OAfoCDfoCCg32Eg4N9iYKCfYuBgn6Lf4KAiX2CgH+Ag4B/gYOAf4GDgH+Ag4B/f4OAf3+EfoJ+hH2IfoR9jn2DfZJ9gn6SfIKAj3uCf4CBg4CAgoOAf4KDgH+Bg4B/f4R/gX6FfoV8hHyMeoR8k3iDfJd4gn6XeIKAk3mCf4GBg4CBgoOAgIKDgICBhICAf4R/g36FfIp7hXqRdoR6mHSDe5t0gn2adoKAlXiCf4OAg3+CgYOAgoGEgIGAhICCf4V+hn6Feo55hXeWdIR3nHGDeZ1xgnybdIJ/lneBfoaAg36GgYN+hYCDf4R+hH+EfYV8in6Hd5N3hHSacYR0nm+Dd55wgnubdIF/lXiBfImAgnyIgIJ8h3+DfIh8g3yKeoV5kXmFdJdzhHOcb4N0nm6CeJ1xgXyZdYF/lHmBfImAgXyJgIF6iX6BeYp6gniOdYJ2lHKDdJlvgnWcboJ3nW+BeptzgX2Xd4GAknuBf4qAgH6LfoB8i3uAe413gHmRc4F4lW+BeJlugXibb4F6m3KAfJh1gH+UeYCAj32Agox/f4KMfH+Ajnl/f5B1f32Tcn98lnCAfJhwgH2ZcYB+mHSAf5V4gICRe4CBjX6AgICAgoCAf4KAgH+DgIB/g4CAgIOAgIGDf4CDg3+Ag4J/gYOBf4GCgX+BgYF/gYCBgYF/goGAf4KBgH6DgH9+g4B+gIN/foKDfoCFg3yCh4J8hIaCfIaEgnyGgYF9hX+CgIKAgoCBgIKAgH+DgH+Ag4B9gYN/foKDfYGEg3uFhIN6ioOCeo6BgnuOfoJ8jXyCf4OBgn+CgYKAgIKDgH+Cg4B+gYN/f4GEfYOAhHuKfoN6kX2DepZ7gnuWeoJ9lHmCfoSBgn6Dg4J/goSDgICEg4CAgoR/goCEfYh9hHuQeYR5mHaDep11gnuddYJ9mnaCfYWCgn6EhIJ/g4WDgIOFg4CDg4R+hn+EfI16hHmVdYR4nXKDeaFwgnuhcoJ9nnSCfYeBgn2HhIJ+hoWCf4aEg3+HgoN9i36EepJ5hHeacoN2oG6Dd6RtgnqjcIJ9n3OCfImBgXyJg4F9iYOCfomCgn2MgIN7kHyDd5d2g3WdcIN1omyCd6Rsgnqib4J9nnOCfIqBgHyKgoB8i4GBfIx/gXuPfIJ4lHiCdZpzgnSfboJ1omyCd6NtgXuhcIF+nHWBfIqAf3yLgH97i3+Aeo58gHmReIF3lnSBdptwgXWfboF3oW2BeaBvgXyec4F/mneBf4qAfn6Kf359jH1/fI55f3qSdX95lnKAeZpvgHmdboB6nm+AfJ1ygH+adYCBlnmAg4p/fYOLfX6BjHp+gI93fn+SdH5+lXF/fZlwf32bcH9+m3KAgJl1gIGWeICCk3uAgICAgYCAf4GAgH6CgIB/goCAgIN/gIGDf4CDgn6Ag4J+gYOBfoGCgX6BgYF+gYCBgIJ/gYCCfoKBgX2CgIB9goB+f4N+foKDfX+FgnuBh4J6hIaCeYaEgXmGgYF6hn+Cf4V/gYCEfoKAgn6CgH9/gn99gYN+fYODe3+Fg3mEhoJ3iYSCd46CgnePf4J4j3yCfoeAgX6FgYJ/goKCgH+Dgn99g4N+fYSDe4GDg3mIgYN3kH6DdpZ8gneZeYJ4mHiCfIeCgX2GhIF+g4aCf4CHgn9+hoN+gISDfIWAg3mOfIN3l3iDd551g3egdIJ5n3WCe4eCgXyGh4F9hIqBf4KLgn+BiYJ+hIWDfIp+g3mTeIN3nXODd6Nwg3imcIJ6pHKCeoaDgHuGiIB9hIuBfoSLgX6FiYJ9iISDe499g3iYdYN2oG+Dd6ZtgniobYJ7pnCCeoaCf3uGh398hYmAfYaKgH2Ih4F7jYGCeZN6gnebc4J2om2Cd6ZrgnmobYJ8pnCCeoWCfnuFhX58hod/fIiGf3uLg4B6kH6BeJZ3gXaccYF2om2BeKVsgXqlboF9o3KBfISBfXyFg318hoN+fIiCfnuMfn95kXqAeJd0gHeccIB4oG2AeqJugXyicIF/oHSBf4OBfH+EgX1+hYF9foh+fX2Me357kXd/e5Zzf3uacIB7nnCAfZ9xgH+edICBnHeAhIOAfIOEf3yDhX59goh7fYCMeH6AkHV+f5Rzf3+Ycn+AmnN/gZt1gIKad4CDl3qAgIF/gYCAfoGAgH6BgIB+goCAf4J/gICDfoCCgn6Ag4J9gIOCfYGCgX2BgYF9gYCBgIN/gYCDfYGAgnuCgIB8gn9/foJ+foGCfH6EgnqAhoJ4g4aCd4WFgXeGgoF3hoCCf4d/gX+GfYF/g3yCgIB9gn99f4J9fIKCen2FgniBhoJ1hoWCc4uDgnOOgIJ0j32CfYqAgX6HgIF/hIGBf3+Cgn97g4J9eoSCe32Fg3iDhIJ1i4GCc5J+gnKXe4JzmHmCe4qCgXyIhIF9g4eBf36IgX97iYJ+eoiCfH6Fg3mHgYN2kXyDdJl4gnSfdYJ1oHWCeYiDgHqGiYB8go2Bfn6PgX97joJ/fIuCfIKFg3qLfoN3lneDdp9zgnakcYJ3pnGCeIWEf3mDi4B7gJCAfX6TgH59kYF+f4yCfIaEgnqPfIJ4mnSCd6JwgnenboJ5qG+CeIGEf3mAjH97fpF/fX6TgH5/kYB9gouBe4mDgXmSeoJ4m3KCeKNugnmnbYJ7qG+CeX2Efnp9in57fY9+fH2Qf32Ajn98hYiAe4uAgXmTeIF4m3KBeaFvgXulboF9pnGBe3qDfXx6iH18e4t9fX2Mfn2BiX58hoR/e4x+gHqTd4B6mnOAe59xgX2hcYGAonSBf3iCfH95hnx/eod9f32HfX6BhX5+hoF+fYx8f32SeH99l3WAf5t0gICddoCCnXiAg3iBfIN4g3yDeoR9g32EfYKBgX6Bhn9+gYt8f4GQeX+ClHh/gpd5gIOZeoCEmXyAgIF/gYCBfoGAgH2BgIB9gn+AfoJ/gH+CfoCBgn2AgoJ9gIOCfICCgXyBgoF8gYGBf4R+gX+DfIF/gnqBf4B6gn9/e4J9fn6CfH6Cgnl/hIJ3gYWCdYOFgnSEg4F0hYGBfoh+gX6HfIF/hHqBf4B6gn98fIJ9en+CenqDgnd9hYJ0goWCcYaEgnCKgoJwjH+CfIx/gX2Jf4F+hX6Bf39/gX95gYJ+doOCe3eFgnd8hYJ0g4OCcYuBgm+RfYJvlHuCeoyBgXuJg4F9hIaBf32IgYB3iYF/dImCfXaIgnl8hYJ2hoCCc5B8gnGXeYJxnHeCeIqDgHmGiYB8gY6AfnqRgYB1koGAc5CCfnaLgnt+hYJ4iX6CdZR4gnScdYJ0oXOCdoSFgHiBjYB7fZSAfneYgIB0mIGAc5SBf3iNgnyBhYJ6jHyCeJd2gnefcoJ4pHGCdn2Gf3h7kH96eJh/fXWcgH9zm4B/dZaBf3qOgX2DhIF7jXuCepd1gnqfcYJ7pHGCd3eGfnh1kH56dJd/fXKbf35zmn9/dpWAfnyNgH2EhIF8jnuBfJZ2gXydc4F+oXOBeXGFfnpxjn58cJR+fXGYfn5zl39/d5J/fn2LgH6Fg4B+jX2AfpR4gX+adoGBnneBfW2Efn1ui35+bpF+f3CTfoBzk36Ad49/gH2Kf4CEhICAi3+AgZJ8gIKWe4CEmXyAgWyDfoFtiX6Cbo1+gnCPfoN0j36DeI1/g36Jf4OEhn+EioOAhI+BgIWSgYCGlYGAf4F/gX+BfoF/gH2BgIB8gn+AfYJ/gH6DfoB/g32AgYN9gIKCfICCgnuAgoJ7gYGBfoR+gX6Ee4F/gniCf4F3gn9/eIJ+fXuCfH1+gnl9gYJ3f4OCdYCEgnOCg4Jyg4KCfYl+gX6IeoF/hXiBf4F3gn98eIJ+eXuCe3h/gnh5goJ0fYSCcYGEgm6FgoJtiICCfI1/gX2LfIF+hnuBgIB7gYB5fYJ/dICCfXKCgnl1hIJ0eoSCcYGCgm6IgIJsjX2Beo+AgXuMgYF9hYKBgH2EgYF1hoGBb4iCf26IgntyhoJ3eYSCc4OAgnCLfIJuknqBeI2CgXmJh4F8goyBf3mPgYJxkYGCa5GBgWuOgn5wioJ6eYSCdoR+gnSOeYJzlneBdoeFgHiDjYB7fJWAfnSagIFtm4GDaZqBgmqUgYBwjYF9eoWCeoV9gXiQeIF3mHWBdX6GgHd7koB6dpuAfm+hgIFqooCCaJ+AgmqYgYFxj4F/e4WBfYZ9gXyQeIF8l3WBdXWHgHdzk4B6b56AfWukgIBopYCCZ6GAgmuagIFykIGAe4eBf4V/gX+OeoF/lneBd22HgHhsk4B7aZ2AfWejgIBmpICBaKGAgmyagIJzkYCCe4mAgYSCgIKMfoCDk3uAeWiGgHpnkYB8Zpp/fmWgf4BmoYCCaJ+Ag22ZgINzk4CDe4yAhIOGgIWKg4CGj4GAfWWFgH5lj4B/ZZeAgGWcgIJnnoCDap2AhG+ZgIV0lYCGe5CAh4GMgIiHiYCJjIeAf4F/gX+BfYF/gHyBf4B7gn+Ae4J/gHyDfn99g35/f4N9gICDfICBg3uAgYJ6gIGCfYV+gX6EeoF+g3aCf4F1gn9/dYJ+fXaDfXx6g3p8fYN4fYCDdX6CgnOAgoJxgYKCfIp9gn2JeIJ+hnWCgIJzgoB9c4J/eXaCfXZ5gnp2fYJ2eICCcnuCgm9/goJsgoGCe49+gXyNeoF+iHeCgIF2goF6d4KBc3qCf299gntvgIJ3coKCcniCgm5+gYJrg3+BepJ/gXuPfoF+iH6BgX9/gYN1gYGDbYOBgmiFgn5phYJ6bYSCdXWCgnF9f4FuhH2BeJGBgXqNhIF9hYeBgXuKgYRwjYGFZ46BhGOOgYFki4F9aoeBeXOCgXV8foFzhXuBdoyEgXiIi4F8f5GBgHWWgYNqmYGGYpmBhl+WgYRhkYGBaIqBfXKDgXp8foF4hnqBdISGgXZ/kIF6eJqBf26ggINlo4CGX6KAhl2egYVgloGDaI2BgXKFgX98foF9hXqBdHmHgXZ2lIF5cJ+BfmingIJhqoCFXaiAhl2igIZgmoCFaJCBg3GHgYJ7gYGChHyBdHCIgXZtloF5aaGBfWOpgIFfrICEXKqAhV2lgIZhnICGaJOAhXGLgIV6hYCFgoCAdWmHgXdnlYF6ZKGBfWCogYBerICDXaqAhV+mgIZjn4CHaZeAh3GQgIh5ioCJgIaAd2WHgnljlIF7Yp+BfWCmgYBfqoGDX6qAhWGmgIdmoYCIa5uAiXKVgIp4kICMf4yAf4F/gX+BfYF/gXyBf4B6gn+AeoN/gHqDf397hH5/fYR9f36EfH+AhHuAgIN6gIGDfYV+gX2EeYJ+g3WCf4Jygn+AcYJ/fnKDfnx1g3x7eYN5e3yDdnx/g3R9gYNyfoGDfIt9gn2Kd4J+h3KCgINvgoF+boKAenCCf3Zzg3x0eIN4dHyDdHZ/g3B5gINtfIGCe5F9gnyPd4J/inOCgYRxgoN8cYKDdHOCgW53gn5re4J6bH6CdW+AgnB0gIJseICCepV+gnySe4F/jHiBgoN4gYV4eYGGbnyBhWZ+goJjgYJ9ZIKCeGiBgnNvgIJvdX+BeJaAgnuSgIF+ioCBgn+CgYZyhYGIZ4eBiF+IgYVciIGBXoeBfWOEgXhrgYF0c36Bd5OCgXmOhoF9hYqBgXmOgYZskoCJYZOBilmTgYhXkIGFWoyBgWCGgX1pgYF6cX2BdIyEgneHjIF7fpSBgHKagYVmnoCJXJ6AilacgIpUl4GIWJCBhV+JgYJng4F/cH6Bc4KGgnV+koF5dpyBfmujgYNhp4CHWaeAilSjgIpUnICJV5SAh16MgIZnhYCEb4CAcniHgnR1lYJ4bqCBfWWogYFdrICGV6yAiFSogIpUoICKWJiAiV+QgIhniICIb4OAcXCIgnNtloJ3aKKBe2KqgX9cr4GDV66AhlWqgIhXpICJW5yAimGUgItojYCLb4iAcWuHgnNploJ2ZaKBemGqgX5cr4GCWq+AhVmsgIdapoCJXqCAi2OZgIxqkoCOcI2AfoF/gX+BfYF/gXuBf4B6gn+AeYJ/gHmDf396hH5/e4R+f32FfX9+hXx/f4R7f4CEfIV9gX2EeIF+hHSBf4JwgoCAboKAfm+Df3xxg317dIR7eniEeHp7hHZ7foRzfICEe4t8gXyKdoF+iHCCgIVsgoGAaoKCe2uDgXdug35zcoN7cneDd3J7g3N0fYNwdn+De5J8gXyQdYF/jXCBgodsgYR/a4KFd22ChG9wgoJqdYN+aHmDeWl8g3RrfoNwb3+Ce5d9gXyVd4GAj3OBg4dxgYZ8coGIcXSBiGd3goVheoKBX32CfGB/gndjf4JyaH+Cepp+gXyXe4F/j3mBhIV5gYh4e4GKa36Bi2CAgYlZgoGGV4OCgViCgnxdgYJ3Yn+BeJmAgXqVgIF+jIGBg4CEgIhyh4CLZYmAjVqKgYxTioGJUYiBhVOFgYFYgoF8X3+BdpWCgXiQhoF8h4uBgnqPgIdskoCLX5SAjlWUgI5PkYCMTo2BiVGIgYVWg4GCXYCBc42EgXWIjIF6f5OBf3OZgIVnnYCKW56AjVKcgI5Ol4CNTZGAi1GLgIhWhYCGXYGAcIWGgXOAkIF3eJmAfW2ggIJipICHWaSAi1KhgIxOnICNT5WAjFKOgItXh4CKXoKAbnyGgXB4k4F0cp2AeWmlgH9gqICEWaiAiFOlgIpRn4CMUpiAjFWRgIxaioCNYIWAbHaHgW5zlIFybp+Ad2emgHxhqoCAW6qAhFengIhVooCKVpuAjFmUgI1ejoCPY4iAfoF/gH6BfYB/gXuBf4B5gYCAeIKAgHiDf4B4hH9/eoV+f3uFfn99hX1/foZ8f4CFfIR9gX2EeIF+hHOBf4NvgYCBbYKAf2yDgH1uhH97cYR9enWFe3l5hXh5fIV2en6Fe4t8gXyKdYF+iW+BgIZqgYKCaIKDfWiDg3hqg4F0boR+cXOEe3B3hHdwe4R0cX6Ee5J8gX2RdIF/jm6BgolpgYWCZ4KGemiChnJrg4Vrb4OBZ3SEfWV4hHlmfIR0Z36De5h8gX2WdYGAkm+BhItsgYeBa4GKdm2CimtwgoljdIOFXXiDgVt7g3xcfYN3Xn6De519gX2ad4GBlHOAhYtxgIl/coGMcXSBjWV3gYxbe4KJVX2ChVN/g4BUf4J7Vn+Cep5+gHybeoCAk3iAhYh4gIp7eoCNbH2Aj19/gY9VgYGMUIKCiE6CgoRPgIJ/UX+CeJ1/gHqZf4B+kH+Ag4SBgIl2hH+NZ4aAkFuHgJBSh4GPTIaBi0uEgYdMgYGET3+BdJiBgHeUhIB7i4d/gX+Kf4dxjX+MZI9/j1iOgJBQjICPTImBjUuFgYpMgoGHUH+BcZKDf3ONiX94hY5/fXqSf4NtlX+IYZV/jFeUf45RkICPTYyAjk2HgIxPgoGKUn+BbYuEf2+HjH9zf5N+eXWYfn9rmn6EYZp/iFmXf4tTk3+NUY2AjVGHgI1TgoCMVn+AaYSFfmyBjn5ve5Z+dXObfnpqnX6AYpx+hFyZfohYlH+KVo5/jFaIgI1Yg4COW3+AfoF/gH6BfYB/gXuAf4F5gYCAeIKAgHeDgIB4hIB/eYV/f3qGf398hn5/foZ9f3+GfIR9gHyEeIB+hHOAf4NvgYCCbIKBgGuDgX1shIB7b4V/enOFfXl3hnx5e4Z6eX6Ge4p8gHyJdYB+iW+BgIdqgYKEZ4KDf2eDhHpohIN1bISBcnGFf3B2hXxveoV5b32Fe5B8gH2QdIB/jm2AgotogYWFZoKHfmaCh3Zpg4dubYSEaXKFgWV3hX1ke4V5ZH6FfJd8gH6Wc4CBk22AhI5ogYiGZ4GKfGiCi3Fsg4pocISIYHWEhFx5hIBafYR7WX+EfJ18gH6bc4CCl22AhpBqgIqGaoCNemyBjm1wgo5idIOLWnmEiFR8hINSfoR+UX+DfKF8f36fdX+CmXB/hpBuf4uFboCOd3GBkGl1gZBeeYKOVXyDilB+g4ZNf4OBTX+DeqN9f3ygeH+AmXR/hY9zf4qCdH+OdHeAkWd6gZFbfIKQU36CjU5/g4lLf4OES36Cd6J+fnmee359l3p+gox6foh/e36NcX1/kGV+gJFaf4GQU3+Cjk5+gopMfYKHTHyCc5+AfXWbgH15k4B9f4iBfYR8gX6JcIJ+jWWCf49bgYCPVX+BjVF9gYtPe4GJT3qBbpqBe3CWg3t0j4V7eoWGfIB6hnyFb4Z9iWaEfotegX+MWX6AjFZ7gItUeYGKVHiBaZSCeWuQhXlvioh6dYKJenp5iXuAcId8hGiEfYdigX6JXn1/ilt5f4tadoCLW3WAgICAg4CAf4OAgH+DgICAhICAgYSAf4KEgICEg4CAhoOAgIWCgIGEgYGBg4CBgIGAgX6Ag4F+f4OAfn+DgH6Ag4B9goR/fYaDfn6Lg36BjYN+g4yCgISJgYKEhoGDg4OAgXt/goF7f4OBe4CDgHuBg4B8goN/e4aEfX6LhHyEjoN9iY2Df4qJgoKJhoGEh4SBgXiAg4F4f4OBeH+DgHp/hIB7gIV+fIOFfIGHhXuIiYR7j4mDfpGHgoGPhYGEi4SBgXd/g4F3foSAeH2EgHl9hH98foZ+f4GHeoWDhnmOhIV5loSEfJeEgn+UhIGEjoOBgHh/hIB4fYSAeHuFf3p6hX99e4d8goCId4t/h3WVf4Z1nH+EeJyAg32XgoGCkIOBf3p/hH96fIV/enqGf3t4hn9/eoh6h3+Jc5J9iG+ceoZwoHuEdZ9+g3uYgoGBkISBfoB/hX6AfIV9gHmGfYB2iH6DeIp4jX+Mbpp6iGuhd4Zto3mEc599g3qYgoGAkIWBe4d/hXqHfIZ5h3mHeIh2iHmNdotzl3iKa6B1h2qkdYVto3mEdJ9+gnqYhIGAkIeBeox/hXiLfYV2jHqGdI51h3KUcYdunXCIbKJxhm2kdYRxonqDd52AgnyWhYGBj4iAfJB/hHqQfIR4kXiEdZR0hXKZcYVxnm+FcaJyhHOjd4N2oH2Ce5uCgX+Uh4GCjYmAgJN+g36UeoN8lXeDeph0g3ibcoN3n3KDd6B1gnmgeoJ7nH+BfpeEgYGRiICDi4mAgX+AhIF/gISBf4GEgX+ChIB/hISAf4aDf4CHgn+AiIJ/gYeBgIGFgICBg4CBgYGAg3yAg4J8goSCfIOEgXuGhIB8ioR+fY+DfYCSgnyDkoJ9hY+BfoaLgYCGh4CChYOAg3iBg4N4g4OCeIaEgXiJhH95jYR9fJGEeoKTg3mIk4N6jY+CfI+LgX+OhoGCi4OBgnaBg4J2hIOBdoeEgHaJhH55i4V7fo2FeYeOhHeQjYN4l4qCe5mHgn6WhIGCkoKBgXWBg4F1g4SAdoWEf3iGhX18h4V6g4eGd42HhXWYhYR1n4ODeKGCgn2dgYGCl4GBf3eAhH93gYR/eYGFfnyBhXuCgYZ4ioGGdJWAhnGgfoVypn2Edad9gnuif4GBmoCBfXx/hH18foR9fn2FfIJ8hnqJfIZ1knyHcJ18hm2meYVuq3mEcqp6gnmkfYJ/nICBe4N/hHuEfIR6hnmFeYp3hneRd4Zym3iHbKR4hmmrdoVrrXaEcat6gnikfoJ/nIGBeYp+hHiLe4R3jXeFdpJ0hXOZc4ZuonSGaql0hWitdIRrrXaDcql6gnmjf4F/m4OBeZB/g3eRe4N2k3eEc5hzhXCecYVtpXCFa6txhGutc4NvrHeCdad8gnuhgYGBmYWBe5R/gnqVe4J4l3eDdZtzg3KgcINwpW+DcKlxg3KrdYJ1qXmCeqR+gX+dg4GDloaAgZZ+gX+XeoF9mXeCe5xzgnmgcYJ3pHGCd6Zzgnmmd4F8pHyBf5+BgIKZhYCEk4eAgoCAgoKAgYKBf4KCgX+DgoB/hYKAgIeCf4CIgX+BiIB/gYeAf4GFf4CBg3+AgYF/hH6BgoN9g4KCfYaCgXyKgoB9j4J+fpOCfIGVgXuElIF7hpGAfIiMgH6Ih4CAh4OAg3uCgYJ7h4KBeouCgHmQgn16lYJ7fpiCeISZgneKloF3kJKBeZKMgXySh4B/j4OBgXmDgYF4iYKAeI6CfniTg3t7loN4gZeDdYmVg3STkYJ0m4yCd56HgXqdg4F/mYCBfniDgn54iYJ9eI6CfHqSg3p/koR2h5GEc5KOhHGdiYNypYSCdaiBgnmmf4F/oH6BfHmDgnx6iIJ7e4uDen+NhHiGjYR0j4qFcJuGhG6mgYRvrn2Dcq97gnise4F+pXyBeX2Cgnl+hIJ5gYaDeIaHhHWOhoRxmIOFbaN/hWute4Rss3iDcLN4gneveoJ+p3yBd4OAgneFgYJ3iIGDdY6Ag3KWf4RuoHyEaqp5hGixdoRqtXWDb7R2gnaveoJ+p32Bdol/gXaLfoF1j3yCc5V6g3CdeYNspXeEaa11g2izdINrtHSCcbJ3gnite4F/pn+Bd49/gHeQfYF1lHqBc5l3gm+gdYJsqHODa65zgmuyc4JvsnWCda95gXuqfYGBo4GBe5J/gHqUfIB4l3mAdpx2gXOhc4FxqHKBcKxygXKvdIF1rniBeqt8gX+mgICDn4OAgpR/f4GVfH9/mHh/fJx1gHqhc4B5pXOAeal0gHqqd4B9qXuAgKZ/gIOhg4CGm4WAgoCAf4KAgYCBgIKAgYCDgICAhYB/gIeAf4CIgH6BiH9+gYd/foGFfn6Bg35/gYF/g4CBf4N/g3+Cf4aAgX6KgH9+j4B9f5KAe4GUgHmElH95hpF/eYiMf3uIh399iIN/gn+Cf4F+h3+AfYyAfnySgHx8loB5fpqAdoOagHSJmIB0j5OAdZONgHiTh4B7koKAfn6Ef359i399e5KAfHqXgHl8moF2gJuBc4iZgXGSlYFxmo6Bcp+IgHagg4B6nX+BenyFf3p8jYB6e5SAeXyZgXd/moF0hpmCcZCUgm+bjoJvpYeBcaqBgXWrfoF6p3yBd3yFgHd8jYB3fZSAdn+XgXSFl4JxjZSCbpmOg2ylhoJtroCCcLN7gXWyeoF7rnqBdH2EgHR+i4B1gJGBdIWTgXKMkoJvlo6DbKGHg2qsgINrtHuCb7d4gnW2d4F8sXmBc4CDf3OCiIBzhYuAcouMgW+Ti4JsnYeCaaeBg2iwfIJqtniCb7h2gna2d4F9sXqBc4SCf3OGhH9yioaAcZCGgG6YhIFroYGCaat9gmmyeYJrtneCcbd3gXi0eYF/r3yBdYiBfnWKgn90joJ/cpSBgG+bf4Bto3yBbKt6gWyxeIFws3eBdbN5gXuwfIGBq3+Be4uAfnqMgH54kH9+dpV9f3Sce39yo3qAcql4gHOueIB2r3qAe658gICrgICFpoKAgoyAfYGOf36AkX1+fpZ7fnyben97oXl/e6Z5gHype4B+qn2AgqiAgIWlhICIoYaAgYCAfYGAgH2BgIF+gICCfoCAhH5/gIV/foCGfn2Ah359gYZ+fYGEfn2Bg35+gYF+goKBfYKBgn2BgIV+gH+Ifn5+jH58f49+eoCRfniDkX53hY9+d4eLfniIh395iIN/f4OCfX+Chn1+gIt+fX6Pfnt9lH54fpd/dYGYf3KHln9xjJJ/cpCNf3OSh392k4J/e4OEfXuCi317f5F+eX2Wfnd8mn90fpt/cYSaf2+Nln9ulZB/b5uJf3Geg4B1n3+AdoKFfXeAj313fpZ+dnycf3R9nn9ygZ2Ab4mZgG2UkoBtnouAbqaEgHGpfoB2qXyBcoCGfXJ/kX5zfpp+c36ff3KAoIBwh5yAbpCWgWycjYFsp4WBbq5+gXKxeoF4sXmBb36Gfm9+kX5wf5p+cIGef3CFnoBujZqBbJeSgWujiYFrrYGBb7N7gXS2eIF6tXiBbn2Ffm5+j35vgJd+b4Sbf26KmoBskpWBap2OgWqnhoFssH6BcLV6gXa3eIF8tXmBbn6EfW9/jH5vgpJ+b4eVf22OlIBslpCAa6CKgWupg4FusH6BcrR7gXm0eoF/s3uBcn+DfXKAiX1yhI1+cYmPfnCQjn9umIuAbqGHgG+ogoByrX+Ad7B+gX2wfoGDrn+BeYCCfXiChn13hYl9doqKfnWRin90mIh/dJ+Ff3alg4B5qoKAfauCgIKrg4CHqYSAgYGBfYGDhH2AhoZ9foqHfn2Qh359l4Z/fZ2Ff36hhX+BpIWAhKaHgIiliICLo4mAgYGAe4GBgHuAgIB7gICBfH+Agn1/gIN9foCEfX2AhX18gYR9fIGDfXyBgn18gYF9gIOAe4CDgXt/goJ8foCEfH1/h3x7f4p9eYCMfXeBjX11g4x9dYWJfnWGhX52h4J+fYeBe32FhHt8g4d8e4CKfHp+jn13fZF9dH+SfXKDkn1wiI9+b4yLfnCPhn5xkYJ/eIiDe3iGiHt4g418eH+SfHZ8lX10fJd9cX+Xfm6FlH5tjY9+bJSJfm6ZhH9wm39/coiFe3OGjXx0gpV8dH6afXN7nX1yfJ1+b4Gafm2JlH5sk41/bJyGf26igH9ypXx/bYaGfG6EknxwgZt8cX2hfXF8pH5wfqF+boScf22Ok39smYp/bqOCf3GpfYB1rHmAaoKHfGuBlHxsf599bn2mfW59p35ugaR/bYmcf22Tk39tnomAcKeAgHSte4B5sHmAaH6HfGl+lX1rfaB9bH2nfW1/qH5thaR/bY2cf22WkoBvoIiAcqmBgHeufIB9sXqAaXuHfWp7lH1re559bX2kfm2BpX5th6J/bo+af2+YkX9xoYmAdaiDgHusf4CBrn2AbniGfW55kX1vepp9b32gfXCCoX5wiZ5+cZCYf3OYkX92n4uAeqWGgICphICFqoKAdXaFfXV4jn11epZ9dX2bfXWDnH52iZp+d5CXf3mXkn98nY5/gaGLgIWkioCKpYmAfnaEfX53jH1+epJ9fn6WfX6CmH5+iJh+f46Xf4GUlX+EmZN/iJyRgIuekICPn4+AgIGAeICBf3mAgX55f4B+en+Af3t+gIB7fYCBfH2Agnx8gIJ8e4CCfHuBgX17gYB9foV/eX6Efnl+g355fYF/enyAgHt7f4J7eX+EfHaAhnx1gYZ8c4OFfXOEg31zhYF9eoqAeXqIgHl6hoF6eoKDenl/hXt3fYh7dX2KfHJ/inxvgol8boaHfW2KhH1ujIF+dY6BeXWMhHl2h4d6doKKenZ9jXt0eo97cnqQfG9+jnxthIt9bIqHfWuQg31slH9+b4+DenCNinpxh5B6c4GUenN7l3tyeJh7cXmWfG9+kn1thox9bI6GfW2VgX5vm3x+aY6FemuLkHpthZh6b3+ee3B5oXtxd6F8cHidfG9/ln1viI19b5KFfnGaf35zoHt/ZYmHe2eHlXtpgqB7bHyne254qnxwdqh8cHmifXCBmX1xio9+cpSGfnWdf395o3t/Y4OIe2WBmHtnfaV7anmtfG13sHxvd659cHumfXGCnH5zjJF+dpWIfnqdgX9+o31/ZHyJfGZ7mXxoead8a3evfG12snxveLB9cXypfXOEn352jJR+epWLf36chX+EoYF/aHaIfGl2mHxrdaV8bnSufHB1sX1yeK99dH2pfXeEoX56jJh+f5OQf4SZi3+JnoeAb3KIfHBylnxycqJ8c3OqfXV1rn13eK19eX6pfnyEo36Aip1/hZCXf4qWkn+OmY6AeXCHfXlwlH16cZ99e3KmfX11q31+eat+gX6qfoSDpn6HiaJ/i42df5CSmYCUlZaAf4F/dn+BfnZ/gX13f4B8d3+AfHh+gHx5fYB9en2Afnt8gH97e4B/fHuAf3x6gH98e4Z+dnyFfHZ8hHl3fIJ4eHyBeHh6f3l5eX57end+fXt1f357c4B/fHKCf3xxg359d41/d3iLfHd4iXt3eYV6eHmAenh4fXx5dXt+enN7gHpwfYB7boCAfGyDf3xshn19cZOAd3KRf3d0jIB3dYaAeHZ/gXh2eoN5dHeEenF3hXpve4R7bH+BfGuEf3xriX19bJeCd22UhXdvjYh3coWKeHR9jHh0do15c3ONenJ0i3pweId7bn+DfG2Gf3xujHx9ZpeEeGiTi3hrjJF4boOWeHF5mXlzcpl5c2+XenNxkntyd4x7cn6FfHKHf31zjnt9YpOGeGSPkXhniJt4a3+ieW92pnlyb6V5dG2henRvmnt1dpF8dn6IfHeHgX16j3x+X4yIeWGJl3llgqN5aXqseW5ysHlxba96dGype3ZvoHt4dpZ8en6MfX2HhH2Bjn9+X4SJemGBmnple6l5aXWzem5vt3pya7Z6dWywe3hvpnx7dpx8f32RfYOGiX6HjYN+Y3uKemV5nHpodat6bHC1enBsunp0a7l7eGy0e3xvq3yAdaF9hH2YfoiEkH6Niop/aXSJe2tym3ttcKp7cW21e3Rrunt4a7t7fGy2fIBwr32Fdad9iXyffo6Cl3+Th5F/cm+Je3Numnt1bah7d2yze3pruXx+bLp8gm64fIZxs32Kdq1+j3umf5SAoH+YhZqAfoF/cn6BfXJ+gXtzfoF5dH6AeXV+gHl2fYB5d32Aenh8gHt5e4B8enqAfXt6gH17eYd9cnqGeXN6hXRze4NxdHuBcHV6f292eX5xd3d9c3h1fXV5c353enF/eHtwf3l7dI99c3WOeHN3i3NzeIdwdHmCbnV4fm92d3pwd3V4cnhyeXV5b3p2em18d3prfnh7b5h+c3CVenNzkXZ0dYp0dHeCdHV3enR2dnV1d3Ryd3hyc3h5b3V4eWx5eHprfHh7aZ5/dGuafnRulH10cop9dHWAfnV2dn91d29/dnVsf3dzbH14cXB8eXB1enpuenh7ZKCBdGachHRqlId0b4iJdHN8i3V2cYx1d2mLdndmiHd3Z4R5dmyAeXVyfHp1eHl7YJ6EdGKZi3RmkJF0bISXdHF3mnV1bJp2eGWXd3liknh6ZIx5emmFentwf3t8dnt8XZeGdV+TknVkipx1an6jdW9yp3V1aKd2eWGjd3tfnHh+YpN5f2eLeoFug3uDdX58XI6IdV+Kl3VjgqR1aXetdW9tsnZ1ZLF2el+sd35epHiBYZp6hGaRe4dtiXyKc4N9XoSJdmGBmnZleql2anGzdnBpuXZ2Yrh3e16zeIBeq3mFYaF6iWaYfI1sj32Rcol+Y3uKdmV4nHZpc6t2bm22d3NmvHd5Ybx4fl+4eYRfsXqJYqh7jWaffZJsl36XcpB/anWKd2xznHdvb6t3c2q2d3hmvXh9Y755gmG8eohitnuNZK58kmimfZdtn3+ccpeAfYF/bH2BfGx+gXltfoF3bn6AdW9+gHRxfoB1c31/dXR8f3d2e394d3t/eXh6f3t5eId8bHiHdm15hm9teoRqbnuCZm97gGVxen5mcnh8aHR3e2t1dHtudnN8cXdxfHR4c5F8bXSQc212jWtueIllbnmEYW95f2BxeXphcnd2ZHR0dWd1cnRrdm91bndtdnF4bZt8bW+YdG1ylGxudY1nbniFZG95fGNweXRkcndvZ3N1bGl1cmxsdm9tbndtb3F4aKN9bmqfd25umXJuco9ubnaEbG95eGxwem5tcnlnbnN4Y291dWNwdnNlcXdxaHJ4Y6d+bmajfG5qmnpucI55bnWAeW95cnlwe2d5cnxfeHN7XHd1elx2dnledHd3YnR4X6eBbmKigm5nmIRubYuFbnN7h295bYdwfGGGcn5Zg3N/Vn91f1Z7dn9ZeHh/XnZ5XKKDbl+diW5kko5ua4WSb3J1lW94Z5VwfVyScoFVjXSDUod1hFOBd4VWfHmGW3l6W5qFb16Vj29ji5hvan2eb3FvoXB4YqFxflidcoJSl3SGUI92iVGIeItVgXqNWn18XJCHb1+LlG9kgp9vananb3Jqq3B5X6pxf1emc4RSn3WJUJZ3jVKOeZBVh3uTWoJ9X4aIb2KCl29meqRvbHGscHNnsXF6XrBygVesdIZTpXaMU514kVSUe5VXjX2ZXId/ZH6Ib2Z7mG9qdaVwcG6vcHZmtHJ8X7Rzg1qxdYlXqnePV6N6lFibfJlbk36eX42AfYF+Yn2BemN+gXdkfoF0ZX6AcWd+gHBpfoBwa31/cW19f3JvfH90cXt/dnJ7f3hzd4d7Y3iHcmR5hmpkeoViZnuDXWd8gFppe35aa3p7XG14emBvd3lkcXV4aXJzeG1zcpF6ZHOQbmR1jmNleIpaZnqFVGd7f1Fpe3pRa3l1VG13cVlvdW9ecHJuY3JwbmlzbZx5ZG+abWRylmJldpBZZnmHU2d7fVFpe3RSa3tsVW15Z1lvdmRecHNiY3JxYmhzaaV6ZGuibmVvnGRldJNdZniHWWd7elhpfW1Za31jW218XF5velhicHdXZnJ1V2pzZat7ZGencmRsn2plcpNlZXeEYmd8dWJof2ZiaoBbZG2AU2Vvfk9ncXxNaXN7Tmx0Ya19ZGSod2RpnnJlcJBvZXaAbmZ8b25ogGBta4NUbW2DTG1vg0htcoJGbXSBR251X6p/ZGKlfWRnmnxkbot7ZXV6e2Z8aXpogVp4a4VPdm6HR3RwiENyc4hCcHWIQ3B3XaSBZGCeg2Rmk4VkbYWGZXR0hmd8ZIVpgleCbIZMf26JRXpyjEJ2dI1Bc3eOQnJ5XZuDY2CViGRli41kbH6QZXRvkGd7YY9qglWLbIdMhnCMRoBzj0N7dpFDd3mURHR7XpGEY2GMjGNmhJNkbXiXZnRrmGh8X5Zqg1WRbYhOi3GOSYV0kkd/eJVHenuYSHd+YYmFY2SFj2NofZZkbnSbZnVqnGh8YJprg1iVbopSj3KPT4l2lE2CephNfX2cT3qAgICAgYCAf4GAgICCgH+AgoB/goOAf4SDgH+Gg4CAh4OAgIeCgYCGgYKAhIGDgIOAgX6AgIF9f4CBfYCBgH2CgoB9hYJ/fIuDfn6Qg36Ak4N/gpGDgoONgoSDioGGgoeAgnh/f4J4f4CBeICBgHmCgX96hYJ+eouDfH2Sg3yDlYR9h5SDgYiQgoSGjIGIhImAg3N/gIJzfYCBdH2BgHZ+gn95gYR9eoeEe3+OhXqIkoR7jpKDfo6QgoOLjYGHhoqAgnF+gIJxfIGBcnqCf3V6gn96fYV8fYSGeISIhnaOjIV3lY6Ee5SOgoGPjYGGiIyAgXF+gYFxeoGAcneDfnV2g357eYZ7gYGIdIuEh3GVhoZym4mEd5mMgn2RjYGEiY2Af3N9gn9zeIN/dHSEfnZzhX59d4h4h4GKb5OBiGucgoZtoIWEc5yKg3uTjYGCio+Bfnt9hH17eIR9fHSFfH1xh32CdYp1joGNapt+iGaifodpooOEcZ2Kg3mUj4GBi5GBeoV+hXmFeoV3hXWHdohyiHeOc41vmnqMZqJ5iGWlfIZqo4OEcpyLgnqUkIGBi5KAeIx/hXaMe4V0jXeGcZByiG6WcIhqoHKJZ6V2hmimfYVuooWDdZyNgnyTkYGCi5OAepJ+hHiTe4R1lHeFcZd0hW6ccYZsoXOFbaV4hG+kgIN0oIiCepqOgX+SkoGDipOAfZZ+g3yXeoN5mXeDd5x1g3WfdYN0oneDdKN8g3ehg4J6nYqBfpePgYKQkoCFipKAgn+Ag4F/gYOBf4KDgX+Eg4B/h4OAf4mCgICKgYCAioGAgYmAgYGHgIKBhICDgYOAhHmBgoN5hIKDeYiCgXmNgoB6koJ+fZeCfYCagX2DmYF+hZWBgYaQgIOFi4CGhIeAhXKCgYRyhoGDcouCgXORgn52l4J7e5yCeYOfgnmKnYJ7jpiBf46SgYOMjYCHiImAhWyCgYRshoGCboqCf3COg3x1k4N5fpeEdomZg3WTmIN4mJWCfJiQgYGTjYCHjYqAg2qBgYJrg4KBbYWDfnKHhHp5ioR2hI2Fc5CPhHGcj4RzoY6CeKCNgX+Zi4GFkYqAgWx/goBtfoN/cX6DfHd+hXiAgIVzjIOGbpmGhWykh4RuqYiDdKaJgnudioGDlIuAfnN+g350eYN8eHaEen91hXaJd4ZwlnyGaaJ/hmargYVoroSDb6mHgnmgioGBlYyBe319g3p/doR5gnGFdolvhnKUcYZsoHeHZap7hmKwfYVlsIGDbqqHgnegi4GAlo6Bd4l9hHaKdoR0jnCFcpRthm6ebodoqHOGYrB3hmGye4RmsIGDb6mIgnigjYGBlo+BdpN9hHSUeIRyl3KFbp1uhWulbYZmrXGGZLJ2hWWye4RrroKCc6eJgXuejoGClZCAeJl+g3eaeYN0nXSEcKJxhG2ob4RqrXGEarB2g22wfYNyq4SCeaWLgX+cj4GEk5GAfp1+gnyeeYJ6oXaCd6RzgnSocoJzq3WCdK15gnargIF6p4eBfqCMgYOZkICGkZGAg3+BgIN/goCCf4SAgn+HgIF/iYCAgIyAf4CMf3+Bi36AgYl+gIGHfoGBhH6CgYJ/hnqCf4V6iH+Eeo6AgnqUgIB8moB9fp5/fIKff3yFnX99iJd/f4iQf4KHi3+EhoZ/hnSEf4VzjX+Dc5V/gHWdgHx5o4B5f6eAd4emgHaOooB4k5t/fJOTf4CRjX+FjoiAg26Ff4Juj3+AcJeAfXOegHl6o4F1hKSBcpCigXGanYF0oJaAeKCQgH+ci4CFloeAgGuEf39tjYB9cJSBenaYgXWAmoJxjZqDbZuXgm2mk4JvrI6BdauLgHyliICDnIeAfW6DgHxwh4F6dYuBd36Ng3KKjoNtmI2EaaaLg2exiYNqtYeCcLKGgXmqhoCCoIeAenWAgXl4gYF3foGCdIiBg2+VgoRpo4KEZLCBhGK4gYNlu4GCbbaDgXathoGAo4iBdoB+gXWDe4JzinmCcJN3g2ufeIRlrHmEYLd6hF+9fINjvX6Ca7eCgXauhoGAo4mBdIx9gXOPeIFwlXSCbZ1xg2iocYRjs3SEX7t2hF++eoNkvH6CbbaDgXetiIGAoouBdJZ9gXOZeIFwnXOCbKVwg2itb4NktnGDYrt1g2S9eYJpun+CcrOFgXuqioGCoI2AeJ1+gHafeYBzo3SBcKlxgWyvcIJqtXGCabl1gmy5e4FxtoGBeK+HgX+mjICFnY+Af6B+f36heYB7pXWAeKlzgHWucoB0snSBdLR4gXazfoB6r4SAf6mKgISijoCImo+Ag4CBfIOAg3yCf4V8gn+HfYGAin2AgIx9f4CMfH+Bi3x/gYl8f4GGfICBhH2BgYJ9hn2De4V9iXuEfI98gXyWfH99m3x8gJ99eoOgfXqGnXx6iZd9fImQfX+Jin2CiIV+hHmFe4N4j3uBeJh8fnmhfHp8p312gap9dImpfXOQpH11lZx9eJaTfn2VjH6BkoZ/gHSGe390k3t8dZ58eXimfXV9qn5xh6t+bpKnfm2coH5wo5h+dKWQfnqiiX+BnYV/e3GHfHpyk3x4dZ19dXqkfnCDpn9skKR/aZ6ef2mql39rsY9/cbKJf3iuhX+Ap4OAdnKFfHZ0kH10eZd+cYGbf2yNnIBom5iAZaqTgWS2jYBnvIeAbbyEgHa2goB/rYKAc3eDfXJ7in5wgY5/bYuQgGmYj4Fkp4yBYLWIgV+/hIFjw4GBa8GAgHS6gYB/sIOAcICBfW+Eg35ti4R/apaFgGWjhIFhsIKBXbyAgV3EfoFhxn6BasJ/gHS6goB/sIWAb4t/fW6Ofn5slX1/aJ98gGSre4FftnuBXcB6gV7Fe4FjxX2BbMCAgXa4hICAr4eAcpR/fXCXfH5unXl+aqV3f2avdoBiuHaAYb94gWPDeoFpwX6BcbyCgHu1h4CDrIqAeJp+fXace31zoXh+cKh2fmywdX9qt3WAarx4gGy+fIByvICAebeFgICwioCHp4yAgZ1+fH+fe319o3h9eqh2fneudX51s3Z/dbd6f3i3fn98tYR/gbCJgIapjYCKoo+Ag4CBeIKAgniCgIR4gYCGeYCAiHl/gIp6foCLen6Binp+gYh6foKFen+Cg3uAgYF8hICDd4R/iHiCf454gH6TeX1/mXl7gJx6eYOdeniGmnp4iJV7eYqPe3yKiHx+iYR9gX6Fd4B+jnh+fJd4e3yfeXh+pXp0gqh6coine3COontxlJp7dJeSfHiXin19lYR+e3yHd3p7lHh4ep94dXuneXJ/rHpuhqx7a5Coe2qaoXxsoph8cKaPfXWmiH58ooN+dXmIeHR5lnhyeqJ5cH2pemyErHtpjqp8ZpqjfWWnm31osJF9bbSJfnSzg358roB/b3iHeW55lXltfKB6a4Kme2iLp3xkmKN9YqabfmGzkn5ku4p+a76DfnO8gH98tn5/a3qGemp8knppgZp7Z4qffGSVnn1gopp+XrCTf168i39iw4R/acSAf3PBfn99un+AaX+EemiCjHtniJJ7ZZKVfWGelH5eq5F/XLeLf13BhX9hxoF/acZ/f3TCf4B+u4GAaYaDemmJh3tnkIp8ZZmMfWGli35esYl+XbuFf17Dgn9kxoB/bMWAgHfAgoCBuISAboyBem2Pg3trloR7aJ6FfGWohH1is4N+YruBf2TBgX9qwoF/csCDgHy7hoCFtIiAdpGAenWUgXtzmYF7cKGAfG2pgH1rsoB+a7iAfm68gn9zvYR/erqHf4K1ioCJr4yAgZSAeoCWf3p+mn97e6B+fHmnfnx3rn99eLOBfnq2hH5+toh/hLOLf4mujoCOqJCAgoCAdIGAgXSBgIN1gICEdn+AhnZ+gId3foCId32Bh3h9gYZ4fYGEeX2Bgnp+gYB6goKCdIGChnSAgYp1foCOdnyAk3Z5gJZ3d4KWeHaFlXh1h5F5domMeniJhnp6iYJ7fYSEdHyDjHR7gZN1eH+ZdnZ/nnZygaF3cIaheG6LnXlukZd5cJSPenOWiHt3lYJ8doOGdHWCkXR0gJt1cn+jdm+Ap3dshKh4aYuleWiUn3lpnJZ6bKKOe3Ckhnx2o4F9boKIdW6BlnVtgKJ2a3+pd2mCrXhmiKt5ZJKlemSenHplqJJ7aq+JfHCxgn13sH5+Z4CIdWeAmHZngKR3ZoKseGSHrnlij6p6YZuie2GomHtjso18abmFfXC7f315uXx+Yn+IdmKAmHdigqR4YoaqeWCNq3pfl6Z7XqSefF+wk3xiuYp9ab+CfXLAfn57vnx/YH+Hd2GBlXhghaB4YIuleV6UpntdnqF7XKqZfF61kH1jvYh9a8GCfnTBf39+vn9/YoGGeGKDkXhiiJp5YY+eel+Zn3teo5t8Xq6VfWG3jn1mvYh+b8CEfni/g3+CvIOAaISFeGiGjXhni5N5ZpOXemScmHtjpZV8ZK+SfWe2jX1tu4p+dbyIf367iH+Ht4iAcoaDeHKJiXlwjY55b5SRem2cknttpZF8bq2QfXGzjn12to1+fraNf4W0jn+NsY6Af4iCeX+Kh3l9jop5e5SNenqbjnt5oo98eqiQfX2tkX2Cr5J+h6+Tf42tlH+SqZOAgIGAcICBgHCAgIFxf4CBcn+AgnN+gIN0fYCEdXyAhHV8gYN2fIGCd3yBgHh8gX95foSBcH6Eg3F9g4VxfIGHcnqAinN4gIx0doGNdXSDjXZzhYp3c4eHeHSIg3l2iH96eImCcHiHh3F3hYxxdoKQcnSAlHNxgZZ0b4OWdW2HlHZsjJB3bZCKeG+ShHlyk4B6cIuEcXCJjXFwhpRyb4Kac22AnnRrgZ91aYWddmeMmHdnk5F4aZqKeWyeg3pwoH57aIuGcWiJk3Johp1yaIKkc2eBp3Rmg6Z1ZImidmSSmndlm5F4aKOIeWypgXtyq3x8YIqIcmCIl3NhhaRzYoOsdGKDrnVihqx2YY6ld2KYmnhkopB5aauGem+xf3t2s3p8WoaJc1uFmnRchKh0XoSwdV6Fs3Zfiq93X5OmeGGem3llqI96arGFe3K2f3x7uHt9WIOJdFmDm3Rag6l1XIWxdl2Is3ddj694X5ineWKim3pmq5B7brOHfHa3gX2AuH5+W4CJdVuBmnVcg6d2XYavd16LsXhfkq55YZumemWknHtqrJN8crKLfHu1hn2FtoN+Yn6IdmJ/l3ZjgqJ2Y4aqd2SMrHhlk6p5Z5ulemujnXtxqpZ8ea+QfYKxjH6LsYp/bX2Hdm1/k3dtgp13bYakeG2Mp3luk6d6cJqke3Whn3x7ppt9gqqXfoqrlH+Rq5F/e32Fd3t/kHd6gpl4eoafeHqMo3l7kqR6fZije4GdonyGoaB9jKSefpKlnH+YpJmAf4GAa3+Bf2x/gX5tfoB+bn6Afm99gH9wfIB/cXyAf3J7gH90e4F/dXuBfnZ7gX13e4Z/bHuGf2x7hH5teoN+bnmBf293gIFwdYCCcXOBgnNyg4F0cYR/dXKFfXZyhnt3dI2AbHSMgW10iYNtdIWEbnOChm9xgIdwb4CHcm2Ch3NrhoR0a4mBdWuMfXdtjnt4a5OCbWyQhm1sjIptbYeNbmyCj29rf5BxaYCPcmiDjHNniYh0aI+CdmmTfndsl3p4YpaEbWOTjW1kjZRuZoeZb2aBm3BmfptxZn+YcmWFknRmjIt1aJSDdmuafXhvn3l5WpWHbluSk25djJ5vYIalcGGAp3FjfqZyZICgc2WGl3Rnj452apiEd2+ffXh0pHh6VJGJb1WOmW9YiaZwW4SvcF5/snFgfq9zYoKodGWJnXVokpF3bZuHeHSif3l7p3p7UYuKcFOJnXBWhaxxWYG2cVx/uXJff7Z0Y4OudWaKonZrk5Z3cpyLeXmjg3qCqH58U4SLcVWDnnFXga5yW3+5cl5+vXNhgLp0ZYWydmqLp3dwk5t4d5uReoChiXuIpYR9Wn6Kclx9nnJefa5zYHy4c2N9vHRngLt1a4W1d3CLq3h3kqF5f5mYe4eekXyPoYx+ZnmKc2d5nHNoeap0anq1dGx8unVwgLp2dIW2eHmKr3mAkKh7h5WgfI+Zmn6XnJV/dHaJdHV3mXR2d6Z1d3mxdXl8tnZ7gLh3f4S3eYSJs3qKjq58kZKpfZeVo3+el56AfoF/ZX6BfWV+gXtmfoF6Z32AeWl9gHlrfIB6bHuAem57gHpweoB7cXqAe3J6gHt0eIh+ZniHemZ4hndneIR0aHiCc2l3gHNrdYBzbHOAdG5ygHRwcIF1cXCCdXNvg3V0cJF+ZnGPe2ZxjHhncoh1aHKEdGlxgHRrb351bG1+dW5sgHVwaoJ0cWqEc3NqhnN0Z5p/Z2iXfmdqkn1na4t9aGyEfGlsfnxra3t8bGp7e25pfnlwaIJ2cWiGdHNqinN0XZ+BZ1+chGdilYdoZYyIaWeDiWpoe4hraXiGbWl4g25pfH5waYJ5cmuIdXNtjHN1VaGEaFecjGhblJJpX4qWaWKAmGpleJdsZ3WTbWl2jG9re4VxbYF9c3CId3R0jnR2T52HaVGZk2lVkZ1pWoakal98p2tjdaVsZ3Kfbmp0lnBueYxycoGDdHeIe3V8j3d3TJaJak6SmWpTi6dqWIGwa115tGxjc7JtaHGqb2xzoHFxeJRzd4CJdX6HgXeEjnt5TY2Ka1CJnmtUg65rWXy5bF91vW1kcbtuanC0cHByqXJ2eJ10fX6RdoWFiHiMi4J6VIOLbFaAoGxZfLFsXna9bWNywm5pb8Fwb2+6cXZysHN9d6V2hX2aeIyDknqUiIt8X3uLbWB5oG1jdrFuZ3K9bmxvw29xbsRxd2+/c35yt3WFdq13jXukepSBnHychZV+bHWKbm10nm5wcq9vc3C7cHZvw3F7b8VzgXDCdYdzvXeOdrV5lXute5x/pn6jg56AfYF+W32Be1x9gXhdfYF2Xn2AdGB9gHNifIBzZHuAc2d7gHRpeoB1a3mAdmx5gHhudYl8XHaIdVx3h25dd4VoX3eDZWB3gWNidX9iZHR+ZGZyfWVocH5nam9+amxuf21ubZR7XW6Sc11wj2tecYplX3KFYGBygF5icXxeZG96X2ZteWFoa3pjamp7ZWxpfGhuZJ98XWacdV5ol25ea49pX22GZWBufmRibndjZG10Y2Zsc2RoanVla2l3Zm1peWhuW6d+Xl2jel5hm3ZeZZFzX2mFcWFrem9ibXFuZG1tbGZtbWtpbW9pa21yaG1udmlvU6uAXlWmgV9anIFfYI+BYGWBgWFpdH9ibGt8ZW5neGdwZ3NpcWlvbHNubG51cmtwTamDX1CjiV9VmI5fW4qRYGJ8kmFob5BjbGaLZXBhhGh0Yn1qd2V2bXpqcXB+b29ySaKGYE2ckWBSkZpgWYSgYWB1omJnaaBkbWGaZnNdkWl4XodsfWJ/b4JneHKHbHR0SpeIYE2Sl2BTiKRhWnysYmFvr2NpZa1lcF6maHZbnWt9XJJug2CIcYplgHSQant3T4uKYVKHnGFXfqpiXXS0Y2VquGVsYbdndFywantap22DW5xwil+SdJFjiXeYaYN6WICKYlt8nmJfdq5jZW65ZGtmvmZzYL1pely4bIJbr2+KXKVzkV+bdpljk3qgaIx9ZHiKY2Z1nmRqcK5lbmu6ZnRlwGh7YcFrgl69boldt3GRX651mWGleaBlnX2naZaAfIF+TH2BeU19gXVOfYFxUH2BblJ9gGxVfIBsV3x/bFp7f21den9vYHp/cWJ5f3RkdIl6TXWJb012h2ROd4ZbUHiDVFJ3gFFVd35QV3V8UVpzelRdcnpYX3B5XWJveWJkbJV4Tm2UaU5vkVxPcYxRUHOGSVJ0gEVVc3pEV3J1RlpwckpdbXFPX2txVWJqcVtkY6J4TmWfaU9pmlxPbJFRUW+HSlJxfUZVcnNFV3FsR1pvaEpdbmZOYGxmVGJrZlpkW615T16obE9ioGFQZ5RZUWyGU1JveFBVcWtOV3JjT1tyXVBecVtTYXBbVmNwXFtmVLJ7T1esc09coWtQY5NlUWmCYVJucV5VcmNcWHRZWlt1U1pfdlFaYndRW2V4U15oTrF+T1Krek9YnndQX450UWZ7clNtaW9Vc1trWXdRZ1x6S2RgfElhZH5KYGeBS2FrS6uBT0+kg1BVl4RQXYaEUWVzglNtYn9WdFR6WnlKdF5+RW5igkNpZoZEZmuKR2ZuS6CEUE6ZilBVjY9RXX2SUmVrkVVuW45Ydk+IXH1GgGCDQnhliEFxao1CbW6SRGtyT5OGUFKNkFBYgphSX3OdU2hknVZxV5paeUyTXoBFi2OIQYJojkF6bZRCdHKaRXF3VoaHUVmBlFFeeJ5TZWykVW1gpVh1VaJcfUycYYVGlGaNRItslEODcZtFfXehSHl8X3yIUmJ4llNmcaFUbGioV3Neqlp7Vqhfg0+jZItLm2qTSZNvmkmLdaFLhXunTYCAgICAgoCAgIKAf4CCgH+Bg4B/g4OAf4WDgH+Hg4CAiIOBgIiDgYCHgoKAhYGDgISAgX2AgYF9gIGBfIGBgHyEgoB8iIJ/fI6Dfn2Tg35/loOAgZSDg4KQgoWBjIGIgIqAg3d/f4J2foCBdoCBgHeDgX95iIJ+eY+DfHyXhHyCm4R+hZmDgoWVgoaDkYGJgY2AhHB+gINwfYCCcXyBgHR+gn94g4R9eYuEen6ThXmGmIV7i5mEf4qXgoSGk4GJgZCAg2x+gIJteoGBbniCf3J4g354fYZ7e4aHd4KNhnWMk4Z3kZaEe4+Wg4GJlYGHgpKAgmx9gYFsd4GAbnSDfnJzg355eId6gISJc4mJh3CTjYZxl5KFdpSVg32LloGFg5WAgG58gn9vdoN+cHGEfXNwhX18dol3hYOLbZGGiGmaiYdrnI6FcpaUg3uNl4KDhJeBfnd9hH13doV9eHGGfHpviHyBdYt0jIOOaJmDiWSfhYdono2FcJiUg3mOmIGChZmBeoJ9hXmCeIZ3g3OIdoZwiXaOdI5umX2NZKB+iWOihIZon42EcZiVg3qPmoGCh5qAd4t+hnWLe4ZyjHaHb49yiWyWcYlon3aKZaN9h2ejhYVtn4+DdZiWgnyPmoGDh5qAeJJ/hXaSe4VzlHiGcJd1hmybdYdroHiGa6N/hW6iiIR0nZGCepeXgX+PmoGEiJqAe5d+hHqYe4R3mXmEdZx4hHOeeYRyoX2Ec6GEg3afjIJ6m5OCfpSXgYKOmYCGiJiAgn6BhIJ+goSBfoSEgX6Gg4F/iYOAf4uCgICMgYCAjIGBgYqAgoGIgIOBhoCEgIR/hXaCg4R2hoODd4uDgXeRg4B5mIJ+fJ2CfYCggX6DnoGAhZmBg4WTgIaEjoCIgoqAh22DgYVtiYKDbo+CgXCWgn50noN7e6SCeYOmgnmKpIJ8jZ6BgYyYgYaJkoCKhY6Ah2WCgYVmiIGDaI2Cf2ySg3tzmIR3fp6EdYmhg3WSoIN4lp2CfZSYgYSOlICKiJCAhWKBgoRjg4KBZ4WDfW2IhHl3jIV0hJGFcJGWhXCbmIRyn5iCeZuWgYCTlICIi5KAg2R/goFmfIN/a3uEe3N8hXd+f4ZxjIaGbJqLhmmkj4VsppKDc6CUgXyXlYGFjZSAf2t8hH5udoR8c3KFeXtxhnSIdYdtln2HZqOEhmOqiYVmq46Db6STgnmZlYGDjpaAe3h7hHp6c4V4f2yGdYdqh3CTb4dpoHiIYat/h1+vhYVjrYyEbaWSgnial4GBj5iAd4Z8hXWIc4ZzjGyHb5Rph2ufbYhlqnWHX7B9hl6yhIVkrYyDbqWTgnmamIGCkJmAdZJ9hXOUdoZvmHCGbJ5sh2embodjrnSHYbJ8hmOxhYRprI2DcqSVgnuamYGDkJqAdpt9hXSceIVxn3SFbaRxhmqqcoZnr3aFaLF+hGuvhoNxqY+CeKKWgX+YmYGFkJqAe6B+g3qheoR3o3eEdKZ1hHGqdoRwrXqDca2Bg3SqiYJ5pZGBfp6WgYOWmYCHjpmAhH+BgIN/hICDf4eAgn+KgIF/jYCAgI9/gICPfoCBjX6AgYt9gYGIfYKBhX6DgYN+h3eEf4d3i3+FeJN/gnmbf4B7on9+f6Z/fIOmfn2Gon5+iJt+gYiUfoWGjX6IhIl/iG6Gf4ZukX+Db5x/gHKmf3x4rYB4gLF/domvf3eQqX96k6F/f5KYf4SPkX+Kiox/hWaGf4Rnkn+Aap2AfHCmgHd6q4Fyhq2BcJOrgHGdpYB0oJ5/e56Xf4KYkn+JkY5/gmKFf4BljoB9apaBeHScgnOBn4JukKCCap+egmqqm4FurJeAdqiUgH6fkX+HlY9/f2aCgH1ph4F6cYqCdXyNg2+Mj4RpnJCEZKuQg2S0kIJotZCBcK+QgHqkkICEmZCAe29/gnlzfoJ2fH2DcYh9hGuYf4VkqIKFX7WFhF68iINiu4uCbLOOgXenkYCCm5KAdn59gnWCd4NxinOEbZZxhWakdIVgsniFWrx+hFrAg4NfvYmCarSOgXaokoCBm5SAc418g3GQdINul26EaaJshWOuboVduXOFWcB6hFrBgYNhvImCa7OPgXenlIGCm5aAcpp8g3CddYNtom+EaKpshGO0bYRfvHKEXcB6hGC/goNnuoqCcLGRgXumloGEm5eAdqN9gnSld4JwqXKDbK9vg2i1cINlu3SDZb17g2m7hIJvtoyBd62TgYCjl4CGmZiAfad9gXuoeYF4q3WBdLBzgnK0dIJwt3iCcbh/gXS1hoF5sI6Bf6iUgIWfl4CJlpiAhH+Be4R/hHuDf4d7gn+Ke4GAjXuAgI97f4GPe3+BjXqAgYp6gYKHe4KBhHyDgYJ9iHuEeod7jXqFe5Z7gnuee399pHt8gah7e4Wne3uIont8ipt7f4qTfIOJjH2Gh4d9hnSHeoR0lXqBdKF7fXese3l8s3t1hLV8c42yfHSUq3x3l6F8e5eXfYGUj32HkIl+gW2Ien9umHp8cKZ7d3awfHJ/tX1ujLV9bJiwfWyiqH1wp559d6aVfX+gjn6HmYp/fGmIe3prlnt3caJ8cnqqfWyHrH5ol6p/Zaelf2Wynn5qtpZ+crOQfnurjH6FoYp/d2uGfHVvkH1yd5h+bYOcf2eTnYBipZuAX7WWgF+/koBkwY5/bbyMf3iyi3+Dp4t/c3OCfXF4h35ugop/aZCMgGOhjIFdsouBWcCKgVnIiIBfyIiAacGJgHW2i3+BqYyAb4GAfm6Gf39qkH6AZZ19gV+tfoJZvH+CVceAglbMgoFdyoWAZ8KJgHS2jYCBqo+Abo9+f2yUeX9onXaAY6l0gV22dYJYwneCVct7glfNgIFfyYWBasCLgHa1j4CCqZGAb5x9f22gd39qp3OAZbFxgGC7cYFcxHSBW8p6gV7KgIFlxYeBb72NgHuykYCEp5SAdaV9fnOoeH9wrXN/a7RxgGe8coBkwnWAZcZ7gGjFgoBvwImAeLiPgICulICIo5aAf6h+fn2qeX56rnV+drR0f3O5dH9xvXh/cr9+gHW9hYB6uIyAgLGSgIeoloCMn5eAhICBdYOAhHaDgId2gYCJd4CAjHd/gI13f4GNd36BjHd/gol4f4KGeYCCg3qCgYF7hn6EdYV+jHWDfZR2gH6cdn1/ond6gqV3eYWkeHiIn3h6iph5fIuQeoCKiXuDiYR8gnqHdYF6lHV+eqF2enurd3Z/sXdyhbN4cI2weHCUqXlzmJ96d5qVe32YjHuDlIZ9e3WJdXp2mnZ3d6h2cnuyd26Ct3hqjbd5aJmxemijqHpsqZ17cqqTe3qni3yCoYZ9dHKJdnJzm3dvd6h4a36xeWeKtHpjmLF7YKepe2GzoHtmuZZ8brmOfHe0iH2BrIV+bnKId2x1l3hpfKJ5ZYaoemGVqXtcpaV8WrWdfVvBlX1hxo59asSIfXW9hn6As4V/aXeGeWh8kHllhJh6YZGbfFyhm31Xspd9VcGRflfLjH5dzoh+Z8uGfnPChX+At4Z/Z4GDeWWGiHpikIx7Xp2NfFmtjX1VvYt+UsmIflTRhX9b0YV/ZsyFf3PDh3+At4mAZ42BemaSgntim4J7XqeCfVm1gn5Vw4F+VM2Bf1bSgn9e0IR/acqHf3bBin+CtoyAa5h/emqcfntmpHx8Yq57fV66e31axXx+Wsx+f17Pgn9lzIZ/cMaKf3u9joCGspCAdJ9/enKjfHtvqXp7a7J4fGe7eX1lw3t+Zch+fmnJg39wxoh/ecCNf4K3kYCKrZOAgKN+en6le3p7qnl7eLF4fHW3eXxzvXx9dMCAfnfBhn58vox/g7iRf4mwlYCPp5aAg4CBcIKAg3GBgIVxgYCHcn+AiXN+gIpzfoGKdH2BiXR9god1foKEdn+CgneAgYB5g4GDcIKBinGAgJBxfoCXcnuAm3N4gp50d4WedHaHmnV3ipR2eYuNd3yLhnh/ioF6fYGGcHyAknF6f5xxd3+lcnOBq3Nwhax0bYyqdW2SpHZvl5t3c5mReHiZiXl9l4N7dX+IcXR+mHFxfqVybn+vc2qDtHRni7N1ZZWudmWfpXdop5p4baqQeXWph3p9poJ8bHyKcmt8m3JofapzZYGzdGKJtnVflLN3XaGrd16toHhitpV5armLenO4hHt9s4B8ZHuKc2N8m3NhgKl0X4ewdluRsndZn614V66keVm6mXpew456Z8WGe3LCgnx9vH99XnyIdF5/mHVchaN2Wo+pd1ebqXhUqqR5U7mbelbFkntczIp8ZsyEfHLIgX1+wYB+XYGGdVyFknZajJt3WJefeFWln3lStJp6UcGUe1TLjXxcz4d8Z8+EfXPJg36AwYR/X4iEdl6MjHZclJJ3WZ+VeFaslHpUupJ7VMWOfFfNinxfz4d9as2GfnfHh36Ev4h/Zo+CdmWTh3dim4p4X6WMeVyxjHpavIt7W8WKfF/KiX1ny4l9cciKfn3CjH+Iuo2AcZWBd3CYg3dtn4V4aqiGeWexh3pmuoh7Z8GJfGvFin1yxY19e8GPfoW7kX+OtJKAgJiAd3+bgXd8oIJ4eaeDeXevhXp1tod7druKfHq9jX1/vJF+hrmUfo2zln+UrJeAgYGAa4GBgWyAgINsf4CEbX+AhW5+gIZvfYGGcHyBhnF8gYRyfYKCc32CgHV+gn52f4SCbH6Dhmx9gopte4GPbnmBkm93gpRwdYSUcXSGkXJ0iI1zdYqHdHeKgnZ6in53eIeEbHeFjWx2hJRtc4KbbnCCn29uhKFwa4mfcWuOmnJsk5N0bpaLdXKYhHd3l354boiHbG2Gk21shJ5taoOmbmeEqnBliKpxY4+mcmOYnnNloJR1aaWLdm+ng3d2pn15Y4eJbWOGmW1ihKZuYYSub1+HsXFdja9yXJeoc12inXRgrJJ2ZrKId261gHh3s3x6WoWKblqFnG9ahapvWYezcViMtHJXlbBzV6CndVmtm3Zet493Zr2FeG+/fnp6vXt7VISKb1SFnHBUh6txVIuzclOStHNTna51U6mkdla1mHddv414ZsSEeXHFfnt9wnx8U4SJcVOFmnFTiadyUpCvc1GZr3RRpKp2U7Chd1e7lnhew415aMeGenTGgXyBw4B9VoWIclaIlnJVjaJzVZSodFSeqXVUqaV3VrSeeFq9lnliw456bcWJe3nEhn2GwIV+X4eGcl6KknNdkJt0XJigdVuhoXZbq593XbWbeGK8lnpqwJJ7dcGPfIC/jX2Mu4x/bIqFc2yMjXNqkpR0aZmZdWiim3Zoq5t4arKZeW+4l3p2u5Z7f7uVfYm4lH6StJN/fYuDdHyNinR7kpB1eZmUdnigl3d3p5h4ea2ZeX2ymnuDs5t8i7ObfZKwm3+ZrJqAf4GAZX+BgGZ/gYBnfoCAaH6AgWl9gIFqfICBbHuBgW17gYBue4F+cHyBfXF8gXxze4aAZnuFgWZ6hINneYOEaHeChml1godrc4OHbHKEhm1yhoNvcod/cHOIe3J1iHl0coyCZnKLhmdxiIpncIWNaG6Dj2psg5BraoWPbGmJjG5pjYdva5GBcW2TfHNxlHh1Z5GEZ2eOjGdni5NoZ4eYaWWEm2pkhZpsYomXbWKPkW9jlYpwZpuCcmuffHRwoHd1XJKHZ1yQk2hdjJ1pXYijal2Fpmtch6RsXIyebl2VlW9gnotxZaWCc2uqe3VzrHZ2UpGJaVOPmWlUi6ZqVYita1aHr2xXiqxuWJGjb1qbmHFfpYxyZq2CdG6yenZ3tHZ4S46KakyNnWpOiqxrUIm0bFKKtm1TjrJvVpaocFmgm3Jgqo50aLKDdXK3fHd9uXh5SYqLa0qJn2tMia5sTom4bVCMum9SkrVwVpqrcluknnNirZJ1bLSHd3e4gHmDuX16TYaKbE6Gnm1Ph61tUYq3blOOuXBVlbVxWZ2sc1+moXVnrZZ2crONeH22h3qJtoN8V4OKbVeEm25YhqluWYmyb1uPtXFdlrNyYZ6tdGelpHZwq5x4eq+UeoWxj3uQsYx9ZoCIbmaCmG9mhaRvZomtcWePsXJplbBzbZytdXOjp3d7p6J5hKqce46rmH2Yq5V/eH+Hb3iBlHB3hJ9xd4incniOrHN5lK51fJmtdoGeq3iIoqh6kKSlfJikoX6fo56AfoF/XX6Bfl5+gXxffYF7YH2Ae2J8gHtjfIB7ZXuAe2d6gXppeoF6a3qBeWx6gXlud4h/XneHfF53hnpfdoR4YHWCd2J0gXdkcoF3ZXGCdmdwg3VpcIR0a3CFcm1xhnJvbZF/X26Pfl9ujH1gboh8YW2Ee2JsgntkaoJ6ZmmEeGdohnZpaIlza2qMcW1sjW9vYpmBX2OWg19kkYRgZIuFYWWFhWNkgoRkY4KCZmOFfmhjiXlqZY51bGiTcW5rlW9wVp6DYFeaimBZlI9hW4ySYl2Fk2NegZFlX4GMZ2CGhWlijH5rZZN3bWmYcW9vnG9xTJ6GYU2akWFQk5piU4ugY1aEoWRZgJ5mW4GXaF6GjWpijoNsZ5Z6bm6dc3B1oXBzRZqJYkeWmGJKkKVjToitZFKCrmVWgKpnWoKiaV6IlmtkkIlta5h/cHSfd3J9o3N1QpOKY0SQnmNIi61kTIW2ZVGBuWZVgLRoWoKramCInm1okJFvcZiFcnuefXSFo3h3RYuLZEeIoGVLhbFlT4G8ZlN/v2hYf7tqXoOybGWIpm5uj5lxeJaOdIKchXaNoIB5T4KLZlCBoWZTf7JnV329aFt9wWlgf79rZoK3bm2IrHB2jqFzgJSXdouYj3mVm4p7XnyLZ197n2dheq9oY3q7aWd7wGtrfr9tcYK6b3iHsnKBjKp1ipCheJSUmnuelpR+cHeKaHF3nGlyeKxqdHm3a3Z6vW16fb9vf4G9coWFuHSNibJ3lY2rep6QpX2mkZ+AfYF+UX2Be1J9gXhTfYF2VHyBdFZ8gHNZe4BzW3uAc116gHNgeYB0YnmAdWR5gHZmdIl8UnWIdVJ1h29TdYVqVXWDZld0gWRZcoBjW3GAY11vgGRgboBkYm6BZmRugWhnapV8U2uTdFNsj21UbYpnVW2FY1dsgWFZa39gW2p+X11ofl9gaIBgYmiCYWVog2NnXqB9U1+cd1RilnJUZI9tVmaGaldmf2dZZntlW2V6Y15lfGJgZX9hY2aCYGVohGJoUqd/VFSjfVRYmntVW5B5Vl+Fd1hhfHRaYndxXGR2bF5leGhhZ31lZGqBYmdthWNpSKqCVUukhlVPmohWVI6JV1mBiFhdeIVaYHJ/XWRyeF9ndXFia3pqZXCAZmh1hGVrQaaFVkSgj1ZJlpZXT4maWFV9mllbc5ZbYG6OXmVuhWFqcnpkcHdyZ3d9bGt+g2luPp2IV0GYlldGjqJXTYKpWVN3qlpab6VdYWudX2hrkWNvb4Vmd3V7an97c22IgG9xQZKKWEONnFhIhatZT3u0WlZxtlxda7JeZGipYWxpnWV1bZBpfnKFbYh4fHGRfXd0SYWLWUyCn1lQe7BaVnS6XFxtvl5jaLtha2ayZHRop2h9a5tshnCQcJB1h3SaeoJ4V3uLWll4oFtcc7FcYW69XmdpwWBtZ8BjdWa6Z31osGuGa6ZvkG+cdJlzk3ijd418aHOLXGlxn11sbrBecGu8YHRowmN6Z8NmgWe/aolpuG6RbLBzmm+nd6Nzn3yrdpiAfIJ9PnyBeD99gXRAfYFwQn2BbUV8gGtHfIBqS3t/ak56f2tReX9tVHl/bld4f3FZc4p6P3SJbUB0iGJBdYZYQ3WDUUV1gE1Ic35MS3J9TE5wfE5Rb3tSVG17VlZte1xZaJd4QGqVaEFrkVpCbYxOQ26GRkVugEFIbno/S2x3QE5qdUNRaXVHVGh1TFdndVJZXaV4QV+haEFimlpCZpFPQ2iGR0VqfENIanRBS2lvQU5pbENRaGxGVGdtSlhobVBaUq56QlWpbUJZn2JDXpJZRGOEU0Zmdk5IaGxLS2llSk9qY0lSa2JKVmxkTVltZlFcSbJ8QkysdUJRoG9DWI9pRF5+ZEZjb19JZ2NbTGpcVlBtWVNUcFlRWHNbUVx2XlRfQq+AQkaof0NMmn1DU4l7RVp2d0dhZnJKZ1psTW1TZVJxUV5WdlJaW3tUV1+AV1ljP6aDQ0KeiENJkYtEUX+MRVluikhhXoRLaVN8T3BNc1R2S2pZfUxjXoNPX2SKUl5oQZiGQ0SRkERKhJdFUnWbR1tlmkpjV5RNbE6LUnRIgVd8R3ZdhEhuY4xLaGmTT2ZuR4mHRUqDlUVQeKBHV2ulSWBepkxoUqFQcUuYVnpGjVuDRYJijEd5aJRKcm6cTm90U3uJRlV2mEdabqVJYWOsS2hZrU9wUKpUeUqiWoJHmGCLR45nlEmEbZ1LfXSlT3l6YnGJSWRtmUpnZ6dMbV+vT3NYslN6UrBYgk2qXotLoWWUS5hsnE2Qc6VQiXqsU4SAgICAhICAgISAf4CEgH+ChYB/g4WAf4WFgH+HhYCAiYWBgIiEgoCHg4OAhoKDgIWAgX2Ag4F8gIOBfIGDgHyFhIB8iYR/fI+Efn2VhX9/l4WAgJWEg4CRg4aAjoKIf4uAg3Z/gYN1foKCdYCDgHeEg394iYR9eZGEfHyZhXyAnYV+g5yEgoOXg4aAk4KKf5CAhG5+goNufIKCb3yDgHN+hH93hIZ8eI2Gen2WhnmEnIZ7iJ6Ff4abg4WCl4KJfpSAhGl9goNqeYOBbHeEf3F4hX53fYd7eoiId4CRh3WJmIZ2jZyFe4qcg4GEmoGHfpeAgml8g4FpdoOAa3KEfnByhX14eIl5foWKc4eMiHCPk4dxkpiFdo6cg36GnIKFf5qAgGt8hH9rdIR+bW+GfXFvh316dot3hISMbY6JiWmWjohrl5WFcpGbg3uInYKDgJyAfnN8hn50dYZ9dXCIfHhuinx/dY10ioWPaJaGimSbi4homZSFcJKbg3qJn4KCgZ6Aen99h3mAeIh3gXOKdoRwi3aMdY9uloCOZJyDimSdi4dpmpSFcpOcg3uLoIKCg5+Ad4l+iHWJe4lyineJb410i2yUdItonHqLZZ+CiGiejIZumpaEdZOdg32MoIGDhZ+Ad5B/iHWRfIhyknqIb5V4iWyZeYlrnX2Ia5+Fh2+ej4V0mZeDepOdgoCMn4GEhp6AepV/h3iWfYd2l3uHdJl7h3KcfodynYOGc56KhXabkoR6l5iDfpKcgYKMnoGGhpyAgn6BhoJ+g4aBfoWGgX6IhYF/ioWAf4yEgICNg4CAjIKBgIqBgoCIgYOAhoCEgIWAhXWChYR1iIWDdY6FgXeUhYB5m4R+fKCDfoCig36DoIKBhJqChIOVgYeCkICKgYyAh2mDhIZqioSEa5KEgW6ahH10ooR7e6iEeYOqg3qJqIN9iqKCgombgYeFlYCMgpGAiGCDg4ZiiIODZY6Ef2qUhXtzm4V3faKFdImmhHWRpoN5k6KCfo+egYWJmYCLg5SAhlyBhIVegoSBY4WFfWuIhnh2joZzg5WGcJCbhW+ZnoRzmp+DeZWdgYGNm4CJhZeAhF5+hIJhe4V/ZnmGe3B6h3Z9f4hwi4iHapiQh2mgloVsoJqDc5qcgn2PnICGhpqAgGZ8hn9pdIZ8bm+HeHhviHOGdYhslH+IZaCJh2KmkIZmpJeEb5ycgnqRnoGDh52Ae3N7h3p1cYd3e2qIdIRpiW+Rb4lonnqJYKeEiF6qjYZjp5WEbZ6cgniTn4GCiZ+AdoN7iHWFcohyiWuJb5Fpimqcbopkp3iJXq2CiF6sjIZkp5WEbp6cgnmUoIGCiqCAdJB8iHKSdYlvlnCJa5xtimekcIliq3mJYK6Dh2OsjYZqp5aEc56dgnyVoYGEjKCAdZp+iHObeYhwnnWIbKJziGmodYhnrHyHZ62FhmurjoVxpZeDeZ2dgoCUoIGGjJ+AeZ9+h3ige4d1onmHcqV5h3Coe4ZvqoGFcaqIhHSnkYN5oZiCfpqdgYOTn4GIi56AhH6Cg4R+hYODfoiCgn+MgoF/joGBgJCAgICQf4CBjn6BgYt+goGIfoOBhn6EgIR+iHWEgYd2joGFdpeBg3iggYB7poF+f6qAfYOpf36GpH+Ah5x/hIaVf4eFj36Kg4t+iWqHgYdqlIGEbaCBf3GrgXt4s4F4gbaAd4q0gHiQrYB8kqR/gY+bf4eLlH+Mh49/h2CHgYRilYGBZqGBe2+qgnZ6sIJyiLKCcJSwgXGcqoB2nqOAfZmcf4WSl3+Mi5J/hFyFgYFfj4J9Z5eDd3Keg3GBooRskqODaaCjg2qooYFvqJ6Ad6KbgICYmH+JjpV/gGCCg35khYN6bYmEdHuMhW2Mj4VnnpKFY6uVhGOyl4NosJiBcaiZgHycmX+GkJd/fGt+hHpwe4V2eXmGcIh6hmmZfYZiqYOGXbSJhVy5j4NitZSCbKuYgXiemoCEkpp/d3t8hXV/dIZxiG+Ga5Vuh2SkcoddsnqHWLuChVi8i4Rft5KCaqyZgXefnICCk5yAcox7hnCQcoZtl2uHZ6Jqh2GubYdbuXaHV76Ahlm9ioRgtpODbKyagnignoGDlJ6AcZt8hm+dc4Zro26HZqtsh2G0b4ddu3aGW76AhV+8ioRmtJSDcaqbgnufn4GElJ+AdKR9hnKnd4Zuq3KGarBxhma2c4ZkunqFZLuDhGi4jINvsZWCeKicgYCen4GHlJ+Aeql+hHmqeYV2rXaFcrF2hW+0eYRutn6EcLaGg3Oyj4J5rJeCf6ScgYWbn4CKkp6AhX+CfYR/hX2Df4l9gn+NfYGAj3yAgJF8gIGQe4CBjnuBgYp7goGHe4OBhHyEgYJ9iXmFfIh5kHyFeZp8gnujfH9+qnx9gqx8fIaqfHyIpHx/ipx8gomTfIaHjX2JhYh9h3CIe4VwmHyBcqZ8fXayfHl9uXx1hrt8dI+3fHWVrnx5l6N8f5WZfYWRkX2LjIx+gmeJfIBpm3x8bap9dnW1fXGBun5tj7p+a5y1fm2krH1ypqJ9eqOZfYObk36LlI5+fWOIfXtmmH12bqR+cHqsf2qKr39lnK1/Y6uof2W0on5rtZx+dK6Wfn+kk36JmpB+eGaFfnZrj39xdZaAa4WbgWWXnIFfqpuBXLmZgF3Al4Bkv5V/braUf3qqk3+GnZJ/dHCBgHF2hIBtgoaBZ5OHgmCmiYJZt4qCVsSLglfJjYFexZCAabqSf3etlH+DoJR/cIB+gW2Ge4FpkniCY6F4g1yyeoNVwX2DUsqCglTMiIJbx46BZ7uTgHWuloCCoJd/bZJ8gmuXdoJnoXGDYa5vg1q7cYRUx3eDUs1+g1XMhoJdxY6BarqUgHetmYCDoJqAbqF8gmyldYJorG+DYrZtg13AcINYyHaDWMt+g1zJh4JkwpCBb7iWgXurm4CFn5yAc6t9gnGudoJts3KCaLpwgmTBcoNixniCYseAgmfEiYFuvZKBd7OYgIGonICJnZ2AfK59gXqweIF3tHWBc7l0gXC9d4JvwHyBcMCDgXO9jIF5tpSAgK2agIeknYCNmp2AhICCd4SAhXeDf4h3goCMd4GAjneAgI93f4GPd3+BjHeAgol4gYKGeIKBg3mDgYF7h32FdoZ8j3aDfZl3gH2id32AqHd7g6p4eoeneHqKoXh8i5l5f4uQeYOJiXqHh4R7g3eIdoF3mHZ+eKZ3enuyd3WBuHhyibl4cJG1eXKXrHl1mqF6e5mWeoKWjXuIkYd8fHCKdnpynXd2da13cXu4eGyFvXlokrx5Z5+1emmoq3purJ97dqqVe3+kjnyInIl9dGyKd3JvnXhudat5aYC0emSPtnpfn7N7Xq+re2C5ontnvJl8cLiRfHuwjH2GpYl9bm6IeWxyl3lofKF6Y4qne12cp3xYrqR9Vr6dfVnIl31gyZF9a8KOfXi4jH2Eq4t+aXWFemd7jXtjh5N8XpeWfViqln5TvJN+UcqQflPRjX5b0Ix+Z8iMfnW8jX6Dro1/ZoOBe2SJhHxglYV9W6WGflW3hn9Px4Z/TdKGf1DWh39Z04l/ZsmMfnS8j3+Cr5F/Z5J/fGSYfX1go3t+W7F6flXAe39QzX2AT9WAgFPWhX9c0Yp/aMeOf3a7kn+ErpR/aqB+fWileX1krXZ+X7l0f1nEdX9WznmAVtN+gFrThYBjzYt/b8ORf3u3loCHq5eAc6l9fXCteH1ttHV+aLx0fmTEdX9hy3l/Ys5/f2bMh39ux45/eL2Uf4KzmYCLqJqAfq1+fHyweX15tXZ9dbt2fnLAd35wxHx/ccaCf3XEin97vpF/graXf4msm4CQo5uAg4CBcYOAhHGCgIdygYCJcoCAi3N/gYxzfoGMc36BinR+god0f4KEdYCCgXeCgX94hICEcYOAjXGAf5Vyfn+ccnuBoXN4g6Nzd4ehdHeJnHV5i5R1fIyMd4CLhXiDiYB5fn6HcXx9lnF5faJydn+scnKDsnNvibN0bZCvdW6XpnVxmpt2dpuReH2ZiHmEloJ6dXqKcXN6nHFwfKtybIC1c2eHunRkkbh1Y52ydmSnp3dprJt3ca2QeXqpiHqDo4N7a3eKcml4nnJmfK1zYoO2dF6PuXZbnbV2Wqysd1y3oXhjvZZ5bL2Mene3hnuCr4N8Y3eKc2J6nHRfgKl1W4uwdleasHdTq6t4U7uieVbGmHldy496aMmIe3XBhXyCt4N9XnuIdVx/lnVZiJ92VpakeFGmo3lOuJ56TceXelHRkHtZ1Ip7Zc+GfHPGhX2Bu4V9XIOFdlqJjnZXk5R4U6KWeU+ylXpMw5J7S9COe0/XinxY14h8ZdGHfXTHiH2CvIl+Xo+Cd12UhndZnol4VayKeVG7intNyYl7TtOHfFLYh3xc1oh9ac+KfXfFjH6Fuo5/ZZmAd2OegXhgp4F5XLOBelfAgntVy4N8VtKEfFvVh31k0op9cMuOfn3BkX+JtpJ/caF/eG+lfnhrrX15Z7Z9emTAfntiyIB8Y82EfGjOiX1wy45+esSSfoS6lX+OsJeAgKV/eH6ofXh7rnx5d7V8enS8fntywoF7c8WGfHfFjH19wZJ+hbuWf42ymn+UqpqAgYGBa4GAgmuAgIRsgICGbX+AiG5+gYhufYGIb32BhnB9goRxfoKBcn+Cf3SAgn11gIODa3+CiWt9gY9se4GUbXiCmG52g5lvdYaYcHSIk3F2io1yeIuGc3uLgHV/inx2eISGa3eDkWt1gppscoKibW6Ep25siKdvao6kcGuUnXFtmJRzcZqKdHeagnZ9mH13bYSIa2yDl2xqgqRtZ4OtbmSHsW9hjrBwYJiqcWGhoHJlqJV0bKuKdXSqgnd9p314YoKKbGGCnG1fg6puXIazb1qNtnBYl7JxV6Spc1qvnXRft5F1aLuHdnK5gHh9tHx5WIGKbliCnW5WhaxvVIu0cFKVtXJQoq9zUbCldFS8mHVbxI12ZceEd3LEfnl+vnx6UoKKb1KEm3BQialxT5Kvck2er3NLrKh0TLuedlDHk3ZZzYp3ZM6DeXLKf3qAw357UYWIcFCIl3FPkKJyTZqnc0unpnRKtqF2S8OYd1DNkHhZ0Yl5ZtCEenTLgnuDw4J8VYqGcVSOkXJSlplzUKGddE6unXVNvJl3TseUeFTOjnle0Yp6as+Ie3nJiHyGwIh9XpCEcl2Vi3NbnJF0WKeUdVazlHZVvpN3V8eQeF3MjnlmzY17csqNfH/Djn2Mu45+bZaCc2yZh3NpoIp0ZqmNdWSzjnZjvI94ZcOPeWrHkHpzxpF7fcOTfYi8lH6StZR/f5iBdH2bhHR7oYZ1eKiIdnawi3d1t414dryQeXq+k3uBvZZ8ibmZfZG0mn+ZrZqAgIGAZH+BgWR/gYFlfoCCZn2Ag2d9gINpfIGDanyBgmt8gYBsfIJ+bn2CfG9+gXtxe4WBZHuFhGV6g4dmeIOJZ3aCi2h0g4xpc4SLanKGiGtziINtdIp+b3aKeXB5inZycoqDZXGJimVwh49mboWUZ2yEl2hqhpdpaIqVa2iPj2xqk4hubZaAb3GXenF2l3ZzZo2GZWWLkGZkiZlmY4efZ2GHomlfiqFqX5Gca1+YlG1in4pvaKSBcG6menJ2pXV0WY6IZlmMl2ZZiqJnWIiqaFeKrGpWj6hrV5igbVmilW5eq4pwZbGAcW6zeHN4snR1T42KZ0+Mm2hPiqloT4uxak+OsmtPlqxsUaCiblSslm9btolxZLx/c2+9eHV7vHV3SIuKaEiLnmlJi6xqSY60a0qTtGxLna5uTaijb1K0lnFavYlzZcJ/dHLDeXZ/wHd4R4mKakeKnWpHjKtrSJGzbEmZs25Ko61vTa6icVO5lnJcwIt0aMSDdnbEfniEwXx6S4iJa0yKmmtMjqdsTJSubUydrm9Op6lxUbKhcli7l3RhwI92bsOId3zBhHmJvoN7V4iIbFaLlmxWkKFtVZenb1WgqHBXqaVyWrKgc2G5mXVrvZN3dr6PeYO8jHuQuIt9Z4mGbWeMkW5mkZpuZZigcGSgonFlqKFzaLCfdW61nHZ3uJl4gbiWe421lX2XsZN/e4qFbnuMjW95kZVweJeacXeenXJ3pZ90equfdn+vn3iGsJ96jrCefJetnX6fqZuAfoF/W36Bflt+gX5cfYF9XX2AfV98gH1ge4B8YnuBfGR7gXtle4F5Z3uBeWl8gXhrd4d/W3eHflx2hX1ddoR8XnSDfF9zgnxhcYN7YnCEeWRwhnZmcYdzaHKIcGp0iG9sbY+AXGyOgVxsi4Jda4eCXmqFgl9phIFhZ4Z/Y2eJfGRnjHdmaZByaWyRbmtwkmxtYJaCXGCTh11gj4peYIqMX2CHjWBfhotiX4mHY1+OgWVhlHpnZZlzaWqcbmxvnWtuU5qFXVOWjl5UkZVeVouZX1aImWFXh5ZiWIuPZFqShmZemn1oY6F0a2umbm1yp2tvR5mHXkmWlV9KkZ9fTYulYE+IpmJRiaFjU46XZVeXjGddoIBqZad2bG6sb294rmxxQJWJX0GTm2BEjqhhR4qvYkqJsGNNi6plUZKfZ1aakWlepIRraKt5bnOwcnB+sm9zPo+LYUCOnmFCi61iRYm2Y0iKtmVMjbBmUZSlaFidl2thpYptbKx/cHmweHOFsXV1Q4mLYkSIn2JGh69jSYi3ZEyKuWZQj7NoVpapal2enW1npZFvc6qHcoCtgHWNrn14T4OKY0+DnWRRhKxlU4a1ZlaKt2hZj7RqX5asbGedom9wophyfKaQdYioiniUqIZ7YH+JZWGAmmVhgahmYoSxaGSJtGpnjrNsbJSubnOap3F9n6B0h6Gad5KilXqdopF9dXyIZnV9lmd1gKNodYOranaIsGx5jbFufZKvcYOXrHSLmqd3lJyjep2cn32lm5uAfYF/TX2BfE59gXlPfYF3UHyAdlJ8gHVUe4B0VnqAdFl6gHRbeoBzXXqBdGB6gXRidIl9TnSId050h3FPdIVtUXODaVJygmdUcYFmV3CBZVlvgmRbboNkXm+EZGBwhGVjaZR9T2mSdk9qjnBQaopsUWqFaFNpgmZVaIFkV2eCYllmhGBcZ4ZeXmiIXmFqiV9jW55+T1yaelBelHZQYI1zUmCGcFNhgm1VYYBpV2GCZVpihWJcZIleX2eMXWJqjl5kTqSAUFCfgVFTl4FRVY6AUliFfVRaf3lWW350WF2AbVpghWddZIthYGmPXmNvkl5mQ6WDUUWgilFJlo5STYyQU1GCjlVVfIlXWHuBWVx/d1xhhG5fZ4tmYm6RYWV2lGBoO6CGUj6bklJCkptTR4efVEx/nlZReZhYV3mOWl19gl1kg3ZhbIpsZHWQZmh/lGRrOZeJUzuSmVNAi6ZURYKsVUt6rFdRd6VaWHeaXF97jWBogoBjcoh1Z32ObmuHkmtvPYyKVD+InlVDgqxVSXu0V092tVlVdK9cXHalX2V6l2JugIpmeYZ/a4WLd2+QjnNzSICLVkp+n1ZNeq9XUna4WVdzultdcrZeZXSsYm15oGZ3fpRqgoOKb46HgnOZin53WXeLWFp2nlhdc65ZYHG4W2Vwu15qcblhcXSyZXl3qGmDfJ9ujYCWc5iDjneihol8bnGKWm5xnFtwcKtccm+1XnZwumF6cbplgHS2aYd3sG2Pe6hymX6hd6KAm3yqgpWAfIJ9OHyBeDl8gXQ6fIFwPHyAbT58gGtBe4BqRHqAakd6gGtKeYBsTXmAbVB5gG9Tc4p6OXOJbjp0h2M7dIVZPHSDUz9zgE9Bcn9NRHB+TEdvfU5Kbn1QTW1+U1BtflhTZ5d4OmiUaTtpkFs7a4tQPWuFSD9rgENBanxBRGl6QEdneUJKZ3pETmd6SFFnek5UWqN4O1yfajtfmF08YY9SPWOFSj9kfEVCZXZCRWRzQUhkc0FLZXRCTmZ1RVJodktVTqx6PFCmbzxUnGY9WI9dPlyCV0BfdlFCYW9NRWNrSUlka0dMZ21GUGpwR1RtckxXQ65+PEaneT1Lm3Q9UYtuPlZ7aUBbb2NDX2dcRmNjVUpnZFBOa2ZMUnBqS1d2bU5bPKmBPT+hgz1FlIM+S4OBP1JzfUFZZ3ZEX19tSGVcY0xrXVtRcWBUVnhkUVuAZ1NfOZ2EPjyWjD5CiZE/SXqSQFFrj0NZX4hGYFh9S2hWcU9wV2ZVeFteWoFfWWCKY1llPI6HPj+Hkz9FfJxATG+gQlRinkVcWJZJZFOLTm1Rf1N2U3NZgFZpX4pbY2aTXmFrRn6IQEh5mEFNcKNCVGWpRVtbqEhjVKJNa1CXUnRPi1h+UX9fiFR1ZZJYb2ycXGxyVXCJQldsmkNbZqZFYF6tSGZXrkxtUqpRdk+hV35Pll6IUYtlklSCbJxYe3OlW3d5Z2eJRmhlmkdrYKdJb1uvTHRWsVF7U69WglKoXIpSoGOTVJdrnFeOcqVaiHmtXYOAgICAhICAgISAf4CEgH+ChYB/g4WAf4WFgH+HhYB/iIWBgIiFgoCHg4OAhoKDgIWBgX2Ag4F8gIOAfIKEgHyFhIB8ioR/fI+Ff32UhX9+loWBf5WFg3+Sg4Z/j4KIf4yBg3Z/gYN1foKBdYCCgHeEg394ioR9eZKEfHuahXx/noV+gZyFgoCYhIZ+lYKKfZGBhG1+gYRtfIKCb3yDgHN+hH93hIV8eI2FenyXhnmCnoZ7hZ+Ff4OdhIR+mYKJe5WBhGl9goNpeIKBbHaDf3B3hH53fod7eomId3+Sh3aGmoZ3iZ+Fe4afhIGAnIKHe5mBgmh8goFodYOAanGEfm9yhX14eIh5fYaKc4SOiHCLlodyjZyFdomfhH6Bn4KFe5yBgGl8g39qdIR+a2+FfXBvhn15dop3goWLboqLiWuRkodtkZmFc4ufg3uDoYKDfZ+BfnF8hX5ydYZ9c3CHfHduiXx+dox0iIaOaZGJiWaVj4hqk5iFco2fg3qFooKCf6CBe319h3p9eId4f3OJd4JyineKdo5vkoKNZ5eHiWaYj4drlJmFc46gg3uHooKCgaGBd4Z+iHaGe4hzh3iJcIt2im6QeIpql3+KaJmHiGqYkYZvlZqEd4+gg32JooGDg6CAd41/h3WOfYdzj3uIcJF7iG6VfIhsmIKHbZqKhnCYk4V1lJuDe4+fgoCJoYGEhJ6AeZJ/h3iTfod2lH6HdJV/hnOXgYZymYeGdJmOhXeXlYN7k5uCf46egYOJn4GGhZyAgn6Bh4J+g4eBfoWGgX6IhoF/i4WAf4yEgICNg4GAjIOCgIqCg4CIgYOAh4GEgIWAhXSDhYR0iIWDdY+FgXeWhYB5nIR/faGEfoCig3+Cn4OCgpqChYKVgYiBkYGKgI6AiGiEhIZpi4SEa5OEgG6bhH10o4R7e6mEeoKrg3uHqYN+h6OCg4WdgoiCl4GMgJOAiF6Dg4ZgiIODY46Ef2qVhXtynYV3faOFdYeohHaNqIN5jqWDf4qhgoaEnIGMf5eAh1qAhIVcgoSBYYSFfWqIhnh1j4ZzgpeGcI2ehXCUooRzlKSDeo+igoKGn4GJgJuAhVt+hINeeoV/ZHiGe256h3V7gIdwiYqHa5SUhmqam4VtmaCDdJKign2JoYGGgZ6AgWJ7hn9lc4Z8bG6HeHZuiHODdYhskYGIZpuNh2SfloZonZ2EcJWignqLo4GEgqGAfG96h3pycId4eGqIdIFpiW+NcIlomX2JYqGJiGCjk4Zln5uEbpaignmNpIGDhKKAd397iHWBcohzhmuJb41qiWuYcIlloXyJYKaIiGClkoZmoJuEcJeignqOpYGDhqOAdI18iHKOdolvknGJbJhwimifdIlkpn2IYqiIh2Wlk4ZroJyEdJiign2PpIGEiKOAdZd+iHOYeohwmneIbZ53iGqjeohopoGHaaeKhmyklIVyn5yDeZeigoCQo4GGiaGAeJx/h3edfId1n3uHcqF8h3CjgIZwpYaGcaSOhXWhloN6nJ2Cf5ahgYSPooGIiaCAhH6Cg4R+hYODfomDgn+MgoF/j4GBgJCAgYCQf4GBjX+CgYt/g4GIf4SAhn+FgIR/iHSFgod1j4KFdpmCg3ihgYB7qIF/gKuAfoOpgH+Go3+Chpx/hYWVf4iDkH+Lgox/iWeHgYdplYGEa6KBgHGtgXt5tIF5greBeIq0gHmOroB+j6WAg4ydf4mHln+OhJJ/h12HgYVflYGBZaGCe26rgnZ7sYJyiLOCcZOygXKZrYB3maaAf5Ogf4aMmn+NhpZ/hViFgoJcj4J9ZZeDd3GdhHGBooRskqWDap6mgmukpYFwoqOAeZqggIKQnX+Lh5l/gVyBg39hhIR6a4eEdHqKhW2LjoVnnJOFY6iYhGSsnIJpqJ+Bcp+ggH2Tn4CHiZx/fWd+hXpteoV2d3eGcIZ4hmiXfYZipoWGXa+NhV2xlYNjrJyCbqGggXmVoYCEip9/eHh7hnV8c4Zxhm2Ha5NtiGShc4dernyHWbWHhVq0koRhrpqCbKOggXiXo4CDjKKAc4l7h3GNcYdtlWuIZ59qiGGqb4hcs3qHWbeGhlu1kYRirpqDbaOhgnmYpIGDjaOAcZh8h2+bdIhroW6IZqhtiGGwcoddtnuHXbeHhWC0koRorZuDcqOignyYpYGFj6OAc6J9h3Gkd4dtqHSHaa10h2ayeIdktX+GZbWJhWmxk4NwqpyCeKGigYCYpIGHj6OAeKd+hneoe4Z0q3mGca56hW+wfYVusoSEcLCMhHOslYN5pp2Cf56hgYWWo4CKjqGAhX+CfYR/hn2Df4p9gn+OfYGAkHyBgJF8gIGQe4GBjXuBgYp7g4GHfISBhHyFgYN9iXiGfIh4kXyFeZx8gnumfH9+rHx9gq18fYaqfH6Io3yBiZt8hIeTfIiGjX2LhIl9iG2JfIVumnyCcal8fXa1fHl+u3x2iLx8dZC3fHeUrnx8laR9gpKafYiNk32OiI5+g2OKfIFmnHx8bKt9dna2fXGDvH5tkbt+bJ22fW+jrX11oqR9fZ2cfYaVln6OjZF+fl+IfXxjl353baN+cHurf2qMrn9lnq5/ZKuqf2axpX5tr6B+dqabfoGbl36LkZR+emKFf3dojX9ydJSAa4WYgWSZmoFeq5uBXLibgF68m4BluJp/cK2afnygmX6IlJd/dW6AgHJ1gYFtgoKCZpOEg1+mhoNZt4qCVsGOgljDk4FfvJeAa7Caf3iim3+FlZt/cYB9gm6GeIJpknWDYqJ0hFuyeIRVwH6DUseGglTGjoJdvpaAabGbgHejnn+Dl55/bpJ8g2uXdINmoW6EYK5thFq7cYRUxHmEUsiDg1bFjYJfvZaBa7GdgHijoICEl6CAbqJ8g2umdIRnrW6EYbZthFy/cYRYxXmEWMeEg1zDjoJlupiBcK+egXyjooCGl6KAcqx8g3CvdoNstHKEZ7pyhGO/dYRhw32DYsKGgme+kIJvtpmBeKyfgYGhooCJl6KAerB+gniyeYJ1tXeDcrh3g2+8e4JuvYGCb7yKgnO3k4F5sJuBgKeggIeeooCMlaGAhH+Cd4R/hneDf4l3goCNd4GAj3eAgZB3gIGPd4CCjHeBgoh4goKFeYOBgnqEgYF7iHuGdoZ7kXeEfJx3gX6kd36Aqnd8hKt3e4ioeHyKoHh/i5h5goqPeoaIiXuKhoV8hHSJdoJ1mnZ+d6l3enu1d3WCu3hyi7t4cpO1eHSYq3l5maB6f5eWeoaSjnuMjYl8fW2Ldnpvnnd2c694cXy6eGyIvnlolrx5aKK1emupq3pxqqB6eqWXe4OekHyMlot9dmiKeHNsnHhudat5aYKzemOStXtfpLJ7XrKre2K5o3tpuZt7c7KVfH+nkH2KnI19b2uHeW1wlHpofJ57YoyjfFygpHxXs6F9VsGdfVnHmHxixJV8bbuTfXuukX2HoZB+a3SDe2h7inxjiI58XZqQfVeukH5RwJB+UMyPflPPkH5cypF9ab+Sfnexk36Fo5N+aISAfGWLgH1gmH9+Wql/f1O7gH9OyoJ/TdOGf1DTin9azI9+Z8CTfnayln6EpJd/Z5V9fmWceX5gp3V/WrV0gFPEdoBPz3uATtSBgFPTiX9cy5B/ab6Wf3ixmn+Fo5t/aqV8fmiqdn9jsnJ/Xr1xgFjIc4BVz3mAVdKBgFrPioBjx5J/b7uZf3yunX+Hop2Acq99fm+yd39ruHN/ZsByf2LHdYBgzHuAYcyDgGbJjIBuwZWAeLebgIKrn4CLoJ+AfLJ9fnq1eX53uXZ+c752f3DCeX9uxX9/b8SHf3TAj396uZd/gbCdgImmoICPnKCAg4CCcYOAhXGCgIhygYCLcoCAjXJ/gY1zf4GMc3+CinR/goZ0gYKDdoKCgHeDgX95hH+FcYN/j3GBf5hyfoCfcnuCpHN5haVzeIiidHmKm3R8i5N1f4uLd4OKhHiHiIB5f3uIcX17mHF5fKVydX+wcnKEtXNvjLV0bpOvdHCZpnV1m5p2e5qQeIKXiHmJkoJ6dnaKcXN3nXFweq1ya4G4c2eKvHRklrl1Y6KxdmaqpnZsrZt3dauQeH+liXqInoR7bHOLcmp2nnNme610YYa2dV2UuHZapLN2WrKqd127oHhlvpZ4b7qOeXuxiHuHp4V8ZHSJdGJ4mnRegaZ1Wo+sdlWgrHdSsqd4UcGfeVbKlnley496asWLeni6iHuFrod9X3qGdV2AknZZi5p3VJudeE+unHlMwJh6TM6TelDUjnpZ04t7Z8qKe3a+inyEsYp9XYaDd1uMiHdXmIx4UqmNeU26jHpJy4t7SdaJe07ZiXxY1Yp8ZsyLfHW/jX2EsY9+X5SAeF2agXhZpYF5VLSBek/DgXtL0IF8TNiDfFHZh3xb1Ip9acqOfXi9kn6GsJN/ZqF/eGOmfHlfsHp6Wrx5e1bIentT0X18VNaCfFnVh31jz419cMWSfn25ln6JrZd/cKp+eW6uenlqtXd6Zr53e2LHeXtgzn18YdCDfWbPin1vyJB+eb+WfoS0mn+OqZuAfq5+eX2xenl5tnh6dbx4e3LCentwxn98cciGfXXFjX18v5R+hLeaf4ytnX+TpJ2AgoCBa4GAg2uBgIVsgICHbX+AiW1+gYlufYGJbn2Chm9+goNwf4KAcoCCfnSBgXx1gIKEa3+Bi2t9gZJse4GYbXiCm212hJxudoeZb3aKlHB4i4xxe4yFc3+LfnWDiXp2eYKHa3eBk2t1gZ5scYKmbW6Fq25si6pva5GmcGyXnXFwmpNydpuJdHyZgXaDlnx3boCJa2yAmmxpgadtZoSwbmKKtG9glLFwYJ6qcWKnn3JorJNzcKyJdXmpgXeDpHx4Yn6KbGF/nW1egqtuW4i0b1iStXBWn7FxVqynclq3m3NhvJB1a7yGdne3gHiDsH15WX2KbliAnG5WhapvUo+xcU+csHJOq6pzTrqgdFPFlXVcyot2Z8iDd3XBf3mDuH56U4CJb1KEmHBQjKNxTZiockqnpnNIuKB1ScaXdU/QjnZY0od3Zc+DeHTGgXqDvIF7UoeGcVGLkXFPlZlyS6Kcc0iym3VGwpZ2SM6Qd07VinhY1oZ5ZtGFenXHhXuEvIV8Vo+EclWVinJSno9zT6yRdEu6kHZKyI13S9KKeFHWiHlc1Yh6as6Ie3nFinyHuot9YJmCc16dhHNbpoZ0V7KHdVS/h3ZSyYd3VNGHeFrTiXpk0It7ccmNfH/AkH2MtZF+bqCAc2ykgXRpq4F1ZbWCdmK/g3dhx4R4Y8yHeWjNi3pxyY97e8KTfYe5lX6Rr5Z/f6OAdH2mf3R6rH91d7N/dnS6gXdzwIV4dMSJenjDjnt/wJN8h7mYfZCxmn+XqZqAgIGAZICBgWR/gIJlfoCEZn6AhGd9gYVofIGEaXyBgmp9goBrfYJ9bX6Ce29/gXpxfISCZHuEhmR6g4pleIKNZnaDkGd0hJBoc4aOaXOIiWt1ioNsd4t9bnqKeHB+iXVycoiEZHKHjGVwhZRlbYSZZmuGnGhpiZtpaI6XammTkGtsl4dtcZl/b3aZeHF8l3RzZomHZWWIk2Vkh51mYYekZ1+Jpmhej6RqXZeda2CglGxkpolua6l/cHOoeHJ8pXR0WomJZlmImGZYiKVnVomsaFSOrWlTl6hrVKKfbFitk25etIdvZ7h9cXK2d3N9snR1T4iKZ0+Im2dOialoTY2vakyVr2tMoKlsTa2eblK4kW9awIVxZcN8c3LBdnV/u3R3SYeKaEmJm2lIjKhqR5Oua0adrWxHqaZuSbabb0/BjnFZyIRyZcl8dHPGeHaBwHd4SIiJakiLmWpHkKRrRpmpbEWkqG5GsaFvSb2XcU/HjXJazIV0Z8t/dnbHfXiFwHx6TYuHa02OlGtMlZ1sSp6hbUmqoG9KtptwTcGUclTIjXRey4d1bMmEd3vEg3mJvIN7WY+FbFiSjmxWmZVtVaOZb1OtmXBUuJZyV8GSc13GjnVox4x3dMSKeYK+inuPt4p9apKDbWmVim1nnI5uZKSRcGOuknFjtpJzZb2RdWvBkXZ0wJF4f72Reou3kn2VsJF/fpSCbn2Xhm56nIpveKOMcXarj3J1spB0d7eSdny5lHiDuJZ6i7SYfJSvmX6dqJiAfoGAWn6Bf1t+gX9cfYF/XX2Af158gX5fe4F+YXuBfWJ7gXtkfIF5ZnyBeGh9gXdqeIaAW3eFgFt3hIBcdYOBXXSDgV5yg4BgcYR+YXGGe2NyiHdlc4lyZ3WJb2l4iG1rbY2BW22LhFxsiYZca4eIXWmGiF9nh4dgZ4qDYmeOfmRpkXhmbJRxaHCVbWp1lGpsYJKDXGCQilxfjI9dX4mSXl6Ikl9dio9hXY+KY16WgmRinHlmZ6ByaW6ibGt1oWluUpSGXVOSkF1TjpheU4udX1OKnWBTjphiVZWQZFiehWVdpntoZatxam6ta2x3rWlvR5OIXkiRll5JjqFfSoymYEuNpmJMkp9jT5uUZVSliGdbrnxpZbRybHC2bG57tGpxQJCJX0GPml9CjadgRI2tYUaQrGNIl6RlTKCYZ1Kri2lbs35rZrh0bnO6b3CAuG1zP4yKYECLnGFBjKliQ46vY0WTrmRIm6ZmTKSbaFOujmtetYJtarl5cHi6dHOGt3N1RYiJYUWJmmJGi6djR4+tZEmVrGZMnqZoUaecalmvkW1jtYdvcLeAcn63fHWMtHp4UYWIY1KHl2NSiqJkUo+oZlSWqGhWn6RqW6edbGKtlW9tsY1yebOIdYaxhXiTroN7ZISHZGSGk2VjipxmY4+iZ2OWo2llnqFsaaSdbnCpmXF5rJR0hKyRd4+qjnqap4x9eoOFZnmFj2d4iZdod46caXeUn2t4m6Bue6CfcYCknXSIppt3kKWZepqjl32ioJWAfYF/TH2BfE19gXpOfYF5T3yAeFF8gHdTe4B2VXuBdVd6gXRZeoF0XHuBc157gXRhdYh9TXWHeU50hnRPdIRxUHODblFygmxTcIJqVXCDaFdvhGZacIVkXHGGY19zhWRhaZF+TmmPeU5pjHVPaYhyUGiFb1JnhGxUZ4RpVmaGZVhniWJaaYteXWuNXV9vjV5iW5l/T1yWfU9dkXtQXot5UV6GdlJehHNUXoVuVl+JaFhhjmNbZZJeXmmUW2FvlVxjTp6CT0+ahFBRk4ZQU4uFUlSGg1NWhH5VWIZ2V1qLbllekWZcZJdfX2ubXGJynFxlQp6EUESZjFFGkpJRSoqUU02EkVRQg4pWU4aBWFiMdVtek2teZppiYW+eXmR5oF1oO5mHUT2UlFJAjp1SRIehVEiCnlVMgpZXUYaLWliNfV1glHFgaptnZHWfYmeAoWFrOZCJUjuNmVM+h6VUQoKqVUeAqFdMgaBZUoWUXFqMhl9jlHhjb5puZ3ueaWuHn2dvP4aKVECEm1RDgahVR36vV0t+rllRgKZcV4WbX1+LjWJqkoFmdpd3aoKacm+Pm29zS32KVUx8m1ZPe6hXUXqvWVV8r1taf6peYISgYmmKlWZzj4pqf5OCbouVfHOXlnp3XnaJWF52mVhgdqVZYnesXGR6rl5ofqthboOkZXWIm2l/jJNuiY+Mc5SQh3efkIR8dHKIWnRzllt0dKFcdXaoX3d5q2J6fatlfoGnaYWFom2NiZxylYuXd5+Lk3yni4+AfYF+N32BeTh9gXU5fIFyO3yAbz18gG0/e4BsQnqAbEV6gGxIeoBsS3qAbU56gG9Rc4l6OHOIbzl0hmY6dIReO3OCWD1ygFRAcYBRQnB/UEVvf1BIboBRS2+AU05vgFdRZ5R5OWiSazppjl87aolWPGqETj5pgElAaH5GQ2d9RUVnfkRIZ39FTGiASE9qgE1SWp95OlubbTpdlGI7X4xYPGGDUT5hfUxAYnpIQ2J5RUZje0NJZH1CTWd/RFBqgElTTaZ8O0+gcztSl2s8VotkPVmAXT9beFdBXXRRRF90S0didkdLZnpFTmp8RVJvfklWQqZ/PEWgfDxJlHk9TYZ0PlJ6bkBWcWdCWm1eRV5uVkljcU5NaXVKUXB5SFV3fEtaO5+CPD2Yhj1CjYg9SH+GP05ygUFTanhEWWdtR19oYktmbFhQbnFQVXd1TVqAeE9eOZOFPTuNjj1AgpQ+RnWVQE1qkUNUY4hGW2F7SmJjbk9rZ2JUdWxZWX9wVV+Jc1VkPYSHPkB+lD9EdZ1ASmygQlFjnUVYXpRJX12HTmhfelNxY21ZfGhkX4dsX2WRb15rSHSIQEpxl0FOaqJDU2OmRVldpElgWp1NZ1qRUnBchVh6YHlehGRvZY9oamyaa2hyWWiIQ1tmmEReYqNGYV2oSWZaqE1sWaJSc1mZV3tcjl6EX4RljmN8bJhmdnOiaXR5bmGISG5glklwXaJLc1uoTnZaqVJ7WqZXgVufXYhdl2SQYI9rmWOIcqJmg3mqaICAgICAg4CAgIOAf4GDgH+Cg4B/g4SAf4WEgH+GhYB/h4WBf4eFgoCHhIOAhoKDgIWBgX2AgYF9gIKAfIKCgHyFg4B9ioN/fY+Ef32ThH9+lYWBfpSFg36RhIZ+j4KHfo2Bg3Z/gIJ1f4CBdoGBgHeEgn95ioJ+epGDfXuZhH1+nYV/f5yFgn6YhIZ8lYKJfJKBhG5+gINufICCcHyBgHN/gn93hIR9eI6EenuXhXqAnoV7gp+Ff4Cdg4R8mYKIepaBhGl9gINqeIGBbHaCf3F4gn53foV7eYqGeH2ThnaDm4Z3hZ+Fe4Kgg4F9nYKGeZmBgmh8gIFpdYGAa3KCfnBzg354eYZ6fIeIdIKPhnKHl4ZziZ6Fd4Sgg35+oIKEeZyBgGl8gX9qdIJ+bHCDfXBwhH15d4h4gIaJcIeNh22MlIZvi5uFdIagg3yAoYKCe5+Bf3B8g35wdoR9cnGFfXZwh319d4l2hYaLbIyLiGqPkoZtjZqEdIihg3uCooKCfaCBfHt9hXt7eIV5fXWHeIB0iHiHeYxxjoSKapGKiGqRkoZujpuEdYmhg3yEooKCf6CBeIR/hneEfIZ1hXqHcoh4iHCNe4htkoKJa5OKh22Sk4Vyj5uDeIuggn6GoYGDgZ+AeIp/hnaKfoZ0i32Gco19h3CQgIdvk4WGb5SNhXKSlYR3j5uDfIufgoCHoIGEg52AeY6AhXiPf4V3kICFdZGBhXSShIV0k4qFdZOQhHiSloN7j5uCf4uegYKHnYGFhJuAgn6BhYJ+g4WBfoaFgX6IhIF/ioSAf4yDgYCMgoGAi4KCgImCg4CIgYOAh4GEgIaAhXSDhIR1iYSDdY+EgXeWg4B6nIN/fZ+Df4CggoCBnYKCgZmChYCVgYh/kYGKf46Ah2iEg4Zpi4ODa5ODgG+bg351ooN7e6iDe4Gqg3yEp4J/hKKCg4KdgYh/mIGMfpSAiF6DgoZgiIKDZI6Df2qVg3tznIR4faOEdoWog3eKqYN6iaaCgIWigYaAnYGLfZiAh1mAgoVcgYKBYoSDfWqIhHh1j4V0gZeFcYqfhHGPpIN1jqaCe4ikgYKBoYGIfJyAhVp+g4NdeoN/ZHiEe216hXZ6gYZxhouGbY+WhWyUnoRvkqODdoulgn6Do4GGfZ+AgWF7hIBkc4R8am+FeHRwhnOAd4ZujISGaJWQhmeYmYVqlaGDco6lgnuFpYGEfqKAfWx7hXtvcYZ4dWuGdX5rh3GJc4dqk4CHZZqMhmSbl4Vol5+DcY+lgnqHpoGDgKOAeHt7hnZ9c4d0gm2HcYltiG2SdIhomoCHY56MhmSdloVqmJ+EcpGlgnuJpoGDgqSAdYl9h3OKd4dxjXOIbpNziGqZeIhnnoKHZqCNhmidloVumJ+DdpKkgn6LpYGEhaOAdZJ+h3OTe4dxlXmHbpl6h2ycfodrn4WGa5+PhW+dmIR0mJ+De5KjgoCMpIGFhqGAeJd/hneYfoZ1mX6Gc5uAhnGdg4VxnoqFc52RhHabmIN6lp6Cf5GhgYOMooGHh5+AhH6CgoN+hYKDfomCgn+MgYF/j4CBgI9/gYCPf4GBjH+CgYp/g4CIf4SAhn+FgIV/iHSFgYd1j4GFdpmBg3ihgIB8p4B/gKl/f4Onf4CEoX+DhJt/hoOVf4mBkH+MgI1/iWeHgIdolYCEbKKAgHKsgHx5s4B6grWAeYmyf3uMrH9/i6R/hIedf4qEl3+OgZN/iFyHgIVflYCBZaGBfG+qgXd7sIFziLKBcpGxgHSVrYB5k6eAgI2hf4eGnH+NgZh/hVeFgYNcjoF+ZJWCeHGcgnKBoYJtkKWCa5qngW2dp4FymqaAepKjf4OJoH+LgZx/glqBgoBgg4J7aoWDdHmJhG6JjoRomJSEZaGbg2akoIFsn6OAdJWkgH6Lo3+Hgp9/fmV9hHxreYR3dXeFcYN4hWqTfoVkoIeFYKeRhGComoJmoqGBcJikgHuNpYCFhKJ/eXV7hXd6c4Vyg26GbI9uhmacdYZgp4CFXKyMhF6ql4Nko6CCbpmlgXmOp4CDhaR/dIZ7hnKJcoZukGyHaZpth2Okc4dfq36GXK6LhV6rloRmpKCCcJqmgXqQp4CEh6WAcpR8h3CXdYdsnHGHaKJxh2Spd4dgrYGGYK6MhWOql4Rro6CCdJqmgX2Rp4GFiaWAc559hnGgeYZuo3eHa6d4hmirfIZmrYWFZ6yPhGyomINyoqCCepqlgYGSpoCHiqSAd6N/hXakfIV0pnyFcah+hXCqgoVvqomEcamRg3WlmYJ6n6CCf5ikgYWRpICJiqKAhX+CfYR/hn2Df4p8gn+OfIKAkHyBgJB7gYGPe4GBjHuCgYl7g4GGfISBhHyFgIN9iXeGfIh4knyFeZ18gnumfIB/q3t+g6x7foaoe4CHoXuCh5l8hoaSfImEjX2Mgop9iGyJe4VtmnuCcal7fXe0fHp/unx3iLp8d4+1fHmSrHx+kaJ8hI2afYqJlH2PhY9+hGKJe4Flm3x9bKp8d3a1fXKEuX1vkbl9bpu0fXGfrX13nKV9f5aefYeOmH2Ph5R+f12IfH1iln13bKF+cXupfmuNrH5nnax+Zqeqfmmqpn5wpqJ9eZ2ffYOSm36MiZh+e2GEfnhni39zdJF/bIWVgGWYmIBgqJqAXrKcf2Gznn9orZ9+c6Kffn6Vnn6Ji5t+d22AgHR0f4BvgYCBaJKBgmGkhYJbsoqBWLqRgVu5l4BjsZ1/bqSgf3qXoX+GjJ9+c359gnCEd4JrkHODZJ9zg12ueINXuYCDVb6Kgli7lIFgspyAbKWhf3mZo3+EjaJ/b5B7g22Vc4Non26EYqpuhFy1c4RXvX2DVr+Iglm6lIFisZ2BbqWjgHqZpYCEj6R/b6B8hGyjdIRoqnCEY7JwhF65dYRbvX6DW72Kg1+4lYJor56BcqWkgH2apoCGkKSAcql9g3Csd4RssHSEaLV1hGW5eoNju4KDZLqMgmm1loJwrZ+BeaOkgIGZpoCJkKSAeK1+g3eve4N0sXqDcbR7g2+2gIJutoeCcLSPgnSvmIF5qJ+BgKCkgIaXpYCMj6OAhH+Cd4R/hneDf4p3goCNd4GAj3eAgY93gIGOd4GBi3eBgYh4g4GFeYSBgnqFgYF7iHqGdoZ7knaEfJx3gX6ld36Bqnd9hap3fIimd36JnniBiZZ5hIiOeoiGiXuMhIV8hHKJdoJ0mnZ+d6l2eny0d3aEund0jLl4dJOzeHeXqXl8lp55gpOVeomOjnuPiYp8fmqKdnttnnd3c653cn24eG2KvHhql7p5aqGzeW6mqXp0pKB6fZ6Xe4aWknyPj459d2aJd3RrmnhwdKh5aoOveWSUsnphpa96YbCpemW1o3tssZx7d6iXfIKdlHyMk5F9cmmGeW9vknpqfJp6Y42ee12hn3xZsp58Wb6cfFzAmnxluph8cK+XfH2iln2JlpV9bXSCe2t7hntliYl8X5uLfViujH5Tvo5+UseQfVbHk31fv5V9bLKYfXmkmX2Gl5h+aoR/fWiLfH1imHt+XKl7f1W6fX9QxoJ/T8yIflPKj35dwZV+arOafnilnH6FmJx+aZZ9fmecdn5ip3N/W7RygFXBdYBRynyAUc2Ff1XJjn9fv5Z/bLKcf3mln3+FmJ9/a6Z8f2mqdX9ksnGAX7xwgFrFdIBXynyAV8qFgFzFkH9mvJh/cbCff32kon+HmKF/cbB9f2+zd39ruHN/Zr5zgGPEd4Bhxn+AYsWIgGfAkoBvt5p/ea2gf4Kio4CLl6KAe7N+f3m1en91uHd/crx4f2+/fH9uwIN/b76Mf3S5lX96sZx/gaihgIieo4COlaKAg4CCcYOAhXGCgIlygYCLcoCAjXJ/gY1yf4GMc4CCiXOAgoV0goKCdoOBgHeEgX95hX6FcYN+kHGBfplxfoChcnyCpXJ6haVzeoihdHuKmXR+i5F1goqJd4aIg3iKhoB6f3mIcX16mHF6fKZxdoCwcnKGtXNwjrR0cZStdHOZo3V4mZh2f5ePeIaTh3mMjoN6d3SKcXV1nXFxeqxybIK2c2iNunRlmbd1ZqOvdWqqpHZxqpl3eqWQeIOeinqMloZ7bnCKcmx0nHNoe6p0YoeydV6XtHVbp692XLSnd2C6nndpuZV4dLKPeX+oi3qLnoh8Z3KIdGV3lnRggqF1W5GmdlakpXdTtaF4U8KbeFjHlXlixJF5bruOenuvjHuIoot8YnqFdWCAjXZcjZN3Vp6VeFGxlHlNwpJ5Tc2PelPQjnpcy456asCOe3iyj3yGpI99YYeBd16OhHham4V4VKyFeU69hXpLzIV7S9SHe1DUiXtbzY17aMCQfHeyk32FpZR+Ypd/eGCdfHlbqXp6Vbd6elDFe3tN0H58TdWCfFPTiHxdy498a7+UfXmxl36GpJh+Z6V9eWWqeHphs3V6W750e1bJdnxU0Ht8VdKCfFvPin1kx5F9cbuXfn2um36Jopt/ca99em6yeHpquXV6ZsF0e2LId3xgzH18Yc2EfWfIjX1vwJR+ebaafoSrnn+NoJ6AfbJ+enu1eXp4uXd6dL53e3DCenxvxYB8cMSIfXXAkH17uZd+g6+df4umn3+RnJ+AgoCBa4GAhGyBgIZsgICIbX+Aim1+gYpufoGIbn6Chm9/goNxgIKAcoGBfnSDgXx2gYCEa4CAjGx+gJRse4GabXmDnW13hZ1ud4iZb3iKknB7i4tyfouDc4KJfXWHh3p3en+Ha3h/lGx1gKBscoKobW+HrG5tjapvbZSkcG+Ym3F0mpFzepmHdIGWgHaIknx4b32JbG19mmxqf6htZ4WwbmONs29hl7BwYqKncWapnXJsrJF0daqIdX+kgXeInX15ZXqKbWN8nG1ggaluXImxb1mWsnBXpKxxWLGjcl25mHNlvI51cLiGdnywgXiHp395XHuJblt+mW9YhqVwVJKqcVChqXJOsaNzUL+adFXHkXVfyIl2a8KEd3m5gnmGroF6V3+HcFaEk3BSjpxxTpyfckutnXRJvpd0SsuRdVDRi3Za0IZ3aMiEeHe9hHqFsYV7VoiEcVWOi3JRmZBzTaiRdEm4j3VHyIx2SdKJd0/WhndZ0oZ4Z8mHeXe9iHuFsIp8WpOCcliZhHNVpIV0ULKFdUzBhXZKzYR3TNSEeFLWhXhd0Yh5a8eLe3m7jXyHro99Yp+Ac2Ckf3RdrX50WLl9dlTEfndTzn94VdKCeFvShnllzIt7ccKPfH+3kn2Lq5R+b6d/dG2rfHRqsnp1Zbt6dmLEe3dgyn54Ys2DeWjLiXpwxY97e7yUfYaxl36Qp5h/f6p+dX2te3V6snp2drl6d3O/fHhxw4B5csSGenfCjXt9vJN8hbSYfY6rm3+VopuAgIGBZYCAgmV/gIRmf4CFZn6Ahmd9gYZofYGEaX2Bgmp+goBsf4J9bYCCe2+BgXpyfYODZXyCiGV6go1meIKQZ3aDk2d1hZJodYePanWJiWt3i4Jteot8bn6Kd3CCiHRydIWFZXOEjmVwg5ZmboScZ2yHn2hqi51papGYamyWkGxwmYZtdZl9b3yYd3GClHNzaIWHZWeFlGZlhZ9nYoemaGCMp2lek6RqX5yca2Kkkm1oqYducKl+cHmmd3KConR1XISJZluEmGdZhqRoV4qraVWSq2pUnaVrVamcbVqykG5huIVwbLh8cXe0d3SDrXR2UoSJZ1KFmWhQiaVpTpCrakyaqWtMqKJtTrWXblO/jG9dxIJxaMN7c3a9d3WDtXZ3TYWIaUyHl2lKjaJqSZembEeko21HspxuSb+ScFDIiHFay4ByZ8l7dHbCeXaEuHl4TIiHakuMk2tKlJpsSJ+dbUatm25Gu5RwScaNcU/NhXJazoB0aMp+dnfCfXiGuH96Uo6Fa1GSjWxOm5JtTKaTbkqzkXBKwI1xTcmJclPOhXRezYN1bMiCd3u/g3mJtYV7XZSDbFuZh21ZoYpuVquLb1S3inFTwYhyVsiHdF3LhnVnyYd3c8KIeYG6inuNsIt9bJqBbWudg25opIRvZa2EcGK3hXJiv4ZzZMSHdWrFiXdzwox5fbuOe4mzkH2TqpF+f5yAb32fgG97pYFwd6yBcXWzg3N0uYV0dbyJdnq8jXiBuZF6ibOUfJGsln6ZpJaAf4GAXH6BgFx+gYBdfYCAXn2AgF98gYBgfIF/YXyBfWN8gXtkfYJ5Zn6BeGl/gXdreYWBXHiEglx3g4NddoOFXnSDhV9zhIRgcoaBYnOHfWN0iXhldopyZ3mJbmp9iG1sboqCXG6Ihl1th4pda4aMXmmGjWBoiYthaI2HYmmRgGRslHhmcJZxaHaWbGt7lGptYo2EXWGLjF1giZJeX4iVX16JlmBdjpJiXpWLY2CcgmVloXlna6RxaXOja2x7oWluVY6GXlWMkV5UippfVIqeYFONnWFTlJhjVZ2OZFmmg2ZfrXloaLBwa3Kwa219rGlwSo2IX0qMll9Ki6BgSoykYUuRomNMmptkTqWQZlSvg2hctnhqZ7lwbHO4a29/tGpxRIuIYESLmGBFjKJhRY+nY0WWpGRHoZtmS6yQaFG2g2lbvHhsZ75xbnW8bnGDt210RImIYUSKl2JEjaFjRJOlZEWbomZHpppnS7GPaVK6hGtdv3tuar91cHi8cnOGtnN2SoiHYkqKlGNJj5xkSZagZUqfnWdLqpdpULOOa1e6hm1ivn9wb717c324eXWLsnp4VoiFZFaLj2RVkZZlVJiZZ1Sil2lVq5NrWbOObWC4iG9quoRyd7iCdYSzgXiQrYJ7aIqEZWiMi2ZmkpBnZJmSaWShkmpkqZBtaLCOb26zjHJ3s4p1gbGKeIysinuXpop9fYqDZ3yNh2h6kotpeJiNa3efj2x3pY9veaqPcX6skHSFrJB3jamRepalkX2en5GAfoF/Tn2BfU99gXxQfYF7UXyAelJ8gHlUe4F4VnuBd1h7gXZae4F0XHyBc199gXRhdoZ+T3WGe1B1hHhQdIN2UXOCdFNygnJUcYNwVnGFbFhyhmlac4dlXXWHZGB3hmRiao5/UGqMfFBqiXpRaYZ4UmiFdlNohXNVZ4dvV2iKallpjWRbbI9gXnCQXWB0j15jXZSAUF2RgFFejYBSXol/U16GfVRdh3hVXotyV2CQa1ljlWRcaJhfX26aW2J1mVxkUJeCUVGTh1JSjolSU4mKU1SHh1VViIFWV414WFqUb1tfm2ZdZqBfYG+iW2N3oVtmRZWFUkaSjlNIjZNTSoiVVEyHklZOiYpYUpB/WleYc1xeoGhfZ6VgYnGnXGV8plxpP5CHU0COk1RCipxURIeeVkeHmldKi5JZT5KFXFabeF5eomxhaadkZXWpYGiBqGBsPomIVD+IllVBhaBWRIWjV0eGoFlKjJdbUJOKXlebfWFhonFkbaZpaHqnZWyHpmZvRIKIVkWCl1ZHgaFXSYOkWUuGoltPjJleVZSOYF2bgmRnoHhnc6Nxa4CjbW+NoW1zUXyHV1J8lVhSfp5ZVIGiW1aGoF1ZjJpgXpORY2aZh2dwnX9re556b4ied3OUnHZ4ZHiGWmR5kVpke5pcZH+dXmWFnWBoi5ljbJCTZ3OVjWt7mIdvhpmDc5GYgXibloB8eXaFXXl4jl14epVfeH6ZYXiEmmR5iZhnfI6WaoKRkm6Jk49zkZSMd5qSi3yikImAfYF+O32Bejt9gXc8fYF0PnyAckB8gHFCe4BvRHuAb0d7gG5Je4BuTHuAbk97gG9SdId7PHSGcjx0hWo9dINkPnOCX0BygVtCcYBYRHGBVkdwgVVKcYJUTXGCVVBzglhTaZF6PGmPbz1qi2Y+aoZeP2qDV0FpgVNDaIBPRWiBTEdog0pKaoRJTWyFSlBvhE5UXJl7PV2WcT5ej2g+X4hhQGCCWkFhflVDYX5QRWKAS0hkg0dLZ4ZFTmqHRlJvh0pVT559PlGZdz5TkHE/VYdrQFh/ZUJZe15EW3pXRl59UEligkpNZ4ZGUG2IRlRziUlYRZyAP0eWgD9KjX5ATYJ6QVF6dENUdWtFWHZhSFx6WEtif09PaYRJU3GHSFd6iEpbPpWDQECPiEBEhYpBSHuJQk10g0RRcHlHVnFtSl12YE5kfFZSbYFPVneETFuBhk5gPYmFQT+Ej0FDfJRCR3OVRExtj0ZSa4VJWG53TV9yalFoeF5Wcn1WW32AUmCIglRmQnuHQkR3k0NHcZpETGucRlBol0lWZ41MXGqAUGRvc1VudGdbeXlfYIR8W2aPfVxsTm6HRVBrlEVSaJxHVmWfSVpjm0xfZZNQZWiHVW1se1p2cXFggXVpZox3Zm2WeGVzYGSHSGFjk0liYZtLZGGeTWdhnVFrY5ZVcWeNWnhrg2CBb3tminJ0bZR0cXOddXB5dV+GTXVfkU51X5lQdl+dU3hhnFZ7ZJhbgGeSYIVri2aNboVtlXCAc51yfXqkc3uAgICAgoCAgIKAgIGDgICCg4CAg4OAgISDgH+FhIB/hoSBf4eEgX+Gg4KAhoKDgIWAgX6AgYF9gIGAfYKCgH2FgoB9iYJ/fY2Df32Rg399koSBfpKEg36Qg4V+joGGfoyAgnd/f4J3f4CBd4GBgHmEgX96iYJ+e5CCfXyWhH19moR/fpmEgn2Xg4V7lIGIe5GAhHB+f4NwfICCcnyBgHV/gn95hIN9eY2De3uVhHt+nIR8f52Ef32bg4N6mIGHeZWAhGt9gINseYCBbneBf3N5gn54f4R8eomFeX2ShXiAmoR5gp6EfH+eg4B7nIGFeJiAgmp8gIFrdoCAbXOBfnF0gn55e4V7fIeGdoCPhXSEl4V1hJ2EeIGfg358noGDeJuAgGt8gIBrdYF/bXGCfnFyg315eYZ5f4aHc4SNhnGHlIVyh5uEdoKfgnx9n4GCep2Af3B9gn9xd4N+c3OEfXZzhX19eYh3g4aJcIiMhm6Kk4VxiJqEdoSfgnx/oIGBfJ2AfXl+hHx6eYR6e3eFen92hnqEe4l0iYWIbouLhm6Lk4VyiZqDd4Wfgn2BoIGCfp2AeoF/hXmBfYV3gnuGdYV7h3OJfodxjIWHb42MhnGMlIR1ipqDeoeegn+DnoGDgJyAeYeAhXiHf4V2h3+GdImAhnOLg4ZyjYiFc46OhXWNlYN5i5qCfYidgoCEnIGEgpqAeoqAhXmKgIV4i4GFd4yDhXaNhoV2jouEd46QhHqMlYN9ipmCf4ibgYKFmoCEg5iAgX6BhYF+g4WBfoWEgX+IhIF/iYOBf4qCgYCKgoGAioKCgIiBgoCHgYOAh4CEgIZ/hHWDhIR2iIOCdo6DgXiUg4B7mYJ/fZyCf3+dgoCAmoKCgJeBhX+TgYd/kICJfo5/h2qDgoVrioKDbZKCgHGZgn52oIJ8fKWCfICmgn2CpIJ/gqCBg3+bgYd9l4CLfJN/iGCCgYZih4KDZo2Cf2yTg3t0moN5faGDd4Olg3iGp4J7haWCgIGhgYV9nICKeph/h1yAgoVegYKBZIODfWyIg3l2joR1f5eEc4eeg3OKo4N2iKWCe4OkgYJ9oICHepx/hVx+goNfeoOAZXmEe257hHd5goVzg4yFb4qXhG+Nn4Nyi6OCd4WlgX5/o4CFep9/gmF8g4BkdIR9anCFeXNyhXV+eYVwiIWFbI6RhWuQm4RujaGDdIelgXyApICDe6F/fmt7hHxuc4V6c26Gd3tuhnOFdoZujYOGaZKPhWmTmIRtj6CDdImkgnuCpYGCfaKAeXh8hnh6dYZ2fnCHc4Rxh3CMeIdsk4OGaJWOhWmUl4RukJ+DdYqkgnyFpYGDgKKAdoR9h3WGeYdziHaHcI13h26SfIdrloWGapePhW2VmIRykZ+DeIyjgn6Go4GDgqCAdo1/h3WOfYdzkHyHcZJ9h2+VgoZul4iGb5eRhXKVmIR3kZ6DfIyhgYGIoYGFg56AeJKAhneSf4Z2k4CGdJWChnSWhoV0l4yFdZaShHiUmYN8kJ2Cf4yfgYOIn4GGhJyAg36CgoN+hYKDfomBgn+MgYF/joCBgI5/gYCNf4GAi36CgIl+g4CHfoSAhn6FgIV+h3SFgYZ1j4GEd5iAgnmfgIF9pH+AgKV/gIKjf4GDnn+Dg5h/hoGTf4mAkH6Lf41+iGiHgIZplICDbaCAgHOpgH16r4B7grB/e4euf32JqH+Ah6J/hYScf4mBl36NfpN+h12GgIVgk4CBZ56AfHCmgXh8rIB1hq6AdI2ugHaPq397jKZ/gYehf4eBnH6NfZh+hliEgYNdjIF+ZpOBeXKZgnOAn4JwjKOBbpSmgXCVp4B1kaZ/fIqkf4OCoH6KfZx+g1uBgoBggoJ8aoSDdniIg3CHjoNrk5WDaZqcgmqaooFvlaWAdoylf3+Eo3+HfaB+f2V9g31qeYR4dHeEcoB5hWyOgIRnmYmEZJ6Ug2WdnYJql6OBc46mgHyFpn+FfqJ/enN8hXh3dIV0f3CGb4pxhmmVeIVknoOFYqGQhGOfmoNpmKKBcZCngHuHp4CDgKR/doJ7hnSFdIZwi2+HbJNxh2ebeIZjoYOFYqOPhGSgmoNqmaKCc5GngXyJp4CEg6R/c499h3GRd4dulXSHa5t1h2ege4Zlo4WGZaOQhGigmoNvmaKCdpKmgX6LpoCFhaSAdJh+h3KZe4dwnHqHbZ97hmuigYZqo4mFa6KShG+em4N1maGCe5KlgYGMpYCGhqKAd5x/hnadfoZ0nn+Gc6CBhXGhhoVxoYyEc6CUg3acm4N7l6CCgJKjgYSMooCIh6CAhH+CfYR/hn2Df4p9gn+NfIKAj3yBgI97gYGNe4KBi3uCgYh7g4GGfISAhHyFgIN9iHeGfId4kXyFeZx8gnyjfIB/qHt/g6h7f4Wke4GGnXuDhZd8h4SRfIqCjX2MgYp9h2yIfIVumHyCcqZ8fniwfHuAtXx5iLV8eY2wfHyPqHyAjaB8hYmZfIuFlH2PgZB9hGKJfIFlmXx9bad8eHiwfXSEtH1xkLR9cZewfXSZqn16laN9gY6efYiHmX2PgpV9gF2HfX5jk315bZ1+c3ykfm2MqH5qmal+aqGofm2ipn1znKN9e5OgfYSKnX2Mgpl9fWGDf3pniX91dI6AboSSgGiVlYBko5mAY6mdf2aooH5soaJ+dZaifoCLoH6Jg51+eWx/gXZzfoFxf36Bao+AgmSfhYJfqoyBXa+TgGCsm39no6B/cZijfnyNo36GhKF+dXx9gnKCd4NtjXODZ5p0g2GneoNcr4OCW7KOgV6tmIBlpKCAb5mlf3uOpn+EhaN/cY18hG+SdIRrmnCEZaNxhGCsd4RcsoGDW7KNgl+tmIFnpKGAcZqmgHuQp3+Fh6R/cJt8hW6edoVqo3KFZqp0hWKveoRfsoOEYLGPg2SsmYJspKGBdZqmgH6Rp4CGiaR/cqR9hXGmeYVuqXiFaq15hGewf4RmsIeDaK6Rg2ypmoJzoqGBepqlgYKSpoCIiqOAeKd/hHaofYR0qn2Ecqx/hHCthINwrYuDcaqTgnWlm4J6n6GBgJikgYWRpICKiqKAhH+CeIR/hniDf4p4goCNeIGAjneBgY53gYGMd4GBineCgYd4g4GEeYSBgnqFgIF7h3qGd4Z7kXeDfJx3gX6jd3+Bp3d+haZ3foeieICIm3iCiJN5hoaNeomEiHuNgoZ7hHKJd4JzmXd/d6d3e32xeHiEtXh2jLR4d5KueHqTpXl/kpt6hY6UeouJjnuQhYt8f2qKd3xtm3h4dKp4c36zeG+Lt3ltlrR5bp6ueXKgpnp4nZ56gJaYe4iPk3uQiI98eWaIeHZrl3lydaN5bISqemeUrHpkoqp6Zaume2msoXtxp517ep2Ze4STlnyNipN8dGmFenJvjnttfJV7Zo2ZfGGfm3xdrpt8XbabfGG1m3xprpt8dKKafH+WmXyKi5d9cXSBfG57g31piIV9YpmGflyriX5YuIx+V72RfVy7lX1ksZl9b6ScfXyXnX2HjJt9boR+fmuKen5ml3h/X6Z5f1m0fH9VvoJ/VcGLf1m8k35ispp+bqWefnqYoH6FjZ9+bJV8f2qadoBlpHKAX7BygFm6doBWwH+AVsGJgFu7k39ksZt/b6Whf3uZo3+FjqF/baN8gGundYFnrnKBYrZygV29d4FbwICBXL6KgGG4lIBpr51/c6Sif36ZpH+Hj6J/cqx9gXCveIFss3WBaLh2gWW8e4FkvYOBZbqNgGq0loBxrJ6AeqKjgIKYpICKkKKAea9+gHixe4F1s3qBcrZ8gXC3gIFvt4iAcbSQgHWvmIB6p5+AgZ+jgIeXpICMj6KAg4CCc4OAhXOCgIlzgYCLc4CAjXOAgYxzgIGKc4CCiHSBgYR1goGCdoSBgHiFgX95hH2FcoN9kHKBfplzf4Cgc32Do3N8hqJ0fIiddH6KlnWBiY52hIiId4iGg3iMhIB6gHiIcn55mHJ7e6Vzd4Cuc3SHsXRzjq90dJSpdXeXn3Z8lpV3gpKNeImOh3mPiYR6eHKJc3Z0m3NyeqlzboOydGqOtXVpmrF1aqKqdm6moHd1pJd3fp6QeYeWi3qPj4h7cW+JdG9zmXRqfKV1ZYmsdmGYrXZfp6l3YLGjd2W0nHhtsJV4eKiQeYOdjXqNk4t7a3GGdWh3knZkgpt2X5Ked1qknnhXtJx4WL6YeF2/lHlmuZJ5cq6Ren6ikHuKlo98Z3qDd2SBiXhgjox4Wp+OeVWwjnpSv416UseNeljGj3phvpB6brGSe3ukk3yHl5N9ZYiAeWOPf3lem396WKt/e1O7gHtPxoJ7UMuGe1XIjHtfv5F7bLKVfHmkl32GmJh9Zph+emOeeXtfqHZ7WbV1fFTCeHxRyn18UsyEfFjHjHxhvZN9brGYfXukm32GmJt+aqZ9e2eqd3tjsnN8XrxyfFrEdn1YyXx9WcmFfV7Djn1oupV9c66bfn6inn6Il55/ca99fG+yd3xrt3R8Z750fWTDeH1ixX99ZMOHfWm+kH5xtZh+equdfoOgoH+Llp9/e7J+fHq0enx3t3h8c7t5fXC9fH1vvoN9cbyLfnW2k357r5p+gqaff4mdoX+PlJ+AgoCBboGAhG6BgIdugICJbn+Aim9/gYpvf4GIb3+ChXCAgoJygYF/c4KBfXWEgXx3gX+EbYB/jW5+gJRufIGabnqDnW95hpxveYiXcHuKkHF+iolygYmCdIWIfXaJhnp3e32HbXl9lG52f59uc4Knb3GIqm9vjqhwcJShcXOYmHJ4mI5zf5aGdYWSgHaMjXx4cnqJbnB7mW5tf6VvaYWtcGaPr3BlmatxZqKjcmqnmXNxqI90eqSHdoOdgneMln95aHeJb2Z6mW9jgaVwX4urcVyYq3JapqZyXLGec2G3lXRqto11dbCHd4Cmg3iLnYJ6YXiHcF99lXFchp5xWJOiclSjoXNSs5x0VL6VdVrDjnVjwIl2cLiGeH2thXmJoYV6XX6FcluEjnJXj5NzU56VdE+vk3VNv491T8mLdlXLiHdfxod4bLyHeXqviHqHo4l7XImCc1qPhnRWm4d0UqqHdU26hnZLx4R3Tc6Ed1PPhXheyId5a72KenmwjHuGo458X5aAdF2cf3VZpn12VLR8d1DBfHdOy314UNCAeVbOhXlgxol6bbuOe3uukXyHopJ9ZqJ+dWSnenZgr3h3W7p3d1fEeHhWy3t5WM2AeV7Khnpnwo17c7eSfH+rlX2KoJZ+cap9dm+ueXdrtHZ3Z7x1eGPDd3lix3x5ZMeCemnDintxvJB8e7KWfYWnmX6OnZl/fq1+d3ywend5tHd4dbl3eHK+enlxwH96cr+Ge3a7jXx8tJR9hKuZfouim3+SmZuAgICBZ4CAg2h/gIRof4CGaX6Bhml+gYZqfoGFa36Cgmx/gn9tgIJ9b4GBe3GCgXpzfYGDaHyBiWh7gY5oeYKSaXeDlGp2hZNqd4iPa3iKiWx7ioJufop7cIKJdnKFh3RzdYKFaHSCj2hygpdpcISdaW2In2psjZ1rbZKXbHCWjm10mIVvepd9cYGUd3KHkXR0a4GHaGqBlGhng55pZIekamKNpmthlqJsY5+abWelj25tqIVwdaZ9cn+heHOIm3V1YICIaV+BlmldhKFqWouna1iVpmxXoaBtWayXbl60jW9mtoNxcbN8c3yseHWHpHd2WICIaleClmtViJ9rUpGjbFCeoW5PrJpvUriRcFjAiHFhwYBybbx7dHq0eXaGqnl4U4KGa1KGkmxQjpltTZqbbkuomG9Kt5JwTcKKcVPIg3JeyH50asF8dXi4fHeGrX15U4iEbVKNjG1PlpBuTKORb0qxjnBJv4lxTMmEclPMgHRdyn51asJ/d3m3gHiGrIJ6WJCCbleVhW5Un4dvUKuHcE64hHJNw4JzT8uAdFbMgHVgyIF2bcCDeHu1hXqIqod8YpmAb2CdgHBdpoBwWbB/cla7fnNWxH50WMl/dV7IgXZow4V4c7uIeoCwi3uMpo19b59/cG6jfXFqqntxZ7J7cmS6e3RjwX11ZcOAdmrChXhyvIl5fLSNe4erkH2QopF/f6J/cX6lfHJ7qnpyd7B6c3S2e3Vzun52dLuDd3i5iXl/tI57hq2SfI6llX6VnZWAf4GAYH+BgWB+gIFgfoCCYX2AgmJ9gYJjfYGAZH2BfmV9gXxnfoF5aX+BeGuAgXdteoOBYHmDhGB4goZhd4KIYXWDiWJ0hIdjdIaEZHWIfmZ3iXhoeolzaX2Jb2yBh21ucYaDYHCFiGBuhY1hbYWQYmuGkGNqio5ka4+IZW2TgWdwlnlodZZxanuVbW2BkmtvZYiFYWSHjWFjhpRiYYeXYmCLl2NfkZNlYZiLZmSfgmdqo3lpcaRxa3mibG6BnWpwWoiGYVmHkWJYh5liV4qdY1aQm2VWmJVmWKKMZ12rgWlksHdqbbBwbXitbG+Cp2txUIeHY1CHlGNPiZxkTo2fZU6VnGZOoJVnUayKaFe1f2pguXVsa7lvbne0bHCDrm1zS4aHZEuHk2RKi5tlSZKdZkmcmmdKqJFpTbOHalS8fWxev3Vuar5wcHe4b3KFsHB1S4eGZUuJkWVKj5dmSZeYZ0iilGlJro1qTbmEbFS/fG1ewXZva75zcnm3c3SHr3V3UYmEZlGMjGdPk5FnTpyRaU2njmpOsohsUbuCbVi/fW9iv3lxb7t4dHy0eXaJrHt5XYyDZ1yQh2haloppWJ+Kaleph2xXs4RtWrmBb2G8f3Fqu350drZ/doKvgHmOp4J7bY+BaWySg2lqmYRqZ6GEbGWpg21lsIJvZ7WCcW23gnN1tIN2f6+FeImph3uToYh+gJGAa36UgGt8mYBseZ+BbnemgW92q4Jxd6+Ec3uvhnaCrYl4iaiMe5GijX2Zm46AfoF/VH6Bf1V+gH5VfYB9Vn2AfVd8gHxYfIF7WnyBeVt8gXddfYF1X36BdGJ+gXRkd4V/VXeEflV2g3xWdYJ7VnSCelhzg3hZc4R1WnOGcVx0h2xedohoYHmHZWN8hmVlbYqAVW2If1Zshn9Wa4V+V2qFfFhphnlZaYp0W2uNblxtkGhfcZFjYXaRYGN6j19mYY2BVmGLg1ZhiYVXYIaEWF+Hgllfin1aYI93W2OVb11nmmdfbZxhYnScXWV7mV5nVY+DV1WMiFdViYxYVoeMWFaIiVpXjYNbWZR6XF2ccF5jomdha6VgY3SlXWZ9ol1pS42FV0yLjVhNiJNYTYeUWk6KkFtQkIdcU5l9XlmicWBgqGdiaqtgZXWqXWiAp15rRomGWEeIkVlHh5haSIeZW0qMlFxMk4teUJ1/YFelc2Jgq2lla65iaHesYGuDqWJuRoSGWkaEklpHhZlbSIiaXEqNlV5MloxgUZ+AYlindWRirGxnba1nanqrZW6Hp2dxTICGW02BkFtNg5ZcTYiXXk6Pk2BRl4tiVZ+BZFymeGdmqnFqcqptbX+nbHGLom11WX2FXVl+jV1YgpJeWIiTYFiPkGJal4lkXp6CZ2WjfGpupXdteaV0cYWhdHWQnXV5anuDX2l+iWBogo1hZ4iOYmePjGVolYhna5uEanGfgG15oH1xgp98dYybfHmWl318fnyCYn1+hmJ7golkeoeKZXiNiWh5k4hqe5eGbX+ahXGFmoR1jZmEeJSVhXyckoWAfoF/Q36BfEN9gXlEfYB3RX2Adkd8gHRIfIBzSnyAckx8gXBPfIFwUXyBb1R9gHBXdoV9RHaFdkR2g3BFdYJrRnSBZ0d0gWRJc4JhSnOCXk1zg1tPdIRZUnWEWVV3g1tYbIx8RGyKdEVsh21FbIRnRmuCYkdqgl5JaoNZS2qFVU1sh1FQbohPUnGJTlV0iFFZYJJ9RWCPdkVhinBGYYVqR2KBZUhigV9KYoNZTGSHU05nik5Ra41LVG+OSld1jU1aVJR+RlWQe0ZXindHWINzSFl/bUlbf2ZLXIJeTV+HVU9kjE9SapBKVXGRSVl4kExdS5GBR0yNgkdOhoJIUH9+SVN7eEpVfG9MWIBkTl2GWlFjjFFUa5BMWHSSSlx9kk1gRYqDSEaGiUhJgItJTHqJSk93gktSeXhOV35sUFyEX1Nki1VXbY9PW3iRTWCCkFBkRX+FSUZ8jUlIeJJKS3SRS05zik1Sdn9QV3tyU16CZVZniFtbcYxUX3yNUmSHjFVpS3SFSkxyj0tOcJRMUG6UTlNvjlBXc4RTXHl4VmN/bFpshGJfdodcZIKIWmmMh1xuV2qFTVdpjk1YaZRPWmqUUVxsj1NfcYdXZHd8W2t8cl9zgGpkfYNlaYiDY2+SgmV0Z2SEUGdkjFFoZZFTaGeSVWprjlhscIhbcHWAYHZ5eGR9fXJqhn5ub49/bXWYfm56e2GDVXtiilZ6ZI5XemePWnprjV17b4lhfnSEZYJ4f2qIentvj3x4dZd8d3uee3eAgICAg4CAgIOAgIGDgICCg4CAgoOAgIODgH+EhIB/hYSBf4WEgX+Fg4KAhYKCgIWBgX6AgoF+gYKAfoKCgH6Eg4B+iIN/fouDf36OhH99j4SAfo+Egn2Ng4R9jIKFfouBgnl/gIJ4f4GBeYGBgHqEgn97iIJ+fI2DfnyThH59loR/fZWEgXyTg4R7kYKGe4+Ag3J+gINzfYCBdH2BgHd/gn96hIN+eouDfHyShHx9mIR9fpmEf3yYg4J5lYKFeZOAg29+gIJveoCBcXiBf3V6gn96f4R9e4iEenyQhHl/l4R6f5qEfH2bg4B5mIKEeJWAgm19gIFueICAcHWBfnR2gn56fIR8fIaFeH6NhHeBlIR4gZqDen6cg356m4GCeJeAgG59gIBud4F/cHSCfnR0g356eoV7foWGdoGMhXWDkoR2gpmDeX+cgn17nIGBeZmAgHF9gn9yeIJ/dHWDfnd1hH58e4Z6gYaHdISLhXOFkYR1g5iDeYCcgn19nIGBe5mAfnl+g315e4N8e3mEfH15hXyCfYd3hYaHc4aLhXOGkoR2hJiDeoKbgn5/m4GBfZiAe39/hHt/foR5gH2FeIJ9hXeFgIV1h4aGdIeMhHWHkoR4hZeDfIOagn+BmoGCf5eAeoOAhHqDgIV5hICFd4WBhXeGhIV2iImEd4iOhHiHk4N7hpeCfoSYgYGCl4GDgZWAe4aAhHqGgYR6hoKEeYeEhHmIh4R5iIuEeoiPg3yHk4J+hpWCgIWWgYKDlYCDgZOAgX6BhYF+g4WBf4WEgX+HhIF/iIOAgIiDgYCIgoGAiIKBgIeCgoCGgYOAhoGDgIWAg3eChIN3iISCeI2DgXqSg4B8lYOAfpiCgH+XgoB/loKCf5OChH6RgYZ+j4GHfo2AhW2Dg4RuiYOCcI+DgHSWg354m4J9fZ+CfYCggn6An4KAf5yCg32YgYZ8lYCJe5KAh2WCgoVmhoKCaouCf3CRg3x2l4N6fZ2DeYGhg3qCooJ8gaGCgH2dgYR7moCIeZaAhmCAgoRjgYKBZ4ODfm+Hg3p3jYN3fpSDdoOcg3aFoIN4g6KCfX6hgYF6nYCGeJl/hWB+goNje4KAaHqDfHB8hHh5g4R1gIyEc4WVhHOHnYN1haGCeYCigX97oICEeJyAgmR8g4BmdoN+bHOEe3N1hHd8fIRzg4aEcIiRhHCJmYNyhp+Cd4GigX19oYCDeZ2Af2x8hH1udYR7cnGFeXlyhXaBeYVyh4SFb4uPhG6Ll4RyiJ6Dd4Ohgn1+oYGCe56Ae3Z9hXp4d4V4e3SFdoB1hnSGe4Vxi4WFbo2PhW+Ml4RziZ2DeIWggn6BoIGCfZ2AeYB+hniBe4Z2g3mGdId6hnKLf4ZxjoeFcI6PhXKNl4R2ipyDeoafgn+Cn4GDgJyAeId/hneIfoZ2iX6GdIuAhnONhIZzj4qFc4+RhHaNl4N5ipuCfYedgYGEnIGEgZqAeYyAhnmMgIZ4jYKFd46EhXaOiIV3j4yEeI6ShHqMloN9ipqCgIebgYKFmoGFgpeAg36Cg4J+hYKCf4iCgn+KgYF/i4CBgIyAgYCLgIGAiX+CgId/g4CGf4OAhX+EgIV/hnaEgYV2jYGEeJWBgnqbgYF9n4CAgJ+AgIKdgIGCmYCDgZR/hoCRf4h/jn+Kf4x/h2qGgYVskoGDcJyBgHWkgH18qIB8gamAfIWngH6FooCBg52AhYCZf4l+lX+MfZJ/h2GGgYRkkIGBapqBfXOhgXl8poF3haiBd4mogHmJpoB9hqKAgoGef4d9mn+Le5d+hVyDgYNhioF/aZCCenSVgnZ/m4JziZ+Cco6igXONpIB4iaSAfYOif4N9n3+JeZp/g16AgoFjgYJ9bIODd3iHg3KEjINvjZSDbZGbgm+QoYFzi6SAeYSkgIB+on+GeZ5/gGZ+g35reoR6c3iEdX57hHCJgYRskYuDapSVg2uSnYJvjaOBdoalgH5/pH+EeqB/fHJ8hXp1doV3fHOFcoV0hW6OfIVqlIaEaJaRg2qTm4JujqKBdYelgX2BpICDfKF/eH58hnaBdoZ0hnOGcIx1hmySfIZpl4aFaJeRhGuUmoNwj6GCdomkgX2DpICDfqGAdol9h3SLeYdyjneHb5J5hm2Wf4ZrmIiFa5iShG6VmoNzkKCCeYqjgX+Fo4CEgZ+AdpF/h3WSfYdzlHyGcZZ/hm+YhIZvmIuFcJeThHOUmoN3kJ+CfIuhgYGHoYCFgp6AeJWAhneVgIZ2loGGdZeDhXSYiIV0l46EdpaUg3iTmYN8j52CgIufgYOHnoCGg5uAhH+CfoN/hn6Df4l+gn+MfYGAjX2BgIx8gYGLfIKBiXyCgId9g4CFfYSAhH2FgIN+h3iFfoZ4kH2Eepl9gn2ffYGAon2AgqF9gISefYKEmH2Eg5N9h4KPfYmAjH6Lf4p+hm2HfYVvln2Cc6F9f3mqfXyBrn17h619e4qofX6Kon2CiJx9hoSWfYuBkn6Of49+hGSHfYJoln5+b6F+enmpfnaErX50ja1+dZKqfniRpX19jaB9g4ecfomBmH6OfZR+gWCFfn9lkH96b5h/dXyef3GKon9ulKR/bpmkfnGYo353kaJ+fomffoWCnH6LfZl+f2OCgHxphoB3dIqAcYOOgWyRkoBpm5eAaJ+cf2ucn39xlKJ+eYuifoGDoH6IfJ1+fG1/gXlzfYJ0fX2Cbot/gmmXhYJloIyBZKKVgGeenIBtlqF/dYykf36Eo36GfaB+eHt9g3WAd4NxiXWDbJN2g2adfYNjo4aCYqSRgmWfmoFrl6GAdI6lf32FpX+Ef6F/dIl8hHKNdoVuk3OFapt0hWahe4RjpYWDY6SQgmafmoFtl6GBdY+lgH2HpX+EgaJ/c5V9hXGXeIVum3aFaqB4hWekfoVmpYeEZ6OSg2qem4JwmKGBeJClgH+JpYCFg6F/dJx+hXOee4VwoHuFbqN9hWykg4RrpIuEbaKTg3Cdm4J2l6CBfJCjgYKKo4CGhaCAeJ9/hXegfoV1oX+Fc6KChHKih4RyoY2DdJ+Ug3ebm4J7lp+BgJChgYSKoYCIhp6Ag3+CeoN/hnqCf4l6goCLeYGAjXmBgYx5gYGKeYKBiHmCgYV6g4GDe4SAgnyFgIF8hnqFeYV7kHmDfJl5gX+feYCConl/hKF5gIaceoGGlnqEhZB7h4SLe4qCiHyMgYZ8hHKIeYJ0lnl/eKN5fH6reXqFrnp5i6x6eo+men2Pn3qBjZh7homSfIuFjnyQgYt9gGqIeX1umHp6daR6dn+senKKrnpxlK17cpmoe3aZoXt8lZt7g46WfIqHk3yQgpB9e2eHe3lsk3t0dp17b4SifGuSpXxpnqR8aqOifG6in3x1m5x8fZKZfIaJl32NgpR9eGqEfHVwinxwfI99a4yTfWablX1jp5d9ZKuZfWiomnxvoJx8eJWcfYGKm32Kgph9dXSAfnJ7gX5th4F/Z5aDf2Kkhn9frYt+X7CRfmOrl31qopx9dJaefX6Lnn2Hg5x+coJ+gG+IeYBqk3eAZaB4gGCrfIBcsYSAXLKNf2Gsln9oopx+cpegfnyMoX6FhJ9+cJJ8gW6WdoFpnnOBZKd0gWCveYFds4KBXrGMgGKrln9qop1/c5eif32Oo3+FhaF/cJ59gm6hd4Jqp3SCZqx1gmOxe4JhsoSBYrCOgWepl4BuoZ6Adpijf3+Po3+Gh6F/c6Z+gnGoeoJvq3iCa656gmmwf4JosIeBaq2QgW6nmIF0n5+Ae5eigIKPo4CIiKCAeah/gnepfYJ1q32Cc6x/gnGthIJxq4uBc6iSgXajmYF7nJ6AgJWhgIWPoYCKiZ+Ag3+CdoKAhXaCgIh2gYCKdoCAi3aAgYt2gIGJdoGBhnaCgYN3g4GBeISBgHqFgH97hHyFdYN9j3WBfpd2f4Cddn6Dn3Z9hp12foiZdoCIkneDh4x4hoaGeYmEg3qMgoF7gHeHdX94lXV8e6F2eYGodneHq3Z2jqh3d5Kid3uTmnh/kZJ5hY2MeYuJh3qQhYV7enGIdnh0mHZ1eqR2cYOrd26OrXdtmKp3b56jeHOfnHh6nJR5gZWPeomOi3uQh4l8dG6Hd3JzlXdufJ93aomkeGaXpXhlo6J5ZqqdeWuqmHlzpZR6fJyReoWSj3uOiY18cHGFeG13jXhpgpN5ZJKWeWCil3perpZ6X7SUemSzk3psq5N6d6CTe4GUk3yLipJ8bXqCemqAhHpljYZ7YJyHe1usiHtZt4l7WruMe1+3j3torpN7cqKVfH6VlnyIi5Z9a4d/e2iOfHtkmXt8Xqd6fFm0fH1XvIF8WL6HfF25jnxmrpR8caKYfXyWmn2GjJl+a5Z9fWmcd31kpXR9X690fVu5d35Yvn19Wr2GfV+3jn1nrZZ9cqKbfXyWnX6GjJx+bqN9fmundn5nrXN+Y7Vzfl+6d35evX5+X7uHfmS0kH5sq5h+daCdfn+Wn36HjZ5/c6t9fnGteH5usnV+arZ2f2e5e39muYJ/aLaKf2ywk39zqJp/e56ef4OVn3+JjZ5/eq1+fnmve352sXl+dLN7fnK0f39xs4Z/crCNf3arlX97o5p/gZyef4eUn4CMjZ2AgoCBcYGAhHKBgIdygICJcoCBiXJ/gYlyf4GHcoCBhHOBgYF0goF/doOBfneEgX15gX6EcYB/jHF/f5NyfYGYcnuDmnJ7hplzfIiUc36JjXSAiYd1hIeBdoeFfXiLhHt5fHuHcXt8k3F4fp1ydYOjcnOIpXNzjqNzdJOcdHiVlHV9lIt2g5GEd4mNgHiOiH56dXeIcnN5lnJwfqFybIanc2qPqHNpmaV0a6CddXCjlXV3oY12f5uGeIeVg3mPjoF6bXWHcmt5lXNogJ9zZIujdGGYo3VgpZ91Yq2YdmiwkXZwrIt3eqSHeISbhXmNkoR7Z3eGdGV8kHRihpd1XpSZdVqjmHZZsJR2W7mQd2G6jHdqtIl4daqIeYCfiHqLlIh7ZH6DdWKEiHVej4t2Wp6Md1auindUuoh4VsGHeFzAh3hluIh5ca2Ken2hjHuIlYx8Y4mAdmGPgHddmoB3Wah/eFW2fnhTwX95VMWBeVrChXljuYl6b62Ne3uhkHyHlZF9ZpZ+eGOcenhfpXh4W7F2eVe8d3lVw3p6V8V/elzAhnplt4x7cayRfHyglH2HlZR+a6J9eWmmeHllrnR5YLZzel2+dXpbwnl7XcKAe2K9iHtrtI98damUfX+el36IlJd+c6p9eXGteHltsnR6arh0eme8dntlvnx7Z72DfGy3i3xzr5J9e6aXfoOcmX6Lk5l/fax+enuueXp4sXd6dbV3e3O3entyuIB8c7WHfHewjn18qZR+gqGYfoiZmn+OkZqAgYCBbICAg22AgIVtf4CGbX+Bh21+gYZufoGEbn+Bgm+AgX9wgYF9coKBe3SDgXt1foCDbH2AiW18gY9teoKSbXmDlG55hpJueYiOb3uJh3B+iYFxgYh7c4WHd3SIhXV2eH+FbHaAj210gZdtcoScbnCInW5wjppvcZKUcHSVjHF5loNyf5R8c4WQeHWLjHZ3b32GbW1+k21rgZxuaIehbmaOoW9ml51waJ+VcGyjjHFzo4Rze6B9dISaeXaMlHh3ZnyHbmV+k25ig5xvX4ugb12Wn3BdoppxX6uScWWwiXJtsIJ0dqp9dYGieneLmnp4YH2Gb16AkW9bh5hwWJKacFagmHFWrZJyWLeLc167hHNnuX91crJ9dn6ofHiJnn15XIGEcFqFjHBYjpBxVJuQclKpjXJRtohzVL+DdFrCgHVjvn52b7V+d3yqf3iHn4F6XIiCcVqNhXFXl4ZyVKSFc1Gyg3RQvYB0UsR+dVnFfXZiv393brWBeHuqhHqHn4Z7YJGAcl6Xf3JboH5zV6x8dFS4enVTwXp1VcV7dlvEfXdlvYF4cLOFeXyoiHuHnYp8aJt+c2afe3Njp3h0X7F2dVy6dnZbwHd2XcJ7d2LAf3hquYV5da+Je3+ljXyJm45+c6J+dHGleXRtq3Z1arJ0dme5dXZmvXh3Z719eGy6g3lzs4l7fKqNfIShkX2NmJJ/f6R+dX6neXV7q3Z2d7B1dnW0d3dztnt4dLaAeXiyhnt9rIx8hKSRfYqck3+QlZSAf4CAZn+AgWZ/gIJmfoCDZ36Ag2d+gYNofoGBaX6Bf2p/gXxrgIF6bYGBeW+CgXhxe4KCZnuBhWZ6gYhneIKKZ3eDi2h3hYlod4eFaXiIf2p7iXlsfol0bYGIcG+Ehm9xdIODZnOCiWZxgo9nb4SSZ26Hkmhui49pb5CJanGTgWt1lXlse5RzboCSbnCGjm1yaoOFZ2mDjWdng5RnZYaXaGSMlmlkk5JqZpqKa2qggWxvonltd6Fyb3+dbnGHl21zYIKGZ1+CkGhehJdoXImZaVuRl2pbm5FrXaWJbGKrf21qrnduc6xxcH2mbnKHn290WYGGaFiDkGhXh5ZpVY6YalSYlWtUpI5sV66EbV21fG5lt3VvcLNxcXuscHOGpHF1VYKFaVSFjmlTipNqUZSTa1Cfj2xQrIhtU7Z/blm8eG9jvHRxbrdyc3qvcnWGpnR3VoWEalWIimtTkIxrUZqLbE+mh21PsoFuUrt7b1m+d3FivXRybrd0dHuudnaGpXl5W4mCa1qNhGxYlYVsVZ+DbVOrgG5TtXxwVrx4cVy+d3Jlu3d0cbR5dn2re3iIon56ZY+AbGOTgG1hmn9uXqN9b1ytenBbtXhxXrp4cmO6eXRrtnt2drB+eICngXqLnoN8cpR/bnCXfW5unXpvaqV5cGisd3FnsnhzabV5dG60fHZ1sIB4faqDeoaihnyOmoh+gZZ+b3+Ze3B9nXlweaN3cXepd3N2rXl0d658dnqtgHh/qYV6hqOIfIyci36TlYyAf4CAXX6AgF1+gIBdfoB/Xn2Af199gX5ffYF9YH2Be2F+gXljfoF3ZX+BdWeAgXVqeYOAXXmCgF14goBed4KAXnaCf191g31gdYV6YXaHdWJ4iHBkeohrZn2HaGiAhmhqcYWBXXCEgl1vg4ReboOEXm2Fgl9siH9gbYx6YW+Pc2NykWxkdpJmZ3uRY2mAjmNrZoeCXmaGhl5lhYheZIWIX2OHhmBjjIFhZZN6YmiYcmNtnGplc51kZ3qbYWqBl2JsXIeDXlyGiV9chY1fW4aNYFuKimFbkYNiXZl7Y2KhcWRopWlmcKZjaXmjYWuCn2JuVIWEX1SEjF9UhJBgVIeRYVSNjGJVloRjWJ96ZF2ncGZlrGhobqxjanmpYW2Do2NwUIKFYFCCjWBQhJJhUImRYlCQjGNRmoNkVaR5Zlusb2djr2hqbq9kbHmrY2+FpWZyUYCEYVGBjGFQhZBiUIuPY1CTiWRRnoFmVad3Z1utb2lksGlsb65nbnupaHGGo2p0V36DYlaBiWNWhotjVY2KZVSWhWZVn35oWad2aV+scGtorW1ucqtscX6lbXSJn3B3Yn+CZGGBhWRgh4ZlXo6EZl2XgGhen3tqYKZ2bGapc25uqXJxeKZydIKgdHeMmnZ6cYCBZm+DgWZuiIFna49/aWqWfWpqnXpsbKJ4bnCkd3F3o3d0f6B5d4ibe3qQlX19gYGAaICEf2l+iH5qe458a3mUe214mnpveZ16cX2ee3SCnX13iJp/eo+VgX2VkIOAfoF/Tn6AfU9+gHxPfoB7UH2AeVF9gHhSfYB3VH2BdVV9gXNXfYFyWX6BcVx+gXJfeIN+T3iDek93gnZQd4FzUHaBcFF1gW1TdYNqVHWEZlZ2hWJYeIVfWnqFXl18hF9fb4d+T2+GeVBvhHVQboJxUW2CbVJtg2lTbYVkVG6IX1Zwi1pYc4xWW3eLVV17ilZgZYp+UGWIe1BlhXdRZYJ0UWWBb1JlhGpTZohjVWiMXFdrkFZZcJJSXHWSUV97kFNiXIqAUVyIf1FchH1RXYB6Ul2AdFNeg21UYIllVmOPXFholFVabpdQXXaXT2B9lFJkVIeCUlSEhFJVgIRSVn6BU1d+e1RZg3JVXIloV2CRXllmllVcbplRX3eZUGOAl1NmT4CDUlB+iFNRe4pTUnqHVFR8gFVWgnZXWYlrWV+RYFtmlldeb5lSYnmZUmaDllVqUHiEU1B3ilRRdo1VUnaKVlR6g1dWgXlZWohtW2CPY15olFthcZZWZXyVVmmGk1luVXCEVVZwilVWcYxWV3OKWFh4hFlaf3pcXodwXmSNZmFskV9ldZJcaX+RXG6Kjl9yYGqDV2BriFhgbYpZYHGIWmB3glxifnpfZYRyYmuKamVyjGVpe41jbYSMZHKNiWd3b2eCW29ohVtua4ZcbXCEXmx2gGBtfHtjcIJ1ZnSGcGp6iGxugohrcoqHbHeShG57gGaBX39og2B+a4NhfHCCY3t2f2V7e3xofIB4a3+DdW+EhHRzioRzd5CDdHyWgXaAgICAgoCAgIKAgIGCgICBg4CAgoOAgIKDgICDhIB/g4SAf4SEgX+Eg4GAhIKBgISBgH+AgoB/gYKAfoKCgH6DgoB/hoKAf4iDf36Kg4B+i4SAfouEgX2Kg4N9ioKDfomBgXt/gIF7f4GBe4GBgHyDgn99hoJ/fYqCfn2Og359kIR/fJCEgXuPg4J7joKEe4yBgnZ/gIJ2fYCBeH2BgHp/gX98g4J+fImDfXyOg319koR9fJSDf3qTg4F5kYKDeY+Bg3N+gIJze4CBdXqBf3h7gX97gIN+fIeDfHyNg3t9koN8fZWDfXuVg4B4lIKCeJGBgnJ+gIFyeYCAdHeBf3d4gX97fYN9fYWDe32Lg3p+kYN6fZWDfHuWgn95lYKBeJOBgHJ9f4ByeYB/dHeBf3d3gX97fIN8foSEen+Kg3l/kIN6fpSDe3yXgn56loGBeZSBgHN+gIB0eoB/dniBf3h5gn99fYN8f4SEeYCJg3iAj4N6f5SCfH2Wgn57loGBe5OBf3h/gX95fIF+enuCfnx7gn6Af4R7gYWEeYGKg3mAj4N6f5SCfX6Wgn99lYGBfJKAfX1/gn19f4J8fn6CfH9/g3uBgoN6goeDeYGLg3qBkIJ8gJOCfn+UgYB+k4GBfpGAfICAgnyAgIN7gIGDe4GDg3uChYN6gomDe4KNgnyBkIJ9gZKBf4CSgYGAkYGCf4+AfIKAg3yCgoN8goODe4KFg3uCh4J8goqCfIKNgn2Cj4J/gZCBgIGQgYGAj4CCgI6AgX+BhIF/goSBf4SEgH+Fg4B/hoOAgIaDgYCGg4GAhYOBgIWDgoCFgoKAhYGCgISBgnmCg4J5hoOBeoqDgXuOg4B9kIKAfpKCgH+RgoF/kIKCfo6Cg36NgoR9jIGFfouBhHGCgoNyh4KCdIyCgHeRgn96lYJ+fZiCfn+Zgn9/mIKAfZaCgnyTgoV7kYGGe4+AhWqCgYRshYKCb4mCf3SNgn15koJ8fZeCe3+agnx/m4J+fZqCgHuYgoN5lYGGeJKAhWaAgYRpgIGBbYKCfnKFgnx4ioN6fZGDeYCXgnmAm4J7fpyCfnubgYF4mYGEd5WAhGZ+gYNofIKAbHuCfXN9gnp5g4N4fouDd4GSg3eBmYJ5f5yCfHudgX94m4GDd5eAgmh9goFqeIJ/bnaDfHR4g3p7foN3gIaDdYKPg3WCloN3gJuCe3ydgX55m4GCeJiAgG59gn9veIN9c3WDe3h3g3l9fIN3gYWDdYOOg3WDlYN3gJqCe36cgX57m4GCeZiAfXV+g3x2eoN7eXiDen15g3iBfoN2hIaDdYWOg3aElIN4gZmCfH+bgX99moGCe5eAe31/hHt9fYR6f3yEeYF9hHeEgoR2hYiDdoaOg3iElIN6gpiCfYCZgYB/mIGCfZWAeoKAhHqDf4R5g4CEeIWChHiGhYR4hoqDeIaPg3qFlIJ8g5aCf4KXgYGAloCDf5SAe4WAhHqFgYR6hoOEeoaFhHmHiIN6h4yDe4aQgnyFk4J+hJWBgIKVgYKBlICDgJGAgn+BgoJ/hIKCf4aCgX+IgYGAiYGBgImAgYCIgIGAhoCCgIWAgoCFgIOAhYCDgISAhHeEgoR4i4GDepGBgnyVgYF+mIGAgJeAgYGVgIKAkoCDf4+AhX+NgId+jICIfouAhW6FgYRwjoGCc5aBgHicgX59n4F+gaCAfoOegH+Cm4CCgJeAhX2UgId8koCJe49/hWaEgYRpjYGBbpSBfnaagXt9noF6g6CBeoWggXyEn4B+gJ2AgnyagIZ6l4CJeZR/hWKCgYNmh4F/bYyBfHaRgnh+lYJ2hZmBdoedgXeFn4F7gZ+Af3yegIN5m4CHd5d/hGOAgoJngIJ+b4KCeniFgnaBioJ0h5GCc4mYgXSHnYF3gqCBfH2ggIF4nYCFdpp/gWl+g39te4N8c3qDeHx8g3SDgoNyiIuDcYqTgnKHm4F1g5+Ben6ggH95n4CDd5t/fnF9hH10eIR6enaEdoB4hHOGf4RxioiDcIqRg3GImYJ1hJ6BeX+ggX57n4CDeZyAe3t9hXp9eYV3gHeFdYV5hHKJf4Rxi4iEcIuRg3KJmIJ2hZ2CeoGfgX99noCDe5uAeYN+hXiEe4V2h3uFdIl9hXOMgoRyjYqEcoyRg3WJmIJ4hpyCfIOegYB/nYCDfZmAeIl/hXiKfoV3i3+FdYyBhXWNhoR1jYyEdoySg3iKl4J7h5qCfoSbgYGBmoCEf5eAeYyAhXmNgYV4jYKFeI6FhHeOiYR4jY2DeYySg3uKloJ9h5iBgISZgYKCmICEgJWAg3+Cf4J/hX+Cf4h/goCJf4GAin6BgIl+gYCIfoKAhn6CgIV+g4CEf4OAg3+EgIN/hXmEf4R5jX+De5R+gn2ZfoGAm36Bgpp+gYOWfoOCkn6EgY5+hoCMf4h/in+Kfol/hXCGfoRykX6Bdpt+f3uhfn2BpH59haN+foeffoCGmn6Dg5Z+hoCTf4p+kH+MfI5/hGiGfoJrkX9/cpp/e3qgf3mDo394iaN/eYyhfnuKnn5/hZt/hICYf4h8lX+MepJ+gmSEf4BpjH98cpJ/eHyXgHWHmn9zjp1/c5Cef3aNnn96h55/gICcf4V7mn+KeJd+gGeBgH5shIB6dYeBdYGKgXGLjoFvkpOAb5OYgHGPnX92iJ9/fIGff4J7nX+Hd5p/fm5/gnxzfYJ4fHyCc4Z/gm+PhIJslIyBbJSUgG6Qm4BziZ+AeYKhf4B8oH+Fd5x/e3l9g3l9eYN1hHeDcYx5g22Sf4NrloiCa5WRgW2QmoFyip+AeIOigH99oX+EeZ1/eIR9hHaHeIRzjHaEcJF4hG2Vf4Nrl4iDbJWRgm6QmYFzip+BeYShgH9/oYCEe51/do1+hXWPeoVzknmFcJV8hG6XgoRtl4qDbpWSgnGRmYJ2i56Be4aggICBn4CEfZyAd5N/hXaUfYV0ln6FcpeAhHGXhYRxl4yDc5STgnWQmYJ5jJ2BfYeegYGDnYCFf5qAeJaAhHiWgIR3l4GEdpeEhHaWiIN2lY6Dd5OTgnqPmIJ9jJuBgIicgYOEm4CFgZiAg3+CfIJ/hXyCf4h8gYCJfIGAinuBgYl7gYGIe4KBhnyCgIR8g4CDfYSAgn2EgIJ+hXqFfIR7jXyDfZV8gX+Ze4CCm3uAhJl7gYWVfIOEkHyFg4x8h4GJfYmAh32Lf4Z+g3OGe4J1knuAeZx7fX6ie3yEpHx8iaJ8fYudfICKmHyDh5N9h4OPfYuAjH2Ofop+gWyHfH9wk3x8d5x8eICifHaJpHx1kKN8d5KffHqQm31/i5d9hYWUfYqAkX6OfI9+fmmFfHxujn14d5V9dIOafXGPnH1vl5x9cZmbfXSWmn16j5l9gIeYfYeAln6Me5R+e2yCfnlyhn51fIp+cImNfmyVj35qnZJ+a56Vfm+ZmH51kZp+fIibfoOAmn6Jepd+eXV/f3d6fn9yhH6AbZCAgGmbhH9noYp/aKCQf2ubl35xkpt+eYidfoCAnX6Hept+d4F9gXSFeYFwjneBbJd4gWiffYBlo4WAZqGOgGqbln9wkpx/d4mff3+Bn3+FfJ1/dY19gnOQd4JvlnWCa512gmiifIFmo4SBZ6COgGual4Bxkp1/eIqgf3+DoH+EfZ1/dJd9g3OZeYNwnXeDbaB5gmqjfoJpooaBa5+PgW6Zl4B0kp2AeouggICFoICFgJ1/dp1+g3SefINyoHuDcKJ9gm+igoJuoYmCcJ2RgXOYmIF4kpyAfYyegIKGnoCGgZuAeZ9/g3igfoJ3oH+CdaGBgnSghoJ0noyCdpuSgXmWl4F8kZuAgIycgISHnICHg5mAgn+CeYKAhXmBgId5gYCJeYGAiXiBgYh4gYGHeYGBhHmCgYJ6g4GBe4SAgHyFgIB9g3yEeYN9jXmBfpR5gICYeX+DmXl/hZd5gIaTeYKGjXqEhYh6h4OFe4mCg3yMgIJ9gXeGeH94knh9fJt5e4GheXqHonl6jKB5e46aen6OlHqCi457h4eJe4yEh3yPgYV9fXGHeXt0k3l4e5x5dYOieXONo3pzlKB6dZibenmXlnt+kpF7hIyNfIuFi3yQgYp9eW+FeXZ0j3pzfJd6b4iaemyUm3psnZp7bqGXe3KelHt5mJJ7gI+RfIeHj32OgI59dXKDe3N3iHtvgox7a4+OfGecj3xmpZB8aKiQfGykkXxzm5N8e5GUfIOHlH2LgJJ9c3qAfHGAgHxti4F8aJiBfWSjg31iq4Z9Y6yLfGimj3xvnZR9d5KWfYCIl32IgJZ+coZ+fW+Len5rlXh+Z6B4fmOpe35hroB+Yq2HfWamj31tnZV9dpKZfX6Imn6GgZl+cZN9fm+Xd39rnnR/Z6Z0f2OseH9ir39/Y6yHfmelkH5unJd+dpKbfn6JnH6Fgpt/cp19f3Cgd39tpXR/aqp1f2eteX9mrYB/Z6qJf2ujkX9xm5h/eZKcf3+KnX+Fg5t/daR+gHSleYBxqHeAb6t5gG2sfYBsqoSAbqeMf3Ghk392mph/fJKcf4KLnH+HhZqAeqZ+gHmmfIB3qHuAdah9gHSogYB0poeAdaOOf3idlH98l5h/gJGbgISLm4CIhZmAgoCBdoGAhHaBgIZ2gICIdoCBiHaAgYd2gIGFdoGBg3eCgYF4g4F/eYSAfnqEgH57gX6EdoF+i3Z/f5F2foGVdn2DlnZ9hpR2foeQd4CHineDhoR4hoWAeYmDfnqLgn17fnqGdXx7kHZ6fpl2eIOedneIn3Z3jZx3eZCWd3yRj3iBj4h5houDeouHgHuPhH98eHaGdnd4knZ0fpt2cYagd2+PoHdvl5x3cpuWeHackHh8mIp5g5KGeoqMhHuQhoN8c3SGdnF4kHdugJd3a4uad2iXmnhooZZ4aqaSeG+ljXl2oIp6f5iIeoePh3uOh4d8b3aEd217inhqhY54ZpKQeGOfj3liqo15ZK6LeWmtinpxpYp6epuKe4ORi3yLiIt9bX2BeWuDg3lnjYN5Y5uDel+og3pesYN6YLSEemWwh3ptqIp7dp2NfICRjnyIiI99bIh/emqNfHpml3p6YqN5e16ueXtdtXx7XraAe2OxhntrqIt8dJyPfH6Rkn2GiJJ+bZR9e2uZeHtooXR7Y6pyfGCydHxetnl8YLZ/fGWwh3xspo18dZySfX6RlX6GiJV+cJ99e26idnxrqHJ8Z65xfGSzdHxjtXl8ZbOBfWmtiX1wpJB9d5qUfn+Rl36GiZZ/dqV9fHSod3xxq3R8bq90fWuyd31rsn19bK+EfXCpi311oZF+fJmWfoKQl3+HiZd/fKd+fHupenx5q3d9dq14fXSte310rIB9damHfnikjX58nZN+gZaWf4WPl4CJiZaAgYCBcoCAg3KAgIVyf4CGcn+BhnJ/gYZyf4GEc4CBgXOBgX91goF9doOBfHeEgHx5f3+Dcn5/iXJ9gI5yfIGRcnuDknN7hZBzfIeLc36IhnSBiIB1hIZ7doeFeXiKg3h5en2Fcnl+jnJ3gJVydYOZc3SImXN0jZZzdpGQdHmSiXV+koJ2g499d4iLeXiNh3h6dHqGcnJ8kHJwgJhzboacc2yOm3Nslpd0b5yRdXOeiXV5nIN2gJh+eIiSe3mOjHt6bnmFc2x7j3NpgpZzZ4uYdGWWl3RloJJ1Z6eMdWyphnZ0poF3fJ9/eIWXfnmNj357aXqEdGd+i3RkhpB0YZGRdV+ejnVfqop2YbCFdmaxgndurYB4eKSAeYKagHqLkYF7Zn+CdGWEhXVijYd1XpmGdlung3ZbsYF3Xbd/d2K2fnhrsH94dKaBeX+cg3uIkYV8Z4eAdWWMf3Ziln52XqJ7d1uuendat3l4XLp6eGG4fHhpsIB5c6aEen2bh3uGkYl9aZF+dmiWenZknnZ3YKl0d12yc3hcuXR4Xrp4eWO2fXlqr4J6dKSHe32ai3yGkIx9b5p9d22ed3dqpXN4Zq1weGO0cXliuHR5Y7d5emizf3pvq4V7d6KKfH+Yjn2Hj49+dqF9eHWkd3hyqHJ4bq5xeWuycnlqtHZ6bLJ7em+ugnt1p4h8fJ6NfYKWkH6IjpF/f6N9eH6leHl7qHR5eKtzeXaudXp1rnl7dax/e3iohXx8oot9gZqPfoaTkX+LjZGAgICBbYCAgm1/gINtf4CEbn6AhG5+gYNuf4GCbn+Bf2+AgX1wgYF7coKBenSDgXl1fYCCbXyAhm17gIpteoGMbnmDjG55hYpueoeGb3yIgHB+iHtxgYd2c4SGc3SHhHJ2d3+DbXZ/im11gI9uc4OSbnKHkm5yi49vdI+JcHeSgnB7kntygJF1c4WOcnWKinF2cH6EbW9/jG5tgZJua4WVbmqMlG9qk5BvbJqJcHCegXF2nnpyfZt1dISWcnWLkHJ3aXyFbmh+jW5mgpNvZImUb2KSknBjnI1wZaSFcWqofnJxqHhzeaR0dIKdc3aKlnR4ZHyEb2J/i29ghJBvXo2QcFyZjXFdpIdxX62AcmSxenNsr3Z0dqp0dX+idXeJmXZ5YX6Db2CCiHBeiYpwW5SIcVmghHJZq39yXLN6c2G2dnRps3V1c6x1dn2jd3iHmnp6YoOBcGCHg3Bej4JxW5qAclmmfHJYsHhzW7d1dGC4dHVotHV2cqx4d3yie3mGmX57Zol/cWSOfnFilntyX6B4c1yqdXNbs3N0XbdzdWK3dHZqsnd3c6l7eX2gf3qGl4J8bZB+cmyUenJpm3ZzZaRzc2OscXRisnF1Y7VzdmizdndurXt4d6Z/en+dg3yHlIV9d5Z9c3WZeHNynnN0b6VxdWyrcHVrr3F2bLB1d3CueXh1qH56fKGDe4OZhn2Jkoh/gph9dICbeHR+n3R1eqNxdnincXZ2qnR3d6p4eXmnfXp9ooJ7gpyGfYeViX6Mj4uAf4CAZn+AgWZ/gIFnfoCBZ36AgWd+gYBofoF/aH6BfWl/gXpqgIF4bIGBd26CgXdwe4GBZnuBg2d6gIRneYGFZ3iChGd4hIJoeYV+aXqHeWp8h3RrfodvbYGGbW+EhWxxdYGCZ3SBhWdzgYdncoKIZ3GFh2hxiIRocox+aXSQeGp4kXFsfJBsbYGOaW+FjGhxbYGDZ2yAh2drgYpnaoOLaGmIiWhpjoVpa5R+am6Zdmtzm29seZpqboCXZ3CGk2hyZn+DZ2V/iWhkgYxoYoSNaGKLimlilIRqZJx8a2iidGxvpG1tdqNob36fZ3GGmWhzYH2EaF9+imhegY1pXYeMaVyPiGpcmYFrX6N4bGSpcG1rq2tudKlocH2jaHKGnWp1XXyDaVx+iGlbgotqWoqJalmThGtZnnxsXKh0bWGtbm5prmpvcqtocXylanSGnm12XnyCaV1/hWpchYZqWo2Da1mYfmxZondtXKpxbmGvbG9ormpxcqprc3ykbXWGnHB4Y36BamKBgWtgiIBrXpB9bF2aeG1cpHNuXqpvb2OtbXFrrG1zdKdudX2gcXeGmXV6bIF/a2qEfmxoi3ttZpN3bmScdG9jo3BwZahvcWmqb3Nvp3B1d6Nzd4CcdnmIlXp8d4R+bXaHe25zjXducJR0b26bcXBtoXBybqRwc3GlcnV2onV3fZ14eYSYe3yKkX5+hId+b4KJeXCAjnZwfZNzcXqZcXJ4nXF0eZ9zdXufdnd+nHl5g5h9e4iTgH6NjoKAf4CAXH+Af1x/gH5dfoB+XX6AfV5+gHxefoF7X36BeWB+gXdif4F1ZH+BdGaAgXRoe4F/XHqBflx6gH1deYB7XXiBel54gndeeINzX3mFb2F6hmpifIZmZH6FZGeAhGVpdIJ/XXSCfl1zgX1dcoB7XXGCeF5xhHVfcYhvYHOLaWF1jWRjeY1fZX2MXWeAil5qbIOAXWyBgF1rgH9eaoB9XmqCeV5qhnRfa4xtYG2RZmJxlGBjdpVcZnyTWmiBkFxrZYGBXmSAgl5kfoJeY3+AX2OCe19kiHVgZY9tYWmWZGJuml5kdJtZZ3uZWGmClVtsX32CXl98hV5ee4ZfXn2DX16CfWBfiXVhYZJsYmWZY2RrnVxmc55ZaHucWGuDmFtuXHiCX1x4hl9beIdgW3yEYFuCfmFcinViX5NrY2OaYmVqnlxncp9ZanucWm2EmF1wXXOCYF1zhmBcdodhXHqDYVuCfWJci3RkX5NqZWSaY2drnV5pc51cbHyaXXCFlWFzYm6CYWJwhGFhdIRiYHqAY1+CemRginJmYpJqZ2aXZGltmmFsdZlgb36WYnOGkWZ2a2yBY2pugWNpc4BkZ3l8ZWaBd2dmiXBoaJBramyUZ2xylWVveZRlcoGRaHaIjWt5d2yAZnZufmZ0c3xncnl5aHCBdGpwh3BrcY1tbXSQa3B4kGpzfo9sdoWMbnmLiXF9hG5/aYNwfGqBdHprfnp3bHyAdG17hXFve4lwcX2McHSAjHB2hYtyeoqIdX2OhXeAgICAgYCAgIGAgIGBgICBgYCAgYKAgIGCgICBgoCAgoOAgIKDgICDgoGAg4KBgIOBgH+AgYB/gIGAf4GBgH+CgYCAhIGAf4SCgH+FgoB+hoKAfoaCgX2HgoF+h4GCfoeBgX2AgIF9gICAfYCAgH6CgYB/hIF/f4aBf36Jgn99ioJ/fIqCgHuKgoF7ioGCfImBgnp/f4F6foCAe36AgH2AgIB+goF/foaBf32Jgn58jIJ/e42Cf3qNgoB5jIGBeouBgnh/f4F5fX+AenyAgHx9gH99gIF/fYWBfn2JgX58jYJ+e4+CfnmPgoB4joGBeYyAgXd+f4F4fH+AeXqAf3t7gH99foF/fYOBfn2IgX18jIF+eo+CfnmQgX94j4GAeI2AgXZ+f4B3e3+AeHp/f3p7gH99foF+fYOBfnyHgX57jIF+eo+BfnmQgX94j4GAeY2AgXd/f4B3fH+AeXuAgHp8gH99f4B/fYOBfnyHgX57jIF/eo+Bf3mQgYB5j4GAeo2AgXl/gIB5foCAen2AgHx+gIB9gYF/fYSBfnyIgX97jIF/eo6BgHqPgYB7joGBe4yAgHuAgIB7f4F/fICBf32BgX99g4F/fYeBf3yKgX97jIGAe46BgHuOgYB8jICBfYqAf32AgX99gYF/fYKBf32DgX99hoF/fIiBf3yKgX98jIGAfIyBgHyMgYF9i4CBfomAfn2BgX59goF+fYOBfn2FgX59h4F/fYmBf3yKgYB9i4GAfYuBgH2KgYF+iYCBfoiAgH+BgoB/goKAf4OCgICDgoCAhIKAgIOCgICDgoGAg4KBgIOCgX+DgoGAg4GBgIOBgXuCgoF8hIKBfIeCgH2JgYB+ioGAf4uBgH+KgoF+iYKBfomCgn2JgYN9iIGDfoiAg3aCgYJ3hYGBeIiBgHuLgX99jYF/fo+Bf36PgYB9j4KBfI6BgnqNgYN6jIGEe4uAg3GBgYNzg4GBdYaBf3iIgX58jIF+fo+Bfn6RgX58k4F/epOBgXiRgYJ4kIGDeI6AhG6AgINwgICBc4GBf3eDgX17h4F8fYyBfH2QgX18lIF+eZWBf3eUgYF2koCCdpCAg21/gIJvfYCAcnyBfnZ+gX16goF8fIiBe32OgXx7k4F9eZWBfneWgYB2lICCdpGAgm5+gIFwe4GAc3qBfnZ7gX16gIF8fIaBe3yMgXx7kYF9eZWBfneWgYB2lICBd5GAgXF+gYBye4F/dHqBfnd7gX16f4F8fIWBe3yLgXx7kIF9epSBf3iVgYB4lICBeJGAgHV/gX92fIF+d3yBfnp9gX17gYF8fIaBfHyLgX17kIF+epOBf3mUgYB5koCBeZCAfnl/gn56foJ+e3+CfXyAgn19hIJ9fYiCfX2Mgn58kIF/e5KBgHuSgYF7kYCBe46AfX2Agn19gIJ9foGCfX6Dgn1+hoJ9fomCfn6Ngn59j4F/fJCBgHyQgYF8joCBfIyAfH+Ag31/goN9f4OCfX+Fgn1/iIJ9f4qCfn6Mgn9+joF/fY6BgH2OgYF9jICBfYuAgX+BgoF/g4KBf4WBgYCFgYGAhoCBgIWAgYCEgIGAhIGBgIOBgoCDgYKAg4CCgIOAg3qDgYJ7iIGCfIyBgX2OgIF/j4CBgI6AgYCNgIJ/i4CDfoqAhH2JgIV9iYCFfYiAg3ODgYN0ioGBd4+AgHuTgH9+lIB/gJSAgICTgIF/kYCCfJCAhHuOgIZ6jYCHeox/hG2DgINviICBdI2Af3mRgH1+k4B9gZWAfYGWgH5+loCAe5WAg3iTgIV3kYCGd49/hGqBgINthIGAcoeBfXiKgXt+joF6gZKAe4GVgHx+l4B+epiAgHeXgIN1lYCFdZJ/hGuAgYJtf4F/c4CBfHmDgXp+h4F5gY2BeYCTgXp9l4B8eZmAf3aZgIF0l4CDdJR/gm5+gYFwfIJ+dXuCfHp+gnl+g4F4gImBeH+QgXl9loF7epmAfnaagIB1mICDdJV/gHN+gn90e4J9eHqCe3x8gnl/gYJ4gIiCeH+PgXl9lYF8epiBfniZgIB2mICCdZWAfnh+g315fIN8fHuDen59g3mAgoJ5gIiCeYCPgnp+lIF8e5eBfnmYgYB4l4CCd5OAfH1/g3x+foN7f36DeoCAg3qBhIN6gYqCeoCPgnx+k4J9fZaBf3uWgYF6lYCCeZKAe4KAhHuCgIR7goGDe4ODg3qDh4N7gouDfIGPgn1/koJ+fpSBgHyUgYF7koCCe5CAe4SAhHuEgYR7hIODe4SFg3uDiIN8g4yCfYGOgn6AkYJ/f5KBgH6RgYF9kICCfI6Agn+BgIF/hICBf4V/gYCGf4GAh3+BgIZ/gYCFf4KAhH+CgIN/goCDf4OAg3+DgIN/g3qDf4N7iX+CfI5/gX6Rf4GAkn+BgZB/goGOf4OBi3+Ef4l/hn6If4d+iH+Hfod/g3OEf4N1jH+BeZJ/gH2Wf3+Bl39/g5Z/gIOUf4KBkX+Ef49/hnyNf4h7jH+Jeot/g22Ef4Jwi3+AdpF/fnyVf3yCl398hZd/fYWWf3+ClX+CfpR/hXqTf4d4kX+Jd49/g2uCgIFuh4B+dYuAe32OgHmEkYB5h5N/eYaWf3yCl39/fZh/gniXf4V1lX+IdJN/gmyAgIBwgYB9d4OAen+FgHeFiYB2iI6Ad4eTgHmCl398fJp/f3eaf4N0mH+Gc5V/gXF/gX91fIF8e3yBeYF+gXaGg4F1iIqAdYaRgHeCl4B6fJqAfnebf4F0mn+Ec5d/f3h+gn17eoJ6f3mCeIR7gnWHgYJ0iIiBdYaQgXeCloB6fZqAfXmcgIF2mn+DdJd/fH9+g3uBe4N5hHqDd4d8g3WIgYJ1iImCdoaQgXeCloF6fpqAfnqbgIB4moCDdpZ/e4V/hHqGfYR5iH2Ed4l/g3aJhIN2iIqCd4aQgnmDlYF8f5iBfnyZgIF6mICDeJWAeoqAhHmKf4R5ioCEeIqCg3iKh4N4iYyCeYaQgnuElIF9gZaBf36XgYF8lYCDepKAeouAhHqLgYR6i4KEeYuFg3mKiIN6iIyCe4aQgnyEk4F+gpSBgH+UgYF+k4CDfJCAgn+BfoJ/hH6BgIZ9gYCHfYGAh32BgIZ9gYCFfYKAg32CgIJ+g4CCfoOAgn6EgIJ/g3uDfYN8in2CfY99gX+SfYGBkn2Bg5B9goONfYOCin2FgYd+h3+Gfoh+hX6JfoV+g3WFfYJ3jX2Ae5R9f3+YfX6EmH1/hpZ9gIeTfYKFj36Fgo1+iH6Lfop8in6Me4l+gXCEfYBzjH1+eZN9fICWfXqHl317i5d9fIuVfX+Hk36CgpF+hn2Qfol6j36MeI1+gG2Dfn5yiH58eY1+eYKPfneKkX52jpJ+eI6TfnuJlH5/g5R+g3yUfod4k36KdZF+f3CBf310gn96fIR/d4aGf3SNiX9zkYx+dI+QfneKlH57gpd+gHuYfoR2l36Ic5V+fnZ/gHx6fYB5gnyAdYp9gHKQgYBxkod/cpCOf3WKlH95gph/fXuaf4J2mX+Gc5d/fH9+gXqCeYF3iHiBdI55gXGSfoFwkoWAcY+NgHSJlH94gpl/fHybf4F3m3+EdJh/eod9gnmKeYJ2jXeCdJF5gnKTfoFxkoaBco6OgHSJlIB4g5mAfH6bf4B5mn+Ddph/eY5+g3iQe4N2kXqDdJN8gnOTgYJzkYiBdI6PgXaJlYB6hJiAfX+agIB7mYCDeZZ/eZN/g3iTfYN3lH6DdpSAg3WThIJ1kYqCd46PgXmJlIF8hZeAfoGYgIF+l4CDe5SAepSAg3mUgIN5lICDeJODgniShoJ4kIuCeo2PgXuJk4F9hpWBgIKVgIF/lICDfZKAgn+BfIGAhHyBgIZ8gYCHe4GAh3uBgYZ7gYGEe4KBgnyCgIF8g4CAfYSAgH6EgIB+g3yDe4J9inuBfo97gICSe4CCknuAhJB7goSMfIOEiHyFgoV8h4GDfYl/gn6Kf4J+gXeFe4B5jXt/fJR7fYGXe32GmHt9iZV8f4qRfIKIjXyFhYl9iIKHfYt/hn6OfYV+f3OFfH52jXx8e5N8eYOXfHiKl3x5j5V8e5CSfH6Nj3yCiIx9h4KLfYt+in6Oe4p+fXGDfHt1iXx5fY18doaQfHSPkHx0lZB8dpWPfHmRj31+io99hIOPfYh8j36MeI5+e3OBfXp4g312gYV9c4uGfXGUh31wmYl9cZmLfXWTjn16i5F9gIKSfYV7k36Kd5F+enp/fnh/fX51h3x+cZF8fm6Zfn5tnIN+b5qIfnKUjn13i5J+fYKVfoJ7ln6HdpR+eYR9f3eIeX90jnZ/cJZ2f22beX9snX9/bZqHfnGTjn52i5R+e4OXfoB8mH6Fd5Z/eI19gHeQd4B0lXSAcJp0gG6deYBtnX9/bpmIf3GSj392i5V/e4OYf4B9mH+EeZd/eJV9gXeXeIF0mnaBcpx3gXCde4BwnIKAcZeJgHSSkH94i5V/fISYf4B/mH+De5Z/eZp+gXibe4F2nHqBdJ17gXOcf4FzmoWAdJaLgHeRkIB6i5SAfoaWgIGBloCDfZSAe5t/gXqcfYF5nH2BeJt/gXeagoF3mIeAeJSMgHqPkIB9i5OAf4aUgIKClICEf5KAgYCBeoGAg3qBgIV6gICGeYCAhnmAgYV5gYGEeYGBgnqCgYB7g4B/fISAf3yEgH99gn2DeoF+iXqAf456f4GReX+DkXp/hY56gYWLeoKFhnqFhIJ7h4KAfImBf32LgH99f3mEeX57jXl9fpN6fIKWenuHlnp8i5N6fYyPeoGMiXuEiYV7iIWCfIyCgX2Pf4F9fHWFent4jXp5fZN6d4WWenaMlnp2kpN6eZSPe3yTinuBjod8h4iFfIuDhX2Pf4R9eXSDenh4inp1f457c4mQe3GTj3txmY17c5yLe3eZiXt9koh8g4uIfImDiH2Ofoh+d3aCe3Z7hHtzhIZ7b4+Ge22ZhnxtoIV8b6GGfHOdh3x5lYl8f4yLfYWDjH2LfYx+dnx/fHSBfnxxinx8bZV8fGuffHxqpH58a6SBfG+ehnx1lop9fIyOfYKDj32IfI9+doZ9fXSKeX1xknV9bZt0fWqjdX1ppnl9aqR/fW6ehn1zlYx9eoyQfYCDkn6FfJJ+dpB8fXSUdn1xmnJ+bqBwfmulc35qpnh+a6N/fW6dh310lI1+eYuSfn+Ek36EfZN/d5l8fnabdn5zn3J+cKNxfm6ldH5tpXp+bqGBfnGbiH52k45+e4uSf3+FlH+Df5N/eZ59fnifeH92oXV/dKN1f3KkeH9xon1/cp6Df3WZin95ko9/fYuSf4CFk3+EgJKAfZ9+f3ygen96oXh/eKF5f3ehfH93noB/d5uFf3mWin98kI5/f4uRf4KGkYCEgZCAgYCBeICAg3iAgIV4gICGd4CAhneAgYV3gIGDd4GBgXiCgX95g4F+eoOAfXuEgH18gH6Dd4B+iHd/f4x3foGPd32Dj3d+hY14f4aJeIGGhHiDhYB5hoR8eoiCe3uLgXt8fXuEd3x8i3d7fpF3eoKUeHmHlHh6i5F4e46MeH+OhnmCjIF6h4l+eouFfHuOgnx8eXiEd3h6jHh2fpJ4dIWUeHOMlHh0k5B4dpeLeXqXhnl/lIJ6hY5/e4uJfnyPhH58dnaEeHR5inhygI54cImPeW6Tjnlum4t5cZ+HeXWfhHp7moF6gpOBe4iLgXyOhYJ9c3eCeHJ8hXlvhId5bI+HeWqahXlqooN6bKaBenCkgHp2noF7fpWCe4WMhHyLhYV9cn2AeXGBgHltin56apV8emige3pnqHp6aKp7em2nfntzoIF7epaEfIGNh32IhIh9c4V+enGJenpuknZ6apx0e2elc3tmq3R7Z6x4e2unfHtxn4J8eJaGfH+Min2FhIt+dI59e3KSdntvmXF7bKFue2mobntnrHF7aKt3fGymfXxxnoN8eJWJfX6MjH6EhI1+d5d8e3WadXtyn297b6VtfGypbnxrq3J8bKh4fG+jf3x0nIV9eZOKfn+LjX6DhY5/e518fHmfdXx3onF8dKVvfHKocHxxp3R9caV6fXSggX13mYd+fJKLfoCLjn+EhY5/f599fH6gd3x8onR8eqNzfXikdH13o3h9d6B9fXmcg358loh+f5CLf4KKjX+EhY2AgICBdYCAgnWAgIR1f4CEdX+AhXV/gYR1gIGCdYCBgHWBgX52goF8d4OBe3mDgHt6f36CdX5/h3V9f4p1fYGMdXyCjHV8hIp1fYaGdX+HgXaChn13hIV5eIeEd3mJgnZ6e3yDdXp9iXV5f451eIKRdXeGkXV4io51eY6IdnyPgnaAjn13hIx4eImJdnmNhnZ7d3mEdXZ7i3V0fo91coSSdXGLkXZyko12dJeHdniZgXd9l3x4g5N5eYiOd3qOiXh7c3eDdXF6inVvf412bYeOdmyQjHZsmYh2bqCDd3Ohfnd4n3p4f5p5eYaTeXqMjHp7cHiCdm57hnZsgoh2aYyIdmiXhXdnoYB3aad8d26oenh0pHl5fJ15eoOVe3uKjX18b3uBdm1/gnZqh4F3aJJ/d2Wde3dlp3h4Zqx2eGusdnhxp3h5eJ96eoCWfXuHjn98b4F/d26FfHdrjXl3aJh2eGWic3hkqnF4Za5yeWmtdHlvp3h6d598e36VgHyFjYJ9coh9d3GMeHhulHN4ap1veGembXlmrG15Z65weWqrdHpwpXl7d51+fH2Ugn2EjIV+d5B8eHWTdXhymW95b6BseWynanlqq2x6a6twem6odXtyont7eJqBfH6ShH2Di4d+fJV8eXuYdXl4nG95daFsenKma3pwqG16cadye3OkeHx3nn58e5eDfYCQhn6Eioh/g5h8eoGadnp/nXB6fKBuenmibnt4o3F7eKJ1fHmfenx7moB9f5SEfoKOh3+FiYiAgICBcYCAgnF/gIJxf4CDcX+Ag3F/gYJxf4GBcYCBf3KAgX1zgYF7dIKBenWDgXp3fn+CcX1/hXF9f4dxfICIcXuCiHF7hIZxfIWDcn6GfnKAh3lzgoZ1dIWFcnaHg3J3en2CcXl9h3F4fopxd4GMcXaEi3F2iIhyeIyDcnqPfXN9j3d0go5ydYaLcHaKiHB4dXuDcXR7iHFzfYxxcYGNcXCHi3JwjodycpSBcnWYe3N6mHV0gJZxdYWSb3eLjnB4cHiDcW96iHFufYtybIOLcmuLiXJrlIRzbZx9c3Ggd3R2oHN1fZ1wdoOYb3eKknF5bXeCcmx5h3JqfohyaIaHc2eQg3Nmmn5zaKJ4dGymc3RypnB1eqJvd4GccHiIlXN6bHeBcmt6g3JpgINzZoqBc2SVfHRkn3d0ZqdydGqqb3VwqW52d6Rvd3+dcnmGlXV7bXmAc2x9f3NphH1zZ455dGSZdXRko3F1ZaludWmrbXZuqW53dqNxeH2cdHqElHh7cX5+c2+Be3RtiXd0apJzdWecb3VmpGx2Z6lrdmqqbHdvpm94dqFzeX2Zd3uDknt8doN9dHWGeHVyjXJ1b5VudWyda3Zro2p3a6drd26mbnhyo3J5eJ12en6WenyDkH5+fod8dnyKdnZ5kHB2dpZsd3OcandxoWp4caNseHOicHl2nnV6e5l5fICTfX2EjYB/hot8d4SNdneBkXB4fpZseHuaa3l5nWx5eZ5venqcc3t8mXh8f5V8fYKQgH+Fi4KAgICAa4CAgWt/gIFrf4CBa3+AgWt/gIBrf4F/bH+BfWyAgXttgIF5b4GBeHGCgXdzfX+Ba31/gmt8f4NrfH+Da3uBgmt7goBse4R9bHyFeG1+hnNugIZvcIKFbXGEhG1zeX6Ba3l9g2t4foRrd3+Ea3aBg2x2hYBsd4l7bHiMdW17jm9uf41rcIKMaHKGiWh0dHuBa3R7hGxyfIVscX6FbHCDg2xwiH5sco94bXSTcm54lmxvfJVocIKTZnKGkGd1b3iCbG94hWxueoZsbH2FbGuEgm1rjHxtbZR1bXCZbm50nGlvepxlcYCZZXOGlGZ1bHWCbGt1hWxqeIZtaH2EbWeFgG1nj3luaZhxbmyea29yoWZweKBkcn+cZHSGl2d2a3GCbWpzhG1od4RtZ36BbmWHfG5lkXVuZ5pub2qgaHBwomVxdqFkc32dZXWEmGl4bG+BbWtygm5pd4FuZ399bmaJd29lk3BvZptqcGqgZnFvomVydaBldH2baHeDlmx5cG+Abm9yf29teHxva4B3cGiKcnBnk21xaJpocWueZnNwn2Z0dpxodn2Ya3iDk297d3B/cHVze3BzeXdxcIFzcW6KbnJskmpybZhoc2+baHRzm2l2eJhreH6Ub3qDkHN8f3N+cn12eXJ7e3RzeIJwc3WKbHRzkGp0c5VpdXSXand3lm14e5RweoCQc3yEjHd+h3Z9dYZ5eHWDfXN1gINvdn2JbHZ7jWx3epFseHuSbnl9kXF6f490fIOMd36GiXqAgICAgICAgICAgICAgICAgICAgICAgICAgICAgYCAgIGAgICBgICBgYCAgYGAgIGAgICAgICAgICAgIGAgICBgICAgYCAgIGAgICAgYB/gYGAfoGBgH6CgYB+g4CAfoOAgICAgICAgICAgICAgICBgICAgYCAgIKAgH+CgIB9g4GAfIOBgHuEgYB7hICAfISAgH+Af4B/f3+AgH9/gICAgICAgYCAgIKAgH6EgIB8hYCAeoWBgHmGgYB5hoB/eoWAgX5/f4B+fn+Af35/gH9/f4CAgH+Af4J/gH2EgIB7hoCAeYeAgHiHgIB4h4B/eYaAgX1/f4B+fn+Afn5/gH9+f4B/gH+AfoJ/gXyEf4F5h4CBd4iAgXaIgIB3iIB/eYaAgXx/foB9fn6AfX5+gH5/foB/gH6BfYF/gnqEf4N4h3+CdomAgnaJgIF3iICAeYaAgXuAfoF7f36BfH9+gH2AfoB+gX6BfIF+g3mFf4R2iH+EdomAgnaIgIF4h4CAeoWAgnqAfoJ6f36Ce4B+gnuBfoJ7gn6DeYN+hHeGf4V2iH+EdoiAg3eHgIF4hoCAeoSAgnqAf4J6gH+DeoF/g3qDf4N6hX+EeIZ/hXaIf4R2iICEdoeAgneGgIF5hICAe4OAgXqAgIF6gYCCeoKAgnmEgIN4hn+Dd4eAhHaIgIN2h4CCd4aAgXiFgIF6g4CAfIKAf3qBgIB5goCAeYOAgXmFgIF4hoCCd4eAgneGgIJ3hoCBeISAgXmDgIB7goCAfYGAgICAgYCAgYGAgIGAgICBgICAgYCAgIGAgICAgYCAgIGAgICBgX+BgYGAgoCBgIKAgH6BgIB+goCAf4OAgICEgICAg4CAgIOAgX+CgYF+goGBfYKBgX2DgYF9hICBfoSAgXyBgIB9goCAfoOAgH+EgICAhYCAgIWAgX6FgIF8hYCBeoWAgXmGgIF6hoCBe4aAgXqAgIF7gYCAfIKAgH6DgH9/hICAf4aAgH2HgIF6iICBd4mAgXaJgIF3iYCBeIiAgniAf4F5f3+Ae4B/gH2Bf39+g39/fYaAgHuIgIB4ioCBdYuAgXSLgIF1ioCBdomAgnd/f4J4fn+BeX5/gHt/f398gn+Ae4V/gHmIf4F2i4CBdI2AgXONgIF0i4CAdYmAgnZ/f4J3fn+BeH5/gHl/f4B6gX+AeYR/gXeIf4J1i4CCc42AgnONgIF0jICBdomAgnZ/f4J2fn+Bd35/gXiAf4F4gn+Bd4R/g3WIf4N0i4CDc42Ag3OMgIJ0i4CBdomAgnaAgIJ2f4CCd4B/gneBf4J3g3+DdoZ/hHSIgIR0i4CEc4yAg3SLgIJ1iYCBd4eAgXeAgIJ3gICCd4GAgneDgIN2hYCDdYeAhHSJgIR0ioCDdIqAgnWJgIF2iICAeIaAgHiAgYB4gYGBeIKAgniEgIJ3hoCDdoiAg3WJgIN1iYCCdYmAgnaIgIF4hoCAeoSAf3mBgX95goF/eYOBgHiFgYF3h4GBd4iBgXaIgYF2iICBd4eAgHiGgIB5hICAe4OAgH+BgYCAgoGAgIKAgICCgICAgoCAgIGAgYCBgIGAgICBgIGBgX+BgYF/goCBgIKAgX2BgYB9hICAfoaAgH+GgIGAhYCBgISAgn+DgIJ+goCDfYOAg32EgIN9hYCDfYWAgXmCgIF6hICAfIeAgH6IgICAh4CBgIeAgX6GgIJ8hoCDeoaAg3mHgIR5h4CDeod/gnaBgIF4g4CBeoWAgH2GgIB/h4CAf4iAgX2JgIJ5ioCCdouAg3WLgIN1i4CDdop/g3SAgIJ2gYCBeYKAgHyDgH9+hYB/fYiAgHqLgIF3jYCCc46AgnKOgINyjYCDc4t/g3R/gIJ1foCBeH+Af3qAgH98g4B/e4eAgHiLgIF0j4CCcZCAgnCQgIJwj4CCco1/g3R/gIJ1fYCBd32AgHl/gH96goB/eIeAgHaLgIFzj4CCcZGAgnCRgIJwj4CCco1/gnV/gYJ2foGBd36BgHh/gIB4g4CAd4eAgXWLgIJyj4CDcZCAg3CQgIJxj4CBc4x/gnd/gYF3f4GBeH+BgXiBgYF3hIGBdoiAgnSLgINzjoCDco+Ag3KPgIJyjYCBdIuAgHiAgoB5gIKAeIGBgXiDgYF3hoGCdomBg3WLgYN0jYGDc46AgnONgIF0i4CBdomAf3qAgn96gYKAeoKCgHmEgoF4h4GBd4mBgnaLgYJ1jIGCdYyBgXWLgIF2iYCAd4eAfXyBgn57goJ+e4OCf3qFgn95h4KAeImBgHeKgYB2ioGAdomBgHeIgIB4h4CAeYWAgH+BgICAgoCAgIOAgICDgIGAg3+BgIJ/gYCBgIGAgYCCgIGAgn+BgIJ/goCCgIKAgXyCgIF9hYCBfoeAgYCIgIGAh3+CgYV/goCEgIN/g4CEfoOAhX2DgIV9hICFfYV/gniCgIF6hoCBfImAgH+KgIGBiX+BgYh/goCHf4R9hoCFeoaAhnmHgIZ4h3+GeYh/gnSCgIJ3hICBeoeAgH6IgICBiX+AgYl/gX+Jf4N7in+Ed4uAhXSLf4Z0i3+GdIp/g3OAgIJ1gYCBeoOAf36EgH+BhoB/gIh/gH2Lf4F4jX+DdI9/hHGPf4Vwj3+FcY1/g3N/gIJ2foCBen6Af32AgH5/g4B+foeAf3uMf4B2j3+CcZJ/g2+Sf4RukX+Eb49/g3V/gYJ3fIGAenyBf319gX5+gYB+fIaAf3iMgIB0kICCcJOAg26Tf4Nukn+Dbo9/gnh+goJ5fIKAe3yBf3x9gX58gYF+eoeAf3eMgIFzkICCcZOAgm+TgINvkn+Cb49/gXt/goF8fYKAfH2Cf3x/gn97g4F/eYiBgHeMgYF0kICCcpKAgnGSgIJwkICCcY5/gH6Ag39+f4N/foCCf32Cgn98hYKAeomBgXeMgYF1j4GCc5CAgnOQgIFzjoCBc4yAfoCAg35/gIN+f4KDfn6Egn98hoKAeomCgHiMgYF3joGBdY6BgXWNgIF1jICAdYmAfIGAg3yAgYN9gIODfX+Fgn59h4J+e4mCf3qLgX94i4GAd4uBgHeKgIB3iYB/eIeAgX+BgIGAgoCBgIN/gYCEf4GAg3+BgIJ/gYCBf4KAgH+CgIB/goCBgIOAgYCDgIGAgXyCf4F9hn+Bfoh/gYCJf4GBiH+CgYZ/g4GEf4SAgn+FfoJ/hn2Cf4d9g3+HfYR/gniCf4F6h3+BfYp/gICLf4GDin+Cg4h/g4KHf4V/hX+GfIV/iHqGf4l5hn+JeYd/gnSCf4F3hX+AfIh/f4CJf3+EiX+AhYl/goKIf4R+iX+Geol/h3aKf4h0in+JdIp/g3OBgIJ2goCAe4OAfoGEf36FhX9+hYd/gIKJf4J9i3+Ed41/hnOOf4dwjn+IcI1/g3V/gIJ4foCAfX2AfoJ+gH2FgYB9hIV/foCJf4B7jX+CdZB/hHCSf4VukX+GbpB/g3h+gYJ7e4GAf3mBfYN6gHyEfoB8g4OAfX+Jf395j3+Bc5J/g2+Uf4Rtk3+EbZF/gn1+goF/eoF/gXiBfYN5gXyEfYF8gYOAfX2KgH94j4CBc5N/gnCUf4Nuk3+DbpF/gYF+goCCe4J+g3qCfYR7gn2Df4F9gIWBfnyLgH94kICAdJOAgXGTgIJwkoCCcJB/f4V/g36FfYN+hX2CfYV+gn2DgoJ9gIeBfn2LgX95j4GAdpGAgXSRgIFzkICBco6AfYd/g32Hf4N9hn+DfYWBgn2DhIJ9gIiCfn2LgX97joGAeI+BgHaPgIB1jYCAdYuAfIiAg3yIgIN8h4GDfIWDgnyDhYJ9gYiCfn6KgX58i4F/eoyBf3iLgH94ioB/d4iAgX+Bf4GAgn+BgIR/gYCEfoGAhH6BgIN+gYCBfoKAgH6CgIB/g4CAf4OAgH+DgIF/gn2Cf4F9hn+Bf4l/gYCKfoGCiX6Cgod+g4KEfoWBgn+GgIF/h36Bf4h+gn+IfYJ/gniDf4F6h3+AfYt/gIGMfoCEi36BhYl+g4WGfoWChH+Hf4R/iXyEf4t6hH+LeYV/gnWCf4F4hn+AfYl/f4KKf36HiX9/iYh+gYeHfoSDhn+Gfod/iXqHf4t3iH+MdYh/gnSBf4F3gn9/fYN/fYSEf3yJhH99i4V/f4mGf4GDiH+EfYp/h3eLf4lzjH+KcYx/gnZ/gIF5foB+gH2AfIZ9f3uLfn97jIF/fImFf3+CiX+Ce41/hHWPf4dxkH+Ib49/gnt+gIF+eoB+g3eAfIl3gHqMeYB6jH5/e4iEf32Bin+Aeo9/gnSRf4Rwkn+GbpF/gYF9gYCDeIF+h3SBe4t0gXqMeIB6i32AeoaEf3yAi39/eZB/gXSSf4Nwk3+EbpF/gId9gn+JeIJ9i3WBe4x1gXqMeYF6in+Ae4WGgHx/jIB+epCAgHWSf4Fykn+CcJB/f4x+gn6MeoJ9jXiCe415gnuMfIF7iYGBe4SHgH2AjIB+e4+AgHeRgIB0kICBc46AfY9/gn2PfIJ8jnuCe418gnuLf4F7iIOBfISHgX2Ai4B+fY2Af3mOgH93joCAdoyAfI9/gnyPfoJ8jn6Ce41/gnuLgYJ8iISBfIWHgX2BiYF+fouAfnuLgH55ioB/eImAgX+BfoGAg36BgIR+gYCEfoGAhH2BgIN9gYGCfYKAgH6DgIB+g4B/f4OAf3+EgIB/gX2CfoF9hn6Bf4l+gYCLfoGCin6Cg4h+g4OFfoSCgn6GgYB+iIB/f4l/gH+KfoB/gXmDfoF6iH6Afot+f4GNfn+FjH6Ah4p+goeGfoWGhH6Hg4J+in+Bf4x9gn+Ne4J/gXWCfoB4h35+fYp+fYOLfn2Jin5+jIh+gIyGfoOJhH6GhIR+in+Ef4x7hX+OeIZ/gHSBfn94g359foR/fIaEfnuNhH57kIN+fY+DfoCLhH6EhIZ+h36Hf4p4iX+MdYl/gXZ/f396fn99gX1/eol8f3mQfH95k35+epGAfn2MhH6BhId+hHyKf4d3jH+Jc4x/gXt+f39/eX99hnZ/eo11f3iTdX93lHl/eJJ+f3uLhH5+g4l/gnyNf4R2jn+Gco5/gYN8gH+GdoB8i3GAepFwgHiUcoB3lHZ/eJF9f3qKhH99gop/gHuOf4J2kH+Eco9/gIp8gH+MdYB8kHCAepNvgHiVcYB3k3eAeI9+f3qJhX98got/fnyOf4B3kH+CdI9/f5B8gX6SdoF8k3KBepVxgXmUdIB4knmAeY5/gHqIhoB8goqAfn2Nf395joCAdo6AfpR9gX6UeYF8lXaBe5V1gXqUeIF6kXyAeo2BgHuIhoB8g4mAfn+MgH57jIB/eIuAfpV+gX2Ve4F8lXmBe5R5gXuSe4F7j36Ae4yCgHyIhYB8hIiAfYCJgH59iYB+e4iAgYCBfoGAg36AgIR+gICFfYCAhH2BgYN9gYGCfYKBgX2CgH99g4B/foSAf3+EgH9/gX2CfoF+h36Af4p9gICLfYCCi32Bg4l9goSGfYSEgn2Gg4B+iIF+fomAfn+Kf35/gXmDfoB7iH5/fYx9foGOfX6FjX1/iIt9gYqHfYSJg32HhoB+ioN/foyAf3+Ofn9/gHaDfn94h359fYt+fIOMfnuJi318joh9fpCFfYKOg36FioF+iYWBfo2AgX+PfIJ/f3SCfn53hH58foZ+eoaGfnmOhH55lIN+e5WBfn6SgX6CjYF+h4aDfoqAhH+Ne4V/f3WAfn16f357gX5+eIp9fneTfH52mHt+eJl8fnuVf35/joJ+g4aFfod/h3+Keoh/f3p+f35/en97hnd/eI90f3WXc391m3V+dpt4fniWfX58joJ+gIaGf4R+iX+HeYp/gIJ8f36Fdn97jHB/eJRtf3WabX90nHB/dZp2fneVfH56jYN+foWIf4F+i3+EeYx/gIp8f36Nc398km1/eZdqf3aba391nG9/dZl1f3eUfX95jIN/fIWIf39/i3+Beox/gJF8gH+Tc4B8lm2AeplrgHebbH92m3B/dpd3f3iSfX96jIR/fIWIf36Ai3+Ae4uAgJV8gH+XdYB9mHCAe5pugHmab4B4mHOAeJV5f3mQfn96i4N/fIWHgH2BiYB+fYmAgJd9gICYd4B+mHOAfJhygHuYc4B6lnaAepN6gHqOf4B7ioOAfIaFgH2Ch4B9foeAgYCBfYCAg32AgIR9gICFfYCAhXyAgYR8gYGCfIGBgXyCgX99g4B+fYOAfn6EgH5/gX2CfYB+hn2Af4p9f4CMfX+CjHyAg4p8gYWGfIOFg32FhH99h4N9fYmCfH6KgHx/gHmDfX96iH1+fYx9fYCOfX2Fjn1+iIt9f4uHfYKLg32FiX99iYd9foyEfH6OgXx/f3aDfX54iH18fIx9e4KNfXqJjH16jol9fJKFfYCSgn2Ej399iIt9foyGfX6Pgn5/fnOCfXx2hX16fId9eISHfXeNhn13lIN9eZiAfXyYfn2AlH5+hY5+foqIf3+NgoB/fXSBfXx3gX15f4F+d4h/fnWSfX50mnt9dp16fXmce319l3x+gpB/foaJgX+KgoN/fnd/fnx7fH55g3l+do12fnOXdH5ynnN+c6F0fnaed356mHt+fpF/foOJg3+HgoV/f319fn2Cd356iXJ+dpJufnObbH5yoG1+cqJwfnSedX54mHt+fJCAfoCJhH+DgoZ/gIV8fn6JdH57j21+eJdpf3WdZ39zoWp+c6FufnSddX53l3t+eo+Bf36IhX+Bgod/gY17f4CPcn99lGt/eZpnf3aeZn91oGl/dJ9vf3WbdX93lXx/eo6Bf32IhX9/g4eAgpJ7f4GUc39/l2x/fJtof3mdaH93nWt/d5xwf3eYdn95k3x/eo2Bf3yIhYB+g4aAhJV8f4OWdH+BmG9/fppsf3yabH96mm5/eZhyf3mVeH96kH1/e4yBgHyHg4B9g4WAgYCBfYCAgn2AgIR8gICFfICAhXyAgIR7gIGDe4GBgXuCgX98goF+fIOBfX2DgH1+gX2CfIB9hnx/fol8f3+LfH+BjHx/g4p7gIWHe4GFg3yDhX98hoR8fYiDen6Jgnl+f3mDfH96iHx+fIx8fH+OfHyDjnx8h4x8fouIfICMg3yDjH58h4p7fYqIeX6NhXl/fnWDfH13iHx7eox8eoCOfHmGjXx5jYp8epKFfH2UgHyBk319hpB6fYqMeX6NiHp/fHKCfHt0hnx5eYl8d4GJfHaKh3x1k4R8d5mAfHqbfHx+mXp9g5V5fYiQen6Mi3t/fHGBfXp0g314e4R9dYSCfXOOgH1ymHx9dJ55fXageH17nnh9gJl5foWTe36JjH1/fHKAfXt2f314fn19dYh6fXKTd31xnHR9caJzfXSjc314oHV9fJp4foGTfH+GjX5/fnd+fXx7en15g3Z9dY1xfXKXbn5wn219cKRufXKkcH12oHR9epp5fn6TfX+CjYB/gH19fX6Bdn57iHB+d5FrfnSaaH5xoGh+caNqfnKib351nnR+eZh5fnySfn+AjIF/goN8foCHc359jWx+epRnfnabZX50oGZ+c6FqfnSgb352nHV+eZZ6f3uQf39+i4KAhYl7f4OMcn+AkGt/fZZnf3qbZX93nmd/dp5rfnaccH53mHZ/eZR7f3uPf399ioKAh417f4aOc3+Dkmx/gJVof32YZ397mml/eZptf3mYcn95lXd/epF8f3yNf4B9iYKAgYCBfICAgnuAgIN7gICEe4CAhHqAgIR6gIGDeoCBgXqBgX96goF9e4KBfHyDgXt+gH2Ce4B9hXt/foh7f3+Ke36Ai3t+gol6f4SGeoCFgnqChn57hIV6fIaFd32HhHZ+f3mDe396h3t9e4t7fH6Ne3uBjXt8hot6fYmHen6MgXuBjXx7hIx4fIeLdX2KiHV+fXWDe3x2iHt7eIx7eX2Ne3iDjHt4iol7eZCEe3yUf3t/lXp7g5R2fIeRdH2LjnR/fHCDe3tyh3t5dop7d3yKe3WFiHt1joR7dpZ/e3iaent8nHZ8gJp0fIWXdH6JknV/e22CfHpwhXx3dYZ8dX2FfHOIgnxykn57c5p5e3WfdXt5oXN8fZ5zfYKac36HlXV/e2yBfHpvgnx3doF8dH9/fHKLe3xwlnd8cJ5zfHOicXx2o3F8e6ByfYCcdH6Elnd/fW1/fHtxfn14eHt9dYJ4fXKOdH1wmHB8cJ9ufHGjbnx0o298eaByfX2bdX6Blnh/f3B+fX50en17fHV9d4ZxfXSQbX1xmWt9cZ9rfXKibH10oW99eJ5zfXyZd35/lHp/g3V9foF5d35+gHF+eohsfneRaX50mGh9c51pfXOfbH11nnB9eJp0fnuWeH9+knyAhnp8f4V9dX+Cg29/fopqf3uRaH94l2h+dppqfnabbX53mnJ+eZd2fnuTen99kH2Ain58gYmBdYGGhW+BgotqgH+QaYB8lGmAepZsf3mWcH95lXR/epN4f3uQfIB9jX6AgICAf4CAgH+AgIB/gICAf4CAf3+AgH9/gIB+f4CAfoCAgH6AgIB/gH+Af4B/gICAgIGAgICBgICAgYB/gIGAf4CBf3+AgX1/gYF7f4GAe4CAfnuAgH59gH9+foB+f4CAf4OAgH+DgH+Ag4B/gIN/f4CCf3+Bgn1/gYF7f4F+e3+BfHuAgHt9gH98foB+fX+Af4SAf3+EgH9/hIB/gIOAf4CCgH+Bgn9/goB9f4J8fH+BeX1/gHl+gH96f4B+e3+AgISAf4CEgH+AhIF+gISBfoCCgX6BgX9+gn5/foN6f36Dd35/gnZ/gIB4f4B+en+AgISAfoCEgX6AhIF+gIOCfoCCgn2Cf4B9hHyAfYV3gH6FdIB/g3SAgIF2f4B/eX+AgYOAfoGDgX6Bg4J9gYODfYGBgnyDfYB8hniBfYh0gn6HcoJ/hXOBf4J2f4B/eX6AgX+BfYJ/gn2CgIN9gYCEfIF/g3uEen97iXWCfYpyg36JcYJ/hnOAf4N2foCAeX2Ag3uAfYR8gX2EfIN8hHuEfIR5hHqHdYJ7i3KEfYtwhH6JcYJ/hnN/f4N2fYCAeXyAhHmAfYV5gX2GeYJ9h3iEfIh2hnyJc4Z8inCFfYpwg36IcYF/hXN+f4J2fIB/enuAg3eAfoR3gX6Fd4N+hnaEfod0hn2IcoZ+iHCEfodwgn+Fcn9/g3R9gIF3e4B/enqAgXaBfoJ2gn6DdYN+hHSEfoVzhX+FcYR/hXGDf4RxgH+Cc36AgXV8gH94e4B+e3qAf4CAf3+AgH+AgIB/gIB/f4CAfn+AgH2AgIB9gICAfYCAgH6BgH9/gYCAf4F/gICBf4GAf3+CgH9/gn9/gIJ+f4CCfH+BgXqAgYB5gIF+eYCBfXuAgH19gIB9f4B/foCAf4OAf3+Df39/g35/gIR9f4CDe3+BgXp/gn55gIJ7eoCCeXuAgXl9gIB6f4B/e4CAf4N/f3+Ef39/hH5/gIR9f4GDfH+CgHx/g3x8f4N4fX+DdX6AgnV/gIB2gIB+eIGAgIN/f4CDf3+Ag35+gIN+foGBfn6DfX9+hHl/f4V0gH+EcYGAg3GBgIFzgYB/doGAgYKAfoGCf36BgoB+gYCAfoJ+gH6EeoF+hXWBfodxgn+Gb4N/hG+DgIJygoB/dYGAgn+AfoJ/gX6Cf4J+gn2CfYN6gn2FdoJ9iHKDfoluhH6JbYR/hm6DgINxgoCAdICAg3uBfoN7gn6De4N9hHmEfYV2hH2HcoN9im+EfotshH6KbIR/h26Df4RxgYCAdX+AhHiBfoV4gn6Fd4R9hnWFfYdyhn2Jb4V9i22FfoxshX6KbIR/h26Cf4NxgICAdX6AhXaBfoV1gn6GdYR+h3OGfolwhn6KboZ+i2yFfotshH+IbYJ/hW+AgIJyfoB/dn2Ag3SBf4R0gn+Fc4R+hnKFfohwhn6JboZ/iW2Ff4htg3+FboGAg3B/gIFzfYB/d3yAgXSBf4Fzgn+CcoR/hHGFf4VwhX+Fb4V/hW6Ef4RugoCCcH+AgXJ9gH91fIB+eHuAf4CAgH+AgIB/gICAgIB/gICAfoCAgH2AgIB9gYGAfYGBf36BgH9/gYB/gIGAgICBfoCAgH+AgIB/gX+AgIF9gICBe4CBgHmAgn94gYJ9eYGCfHuBgnx9gYF8f4GAfYGAf4CAgH+BfoB/gn2AgIJ7gIGCeYCCgHiAg314gIR5eYCEd3yBg3d+gYJ3gICAeYKAgIB/gICBfYCAgnyAgYJ6gIKBen+DfXqAhHl7gIV1fYCFcn+AhHGBgIJzgoCAdYOAgYB/gIGAfYCBgXt/goB7f4N+e3+Een1/hXV/f4ZwgYCGbYOAhG2EgIJvhICAcoSAg35/f4N/fX+Cfnx/g319f4R6fn+FdYB/h3CCf4hshH+HaoaAhmqGgINthYCAcISAhHx/f4R8f3+Ee39/hHl/f4V2gX6HcYN+iW2Ff4pphn+JaId/h2mGgIRshYCBb4OAhXmAf4V5gH+Fd4F/hXWCf4dyhH6JboV+i2qGf4xoh3+LaId/iGmGgIRshICBcIKAhXaBf4V2gn+GdIN/h3KEf4hvhX+Ka4Z/jGmGf4xoh3+KaIZ/h2qEgIRtg4CAcYGAhXSBgIV0goCGcoR/h3CFf4lthn+Ka4d/i2mGf4tphn+JaYSAhmuDgIJugYB/cn+Ag3OBgIRzgoCFcoSAhnCFgIduhoCIbIaAiGqGgIdqhICGa4OAg22BgIBwf4B+c32AgHOBgIBzgoCBcoSAg3CFgIRvhYCEbYWAhGyEgINtg4CCboCAgHB+gH5yfYB9dXyAf4CAgX+AgIGAgICBgIB/gYCAfoGAgH2BgYB9gYGAfYGBf36CgX9/gYF/gIGBf4GBf3+AgX9/gIF/gH+BgIF9gYGBe4GCgHmBg395gYN9eYGDfHuBg3x+gYN8gIGCfIKAgH6AgYB/f4GAgH2BgYF7gYKBeYGEf3iBhXx4gYV5eoGFd3yBhXZ/gYR2gYCCd4OAgX1/gYF+fYGCgHuBgoF5gIOAeYCFfXmAhnh6gId0fYCHcICAhm+CgIRwhICDcoSAg31+gYN+e4GDf3mBg394gIR9eYCFeXuAh3R+gIhugYCHa4SAhmqGgIRrhoCCboaAhXx+gYV9e4GEfXmAhHx5gIV6e4CGdX6AiG+CgIlqhYCIZ4eAh2eIgIVoiICCbIeAhnt/gYZ7fIGFe3uAhnl8gIZ1foCIcIF/iWuFf4pniICKZYmAiGWJgIVniICCa4eAh3p/gYZ5foGGeH6Ah3V/gIhxgYCJbYSAi2mGgItmiICKZYmAiGWJgIVoh4CBa4WAhniAgYZ3gIGHdYCBh3OCgIlvhICKa4aAi2iHgIxmiICKZoiAh2eHgIRphoCAbISAhXaAgYV2gYGGdIKBh3GEgYhuhYCKa4aAimmHgIpnh4CIaIaAhWmFgIJrg4B/boGAgnaBgoN1goGEdIOBhXGEgYZvhYGHbIaBiGqGgIdqhYCFaoSAg2yCgIBugYB+cH+Af3aBgn91goKAdIOCgnKEgYNwhYGDboWBg22EgYNtg4GBbYGAf26AgH5xfoB8c32AgICAgoCAgYKAgIGCgICAgoCAf4GBgH6BgYB+goKAfoKCf36Cgn9/goJ/gIGBf4GBf36AgoB/gYKAf4CCgYB/goKBfYGDgHuBhH96gYV9eoGFfHyBhXx+gYR8gIGEfIKBgXyAgoF9f4KBf36CgoF9gYOBe4GFgHmBhn15gYd6eoGHd3yBh3Z/gYZ2goGFd4OAg3p/goN8fYKDf3uCg4F6gYSBeYGGf3mBh3p6gYh1fYGJcYCBiG+DgYdvhYCGcYaAhXp+goV8e4KEfniBhIB3gYV/d4GGfHqBiHZ9gYlwgYGJbISBiGqGgIdqiICFbIiAh3t+god8eYKGfnaBhn52gYZ8eIGHeHuAiHKAgIlshICJZ4iAiGaKgIZmioCEaImAiHt9goh8eYKHfHeBh3x3gYd5eYGIdH6AiW6CgIpoh4CKZYqAiGSLgIZli4CDZ4mAiHx+goh8e4KIe3mCh3l5gYh1fIGJcICAimuEgItniICKZYqAiGSLgIVlioCCaIiAiHx/god7fYKHenyCiHd9gYhzf4GJb4KBimqGgIpniICJZomAh2aJgIRniICAaYaAhXt/g4Z7f4KGeX+Ch3aAgohygoGJb4SBiWuGgYlph4GHaIeAhWiHgIJqhYB/bIOAgnuAg4N6gIKDeYCChHaBgoVzg4KGcISBhm2FgYZshYGEa4WBgmuDgH9tgoB9b4GAfnuAg397gYN/eYGCgHeCgoF0g4KCcoOBgnCDgYFvg4GAboGBfm+AgHxwf4B7cn6AgICAg4CAgYOAgIGDgICBgoGAgIKBgH+CgoB+goKAfoKCgH+Cgn9/goJ/gIKCf4GCgH2Bg4F+goOBf4KCgYCBgoKBf4KDgX2ChYB8goZ+fIKGfX2Ch3x/goZ8gYGGfIKBgnqAg4J8gYOCfoCCg4F/goSCfYKFgXuCh397goh8e4KJeX2CiXeAgYl2goGId4SBhHh/g4R6foOEfn2ChIF7goWDeoKGgXqCiH57gYl5fYGKdH+BinGCgYpwhYGJcIaBh3h+g4Z6e4OGfniChYF3goaCd4KHgHiBiHt7gYl1f4GKcIOBimyGgYlriIGIa4mAiXl9g4h7eIOHfnSChoFzgoaBdIGHfniBiHh9gYlxgoGKbIaBiWiJgYhni4CGaIqAinx9g4p9d4OIf3OCh4Bygod/dIGHe3iBiHV+gYluhIGJaYiAiGaLgIZljICEZouAin59g4p/d4OJf3OCiH9zgoh8dYKIeHqBiXKAgYlthYGIaImAh2aLgIVmi4CCZ4qAiYB9g4mAeYOIf3aDiH12goh6eIKIdnyBiHGBgYhshoGHaYiBhWiKgINoiYCAaYiAhoF+g4aBe4OGf3mDhn15goZ6e4KHdX+Ch3GCgYduhYGFa4eBg2qHgIFqhoB+a4WAg4J/g4OBfYODgHyDg318goR6foKEdoCChHOCgYRwg4GCboSBgG6EgH5ug4B8b4KAfoJ/g3+BfoN/gH6DgH1+g4B7f4KBeH+CgHWAgYBzgYF/cYCBfXGAgXtxf4B5cn6AgH+BhICAgYSAgIKDgYCCg4GAgYOBgICCgoCAgoKAf4KDgH+Cg4CAgoN/gIKDf4GCgX2BhIF9g4SCf4SDgoCEg4OBgoOEgYCChYF/goaAfoKHfn6CiH1/goh9gYKIfIKCg3mBhIN7goODfYODg4CCg4SCgYOFg3+Ch4J9gol/fYKKfH6Ci3qAgot4goKLeIOBhXaAg4V5gIOFfX+DhIF+g4WEfYOGhXyCiIJ8gop+fYKLeYCCjHWCgoxzhIGMcoaBiHV/g4d4fIOGfXqDhYJ4g4WFd4KGhXiCiIJ7gol8foKLdoKCi3GFgYtuiIGKbYmBind9g4l6eIOIfnSDh4Nyg4aGcoKGhXWCh4B6goh6f4GJc4SBiW6IgYlrioGIaouBjHp8g4t9dYOJgXCDh4Rug4aFb4KGg3OCh355god3gIGIcYaBh2yKgYZpi4GFaIyAjH98hIuAdIOKg26DiIRsg4eEboKGgXOChnx6gYd2gIGHcIaBhmyKgYRqi4GCaYuAi4N8hIqEdYOJhXCDh4Vug4aDcIKGf3WChnp7goZ1gYGFcIWBhG2IgYJriYB/a4mAiIZ9hIiGd4OHhnODhoVxg4WCc4KFf3eChXp8goR2gIGDcoSBgW+GgX9uh4B9boaAhIh9hISIeYODh3aDg4V1g4OCdoKDfnmCgnt8goF3f4GAdIGBfnKDgXxxg4B6cYKAgIl+g4CIe4N/h3mDf4V4g3+CeIJ/f3qCf3x7gn55fYF9d36Be3V/gXl0f4B4dH+AgX+BhYF/goWBgIOFgYCDhIGAg4SBgIKDgoCBg4KAgIODgICDg4CAg4OAgIOEgIGDgnyChYJ9hIWCfoaEgoCHhIOBhoSEgoSDhYKCg4aBgIOIgICDiX+Ag4l+gYOKfYKDhHiChYR5hISDfIaEg4CGhISDhYSFhIODh4SBg4mCgIOKgICDjH2Bg417goKNeoOCh3SBhYZ3goSFe4OEhICChISFgYSFh4CDh4d/g4mEf4OLf4CDjXuCg454hIKOdoWCiXN/hIh2foSHe32EhYJ7hIWHeoSFinqDhol7g4iEfoOKfoGCi3mEgox1h4KMcoiCjHR+hIp3eYSIfXaEhoRzhIWJc4SFi3SDhYl4g4eEfYKIfYKCiXeGgolyiYKJb4qCjXh8hIx7dYSKgW+Eh4dshIWLbIOEjHCDhIl1g4WDfIKGfIKChnaHgoZxioKFbouBjn17hI2AcoSKhGuEiIlohIWLaYOEi22DhId0goSBe4KEe4KChHWHgoNxioGCb4uBjYR7hIyFcYSKiGuEh4tnhIWLaIOEim2Dg4ZzgoOAe4KCe4GCgXaGgYByiIF+cImBiol7hImKc4SIi2yEhoxphISLaoODiW6DgoV0goGAeoKAfICCf3iEgX11hoF7c4aAh4x8hIaMdYSFjG+Eg4xthIKLboOBiHCDgIR1gn+AeYJ+fX6BfHmAgXp3goF5dYOAgo19hIKNd4SBjXOEgIxxg3+KcYN+h3KDfYR1gnyBeIJ7fnuBeXt9gXh6foB2eH+AgX+Bh4F/goeBgISGgYCEhoGAhIWBgISEgoCDhIKAgoSDgIGEg4CBhISAgISEgICEg3yChoN8hoaCfomGgn+KhoOBioWDgomFhYOGhIaChISIgoKEiYCChIp/gYSLf4KEhXeChoV4hoaEe4mGg3+LhoOCi4WEhYmFhoaGhIiGhISKhIOEjIGChI1/g4SOfYOEh3KChoZ1hYaFeYeGhH+HhoOFh4WEiYWFhYuDhIiJgoSKhoKEjIKDhI5+hISPe4WEim+AhohzgYaHeYGGhYGAhoOIf4WDjX6FhI5+hIaMf4SIiIGEi4KEhIx9hoONeoeDjHB/hot0fIaIe3mGhYN3hoOLdoWCkHeFg5F5hISOfISGiICEiIKEg4l9h4OJeImDjnN9hox3d4aJfnKGhoduhoSObYWCkm+FgpJzhIKOeYSDiH+DhIKEg4V8iIOFeIqDj3p7ho19c4aKg2yGh4tnhYSQZ4WCk2qEgZJwhIGOd4OBiH6DgYKEg4F8iIKBeIqCj4F6ho2EcIaKiWiFh45khYSSZIWBk2eEgJFuhH+NdYN/iH2Df4KDgn59hoJ9eoiCjYd6houJcIWJjWiFhpBkhYOSZIWBkmeEf5BthH6MdIN9h3uCfIKBgnt+hIF6e4aBiox7hYiOcYWGj2qFhJFmhYKSZoSAkWmEfo5ug3yLdIN7h3qCeoN+gXiAgYF3fYOAho98hYWPc4WDkG2FgZFqhYCQaYR+j2uDfI1vg3uKc4J5h3iCd4R7gXaBfoB0f3+AgX+BiYF/g4mBgIWJgYCGiIGAhoeBgIaHgoGFhoKBhIaDgYKFg4CBhYSAgYaEgICGhHyCiYN8h4mDfYuJgn+OiIKBjoeDgo2HhIOLhoWEiIaHg4aGiIKEhoqCgoaLgYKGhnaDiYV3iYmEeo2Ig32QiIOCkYeDhY+HhIiNhoaIiYaJiIeGi4aFho2EhIaPgoOGiHCDiYdyiIiFd4yIg32OiIKEjoiCioyHhI2Kh4aOh4aIjIaGi4mFho2GhYaPg4WGimyCiIhwhYiGdoaIhH6HiIKHhoiBjoWHgpOEh4STg4aGkYOGiYyEhouIhYWNhIaFjGuAiIpvgIiHd3+IhIF+iIKLfYiAk3yHgJd8hoGXfoaDlIGGho+DhYiJhoWJhYeFjm5+iIxyeoiJeneIhYV0iIKPc4h/lnOHf5p1hn+ZeYaAlX6FgpCChYOKhoWEhYiEj3R8iI14dYiKgG+IholriIKSaod/mWuHfptwhn2adYV+lXyFf5CBhH+KhoSAhoiEkHt7iI5/coiKhmqIho5miIKVZId/mWeHfZtshnyZc4V8lXqEfJCAhHyLhYN8hoeDj4N6iI2GcIiKi2iIhpFjiIKWYod/mWWGfZpqhXuXcYR6lHiEeo9/g3mLg4J4h4WCjYl6iIuLcIiIj2iIhZNjh4GWY4d+mGWGfJdqhXqVcYR5kneDeI59gneLgYF2h4OBiox7iIiOcYiGkGqIg5Nmh4CVZYZ+lWeFe5VrhHmTcIN3kHaCdo17gnWKfoFzh4CAgX+BjoF/hI2Bf4aNgYCHjIGAiIuBgIiKgYGHiYKBhYmCgYSJg4GCiYOBgYmEgYCJhHuDjYN8iY2DfY6Ngn6RjIKAk4uCgpOKg4SQioSFjYmGhYmJh4WGiYmEhImKg4KKhnWEjYV2i42EeZGMg3yWjIKBl4uChZaKg4mTioWLj4mHi4uJiYqIiYyJhYmNh4OKh2+EjYZxi4yEdZGMg3uVjIGClouBiZSLgo+RioSSjYmGkoqJiZGHiYyOhYmOjISJiWmDjYhsiYyFco2Mg3uPjICFj4t/jo6LgJWLioGZiYmEmYeJh5eGiYmThYmMkIWJi2eCjYlrhY2GcoeMg32HjICIhot+k4WLfpqDin+eg4mBnoOIg5uEiIaXhYiIk4aIjWiAjYtsgI2IdX+MhIB+jICNfIt9l3uLfJ58inyhfYl+oX+IgJ6Ch4KZhYeDlYaHj2x+jYxxe42JeniNhIV1jICRc4t9mnOKe6B1iXujeIh7on2HfJ6Bhn6ahIZ/loaGkHN9jY13do2Kf3GNhYptjIGUbIt9nG2Ke6FwiXmidYd5oXuGep6AhXqahIV7loaEkHp8jY5+dI2KhW2Nho5pjIGWaIt9nGqKe6BuiHmhc4d4n3mGeJx/hHiZg4N4lYWDj4F7jY2Eco2KiWyNhpBnjIGWZ4t+m2mJe51tiHmec4Z3nHmFdpp+g3aXgoJ1lISBjYZ7jouIc42JjGyNhZFojIGVZ4p+mGqJe5puh3iac4V3mHiEdZZ9gnSUgYFzkoOAgICAf4CAgH+AgIB+gIB/foCAf36AgH1+gIB8foCAe36AgHt/f4B8f3+AfYB+gH6Af4KAf3+CgH+Agn9/gIJ+foCCfH6Bgnl+gYJ2foGAdH6Af3V+f353f35/eoB8f3uAf4WBgH+GgX9/hoB/gIV+f4CEfH+BhHh+goJ0foJ/cn6CfHN+gHx1f358eH98fnqAfomBf36JgX9/iYF/gIeAfoCFfn2ChHt9g4F2fYR8dH2DeXN+gXh1f356d398fHmAfouBf3+Lgn9/ioN+gIiDfoGFgXyCg318hX95fIZ5d32GdXV9g3R2foB3d399e3iAgIuBfoCLhH6AioV+gYiGfYGEg3uEgH56h3t8e4l1enyJcXh9hnJ3foJ1d39+eneAgYmCfoGJhX2BiYd8gYeHfIGDhHqFfX55i3Z9e41wfXyMbnp9iXB4foR0dn9/eXaAgoSCfYKEhHyChId8goOIeoJ/hXmHeX53jnF/epFtfnyPbHt9im94foRzdX9/eHWAhH2BfIV9g3yGfYZ7hnuHeoZ4hneLcYF4kW2Be5Jrf3yObHt9iW93foRzdH9/eHSAhnmAfId5gnyJeYR7i3eGeoxzh3qPbYV6kGuDfI9qf32Ma3p+h292f4JzdH9/eHOAhXWAfIZ1gnyIdIN8inKFfIxwhnyNbIV8jWqBfYtqfX6IbHl/hHB1f4B0c4B+eHOAg3KBfYRygn2FcYN9h3CEfYhuhH2IbIJ+h2t/foZse3+Dbnd/gXF0f391c4B9eXOAf4GAfn+Bf35/gX5+f4F9foCBe36AgHp/gIB5f4CAeoCAgHuAf4B8gH+AfYF+gH6BfYV/fn6FfX5+hXp+f4V3foCEdH6BgnF/gYBvf4J+cH+BfXOAf312gH59eYB8fnuAfYp/f32KfH9+inh+f4l0foGGcX6Dg21+hH9sf4R7bX+DeHB/gXh0gH55d4B8e3qAfY5/f36NfH9/jHl+gIp2foKHc36EgXF+hntvfoZ2cH6Fc3J/g3N1gH91d4B8eHmAfo9/fn+Ofn6AjX1+gYp7fYSFeX2Gfnd9iHd1fYlxdH6IbnV/hW52f4Fyd4B9dnmAgI6AfoCNgX2BioF9g4aBfIWBf3yIeXx8i3J6fI1seX2Lanh+iGt4f4NveIB+dHiAgomBfYKIhH2DhoZ8hIKGfId7hHyKdIB8jm19fJBofH2PZ3p+i2l4f4Vud4B/c3eAhIKCfYWBhnyFf4h8h3uJe4l1h3uNboJ7kmh/fJNlfX2RZXt+jGh4f4Ztdn+Ac3aAh3uCfId6hXyIeIh8inSKe4xuiHuQaYR7k2WBfJRjfn2QZXt+i2h4f4VtdX9/c3SAiHSBfIl0hHyKcod8jG+IfI9qh3yRZoV8kmOBfZFjfn2NZXp+iGl3f4NudH9+c3OAhnCBfYhwg32JboV9i2yGfI1phn2OZoR9jmSBfYxkfX6JZ3l/hWp1f4Bvc4B9dHOAg26BfoRugn6FbIR+h2qEfohohH6JZoJ+iGZ/foZne3+EaXd/gWx0gH5xc4B8dXOAfoF/gH6BfoB/gX2Af4F7gH+AeoCAgHmAgIB4gYB/eYGAf3qBgH98gn9/foF/gH+BfIR+gH2Ee4B9hHeAf4RzgICCb4CBgW2Agn5tgYJ8b4GCe3KBgHt2gX98eoF9fXyBfIh9gH2IeIB+iHOAgIdugIKEaoCEgGiAhXtogIV3a4CEdXCBgnV0gX93eIF9eXuBfot9gH+Ld4CAinGAgodtf4WDa3+HfGp/iHZrgIlwboCHbnKAhG52gIFxeYB9dHuAgI19gIGMeH+CiXR/hIVxf4d/cH6Jd3B+i29xf4xpc3+KZ3aAh2h4gIJseoB+cXuAgot/f4OJfH+Ehnp+hoB4fol5eH6McHh+j2l4fo9keX+OYnl/imR6gIRpeoB/bnqAhIaAfoWEgH6GgIB+iHqAfYtyf32Pan59kmR9fpNgfH6RX3x/jGJ7gIZneoCAbXmAh36Bfoh8g36JeYV9i3OFfY5shH2SZYJ9lWCAfZVdfn6SXnx/jWJ6f4ZneYCAbXiAiXeCfop1hX6Lcod9jW2IfZBnhn2UYYR9ll6BfZVdfn6SXnx/jGJ5f4Vnd4B/bXaAiXGBfopvhH6MbYd9jmmHfZFkh32TYIR9lF2BfpJdfn6OYHt/iWN4f4NodYB+bnSAh22Bfohsg36KaoV+jGeGfo5jhX6PYIN+j1+Afo1ffH+JYnl/hWZ2gIBqdIB8b3OAgmuBf4Nrgn+FaYR/h2eEf4hkg3+JY4F/iGJ+f4Zje3+EZXeAgGh0gH1tcoB6cXKAfoB/gn6AfoJ+gH2Cf4B7goCAeoKAgHmCgIB5g4F/eYOBf3uDgH99g4B/foJ/f3+CfIJ+g32CeoN+gnaCf4JygoGBb4KCf22Cg31tgoN8b4KDe3OCgnp3goB7e4J/fH6BfYR9g36Fd4OAhXGCgoRsgoSBaIKGfWaCh3logod1bIKGc3GChHN2goF0eoF/dn2BgId8g4GHdYKChm6ChYRpgod/Z4GJeWeBi3JqgYttboGJanOBhmt3gYNte4F/cH2Bg4h8goSHdYKFhW+BiIFsgYp7a4GMc2yAjmtvgY5lc4GMY3eBiWR6gYRnfYF/bH6Bhod9gYeFd4GIgnSBinxygI10coCPa3SAkWR2gJFeeYCPXXuAi199gYZjfYGAaH6AiYJ+gYmAfICLfHqAjXV5f5BteX+SZXp/lV58f5VafYCSWn6AjVx+gIdhfYCAZ3yAi3yAgIt6gICNdYB/j2+Af5JngH+VYH9/l1p/f5dYf3+TWX6Ajlx9gIdhfICAZ3uAjHWBgIxzgoCOb4N/kGmEf5Njg3+WXYJ/l1mBf5ZYf3+SWn2AjF17gIZieYB/aHiAi3CBgIxug4CNa4SAkGaFf5JhhH+UXYN/lVqAf5Nafn+PXHuAiV95gINkd4B9aXaAh2yBgIhrg4CKaISAjGWEgI5hg4CPXoKAj1x/gI1dfICJX3mAhGJ2gH9mdYB7a3SAgmuBgYNqgoGEaIOAhmaDgIhjgoCIYYCAiGB9gIZheoCDY3eAf2Z0gHxqcoB4bnKAfoCAhX6Af4V/gH2Ff4B8hICAe4SBgHqEgYB6hIF/eoSBf3yEgX9+hIB/f4OAf4CDfYB+hX6Ae4V/gXeFgIF0hIKAcYSDf2+EhH1vhIV7cYSFenWEhHp5g4J6fYOAe4CCf4B9hYCBd4WCgnKFg4JthIaAaYSIfWiEiXhqhIl1boOIcnODh3J4g4RzfIKBdX+Cg4F8hYSCdIWFgm6Eh4FphIp+Z4SMeGeDjXJqg41tb4OManWDiWl6goVrfYKCbYCBiIJ7hIiCc4SJgm2Ei39pg416aIOPcmqDkGtvgpBkdIKOYXmCi2F9goZkf4KCaIGBi4J8hIyBdISMf2+DjnpsgpB0bYKSa3CCk2N0gpNdeYKRW32CjVx/gYdfgYGBZIGBjoB9g45+d4OPenOCkXVygpNtc4GVZXaBll15gZZZfYGTV3+BjlmAgYhdgIGBYoCBj3x+g5B5e4KRdXmCkm94gZVneYGXYHuBmFp9gZdXf4GTVoCBjlmAgYddf4GAYn6Aj3Z/go90foKRcH6Ck2p9gZVjfoGXXX6BmFl/gZZXf4GSWH6BjFp9gYVffIB/Y3uAjXKAgo1wgIKPbICCkWeAgZNigIGUXX+BlFp/gZJZfYGOWnyBiF16gIJheYB8ZniAiG+AgolugYKKa4GCjGeBgo5jgIGPX3+Bjl19gYxce4GIXnmBg2F3gH5kdYB5aHWAgW+AgoJtgYKDa4GChWiAgodlf4GHY32Bh2F7gYVheIGBYnaBfmVzgHpocoB2bHKAf4CAh3+Af4eAgH6HgIB9hoGAfIaBgHuGgoB7hoJ/fIaCf32Fgn9/hYF/gISBf4GEf35/h4B/fYeBf3qHgoB3hoOAdIaFf3OGhn1zhYZ8dYWGe3iFhnp8hIR6f4SDe4GDgn1+h4N+eYeEf3WHhYBxhod/boaJfWyGinpuhYt2cYWLc3aEiXJ6hIdzf4OEdIGDh318h4d+doeIf3CGioBrhox+aYaNemqFj3RthY9vcYSOa3eEjGp8g4hqgIOFbIKCjH17h4x+c4aNf2yGjn5ohY97aIWRdWqEkm5vhJJndYSQY3qDjWJ/g4ljgoKEZoSCkH17hpB+coaQfWyFkXtphZJ2aYSUb22ElGdyg5RheYOSXX6DjlyCgolehIKDYYSBk317hpN8c4WTem6FlHZshJVwbYSWaXGDl2J2g5ZcfIOTWYCCjlmDgohchIKCX4SBlHx8hZR6doWUd3KElXJwhJZrcoOXZHWDmF55gpZafYKTWICCjVmCgodcgoGAYIGBk3l+hZN3eYSUdHaElW51g5ZodoOXYniDl117gpVafYKRWX6Ci1t/gYRef4F+YX6Bj3Z/hI91fISQcXqEkmx5g5NneYOUYnqCk157gpFcfIKNXHyBh157gYFhe4F7ZHqAiXV/hIpzfYSLcHyEjGx7g41oe4OOZHqCjWF6gotgeYKHYHiBgmJ3gXxldoF3aHaAgXR/hIJzfoSDcX2EhG18g4Zqe4OGZ3mChWV4goNkdoKAZXSBfGZzgXhpcoB0bHKAgH+AioCAgIqAgICJgYB/iYGAfoiCgH6IgoB9h4N/foeDf3+Hg3+AhoJ/gYaCf4KFgX2AioJ9f4mCfn2Jg398iYSAeoiGf3iIh354h4h9eYeIfHuGiHt+hod7gYWFe4OEhXp/ioV7fImGfXmJh392iIl/dIiKfnOHjHxzh414doaMdnqGjHR+hYp0gYWIdISEinh9iYt6eImLfHSJjH5wiI1/boiOfG+HkHhxh5BzdYaQb3qGjmx/hYtsg4SIbYWDkHd8iZB5dImQfG6IkH1riJF9aoeSeWyHknRxhpJtdoWRaHyFj2WChItlhYSHZoeDlXh7iJR6coiUe2uIlHxnh5R6aIeUdWyGlG9yhZRoeIWSY3+EjmCEhIpgh4OFYoiCmHp7iJd6cYiXemqHlnpnh5Z2aIaWcWyFlmpzhZVkeoSSX4CEjV2Eg4hehoOCYIeCmXt7h5h6coeYeWuHl3dphpdzaoWXbW6Flmd0hJRieoSRXoCDjF2Dg4ZehYKAYIWCl3t8h5d6dIeWeG+GlnVshpZwbYWWa3GFlWV1hJJheoOOX36DiV+AgoNggYJ9Y4GBknt9h5J6d4aSd3KGknRwhZNvcYWSanOEkWZ2hI9jeIOKYnuDhWJ8gn9kfYF5Zn2Bi3t+hot6eYaMd3aGjHR0hY1wc4WMbHSEi2h1g4hmdoOEZXeCf2Z3gnpod4F1aniAgnt+hoN6e4aDeHiFhHV2hYVxdISEbnOEg2xzg4Fqc4N9anKCeWpygXVscoFxbnOAgX+AjYF/gY2BgIGMgYCBi4KAgYuCgICKg4CAioOAgImDgIGIg3+BiIN/goeDf4OHg3yBjYR8gYyEfoKMhH+Bi4WAgIuHgH+KiH9+iYl+f4mJfYCIiXyCiIl8hIeIfIaGiHeAjIh4gIyIe3+MiX5+i4p/fIuLgHuKjH57iY18fYmOeX+IjneCh412hYeLdoeGjnN/jI11fIyNeXmLjX13i45/doqPf3aKkH14iZB5e4iQdX+IkHKDh45whoaMcIiFlHJ9jJN0eIySeHOLkX1wi5F/cIqSf3GJknt1iZJ2eoiRcICHkGyFho1qiIaKaoqFmXJ8i5h1c4uXeW2LlX1qipR+aomUfW2Jk3hziJNyeoeRbYCHjmiGhotmiYWHZouEnHV6i5t3cIqZemmKmHxlipZ9ZomVemqIlHVxh5JveYeQaoCGjGaGhYhliYSDZYqEnXh6ipx6b4qae2eKmXxjiZd7ZIiVeGmIlHNwh5JueIaOaX+FimaEhYRlh4R/ZYiDm3x6ipp8cImZfWiJl3xliZZ6ZYiUdmmHknJwho9td4aLan2FhmiBhIFng4N7aISCln97iZV+comUfmuJk3xoiJJ5aIeQdmuHjnJwhotudYWHbHmEgmp9g3xqf4J3a4CBjoF8iY6AdIiNf2+IjXxriIx6a4eLdmyGiXNvhYZwcoSBb3WEfW53g3dueYJyb3qBhYJ9iIWBdoiFf3GIhX1uh4R7bYaDeG2GgXVuhX5zb4R7cnGDd3FygnJyc4FucnWAgn+BkYJ/gpGCf4OQgoCEj4KAhI+CgISOg4CDjYOAg4yEgIOLhICDi4SAg4qEgISJhXuCkYV7hJCFfYeQhX6Ij4aAiI6HgIeOiICGjYmAhoyKf4aLin6Hiot9iIqKfYiJinWBkIp2hJCKeYaQinyGj4p/ho6LgYaOjIGFjY2AhoyOfYeLj3uIio96iomOeYqJkG+AkJBygZCPdoGPjnuBj46AgY6OgoGNj4KCjZCAhIyQfIaLkHmJipB2i4mOdYyIlmx/kJVvfI+UdXqPknx5j5GBeY6QhHqNkIN9jJF/gYuQe4WKkHaJiY5zjImMco2InGx9j5pwd4+YdnKPln1wjpOCcI2ShHKNkYN3jJB/fouPeYSKjXSJiYtxjYiIb46Hn297j55zco+beGuOmH5ojpWDaI2ThGyMkYJzi499e4qNeIKJinSIiIdwjIeDb42GoXV6jp93b46cfGeOmYBijZaDY4yThGeMkIFvio59eImLeICIh3SGh4NxioZ+cIuFn3t6jp19bo6bgGWNmIJgjZSEYYyRg2WLj4Btiot8dYmIeH2Hg3WChn5zhoV5coiEmYB6jZiBbo2Wg2aNlIRhjJGEYYuOg2WKi4BriYh9coiDenmGf3d+hXl2gYR0dYOCkoR6jJGFcIyPhWmMjYVki4uFY4qJg2aJhoBqiIJ+cId+e3WFeXp5hHR4fIJweH6BiId7jIiHc4uHh2yLhoZnioSFZomCg2eIf4Fph3x/bYZ4fXCEdHx0g297doFre3iAgn+Bl4J/g5eCf4WWgoCHlYKAh5SCgIeTg4CHkoOAhpGEgIaQhICGj4SAhY6EgIWOh3qDl4d7iJaGfIyWhn6PlYZ/kZSHgZGTiIKQkomCj5GKgY6Qi4CNj4yAjI6Mf4uOjHODlox0iZaLd46WinuRlYp/k5SKgpOTi4SSko2EkZGOg5CQj4GQj5CAkI6Qf4+NkmyClpFuh5aPc4uVjnqNlY2AjpSNhY+TjYePko6Hj5GPhZCQkIKRj5B/kY6QfpGNmGeBlZdrg5WUcoSVknqFlJCChpSOiIeTjoqIko6Ki5CPh46PjoOQjo6Ako2NfZKMnWZ/lZtrfZWYcnuVlXx6lJKFe5OPi32Sjo2BkY2MhpCMiIuPi4SPjYqAkYyIfpKLoWl9lZ9ud5WbdnKUl39wlJOIcJOQjXSSjY95kYuNgI+KiYeOiIWNjIWBkIuCfpGKonB7lKB0cpSce2uUmINnk5SLaJKQj2yRjJBzkImOe46HioONhIaKi4CCjol9gJCIoXh6lJ97b5SbgWeTl4hik5KNY5KOkGeQipBuj4eOd42Di4CLf4eGiXuEi4h3goyGnIB6k5uCbpOXhmWTlItgko+PYZGLkGWPh5BsjYOOdIx/i3yKe4iCiHeGhoZyhIiElYZ6k5SIb5KRi2aSjo1hkYqPYY+HkGSOg49qjH+OcYp7i3eIdol9hnKHgYRuhoOCjIp6kouLcJGKjWiRh45kj4SPY46Bj2WMfY5pinqNboh2i3OGcYl4hG2Ie4Jph36Agn+CoYJ/haCCf4iggoCKnoKAi52CgIybg4CLmoOBi5mEgYmXhIGIloSBh5aFgIaVh3qEoId6jKCGfJOfhn2YnoZ/m52GgZych4ObmoiEmZmJhJeYi4OUl4uDkpaMg4+VjXKFoIxzj5+LdpefiXuenol/oZ2JhKKcioehmouIn5mNiZyYjoialo+Hl5aQhpSVkmmFn5Fsjp+PcZaejXmcnouAn52Lh6Cbi4yfmoyOnpmNjpyXjo2blo+LmZWQipaUmGOEn5Zni5+Tb5GekHmVno2Dl52LjJibi5KZmouUmZiMlJmXjJKalY2QmZSNjpeTnGGCnppmhZ6XcIiek3uKnY+HjJyMkY6bipeQmYmak5iJmZWWiZeXlIiUmJOHkZeRoGSAnp5qf56adH6elYB/nZCMgJyMloOaiZyHmIeejJaGnZGUhJqVkoOXl5GClJePomt9np9weZ6benadloZ0nZCRdZuMmnmZiJ9/l4WghpWCn4yTgJyRkH6ZlY58l5WMoXR8np55dJ2agm+dlYxtnI+VbpqKnHKYhqB5loKhgZN/oIiRfJ2Ojnmbkox2mJOJnX57nZuCcp2XiWuckpFom42YaZmInm6XhKB1lH+hfZF8oISOeJ2Ki3WbjolxmY+Gl4Z7nJaJcZySjmqbjpRnmYmZaJeFnWyVgJ9yknyfeY94noCMdJyGiXCaioZtmYuDkIx7m4+OcpuMkWuZiJVomISZaJaAm2uTfJxwkHicd4x0m32JcJqChm2YhYNpl4eAgICAfoCAgH2AgIB9gIF/fYCBfnyAgXx8gIF6fICAeXyAgHl9f4B6fn6Ae35+gHx/f4OAfn+DgH6Ag39+gIN9fYCDeX2Bg3R8gYNwfIKBbXyBgG58f39xfXx/dH57f3d/foiBgH6JgX9/iH9+gId9foGGeX2ChnN9g4RsfISAaXyDfGp8gHxtfX19cX55fnR/fY+Bf32Pg39+jYJ+gIuBfYGHfXyDh3Z7hYNve4Z9anuFeGl8gndsfX56b356fXJ/fZKCf36RhX5/kIZ+gYyGfYGHgnuEhXp6h4B0eol4bnqJc2x7hnNsfYF3bn57fHB/f5KDfn+Sh36AkIp9go2KfIKGhXmFgXx4i3p3eY5yc3qNbW97iW9tfYN0bX59em9/gJCDfoGQiH2Cj4x8goyMe4KFh3iIfXx3kHR5eJNsd3qSaXN7jWxvfYZybX5/eW1/gomDfIKJiHyDiIt7g4aNeYOAiHaKd3x0lG18eJdnenqVZ3R8jmtvfYZxbH5/d2x/hX+Ce4d/hXuIf4l5iXyLeIh2iHSPbYB1l2h/eJhle3qUZnR8jWpufoVwa39/dmt/iHiBe4p5g3uMeIV6jnWIeZBviXiUaIV4lmWAepVkenuQZnN9iWpufoNwa39+dmuAiHOBe4lzgnuLcoR7jm+GepBrhnqSZ4R7kWR+fI9keH2KZ3J+hWttf4Bwa399dmuAhG+BfIZvgnyHbYN8iWuEfItpg3yLZoB8imV7fYhmdn6FaXF/gW1tf35ya4B7dmyAfoJ/fH+Cfnx/gXx8f4F6fH+BeHyAgXZ9gIB2foCAdn5/gHd/f4B5f36AeoB9gHyAfIl+fXyJen19iHV9f4dwfYCGa32Bg2d9goFlfoJ+Zn6BfWp+f31vf3x9c396fnaAepF9fnuReH19kHJ9f45sfYKKZn2EhWF9hn9efYZ6YH6EeGR+gHhqf315b395e3OAeph+fnyYeX5+lXR9gZFvfYSLanyHg2V8iXtifIp0Yn2IcGV+hHFpf351bX96eHGAfJx/fn2afX1/l3t8gpF4fIaJc3uKf257jXVqe45taHyMamh9h2tqfoFwbX97dm+AfpqBfX+Yg32BlIN8hI2Be4iDfXqNeXd6kW5ye5NnbnuRZGx9jGdsfoRtbH99dG6AgZSDfIKSh3yEjop7hoaKeop8hXqQcX15lWh3ephhc3uWYHB8j2RtfodrbH9/cm2AhYqDe4aIinuIhI56in2OeY10iXmTaYF5mWF6epxddnuYXnJ8kWJufohpa39/cWt/iX6De4p9iXqMeY16jnOOeZJqinmXYoN5m119epxbd3uXXXJ9j2JtfoZpan9/cGqAi3SCe4xzhnqPcIp6kWuLepVkiXqYXoN6mlt9e5hbd3yTXXF9i2JtfoRpan99cGqAim2Be4tshHuNaoZ7kGaHe5NihnuUXYJ7lFt8fJFcdn2MX3B+hmRsf4BqaX97cGqAhWmBfIZog3yIZ4R8i2SEfIxhg3yNXn99jF16fYlfdH6FYm9/gWZrf31saoB5cmqAfYF/f32BfX9+gXp/foF3f3+BdX9/gHSAgIB0gYB/dYGAf3eBf395gX5/e4F9f32Beoh9f3qIdn98h29/foZof4CEY4CBgWCAgn5ggIJ8ZIGBe2mBf3tugX18c4F6fXeBepF7gHuQcYB9jmeAgItfgIOGWYCGgFaAh3pXgId1XICFc2OAgnRqgX12b4F5eHSBe5h7gH2WcICAk2d/g41ff4eFWn+Le1h/jXJaf4xsXn+KamOAhWtpgH9vboB6c3KBfpt8f4CYdH+Dk21+h4tnfouAZH2PdGJ9kmpifpJjZH+PYWd/iWRrgIJpboB7b3GAgZh+foOVen6Gjnd9ioR0fY54cXyTbG58l2JsfZdbbH6UW2x/jl9tf4ZlboB9bXCAhZCBfYaNgX2JhoF8jXuAfJJvfHuXY3h7m1p0fJxWcX2ZV29+kVtuf4hjbYB/a26AiYWCfIqBhnyNe4l7kXGIe5ZmhHubXH97n1V5fJ9TdH2bVXF+klpuf4libH9/amyAjXiDfI51iHyRcIt7lGiLe5lfh3udV4F7oFJ7fJ9Sdn2ZVHF+kVptf4dia39/aWuAjm6CfI9shnySZ4l7lWGKe5lbh3ucVYF8nVJ7fJpSdX2VVnB+jFtsf4Rian99aWmAi2eCfI1lhHyPYoZ8kl6GfJVZhHyWVYB9llR6fZNUdH6NWG9+hl1rf4BkaIB6a2mAhWSBfYZjg32IYIN9i12DfY1agX2NWH1+jFd4folYcn+FXG1/gGFpf3tnaIB3bWiAfIF/g32BfIN9gXmDfoF3g3+AdYOAgHSEgH90hIB/dYSAf3iEf396hH9/fIN+f36DeYV8hHqFdIR8hW2DfoRmg4CCYYOCf1+Dg3xghIN6ZIOCeWqDgHlwg356dYN7e3mCe4t6hHyLboR/imOEgodbg4WCVYOIfFSDinZWg4lyXIOHcGSDg3Brg39ycoJ7dXaCf5F5hICQa4SDjWCDh4dYg4t/VIKOdlOCkG1Xgo9nXYKMZWSCh2ZrgoFqcYJ7b3WBg5R6g4WSboOIjGSCjIRegZB4W4GUbVyBlmJfgZVcY4GRW2mBi11ugYRjcYF8aXSBiJJ8gomPdIGMh22BkHxpgJVvZ4CZY2d/m1lpgJtTa4CXU22Bj1dwgYdecYF+ZXOBjIt+gI2He4CQfnh/lHN2f5lmdH6dWnJ/oFFxf59NcX+bT3CAk1RwgIlbcIF/Y3GBj4CAgJB7gX+Tc4F/l2mAfpxdfX6hU3p+o0x3fqJKdH+dTXGAlFNwgIlab4B/Ym+AkXSCf5NwhH+WaYZ+mWCFfp5Xgn6iT35+o0t5fqFKdX+bTXF/klNugIdbbIB+Y2yAkWqCf5JnhX6VYoZ+mFuGfpxUg36fTn5+n0t5fpxMdH+WUG9/jVVsgIRcaoB7ZGqAjGOBf45hg3+QXoR/k1mEfpZUgX6YUH1+l054f5NPcn+NU21/hlhqgH9faIB4ZmiAhWGBf4Zggn+IXYJ/i1qBf41Wfn+NVHp/jFN1f4lUcICEWGuAf11ogHljZoB1aWeAfYB/h32AfId+gHqHf4B4h4CAdoeAgHWHgX91h4F/d4eBf3mGgH98hn9/foV/f3+Ee4J8iHyCdYh+gm6HgIFoh4KAY4eEfmKHhXtjhoV5aIaEeG2GgnhzhYB5eYR9enyDfoV6iH+FboiChWSHhYNch4h/V4aLeVaGjHRZhotwYIWJbmeFhm5vhIFwdYR9c3qDhIp5iIWJa4eIh1+Hi4JXho97U4aSc1SFk2pYhZJlYIWPYmiEimNvhIRmdYN9a3mCiox5h4uKa4aOhmCGkn5ZhZV0V4SYaVmEmV9ehJhZZYSUV2yDjllxg4ZedoN+ZHmCj4t6hpGIb4WTgWaEl3dhhJtrYYOeX2ODn1Vng51Qa4OZT3CDkVJzgohYdoJ/X3iBlIV8hJWBdYSXeXCDm25sgp9ibIKiVm2Co01ugqJJcYKcSnKClE50golVdYF/XXaBlnx+g5d4e4OacHiCnmV3gqJZdYGlT3SBpkh0gaRGc4GdSHOBlE5ygYlVcoF/XHOBl3KAgphuf4KbZ3+Cnl19gaJUe4GlTHmBpUd2gaJGdIGbSXKBkk9wgYdWb4F9XW+AlGmBgpVmgYKYYIGBm1mAgZ9SfYGhTHqAoEl2gJxJcoGVTG+BjFJtgYNYa4B6X2yAjmSAgo9hgYKRXYGBlFiAgZdSfYGYTnmBl010gZNNcIGNUWyBhVZpgH1caIB2YmiAhGKAgoVggIKIXYCCilp+gYxWe4GNU3eBi1JygYhTbYGDVmmBfVtmgHdgZYByZmaAfoB/jH6AfYt/gHuLgIB6i4CAeIqBgHeKgn94ioJ/eYmCf3uIgX9+iIB/gIeAf4GFfn99jH+Ad4yAgHGLgoBsi4R/aYqGfWeKh3tpiYd5bYmGeHKIhHh4h4J5fYaAeoCFgoB7jIOAcYuGgWiLiIBhiot9XYqNeVyJjnRgiY5wZoiMbm2HiW50hoVveoWAcX6EioJ5i4uCbIuNgWGLkH5aipN5V4mVcliJlmtdiJVlZYeSYm2GjWJ0hodleoWBaH6EkYN4i5KCaoqUgF+Kl3tZiZlzV4icalqHnGFgh5paaIaWV3CGkFh2hYhce4SBYH6DmIN5iZmBbImafGKInXVdiJ9rXYehYGCGoVdmhp9RbYWaT3OFklF4hIpVe4OAW32DnH96iJ18cIifdmiHoW1lhqNiZYalWGeFpU9shaNKcYSdSnWElE14g4pSeoOAWXuCnnl8h592dYehb3CGo2VthaZbbIWnUW6Ep0pwhKRHc4SdSHWDlEx2g4lSd4J+WXeCnXJ+hp5veYagaHaFol90haVWcoSmTnKEpklyg6JIcoOaSXKDkU5ygoZUcoJ7WnOBmGx/hZlofIWbY3qFnlx4hKBUdoShTnSDoEtyg5xKcIOUTW+Ci1FugoFXboF3XW6BkGd/hZFlfYWTYHyElVt5hJdWdoSYUXODlk9wg5JPbYKLUmuCg1ZpgXtbaYFzYWmAhGZ/hYVkfYWHYXuEil15hItZdYOLVnGDilVtg4ZVaoKBWGaCelxkgXRgZIFuZWWAf3+AkICAf5CAgH2PgYB8joGAe46CgHuNgn97jYN/fIyCf36Lgn+AioJ/gomBf4OHgX1+kIJ+eo+DfnaPhH9zjoZ+cI6IfW+NiXtxjIl6dIuIeXmKh3h+iYV5goiDeoSHh3t8kIh8dY+JfW6Pi31pjo18Zo2PeWaNkHVpjJBybouPb3WKjG97iYhvgIeEcYSGkHp6j5B7cI+SfGeOk3thjpV5X42XdGCMmG5li5dobIqUZXSJkGR7iIplgIeEaISGmHp5j5l6bI6aemKOm3hdjZ10XIyebV+LnmVlipxfbYmYW3WIklp8h4tcgYaEYISFoHp5jaB5a42heGGMoXRcjKNuXIujZWGKo11oiaBXcIibU3iIk1N+hotWgYWCWoOEpXl5jKV3bYyldGOLpm9fiqdnYIqnXmSJplZriKJRcoecTniHlFB9hopTgIWAWIGDpnZ6i6Z0cIuncGiKqGlkiahhZImoWWiIp1Jth6NOcoecTXeGkk96hYhTfIR9WH2DpHN8iqRwc4qla22JpmVqiaddaYinVmuHpVFuh6BOcYaYTnSFj1F2hIRWd4N5W3iCnW99iZ5td4mfaHKJoGJuiKFcbYehVm2HnlJthplRboWSUm+EiFVwg35ZcYJ1XnKBk219iZNreYiVZ3SIlmJxh5ddb4eXWW2GlFZrhZBVa4SJV2qEgFpqg3heaoJvY2yBhm1+iIZreoiIaHaHiWRyh4pgb4aKXWuFiFtphYRbZoR+XWWDd2BkgnBjZIFqZ2aAgX+AlYF/gJWBf4CUgoB/k4KAf5KDgH+Rg39/kIN/gI+Df4GOg3+DjYN/hIyCf4WKhXt/lYV8fpSGfX2Uh357k4h+epKJfXqRinx7kIt7fY+KeoGOiXqEjIh6iIuGeomKjHZ+lIx4epSNeneTjnt0k5B8cpKRenORknh1kJJ1eY+Rcn+Nj3GEjIxxiIqIc4qJlXN8lJV0dZSWd3CTlnlskpd5a5GYd2yQmXNwj5hud46Wan2NkmiEi45piIqJaouIn3F7k59zcZOedWmSnndlkZ92ZJGfcmiPnm1ujpxndo2ZY36MlGGEi41hiYmHY4uIp3F5kqZybZKmdGSRpXRgkKRyYJCkbWWOomdsjZ9hdYyaXH6LlFuEioxciYiEXoqHrHJ5katybJGqcmKQqXFej6huXo+naGSOpWJsjKFcdYuaWX2KkliDiYlZh4eAXIiGrXN5kK1ybJCscWOPq25fjqpqX46oZGSNpV5ri6Bac4qZWHqJkFh/iIZagoZ8XYSFqnN6j6pybo+pcGaOqGxhjadnYY2lYmWMol1qip1acImVWXaIi1p6h4FdfYV3YH6EonR7jqJycY6ib2qNomtljaFnZIyfYmaLnF5pipZcbYiOXHGHhV5zhXthdoRyZHeClnR8jZdydI2XcG2Ml2xojJdoZouVZGaKkmJniYxgaYeFYWuGfWNshHRlboNsaHCBiHV8jIhzdYyJcW+Mim5ri4prZ4qIaGWJhmZkh4FlZIZ7ZmSFdGhlg2xqZ4FlbWmAgn+BnIJ/gpuCf4Obgn+DmoOAg5iDgIOXhICEloR/hJWEf4WThH+GkoR/h5CEf4ePiHqBm4h6g5uIfISaiX2FmYp+hZiKfoaXi36Hlox9iJSMfIuTjHuNkYt7j5CJfI+OkHOAm5B0gZqQd4GakHqBmZF8gpiSfIOXk3uFlZN5iJSSd4uSkXaPkY91kY+MdpKNmmx/mppvfZqZc3uZmXd6mZh6epiZen2WmXiAlZh1hZSWcoqSlHCPkJBvko+McJONpGl9mqNsd5micXOZoHVxmJ94cpeeeHWWnXZ7lJtygpOYbYmRlGuPkI9qko6KapOMrGh7matrcpmpcGuYp3Rol6V3aZajdm6VoHN2k51uf5KZaoeQk2eOj4xnko2FZ5OLsmt6mLBtbpiucWWXq3Rilqh1Y5WldGmUonFyk51se5GXaISPkGaLjYhmj4uAZ5CJs295l7JwbJevc2KWrHRelal0X5SmcmWToW9ukZxrd5CVaICOjWeHjIRni4p6aIyIsHN5lq50bJasdWKVqnVdlKd0XpOjcmOSnm9qkJhsc46QanuMiGmBin5qhIh1bIaGp3d5laZ3bZWld2SUo3Zfk6B1XpKdcmKQmHBoj5Jubo2KbXWLgW15iHhufYZub3+Em3t6lJp6b5OZemeTmHhikpZ2YJCTdGGPj3JljYlwaYuBcG6JeXFyhnBydYRoc3eCjH17kox9cZKLfGmRi3pkkIl4YY+HdmGNg3Vii350ZIl3dGeHcHRqhWl2bYJid3CAg3+BpoN/hKWDf4akg3+Ho4OAiKKEgImghICJnoSAip2FgIqbhYCKmYWAipeFgIqVinmDpYp6iKWKe42kin2Qo4p+k6GLf5SgjH+Vnox/lpyNf5ebjX6YmY1+l5eMfpaVk3CDpJNyiaSSdY6jkXmRopF8lKGSfpagkn+YnpN+mpyTfZuaknydmJF8nZaQfJyVnWiCpJxqhqObcImjmXaMoph7j6GXf5Kfl3+Vnpd+mJyWfJualHqemJJ5n5aPeZ2Up2KAo6ZmgKOjbYGioHWDop57haCcgImfm4COnZl/lJuXfJmZlHmdl5B4n5WMeJ6Tr2F+oq5meqKqbXiipnZ3oaN9eqCggX+enYGGnJl/jpqWfJWYkXmblox4nZOGd52RtWR8orNpdKKvcG+hq3htoKZ/b5+ignWdnYJ+m5mAiJmTfZGXjXqXlId5mpGAeZuPtmt6obRvb6GwdWigrHtln6eBZ56hg26cnIN3mpaBgpeQfouViXySkoF7lo95e5aMs3N5oLF2baCuemSfqX9gnqSDYpyfhWiamYRxmJODe5WLgYSSg3+Lj3t/j4xyf5GJq3t5n6l9bJ+mgGOeooNfnJ6FYJuZhmWZk4VtloyEdZOFg36QfYKEjXSCiIlsgomGn4J5nZ2Dbp2bhWWcmIZgm5WHX5mQh2OWi4dplISGcJB9hXaNdYV8im2FgIZlhYKDkIZ6nI+Hb5uOiGeajIhimImIYJaFiGKUgIdlkXuHao50hm+KbYZ0h2aGd4Nfh3qAg3+CtYN/hrSDf4qzg3+NsoOAj7CDgJCuhICQq4SAkKmFgJCnhYCPpYWAjqKFgI2gi3iFtIt5j7SKe5ezinyesYp+o7CKgKaui4Gnq4yCp6mNgqanjYKkpY6CoqKOgp+glG6Gs5NwkrOSdJ2ykXilsZB9q6+Qga6tkYSwq5GFsKmSha+nkoWupJKFq6KShaegnmSGspxokbKabpuymHajsJZ+qa+VhK2tlIivq5SJsamUibGmlImwo5KIrqGRiKqfp16EsqVijbKia5SxnnabsJuAoK+YiKStlo2oqpWPrKiUjq6lko2voo+MrqCNjKudr1yCsaxihrGobIqxo3iOsJ+Ek66bjZmsl5KfqZSUpaeRk6mkjpKsoIqRrZ2GkKqatGF/sbFnfrGtcX+wp36Br6GJhq2ckoyrl5eUqJOYnaWOmKShiZaonoSVqpp/lKiXtmp9sLNveLCueXWvqIR2rqKPeqycl4KplpuLppCclaOKm52fhJqjm36ZpZd4maSTs3V7sLB6dK+sgm+upoxurZ+UcqqZmnmnk56DpIyfjaCGnpabf52dl3icoJNxnJ+OrIF7rqqFca6li2usoJJpqpqZbKiUnXOkjqB9oYeghpyAoI+XeZ+Vk3GfmY5rnpmKoYt7rJ+Ncayckmqql5doqJKbaqWNnm+hh6B3nYChgJh5oIiTcqCOjmufkYlkn5KFlJF7qpKTcqmQlWunjJlopYibaaGDnW2efp5zmXifepRyn4GPa56GimWeiYVfnYuA";
const motionScale = [0.015974942594766617, 0.004627075511962175, 0.004111243411898613, 0.021922895684838295];
const motionGain = [
  1.00180574607989, 1.0110148638815286, 1.004599704818897, 1.0140877013107412, 1.0101721303695699, 1.0206905958304924,
  1.0108751209978624, 1.0213700414080233,
];
const wakeBytes =
  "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YM3l+2TQ5/1o0+r/Qdb/8ULV/PFF0/rySNH38kzP9PNRzvH1Vs3u9lvO7Phgz+v6ZNHr/GjU7P5r1u7/Tdj/8U7Y/vJP1/zyUtX681XU+PRZ1PX1XdPz92HU8vll1fH7aNfw/GvZ8f5u3PMASP//7Ej//OxI//ntSf/37kr/9e9L//TwTP/z8U3/8/NO//P1T//091D/9fhR//f6Nfz87DX79ew3++7sOPvo7Tv64+4++t/vQfrd8UT63fJH+t30Sfrg9kz64/dO+uf5J/f67Cj28Owq9eXsLfTd7THz1u018tHvOvLO8D/xzfFD8c7zSPLR9Uvy1vdP89z5H/L57CHx7ewj8OHsJ+7X7Czsz+0x6snuN+jF7z3oxPFD6MbzSejK9U3pz/dS6tb5HO756x7t7Osh6uDsJefW7Cvkzu0x4cfuN9/E7z7fw/FF38TzS9/I9VHhzfdV4tX5Hen66x7n7usi5OPrJuDZ6yzd0ewz2cvtOtfH70HWxvFI1sfzT9fK9VTZz/dZ29b5IOT76iLi8eol3ufqKtre6zDW1+w209HtPdDO70XPzPFM0MzzUtHP9VjT0/hd1tn6Jt786ijc9Oor2ezqL9Xl6zXR3uw7zdntQsvV70nL0/FQy9PzVs3V9lzQ2fhg0977Ltn96TDX9+oz1PHqN9Hr6zzN5exCy+HtSMnd707J2/JVytv0Wszc91/O3/lj0eP8ONX+6TnU+eo80vXqP8/w60TM7OxJyujuT8nk8FTJ4vNZy+L1Xs3i+GPP5Ptm0uj9QtX+6kPU++pF0vjrSND07EzO8O5Rze3vVc3q8lrN6fRezuj3YtDo+WbT6vxp1ez/TNf/603X/OxP1vrsUdT37VTT9O9Y0/LxXNLv81/T7vZj1O34Ztbt+2nY7v5r2vAASv//3Er//N1K//ndS//330z/9eBM//TiTf/z5E7/8+dP//PpT//07FD/9e9R//bxOfv83Dr79dw7++7dPfro3j/6499B+t/hQ/rd40b63eZI+t3oS/rf60z64+5O+ufwLvb63C/18Nww9ObdM/Td3jbz1t868tHhPvHO40HxzeVF8c7oSfHS60zy1u5O8tzwJ/D53Cjv7dwq7uHdLezX3jLqz9826cngO+jF4kDnxeVF58boSejK603oz+5R6dbxJOv53CXq7Nwo6ODdLOXV3TDizd824MbgO97D4kHdwuVH3cPoTN7H61Dfze5U4dTxJOb63CXk7dwo4eHdLN7X3TLaz9832MngPdbF40PVxOZJ1cXpT9bI7FTXzu9Y2dXyJ+D63Cje79wr2+XdL9fc3jXT1N860M7hQc7L40fNyeZNzsrqUs/M7VfR0fFb09j0LNr73C3Y8tww1endNNHh3jnO2+A/y9XiRcnR5EvI0OhQydDrVsvS71rN1vNe0Nv2M9X83TTT9d030O7eOs3n3z/K4eFEx9zjSsbZ5k/G1+pUx9btWcnY8V7L2/VhzuD4O9H93jzQ994+zvHfQsvs4UbJ5+NKx+PlT8bf6FTG3exZyN3wXcre9GHM4Pdkz+T7RNH+4EXQ+eBHzvThSczw403L7OVRyujoVcnl61nK4+5dy+PyYM3j9mPQ5fpm0uj9TNT+4k3T+uJP0vfkUdHz5VTQ8OhXz+zqWs/q7l3Q6PFh0ej1Y9Po+WbV6v1o2OwATP//xEz//MVM//nGTf/3yE3/9MpO//PNTv/y0U//8tRQ//LZUP/y3VD/9OFR//XlP/r8xD/69MRA+u3FQfrmx0P54clF+d3MRvnb0Ej52tNK+dvYTPnd3E354OBO+eXkNfP6xDXz78Q38+TFOfLbxzzx1Mk+8c7MQfDLz0TwytNH8MzXSvDP3Ezw1OBO8NrkLu35xC/s68Ux69/GNOnUxzjozMk75sbMP+XCz0PlwdNH5cPYS+XH3E7lzeFQ5tTlLOb5xS3l6sUv493GM+DSxzbeyco73MLMP9u/0ETavtRJ2sDZTdrE3VDbyuJT3NHnLN/5xS3e68Yw297HM9jTyDfVyso80sTNQdHA0UbQv9VL0MDaT9HE31PSyuRX1NLpLtj6xi/W7cYy0+HHNtDXyTrNz8w/ysjPRMjF00nIw9dOyMTdUsnH4lbLzedazdTsMtH6xzTP8Mg2zeXJOsncyz7G1M5CxM/RR8LL1UzCydpRw8rgVcTM5VnH0etcydfwOMv7yTnK8so7x+nLP8ThzULC2tBHwNXUS7/R2VC/z95UwNDjWMLS6VzF1u9fyNv0Psj8zEDH9M1Cxe3ORMLm0UjA4NRMv9vYUL/Y3VS/1uJYwdboW8PX7V7G2vNhyd/4Rsj90EbH9tFIxfDSS8Tq1U7C5dhRwuDcVMLd4VjD2+dbxdvsXsfc8mDK3/dizOP8Tcv91E3L+NVPyvLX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";
export function motionField() {
  return Uint8Array.from(atob(wakeMotion), (c) => c.charCodeAt(0));
}
export function wakeAmplitude({ ride, frontOpening = 0, opening }: Setup) {
  const front = frontOpening / 100,
    rear = opening / 100;
  function level(i: number) {
    return mix(mix(motionGain[i]!, motionGain[i + 1]!, rear), mix(motionGain[i + 2]!, motionGain[i + 3]!, rear), front);
  }
  return mix(level(0), level(4), clamp((ride - 18) / 77));
}

// Mean and first-order setup modes from scripts/aero/bake.ts. Each station
// stores signed axial, vertical and lateral velocities and relative pressure.
const wakeHeight = (ride: number) => 0.84 + ride * 0.001;
let coefficients: Int8Array | undefined;
// Project the two cross-flow components on each 12 × 12 section, keeping
// the prescribed streamwise flux. Reflect at the road and centreline and
// let the top and outboard faces exchange air with the rest of the tunnel.
// The five-point Poisson matrix is constant. Factor its 12-wide band once.
const sectionFactor = (() => {
  const a = new Float64Array(144 * 13);
  for (let i = 0; i < 144; i++) {
    const diagonal = i * 13;
    const left = i % 12 !== 0,
      below = i >= 12;
    a[diagonal] = 2 + Number(left) + Number(below);
    if (left) a[diagonal - 1] = -1;
    if (below) a[diagonal - 12] = -1;
    const start = Math.max(0, i - 12);
    for (let j = start; j <= i; j++) {
      let v = a[diagonal - (i - j)]!;
      for (let k = start; k < j; k++) v -= a[diagonal - (i - k)]! * a[j * 13 - (j - k)]!;
      a[diagonal - (i - j)] = i === j ? Math.sqrt(v) : v / a[j * 13]!;
    }
  }
  return a;
})();

const wakeRow = 14,
  wakePlane = wakeRow * wakeRow;
function projectWake(u: Float64Array, v: Float64Array, w: Float64Array) {
  const p = new Float64Array(144);
  for (let x = 0; x < 11; x++) {
    const base = x * wakePlane + wakeRow + 1;
    for (let i = 0; i < 144; i++) {
      const n = base + i + 2 * Math.floor(i / 12);
      // Streamwise cells are twice as long as cross-plane cells.
      let r = (u[n + wakePlane]! - u[n]!) * 0.5 + v[n + wakeRow]! - v[n]! + w[n + 1]! - w[n]!;
      for (let j = Math.max(0, i - 12); j < i; j++) r -= sectionFactor[13 * i - (i - j)]! * p[j]!;
      p[i] = r / sectionFactor[13 * i]!;
    }
    for (let i = 143; i >= 0; i--) {
      let r = p[i]!;
      for (let j = i + 1; j <= Math.min(143, i + 12); j++) r -= sectionFactor[13 * j - (j - i)]! * p[j]!;
      p[i] = r / sectionFactor[13 * i]!;
      const n = base + i + 2 * Math.floor(i / 12);
      v[n + wakeRow]! += (i < 132 ? p[i + 12]! : 0) - p[i]!;
      w[n + 1]! += (i % 12 < 11 ? p[i + 1]! : 0) - p[i]!;
    }
  }
}

export function solvedWake(setup: Setup, solution = operatingLoads(setup)) {
  const { ride, frontOpening = 0, opening } = setup;
  const bytes = (coefficients ??= Int8Array.from(atob(wakeBytes), (c) => c.charCodeAt(0)));
  const weights = [1, 2 * clamp((ride - 18) / 77) - 1, frontOpening / 50 - 1, opening / 50 - 1];
  const field = new Float32Array(11 * 144 * 4);
  for (let m = 0; m < 4; m++) {
    const mode = weights[m]!;
    for (let i = 0; i < field.length; i++)
      field[i]! += mode * wakeScales[m * 4 + (i % 4)]! * bytes[m * field.length + i]!;
  }
  // Replace the unresolved solid-plate deficit behind the slots with a
  // spreading Gaussian sheet. Its momentum thickness is Cd_profile c / 2.
  const wingY = wakeHeight(ride);
  const { halfSpan, centerAt, sample: pair } = rearPair(wingY, solution.cl);
  const theta = (solution.profileDrag * chord) / 2;
  const u = new Float64Array(12 * wakePlane),
    v = new Float64Array(11 * wakePlane),
    w = new Float64Array(11 * wakePlane);
  const pressure = new Float64Array(11 * wakePlane);
  for (let i = 0; i < 11; i++) {
    const d = 0.75 + 0.25 * i - pivotX;
    const center = centerAt(d);
    const width = Math.sqrt(0.035 ** 2 + theta * d);
    for (let j = 0; j < 12; j++) {
      const dy = (j + 0.5) / 8 - center;
      const deficit = (theta / (Math.sqrt(pi) * width)) * bell(dy / width);
      for (let k = 0; k < 12; k++) {
        const z = (k + 0.5) / 8;
        const n = i * wakePlane + (j + 1) * wakeRow + k + 1;
        const a = ((i * 12 + j) * 12 + k) * 4;
        const sheet = 0.84 * bell((dy / (0.25 + 0.05 * d)) ** 2) * smooth((halfSpan - 0.0625 - z) / 0.125);
        // The coarse mask also occludes the bypass above the outer
        // diffuser channels. Carry the two sidepod jets into that gap.
        const bypass =
          (bell((z - 0.36) / 0.12) * bell(((j + 0.5) / 8 - (0.3 + 0.12 * d)) / (0.095 + 0.06 * d)) * 0.095) /
          (0.095 + 0.06 * d);
        const axial = mix(mix(field[a]!, 1, bypass), 1 - deficit, sheet);
        // Suppress the sealed-slot cross-flow before projection. Retain
        // the tyre and diffuser recirculation outside the wing wake.
        const residual = 1 - bell((dy / 0.39) ** 2) * bell((z / halfSpan) ** 4);
        // Average cell-centred data onto the faces. Zero normal velocity
        // on the symmetry planes is implicit in the initialised arrays.
        u[n]! += (i ? 0.5 : 1) * axial;
        u[n + wakePlane]! += (i === 10 ? 1 : 0.5) * axial;
        if (j) v[n]! += 0.5 * field[a + 1]! * residual;
        v[n + wakeRow]! += (j === 11 ? 1 : 0.5) * field[a + 1]! * residual;
        if (k) w[n]! += 0.5 * field[a + 2]! * residual;
        w[n + 1]! += (k === 11 ? 1 : 0.5) * field[a + 2]! * residual;
        pressure[n] = field[a + 3]! * (1 - sheet) * (1 - bypass);
      }
    }
  }
  projectWake(u, v, w);
  // Odd normal and even tangential ghost values keep the reconstruction
  // continuous right down to the two symmetry planes.
  for (let i = 0; i < 12; i++)
    for (let j = wakeRow - 1; j >= 0; j--) {
      const a = i * wakePlane + j,
        b = i * wakePlane + j * wakeRow;
      u[a] = u[a + wakeRow]!;
      u[b] = u[b + 1]!;
      if (i === 11) continue;
      v[a] = -v[a + 2 * wakeRow]!;
      v[b] = v[b + 1]!;
      w[a] = w[a + wakeRow]!;
      w[b] = -w[b + 2]!;
      pressure[a] = pressure[a + wakeRow]!;
      pressure[b] = pressure[b + 1]!;
    }
  // Linear tangential interpolation and a quadratic B-spline across faces.
  // Differentiating that spline gives the same linear weights for all
  // three flux differences, so divergence stays zero between grid points.
  function bilinear(a: Float64Array, n: number, b: number, c: number, s: number, t: number) {
    return mix(mix(a[n]!, a[n + b]!, s), mix(a[n + c]!, a[n + b + c]!, s), t);
  }
  function component(a: Float64Array, n: number, step: number, b: number, c: number, r: number, s: number, t: number) {
    const left = bilinear(a, n, b, c, s, t),
      mid = bilinear(a, n + step, b, c, s, t),
      right = bilinear(a, n + 2 * step, b, c, s, t);
    return mid + 0.5 * ((1 - r) ** 2 * (left - mid) + r * r * (right - mid));
  }
  return (x: number, y: number, z: number, out = { axial: 0, vertical: 0, transverse: 0, cp: 0 }) => {
    const a = clamp((x - 0.75) * 4, 0, 10),
      b = clamp(y * 8 - 0.5, -0.5, 11),
      c = clamp(Math.abs(z) * 8 - 0.5, -0.5, 11);
    const i = Math.min(9, Math.floor(a)),
      j = Math.min(10, Math.floor(b)),
      k = Math.min(10, Math.floor(c));
    const n = i * wakePlane + (j + 1) * wakeRow + k + 1,
      r = a - i,
      s = b - j,
      t = c - k;
    const { vertical, transverse, suction } = pair(x, y, z);
    const weight = 1 - smooth((Math.max(y, Math.abs(z)) - 1.4375) / 0.25);
    out.axial = mix(1, component(u, n, wakePlane, wakeRow, 1, r, s, t), weight);
    out.vertical = weight * component(v, n, wakeRow, wakePlane, 1, s, r, t) + vertical;
    out.transverse = weight * Math.sign(z) * component(w, n, 1, wakePlane, wakeRow, t, r, s) + transverse;
    out.cp =
      weight *
      (mix(bilinear(pressure, n, wakeRow, 1, s, t), bilinear(pressure, n + wakePlane, wakeRow, 1, s, t), r) - suction);
    return out;
  };
}

// Track a fixed centreline seed through the mean wake. March in time so
// slow or reversed axial flow never turns into a singular trajectory.
export function wakeRise(setup: Setup, solution = operatingLoads(setup)) {
  const field = solvedWake(setup, solution);
  const origin = wakeHeight(setup.ride);
  let x = 1,
    y = origin;
  const q = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
  for (let i = 0; i < 256; i++) {
    field(x, y, 0, q);
    const dt = 0.024 / Math.max(0.42, Math.hypot(q.axial, q.vertical));
    field(x + 0.5 * dt * q.axial, y + 0.5 * dt * q.vertical, 0, q);
    if (x + dt * q.axial >= 2) return y - origin + ((2 - x) * q.vertical) / q.axial;
    x += dt * q.axial;
    y += dt * q.vertical;
    if (x < 0.75 || y <= 0) return null;
  }
  return null;
}

// Circulation of each tyre vortex over inlet speed, where it forms.
const tyreCirculation = tau * 0.53 * 0.051;

function rearPair(height: number, cl: number) {
  return wingPair(pivotX, height, span, (cl * chord * span) / 2, 0.069, 0.0065, 0.7);
}

// The vortices the solved loads shed, on the z > 0 half. Helmholtz's theorem
// ties each strength to the change in circulation where it leaves the car.
// The sign follows from the load: air spills round a free edge from the high
// pressure face to the low. Downforce makes every outboard tip positive.
export function vortexSources(setup: Setup, solution = operatingLoads(setup)): VortexSource[] {
  const { foreWing, locked, foreCirculation, dive, cl, floorCp } = solution;
  const ground = setup.ride / 1000;
  const sources: VortexSource[] = [];
  function shed(name: string, circulation: number, start: V, core: number, end: number, more: Partial<VortexSource> = {}) {
    if (Math.abs(circulation) < 0.004) return;
    const [x, y, z] = start;
    const strength = Math.abs(circulation);
    sources.push({
      name,
      spin: circulation > 0 ? 1 : -1,
      start: [x, y + ground, z],
      core,
      end,
      strength: () => strength,
      ...more,
    });
  }
  // A vortex gathers strength along the free edge that feeds it, then leaves.
  // Its core on departure is 6% of the edge length, an estimate.
  function along(name: string, circulation: number, edge: number[][], end: number) {
    const first = edge[0] as V,
      last = edge.at(-1) as V;
    const from = first[0],
      length = last[0] - from;
    const height = table(edge.map(([x, y]) => [x!, y!])),
      side = table(edge.map(([x, , z]) => [x!, z!]));
    shed(name, circulation, first, Math.max(0.01, 0.06 * length), end, {
      strength: (x) => Math.abs(circulation) * clamp((x - from) / length),
      edge: { length, at: (x) => [ground + height(x), side(x)] },
    });
  }
  const trace = (at: (u: number) => V) => Array.from({ length: 25 }, (_, i) => at(i / 24));
  const [over, round] = tipEdges.map(({ share, at }) => ({ circulation: share * foreCirculation, path: trace(at) }));
  along("Front wing tip", over!.circulation, over!.path, -0.3);
  along("Footplate", round!.circulation, round!.path, -0.3);
  // Open flaps leave the fixed centre section carrying more than its neighbours.
  const [rootX, rootY, rootZ] = frontPoint(2, 1, flapRoot, 0, 1);
  shed("Flap root", ((locked.cl - foreWing.cl) * frontChord) / 2, [rootX, rootY, rootZ], 0.02, -0.9);
  // The endplate mirrors the winglet, so its whole load leaves at the free tip.
  const width = dive.reduce((sum, s) => sum + s.area / s.profile.c, 0);
  const winglet = dive.reduce((sum, s) => sum + s.area * s.cl, 0) / width / 2;
  along(
    "Endplate winglet",
    winglet,
    trace((u) => {
      const [px, py] = foil(0, u, 0, 0, [diveSection(0.92)]);
      return [px, py, diveTip];
    }),
    -0.3,
  );
  // The board turns the tyre wake inboard, so air spills outboard over its
  // crown and under its foot.
  const crown = boardLine.map(([x, , top, z, cant]) => [x, top, z + cant]);
  const foot = boardLine.map(([x, base, , z]) => [x, base, z]);
  along("Bargeboard", boardCirculation, crown, -0.3);
  along("Bargeboard foot", -boardCirculation, foot, -0.3);
  // Each tyre leaves a counter-rotating pair beside its contact patch and
  // another off its shoulders. Air descends behind the tyre in both.
  for (const [tyre, axle, name, end] of [
    [frontTyre, -3.4, "Front tyre", -0.3],
    [rearTyre, 0, "Rear tyre", 3.1],
  ] as const)
    for (const [part, back, height, offset, core] of [
      ["", tyre.radius, 0.145, 0.29, 0.051],
      [" shoulder", 0.27, 0.6, 0.36, 0.045],
    ] as const)
      for (const spin of [1, -1]) {
        const x = axle + back;
        shed(name + part, spin * tyreCirculation, [x, height - ground, wheelCenter(tyre) - spin * offset * tyre.width], core, end, {
          strength: (at) => tyreCirculation / (1 + 0.78 * (at - x)),
          growth: 0.0016,
          separated: 1,
        });
      }
  // Air drawn in under the floor edge rolls up along it. The share of the
  // leakage that gathers into one core is an estimate.
  const { lead, kick, exit, corner, step, wall } = floorPlan;
  function leakage(from: number, to: number) {
    const totals: [number, number][] = [[from, 0]];
    for (let i = 0; i < 64; i++) {
      const cp = floorCp(mix(from, to, (i + 0.5) / 64));
      totals.push([mix(from, to, (i + 1) / 64), totals[i]![1] + (0.15 * Math.max(0, -cp) * (to - from)) / 128]);
    }
    return { total: totals[64]![1], at: table(totals) };
  }
  const outer = leakage(lead, corner);
  shed("Floor edge", outer.total, [lead, step / 2, floorHalf(lead) - 0.05], 0.035, 1.9, {
    strength: outer.at,
    edge: { length: corner - 0.05 - lead, at: (x) => [ground + step / 2, floorHalf(x) - 0.05] },
  });
  const inner = leakage(kick, exit);
  shed("Diffuser", inner.total, [kick, step / 2, wall + 0.02], 0.03, 2.2, {
    strength: inner.at,
    edge: { length: exit - kick, at: () => [ground + 0.037, wall + 0.02] },
  });
  // The four floor vanes turn air outboard, so their tips spin the other way.
  // Their combined circulation is an estimate.
  along(
    "Floor vanes",
    -0.04,
    trace((u) => {
      const x = mix(-0.76, -0.44, u);
      return [x, floorTop(x, floorHalf(x)) + 0.062, floorHalf(x)];
    }),
    1.2,
  );
  // The endplate spreads the rear tip load between its two free edges. The
  // wing sits close to the upper one. The split is an estimate.
  const rear = (cl * chord) / 2;
  const plate = span / 2 + 0.005;
  along("Rear wing tip", 0.7 * rear, rearEndplate.map(([x, , top]) => [x!, top!, plate]), 3.25);
  along("Rear endplate", 0.3 * rear, rearEndplate.slice(4).map(([x, base]) => [x!, base!, plate]), 3.25);
  return sources;
}

function* wakeTraces(setup: Settings, count: number, flow: ReturnType<typeof flowBuffer>) {
  const sample = solvedWake(setup);
  flow.reset();
  // Integrate in time on both sides of each seed. Marching in x would
  // erase recirculation and produce singular steps at a stagnation point.
  const path = new Float64Array(199 * 5);
  const velocity = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
  for (let i = 0; i < count * 4; i++) {
    if (i % 4 === 0) yield;
    const h = 0.035 + 1.22 * ((i * 0.618033989 + 0.26) % 1);
    const side = 0.018 + (1.15 * (i + 0.5)) / (count * 4);
    const seed = 0.85 + 0.75 * ((i * 0.41421356 + 0.3) % 1);
    const branch = (sign: number) => {
      let x = seed,
        y = h,
        z = side,
        t = 0;
      let size = 0;
      for (let j = 0; j < 100; j++) {
        if (x < 0.75 || x > 3.25 || y < 0 || y > 1.4375 || z > 1.4375 || z < 0) break;
        const a = sample(x, y, z, velocity);
        const p = (99 + j * sign) * 5;
        path[p] = x;
        path[p + 1] = y;
        path[p + 2] = z;
        path[p + 3] = setup.focus === "Wake" ? a.axial : a.cp;
        path[p + 4] = t;
        size++;
        const dt = (sign * 0.039) / Math.max(0.42, Math.hypot(a.axial, a.vertical, a.transverse));
        const b = sample(x + 0.5 * dt * a.axial, y + 0.5 * dt * a.vertical, z + 0.5 * dt * a.transverse, velocity);
        x += dt * b.axial;
        y += dt * b.vertical;
        z = Math.abs(z + dt * b.transverse);
        t += dt;
      }
      return size;
    };
    const first = 100 - branch(-1),
      last = 98 + branch(1);
    if (last - first < 3) continue;
    const start = flow.begin();
    for (let j = first; j <= last; j++) {
      const p = j * 5;
      flow.sample(
        path[p]!,
        path[p + 1]!,
        path[p + 2]!,
        path[p + 3]!,
        path[p + 4]! - path[first * 5 + 4]!,
        smooth((j - first) / 5) * smooth((last - j) / 9),
      );
    }
    flow.end(start, true);
  }
  return flow.finish();
}

const particleRate = 12.5;
const noseProfile = Array.from({ length: 149 }, (_, j) => sectionAtX(tub, -4.88 + j * 0.025)[1]);
const crowns = Array.from({ length: 93 }, (_, j) => sectionAtX(engineCover, -1.36 + j * 0.015));
const phasePeriod = 256 / particleRate;

function flowBuffer(count: number) {
  // Two edges per station. Grow only if the route budget is exceeded.
  let data = new Float32Array(12 * 3060 * Math.max(1, count));
  let indices = new Uint32Array(6160 * Math.max(1, count));
  let size = 0,
    used = 0,
    seed = 0,
    offset = 0;
  function reset() {
    size = 0;
    used = 0;
    seed = 0;
    offset = 0;
  }
  function begin() {
    seed++;
    offset = phasePeriod * ((seed * 0.61803398875) % 1);
    return size;
  }
  function sample(x: number, y: number, z: number, cp: number, travel: number, fade: number) {
    if (size + 12 > data.length) {
      const next = new Float32Array(data.length * 2);
      next.set(data);
      data = next;
    }
    for (let sign = -1; sign <= 1; sign += 2) {
      data[size++] = x;
      data[size++] = y;
      data[size++] = z;
      data[size++] = cp;
      data[size++] = travel + offset;
      data[size++] = sign * fade;
    }
  }
  // Continue the same strip and travel clock across the wake inlet.
  function downstream(field: ReturnType<typeof solvedWake>) {
    const k = size - 12;
    let x = data[k]!,
      y = data[k + 1]!,
      z = data[k + 2]!,
      travel = data[k + 4]! - offset;
    const initialCp = data[k + 3]!;
    const dt0 = data[k + 4]! - data[k - 8]!;
    const u = (x - data[k - 12]!) / dt0,
      v = (y - data[k - 11]!) / dt0,
      w = (z - data[k - 10]!) / dt0;
    const q = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
    // Finish the handoff even in recirculation. A position-only blend
    // can lock slow particles at a false stagnation point in the inlet.
    const startTime = travel;
    function velocity(a: number, b: number, c: number, time = travel) {
      field(a, b, c, q);
      const blend = smooth(Math.max(a - 0.75, (time - startTime) * u * 0.5) / 0.27);
      q.axial = mix(u, q.axial, blend);
      q.vertical = mix(v, q.vertical, blend);
      q.transverse = mix(w, q.transverse, blend);
      q.cp = mix(initialCp, q.cp, blend);
    }
    // A time step allows reversed flow. Limit distance per step in fast jets.
    velocity(x, y, z);
    const maxSteps = 192;
    for (let i = 0; i < maxSteps; i++) {
      const dt = 0.029 / Math.max(0.42, Math.hypot(q.axial, q.vertical, q.transverse));
      velocity(x + (dt * q.axial) / 2, y + (dt * q.vertical) / 2, z + (dt * q.transverse) / 2, travel + dt / 2);
      x += dt * q.axial;
      y += dt * q.vertical;
      z += dt * q.transverse;
      if (x < 0.75 || x > 3.25 || y <= 0 || z <= 0) break;
      travel += dt;
      velocity(x, y, z);
      sample(x, y, z, q.cp, travel, smooth((maxSteps - i) / 16) * smooth((3.25 - x) / 0.6));
    }
  }
  function end(start: number, mirror = false) {
    if (size === start) return;
    // Repeat both end vertices so consecutive strips join with zero area.
    while (used + (size - start) / 6 + 2 > indices.length) {
      const next = new Uint32Array(indices.length * 2);
      next.set(indices);
      indices = next;
    }
    indices[used++] = start / 6;
    for (let i = start / 6; i < size / 6; i++) indices[used++] = i;
    indices[used++] = size / 6 - 1;
    if (mirror) {
      const first = offset,
        stop = begin();
      for (let k = start; k < stop; k += 12)
        sample(data[k]!, data[k + 1]!, -data[k + 2]!, data[k + 3]!, data[k + 4]! - first, data[k + 11]!);
      end(stop);
    }
  }
  return {
    reset,
    begin,
    downstream,
    end,
    sample,
    get length() {
      return used;
    },
    finish: () => ({ vertices: data.subarray(0, size), indices: indices.subarray(0, used) }),
  };
}

// Head's entrainment method, advanced along arc length on a tripped surface.
// Integrate momentum thickness and volume flux Ue * theta * H1 together.
// The attached-layer closure ends at separation (shape factor H = 2.4).
const releaseH1 = 3.3 + 1.5501 * (2.4 - 0.6778) ** -3.064;
export function boundaryLayer(edge: { x: number; y: number; speed: number }[], velocity: number, runup: number) {
  const nu = kinematicViscosity;
  const shape = (h1: number) =>
    h1 >= 5.3
      ? 1.1 + (0.8234 / (h1 - 3.3)) ** (1 / 1.287)
      : 0.6778 + (1.5501 / Math.max(0.01, h1 - 3.3)) ** (1 / 3.064);
  const initial = edge[0]!.speed * velocity;
  let theta = 0.036 * runup * ((initial * runup) / nu) ** -0.2;
  let flux = initial * theta * (3.3 + 0.8234 * (1.4 - 1.1) ** -1.287);
  let separated = -1,
    separationX: number | undefined;
  function slope(u: number, t: number, f: number, gradient: number) {
    const h1 = f / (u * t);
    const h = shape(h1);
    const cf = 0.246 * 10 ** (-0.678 * h) * ((u * t) / nu) ** -0.268;
    return [cf / 2 - ((h + 2) * t * gradient) / u, u * 0.0306 * Math.max(0.3, h1 - 3) ** -0.6169] as const;
  }
  const stations = edge.map(({ x, y, speed }, i) => {
    const end = speed * velocity;
    if (i && separated < 0) {
      const prev = edge[i - 1]!;
      const start = prev.speed * velocity,
        ds = Math.hypot(x - prev.x, y - prev.y);
      const gradient = (end - start) / ds;
      const n = Math.ceil(ds / 0.002);
      for (let j = 0; j < n; j++) {
        const u = mix(start, end, j / n),
          step = ds / n;
        const [a, b] = slope(u, theta, flux, gradient);
        const [c, d] = slope(u + (gradient * step) / 2, theta + (a * step) / 2, flux + (b * step) / 2, gradient);
        const h1 = flux / (u * theta);
        theta += c * step;
        flux += d * step;
        // Interpolate the H = 2.4 crossing inside the integration step.
        const next = flux / ((u + gradient * step) * theta);
        if (next <= releaseH1) {
          const fraction = clamp((h1 - releaseH1) / (h1 - next));
          separationX = mix(prev.x, x, (j + fraction) / n);
          theta -= c * step * (1 - fraction);
          separated = i;
          break;
        }
      }
    }
    const h = separated < 0 ? shape(flux / (end * theta)) : 2.4;
    return { theta, displacement: h * theta, shape: h };
  });
  return { stations, separated, separationX };
}

// Test attachment against the expanding channel before applying the
// empirical pressure-recovery loss. Once the layer lifts off, continue
// the core on the tangent to the roof and mix it out past the exit.
export function diffuserLayer(speed: number, floorSpeed: (x: number) => number) {
  const { lead, kick, exit } = floorPlan;
  const edge = Array.from({ length: 97 }, (_, i) => {
    const x = mix(kick, exit, i / 96);
    return { x, y: channelRise(x), speed: floorSpeed(x) };
  });
  const layer = boundaryLayer(edge, speed / 3.6, kick - lead);
  const release = layer.separationX ?? exit;
  function shed(x: number, roof: (x: number) => number) {
    if (x <= release) return roof(x);
    const h = roof(release);
    const slope = (h - roof(release - 0.001)) / 0.001;
    const tangent = h + slope * (Math.min(x, exit) - release);
    return mix(Math.min(roof(x), tangent), roof(x), smooth((x - exit) / 0.45));
  }
  return {
    edge,
    layer,
    release,
    mean: (x: number) => shed(x, channelRise),
    ceiling: (x: number, z: number) => shed(x, (at) => deck(at, z)),
  };
}

export function streamlines(setup: Setup, count: number, air?: Uint32Array, flow = flowBuffer(count)) {
  const task = buildStreamlines(setup, count, flow, air);
  let result = task.next();
  while (!result.done) result = task.next();
  return result.value;
}

function* buildStreamlines(setup: Setup, count: number, flow = flowBuffer(count), air?: Uint32Array) {
  flow.reset();
  const solution = operatingLoads(setup);
  const { foreWing, field, floorCp, induced, throat, displacementChange, diffuserFlow } = solution;
  const { lead, kick, exit: tail } = floorPlan;
  const floor = setup.ride * 0.001;
  // The channel solver gives the section mean. Advect the separated
  // core through the available area with the same inlet volume flux.
  const coreHeight = (x: number, z: number) =>
    floor + diffuserFlow.ceiling(x, z) - displacementChange * smooth((x - lead) / (kick - lead));
  const coreAxial = (height: number) => (throat * floor) / height;
  const flapExit = foil(2, 1, setup.frontOpening ?? 0, 0, frontSections)[1];
  const wakeField = solvedWake(setup, solution);
  const steps = 220;
  const dx = 8.02 / steps;
  const points = sections.flatMap((_, i) =>
    Array.from({ length: 25 }, (_, k) => [-1, 1].map((s) => foil(i, k / 24, setup.opening, s))).flat(),
  );
  const bounds = Array.from({ length: steps + 1 }, (_, j) => {
    const x = -5.53 + j * dx;
    let top = -Infinity,
      bottom = Infinity;
    for (const p of points) {
      top = Math.max(top, p[1] + floor + 0.014 - 3.8 * (p[0] - x) ** 2);
      bottom = Math.min(bottom, p[1] + floor - 0.025 + 3.8 * (p[0] - x) ** 2);
    }
    return { top, bottom };
  });

  function path(y: number, z: number, layer: "wing" | "floor" | "outer") {
    const base = flow.begin();
    const fraction = y;
    const upper = y > 0.93;
    const rise = spoon(z);
    let travel = 0,
      prevY = y,
      prevZ = z;
    for (let j = 0; j <= steps; j++) {
      const x = -5.53 + j * dx;
      let loss = 0,
        axial = 0;
      let cp = 0,
        side = z,
        h = y;
      if (layer === "floor") {
        const gap = coreHeight(x, side);
        axial = coreAxial(gap);
        const entering = smooth((x - lead + 0.74) / 0.74);
        const exit = Math.max(0, x - tail);
        // Feed the moving-ground channel from beneath the front mainplane.
        h = fraction * mix(Math.min(floor * throat, floor + 0.019), gap, Math.max(entering, smooth((x + 3.5) / 0.4)));
        h += fraction * (0.25 + 0.24 * induced) * (1 - Math.exp(-exit * 2.35));
        side += z * 0.45 * smooth(exit / 0.88);
        cp =
          (entering === 1
            ? 0
            : foreWing.field(x - sweep(z / frontHalf), h - floor - frontRise(z / frontHalf, 0)).cp * (1 - entering)) +
          entering * floorCp(x) -
          0.16 * bell((x - tail - 0.14) / 0.32);
      } else if (layer === "outer") {
        const wheelX = x < -1.7 ? x + 3.4 : x;
        const near = bell(wheelX / 0.415);
        const tyre = x < -1.7 ? frontTyre : rearTyre;
        const { radius } = tyre;
        const clearance = Math.max(0, radius + 0.008 - Math.abs(y - radius));
        side += Math.sign(z) * (0.04 + clearance * 0.22) * near;
        const wake = smooth((wheelX - 0.25) / 0.38) * Math.exp(-Math.max(0, wheelX - 0.4) * 1.35);
        // Near-ground air is squeezed sideways at the leading contact patch.
        const jet = bell((wheelX + 0.11) / 0.17) * bell(y / 0.13);
        side += 0.105 * jet - 0.072 * wake;
        h += 0.028 * jet + 0.034 * wake;
        loss = 0.29 * wake * bell((Math.abs(z) - 0.98) / 0.145);
        // Cylinder potential around the exposed shoulder, attenuated away from the tyre.
        const offset = radius + Math.abs(side) - outboard(tyre);
        const incidence = Math.atan2(offset, wheelX);
        const shoulder = radius ** 2 / (wheelX * wheelX + offset ** 2);
        cp = (2 * shoulder * Math.cos(2 * incidence) - shoulder * shoulder) * 0.83 - 0.24 * wake - 0.39 * jet;
      } else {
        const { u, w } = field(x, y - floor - rise);
        // The far wake retains the lifting line's upwash as the section field decays.
        const wake = smooth((x - 0.54) / 0.65);
        const tip = bell((Math.abs(z) - 0.545) / 0.14);
        y +=
          dx *
          (clamp(w / Math.max(0.52, u), -0.76, 1.2) * (1 - wake) +
            2 * induced * wake * Math.exp(-Math.max(0, x - 0.69) * 0.84));
        const limit = bounds[j]!;
        const envelope = upper ? limit.top + rise + (fraction - 0.93) * 0.51 : limit.bottom - (0.93 - fraction) * 0.53;
        const margin = 0.04;
        const d = y - envelope;
        y = 0.5 * (y + envelope + (upper ? 1 : -1) * Math.sqrt(d * d + margin * margin));
        // Back of the roll hoop and tapered engine cover deflect the incoming sheet.
        const cover = (0.37 + 0.26 * bell((x + 1.34) / 0.65)) * bell((Math.abs(z) - 0.12) / 0.26);
        const body = 0.566 + 0.35 * bell((x + 1.29) / 0.782) - 0.37 * Math.abs(z);
        const cockpit = smooth((0.416 - Math.abs(z)) / 0.093);
        const edge =
          floor +
          Math.max(
            (0.843 + 0.058 * smooth((x + 2.26) / 0.75)) *
              smooth((x + 3.29) / 0.9) *
              (1 - smooth((x + 1.42) / 0.83)) *
              cockpit,
            Math.min(body, 0.61 + cover),
          ) +
          0.07 * (fraction - 0.59);
        y = 0.5 * (y + edge + Math.hypot(y - edge, 0.022));
        const roll = Math.max(0, x - 0.6) * 6;
        const radius = tip * 0.093 * smooth((x - 0.49) / 0.62);
        side += Math.sign(z) * radius * Math.sin(roll);
        h = y + radius * (1 - Math.cos(roll));
        cp = clamp(field(x, h - floor - rise).cp, -2.1, 0.96) - 0.35 * radius * 9;
      }
      const length = Math.hypot(dx, h - prevY, side - prevZ);
      const speed =
        layer === "floor"
          ? mix(
              Math.sqrt(Math.max(0.12, 1 - cp)),
              (axial * length) / dx,
              smooth((x - lead + 0.74) / 0.74) * (1 - smooth((x - tail) / 1.2)),
            )
          : Math.sqrt(Math.max(0.12, 1 - cp)) * (1 - loss);
      if (j) travel += length / speed;
      prevY = h;
      prevZ = side;
      // Account for total pressure loss in the tyre wake.
      if (layer === "outer") cp = 1 - speed * speed - loss;
      flow.sample(x, h, side, cp, travel, 1);
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
  }
  const pairs = Math.ceil(count / 2);
  for (let i = 0; i < pairs; i++) {
    yield;
    const f = (i + 0.5) / pairs;
    const z = 0.168 + 0.329 * ((0.5 + i * 0.61803398875) % 1);
    path(0.608 + f * 0.666, z, "wing");
    path(0.085 + 0.55 * f, 0.961 + 0.134 * f, "outer");
  }
  // Seed each diffuser channel independently so particles stay between the fences.
  for (let i = 0; i < count; i++) {
    yield;
    const [inner, outer] = floorLanes[i % 2]!;
    const z = mix(inner + 0.016, outer - 0.023, ((i + 0.5) * 0.618034) % 1);
    path(0.09 + 0.83 * ((i * 0.414214 + 0.5) % 1), z, "floor");
  }
  // Upper branch of the cylinder streamfunction y(1-R²/r²) = upstream offset.
  // Relax into a slower separated wake behind each contact patch.
  const lanes = Math.ceil(count * 0.42);
  for (let i = 0; i < lanes; i++) {
    yield;
    const f = (i + 0.5) / lanes,
      band = (i * 0.618034 + 0.37) % 1;
    for (const tyre of [frontTyre, rearTyre]) {
      const axle = tyre === frontTyre ? -3.4 : 0;
      const z = tyre === rearTyre ? mix(0.638, 0.9, band) : wheelCenter(tyre) + tyre.tread * (band - 0.5) * 0.87;
      const base = flow.begin();
      const r = tyre.radius,
        psi = 0.035 + 0.32 * f;
      let prev = r + psi,
        prevSide = z,
        travel = 0;
      for (let j = 0; j <= 99; j++) {
        const dx = -1.06 + j * 0.028,
          x = axle + dx;
        let lo = psi,
          hi = psi + r;
        for (let k = 0; k < 11; k++) {
          const b = (lo + hi) / 2;
          if (b * (1 - (r * r) / (dx * dx + b * b)) < psi) lo = b;
          else hi = b;
        }
        const wake = smooth((dx - 0.07) / 0.57) * Math.exp(-Math.max(0, dx - 0.63) * 1.35);
        const h = r + hi - 0.068 * wake * (1 - f);
        const shoulder = z + 0.085 * wake * (band - 0.5);
        // The inner shoulder feeds the inwash passage. The outer shoulder
        // spills around the fence. Keep the split downstream of the tread.
        const separation = smooth((x + 3.17) / 0.55);
        const branch = mix(0.49 + 0.14 * band, 0.95 + 0.084 * band, smooth((band - 0.29) / 0.38));
        const side = tyre === rearTyre ? Math.max(0.642 + 0.039 * band, shoulder) : mix(shoulder, branch, separation);
        const ratio = (r * r) / (dx * dx + hi * hi);
        const cp = (2 * ratio * (dx * dx - hi * hi)) / (dx * dx + hi * hi) - ratio * ratio;
        const speed = Math.sqrt(1 - cp) * (1 - 0.34 * wake * (1 - f));
        if (j) travel += Math.hypot(0.028, h - prev, side - prevSide) / speed;
        prevSide = side;
        prev = h;
        flow.sample(
          x,
          h,
          side,
          cp - 0.18 * wake,
          travel,
          smooth(j / 20) * (tyre === rearTyre ? 1 : smooth((99 - j) / 27)),
        );
        if (x >= 0.75) {
          flow.downstream(wakeField);
          break;
        }
      }
      flow.end(base, true);
    }
  }
  // Seed the separated region downstream of the rubber. Integrate in x so
  // the particle phase slows through the deficit instead of following a sine wave.
  for (const tyre of [frontTyre, rearTyre]) {
    const rear = tyre === rearTyre;
    const n = Math.ceil(count * (rear ? 1.12 : 0.48));
    const steps = rear ? 108 : 30;
    const dx = 0.031;
    for (let i = 0; i < n; i++) {
      yield;
      const start = flow.begin();
      const band = (i + 0.5) / n;
      let lateral = tyre.width * (band - 0.5);
      // Shift the release point by the change in tread displacement
      // thickness. Free shear-layer spreading is independent of wall Cf.
      const treadShift = displacementChange * ((pi * tyre.radius) / 1.2) ** 0.8;
      let height = 0.056 + treadShift + 0.49 * ((0.39 + i * 0.618034) % 1) ** 1.4;
      let travel = 0;
      for (let j = 0; j <= steps; j++) {
        const distance = tyre.radius + 0.018 + dx * j;
        const x = distance - (rear ? 0 : 3.4);
        const v = tyreWake(distance, height, lateral, tyre);
        const dt = dx / v.axial;
        const fade = smooth(j / 6) * smooth((steps - j) / (rear ? 32 : 15));
        flow.sample(x, height, wheelCenter(tyre) + lateral, v.cp, travel, fade);
        if (x >= 0.75) {
          flow.downstream(wakeField);
          break;
        }
        lateral += dt * v.transverse;
        if (rear) lateral = Math.max(lateral, -0.181 - 0.13 * smooth((x - 0.57) / 0.56));
        height +=
          dt * (v.vertical + (rear ? induced * 0.44 * smooth((distance - 0.58) / 0.95) * bell(lateral / 0.35) : 0));
        if (!rear) {
          // Split around the floor leading edge and keep the outer branch outside the fence.
          const inner = band < 0.4;
          const aim = inner ? 0.49 + 0.123 * band : 0.906 + 0.098 * band;
          const deflection = smooth((x + 3.03) / 0.29);
          lateral = mix(lateral, aim - wheelCenter(tyre), deflection);
          if (inner) height = Math.max(height, floor + 0.076 * deflection);
        }
        travel += dt;
      }
      flow.end(start, true);
    }
  }
  // Follow the upper engine fairing into the low-pressure side of the rear mainplane.

  for (let i = 0; i < lanes; i++) {
    yield;
    const f = (i + 0.5) / lanes,
      band = (0.618034 * i + 0.33) % 1;
    const base = flow.begin();
    let travel = 0,
      prev = 0,
      prevSide = 0;
    for (let j = 0; j <= 186; j++) {
      const x = -1.36 + j * 0.015;
      const [, mid, , ry, rz] = crowns[Math.min(j, crowns.length - 1)]!;
      const z = mix(0.192 + 0.065 * band, 0.152 + 0.093 * band, smooth((x + 0.67) / 0.62));
      const crown = mid + ry * (1 - clamp(z / rz) ** (2 / coverShape)) ** (coverShape / 2);
      const h =
        floor +
        mix(
          crown + 0.031 + 0.103 * f + displacementChange * smooth((x + 1.36) / 1.2),
          0.565 + 0.072 * f,
          smooth((x + 0.72) / 0.63),
        ) +
        (0.085 + 0.48 * induced) * smooth((x - 0.24) / 1.05);
      const cp = field(x, h - floor).cp - 0.36 * bell((x + 1.18) / 0.39);
      if (j) travel += Math.hypot(0.015, h - prev, z - prevSide) / Math.sqrt(Math.max(0.15, 1 - cp));
      prevSide = z;
      prev = h;
      flow.sample(x, h, z, cp, travel, smooth(j / 16));
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
    path(0.945 + 0.165 * f, 0.16 + 0.34 * band, "wing");
  }
  yield* endplateFlow(flow, solution.dive, floor, -3.4, frontTyre.radius, hubHeight(frontTyre), outboard(frontTyre));
  // Trace upwash above the swept nose wing in local section coordinates.
  for (let i = 0; i < Math.ceil(count * 0.55); i++) {
    yield;
    const f = (i + 0.5) / Math.ceil(count * 0.55),
      v = 0.256 + 0.385 * f,
      base = flow.begin();
    let prev: V | undefined,
      travel = 0,
      y = 0.098 + 0.078 * f;
    for (let j = 0; j <= 113; j++) {
      const x = -5.53 + j * 0.024,
        local = x - sweep(v),
        dy = frontRise(v, 2);
      const slope = (a: number, b: number) => {
        const q = foreWing.field(a, b);
        return clamp(q.w / Math.max(q.u, 0.48), -0.42, 0.85);
      };
      y += 0.024 * slope(local - 0.012, y + 0.012 * slope(local - 0.024, y));
      const envelope = 0.071 + (flapExit - 0.052) * smooth((local + 4.595) / 0.558) + 0.055 * f;
      y = Math.max(y, envelope);
      // Inwash passes between the wishbones. The separate tyre
      // stream tubes carry the shoulder and outboard branches.
      const split = smooth((x + 4.02) / 0.6);
      const side = mix(v * frontHalf, 0.274 + 0.163 * f, split);
      const h = mix(y + floor + dy, 0.284 + 0.018 * f + floor * (0.59 - 0.3 * f) + 0.07 * foreWing.induced, split);
      const radius = frontTyre.radius;
      const front = x + 3.4;
      const clearance = wheelCenter(frontTyre) - frontTyre.width / 2 - side;
      const offset = radius + Math.max(0, clearance);
      const ratio = radius ** 2 / (front ** 2 + offset ** 2);
      const cp = clamp(
        foreWing.field(local, h - floor - dy).cp +
          split * 0.54 * ratio * ((2 * (front ** 2 - offset ** 2)) / (front ** 2 + offset ** 2) - ratio),
        -1.8,
        0.95,
      );
      if (prev) travel += Math.hypot(x - prev[0], h - prev[1], side - prev[2]) / Math.sqrt(Math.max(0.12, 1 - cp));
      prev = [x, h, side];
      const fade = 1 - smooth((x + 3.32) / 0.49);
      flow.sample(x, h, side, cp, travel, fade);
    }
    flow.end(base, true);
  }
  // The stagnation line divides the nose flow. The rising branch clears
  // the halo rail and turns outboard around the roll hoop.
  const noseLanes = Math.ceil(count / 5);
  for (let i = 0; i < noseLanes; i++) {
    yield;
    const f = (i + 0.5) / noseLanes;
    const start = flow.begin();
    let travel = 0,
      prev: V | undefined;
    for (let j = 0; j <= 148; j++) {
      const x = -4.88 + j * 0.025;
      const crown = noseProfile[j]!;
      const pillar = smooth((x + 3.2) / 0.61);
      const shoulder = smooth((x + 2.18) / 0.7);
      const z = 0.013 + 0.061 * f + 0.08 * pillar + 0.126 * shoulder;
      const y =
        floor +
        mix(crown + 0.045 + 0.075 * f + displacementChange * smooth((x + 4.3) / 1.2), 0.918 + 0.071 * f, pillar) -
        0.116 * smooth((x + 1.42) / 0.48);
      const slope = prev ? (y - prev[1]) / 0.025 : 0;
      const cp = 0.4 * bell((x + 4.59) / 0.13) - 0.31 * bell((x + 2.65) / 0.26) - 0.34 * slope * slope;
      if (prev) travel += Math.hypot(0.025, y - prev[1], z - prev[2]) / Math.sqrt(1 - cp);
      prev = [x, y, z];
      flow.sample(x, y, z, cp, travel, smooth(j / 12) * smooth((148 - j) / 14));
    }
    flow.end(start, true);
  }
  // Inboard branch of the wheel wake between the slotted floor blades.
  // Use the same camber and station spacing as the bargeboard assembly.
  for (let i = 0; i < Math.ceil(count / 5); i++) {
    yield;
    const f = (i + 0.5) / Math.ceil(count / 5);
    const start = flow.begin();
    let travel = 0,
      prev: V | undefined;
    for (let j = 0; j <= 88; j++) {
      const x = -2.98 + j * 0.015;
      const u = clamp((x + 2.71) / 0.71);
      const arch = Math.sin(pi * u);
      const z = 0.751 + 0.04 * f + 0.035 * bell((x + 2.82) / 0.16) - 0.068 * smooth((x + 2.46) / 0.72);
      const y = floor + 0.07 + 0.018 * (i % 2) + 0.009 * arch - 0.004 * smooth((x + 2.31) / 0.46);
      const deficit = 0.26 * Math.exp(-(x + 2.98) / 0.65);
      const speed = (1 - deficit) * (1 + 0.22 * arch);
      if (prev) travel += Math.hypot(0.015, y - prev[1], z - prev[2]) / speed;
      prev = [x, y, z];
      flow.sample(x, y, z, 1 - speed * speed - deficit, travel, smooth(j / 12) * smooth((88 - j) / 20));
    }
    flow.end(start, true);
  }
  // Leakage curls around the outer floor lip, then joins the low-pressure
  // channel. Keep the roll outside the laminate until it is below the deck.
  const edgeLanes = Math.ceil(count / 4);
  for (let i = 0; i < edgeLanes; i++) {
    yield;
    const start = flow.begin(),
      f = (i + 0.5) / edgeLanes;
    let prev: V | undefined,
      travel = 0;
    for (let j = 0; j <= 108; j++) {
      const x = -1.94 + j * 0.018;
      const turn = smooth((x + 1.91 - 0.28 * f) / 0.58);
      const angle = pi * turn;
      const z = mix(
        floorHalf(x) + 0.015 + 0.02 * f + 0.021 * Math.sin(angle),
        0.353 + 0.117 * f,
        smooth((x + 1.28 - 0.28 * f) / 0.75),
      );
      const h = mix(floor + floorTop(x, z) + 0.02 + 0.035 * f, (floor + deck(x, z)) * (0.36 + 0.45 * f), turn);
      const cp = mix(-0.08, floorCp(x), turn) - 0.45 * Math.sin(angle) ** 2;
      if (prev) travel += Math.hypot(0.018, h - prev[1], z - prev[2]) / Math.sqrt(Math.max(0.15, 1 - cp));
      prev = [x, h, z];
      flow.sample(x, h, z, cp, travel, smooth(j / 16) * smooth((108 - j) / 18));
    }
    flow.end(start, true);
  }
  // Approximate wake spreading and attenuation downstream of the front wing.
  function frontWake(x: number, z: number) {
    const spread = frontHalf + 0.095 * Math.max(0, x + 4.03);
    const share = (frontHalf / spread) * bell(z / spread);
    return { rise: 2 * foreWing.induced * share, deficit: foreWing.induced * foreWing.cl * share };
  }
  // Cooling stream separates at the projecting lip and terminates at the core.
  for (const s of [-1, 1])
    for (let i = 0; i < 4; i++) {
      yield;
      const base = flow.begin();
      let travel = 0;
      for (let j = 0; j <= 64; j++) {
        const x = -2.89 + j * 0.02,
          entry = smooth((x + 2.5) / 0.36),
          inside = smooth((x + 2.14) / 0.53);
        const z = s * (0.365 + 0.049 * i + 0.021 * entry + (0.036 - 0.003 * i) * inside);
        const { rise, deficit } = frontWake(x, z);
        const h = floor + 0.379 + 0.028 * i + 0.018 * entry - 0.026 * inside + rise * (x + 4.03) * 0.32 * (1 - entry);
        const speed = (1 - deficit) * (1 - 0.23 * entry - 0.36 * inside);
        travel += 0.02 / speed;
        flow.sample(x, h, z, 1 - speed * speed, travel, smooth(j / 20) * (1 - smooth(inside)));
      }
      flow.end(base);
    }
  // Trace streamlines in both directions through the open slot. Seeding
  // upstream alone misses the narrow passage between the mainplane and flaps.
  function heightAt(points: V[], x: number, fallback: number) {
    if (x < points[0]![0] || x > points[32]![0]) return fallback;
    let lo = 0,
      hi = 32;
    while (hi - lo > 1) {
      const k = (hi + lo) >> 1;
      if (points[k]![0] < x) lo = k;
      else hi = k;
    }
    const a = points[lo]!,
      b = points[hi]!;
    return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
  }
  const rearRoutes = Math.ceil(count * (0.22 + setup.opening * 0.0025));
  const frontRoutes = Math.ceil(count * 0.38);
  const routes = rearRoutes + frontRoutes;
  for (let i = 0; i < routes; i++) {
    yield;
    const front = i >= rearRoutes;
    const f = front ? (i - rearRoutes + 0.5) / frontRoutes : (i + 0.5) / rearRoutes;
    const band = (i * 0.618034 + 0.33) % 1;
    // Leave room for the inter-element links at 55% span and the rear slot stays.
    const z = front
      ? 0.182 + 0.373 * band + (band > 0.53 ? 0.032 : 0)
      : 0.163 + 0.28 * band + (band > 0.27 ? 0.036 : 0);
    const spanwise = z / frontHalf;
    const rise = front ? frontRise(spanwise, 1) : spoon(z);
    const offset = front ? sweep(spanwise) : 0;
    const localField = front ? foreWing.field : field;
    const slotSkin = (index: number, face: number) =>
      Array.from({ length: 33 }, (_, j) =>
        front
          ? frontPoint(index, j / 32, spanwise, face, 1, setup.frontOpening ?? 0)
          : rearPoint(index, j / 32, z, face, setup.opening),
      );
    const slotWalls = [slotSkin(0, 1), slotSkin(1, -1), slotSkin(1, 1), slotSkin(2, -1)];
    const second = front ? i % 2 === 1 : i % 4 === 2;
    const bottom = slotWalls[second ? 2 : 0]!,
      top = slotWalls[second ? 3 : 1]!;
    const leading = top[0]!;
    const startY = mix(heightAt(bottom, leading[0], leading[1] - 0.024) + 0.004, leading[1] - 0.004, f);
    const section = (direction: number) => {
      let x = leading[0],
        y = startY;
      const route: V[] = [];
      for (let j = 0; j < 144; j++) {
        const step = direction * (front ? 0.006 : 0.011);
        if (front && x > -3.82) break;
        const minY = heightAt(bottom, x, -Infinity) + 0.003;
        const maxY = heightAt(top, x, Infinity) - 0.003;
        y = clamp(y, minY, maxY);
        if (second && x < leading[0] - 0.067) break;
        if (!second && x > leading[0] && y > heightAt(slotWalls[3]!, x, Infinity) - 0.004) break;
        const { u, w, cp: cpLocal } = localField(x - offset, y - rise);
        const mid = localField(
          x - offset + step / 2,
          y - rise + (step * clamp(w / Math.max(0.42, u), -0.72, 0.88)) / 2,
        );
        route.push([x, y + floor, cpLocal]);
        x += step;
        y += step * clamp(mid.w / Math.max(0.42, mid.u), -0.72, 0.88);
      }
      return route;
    };
    const route = [...section(-1).reverse().slice(0, -1), ...section(1)];
    const base = flow.begin();
    let travel = 0;
    for (let j = 0; j < route.length; j++) {
      const [x, y, cp] = route[j]!;
      if (j) {
        const prev = route[j - 1]!;
        travel += Math.hypot(x - prev[0], y - prev[1]) / Math.sqrt(Math.max(0.1, 1 - cp));
      }
      const thickness = smooth(j / 14) * smooth((route.length - j - 1) / 18);
      flow.sample(x, y, z, cp, travel, thickness);
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
  }
  for (let part = 0; part <= 6; part++) {
    yield;
    const diffuser = part === 6,
      front = part < 3,
      index = part % 3;
    const opening = front ? (setup.frontOpening ?? 0) : setup.opening;
    const stations = diffuser ? diffuserFlow.edge.length - 1 : 48;
    const chordAt = (j: number) => 0.04 + (0.96 * j) / stations;
    const edge = diffuser
      ? diffuserFlow.edge
      : Array.from({ length: stations + 1 }, (_, j) => {
          const [x, y] = foil(index, chordAt(j), opening, -1, front ? frontSections : sections);
          const { u, w } = (front ? foreWing.field : field)(x, y - 0.003);
          return { x, y, speed: Math.max(0.25, Math.hypot(u, w)) };
        });
    const layer = diffuser ? diffuserFlow.layer : boundaryLayer(edge, setup.speed / 3.6, 0.01);
    const lanes = Math.ceil(count / (diffuser ? 6 : 12));
    for (let lane = 0; lane < lanes; lane++) {
      const start = flow.begin();
      const f = (lane + 0.5) / lanes;
      const [inner, outer] = floorLanes[lane % 2]!;
      const z = diffuser
        ? mix(inner + 0.022, outer - 0.024, f)
        : 0.176 + 0.265 * f + (f > 0.5 ? 0.04 : 0);
      const wall =
        diffuser || index === 0
          ? null
          : Array.from({ length: 33 }, (_, k) =>
              front
                ? frontPoint(Math.max(0, index - 1), k / 32, z / frontHalf, 1, 1, opening)
                : rearPoint(Math.max(0, index - 1), k / 32, z, 1, opening),
            );
      let travel = 0,
        lastX = 0,
        lastH = 0,
        lastWall = 0,
        lastZ = 0,
        tangent = 0,
        origin = 0,
        startX = 0;
      for (let j = 0; j <= stations; j++) {
        const point = edge[j]!;
        const [x, y, side] = diffuser
          ? [point.x, deck(point.x, z), z]
          : front
            ? frontPoint(index, chordAt(j), z / frontHalf, -1, 1, opening)
            : rearPoint(index, chordAt(j), z, -1, opening);
        const thickness = layer.stations[j]!.displacement;
        const clearance = diffuser ? Math.min(0.24 * (floor + y), 0.0025 + thickness * 0.55) : 0.0025 + 1.6 * thickness;
        const attached = y - clearance;
        if (!diffuser && j === layer.separated) {
          tangent = (y - lastWall) / (x - lastX);
          origin = attached;
          startX = x;
        }
        const detached = layer.separated >= 0 && j > layer.separated;
        const distance = detached ? x - startX : 0;
        // Continue the free shear layer from its last attached tangent.
        // Bound its envelope by the road and the adjacent blade.
        const ceiling = diffuser ? coreHeight(x, side) - floor : y;
        const streamline = diffuser
          ? ceiling - clearance
          : detached
            ? Math.min(attached, origin + tangent * distance - 0.04 * distance)
            : attached;
        const limit = wall ? heightAt(wall, x, -floor) + 0.002 : -0.85 * floor;
        const h = Math.max(limit, streamline);
        const deficit = clamp((attached - h) / (0.003 + thickness));
        const speed = (diffuser ? coreAxial(floor + ceiling) : point.speed) * (0.89 - 0.34 * deficit);
        if (j) travel += Math.hypot(x - lastX, h - lastH, side - lastZ) / speed;
        flow.sample(
          x,
          h + floor,
          side,
          diffuser ? floorCp(x) : 1 - point.speed ** 2,
          travel,
          0.76 * smooth(j / 5) * smooth((stations - j) / 6),
        );
        lastX = x;
        lastH = h;
        lastWall = y;
        lastZ = side;
      }
      flow.end(start, true);
    }
  }
  // Last, so the other particles keep their places when the flow solve lands.
  const podStart = flow.length;
  if (air) {
    let traced = podPaths.get(air);
    if (traced?.count !== count) podPaths.set(air, (traced = { count, paths: yield* tracePod(air, count) }));
    for (const { points, upper } of traced.paths) {
      yield;
      // The front wing's upwash bends the approach, and its wake arrives slower.
      const heights: number[] = [];
      let drop = 0;
      for (let k = points.length - 4; k >= 0; k -= 4) {
        const [x, y, z] = points.slice(k, k + 3) as V;
        const next = points[k + 4] ?? x;
        drop += frontWake(x, z).rise * (1 - smooth((x + 2.9) / 0.6)) * (next - x);
        const thicker = (upper ? 1 : -1) * displacementChange * smooth((x + 2.1) / 1.2) * (1 - smooth((x + 0.4) / 0.4));
        // The lowest ribbons ride over the rear wishbone, which the grid is too coarse to hold.
        const over = upper ? Math.max(0, 0.455 - y) * bell((x - 0.05) / 0.16) : 0;
        heights[k / 4] = Math.max(0.02, y + floor - drop + thicker + over);
      }
      const base = flow.begin();
      let travel = 0;
      for (let k = 0; k < points.length; k += 4) {
        const [x, , z] = points.slice(k, k + 3) as V;
        const h = heights[k / 4]!;
        const { deficit } = frontWake(x, z);
        const speed = points[k + 3]! * (1 - deficit);
        if (k) travel += Math.hypot(x - points[k - 4]!, h - heights[k / 4 - 1]!, z - points[k - 2]!) / speed;
        flow.sample(x, h, z, 1 - speed * speed - deficit, travel, smooth(k / 64));
      }
      if (points[points.length - 4]! >= 0.75) flow.downstream(wakeField);
      flow.end(base, true);
    }
  }
  const podEnd = flow.length;
  return { ...flow.finish(), podStart, podEnd };
}

// The drawn bodywork is a hollow shell with open cooling exits. For the 3D
// flow, close it with closely spaced bulkheads from the skin to the
// centreline, so no air passes through the car.
export function bulkheads(): Batch {
  const vertices: number[] = [],
    indices: number[] = [];
  function close(section: (v: number) => V, far?: (v: number) => V) {
    const steps = 32;
    const start = vertices.length / stride;
    for (let i = 0; i <= steps; i++) {
      const near = section(i / steps);
      for (const end of [near, far?.(i / steps) ?? [near[0], near[1], 0]]) vertices.push(...end, 0, 0, 0, 0, 0, 0, 1);
      if (i === steps) continue;
      const a = start + 2 * i;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  for (let i = 0; i <= 120; i++) {
    const u = mix(0.09, 0.985, i / 120);
    // Join the crown to the underside, so the scoop along the deck stays open.
    close(
      (v) => podSurface(u, v / 2, 1),
      (v) => podSurface(u, 1 - v / 2, 1),
    );
    close((v) => podSurface(u, mix(6, 11, v) / 16, 1));
    close((v) => podFoot(u, v, 1));
    // The undercut closes to less than the grid can carry. Fill it from there.
    const [along, , under, outer] = station(podStations, u) as [number, number, number, number];
    const reach = mix(Math.abs(podFoot(u, 0.5, 1)[2]), 0.94 * outer, smooth((0.175 - under) / 0.09));
    close((v) => [along, mix(floorTop(along, reach), under + 0.03, v), reach]);
    const x = mix(-1.3, -0.12, i / 120);
    close((v) => {
      const y = mix(floorTop(x, 0), 0.92, v);
      return [x, y, coverWidth(x, y)];
    });
    const ahead = mix(-4.6, -1.5, i / 120);
    const [, top, base] = sectionAtX(tub, ahead, openingStart);
    close((v) => {
      const y = mix(base!, top!, v);
      return [ahead, y, wallWidth(ahead, y)];
    });
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

// Where a vertex sits on a lifting element: chord position, table row and
// span loading. Zero marks every other surface. Rows pair the upper and
// lower faces of the movable front elements, the fixed front elements, the
// rear elements and the diveplane.
export function wingCoordinates(vertices: Float32Array) {
  const out = new Uint8Array((vertices.length / stride) * 4);
  function place(p: number, x: number, y: number, load: number, row: number, profiles: typeof sections, index: number) {
    const f = profiles[index]!;
    const angle = (f.angle * pi) / 180;
    const dx = x - f.x,
      dy = y - f.y;
    const t = (dx * Math.cos(angle) + dy * Math.sin(angle)) / f.c;
    if (t < -0.02 || t > 1.02) return;
    const h = dy * Math.cos(angle) - dx * Math.sin(angle);
    const u = clamp(t);
    const upper = foil(index, u, 0, 1, profiles),
      lower = foil(index, u, 0, -1, profiles);
    const along = (q: V) => (q[1] - f.y) * Math.cos(angle) - (q[0] - f.x) * Math.sin(angle);
    const top = along(upper),
      base = along(lower);
    if (h > top + 0.003 || h < base - 0.003) return;
    const q = (4 * p) / stride;
    out[q] = Math.round((255 * Math.acos(1 - 2 * u)) / pi);
    out[q + 1] = row + (h > (top + base) / 2 ? 0 : 1);
    out[q + 2] = Math.round(170 * load);
  }
  const shape = (v: number) => (1 - 0.4 * v ** 4) / 0.92;
  const inner = frontHalf * flapTip;
  for (let p = 0; p < vertices.length; p += stride) {
    const x = vertices[p]!,
      y = vertices[p + 1]!,
      z = Math.abs(vertices[p + 2]!);
    if (x > 0.1 && y > 0.6 && z <= span / 2 + 0.001) {
      const rise = spoon(z);
      for (let i = 2; i >= 0; i--) {
        const f = sections[i]!;
        const u = clamp((x - f.x) / f.c);
        const lift = i ? 1 : 1 + 0.82 * (1 - u) ** 2;
        place(p, x, y - rise * lift, shape(z / (span / 2)), 13 + 2 * i, sections, i);
      }
    } else if (x < -3.8 && y < 0.45 && z < 0.73) {
      const tip = tipWidth(x, y);
      const v = z <= inner ? z / frontHalf : flapTip + ((z - inner) / (tip - inner)) * (1 - flapTip);
      if (v > 1.004) continue;
      const fixed = v < flapRoot || v >= flapTip;
      for (let i = 2; i >= 0; i--) {
        const f = frontSections[i]!;
        // The shoulder stretches the chord by its own share of the position.
        let shoulder = 0;
        for (let pass = 0; i === 2 && pass < 12; pass++) {
          const u = clamp((x - sweep(v) - shoulder - f.x) / (f.c * Math.cos((f.angle * pi) / 180)));
          shoulder = 0.051 * bell((v - 0.755) / 0.163) * u * u;
        }
        const row = (i && fixed ? 7 : 1) + 2 * i;
        place(p, x - sweep(v) - shoulder, y - frontRise(v, i), shape(Math.min(v, 1)), row, frontSections, i);
      }
    } else if (x < -3.8 && y < 0.45 && z < diveTip + 0.002) {
      const root = tipWidth(x, y);
      const v = clamp((z - root) / (diveTip - root));
      place(p, x, y, (4 / pi) * Math.sqrt(1 - 0.96 * v * v), 19, [diveSection(v)], 0);
    }
  }
  return out;
}

// Pressure on both faces of every element from its panel circulation. The
// loading keeps its leading-edge form, and Riegels' factor rounds the nose.
export function wingPressures(
  { foreWing, locked, dive, field, panels, cl, induced }: ReturnType<typeof loads>,
  { opening, frontOpening = 0, speed }: Setup,
) {
  const out = new Float32Array(chordSamples * elementRows);
  const beta = Math.sqrt(1 - (speed / (3.6 * 343)) ** 2);
  const primitive = (t: number) => Math.sqrt(t * (1 - t)) + Math.asin(Math.sqrt(t));
  // Scale each wing's loading so its pressure integrates to the solved lift.
  let lift = 0,
    scale = 1;
  function element(
    row: number,
    solution: typeof foreWing,
    profiles: typeof sections,
    index: number,
    angle: number,
  ) {
    const { c, thickness } = profiles[index]!;
    const own = solution.panels.slice(10 * index, 10 * index + 10);
    const loading = own.map((p, k) => p.strength / c / (primitive((k + 1) / 10) - primitive(k / 10)));
    for (let i = 0; i < chordSamples; i++) {
      const t = clamp((1 - Math.cos((pi * i) / (chordSamples - 1))) / 2, 0.0004, 1);
      const s = clamp(10 * t - 0.5, 0, 9),
        k = Math.min(8, Math.floor(s));
      const jump = scale * mix(loading[k]!, loading[k + 1]!, s - k) * Math.sqrt((1 - t) / t);
      const [x, y] = foil(index, t, angle, 0, profiles);
      const before = foil(index, Math.max(0, t - 0.02), angle, 0, profiles),
        after = foil(index, Math.min(1, t + 0.02), angle, 0, profiles);
      const run = Math.hypot(after[0] - before[0], after[1] - before[1]);
      const { u, w } = solution.field(x, y);
      const tangential = (u * (after[0] - before[0]) + w * (after[1] - before[1])) / run;
      const mean = 1 + scale * (tangential - 1) + 1.2 * thickness;
      const slope =
        5 * thickness * (0.14845 / Math.sqrt(t) - 0.126 - 0.7032 * t + 0.8529 * t * t - 0.4144 * t ** 3);
      const step = Math.sin((pi * i) / (chordSamples - 1)) * (pi / (chordSamples - 1)) * 0.5;
      lift += (2 * mean * jump * c * step) / (1 + slope * slope) / beta;
      for (const face of [0, 1]) {
        const cp = (1 - (mean + (face - 0.5) * jump) ** 2 / (1 + slope * slope)) / beta;
        // A real nose bubble bursts before thin leading-edge peaks grow past this.
        out[(row - 1 + face) * chordSamples + i] = cp < -3 ? -3 - 3 * Math.tanh((-3 - cp) / 3) : cp;
      }
    }
  }
  function surface(row: number, solution: typeof foreWing, profiles: typeof sections, angle: number) {
    scale = 1;
    for (let pass = 0; pass < 5; pass++) {
      lift = 0;
      for (const i of profiles.keys()) element(row + 2 * i, solution, profiles, i, angle);
      if (lift * solution.cl > 0) scale *= (solution.cl * profiles.reduce((sum, f) => sum + f.c, 0)) / lift;
    }
  }
  surface(1, foreWing, frontSections, frontOpening);
  surface(7, locked, frontSections, 0);
  surface(13, { panels, field, cl, induced }, sections, opening);
  surface(19, dive[1]!, [dive[1]!.profile], 0);
  return out;
}

// Velocity each wing adds to the free stream, in its own section plane.
export function wingWash({ foreWing, field }: ReturnType<typeof loads>) {
  const [nx, ny] = washSize;
  const out = new Float32Array(2 * nx * ny * 2);
  for (const [layer, box] of washBoxes.entries())
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const { u, w } = (layer ? field : foreWing.field)(
          box.x + (box.width * (i + 0.5)) / nx,
          box.y + (box.height * (j + 0.5)) / ny,
        );
        const p = 2 * (i + nx * (j + layer * ny));
        out[p] = u - 1;
        out[p + 1] = w;
      }
  return out;
}

// Each tone sets the card's ground, top to bottom, and everything drawn
// on it. Surfaces take their own colour, or follow the ground behind them
// to sit a small step off it. Glow is the falloff inside an edge, light
// added in the dark tones and shade taken away in the light one. Base
// starts the light tone's shading below white so bright parts keep their
// form, and depth sets how far shadows and occlusion fall. Ice marks
// suction, and ember pressure and the one warm accent, in every tone.
const ember = "#ff8f45";
const tones = {
  light: {
    paperTop: "#ffffff",
    paperBottom: "#f8f8f7",
    surface: "#fdfdfc",
    ink: "#141518",
    calm: "#777b84",
    ice: "#2b7fe0",
    sand: "#a8805f",
    glow: [-0.34, -0.34, -0.34],
    follow: 0,
    base: 0.87,
    depth: 0.6,
    page: {
      scheme: "light",
      fg: "#141518",
      muted: "#62656c",
      body: "#3a3d43",
      quiet: "#00000085",
      fade: "#00000012",
      hair: "#0000001f",
      hairStrong: "#00000047",
      rim: "#ffffff",
      drop: "#00000024",
      sheen: "linear-gradient(#ffffffd9,#ffffff8c 60%,#ffffff66)",
      glass: "#ffffffe6",
      mark: "linear-gradient(#ffffff,#ffffffcc 70%)",
      markEdge: "#141518",
    },
  },
  dark: {
    paperTop: "#060607",
    paperBottom: "#161618",
    surface: "#1c1c1f",
    ink: "#f2f2f3",
    calm: "#6f727a",
    ice: "#bfe3ff",
    sand: "#ab9c92",
    glow: [0.86, 0.86, 0.86],
    follow: 0,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f2f2f3",
      muted: "#a1a3a9",
      body: "#cfd0d4",
      quiet: "#ffffff85",
      fade: "#ffffff12",
      hair: "#ffffff26",
      hairStrong: "#ffffff63",
      rim: "#ffffff1f",
      drop: "#000000b3",
      sheen: "linear-gradient(#ffffff1a,#ffffff05 60%,#ffffff00)",
      glass: "#18181ae6",
      mark: "linear-gradient(#ffffff26,#ffffff08 70%)",
      markEdge: "#ffffffb3",
    },
  },
  slate: {
    paperTop: "#2f3a5a",
    paperBottom: "#4e5a79",
    surface: "#4e5a79",
    ink: "#edf2ff",
    calm: "#7684a7",
    ice: "#bfe3ff",
    sand: "#ae9a98",
    glow: [0.84, 0.88, 1],
    follow: 1,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f2f4fa",
      muted: "#aeb6cd",
      body: "#d3d9e8",
      quiet: "#ffffff8a",
      fade: "#ffffff14",
      hair: "#ffffff2e",
      hairStrong: "#ffffff6b",
      rim: "#ffffff26",
      drop: "#161c2e66",
      sheen: "linear-gradient(#ffffff1f,#ffffff05 60%,#ffffff00)",
      glass: "#34405fd9",
      mark: "linear-gradient(#ffffff2b,#ffffff08 70%)",
      markEdge: "#ffffffa6",
    },
  },
};
type Tone = keyof typeof tones;
const toneOrder = Object.keys(tones) as Tone[];
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const rgb = (hex: string) =>
  channels(hex)
    .map((c) => c.toFixed(4))
    .join(",");
const toneColors = ["paperTop", "paperBottom", "surface", "ink", "calm", "ice", "sand"] as const;
const toneUniforms = `
uniform vec3 ${toneColors.map((name) => name + "Tone").join(",")},glowTone;
uniform float followTone,baseTone,depthTone;`;
const toneRules = toneOrder
  .map((name) => {
    const { page, paperTop, paperBottom, surface, calm, ice, sand } = tones[name];
    const { scheme, ...colors } = page;
    const variables = Object.entries({ paperTop, paperBottom, surface, calm, ice, sand, ...colors })
      .map(([key, value]) => `--${key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}:${value}`)
      .join(";");
    return `.ink-aero[data-tone=${name}]{color-scheme:${scheme};${variables}}`;
  })
  .join("\n");
const projection = `
uniform vec3 eye;
uniform vec3 across;
uniform vec3 up;
uniform vec3 forward;
uniform vec2 scale;
uniform float ride;
uniform float pitch;
uniform float time;
vec4 project(vec3 p){
  vec3 a=p-eye;
  float z=dot(a,forward);
  return vec4(scale*vec2(dot(a,across),dot(a,up)),z*1.01-.20,z);
}
uniform vec4 lightFrame;
vec3 lightSpace(vec3 p){
  return vec3((p.xz-p.y*vec2(-.44,.63)+lightFrame.xy)*lightFrame.zw,-p.y);
}
`;
// Shadow updates need only the displaced position. A depth-only pass
// avoids material evaluation and interpolation of the lighting varyings.
const articulation = `
uniform mat4 mount;
uniform mat4 joints[${jointLimit}];
uniform vec3 shift;
mat4 frameOf(float travel){
  if(travel<0.)return joints[int(-travel)-1];
  return mount;
}
`;
const shadowVertex = `#version 300 es
${projection}
layout(location=0) in vec3 pos;
layout(location=4) in float travel;
${articulation}
void main(){
  vec3 p=(frameOf(travel)*vec4(pos,1.)).xyz+shift;
  p.y+=(ride+pitch*(p.x+${-throatX}))*(travel<0.?1.:travel);
  gl_Position=vec4(lightSpace(p)*vec3(1.,1.,.75),1.);
}`;
const shadowFragment = `#version 300 es
precision highp float;
void main(){}`;
const vertex = `#version 300 es
${projection}
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in float kind;
layout(location=3) in vec2 tex;
layout(location=4) in float travel;
layout(location=5) in vec4 wing;
${articulation}
uniform int selectedGear;
out vec3 P,N;
out float lift;
out vec2 uv;
flat out int part;
out vec3 wingAt;
void main(){
  wingAt=wing.xyz*vec3(1.,255.,1.5);
  mat4 frame=frameOf(travel);
  lift=travel<0.?1.:travel;
  P=(frame*vec4(pos,1.)).xyz+shift;
  P.y+=(ride+pitch*(P.x+${-throatX}))*lift;
  N=mat3(frame)*normal;
  part=kind>50.?(int(kind)==50+selectedGear?46:41):int(kind);
  uv=tex;
  gl_Position=project(P);
}`;
// Ambient skin keeps the surface tone. Suction cools to ice and pressure
// warms to ember, and both extremes lean towards the ink.
const pressurePaint = `
vec3 pressureTint(float cp){
  float s=pressureScale(cp);
  vec3 rest=mix(surfaceTone,backdrop(),followTone);
  vec3 cool=mix(mix(rest,iceTone,smoothstep(0.,.62,-s)),inkTone,.42*smoothstep(.62,1.1,-s));
  vec3 warm=mix(mix(rest,vec3(${rgb(ember)}),smoothstep(0.,.7,s)),inkTone,.22*smoothstep(.7,1.,s));
  return s<0.?cool:warm;
}`;
const halfWing = (at: (v: number) => number) => Array.from({ length: 33 }, (_, i) => at(i / 32));
const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
${projection}
uniform vec3 shift;
uniform vec2 tireSpin;
uniform sampler2D marks;
uniform sampler2DShadow depthMap;
in vec3 P,N;
in float lift;
// Ride and pitch the shadow atlas trails the body by.
uniform vec2 shadowLag;
in vec2 uv;
flat in int part;
out vec4 color;
float sq(float a){return a*a;}
float soft(float d,float width){return exp(-sq(d/width));}
float rideAt(vec3 p){return ride+pitch*(p.x+${-throatX});}
// 1 paints the pressure field, 2 writes it out for the probe.
uniform int paintMode;
${surfacePressure({
  half: frontHalf,
  sweep: halfWing(sweep),
  rise: halfWing((v) => frontRise(v, 0)),
  rearHalf: span / 2,
  tyres: [frontTyre, rearTyre].map((tyre, i) => ({ x: i ? 0 : -3.4, height: hubHeight(tyre), radius: tyre.radius })),
  floor: floorPlan,
})}
float hash(vec2 p){
  vec3 p3=fract(p.xyx*.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float visibility(vec3 p){
  vec3 q=lightSpace(p-vec3(0.,(shadowLag.x+shadowLag.y*(p.x+${-throatX}))*lift,0.))*vec3(.5,.5,.375)+.5;
  if(any(greaterThan(abs(q.xy-.5),vec2(.49))))return 1.;
  float result=0.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)
    result+=texture(depthMap,q+vec3(vec2(i,j)*.00081,lightFrame.z>1.?-.00032:-.0011));
  return result/9.;
}
// The page gradient, sampled at this pixel: sky.x is the canvas top and
// sky.y its height as fractions of the page, sky.z the buffer height.
uniform vec3 sky;
uniform bool flaps;
uniform vec2 accent;
${toneUniforms}
vec3 backdrop(){
  float t=sky.x+(1.-gl_FragCoord.y/sky.z)*sky.y;
  return mix(paperTopTone,paperBottomTone,t);
}
${pressurePaint}
void main(){
  int k=part>=40?part:part%20;
  vec3 p=P;
  bool frontAxle=p.x< -2.;
  float hubHeight=frontAxle?${hubHeight(frontTyre)}:${hubHeight(rearTyre)};
  if(k==11){
    if(eye.y<0.||paintMode==2)discard;
    vec2 g=abs(fract(p.xz*2.+.5)-.5);
    vec2 line=1.-smoothstep(vec2(0.),fwidth(p.xz)*2.1,g);
    float fade=1.-smoothstep(.89,2.84,length(vec2(max(0.,abs(p.x+1.79)-1.54),p.z)));
    float halfWidth=frontAxle?${frontTyre.width / 2}:${rearTyre.width / 2};
    float wheelZ=frontAxle?${wheelCenter(frontTyre)}:${wheelCenter(rearTyre)};
    float contact=exp(-sq(min(abs(p.x),abs(p.x+3.4))/.244)-sq((abs(p.z)-wheelZ)/halfWidth));
    float pool=exp(-sq((p.x+1.55)/2.)-sq(p.z/.735));
    float lit=visibility(p);
    float shade=(1.-.38*(1.-lit)*(1.-smoothstep(1.4,2.6,length(vec2(p.x+1.79,p.z)))))*(1.-.5*contact)*(1.-.1*pool);
    vec3 ground=backdrop();
    vec3 tone=ground*shade+(inkTone-ground)*.035*max(line.x,line.y);
    color=vec4(tone*fade,fade);return;
  }
  vec3 v=normalize(eye-p);
  vec3 n=normalize(dot(N,N)<.0001?cross(dFdx(p),dFdy(p)):N);
  if(dot(v,n)<0.)n=-n;
  float facing=max(0.,dot(n,v));
  vec3 key=normalize(vec3(-.44,1.,.63));
  if(paintMode>0){
    // The paint hides the materials, so skip their shading.
    int region;
    float cp=surfaceCp(p,n,k,lift,region);
    if(paintMode==2){color=encodePressure(cp,region);return;}
    float ao=eye.y<0.?1.:.57+.43*smoothstep(.0,.32,p.y);
    ao*=1.-.39*soft(length(vec2(p.x,p.y-${hubHeight(rearTyre)})),.394)*soft(abs(p.z)-.54,.21);
    vec3 tint=pressureTint(cp);
    float form=(.5+.5*dot(key,n))*(1.-.1*depthTone),rim=1.-min(facing,1.);
    vec3 c=tint*(eye.y<0.?.86+.14*facing:(.8+.3*form+.05*n.y)*mix(1.,ao,.4));
    c+=glowTone*(.2*pow(rim,2.6)+.34*pow(rim,7.)+.02)*.7*tint;
    color=vec4(mix(c,inkTone,.3*isobars(cp)),1.);
    return;
  }
  vec3 r=reflect(-v,n);
  float sun=visibility(p+n*(lightFrame.z>1.?.0007:.003));
  p-=shift;
  float ao=.57+.43*smoothstep(.0,.32,p.y);
  ao*=1.-.39*soft(length(vec2(p.x,p.y-${hubHeight(rearTyre)})),.394)*soft(abs(p.z)-.54,.21);
  float z=abs(p.z);
  if(p.x< -3.79){
    ao*=1.-.39*soft(z-.715,.031)*soft(p.y-rideAt(p)-.136,.116);
    ao*=1.-.45*soft(z-.103,.038)*soft(p.x+4.356,.091)*soft(p.y-rideAt(p)-.097,.075);
  }
  ao*=1.-.39*soft(p.x+2.38,.43)*soft(z-.818,.068)*soft(p.y-rideAt(p)-.11,.09);
  ao*=1.-.34*soft(p.x+2.38,.38)*soft(z-.814,.125)*soft(p.y-rideAt(p)-.06,.055);
  ao*=1.-.58*soft(p.x+1.918,.215)*soft(z-.465,.151)*soft(p.y-rideAt(p)-.416,.105);
  ao*=1.-.35*soft(p.x+2.014,.046)*soft(z-.621,.029)*soft(p.y-rideAt(p)-.567,.025);
  ao*=1.-.32*soft(p.x+1.986,.059)*soft(z-.368,.04)*soft(p.y-rideAt(p)-.546,.035);
  ao*=1.-.43*soft(p.x+1.34,.61)*soft(z-.46,.22)*soft(p.y-rideAt(p)-.185,.21);
  ao*=1.-.41*soft(length(vec2(p.x+3.4,p.y-${hubHeight(frontTyre)})),.334)*soft(z-.61,.192);
  if(lightFrame.z>1.6&&lightFrame.w<1.)ao=mix(ao,1.,.54);
  float grain=hash(floor(gl_FragCoord.xy))-.5;
  // Every surface is one tone close to the ground. Form comes from a
  // wrapped key light and a thin falloff at grazing angles.
  float lift=.06,sheen=1.;
  if(k==2||k==9){lift=-.05;sheen=.6;}
  if(k==0||k==6||k==12||k==16){lift=.03;sheen=.9;}
  if(k==3||k==7||k==17||k==19){lift=.1;sheen=1.2;}
  if(part>=40){
    lift=part==42||part==49?.02:part==41?.14:.09;
    ao=.82+.18*smoothstep(0.,.19,p.y);
  }
  float form=(.5+.5*dot(key,n))*mix(1.-.4*depthTone,1.,sun);
  vec3 c=mix(surfaceTone,backdrop(),followTone)*(baseTone+lift+.2*(form-.55)+.06*n.y)*mix(1.,ao,.65*depthTone);
  float rim=1.-facing;
  float falloff=.2*pow(rim,2.6)+.34*pow(rim,7.);
  c+=glowTone*(falloff+.035*soft(r.y-.62,.22))*sheen*mix(.5,1.,ao);
  if(k==9){
    vec2 d=vec2(p.x< -2.?p.x+3.4:p.x,p.y-hubHeight);
    float angle=frontAxle?tireSpin.x:tireSpin.y;
    d=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*d;
    vec2 st=vec2(d.x*sign(p.z),-d.y)/.7+.5;
    c=mix(c,inkTone,.3*texture(marks,vec2(st.x,st.y*.80)).r);
  }
  if(k==10){
    float t=.5+.5*cos(uv.x*3.14159);
    c=mix(c,inkTone,.32*texture(marks,vec2(1.-uv.y,.802+.194*t)).r);
  }
  if(k==8){
    if(texture(marks,vec2(uv.x,.802+.194*(1.-uv.y))).r<.25)discard;
    c=mix(c,inkTone,.22);
  }
  if(k==5)c=mix(c,inkTone,.55);
  // The one warm note: the flap last adjusted, brightest at its trailing
  // edge and fading forward, or the engaged gear in the power unit.
  vec3 ember=vec3(${rgb(ember)});
  float warm=0.;
  if(flaps&&(k==12||k==10)){
    bool rearWing=p.x> -2.;
    float tip=smoothstep(rearWing?.45:.7,1.,uv.x);
    warm=(rearWing?accent.x*smoothstep(${(pivotX - 0.07).toFixed(3)},${(pivotX - 0.035).toFixed(3)},p.x):accent.y*.85)*tip*tip;
  }
  if(part==46)warm=1.;
  if(part==44||part==45)warm=.14;
  c=mix(c,ember*(.82+.22*facing)+vec3(.12,.1,.08)*falloff,warm);
  color=vec4(c+.008*grain,1.);
}`;

const palette = `
${toneUniforms}
// Diverging about ambient: suction cools to ice, pressure warms to ember,
// and air near ambient settles to a quiet tone close to the ground.
vec3 pressure(float cp){
  return cp<0.?mix(calmTone,iceTone,smoothstep(0.,1.36,-cp)):
    mix(calmTone,vec3(${rgb(ember)}),smoothstep(.04,.75,cp));
}`;
const dyeVertex = `#version 300 es
${projection}
${palette}
layout(location=0) in vec3 pos;
layout(location=1) in vec3 sampleData;
uniform float pixelHeight;
uniform bool volume;
uniform bool meanWake;
uniform int quiet;
uniform bool handoff;
uniform highp sampler3D motion;
uniform float cycle,gain;
// Pack x and time along texture depth, sampling strictly between cell
// centres of the same frame. The tunnel's lateral coordinate varies fastest.
vec4 residual(vec3 p,float t){
  float station=clamp((p.x-.75)*4.,0.,10.);
  vec3 cell=clamp(vec3(abs(p.z)*8.,p.y*8.,station+.5),vec3(.5),vec3(11.5,11.5,10.5));
  float frame=mod(t*5.,20.);
  vec3 uv=cell/vec3(12.,12.,220.);
  vec4 a=texture(motion,uv+vec3(0,0,floor(frame)/20.));
  vec4 b=texture(motion,uv+vec3(0,0,mod(floor(frame)+1.,20.)/20.));
  return (mix(a,b,fract(frame))*255.-128.)/127.*vec4(${motionScale.join(",")})*gain;
}
out vec3 dye;
out float distanceAlong;
out float edge;
out float fade;
void main(){
  float cp=sampleData.x;
  dye=pressure(cp);
  edge=sampleData.z;
  fade=smoothstep(-5.52,-4.39,pos.x)*(1.-smoothstep(.76,2.45,pos.x));
  distanceAlong=sampleData.y;
  vec3 location=pos;
  if((meanWake || !handoff) && pos.x>.75){
    float blend=smoothstep(.75,1.02,pos.x)*(1.-smoothstep(1.4375,1.6875,max(pos.y,abs(pos.z))));
    vec4 delta=residual(pos,cycle);
    // Short backward characteristic, trapezoidal integration of the
    // perturbation about the mean path. Preserve road and symmetry planes.
    float axial=meanWake&&!volume?cp:sqrt(max(.04,1.-cp));
    vec3 stepX=vec3(.2*axial,0,0);
    vec3 drift=.1*(delta.xyz+2.*residual(pos-stepX,cycle-.2).xyz+residual(pos-2.*stepX,cycle-.4).xyz);
    location+=blend*drift*vec3(1.,smoothstep(0.,.0625,pos.y),clamp(pos.z*16.,-1.,1.));
    cp+=blend*(meanWake&&!volume?delta.x:delta.w);
    dye=pressure(cp);
  }
  if(meanWake){
    fade=smoothstep(.75,1.02,pos.x)*(1.-smoothstep(2.52,3.25,pos.x));
    if(!volume){
      float speed=cp;
      // Slow air warms to sand; only stalled and reversed flow reaches the accent.
      float slow=1.-speed;
      dye=speed>1.?pressure(-2.72*slow):mix(mix(calmTone,sandTone,smoothstep(.05,.9,slow)),vec3(${rgb(ember)}),smoothstep(.85,1.2,slow));
      fade*=(.48+.37*smoothstep(.0,.5,abs(1.-speed)))*mix(.26,1.,smoothstep(.02,.14,abs(1.-speed)));
    }else fade*=.6;
  }else if(volume){
    fade*=.19+.56*smoothstep(.06,.52,abs(cp));
  }else{
    if(!handoff)fade=.78*smoothstep(-5.52,-4.39,pos.x)*(1.-smoothstep(2.52,3.25,pos.x));
  }
  if(!volume || meanWake){
    // Synthetic sub-grid mixing, distinct from the solved residual. A
    // cross-plane streamfunction gives paired lateral and vertical motion.
    // Integer harmonics stay continuous when the particle clock wraps.
    float wheel=pos.x< -1.7?pos.x+3.4:pos.x;
    float centre=pos.x< -1.7?${wheelCenter(frontTyre)}:${wheelCenter(rearTyre)};
    float lateral=abs(pos.z)-centre;
    float spread=.20+.085*max(wheel,0.);
    float tyre=smoothstep(.37,.95,wheel)*(1.-smoothstep(1.75,3.65,wheel))
      *exp(-pow(abs(lateral)/spread,2.))*(1.-smoothstep(.42,.87,pos.y));
    if(pos.x< -1.7)tyre*=smoothstep(.88,.96,abs(pos.z));
    float phase=6.2831853*(wheel*1.38-time)/${phasePeriod};
    float side=sign(pos.z);
    if(tyre>.0001){
      // Different wavelengths convect together at 0.72 free-stream speed.
      // Take the curl of each mode before tapering the sheet at its edges.
      vec4 wave=vec4(9.,17.,29.,47.)*phase+side*vec4(1.,-2.,1.7,.4)
        +vec4(4.,-7.,12.,20.)*pos.y+vec4(3.,8.,-14.,23.)*lateral;
      vec4 modes=sin(wave)*vec4(.010,.003,.0012,.0004);
      vec2 curl=vec2(dot(modes,vec4(3.,8.,-14.,23.)),dot(modes,vec4(-4.,7.,-12.,-20.))*side);
      location.yz+=tyre*curl*vec2(smoothstep(.03,.16,pos.y),smoothstep(.0,.25,abs(pos.z)));
      if(!meanWake)fade=max(fade,tyre*(1.-smoothstep(2.25,3.6,wheel)))*(1.+.24*tyre);
    }
    float tip=smoothstep(.58,1.22,pos.x)*smoothstep(.45,.78,pos.y)*(1.-smoothstep(.04,.18,abs(abs(pos.z)-.55)));
    if(tip>0.){
      float angle=6.2831853*(pos.x*1.12-time)/${phasePeriod};
      location.yz+=.011*tip*vec2(sin(39.*angle+side)+.41*sin(83.*angle),cos(47.*angle+side));
    }
  }
  if(handoff&&!meanWake){
    fade*=1.-smoothstep(.75,1.02,pos.x);
    if(!volume){dye=calmTone;fade*=.33;}
  }
  if(quiet>0){dye=vec3(.55,.62,.7);fade*=quiet>1?.18:.32;}
  // Paths are traced around the level car. Shear them with the pitched body.
  // Fade the shear out ahead of the nose, behind the gearbox and at the road.
  float onCar=smoothstep(-5.6,-4.9,location.x)*(1.-smoothstep(.8,1.5,location.x))*smoothstep(0.,.04,location.y);
  location.y+=pitch*(location.x+${-throatX})*onCar;
  gl_Position=project(location);
  vec2 normal=normalize(vec2(-up.x,across.x+.0001));
  float width=clamp(.0105/scale.y,.0035,.011);
  float pixels=width*scale.y*pixelHeight/(2.*gl_Position.w);
  float halfWidth=max(.95,pixels);
  fade*=min(1.,pixels/halfWidth);
  gl_Position.xy+=normal*edge*halfWidth*2.*gl_Position.w/pixelHeight*vec2(scale.x/scale.y,1.);
}`;
const dyeFragment = `#version 300 es
precision highp float;
in vec3 dye;
in float distanceAlong,edge,fade;
uniform float time;
uniform highp sampler2D sceneDepth;
uniform bool hardwareDepth;
out vec4 color;
void main(){
  float advected=(distanceAlong-time)*${particleRate};
  float cell=mod(floor(advected),256.);
  float noise=fract(cell*.61803399+fract(cell*.037)*cell);
  float delta=fract(advected)-(.5+.345*noise);
  float aa=clamp(fwidth(advected)*.55,.018,.135);
  float head=1.-smoothstep(.025,.052+aa,abs(delta));
  float tail=smoothstep(-.49,0.,delta)*(1.-smoothstep(0.,.035+aa,delta));
  float radial=1.-smoothstep(.09,1.,abs(edge));
  float intensity=smoothstep(.055,.31,fract(noise*13.73));
  float alpha=(.126+intensity*(.54*tail+.33*head))*fade*radial;
  if(alpha<.004)discard;
  if(!hardwareDepth&&gl_FragCoord.z>texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r)discard;
  color=vec4(dye*alpha,alpha);
}`;

// Contours come from the resolved depth, like a pencil following a form:
// inked where a surface stands in front of something farther away, and
// fainter where the surface folds. The road and the empty ground draw none.
const contourFragment = `#version 300 es
precision highp float;
${projection}
uniform sampler2D image;
uniform highp sampler2D sceneDepth;
uniform int reach;
uniform int stride;
${toneUniforms}
out vec4 color;
const float far=1e4;
ivec2 size;
// The camera never rolls, so height along a ray depends on the row alone.
float distanceAt(ivec2 q){
  q=clamp(q,ivec2(0),size-1);
  float d=texelFetch(sceneDepth,q,0).r;
  if(d>=1.)return far;
  float row=(float(q.y)+.5)/float(size.y)*2.-1.;
  float z=.2/(2.01-2.*d);
  // Resolved depth loses precision with distance, so the road's tolerance grows with it.
  return eye.y+z*(forward.y+up.y*row/scale.y)<.0015+.0012*z?far:z;
}
float c,gap;
float farther(ivec2 q){return smoothstep(gap,2.*gap,distanceAt(q)-c);}
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy);
  size=textureSize(sceneDepth,0);
  vec4 base=texelFetch(image,q,0);
  c=distanceAt(q);
  if(c>=far){color=base;return;}
  gap=.03*c;
  float edge=.3*(farther(q+ivec2(1,0))+farther(q+ivec2(-1,0))+farther(q+ivec2(0,1))+farther(q+ivec2(0,-1)))
    +.2*(farther(q+ivec2(1,1))+farther(q+ivec2(-1,-1))+farther(q+ivec2(1,-1))+farther(q+ivec2(-1,1)));
  float east=distanceAt(q+ivec2(reach,0)),west=distanceAt(q-ivec2(reach,0));
  float north=distanceAt(q+ivec2(0,reach)),south=distanceAt(q-ivec2(0,reach));
  edge+=.2*(smoothstep(gap,2.*gap,east-c)+smoothstep(gap,2.*gap,west-c)+smoothstep(gap,2.*gap,north-c)+smoothstep(gap,2.*gap,south-c));
  float fold=0.;
  if(max(east,west)<far)fold=abs(east+west-2.*c)/c;
  if(max(north,south)<far)fold=max(fold,abs(north+south-2.*c)/c);
  // A soft falloff inside the outline: a golden-angle spiral of taps
  // finds nearby farther surfaces without the rings a fixed pattern leaves.
  // While a flap is dragged every third tap stands in for the full set.
  float glow=0.,weight=0.;
  float turn=6.2831*fract(52.98*fract(.0671*gl_FragCoord.x+.00584*gl_FragCoord.y));
  for(int i=0;i<6;i+=stride){
    float radius=float(reach)*(1.6+float(i)),angle=2.39996*float(i)+turn,w=1.-float(i)/7.;
    glow+=farther(q+ivec2(round(radius*vec2(cos(angle),sin(angle)))))*w;
    weight+=w;
  }
  glow*=3.857/weight;
  float line=max(min(1.,edge*1.6),.5*smoothstep(.0035,.011,fold));
  vec3 lit=base.rgb+glowTone*base.a*.065*glow;
  color=vec4(mix(lit,inkTone*base.a,.92*line),base.a);
}`;
function graphics() {
  const page = document.createElement("canvas");
  page.width = 1024;
  page.height = 1280;
  const ctx = page.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.translate(512, 512);
  for (const radius of [383, 455]) {
    ctx.lineWidth = radius === 383 ? 4 : 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, tau);
    ctx.stroke();
  }
  for (let j = 0; j < 2; j++) {
    ctx.save();
    ctx.rotate(0.24 + j * pi);
    const word = j ? "R A C I N G" : "S L I C K   •   2 6";
    ctx.font = "italic 900 54px Arial";
    for (let i = 0; i < word.length; i++) {
      ctx.save();
      ctx.rotate((i - (word.length - 1) / 2) * 0.092);
      ctx.fillText(word[i]!, 0, -419);
      ctx.restore();
    }
    for (let i = 0; i < 6; i++) {
      ctx.rotate(0.045);
      ctx.fillRect(392, -79, 48, 8);
    }
    ctx.restore();
  }
  ctx.restore();
  ctx.translate(512, 1149);
  ctx.scale(1, 1.55);
  ctx.font = "italic 900 110px Arial";
  ctx.fillText("A E R O   /   2 6", 0, 0);
  return page;
}

type View = { target: number; yaw: number; pitch: number; zoom: number };
const home: View = { target: -1.86, yaw: -0.57, pitch: 0.255, zoom: 0.594 };
const views = {
  Full: home,
  Volume: home,
  Front: { target: -4.03, yaw: -1.18, pitch: 0.376, zoom: 1.31 },
  Bargeboard: { target: -2.34, yaw: -0.29, pitch: 0.196, zoom: 1.4 },
  Sidepod: { target: -1.39, yaw: -0.38, pitch: 0.145, zoom: 1.24 },
  Rear: { target: -0.36, yaw: 0.684, pitch: 0.219, zoom: 1 },
  Floor: { target: -1.86, yaw: 0.36, pitch: -0.98, zoom: 0.62 },
  Wake: { target: 1.32, yaw: 0.22, pitch: 0.78, zoom: 0.88 },
};
type Settings = Setup & {
  // Loaded rise per metre downstream, in metres.
  pitch: number;
  drive: Drive | null;
  focus: keyof typeof views;
  view: View;
  density: number;
  pressure: boolean;
  show: boolean;
  vortices: boolean;
  paused: boolean;
  scrubbing: boolean;
  accent: "rear" | "front";
  tone: Tone;
  traces: number;
  playback: number;
  progress: number;
};
type Batch = { vertices: number[] | Float32Array; indices: number[] | Uint32Array };
const frontCutoff = 0.3,
  rearCutoff = 0.69;
// The colour pass and full shadow update use the original index order.
// Append only triangles that can enter each wing's shadow scissor for
// any ride height. Keep triangles spanning a cut in both relevant draws.
export function shadowRanges({ vertices, indices }: Batch) {
  const combined = new Uint32Array(indices.length * 3);
  combined.set(indices);
  let tail = indices.length;
  const lightX = (k: number, ride: number) => {
    const p = indices[k]! * stride;
    return 0.5 + 0.1605 * (vertices[p]! + 0.44 * (vertices[p + 1]! + ride * vertices[p + 9]!) + 1.78);
  };
  const append = (i: number) => {
    combined[tail++] = indices[i]!;
    combined[tail++] = indices[i + 1]!;
    combined[tail++] = indices[i + 2]!;
  };
  for (let i = 0; i < indices.length; i += 3) {
    if (Math.min(lightX(i, 0.018), lightX(i + 1, 0.018), lightX(i + 2, 0.018)) <= frontCutoff + 0.001) append(i);
  }
  const split = tail - indices.length;
  for (let i = 0; i < indices.length; i += 3) {
    if (Math.max(lightX(i, 0.095), lightX(i + 1, 0.095), lightX(i + 2, 0.095)) >= rearCutoff - 0.001) append(i);
  }
  return { indices: combined.subarray(0, tail), split };
}

// A moving dye phase needs only the resolved colour and depth. Keep MSAA on
// the hard edges of the body and sample the depth when compositing traces.
function frozenScene(gl: WebGL2RenderingContext) {
  const target = gl.createFramebuffer(),
    resolved = gl.createFramebuffer(),
    final = gl.createFramebuffer();
  const finalImage = gl.createTexture(),
    finalZ = gl.createTexture();
  const rgba = gl.createRenderbuffer(),
    depth = gl.createRenderbuffer();
  const image = gl.createTexture(),
    z = gl.createTexture();
  let width = 0,
    height = 0;
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  function attach(
    buffer: WebGLRenderbuffer | null,
    texture: WebGLTexture | null,
    format: number,
    slot: number,
    type: number,
    layout: number,
  ) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, texture, 0);
  }
  function copy(mask: number) {
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, mask, gl.NEAREST);
  }
  return {
    resize() {
      if (width === gl.drawingBufferWidth && height === gl.drawingBufferHeight) return false;
      width = gl.drawingBufferWidth;
      height = gl.drawingBufferHeight;
      gl.activeTexture(gl.TEXTURE2);
      attach(rgba, image, gl.RGBA8, gl.COLOR_ATTACHMENT0, gl.UNSIGNED_BYTE, gl.RGBA);
      attach(depth, z, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, gl.UNSIGNED_INT, gl.DEPTH_COMPONENT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, final);
      for (const [texture, format, slot, type, layout] of [
        [finalImage, gl.RGBA8, gl.COLOR_ATTACHMENT0, gl.UNSIGNED_BYTE, gl.RGBA],
        [finalZ, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, gl.UNSIGNED_INT, gl.DEPTH_COMPONENT],
      ] as const) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, texture, 0);
      }
      gl.bindTexture(gl.TEXTURE_2D, z);
      return true;
    },
    begin(orbit: boolean) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, orbit ? resolved : target);
      gl.enable(gl.DEPTH_TEST);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
    resolve() {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved);
      // WebKit can lose the colour when one blit resolves both.
      copy(gl.COLOR_BUFFER_BIT);
      copy(gl.DEPTH_BUFFER_BIT);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target);
    },
    restore() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.activeTexture(gl.TEXTURE1);
      gl.depthFunc(gl.ALWAYS);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
    },
    // Bind the finished colour and depth on units 5 and 6 for the contour
    // pass, resolving the multisampled target into its own pair first.
    present(multisampled = false) {
      if (multisampled) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, final);
        copy(gl.COLOR_BUFFER_BIT);
      copy(gl.DEPTH_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, multisampled ? finalImage : image);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, multisampled ? finalZ : z);
      gl.activeTexture(gl.TEXTURE1);
    },
    dispose() {
      gl.deleteFramebuffer(target);
      gl.deleteFramebuffer(resolved);
      gl.deleteFramebuffer(final);
      gl.deleteTexture(finalImage);
      gl.deleteTexture(finalZ);
      gl.deleteRenderbuffer(rgba);
      gl.deleteRenderbuffer(depth);
      gl.deleteTexture(image);
      gl.deleteTexture(z);
    },
  };
}

function* voxelize(parts: Batch[], ride: number, dims: number[], spacing: number[], start: number[]) {
  const nx = dims[0]!,
    ny = dims[1]!,
    nz = dims[2]!,
    xy = nx * ny;
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0];
  // Triangle-box separating axes in grid space. Conservatively seal every
  // cell touched by a panel, including sub-cell wing and suspension skins.
  const solid = new Uint8Array(nx * ny * nz);
  const lo = [0, 0, 0],
    hi = [0, 0, 0];
  function mark() {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.max(0, Math.ceil(Math.min(a[k]!, b[k]!, c[k]!) - 0.5));
      hi[k] = Math.min(dims[k]! - 1, Math.floor(Math.max(a[k]!, b[k]!, c[k]!) + 0.5));
      if (lo[k]! > hi[k]!) return;
    }
    const ux = b[0]! - a[0]!,
      uy = b[1]! - a[1]!,
      uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!,
      vy = c[1]! - a[1]!,
      vz = c[2]! - a[2]!;
    function outside(x: number, y: number, z: number, i: number, j: number, k: number) {
      const r = 0.5 * (Math.abs(x) + Math.abs(y) + Math.abs(z));
      const p = (a[0]! - i) * x + (a[1]! - j) * y + (a[2]! - k) * z;
      const q = p + ux * x + uy * y + uz * z,
        t = p + vx * x + vy * y + vz * z;
      return Math.min(p, q, t) > r || Math.max(p, q, t) < -r;
    }
    function misses(x: number, y: number, z: number, i: number, j: number, k: number) {
      return outside(0, z, -y, i, j, k) || outside(-z, 0, x, i, j, k) || outside(y, -x, 0, i, j, k);
    }
    for (let k = lo[2]!; k <= hi[2]!; k++)
      for (let j = lo[1]!; j <= hi[1]!; j++)
        for (let i = lo[0]!; i <= hi[0]!; i++) {
          const index = i + j * nx + k * xy;
          if (solid[index] || outside(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, i, j, k)) continue;
          if (
            !misses(ux, uy, uz, i, j, k) &&
            !misses(vx, vy, vz, i, j, k) &&
            !misses(vx - ux, vy - uy, vz - uz, i, j, k)
          )
            solid[index] = 1;
        }
  }
  for (const { vertices, indices } of parts) {
    const read = (out: number[], i: number) => {
      const p = indices[i]! * 10;
      out[0] = (vertices[p]! - start[0]!) / spacing[0]! - 0.5;
      out[1] = (vertices[p + 1]! + ride * 0.001 * vertices[p + 9]!) / spacing[1]! - 0.5;
      out[2] = vertices[p + 2]! / spacing[2]! - 0.5;
    };
    for (let i = 0; i < indices.length; i += 3) {
      if (i % 12288 === 0) yield;
      if (vertices[10 * indices[i]! + 6]! % 20 === 11) continue;
      read(a, i);
      read(b, i + 1);
      read(c, i + 2);
      if (Math.max(a[2]!, b[2]!, c[2]!) < -0.5) continue;
      mark();
    }
  }
  return solid;
}

export function tunnelMask(ride: number, front: number, rear: number) {
  const model = geometry();
  model.chassis();
  model.flaps(rear, front);
  const it = voxelize([model], ride, [160, 32, 32], [0.0625, 0.0625, 0.0625], [-5.5, 0, 0]);
  let result = it.next();
  while (!result.done) result = it.next();
  const mask = result.value;
  for (let p = 0; p < mask.length; p++) {
    const x = ((p % 160) + 0.5) / 16 - 5.5,
      y = ((Math.floor(p / 160) % 32) + 0.5) / 16,
      z = (Math.floor(p / 5120) + 0.5) / 16;
    const tyre = x < -2 ? frontTyre : rearTyre;
    if (
      (mask[p] || Math.hypot(x < -2 ? x + 3.4 : x, y - hubHeight(tyre)) < tyre.radius) &&
      Math.abs(z - wheelCenter(tyre)) < tyre.width / 2 + 0.032 &&
      Math.hypot(x < -2 ? x + 3.4 : x, y - hubHeight(tyre)) < tyre.radius + 0.05
    )
      mask[p] = 2;
  }
  return mask;
}

// Finite-volume potential flow on a symmetric half tunnel. Each solid face
// has zero normal flux. Only the exterior field is used for visualization.
export function* volumeFlow(parts: Batch[], ride: number, count: number, raster = voxelize) {
  const nx = 112,
    ny = 96,
    nz = 28,
    xy = nx * ny,
    n = xy * nz;
  const spacing = [0.07, 0.0175, 0.07],
    start = [-5.53, 0, 0],
    dims = [nx, ny, nz];
  const links = new Int32Array(n * 6),
    phi = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    const x = p % nx,
      y = Math.floor(p / nx) % ny,
      z = Math.floor(p / xy);
    phi[p] = x;
    links[6 * p] = x ? p - 1 : p;
    links[6 * p + 1] = x < nx - 1 ? p + 1 : p;
    links[6 * p + 2] = y ? p - nx : p;
    links[6 * p + 3] = y < ny - 1 ? p + nx : p;
    links[6 * p + 4] = z ? p - xy : p;
    links[6 * p + 5] = z < nz - 1 ? p + xy : p;
    if ((p & 16383) === 0) yield;
  }
  const solid = yield* raster(parts, ride, dims, spacing, start);
  for (let p = 0; p < n; p++) {
    if (p % 16384 === 0) yield;
    for (let k = 0; k < 6; k++) if (solid[links[p * 6 + k]!]) links[p * 6 + k] = p;
  }
  // Only solve cells connected to the inlet. Sealed cavities have an
  // arbitrary potential and must not govern convergence in the exterior.
  const open = new Uint8Array(n),
    queue = new Int32Array(n);
  let tail = 1;
  open[0] = 1;
  for (let head = 0; head < tail; head++) {
    if (head % 16384 === 0) yield;
    const base = queue[head]! * 6;
    for (let k = 0; k < 6; k++) {
      const q = links[base + k]!;
      if (!open[q]) {
        queue[tail++] = q;
        open[q] = 1;
      }
    }
  }
  const inv = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    if (p % 16384 === 0) yield;
    let diagonal = 0;
    for (let k = 0; k < 6; k++) if (links[p * 6 + k] !== p) diagonal += k === 2 || k === 3 ? 16 : 1;
    inv[p] = open[p] && diagonal ? 1 / diagonal : 0;
  }
  // Fixed potential at the two ends. Reflecting walls, road and body.
  // The vertical second derivative carries sixteen times the horizontal weight.
  let residual = Infinity,
    iterations = 0;
  for (; iterations < 1200 && residual > 0.0002; iterations++) {
    residual = 0;
    for (let row = 0; row < n; row += nx) {
      if (row % (nx * 512) === 0) yield;
      for (let p = row + 1; p < row + nx - 1; p++) {
        const i = p * 6;
        const error =
          (phi[links[i]!]! +
            phi[links[i + 1]!]! +
            16 * (phi[links[i + 2]!]! + phi[links[i + 3]!]!) +
            phi[links[i + 4]!]! +
            phi[links[i + 5]!]! -
            36 * phi[p]!) *
          inv[p]!;
        phi[p]! += 1.978 * error;
        residual = Math.max(residual, Math.abs(error));
      }
    }
  }
  // Reconstruct each component from its two face fluxes. Integrate the
  // resulting linear ODE exactly to the next cell face, including travel time.
  let inlet = 0,
    outlet = 0;
  for (let j = 0; j < n; j += nx) {
    inlet += phi[j + 1]! - phi[j]!;
    outlet += phi[j + nx - 1]! - phi[j + nx - 2]!;
  }
  const imbalance = Math.abs(outlet - inlet) / inlet;
  const normalization = (ny * nz) / inlet;
  const paths: number[][] = [];
  for (let lane = 0; lane < count * 5; lane++) {
    if (lane % 8 === 0) yield;
    const pos = [1.001, 0.24 + 66 * ((lane * 0.618033989 + 0.23) % 1), 0.14 + 15.8 * ((lane + 0.5) / (count * 5))];
    // Seed a near-road rake as well, even with the minimum trace budget.
    if (lane % 15 === 0) pos[1] = 0.45;
    const path: number[] = [],
      speed = [0, 0, 0],
      gradient = [0, 0, 0];
    let travel = 0;
    for (let j = 0; j < 240; j++) {
      const p = Math.floor(pos[0]!) + nx * Math.floor(pos[1]!) + xy * Math.floor(pos[2]!);
      let duration = Infinity,
        axis = -1,
        cp = 1;
      for (let k = 0; k < 3; k++) {
        const scale = normalization * (k === 1 ? 4 : 1);
        const low = (phi[p]! - phi[links[6 * p + 2 * k]!]!) * scale;
        const high = (phi[links[6 * p + 2 * k + 1]!]! - phi[p]!) * scale;
        const fraction = pos[k]! - Math.floor(pos[k]!);
        const velocity = low + (high - low) * fraction;
        cp -= velocity * velocity;
        speed[k] = velocity / spacing[k]!;
        gradient[k] = (high - low) / spacing[k]!;
        const face = velocity > 0 ? high : low;
        if (face * velocity <= 0) continue;
        const t =
          Math.abs(gradient[k]!) < 1e-8
            ? ((velocity > 0 ? 1 : 0) - fraction) / speed[k]!
            : Math.log(face / velocity) / gradient[k]!;
        if (t < duration) {
          duration = t;
          axis = k;
        }
      }
      const x = start[0]! + pos[0]! * spacing[0]!;
      if (!path.length || travel - path[path.length - 1]! > 0.0001)
        path.push(x, pos[1]! * spacing[1]!, pos[2]! * spacing[2]!, cp, travel);
      if (axis < 0 || duration > 1 || pos[0]! >= nx - 2 || pos[0]! < 1 || travel > 14) break;
      for (let k = 0; k < 3; k++) {
        const g = gradient[k]!;
        pos[k]! += speed[k]! * (Math.abs(g) < 1e-8 ? duration : Math.expm1(g * duration) / g);
      }
      pos[axis] = Math.round(pos[axis]!) + Math.sign(speed[axis]!) * 1e-6;
      travel += duration;
    }
    paths.push(path);
  }
  return { paths, residual, iterations, imbalance, cells: n };
}

type VolumeResult = ReturnType<typeof volumeFlow> extends Generator<void, infer T, unknown> ? T : never;
// The volume grid is 17.5 mm tall. Ride steps under a third of a cell
// barely change its solid cells, and the drawn paths shear with the
// pitched body.
const volumeRide = (ride: number) => Math.round(ride / 5) * 5;
function renderer(gl: WebGL2RenderingContext, status: HTMLElement, tags: HTMLElement) {
  const solid = linkProgram(gl, vertex, fragment),
    flow = linkProgram(gl, dyeVertex, dyeFragment);
  const vortexProgram = linkProgram(gl, vortexVertex(projection, -throatX), vortexFragment);
  const shadowProgram = linkProgram(gl, shadowVertex, shadowFragment);
  const cover = `#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
  const contour = linkProgram(gl, cover, contourFragment);
  const backdrop = linkProgram(
    gl,
    cover,
    `#version 300 es
precision highp float;
uniform highp sampler2D sceneDepth;
uniform sampler2D exterior;
out vec4 color;
void main(){
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  gl_FragDepth=texelFetch(sceneDepth,pixel,0).r;
  color=texelFetch(exterior,pixel,0);
}`,
  );
  if (!solid || !flow || !vortexProgram || !shadowProgram || !backdrop || !contour) {
    gl.deleteProgram(contour);
    gl.deleteProgram(vortexProgram);
    gl.deleteProgram(solid);
    gl.deleteProgram(flow);
    gl.deleteProgram(shadowProgram);
    gl.deleteProgram(backdrop);
    return null;
  }
  const names = [
    "volume",
    "meanWake",
    "quiet",
    "cycle",
    "motion",
    "gain",
    "handoff",
    "eye",
    "up",
    "across",
    "forward",
    "scale",
    "ride",
    "pitch",
    "time",
    "hardwareDepth",
    "sceneDepth",
    "pixelHeight",
    "marks",
    "depthMap",
  ] as const;
  const history = gl.createTexture();
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_3D, history);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 12, 12, 220, 0, gl.RGBA, gl.UNSIGNED_BYTE, motionField());
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  const cache = frozenScene(gl);
  gl.useProgram(backdrop);
  gl.uniform1i(gl.getUniformLocation(backdrop, "sceneDepth"), 2);
  gl.uniform1i(gl.getUniformLocation(backdrop, "exterior"), 4);
  gl.useProgram(contour);
  gl.uniform1i(gl.getUniformLocation(contour, "image"), 5);
  gl.uniform1i(gl.getUniformLocation(contour, "sceneDepth"), 6);
  const contourUniforms = uniformsOf(gl, contour, [...names, "reach", "stride"]);
  const shadowRide = gl.getUniformLocation(shadowProgram, "ride");
  const shadowPitch = gl.getUniformLocation(shadowProgram, "pitch");
  const model = uniformsOf(gl, solid, names),
    air = uniformsOf(gl, flow, names);
  function mesh(layout: number[], mode: number = gl.TRIANGLES) {
    const vao = gl.createVertexArray(),
      vbo = gl.createBuffer(),
      ibo = gl.createBuffer(),
      extra = gl.createBuffer();
    let count = 0;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    let offset = 0;
    const bytes = 4 * layout.reduce((a, b) => a + b, 0);
    layout.forEach((size, k) => {
      gl.vertexAttribPointer(k, size, gl.FLOAT, false, bytes, offset);
      gl.enableVertexAttribArray(k);
      offset += 4 * size;
    });
    return {
      upload(data: Batch) {
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          data.vertices instanceof Float32Array ? data.vertices : new Float32Array(data.vertices),
          gl.STATIC_DRAW,
        );
        gl.bufferData(
          gl.ELEMENT_ARRAY_BUFFER,
          data.indices instanceof Uint32Array ? data.indices : new Uint32Array(data.indices),
          gl.STATIC_DRAW,
        );
        count = data.indices.length;
      },
      // One more attribute from its own buffer: chord, row and load bytes.
      attach(bytes: Uint8Array) {
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, extra);
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
        gl.vertexAttribPointer(layout.length, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        gl.enableVertexAttribArray(layout.length);
      },
      update(vertices: Float32Array) {
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
      },
      draw(start = 0, end = count) {
        gl.bindVertexArray(vao);
        gl.drawElements(mode, end - start, gl.UNSIGNED_INT, start * 4);
      },
      dispose() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(vbo);
        gl.deleteBuffer(ibo);
        gl.deleteBuffer(extra);
      },
    };
  }
  const vortexRenderer = vortexPass(gl, vortexProgram, mesh([3, 3, 4], gl.TRIANGLE_STRIP));
  const swirl = uniformsOf(gl, vortexProgram, names);
  const wakeMesh = mesh([3, 3], gl.TRIANGLE_STRIP);
  let wakeKey = "";
  const body = mesh([3, 3, 1, 2, 1]),
    wingMesh = mesh([3, 3, 1, 2, 1]),
    traces = mesh([3, 3], gl.TRIANGLE_STRIP);
  const pack = (part: Batch) => ({ vertices: new Float32Array(part.vertices), indices: new Uint32Array(part.indices) });
  let panels: Panel[];
  const corners = [true, false].flatMap((front) => [-1, 1].map((side) => runningFrames(front, side)));
  let axleParts: AxleRange[];
  let chassis: Batch;
  const unitMesh = mesh([3, 3, 1, 2, 1]);
  let unit: ReturnType<typeof prepareUnit> | undefined;
  function prepareUnit() {
    const car = geometry();
    const result = car.powerUnit();
    for (let i = 9; i < car.vertices.length; i += stride) car.vertices[i] = -1 - car.vertices[i]!;
    car.suspension();
    unitMesh.upload(car);
    car.vertices.length = car.indices.length = 0;
    return { ...result, mounts: car.axleParts };
  }
  const tireSpin = gl.getUniformLocation(solid, "tireSpin");
  const shadowLag = gl.getUniformLocation(solid, "shadowLag");
  const sky = gl.getUniformLocation(solid, "sky"),
    flapsDrawn = gl.getUniformLocation(solid, "flaps"),
    accentWeights = gl.getUniformLocation(solid, "accent");
  const accent = { rear: 1, front: 0 };
  let tone: Tone | null = null;
  const toned = [solid, flow, contour];
  function setTone(next: Tone) {
    if (next === tone) return;
    tone = next;
    const values = tones[next];
    for (const program of toned) {
      gl.useProgram(program);
      for (const name of toneColors)
        gl.uniform3fv(gl.getUniformLocation(program, name + "Tone"), channels(values[name]));
      gl.uniform3fv(gl.getUniformLocation(program, "glowTone"), values.glow);
      gl.uniform1f(gl.getUniformLocation(program, "followTone"), values.follow);
      gl.uniform1f(gl.getUniformLocation(program, "baseTone"), values.base);
      gl.uniform1f(gl.getUniformLocation(program, "depthTone"), values.depth);
    }
  }
  const contoured = gl.createFramebuffer(),
    contourImage = gl.createTexture();
  let stale = true,
    rough = false,
    dirty: [number, number, number, number] | null = null;
  const contourReach = () => Math.max(2, Math.round(1.3 * Math.min(devicePixelRatio, 1.65)));
  const selectedGear = gl.getUniformLocation(solid, "selectedGear");
  const motionUniforms = [solid, shadowProgram].map((program) => ({
    mount: gl.getUniformLocation(program, "mount"),
    ride: gl.getUniformLocation(program, "ride"),
    pitch: gl.getUniformLocation(program, "pitch"),
    lightFrame: gl.getUniformLocation(program, "lightFrame"),
    joints: gl.getUniformLocation(program, "joints[0]"),
    shift: gl.getUniformLocation(program, "shift"),
  }));
  for (const [i, program] of [solid, shadowProgram].entries()) {
    gl.useProgram(program!);
    gl.uniformMatrix4fv(motionUniforms[i]!.mount, false, identityFrame);
  }
  let crank = 0,
    shaft = 0,
    turboAngle = 0,
    turboRPM = 72000,
    spread = 0,
    lateralFocus = 0,
    centre = 0.44,
    exhaustView = 0,
    shownRide = -1,
    shownPitch = 0,
    lastPitch = 0;
  let shadowStart: number, shadowSplit: number;
  const wings = wingBuffer();
  const flaps = { vertices: wings.vertices, indices: wings.indices };
  wingMesh.upload(flaps);
  {
    const car = geometry();
    car.chassis();
    panels = car.panels;
    axleParts = car.axleParts;
    chassis = pack(car);
    const shadow = shadowRanges(chassis);
    shadowStart = chassis.indices.length;
    shadowSplit = shadowStart + shadow.split;
    body.upload({ vertices: chassis.vertices, indices: shadow.indices });
  }
  const paintMode = gl.getUniformLocation(solid, "paintMode"),
    solvedAmount = gl.getUniformLocation(solid, "solved"),
    floorField = gl.getUniformLocation(solid, "floorField[0]");
  const airflow = carFlow([chassis, bulkheads()], voxelize);
  function sampler(name: string, unit: number, target: number) {
    const texture = gl.createTexture();
    gl.useProgram(solid);
    gl.uniform1i(gl.getUniformLocation(solid!, name), unit);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, texture);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, filter, gl.LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(target, axis, gl.CLAMP_TO_EDGE);
    return texture;
  }
  const pressureTextures = [
    sampler("airField", 8, gl.TEXTURE_3D),
    sampler("wingField", 9, gl.TEXTURE_2D),
    sampler("washField", 10, gl.TEXTURE_2D),
  ];
  gl.activeTexture(gl.TEXTURE8);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGB10_A2, ...carBox.dims);
  const floorCurve = new Float32Array(floorSamples);
  let pressureKey = "",
    pressureShown = false,
    attached = false,
    revealed = 0,
    solving = false;
  // Bring the pressure textures up to date with the setup and the solve.
  function pressureUpdate(state: Settings) {
    gl.useProgram(solid);
    if (!attached) {
      attached = true;
      body.attach(wingCoordinates(chassis.vertices as Float32Array));
      wingMesh.attach(wingCoordinates(wingBuffer().vertices));
    }
    const key = [state.ride, state.frontRide, state.opening, state.frontOpening, state.speed].join("/");
    if (key !== pressureKey) {
      pressureKey = key;
      const solution = operatingLoads(state, state.density);
      gl.activeTexture(gl.TEXTURE9);
      const surface = wingPressures(solution, state);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, chordSamples, elementRows, 0, gl.RED, gl.FLOAT, surface);
      gl.activeTexture(gl.TEXTURE10);
      const [w, h] = washSize;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, w, h * washBoxes.length, 0, gl.RG, gl.FLOAT, wingWash(solution));
      const { lead, exit } = floorPlan;
      for (let i = 0; i < floorSamples; i++)
        floorCurve[i] = solution.floorCp(mix(lead, exit, i / (floorSamples - 1)));
      gl.uniform1fv(floorField, floorCurve);
    }
    if (revealed) return;
    const texels = airflow.read();
    if (!texels) return;
    gl.activeTexture(gl.TEXTURE8);
    gl.texSubImage3D(
      gl.TEXTURE_3D,
      0,
      0,
      0,
      0,
      ...carBox.dims,
      gl.RGBA,
      gl.UNSIGNED_INT_2_10_10_10_REV,
      texels,
    );
    revealed = 0.001;
  }
  const probeTarget = gl.createFramebuffer(),
    probeColor = gl.createRenderbuffer(),
    probeDepth = gl.createRenderbuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, probeTarget);
  for (const [buffer, format, slot] of [
    [probeColor, gl.RGBA8, gl.COLOR_ATTACHMENT0],
    [probeDepth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
  ] as const) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
  }
  const reading = new Uint8Array(4);
  // Draw the pixel under the pointer on its own and read its pressure back.
  function probe(u: number, v: number) {
    if (!pressureShown) return null;
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, probeTarget);
    gl.viewport(-Math.floor(u * w), -Math.floor((1 - v) * h), w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(solid);
    gl.uniform1i(paintMode, 2);
    body.draw(0, shadowStart);
    wingMesh.draw();
    gl.uniform1i(paintMode, 1);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, reading);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return reading[3] ? decodePressure(reading) : null;
  }
  const marks = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, marks);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, graphics());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const depth = gl.createTexture(),
    target = gl.createFramebuffer(),
    resolution = 2048;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, resolution, resolution);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let podStart = 0,
    podEnd = 0;
  let lastRide = -1,
    lastOpening = -1,
    lastFront = -1,
    flowKey = "";
  const camera = { ...home };
  const staging = flowBuffer(SLIDERS.traces);
  const wakeStage = flowBuffer(SLIDERS.traces);
  let refining: ReturnType<typeof buildStreamlines> | undefined;
  let refineKey = "";
  let preparingKey = "";
  let phase = 0,
    cycle = 0,
    lastFrame = "";
  let worker: Worker | undefined;
  let job: ReturnType<typeof volumeFlow> | undefined;
  let solved: VolumeResult | undefined;
  let volumeKey = "",
    uploaded = false,
    volumeLabel = "";
  let pathCursor = 0;
  let preparing: ReturnType<typeof wakeTraces> | undefined;
  function prepareWake(state: Settings, until = Infinity) {
    const key = [state.focus, state.ride, state.opening, state.frontOpening ?? 0, state.traces, state.speed].join("/");
    if (key === wakeKey) {
      preparing = undefined;
      return true;
    }
    if (!preparing) {
      preparingKey = key;
      preparing = wakeTraces({ ...state }, state.traces, wakeStage);
    }
    do {
      const result = preparing.next();
      if (result.done) {
        wakeMesh.upload(result.value);
        wakeKey = preparingKey;
        preparing = undefined;
        return wakeKey === key;
      }
    } while (performance.now() < until);
    return false;
  }
  function stopVolume() {
    preparing = undefined;
    pathCursor = 0;
    worker?.terminate();
    worker = undefined;
    job = undefined;
    solved = undefined;
    volumeKey = "";
    uploaded = false;
  }
  function volumeUpdate(key: string, state: Settings) {
    const { traces: count } = state;
    const ride = volumeRide(state.ride);
    if (key !== volumeKey) {
      stopVolume();
      volumeKey = key;
      status.textContent = "Solving 3D flow…";
      const fallback = () => {
        worker?.terminate();
        worker = undefined;
        job = volumeFlow([chassis, flaps], ride, count);
      };
      // Self-contained solver shares the exact same implementation in tests,
      // the worker and the incremental fallback for restricted webviews.
      const src =
        "onmessage=({data})=>{const it=(" +
        volumeFlow.toString() +
        ")(...data,(" +
        voxelize.toString() +
        "));let r;do{r=it.next()}while(!r.done);postMessage(r.value)}";
      const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
      try {
        const w = new Worker(url);
        worker = w;
        w.onmessage = (event: MessageEvent<VolumeResult>) => {
          if (worker === w) {
            solved = event.data;
            w.terminate();
            worker = undefined;
          }
        };
        w.onerror = (event) => {
          event.preventDefault();
          if (worker === w) fallback();
        };
        w.postMessage([[chassis, flaps], ride, count]);
      } catch {
        fallback();
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (job) {
      const until = performance.now() + 3;
      do {
        const r = job.next();
        if (r.done) {
          solved = r.value;
          job = undefined;
          break;
        }
      } while (performance.now() < until);
    }
    if (!solved) return false;
    if (uploaded) status.textContent = volumeLabel;
    if (!uploaded) {
      // Build the wake and tunnel strips in separate slices before publishing.
      const deadline = performance.now() + 3;
      if (!prepareWake(state, deadline)) return false;
      if (!pathCursor) staging.reset();
      while (pathCursor < solved.paths.length) {
        if (performance.now() >= deadline) return false;
        const path = solved.paths[pathCursor++]!;
        const start = staging.begin();
        for (let k = 0; k < path.length; k += 5)
          staging.sample(
            path[k]!,
            path[k + 1]!,
            path[k + 2]!,
            path[k + 3]!,
            path[k + 4]!,
            smooth((path.length - k - 5) / 45),
          );
        staging.end(start, true);
      }
      traces.upload(staging.finish());
      volumeLabel = solved.residual > 0.0002 ? "3D flow · iteration limit" : "Volume";
      status.textContent = volumeLabel;
      uploaded = true;
      flowKey = "";
    }
    return true;
  }
  let placed = "";
  let shot = { eye: [0, 0, 1] as V, across: [1, 0, 0] as V, up: [0, 1, 0] as V, forward: [0, 0, -1] as V, scale: 1, aspect: 1 };
  // Name each vortex near where it forms, on the side facing the camera.
  function label(state: Settings, filaments: Filament[], field?: Uint32Array) {
    const { clientWidth: w, clientHeight: h, offsetTop } = gl.canvas as HTMLCanvasElement;
    const names = new Set<string>();
    // Labels keep clear of the readouts and controls over the model.
    const frame = tags.getBoundingClientRect();
    const boxes = Array.from(
      tags.parentElement!.querySelectorAll(".instruments,.estimate,.tools,.mode-switch,.scale"),
      (panel) => {
        const { left, top, width, height } = panel.getBoundingClientRect();
        return { x: left - frame.left, y: top - frame.top + height / 2 - offsetTop, width, reach: height / 2 + 16 };
      },
    );
    const wanted = [];
    const side = shot.eye[2] < 0 ? -1 : 1;
    const ground = state.ride / 1000 - fieldRide / 1000;
    // Whether the bodywork leaves a clear line from a point to the camera.
    function seen(at: V) {
      const toward = minus(shot.eye, at);
      const range = Math.hypot(...toward);
      const ray = toward.map((v) => v / range) as V;
      for (let d = 0.08; d < 2; d += 0.05)
        if (!isAir(field!, at[0] + ray[0] * d, at[1] + ray[1] * d - ground, at[2] + ray[2] * d)) return false;
      return true;
    }
    for (const { name, spin, points } of filaments) {
      if (names.has(name)) continue;
      // Open spots along the vortex, nearest its source first.
      const spots: { x: number; y: number }[] = [];
      for (let p = 24; p < points.length && spots.length < 6; p += 12) {
        const at: V = [points[p]!, points[p + 1]!, points[p + 2]! * side];
        if (points[p + 5]! < 0.7 || !seen(at)) continue;
        const offset = minus(at, shot.eye);
        const dot = (v: V) => offset[0] * v[0] + offset[1] * v[1] + offset[2] * v[2];
        const depth = dot(shot.forward);
        if (depth < 0.2) continue;
        spots.push({
          x: ((shot.scale * dot(shot.across)) / (depth * shot.aspect) / 2 + 0.5) * w,
          y: (0.5 - (shot.scale * dot(shot.up)) / depth / 2) * h,
        });
      }
      if (!spots.length) continue;
      names.add(name);
      let peak = 0;
      for (let i = 4; i < points.length; i += 6) peak = Math.max(peak, points[i]!);
      // The turn as this camera sees it. Colours keep the sense from behind.
      const turn = spin * side * (shot.forward[0] < 0 ? 1 : -1);
      wanted.push({ name, spin: spin * side, turn, spots, peak: (peak * state.speed) / 3.6 });
    }
    wanted.sort((a, b) => b.peak - a.peak);
    const limit = w < 700 ? 4 : 12;
    const shown = [];
    for (const { name, spin, turn, spots, peak } of wanted) {
      if (shown.length >= limit) break;
      const width = 6.4 * name.length + 92;
      for (const { x, y } of spots) {
        const left = x + 14 + width > w - 8 ? x - 14 - width : x + 14;
        if (x < 16 || x > w - 16 || y < 0.2 * h || y > 0.8 * h || left < 8) continue;
        if (boxes.some((b) => Math.abs(b.y - y) < b.reach && left < b.x + b.width + 8 && b.x < left + width + 8)) continue;
        boxes.push({ x: left, y, width, reach: 28 });
        shown.push({
          name,
          spin,
          turn,
          x: Math.round(x),
          y: Math.round(y + offsetTop),
          flip: left < x,
          peak: peak.toFixed(peak < 10 ? 1 : 0),
        });
        break;
      }
    }
    const next = JSON.stringify(shown);
    if (next === placed) return;
    placed = next;
    while (tags.childElementCount < shown.length) {
      const tag = document.createElement("div");
      const pill = document.createElement("p");
      pill.append(document.createElement("i"), document.createElement("b"), document.createElement("span"));
      tag.append(pill);
      tags.append(tag);
    }
    for (const [i, tag] of Array.from(tags.children).entries()) {
      const at = shown[i];
      (tag as HTMLElement).hidden = !at;
      if (!at) continue;
      (tag as HTMLElement).style.transform = `translate(${at.x}px,${at.y}px)`;
      (tag as HTMLElement).dataset.spin = at.spin > 0 ? "ccw" : "cw";
      (tag as HTMLElement).toggleAttribute("data-flip", at.flip);
      const [turn, name, value] = Array.from(tag.firstElementChild!.children);
      turn!.textContent = at.turn > 0 ? "↺" : "↻";
      name!.textContent = at.name;
      value!.textContent = at.peak + " m²/s";
    }
  }
  function paint(state: Settings, dt: number, reduced: boolean) {
    const { ride, opening, view, frontOpening = 0 } = state;
    const factor = reduced ? 1 : 1 - Math.exp(-dt * 0.019);
    let moving = false;
    for (const key of ["yaw", "pitch", "zoom", "target"] as const) {
      const delta = view[key] - camera[key];
      if (Math.abs(delta) < 0.00045 || reduced) camera[key] = view[key];
      else {
        camera[key] += factor * delta;
        moving = true;
      }
    }
    const drive = state.drive;
    const study = drive?.study;
    const assembling = study === "Assembly";
    const axle = axleName(study);
    const explode = drive ? drive.spread * 0.01 : 0;
    const aim = study
      ? {
          Assembly: 0.34,
          V6: drive?.cutaway ? 0.266 : 0.316,
          Battery: 0.183,
          Gearbox: 0.245,
          "Front axle": 0.355,
          "Rear axle": 0.355,
        }[study]
      : 0.44;
    const approach = (from: number, to: number) => {
      if (reduced || Math.abs(from - to) < 0.0004) return to;
      moving = true;
      return mix(from, to, factor);
    };
    spread = approach(spread, explode);
    accent.rear = state.accent === "rear" ? 1 : 0;
    accent.front = 1 - accent.rear;
    setTone(state.tone);
    centre = approach(centre, aim);
    lateralFocus = approach(lateralFocus, drive?.brakes ? (study === "Front axle" ? 0.559 : 0.496) : 0);
    exhaustView = approach(exhaustView, study === "V6" && !drive?.cutaway ? 1 : 0);
    // The sprung mass eases to each new loaded ride height instead of jumping.
    const attitude = drive ? 0 : state.pitch;
    if (shownRide < 0 || reduced || (Math.abs(shownRide - ride) < 0.05 && Math.abs(shownPitch - attitude) < 1e-5)) {
      shownRide = ride;
      shownPitch = attitude;
    } else {
      shownRide = mix(shownRide, ride, factor);
      shownPitch = mix(shownPitch, attitude, factor);
      moving = true;
    }
    const running = !!drive && !state.paused && state.progress > 0 && (!assembling || spread > 0.01);
    if (drive && running) {
      const seconds = (drive.play * dt * state.progress) / 100000;
      const step = (tau * drive.rpm * seconds) / 60;
      // Illustrative first-order spool response in simulation time.
      const targetRPM = 140000 * (drive.rpm / 15000) ** 1.4;
      turboRPM = mix(turboRPM, targetRPM, 1 - Math.exp(-seconds / 0.14));
      turboAngle = (turboAngle + (tau * turboRPM * seconds) / 60) % tau;
      crank += step;
      shaft += step * driveRatio(drive.gear);
    }
    const animate = !drive && (state.show || state.vortices) && !state.paused && state.progress > 0;
    if (animate) {
      const distance = ((dt * 0.001 * state.speed) / 3.6) * state.playback * 0.0006 * state.progress;
      phase = (phase + distance) % phasePeriod;
      cycle = (cycle + distance) % 4;
    }
    const zoom = camera.zoom * mix(1, 0.676, exhaustView) * (axle && !drive?.cutaway ? 0.77 : 1);
    const aspectRatio = gl.drawingBufferWidth / gl.drawingBufferHeight;
    const fullView = bell((camera.target - home.target) / 0.24);
    const portrait = smooth((1.18 - aspectRatio) / 0.55) * fullView;
    // Leave space for the nose as the car turns across a square viewport.
    const framing = 1 - 0.115 * fullView * bell((aspectRatio - 1.08) / 0.27);
    const wakePortrait = smooth((1.05 - aspectRatio) / 0.54) * bell((camera.target - views.Wake.target) / 0.44);
    const yaw = camera.yaw - 0.825 * portrait + 0.56 * wakePortrait;
    const pitch = Math.min(1.42, camera.pitch + 0.425 * portrait - 0.32 * wakePortrait);
    const scale =
      Math.min(3.77, aspectRatio * (2.35 + 0.38 * portrait)) * zoom * framing * (1 - 0.06 * wakePortrait);
    const forward: V = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const across: V = [Math.cos(yaw), 0, -Math.sin(yaw)],
      up = cross(across, forward);
    const eye: V = [
      camera.target + 0.318 * exhaustView - 0.45 * wakePortrait - forward[0] * 4.53,
      centre -
        0.193 * bell((camera.target + 4.03) / 0.39) -
        0.12 * bell((camera.target + 2.34) / 0.26) -
        forward[1] * 4.53,
      lateralFocus - forward[2] * 4.53,
    ];
    shot = { eye, across, up, forward, scale, aspect: aspectRatio };
    function project(u: typeof air) {
      gl.uniform3fv(u.across, across);
      gl.uniform3fv(u.up, up);
      gl.uniform3fv(u.forward, forward);
      gl.uniform3fv(u.eye, eye);
      gl.uniform2f(u.scale, scale / aspectRatio, scale);
      gl.uniform1f(u.ride, shownRide * 0.001);
      gl.uniform1f(u.pitch, shownPitch);
      gl.uniform1f(u.time, phase);
    }
    // Contour the scene only when it changed, inside the redrawn box when
    // only a flap moved, and keep the result for frames that add only air.
    function show(multisampled = false) {
      cache.present(multisampled);
      if (stale) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, contoured);
        if (dirty) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(...dirty);
        }
        gl.useProgram(contour);
        project(contourUniforms);
        gl.uniform1i(contourUniforms.reach, contourReach());
        const coarse = redraw && !!dirty;
        gl.uniform1i(contourUniforms.stride, coarse ? 3 : 1);
        rough = coarse;
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        stale = false;
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, contoured);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const resized = cache.resize();
    if (resized) {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, contourImage);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, contoured);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, contourImage, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE1);
    }
    // During motion, draw the car and particles into one native-resolution
    // target with hardware depth testing. Restore MSAA when the camera settles.
    const orbit = moving;
    const painted = !drive && state.pressure;
    if (painted) {
      pressureUpdate(state);
      if (revealed) revealed = reduced ? 1 : Math.min(1, revealed + dt / 420);
    }
    pressureShown = painted;
    const swirling = !drive && state.vortices;
    const sweeping = !drive && state.show && state.focus !== "Volume";
    const field = painted || swirling || sweeping ? airflow.read() : undefined;
    solving = (painted || swirling || (sweeping && state.focus === "Sidepod")) && !field;
    if (solving) status.textContent = "Solving bodywork flow…";
    else if (state.focus !== "Volume" || !state.show) status.textContent = "";
    const frame = [
      study,
      spread,
      centre,
      lateralFocus,
      exhaustView,
      accent.rear,
      accent.front,
      tone,
      drive?.cutaway,
      drive?.gear,
      orbit,
      shownRide,
      shownPitch,
      painted && pressureKey,
      painted && revealed,
      camera.target,
      yaw,
      pitch,
      zoom,
    ].join("/");
    const rewing = lastOpening !== opening || lastFront !== frontOpening;
    const updateShell = moving || resized || lastFrame !== frame || rewing;
    const redraw = running || updateShell;
    const reuseShell = assembling && !orbit && spread > 0.01;
    const partial =
      !drive &&
      !orbit &&
      !resized &&
      lastFrame === frame &&
      (lastOpening !== opening) !== (lastFront !== frontOpening);
    const front = lastFront !== frontOpening;
    if (redraw || resized || rough) stale = true;
    if (redraw) {
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(solid);
      project(model);
      const page = gl.canvas instanceof HTMLCanvasElement ? gl.canvas : null;
      const height = page?.parentElement?.clientHeight || 1;
      gl.uniform3f(
        sky,
        (page?.offsetTop ?? 0) / height,
        (page?.clientHeight ?? height) / height,
        gl.drawingBufferHeight,
      );
      gl.uniform2f(accentWeights, accent.rear, accent.front);
      gl.uniform1i(model.marks, 0);
      gl.uniform1i(paintMode, painted ? 1 : 0);
      gl.uniform1f(solvedAmount, smooth(revealed));
      gl.uniform1i(model.depthMap, 1);

      const lightFrame = axle
        ? [study === "Front axle" ? 3.21 : -0.02, 0.2, 1.65, 0.78]
        : study === "V6"
          ? drive?.cutaway
            ? [0.74, 0.19, 2.3, 2]
            : [0.39, 0.19, 1.15, 2]
          : study === "Battery"
            ? [1.34, 0.1, 1.55, 2.7]
            : study === "Gearbox"
              ? [0.18, 0.17, 1.75, 2.8]
              : [1.78, 0, 0.321, 0.53];
      gl.uniform4fv(motionUniforms[0]!.lightFrame, lightFrame);
      // The shadow atlas follows the body in 1.5 mm steps, with pitch
      // measured over the 4.6 m from the throat to the nose. In between,
      // receivers offset their lookup by their own share of the travel.
      const settled =
        !drive && spread <= 0 && Math.abs(shownRide - lastRide) <= 1.5 && Math.abs(shownPitch - lastPitch) * 4600 <= 1.5;
      const change = !settled || rewing;
      const scissored = settled && (lastOpening !== opening) !== (lastFront !== frontOpening);
      const assembly = drive ? (unit ??= prepareUnit()) : null;
      if (drive) gl.uniform1i(selectedGear, drive.gear);
      const wheelAngle = drive ? shaft / finalDrive : 0;
      if (axle || assembling) for (const corner of corners) corner.update(shownRide, wheelAngle);
      gl.uniform2f(tireSpin, (wheelAngle * rollingRatio) % tau, wheelAngle % tau);
      const transforms = assembly?.pose(crank, shaft, drive?.gear ?? 1, turboAngle);
      function drawAssembly(depth: boolean, pass: "all" | "shell" | "mechanism" = "all") {
        if (!drive || !assembly || !transforms) return;
        const u = motionUniforms[depth ? 1 : 0]!;
        gl.uniformMatrix4fv(u.joints, false, transforms);
        function drawRunning(part: AxleRange, mesh: typeof body) {
          const { front, side, kind } = part;
          const wheel = kind === "rim" || kind === "tread" || kind === "carcass";
          if (kind === "bulkhead" && drive!.cutaway) return;
          if (axle && (front !== (study === "Front axle") || (drive!.cutaway && wheel))) return;
          if (assembling) {
            const moving = kind === "rim" || kind === "tread" || kind === "halfshaft";
            if ((pass === "shell" && moving) || (pass === "mechanism" && !moving)) return;
          }
          const transform = corners[(front ? 0 : 2) + (side > 0 ? 1 : 0)]!.frames[kind];
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, transform);
            gl.uniform1f(u.ride, 0);
            gl.uniform1f(u.pitch, 0);
          }
          mesh.draw(part.start, part.end);
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, identityFrame);
            gl.uniform1f(u.ride, shownRide * 0.001);
            gl.uniform1f(u.pitch, shownPitch);
          }
        }
        if (axle || assembling) {
          for (const part of axleParts) {
            if (assembling && (part.kind === "brake" || part.kind === "hub")) continue;
            drawRunning(part, body);
          }
        }
        if (axle || (assembling && spread > 0.01)) {
          for (const part of assembly.mounts) drawRunning(part, unitMesh);
        }
        if (assembling && pass !== "mechanism") {
          for (const part of panels) {
            if (part.wheels || (part.housing && spread > 0.015)) continue;
            const [x, y, z] = part.delta;
            gl.uniform3f(
              u.shift,
              x * spread,
              y * spread,
              (z - (y > 0.7 ? 1.48 * smooth((pitch - 0.5) / 0.65) : 0)) * spread,
            );
            body.draw(part.start, part.end);
          }
          gl.uniform3f(u.shift, 0, 0, 0);
          wingMesh.draw();
        }
        if (pass !== "shell" && (!assembling || spread > 0.01)) {
          for (const piece of assembly.parts) {
            if (drive.cutaway && (piece.caseSide === 2 || (piece.caseSide * across[0] >= 0 && piece.caseSide !== 0)))
              continue;
            const visible =
              assembling ||
              (study === "V6" && (piece.part === "engine" || (!drive.cutaway && piece.part === "exhaust"))) ||
              (study === "Battery" && piece.part === "battery") ||
              ((study === "Gearbox" || study === "Rear axle") && piece.part === "gearbox");
            if (visible) unitMesh.draw(piece.start, piece.end);
          }
        }
      }
      if (rewing) {
        wings.update(frontOpening, opening);
        wingMesh.update(wings.vertices);
      }

      if (change) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.viewport(0, 0, resolution, resolution);
        if (scissored) {
          gl.enable(gl.SCISSOR_TEST);
          const cut = Math.floor(resolution * (front ? frontCutoff : rearCutoff));
          gl.scissor(front ? 0 : cut, 0, front ? cut : resolution - cut, resolution);
        }
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(shadowProgram);
        gl.uniform4fv(motionUniforms[1]!.lightFrame, lightFrame);
        gl.uniform1f(shadowRide, (settled ? lastRide : shownRide) * 0.001);
        gl.uniform1f(shadowPitch, settled ? lastPitch : shownPitch);
        if (drive) drawAssembly(true);
        else if (!scissored) body.draw(0, shadowStart);
        else if (front) body.draw(shadowStart, shadowSplit);
        else body.draw(shadowSplit);
        if (!drive) wingMesh.draw();
        gl.useProgram(solid);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, depth);
        if (!settled) {
          lastRide = shownRide;
          lastPitch = shownPitch;
        }
        if (scissored && !partial) gl.disable(gl.SCISSOR_TEST);
        lastOpening = opening;
        lastFront = frontOpening;
      }
      gl.uniform2f(shadowLag, (shownRide - lastRide) * 0.001, shownPitch - lastPitch);
      if (partial) {
        gl.enable(gl.SCISSOR_TEST);
        // Project a conservative box around the moving blades and all shadow
        // receivers down to road level, including the shadow filter radius.
        let l = 1,
          r = -1,
          b = 1,
          t = -1;
        bounds: for (const x of front ? [-4.6, -3.53] : [0.02, 1.25])
          for (const y of [0, front ? 0.58 : 1.17])
            for (const z of [-1.38, 1.02]) {
              const axis = (v: V) => (x - eye[0]) * v[0] + (y - eye[1]) * v[1] + (z - eye[2]) * v[2];
              const d = axis(forward);
              if (d <= 0.1) {
                l = b = -1;
                r = t = 1;
                break bounds;
              }
              const u = (scale * axis(across)) / (d * aspectRatio),
                v = (scale * axis(up)) / d;
              l = Math.min(l, u);
              r = Math.max(r, u);
              b = Math.min(b, v);
              t = Math.max(t, v);
            }
        const w = gl.drawingBufferWidth / 2,
          h = gl.drawingBufferHeight / 2;
        const box = [
          Math.floor((l + 1) * w),
          Math.floor((b + 1) * h),
          Math.ceil((r - l) * w) + 2,
          Math.ceil((t - b) * h) + 2,
        ] as const;
        gl.scissor(...box);
        // Contours read depth up to the glow's reach beyond each pixel.
        const margin = 8 * contourReach();
        dirty = [box[0] - margin, box[1] - margin, box[2] + 2 * margin, box[3] + 2 * margin];
      } else dirty = null;
      cache.begin(orbit);
      if (reuseShell) {
        // Reuse both colour and depth of the stationary panels. Rebuild
        // the animated mechanisms against them at the same MSAA quality.
        if (updateShell) {
          drawAssembly(false, "shell");
          cache.resolve();
        }
        gl.useProgram(backdrop);
        cache.restore();
        gl.useProgram(solid);
        drawAssembly(false, "mechanism");
      } else if (drive) drawAssembly(false);
      else {
        body.draw(0, shadowStart);
        gl.uniform1i(flapsDrawn, 1);
        wingMesh.draw();
        gl.uniform1i(flapsDrawn, 0);
      }
      if (!orbit && !reuseShell) cache.resolve();
      if (partial) gl.disable(gl.SCISSOR_TEST);
      lastFrame = frame;
    }
    if (drive) {
      label(state, []);
      if (volumeKey) stopVolume();
      show(reuseShell);
      // Restore the complete shadow atlas after leaving component inspection.
      lastRide = -1;
      return moving || running;
    }
    const volume = state.focus === "Volume";
    if (!volume && volumeKey) stopVolume();
    const key = [ride, opening, frontOpening, state.traces, state.speed, !!field].join("/");
    let pending = false;
    if (volume || !state.show || key === flowKey) refining = undefined;
    if (!volume && state.focus !== "Wake") preparing = undefined;
    const { vortices } = state;
    const direct = moving && orbit && (state.show || vortices);
    if (direct) {
      stale = true;
      dirty = null;
    }
    if (!direct) show();
    let airborne = state.show;
    if (airborne && volume) {
      const volumeKeyNow = [volumeRide(ride), opening, frontOpening, state.traces].join("/");
      // Keep showing a finished solve while a slider is held. Solve again
      // on release only if the shape changed.
      if (state.scrubbing && !(uploaded && volumeKeyNow === volumeKey)) {
        status.textContent = "Release to solve";
        airborne = false;
      } else if (!volumeUpdate(volumeKeyNow, state)) {
        airborne = false;
        pending = true;
      }
    }
    if (airborne) {
      if (!volume && key !== flowKey) {
        // Keep a complete field on screen while a newer snapshot is
        // integrated, including during continuous speed changes.
        if (!refining) {
          refineKey = key;
          refining = buildStreamlines({ ...state }, state.traces, staging, field);
        }
        const deadline = performance.now() + 3;
        do {
          const result = refining.next();
          if (result.done) {
            const paths = result.value;
            podStart = paths.podStart;
            podEnd = paths.podEnd;
            traces.upload(paths);
            flowKey = refineKey;
            refining = undefined;
            break;
          }
        } while (performance.now() < deadline);
        pending = key !== flowKey;
      }
      if (!volume && !flowKey) {
        label(state, []);
        if (direct) show();
        return true;
      }
      gl.useProgram(flow);
      gl.uniform1i(air.quiet, vortices ? 2 : painted ? 1 : 0);
      gl.uniform1f(air.cycle, cycle);
      gl.uniform1i(air.motion, 3);
      gl.uniform1f(air.gain, wakeAmplitude(state));
      const handoff = (volume || state.focus === "Wake");
      if (handoff && !prepareWake(state, performance.now() + 1.5)) pending = true;
      gl.uniform1i(air.handoff, handoff ? 1 : 0);
      gl.uniform1i(air.meanWake, 0);
      gl.uniform1i(air.volume, volume ? 1 : 0);
      project(air);
      gl.uniform1i(air.hardwareDepth, direct ? 1 : 0);
      gl.uniform1i(air.sceneDepth, direct ? 0 : 2);
      gl.uniform1f(air.pixelHeight, gl.drawingBufferHeight);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      if (state.focus === "Sidepod") traces.draw(podStart, podEnd);
      else traces.draw();
      if (handoff) {
        gl.uniform1i(air.meanWake, 1);
        wakeMesh.draw();
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (vortices && field) {
      const vortexKey = [ride, frontOpening, opening, state.speed].join("/");
      const current = () => {
        const { speed } = state;
        return vortexSources({ ride, frontRide: state.frontRide, frontOpening, opening, speed });
      };
      if (!vortexRenderer.prepare(vortexKey, current, field, ride / 1000)) pending = true;
      vortexRenderer.draw(() => project(swirl), direct, state.tone === "light");
    }
    label(state, vortices ? vortexRenderer.filaments : [], field);
    if (direct) show();
    return moving || animate || pending || solving || (sweeping && !field) || (painted && revealed < 1) || rough;
  }
  return {
    paint,
    probe,
    // Start the bodywork solve early, when a view that needs it is likely next.
    prepare: () => void airflow.read(),
    dispose() {
      airflow.dispose();
      for (const texture of pressureTextures) gl.deleteTexture(texture);
      gl.deleteFramebuffer(probeTarget);
      gl.deleteRenderbuffer(probeColor);
      gl.deleteRenderbuffer(probeDepth);
      stopVolume();
      cache.dispose();
      vortexRenderer.dispose();
      wakeMesh.dispose();
      gl.deleteProgram(shadowProgram);
      gl.deleteProgram(backdrop);
      gl.deleteProgram(contour);
      gl.deleteFramebuffer(contoured);
      gl.deleteTexture(contourImage);
      unitMesh.dispose();
      body.dispose();
      wingMesh.dispose();
      traces.dispose();
      gl.deleteTexture(history);
      gl.deleteTexture(marks);
      gl.deleteTexture(depth);
      gl.deleteFramebuffer(target);
      gl.deleteProgram(solid);
      gl.deleteProgram(flow);
    },
  };
}

function tunnel(
  canvas: HTMLCanvasElement,
  state: Settings,
  probe: HTMLElement,
  status: HTMLElement,
  tags: HTMLElement,
  onReduce: () => void,
  onPlay: () => void,
) {
  let pipeline: ReturnType<typeof renderer> = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const loop = visibleLoop(canvas, (_, delta) => pipeline?.paint(state, Math.min(60, delta), reduced.matches));
  const surface = startGlCanvas(canvas, {
    maxDpr: 1.65,
    antialias: false,
    depth: false,
    build(gl) {
      pipeline = renderer(gl, status, tags);
      return !!pipeline;
    },
    lost() {
      pipeline = null;
      loop.sleep();
    },
    resize() {
      loop.wake();
    },
  });
  if (!surface) {
    loop.stop();
    return null;
  }
  let hold: number | undefined,
    prevX = 0,
    prevY = 0,
    spread = 0,
    spreadZoom = 1;
  let inspected = 0;
  const touches = new Map<number, { x: number; y: number }>();
  // The road clears once the camera passes below it, so the floor can be
  // inspected from underneath.
  const lowest = () => (state.drive ? 0.018 : -1.38);
  const maxZoom = () => (state.drive ? 6 : 1.95);
  const gap = () => {
    const [a, b] = [...touches.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  function unread() {
    cancelAnimationFrame(inspected);
    probe.hidden = true;
  }
  function moved() {
    canvas.parentElement?.setAttribute("data-moved", "");
    unread();
    loop.wake();
  }
  function down(e: PointerEvent) {
    if (e.pointerType !== "mouse") inspect(e);
    if (e.button !== 0 || touches.size > 1) return;
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      hold = undefined;
      spread = gap();
      spreadZoom = state.view.zoom;
      return;
    }
    hold = e.pointerId;
    prevX = e.clientX;
    prevY = e.clientY;
  }
  // Read the pressure under the pointer, at most once a frame.
  function inspect(e: PointerEvent) {
    if (!state.pressure) return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(inspected);
    inspected = requestAnimationFrame(() => {
      const box = canvas.getBoundingClientRect();
      const left = clientX - box.left,
        top = clientY - box.top;
      const found = pipeline?.probe(left / box.width, top / box.height);
      probe.hidden = !found;
      if (!found) return;
      const q = (0.5 * state.density * (state.speed / 3.6) ** 2) / 1000;
      const [name, value] = Array.from(probe.children);
      name!.textContent = found.region;
      value!.textContent = "Cₚ " + signed(found.cp, 2) + " · " + signed(found.cp * q, 2, "+") + " kPa";
      probe.style.left = clamp(left + 16, 8, box.width - probe.offsetWidth - 8) + "px";
      probe.style.top = canvas.offsetTop + Math.max(8, top - probe.offsetHeight - 16) + "px";
    });
  }
  function hide(e: PointerEvent) {
    if (e.pointerType === "mouse") unread();
  }
  function move(e: PointerEvent) {
    if (hold === undefined && e.pointerType === "mouse") inspect(e);
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && spread) {
      state.view.zoom = clamp((spreadZoom * gap()) / spread, 0.37, maxZoom());
      moved();
      return;
    }
    if (hold !== e.pointerId || (e.clientX === prevX && e.clientY === prevY)) return;
    state.view.yaw -= (e.clientX - prevX) * 0.008;
    state.view.pitch = clamp(state.view.pitch + (e.clientY - prevY) * 0.007, lowest(), 1.38);
    prevX = e.clientX;
    prevY = e.clientY;
    moved();
  }
  function release(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (e.pointerId === hold) hold = undefined;
    const [rest] = touches.entries();
    if (touches.size === 1 && rest) {
      spread = 0;
      hold = rest[0];
      prevX = rest[1].x;
      prevY = rest[1].y;
    }
  }
  function zoom(e: WheelEvent) {
    if (e.metaKey) return;
    e.preventDefault();
    const turn = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    // Browsers report a trackpad pinch as a small wheel turn with Ctrl held.
    const step = e.ctrlKey ? clamp(turn, -25, 25) * 0.01 : turn * 0.001;
    state.view.zoom = clamp(state.view.zoom * Math.exp(-step), 0.37, maxZoom());
    moved();
  }
  // Safari on a Mac sends its own events for a trackpad pinch. On an iPhone
  // they arrive alongside the touches, which already zoom.
  function pinch(e: Event) {
    e.preventDefault();
    if (touches.size) return;
    if (e.type === "gesturestart") spreadZoom = state.view.zoom;
    else {
      state.view.zoom = clamp(spreadZoom * (e as Event & { scale: number }).scale, 0.37, maxZoom());
      moved();
    }
  }
  function recentre() {
    Object.assign(state.view, state.drive ? inspectionView(state.drive.study, state.drive.brakes) : views[state.focus]);
    unread();
    loop.wake();
  }
  function keys(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " ") {
      e.preventDefault();
      if (!e.repeat) onPlay();
      return;
    }
    if (e.key === "ArrowLeft") state.view.yaw += 0.18;
    else if (e.key === "ArrowRight") state.view.yaw -= 0.18;
    else if (e.key === "ArrowUp") state.view.pitch = clamp(state.view.pitch + 0.12, lowest(), 1.38);
    else if (e.key === "ArrowDown") state.view.pitch = clamp(state.view.pitch - 0.12, lowest(), 1.38);
    else if (e.key === "+" || e.key === "=") state.view.zoom = Math.min(maxZoom(), state.view.zoom + 0.12);
    else if (e.key === "-") state.view.zoom = Math.max(0.37, state.view.zoom - 0.12);
    else if (e.key !== "Home") return;
    e.preventDefault();
    if (e.key === "Home") recentre();
    else moved();
  }
  canvas.addEventListener("pointerleave", hide);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("lostpointercapture", release);
  canvas.addEventListener("wheel", zoom, { passive: false });
  canvas.addEventListener("gesturestart", pinch);
  canvas.addEventListener("gesturechange", pinch);
  canvas.addEventListener("keydown", keys);
  canvas.addEventListener("dblclick", recentre);
  function motion() {
    if (reduced.matches) onReduce();
    loop.wake();
  }
  reduced.addEventListener("change", motion);
  return {
    wake: loop.wake,
    prepare: () => pipeline?.prepare(),
    dispose() {
      cancelAnimationFrame(inspected);
      loop.stop();
      pipeline?.dispose();
      surface.dispose();
      canvas.removeEventListener("pointerleave", hide);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("lostpointercapture", release);
      canvas.removeEventListener("wheel", zoom);
      canvas.removeEventListener("gesturestart", pinch);
      canvas.removeEventListener("gesturechange", pinch);
      canvas.removeEventListener("keydown", keys);
      canvas.removeEventListener("dblclick", recentre);
      reduced.removeEventListener("change", motion);
    },
  };
}

const styles = `
.ink-aero{position:relative;isolation:isolate;container:rig / size;width:100%;height:100%;color:var(--fg);background:linear-gradient(var(--paper-top),var(--paper-bottom));font:400 13px/1.3 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;font-variant-numeric:tabular-nums;--pad:16px;--bar:40px;--accent:${ember};--spring:linear(0,.14 3%,.5 10%,.85 19%,1.03 28%,1.05 35%,1.04 42%,1.01 54%,.998 68%,1);overflow:hidden;border-radius:24px;-webkit-tap-highlight-color:transparent}
${toneRules}
.ink-aero *{box-sizing:border-box}
.ink-aero canvas{position:absolute;left:0;top:6%;width:100%;height:83%;mask-image:linear-gradient(transparent 4%,#000 24%,#000 77%,transparent 92%);cursor:grab;touch-action:none;outline:none}
.ink-aero canvas:active{cursor:grabbing}
.ink-aero[data-pressure="true"] canvas:not(:active){cursor:crosshair}
.ink-aero:has(canvas:focus-visible):after{content:"";position:absolute;inset:8px;border-radius:16px;box-shadow:inset 0 0 0 1px var(--hair-strong);pointer-events:none}
.ink-aero .tags{position:absolute;inset:0;overflow:hidden;pointer-events:none;font-size:11px;white-space:nowrap}
.ink-aero .tags>div{position:absolute;left:0;top:0;width:0;height:0}
.ink-aero .tags [hidden],.ink-aero .tags[hidden]{display:none}
.ink-aero .tags>div:before{content:"";position:absolute;left:-3px;top:-3px;width:6px;height:6px;border-radius:50%;background:var(--swirl)}
.ink-aero .tags [data-spin=cw]{--swirl:var(--spin,#36c4ff)}
.ink-aero .tags [data-spin=ccw]{--swirl:var(--reverse,#ff9145)}
.ink-aero .tags p{position:absolute;left:12px;top:-12px;display:flex;align-items:center;gap:8px;height:24px;margin:0;padding:0 8px;border-radius:12px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair);color:var(--muted);font-variant-numeric:tabular-nums}
.ink-aero .tags i{font-style:normal;font-size:14px;line-height:1;color:var(--swirl)}
.ink-aero .tags b{font-weight:500;color:var(--fg)}
.ink-aero .tags [data-flip] p{left:auto;right:12px}
.ink-aero .probe[hidden]{display:none}
.ink-aero .probe b{display:block;font-weight:400;color:var(--muted)}
.ink-aero .probe b:empty{display:none}
.ink-aero .probe span{font-variant-numeric:tabular-nums}
.ink-aero .probe{position:absolute;pointer-events:none;white-space:nowrap;border-radius:8px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair),inset 0 1px var(--rim);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);font-size:12px;color:var(--fg);padding:8px 12px;z-index:1}
.ink-aero button{position:relative;appearance:none;border:0;margin:0;padding:0;background:none;color:inherit;font:inherit;cursor:pointer;pointer-events:auto;touch-action:manipulation;-webkit-user-select:none;user-select:none}
.ink-aero button:focus-visible{outline:1px solid var(--fg);outline-offset:2px}
.ink-aero svg{width:20px;height:20px;flex:none;stroke:currentColor;stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round;fill:none}
.ink-aero .pill,.ink-aero .toggle{display:flex;align-items:center;height:var(--bar);border-radius:999px;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);pointer-events:auto}
.ink-aero header,.ink-aero footer{position:absolute;left:var(--pad);right:var(--pad);display:flex;pointer-events:none}
.ink-aero header{top:var(--pad);justify-content:space-between;align-items:flex-start;gap:16px}
.ink-aero header>div:first-child{min-width:0}
.ink-aero .instruments{display:flex;gap:24px}
.ink-aero .label .figure{margin-left:8px}
.ink-aero .label{white-space:nowrap;color:var(--muted);font-size:12px;letter-spacing:.01em}
.ink-aero strong{display:block;font-size:28px;font-weight:300;letter-spacing:-.04em;line-height:1.2;white-space:nowrap}
.ink-aero strong small{font-size:max(12px,.36em);font-weight:400;letter-spacing:0;color:var(--muted)}
.ink-aero .meter{height:1px;background:var(--hair);margin-top:8px}
.ink-aero .meter span{display:block;height:100%;background:linear-gradient(90deg,var(--fade),var(--fg));transition:width .3s cubic-bezier(.23,1,.32,1)}
.ink-aero .status:not(:empty):after{content:" · "}
.ink-aero .estimate{color:var(--muted);margin-top:8px;font-size:12px}
.ink-aero .figure{color:var(--fg);font-variant-numeric:tabular-nums}
.ink-aero .figure[data-plank]{color:var(--accent)}
.ink-aero .tools{padding:0 4px}
.ink-aero .tool{display:grid;place-items:center;width:calc(var(--bar) - 4px);height:calc(var(--bar) - 4px);border-radius:50%;color:var(--quiet);transition:color .16s}
.ink-aero .tool:before{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair-strong);opacity:0;transition:opacity .16s}
.ink-aero .tool svg{position:relative;transition:transform .18s cubic-bezier(.23,1,.32,1)}
.ink-aero .tool:active svg{transform:scale(.88)}
.ink-aero .tone path{fill:currentColor;stroke:none;transform-origin:12px 12px;transition:transform .5s var(--spring)}
.ink-aero .tool:is([aria-pressed=true],[aria-expanded=true]){color:var(--fg)}
.ink-aero .tool:is([aria-pressed=true],[aria-expanded=true]):before{opacity:1}
.ink-aero .tool:after,.ink-aero .seg button:after,.ink-aero .toggle:after{content:"";position:absolute;inset:-4px 0}
.ink-aero .mode-switch{position:absolute;top:var(--pad);left:50%;transform:translateX(-50%);max-width:calc(100% - 2 * var(--pad))}
.ink-aero .seg{max-width:100%;min-width:0;overflow:hidden}
.ink-aero .strip{position:relative;display:flex;height:100%;padding:4px;overflow-x:auto;scrollbar-width:none;overscroll-behavior-inline:contain;border-radius:inherit}
.ink-aero .strip::-webkit-scrollbar{display:none}
.ink-aero .seg[data-fade=start] .strip{mask-image:linear-gradient(90deg,transparent,#000 32px)}
.ink-aero .seg[data-fade=end] .strip{mask-image:linear-gradient(270deg,transparent,#000 32px)}
.ink-aero .seg[data-fade="start end"] .strip{mask-image:linear-gradient(90deg,transparent,#000 32px calc(100% - 32px),transparent)}
.ink-aero .seg button{flex:none;height:100%;padding:0 16px;border-radius:999px;color:var(--quiet);white-space:nowrap;transition:color .16s}
.ink-aero .seg button[aria-pressed=true]{color:var(--fg)}
.ink-aero .mark{position:absolute;left:0;top:4px;bottom:4px;border-radius:999px;background:var(--mark);box-shadow:inset 0 0 0 1px var(--mark-edge),0 2px 8px var(--fade);transition:transform .5s var(--spring),width .5s var(--spring);pointer-events:none}
.ink-aero .toggle{flex:none;gap:8px;padding:0 16px 0 12px;color:var(--quiet);white-space:nowrap;transition:color .2s,box-shadow .2s}
.ink-aero .toggle svg{width:18px;height:18px}
.ink-aero .toggle[aria-pressed=true]{color:var(--fg);background:var(--mark);box-shadow:inset 0 0 0 1px var(--mark-edge),0 2px 8px var(--fade)}
@media (hover:hover){
.ink-aero .tool:hover,.ink-aero .seg button:hover,.ink-aero .toggle:hover{color:var(--fg)}
.ink-aero .tool:not([aria-pressed=true],[aria-expanded=true]):hover:before{opacity:.55}
.ink-aero .toggle:not([aria-pressed=true]):hover{box-shadow:inset 0 0 0 1px var(--hair-strong)}
}
.ink-aero footer{bottom:var(--pad);flex-direction:column;gap:16px}
.ink-aero .meta{position:relative;display:flex;align-items:center;gap:8px;min-width:0;color:var(--muted);font-size:12px}
.ink-aero .hint{display:flex;flex:1;flex-wrap:wrap;justify-content:center;min-width:0;height:1lh;white-space:nowrap;overflow:hidden;transition:opacity .4s}
/* A hint too long for its space wraps below this pixel, out of sight. */
.ink-aero .hint:before{content:"";width:1px;height:1lh}
.ink-aero .hint:last-child{justify-content:flex-end}
.ink-aero[data-moved] .hint.orbit{opacity:0}
.ink-aero .scale{display:flex;flex:none;align-items:center;gap:8px;margin-left:auto;font-size:11px;white-space:nowrap}
.ink-aero .rotation span{display:flex;align-items:center;gap:4px;font-weight:600;color:var(--spin,#36c4ff)}
.ink-aero .rotation span:last-child{color:var(--reverse,#ff9145)}
@container rig (max-width:560px){
.ink-aero .vortex-switch{width:var(--bar);padding:0;justify-content:center}
.ink-aero .vortex-switch span{display:none}
}
.ink-aero[data-tone=light] :is(.rotation,.tags){--spin:#065998;--reverse:#ac380a}
.ink-aero .spectrum{position:relative;height:2px;width:128px;border-radius:1px;background:linear-gradient(90deg,var(--ice),var(--calm) 63.6%,${ember} 97%)}
.ink-aero .spectrum:after{content:"";position:absolute;left:63.6%;top:-4px;width:1px;height:10px;background:var(--fg)}
.ink-aero .spectrum.skin{background:linear-gradient(90deg,color-mix(in srgb,var(--ice),var(--fg) 40%),var(--ice) 19%,var(--surface) 50%,${ember} 85%,color-mix(in srgb,${ember},var(--fg) 22%))}
.ink-aero .spectrum.skin:after{left:50%}
.ink-aero .spectrum.velocity{background:linear-gradient(90deg,${ember} 3%,var(--sand) 17.6%,var(--calm) 67.6%,var(--ice))}
.ink-aero .spectrum.velocity:after{left:70.59%}
.ink-aero .inputs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 24px;border-top:1px solid var(--hair);padding-top:16px;pointer-events:auto}
.ink-aero label{display:block;min-width:0;cursor:pointer;--fill:var(--fg)}
.ink-aero label[data-accent]{--fill:var(--accent)}
.ink-aero .setting{display:flex;align-items:baseline;justify-content:space-between;gap:8px;color:var(--muted);white-space:nowrap}
.ink-aero output{color:var(--fg)}
.ink-aero output span{margin-left:4px;color:var(--muted)}
.ink-aero .rail{position:relative;display:block;margin:0 -10px}
.ink-aero .ticks{position:absolute;left:10px;right:10px;top:50%;height:14px;margin-top:-7px;border-radius:2px;pointer-events:none}
.ink-aero .ticks i{position:absolute;bottom:0;left:round(calc((100% - 1px) * var(--at)),1px);width:1px;height:100%;background:var(--hair-strong);transform-origin:50% 100%;transition:background-color .3s}
.ink-aero .ticks i[data-on]{background:var(--fill)}
@media (hover:hover){.ink-aero .rail:hover input:not(:disabled)+.ticks i:not([data-on]){background:var(--quiet)}}
.ink-aero .rail:has(input:focus-visible) .ticks{outline:1px solid var(--fg);outline-offset:6px}
.ink-aero input{position:relative;z-index:1;display:block;width:100%;height:32px;margin:0;appearance:none;-webkit-appearance:none;background:none;cursor:pointer;touch-action:pan-y;outline:none}
.ink-aero input::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:32px;border:0;background:none}
.ink-aero input::-moz-range-thumb{width:20px;height:32px;border:0;background:none}
.ink-aero input::-moz-range-track{background:none}
.ink-aero label:has(input:disabled){opacity:.4;cursor:default}
.ink-aero input:disabled{cursor:default}
.ink-aero .notes{position:absolute;right:var(--pad);top:calc(var(--pad) + var(--bar) + 8px);z-index:2;overflow:auto;overscroll-behavior:contain;width:min(384px,calc(100% - 2 * var(--pad)));max-height:min(560px,calc(100% - 2 * var(--pad) - var(--bar) - 160px));border-radius:16px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair),inset 0 1px var(--rim),0 24px 48px var(--drop);-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);color:var(--body);line-height:1.55;transform-origin:top right;animation:ink-aero-in .22s cubic-bezier(.23,1,.32,1)}
.ink-aero .notes>div:first-child{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;padding:4px 4px 0 24px;background:var(--paper-top)}
.ink-aero .notes b{color:var(--fg);font-weight:600}
.ink-aero .notes>div:last-child{padding:0 24px 24px}
.ink-aero .notes p{margin:8px 0 0}
.ink-aero .notes p:first-child{margin:0}
@keyframes ink-aero-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.ink-aero .empty{position:absolute;inset:42% 10% auto;text-align:center}
@media (pointer:coarse){.ink-aero input{height:40px}}
@container rig (min-width:561px){.ink-aero>*{--pad:24px}.ink-aero strong{font-size:32px}.ink-aero .instruments{gap:32px}}
@container rig (min-width:900px){.ink-aero>*{--pad:32px}.ink-aero strong{font-size:40px}.ink-aero .instruments{gap:48px}.ink-aero .inputs{gap:8px 32px}.ink-aero .setting{font-size:14px}}
@container rig (min-width:1200px){.ink-aero>*{--pad:48px}.ink-aero strong{font-size:48px}.ink-aero .inputs{gap:8px 48px}}
@container rig (max-width:1099px){.ink-aero .hint{display:none}}
@container rig (max-width:999px) and (min-height:471px){.ink-aero .mode-switch{top:calc(var(--pad) + 104px)}}
@container rig (max-width:899px){
.ink-aero .scale{position:absolute;bottom:calc(100% + 16px);left:50%;transform:translateX(-50%);height:32px;margin:0;padding:0 16px;border-radius:999px;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);color:var(--muted)}
.ink-aero .spectrum{width:96px}
}
@container rig (max-width:560px){
.ink-aero .tools{flex-direction:column;width:var(--bar);height:auto;padding:4px 0}
.ink-aero .mode-switch{top:calc(var(--pad) + 112px)}
.ink-aero .notes{top:var(--pad);right:calc(var(--pad) + var(--bar) + 8px);width:auto;left:var(--pad);max-height:calc(100% - 2 * var(--pad) - 232px)}
.ink-aero .inputs{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px}
.ink-aero .toggle{padding:0 12px}
}
@container rig (max-width:560px) and (min-height:471px){
.ink-aero .meta:has(.rotation){margin-bottom:20px}
.ink-aero .meta .rotation{bottom:-24px;height:16px;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;color:var(--muted)}
}
@container rig (max-width:560px) and (min-height:471px) and (max-height:740px){
.ink-aero canvas{--view:min(96cqw,100% - 272px);height:var(--view);top:calc(46% - var(--view) / 2);mask-image:linear-gradient(transparent,#000 12%,#000 88%,transparent)}
}
@container rig (max-height:470px){
.ink-aero>*{--pad:16px;--bar:36px}
.ink-aero canvas{height:76%}
.ink-aero strong{font-size:28px}
.ink-aero footer{gap:8px}
.ink-aero .inputs{padding-top:8px}
.ink-aero .notes{max-height:calc(100% - 2 * var(--pad) - var(--bar) - 8px)}
}
@container rig (max-height:470px) and (min-width:561px){
.ink-aero .inputs{grid-template-columns:repeat(4,minmax(0,1fr))}
.ink-aero .scale{position:static;transform:none;height:auto;margin-left:auto;padding:0;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
}
@container rig (max-height:470px) and (max-width:719px){.ink-aero .mode-switch{top:calc(var(--pad) + 104px);left:var(--pad);transform:none}}
@container rig (max-width:340px){.ink-aero .mode-switch{left:var(--pad);transform:none}}
@media (prefers-reduced-motion:reduce){.ink-aero *,.ink-aero *:before,.ink-aero *:after{transition:none!important;animation:none!important}}
`;
const totals = ({ down, frontLoad, drag, frontDrag }: ReturnType<typeof operatingLoads>) => ({
  down: down + frontLoad,
  drag: drag + frontDrag,
});
const settled = (setup: typeof baseline, density: number) =>
  settle(
    { ...platform, rest: setup.ride },
    (ride, frontRide) => operatingLoads({ ...setup, ride, frontRide }, density),
    (solution) => solution.axles,
  );
const driveControls = [
  ["spread", "Bodywork", 0, 100, 1, "%"],
  ["rpm", "Engine", 3000, 15000, 100, "rpm"],
  ["gear", "Gear", 1, 8, 1, ""],
  ["play", "Playback", 0.25, 2, 0.25, "%"],
] as const;
const controls = [
  ["ride", "Static ride", 18, 95, 1, "mm"],
  ["frontOpening", "Front flap", 0, 100, 1, "%"],
  ["opening", "Rear flap", 0, 100, 1, "%"],
  ["speed", "Air speed", 60, 340, 5, "km/h"],
] as const;
const modes = ["Aerodynamics", "Power unit"] as const;
const viewNames = Object.keys(views) as (keyof typeof views)[];
const studies = Object.keys(driveViews) as Study[];
// Typographic minus, no negative zero, and an optional plus.
function signed(value: number, digits: number, plus = "") {
  const text = Math.abs(value).toFixed(digits);
  return (Number(text) === 0 ? "" : value < 0 ? "−" : plus) + text;
}
function icon(path: string) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
function Segmented<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onSelect: (option: T) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const stripWidth = useRef(0);
  const [mark, setMark] = useState({ x: 0, width: 0 });
  const [fade, setFade] = useState("");
  useLayoutEffect(() => {
    const row = strip.current!;
    function edges() {
      const end = row.scrollWidth - row.clientWidth;
      setFade([row.scrollLeft > 1 && "start", row.scrollLeft < end - 1 && "end"].filter(Boolean).join(" "));
    }
    function place() {
      const active = row.querySelector<HTMLElement>("[aria-pressed=true]");
      const x = active?.offsetLeft ?? 0,
        width = active?.offsetWidth ?? 0;
      setMark((mark) => (mark.x === x && mark.width === width ? mark : { x, width }));
      edges();
      return active;
    }
    function reveal(still: boolean) {
      const active = place();
      if (!active) return;
      const before = active.offsetLeft - 32,
        after = active.offsetLeft + active.offsetWidth + 32 - row.clientWidth;
      const left = before < row.scrollLeft ? before : after > row.scrollLeft ? after : row.scrollLeft;
      if (left !== row.scrollLeft) row.scrollTo({ left, behavior: still ? "auto" : "smooth" });
    }
    reveal(stripWidth.current !== row.clientWidth || matchMedia("(prefers-reduced-motion: reduce)").matches);
    stripWidth.current = row.clientWidth;
    const watch = new ResizeObserver(() => {
      if (stripWidth.current === row.clientWidth) place();
      else {
        stripWidth.current = row.clientWidth;
        reveal(true);
      }
    });
    watch.observe(row);
    row.addEventListener("scroll", edges, { passive: true });
    return () => {
      watch.disconnect();
      row.removeEventListener("scroll", edges);
    };
  }, [value, options]);
  return (
    <div className="pill seg" role="group" aria-label={label} data-fade={fade || undefined}>
      <div ref={strip} className="strip">
        {mark.width > 0 && (
          <span className="mark" style={{ width: mark.width, transform: `translateX(${mark.x}px)` }} />
        )}
        {options.map((option) => (
          <button type="button" key={option} aria-pressed={option === value} onClick={() => onSelect(option)}>
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
// The site's own sliders: fine ticks that rise toward the value, inked up
// to it, each on a whole pixel so the hairlines stay even. The native range
// input above them keeps keys, touch and labels.
const tickCount = 39;
const ticks = Array.from({ length: tickCount }, (_, i) => i);
const Ticks = memo(function Ticks({ position }: { position: number }) {
  const at = position * (tickCount - 1);
  return (
    <span className="ticks" aria-hidden="true">
      {ticks.map((i) => (
        <i
          key={i}
          data-on={i <= at + 0.5 || undefined}
          style={
            {
              "--at": i / (tickCount - 1),
              transform: `scaleY(${0.14 + 0.86 * Math.exp(-((i - at) ** 2) / (2 * 3.2 * 3.2))})`,
            } as React.CSSProperties
          }
        />
      ))}
    </span>
  );
});
// Capturing the pointer would stop Safari's own thumb drag, so listen for
// the release on the window instead.
function scrub(onScrub: (scrubbing: boolean) => void) {
  onScrub(true);
  const held = new AbortController();
  for (const type of ["pointerup", "pointercancel"] as const)
    window.addEventListener(
      type,
      () => {
        held.abort();
        onScrub(false);
      },
      { signal: held.signal },
    );
}
function Slider({
  label,
  min,
  max,
  step,
  value,
  unit,
  disabled,
  title,
  accent,
  onChange,
  onScrub,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
  disabled?: boolean;
  title?: string;
  accent?: boolean;
  onChange: (value: number) => void;
  onScrub?: (scrubbing: boolean) => void;
}) {
  const shown = unit === "rpm" ? value.toLocaleString("en-US") : String(value);
  const joined = unit === "%" || !unit;
  return (
    <label title={title} data-accent={accent || undefined}>
      <span className="setting">
        {label}
        <output>
          {joined ? shown + unit : shown}
          {!joined && <span>{unit}</span>}
        </output>
      </span>
      <span className="rail">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={joined ? shown + unit : shown + " " + unit}
          onPointerDown={onScrub && ((e) => e.button === 0 && scrub(onScrub))}
          onChange={(e) => onChange(Number(e.currentTarget.value))}
        />
        <Ticks position={(value - min) / (max - min)} />
      </span>
    </label>
  );
}
export function Example({
  sliders = SLIDERS,
  progress = 1,
}: { sliders?: Record<string, number>; progress?: number } = {}) {
  const [setup, setSetup] = useState(baseline);
  const [drive, setDrive] = useState<Drive | null>(null);
  const axleView = axleName(drive?.study);
  const savedCamera = useRef({ view: home, pressure: false });
  function study(part: Study) {
    if (!drive) savedCamera.current = { view: { ...state.current.view }, pressure };
    setDrive({ ...driveDefaults, cutaway: true, ...drive, brakes: false, study: part });
    Object.assign(state.current.view, driveViews[part]);
    paintPressure(false);
    explain(false);
  }
  function switchMode() {
    if (!drive) {
      study("Assembly");
      return;
    }
    setDrive(null);
    explain(false);
    paintPressure(savedCamera.current.pressure);
    Object.assign(state.current.view, savedCamera.current.view);
  }
  const [scrubbing, setScrubbing] = useState(false);
  const [accent, setAccent] = useState<Settings["accent"]>("rear");
  // Follow the site's light or dark theme until the visitor picks a tone here.
  const [siteTone, setSiteTone] = useState<Tone>("light");
  const [chosenTone, chooseTone] = useState<Tone | null>(null);
  const [turns, turn] = useState(0);
  const tone = chosenTone ?? siteTone;
  const toneName = tone[0]!.toUpperCase() + tone.slice(1);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () =>
      watchTone(root.current!.parentElement ?? root.current!, (dark) => {
        setSiteTone(dark ? "dark" : "light");
        chooseTone(null);
      }),
    [],
  );
  const [focus, focusOn] = useState<keyof typeof views>("Full");
  const [pressure, paintPressure] = useState(false);
  const [paused, pause] = useState(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [show, toggle] = useState(true);
  const [vortices, setVortices] = useState(false);
  const [details, explain] = useState(false);
  const [failed, fail] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const notes = useRef<HTMLElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const state = useRef<Settings>({
    ...baseline,
    drive,
    focus,
    view: { ...home },
    density: 1.225,
    pitch: 0,
    pressure,
    paused,
    show,
    vortices,
    progress,
    scrubbing,
    accent: "rear",
    tone,
    traces: SLIDERS.traces,
    playback: SLIDERS.playback,
  });
  const sim = useRef<ReturnType<typeof tunnel>>(null);
  const density = (sliders.density ?? SLIDERS.density) / 1000;
  // On track the springs carry the downforce. In power-unit mode the car is parked.
  const parked = !!drive;
  const reference = useMemo(() => totals(settled({ ...baseline, speed: setup.speed }, density).solution), [setup.speed, density]);
  const platformState = useMemo(() => {
    if (parked) {
      const { ride } = setup;
      return { ride, wing: ride, skid: ride, front: ride, rear: ride, rake: 0, plank: 0, plankDrag: 0, solution: operatingLoads(setup, density) };
    }
    return settled(setup, density);
  }, [setup, density, parked]);
  const result = platformState.solution;
  const loaded = useMemo(
    () => ({ ...setup, ride: platformState.ride, frontRide: platformState.wing }),
    [setup, platformState],
  );
  const tyres = tyreLoads(result.axles, platformState.plank);
  // Heave sensitivity: move every clearance 1 mm about the loaded attitude.
  const sensitivity = useMemo(() => {
    if (!details || parked) return null;
    const at = (dh: number) =>
      operatingLoads({ ...loaded, ride: loaded.ride + dh, frontRide: loaded.frontRide + dh }, density);
    const [lo, hi] = [at(-0.5), at(0.5)];
    return {
      down: hi.down + hi.frontLoad - lo.down - lo.frontLoad,
      balance: 100 * (hi.axles.balance - lo.axles.balance),
    };
  }, [details, parked, loaded, density]);
  const wakeView = focus === "Wake" && !pressure;
  const { down, drag } = totals(result);
  // The load on the part this view looks at.
  const part = {
    Front: ["Front wing", result.frontLoad] as const,
    Floor: ["Floor", result.floorLoad] as const,
    Rear: ["Rear wing", result.wingLoad] as const,
  }[focus as "Front" | "Floor" | "Rear"];
  const rise = !drive && (details || focus === "Wake") ? wakeRise(loaded, result) : null;
  const stopped = paused || (!drive && !show && !vortices);
  useLayoutEffect(() => {
    if (probe.current) probe.current.hidden = true;
    Object.assign(state.current, loaded, {
      pitch: platformState.rake,
      drive,
      focus,
      density,
      pressure,
      show,
      vortices,
      paused,
      progress,
      scrubbing,
      accent,
      tone,
      traces: Math.round(sliders.traces ?? SLIDERS.traces),
      playback: sliders.playback ?? SLIDERS.playback,
    });
    sim.current?.wake();
  }, [drive, focus, loaded, platformState, sliders, show, vortices, paused, progress, pressure, density, scrubbing, accent, tone]);
  useEffect(() => {
    const instance = tunnel(
      canvas.current!,
      state.current,
      probe.current!,
      status.current!,
      tags.current!,
      () => pause(true),
      () => play.current?.click(),
    );
    sim.current = instance;
    if (!instance) fail(true);
    return () => {
      instance?.dispose();
      sim.current = null;
    };
  }, []);
  useEffect(() => {
    if (!details) return;
    notes.current?.querySelector("button")?.focus();
    function closeInfo(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      explain(false);
      if (notes.current?.contains(document.activeElement)) info.current?.focus();
    }
    function away(event: PointerEvent) {
      const target = event.target as Node;
      if (!notes.current?.contains(target) && !info.current?.contains(target)) explain(false);
    }
    document.addEventListener("keydown", closeInfo);
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("keydown", closeInfo);
      document.removeEventListener("pointerdown", away);
    };
  }, [details]);
  function look(label: keyof typeof views) {
    focusOn(label);
    if (focus === label || views[focus] !== views[label]) Object.assign(state.current.view, views[label]);
    probe.current!.hidden = true;
    sim.current?.wake();
  }
  function reset() {
    probe.current!.hidden = true;
    if (drive) {
      setSetup({ ...setup, ride: baseline.ride });
      setDrive({ ...driveDefaults, study: "Assembly", cutaway: true });
      Object.assign(state.current.view, driveViews.Assembly);
      pause(matchMedia("(prefers-reduced-motion: reduce)").matches);
      explain(false);
      return;
    }
    setSetup(baseline);
    setVortices(false);
    setAccent("rear");
    focusOn("Full");
    paintPressure(false);
    pause(matchMedia("(prefers-reduced-motion: reduce)").matches);
    toggle(true);
    explain(false);
    Object.assign(state.current.view, home);
    sim.current?.wake();
  }
  const hint = drive
    ? drive.brakes
      ? drive.study === "Front axle"
        ? "335 mm front disc · carbon-carbon"
        : "270 mm rear disc · carbon-carbon"
      : axleView
        ? drive.study === "Rear axle"
          ? "Half-shafts · CV joints · pushrods"
          : "Pushrods · torsion bars · dampers"
        : drive.study === "Battery"
          ? "Energy store · inverter · MGU-K"
          : drive.study === "V6"
            ? "90° V6 · twin overhead cams per bank"
            : drive.study === "Gearbox"
              ? "8 speeds · 4.5:1 final drive"
              : null
    : pressure
      ? "Point at the car to read its pressure"
      : focus === "Sidepod"
        ? "Shoulder and undercut flow"
        : null;
  return (
    <div
      ref={root}
      className="ink-aero"
      role="region"
      aria-label="Aerodynamics simulator, line view"
      data-pressure={pressure}
      data-tone={tone}
    >
      <style>{styles}</style>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="2026 F1 aerodynamic model. Drag or use arrows to orbit. Scroll, pinch or use plus and minus to zoom. Double-click or Home restores the camera. Space plays or pauses."
      />
      <div ref={tags} className="tags" aria-hidden="true" hidden={!vortices || !!drive} />
      <div ref={probe} className="probe" hidden>
        <b />
        <span />
      </div>
      {failed && (
        <div role="status" className="empty">
          WebGL 2 is needed for the model. Force estimates remain available.
        </div>
      )}
      <header>
        <div>
          <div className="instruments">
            {drive ? (
              <>
                <div className="reading">
                  <div className="label">Crankshaft</div>
                  <strong>
                    {drive.rpm.toLocaleString("en-US")} <small>rpm</small>
                  </strong>
                </div>
                <div className="reading">
                  <div className="label">{drive.study === "Front axle" ? "Front axle" : "Rear axle"}</div>
                  <strong>
                    {Math.round(
                      ((drive.rpm * driveRatio(drive.gear)) / finalDrive) *
                        (drive.study === "Front axle" ? rollingRatio : 1),
                    ).toLocaleString("en-US")}{" "}
                    <small>rpm</small>
                  </strong>
                </div>
              </>
            ) : (
              (
                [
                  ["Downforce", down, 15000, reference.down],
                  ["Drag", drag, 4400, reference.drag],
                ] as const
              ).map(([name, value, max, from]) => (
                <div key={name} className="reading" role="group" aria-label={name + " estimate"}>
                  <div className="label">
                    {name}
                    {Math.abs(value - from) >= 5 && (
                      <span className="figure" title="Change from the default setup at this speed, in kN">
                        {signed((value - from) / 1000, 2, "+")}
                      </span>
                    )}
                  </div>
                  <strong>
                    {(value / 1000).toFixed(2)} <small>kN</small>
                  </strong>
                  <div className="meter">
                    <span style={{ width: clamp(value / max) * 100 + "%" }} />
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="estimate">
            <span ref={status} className="status" hidden={!!drive || !(pressure || vortices || (focus === "Volume" && show))} />
            {drive
              ? {
                  Assembly: "Hybrid power unit",
                  Battery: "Battery & MGU-K",
                  Gearbox: "Transmission",
                  V6: "1.6 L V6",
                  "Front axle": "Front suspension",
                  "Rear axle": "Rear suspension",
                }[drive.study] +
                " · " +
                (drive.cutaway ? "Cutaway" : "Enclosed")
              : "L/D " + (down / drag).toFixed(2)}
            {!drive && (
              <>
                {" · Balance "}
                <span className="figure">{(result.axles.balance * 100).toFixed(1)}%</span>
                {" front"}
                {part && (
                  <>
                    {` · ${part[0]} `}
                    <span className="figure">{(part[1] / 1000).toFixed(2)} kN</span>
                  </>
                )}
                {focus === "Front" ? " · Wing ride " : " · Loaded ride "}
                <span className="figure" data-plank={platformState.plank > 0 || undefined}>
                  {Math.round(focus === "Front" ? platformState.wing : platformState.ride)} mm
                </span>
                {platformState.plank > 0 && " on plank"}
              </>
            )}
            {focus === "Wake" && rise !== null && (
              <> · Wake rise ≈ {(rise * 100).toFixed(1)} cm</>
            )}
          </div>
        </div>
        <div className="pill tools">
          {drive ? (
            <button
              type="button"
              className="tool"
              aria-label="Cutaway"
              title="Cutaway"
              aria-pressed={drive.cutaway}
              onClick={() => {
                if (drive.brakes) Object.assign(state.current.view, driveViews[drive.study]);
                setDrive({ ...drive, brakes: false, cutaway: !drive.cutaway });
              }}
            >
              {icon("M4 5h16v14H4zM12 5v14M4 12l7-7M5 19l7-7")}
            </button>
          ) : (
            <button
              type="button"
              className="tool"
              aria-label="Airflow"
              title="Airflow"
              aria-pressed={show}
              onClick={() => toggle(!show)}
            >
              {icon("M3 8h9a3 3 0 1 0-3-3M3 12h15a3 3 0 1 0-3-3M6 16h8a3 3 0 1 1-3 3")}
            </button>
          )}
          <button
            ref={play}
            type="button"
            className="tool"
            aria-label={drive ? (paused ? "Play engine" : "Pause engine") : stopped ? "Play airflow" : "Pause airflow"}
            title={stopped ? "Play" : "Pause"}
            onClick={() => {
              if (!drive && !show && !vortices) {
                toggle(true);
                pause(false);
              } else pause(!paused);
            }}
          >
            {icon(stopped ? "M8 5.5v13l10.5-6.5z" : "M9 6v12M15 6v12")}
          </button>
          <button type="button" className="tool" aria-label="Reset setup and camera" title="Reset" onClick={reset}>
            {icon("M4.5 5v5h5M5 10a8 8 0 1 1 .9 6")}
          </button>
          <button
            type="button"
            className="tool tone"
            aria-label={"Tone: " + toneName}
            title={"Tone: " + toneName}
            onClick={() => {
              chooseTone(toneOrder[(toneOrder.indexOf(tone) + 1) % toneOrder.length]!);
              turn(turns + 1);
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" style={{ transform: `rotate(${turns * 180}deg)` }} />
            </svg>
          </button>
          <button
            ref={info}
            type="button"
            className="tool"
            aria-label="About the physics"
            aria-expanded={details}
            title="About the physics"
            onClick={() => explain(!details)}
          >
            {icon("M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5m0-8.5v.5")}
          </button>
        </div>
      </header>
      <div className="mode-switch">
        <Segmented
          label="Mode"
          options={modes}
          value={drive ? "Power unit" : "Aerodynamics"}
          onSelect={(mode) => {
            if ((mode === "Power unit") !== !!drive) switchMode();
          }}
        />
      </div>
      <footer>
        <div className="meta">
          {drive ? (
            <>
              <Segmented label="Subsystem" options={studies} value={drive.study} onSelect={study} />
              {axleView && (
                <button
                  className="toggle"
                  type="button"
                  aria-pressed={drive.brakes}
                  onClick={() => {
                    const brakes = !drive.brakes;
                    Object.assign(state.current.view, inspectionView(drive.study, brakes));
                    setDrive({ ...drive, brakes, cutaway: brakes || drive.cutaway });
                  }}
                >
                  {icon(
                    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM12 3v3M12 18v3",
                  )}
                  Brake detail
                </button>
              )}
            </>
          ) : (
            <>
              <Segmented
                label="Camera"
                options={viewNames}
                value={focus}
                onSelect={look}
              />
              <button
                type="button"
                className="toggle vortex-switch"
                aria-label="Vortices"
                aria-pressed={vortices}
                onPointerEnter={() => sim.current?.prepare()}
                onFocus={() => sim.current?.prepare()}
                title="Trace the vortices the wings, floor and tyres shed"
                onClick={() => {
                  paintPressure(false);
                  setVortices(!vortices);
                }}
              >
                {icon(
                  "M21 12a9 9 0 1 0-9 9c4 0 7-2.5 7-6.5S16 8 12.5 8 7 10 7 13s2 4.5 4.5 4.5 4-1.5 4-3.5-1.5-3-3-3-2.5 1-2.5 2.2",
                )}
                <span>Vortices</span>
              </button>
              <button
                type="button"
                className="toggle"
                aria-pressed={pressure}
                onPointerEnter={() => sim.current?.prepare()}
                onFocus={() => sim.current?.prepare()}
                onClick={() => {
                  paintPressure(!pressure);
                  setVortices(false);
                }}
              >
                {icon("M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0")}
                Pressure
              </button>
            </>
          )}
          <span className={hint ? "hint" : "hint orbit"}>{hint ?? "Drag to orbit · scroll or pinch to zoom"}</span>
          {drive ? null : vortices ? (
            <div className="scale rotation" title="Streamwise rotation seen from behind the car">
              <span>Clockwise</span> seen from behind <span>Counterclockwise</span>
            </div>
          ) : pressure ? (
            <div className="scale" title="Surface pressure coefficient, relative to ambient pressure">
              Cₚ −3
              <span className="spectrum skin" />
              +1
            </div>
          ) : !show ? null : wakeView ? (
            <div
              className="scale"
              title="Axial speed divided by free-stream speed. Negative values indicate reverse flow."
            >
              Axial speed −0.2× <span className="spectrum velocity" /> 1.5×
            </div>
          ) : (
            <div className="scale" title="Pressure coefficient, relative to ambient pressure">
              Cₚ −1.4
              <span className="spectrum" />
              +0.8
            </div>
          )}
        </div>
        <div className="inputs">
          {drive
            ? driveControls.map((control) => {
                const [key, label, min, max, step, unit] = axleView && control[0] === "spread" ? controls[0] : control;
                const locked = key === "spread" && drive.study !== "Assembly";
                return (
                  <Slider
                    key={key}
                    label={label}
                    min={min}
                    max={max}
                    step={step}
                    unit={unit}
                    value={key === "ride" ? setup.ride : drive[key]}
                    disabled={locked}
                    title={locked ? "Bodywork moves in Assembly" : undefined}
                    onChange={(next) => {
                      if (key === "ride") setSetup({ ...setup, ride: next });
                      else setDrive({ ...drive, [key]: next });
                    }}
                  />
                );
              })
            : controls.map(([key, name, min, max, step, unit]) => (
                <Slider
                  key={key}
                  label={name}
                  min={min}
                  max={max}
                  step={step}
                  unit={unit}
                  value={setup[key] ?? 0}
                  accent={(key === "opening" && accent === "rear") || (key === "frontOpening" && accent === "front")}
                  onScrub={setScrubbing}
                  onChange={(next) => {
                    if (key === "opening") setAccent("rear");
                    if (key === "frontOpening") setAccent("front");
                    setSetup({ ...setup, [key]: next });
                  }}
                />
              ))}
        </div>
      </footer>
      {details && (
        <aside ref={notes} className="notes" aria-label="About the physics">
          <div>
            <b>{drive ? "Power unit · 2026" : "Aerodynamics · 2026"}</b>
            <button
              type="button"
              className="tool"
              aria-label="Close"
              title="Close"
              onClick={() => {
                explain(false);
                info.current?.focus();
              }}
            >
              {icon("M7 7l10 10M17 7 7 17")}
            </button>
          </div>
          {drive ? (
            <div>
              <p>
                Bodywork moves the outer panels. Select a subsystem to inspect it in place. Cutaway reveals the near
                bank, motor windings and gear train. The engaged gear glows orange. Pause to study a stroke.
              </p>
              <p>
                Axle cutaways remove the wheels. Adjust ride height to move the pushrods, rockers and dampers. The steel
                rear shafts and brake discs follow axle speed. Brake detail centres the inboard scoop. Orbit around the
                drum to inspect the rotor and caliper. The duct routing and suspension hardpoints are illustrative.
              </p>
              <p>
                The 90° V6 uses an 80 mm bore, 53 mm stroke, 120 mm rods and three shared journals. The cams run at half
                crank speed. Playback at 1% slows 9,600 rpm to 1.6 revolutions per second.
              </p>
              <p>
                Warm-tinted high-voltage cables connect the pack and inverter to the crank-driven MGU-K. The turbo is
                exhaust-driven. Its displayed speed is illustrative.
              </p>
              <p>
                Packaging, battery modules, valve timing and ratios are engineering estimates. Axle speed assumes a
                locked clutch, straight-line motion and a 4.5:1 final drive. The airflow model uses closed bodywork.
              </p>
            </div>
          ) : (
            <div>
              <p>
                Front wing {(result.frontLoad / 1000).toFixed(2)} kN · Rear wing {(result.wingLoad / 1000).toFixed(2)}{" "}
                kN · Floor {(result.floorLoad / 1000).toFixed(2)} kN
              </p>
              <p>
                C<sub>L</sub>A {((result.down + result.frontLoad) / result.q).toFixed(2)} m² · C<sub>D</sub>A{" "}
                {((result.drag + result.frontDrag) / result.q).toFixed(2)} m² · Dynamic pressure{" "}
                {(result.q / 1000).toFixed(2)} kPa
              </p>
              <p>
                Aero load on the front axle {(result.axles.front / 1000).toFixed(2)} kN · rear axle{" "}
                {(result.axles.rear / 1000).toFixed(2)} kN
                {platformState.plank > 0 && (
                  <>
                    {" "}
                    · aero share on the tyres after the plank {signed(tyres.front / 1000, 2)} ·{" "}
                    {signed(tyres.rear / 1000, 2)} kN
                  </>
                )}
              </p>
              <p>
                Loaded ride: throat {setup.ride} → {platformState.ride.toFixed(1)} mm · front wing{" "}
                {platformState.wing.toFixed(1)} mm · front axle {platformState.front.toFixed(1)} mm · rear axle{" "}
                {platformState.rear.toFixed(1)} mm · skid block {platformState.skid.toFixed(1)} mm · rake{" "}
                {signed((Math.atan(platformState.rake) * 180) / pi, 2)}° (rear high positive)
                {platformState.plank > 0 && (
                  <>
                    {" "}
                    · plank {(platformState.plank / 1000).toFixed(2)} kN, friction{" "}
                    {(platformState.plankDrag / 1000).toFixed(2)} kN
                  </>
                )}
              </p>
              {sensitivity && (
                <p>
                  Raising the car 1 mm: downforce {signed(sensitivity.down, 0, "+")} N · balance{" "}
                  {signed(sensitivity.balance, 2, "+")} points
                </p>
              )}
              <p>
                <b>Wake rise.</b>{" "}
                {rise === null ? (
                  "The tracer did not reach the sampling plane."
                ) : (
                  <>
                    About {(rise * 100).toFixed(1)} cm at {setup.speed} km/h.
                  </>
                )}{" "}
                A virtual tracer starts on the centreline at rear-wing height, 1 m behind the rear axle. This measures
                how far it climbs over the next metre in the mean flow. The extra decimal shows small changes between
                setups.
              </p>
              <p>
                <b>Volume.</b> A 301k-cell steady 3D potential solve follows the car mesh with mirror symmetry and slip
                walls. The grid is 70 × 17.5 × 70 mm. Thin gaps can close at this resolution. The near field excludes
                viscous separation. Loads still use the hybrid model.
              </p>
              <p>
                <b>Vortices.</b> Air spills round every free edge that carries load, from its high-pressure face to the low
                one, and winds up into a vortex. They form along the front endplates, footplates and endplate winglets,
                the flap roots when the flaps open, the bargeboards, floor edges, floor vanes and diffuser walls, and
                the rear endplates. Each tyre adds a pair at the road and a pair off its shoulders. Strength is the
                change in load at the edge, in m²/s. The winglet load includes downwash from the front wing tip.
                Orange spins counterclockwise and blue clockwise, seen from behind. The arrow on each label shows the
                turn from where you are looking. Cores widen along the edge that feeds them, then spread slowly
                downstream, drifting with the solved flow, each other and their reflections in the road. Streaks wind
                at the real swirl rate. Core sizes, tyre and floor-vane strength, the splits between endplate edges and
                the share of floor leakage that rolls up are estimates. Breakdown and merging are not modelled.
              </p>
              <p>
                <b>Unsteady wake.</b> Full, Volume and Wake blend into a reduced model 0.75–1.02 m behind the rear axle.
                Eight offline lattice Boltzmann runs vary ride and both wings with moving road and rolling tyre
                boundaries. The fit uses the mean and three linear terms. Wake colours show axial speed relative to the
                incoming air. Slow air turns sand and stalled or reversed flow orange. Grey traces show the approach.
                The tick marks free-stream speed. Where the coarse grid closes the wing slots, profile drag sets an
                estimated velocity deficit. A pressure projection balances the mean flow. A vortex pair sized from the
                wing load adds upwash. The tips roll inwards as the cores spread. The display fades at the sampled
                boundary, before full recovery. Volume colours show pressure, referenced downstream to the outer edge of
                each slice. The coarse 62.5 mm grid can seal the floor gap. Reynolds number is much lower than race
                conditions. A ninth run supplies a repeating 20-frame velocity and pressure history. Its amplitude
                follows the eight runs. Small eddies around the tyres and wingtips are synthetic. The solver cannot
                resolve race-scale turbulence.
              </p>
              <p>
                <b>Air speed.</b> Higher speed raises dynamic pressure with the square of speed. The path changes more
                subtly. At lower Reynolds numbers a thicker boundary layer restricts the wing slots, increases floor
                losses and shifts diffuser separation. Free wakes spread at a fixed rate. Wing and floor pressure
                include a low-Mach correction. Wall corrections use 240 km/h as a reference. Flow over the small flaps
                may still be laminar at low speeds, where the turbulent wall estimate is less reliable. The 3D potential
                field stays fixed for a given shape. Playback only changes animation time.
              </p>
              <p>
                <b>Wing.</b> The front pair rotates up to 18° about its leading hinge and the rear pair up to 34° about
                its trailing hinge. A vortex panel model estimates circulation and finite-span induced drag. Three
                sections per fixed diveplane contribute to the loads and guide flow on both faces. Footplate flow uses a
                variable-area channel and an estimated turn around the tyre. Intermediate positions let you inspect the transition. The flap you last moved glows orange at its
                trailing edge, and so does its slider. Near-surface traces on both wings and the diffuser use Head’s
                turbulent boundary-layer model. They leave the surface at predicted separation. Wing separation affects
                the traces only.
              </p>
              <p>
                <b>Floor.</b> The plan, the 50 mm step beside the plank and the diffuser follow the reference volumes
                in the FIA’s 2026 technical regulations. The bargeboards, sidepods and
                visible edges were matched by eye to the McLaren MCL40 as upgraded for the 2026 British and Azerbaijan
                Grands Prix. Teams do not publish their undersides, so the fences and the edge detail
                are estimates. Suction builds behind the leading edge, runs along the flat floor and recovers through
                the diffuser, which kicks up 0.53 m ahead of the rear axle. The channel model balances that recovery
                against friction and leakage at the open edges.
              </p>
              <p>
                <b>Platform.</b> The slider sets the static ride height, level front to rear. At speed each axle
                compresses under its own aero load, so the car heaves and pitches. The floor reads its clearance at
                the diffuser throat and the front wing at its own load centre. Each corner is an estimated 450 N/mm
                heave rate in series with a tyre rate taken from 7 mm static deflection under 800 kg. The rendered
                body takes all of the travel and the tyres keep their static shape. The skid block touches the road
                when the clearance there, 1.5 m ahead of the rear axle, falls to the plank’s 10 mm. The plank then carries the
                remaining load and adds friction drag, which is not included in the aerodynamic drag above. Balance is the front axle&apos;s share of downforce,
                taken from load centres and the pitching moment of drag about the rear contact patch. Heave
                sensitivity raises every clearance by 1 mm about the loaded attitude. Floor load peaks near 30 mm
                throat clearance and falls to about a third at skid-block contact. The default setup settles to about
                39 mm at 240 km/h and 22 mm at 340 km/h, just past the peak, and the balance moves forward by a point.
              </p>
              <p>
                <b>Pressure.</b> Orange marks pressure above ambient and blue marks suction. Lines join equal pressure.
                Point at any part to read it. The bodywork comes from a 3D potential solve around the whole car on a 36
                × 22 × 28 mm grid, run once in your browser. The wings use their panel loads on every element, scaled
                to match the lift shown above. The floor uses its channel model. Tyres and steep rear faces take an
                estimated base pressure, since ideal flow cannot separate. Parts in another part’s wake, such as the
                rear tyres, see less pressure on a real car.
              </p>
              <p>
                <b>Particles.</b> Blue indicates suction, grey ambient and orange higher pressure. Particle
                spacing follows local speed in slow motion. Sidepod flow is traced through the same 3D solve as the pressure. Wing slots follow the moving blade surfaces. Nose, halo, floor-edge and cooling paths use
                estimated deflection and losses. The base flow is steady. Full follows each tyre’s paired vortices into
                the same mean wake, carrying particle travel time across the transition. Outside Wake, colour represents
                pressure. Wake strength and unsteady motion are estimates. Combined loads include both wings, the
                floor, tyres and estimated body drag. Flaps are independently adjustable. The front solution includes a
                mirrored vortex system below the road and a spreading wake estimate at the sidepods.
              </p>
              <p>
                Estimates for this geometry assume air density of {density.toFixed(3)} kg/m³ and empirical floor losses
                and tyre drag. This is a reduced-order model without full-car CFD or team calibration.
              </p>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
