import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { beginLink, startGlCanvas, uniformsOf } from "@/live/kit/glCanvas";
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
import { multigrid } from "@/live/kit/multigrid";
import { raceCar, roadPoints, roadSpacing, type RaceCar } from "@/live/kit/raceCar";
import { RaceControls, useRaceCar } from "@/live/kit/RaceControls";
import { wheelArt, wheelDisplay, wheelLock, wheelMesh, wheelPose, wheelTargets } from "@/live/kit/raceWheel";
import { axleLoads, heaveStiffness, settle, tyreLoads, wheelbase } from "@/live/kit/aeroPlatform";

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
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z]: V, [a, b, c]: V): V => [y * c - z * b, z * a - x * c, x * b - y * a];
function unit(v: V): V {
  const d = Math.hypot(...v) || 1;
  return [v[0] / d, v[1] / d, v[2] / d];
}

// Metres, rear axle at x=0, positive x downstream. The two flaps share a hinge line.
const frontAxle = -wheelbase;
export const span = 1.13;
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
  { x: 0.168, y: 0.747, c: 0.26, angle: -0.6, camber: 0.02, thickness: 0.085 },
  { x: 0.4275, y: 0.753, c: 0.104, angle: 24, camber: 0.05, thickness: 0.09 },
  { x: 0.5215, y: 0.8045, c: 0.1165, angle: 33, camber: 0.045, thickness: 0.08 },
];
// Lower and upper edge of the rear endplate at each station.
const rearEndplate = [
  [0.155, 0.735, 0.79],
  [0.2, 0.67, 0.838],
  [0.25, 0.65, 0.862],
  [0.3, 0.6, 0.874],
  [0.36, 0.36, 0.879],
  [0.45, 0.256, 0.88],
  [0.56, 0.279, 0.88],
  [0.63, 0.302, 0.88],
  [0.68, 0.42, 0.88],
  [0.735, 0.585, 0.878],
];
// Below the wing each endplate sweeps inboard to the diffuser.
const endplateBeam = (y: number) => span / 2 + 0.005 - 0.2 * smooth((0.675 - y) / 0.3);
const spoon = (z: number) => 0.012 * smooth((Math.abs(z) / (span / 2)) ** 1.6);
// The mainplane's leading edge climbs further than its slot towards the tips.
const tipLift = 2.7;
const topFlap = sections[2]!;
const pivotX = topFlap.x + topFlap.c * Math.cos((topFlap.angle * pi) / 180);
const pivotY = topFlap.y + topFlap.c * Math.sin((topFlap.angle * pi) / 180) + spoon(span / 2);
const rearRotation = (opening: number) => (((28 * pi) / 180) * opening) / 100;
export const frontSections = [
  { x: -4.38, y: 0.059, c: 0.346, angle: 3.4, camber: 0.049, thickness: 0.103 },
  { x: -4.055, y: 0.098, c: 0.124, angle: 16, camber: 0.036, thickness: 0.084 },
  { x: -3.946, y: 0.155, c: 0.109, angle: 20, camber: 0.031, thickness: 0.076 },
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
  if (i === 0) return [x, y + rise * (1 + tipLift * (1 - t) ** 2), z];
  // Both blades turn as one rigid assembly about the two outboard bearings.
  const angle = rearRotation(opening);
  return [x + rise * Math.sin(angle), y + rise * Math.cos(angle), z];
}
// Floor plan from the reference volumes in Appendix C2 of the FIA's 2026
// technical regulations. The outer floor sits one step above the reference
// plane under the chassis, where the plank mounts. The diffuser kicks up
// between two sidewalls and ends ahead of the rear wing.
export const floorPlan = { lead: -2.15, kick: -0.525, exit: 0.3, step: 0.05, wall: 0.345, corner: -0.335, skin: 0.012 };
const table = (points: [number, number][]) => (x: number) => {
  let k = 0;
  while (k < points.length && x >= points[k]![0]) k++;
  if (k === 0 || k === points.length) return points[k && k - 1]![1];
  const a = points[k - 1]!,
    b = points[k]!;
  return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
};
const floorHalf = table([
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
const boardPanels = [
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
const kinematicViscosity = 1.5e-5;
const referenceDisplacement = (length: number) =>
  0.046 * length * ((length * (baseline.speed / 3.6)) / kinematicViscosity) ** -0.2;
type FlowRegime = { layerScale: number; beta: number; speed?: number };

// Discrete vortex method. Bound circulation at quarter-panel, no normal velocity
// at three quarters. Strengths are divided by freestream speed, so have units of m.
// Everything about a wing that its height above the road leaves unchanged.
function wingShape(
  opening: number,
  profiles: typeof sections,
  width: number,
  { layerScale, beta }: FlowRegime,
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
  const length = profiles.reduce((a, b) => a + b.c, 0);
  const aspect = width / length;
  const panels = profiles.flatMap((_, k) =>
    Array.from({ length: 10 }, (_, i) => {
      const a = foil(k, i / 10, opening, 0, profiles),
        b = foil(k, (i + 1) / 10, opening, 0, profiles);
      return {
        x: mix(a[0], b[0], 0.25),
        y: mix(a[1], b[1], 0.25),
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
    return range * vertical;
  };
  // Normal velocity at each control point from a unit vortex on every panel.
  const direct = Float64Array.from(
    panels.flatMap((p) =>
      panels.map((q) => {
        const dx = p.cx - q.x,
          dy = p.cy - q.y;
        return (beta / (tau * (dx * dx + beta2 * dy * dy))) * (dx + dy * p.slope);
      }),
    ),
  );
  const upwash = panels.map((p) => spanFactor(p.cx, p.cy));
  return { panels, length, aspect, beta2, spanFactor, direct, upwash };
}
function eliminate(row: Float64Array, top: Float64Array, column: number) {
  const f = row[column]! / top[column]!;
  for (let k = column + 1; k < top.length; k++) row[k] = row[k]! - f * top[k]!;
}
// Keep the few most recent results of a pure function.
function recent<A extends unknown[], T>(size: number, solve: (...args: A) => T) {
  const kept: { args: A; value: T }[] = [];
  return (...args: A) => {
    let at = kept.findIndex((entry) => args.every((arg, i) => arg === entry.args[i]));
    if (at < 0) {
      at = kept.length;
      kept.push({ args, value: solve(...args) });
    }
    const [entry] = kept.splice(at, 1);
    kept.unshift(entry!);
    if (kept.length > size) kept.pop();
    return entry!.value;
  };
}
const shapeOf = recent(12, (opening: number, profiles: typeof sections, width: number, layerScale: number, beta: number) =>
  wingShape(opening, profiles, width, { layerScale, beta }),
);
// One pass over the car solves up to six wings.
const wingAt = recent(
  8,
  (
    opening: number,
    profiles: typeof sections,
    width: number,
    layerScale: number,
    beta: number,
    groundGap: number | undefined,
    onset: number,
  ) => {
  const shape = shapeOf(opening, profiles, width, layerScale, beta);
  const { length, aspect, beta2, direct } = shape;
  const near = (y: number) => (groundGap === undefined ? 1 : smooth((y + groundGap) / 0.074));
  const spanFactor = (x: number, y: number) => shape.spanFactor(x, y) * near(y);
  const panels = shape.panels.map((p) => ({ ...p, strength: 0 }));
  const n = panels.length;
  const rows = panels.map((p, i) => {
    const row = new Float64Array(n + 1);
    const factor = shape.upwash[i]! * near(p.cy),
      upwash = (2 * factor) / (pi * efficiency * width);
    for (let j = 0; j < n; j++) {
      let normal = direct[i * n + j]! + upwash;
      if (groundGap !== undefined) {
        // Opposite image circulation enforces zero through-flow at the road.
        const q = panels[j]!;
        const dx = p.cx - q.x,
          imageY = p.cy + q.y + 2 * groundGap;
        normal -= (beta / (tau * (dx * dx + beta2 * imageY * imageY))) * (dx + imageY * p.slope);
      }
      row[j] = normal;
    }
    row[n] = p.slope - onset * factor;
    return row;
  });
  // Gaussian elimination with partial pivoting.
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(rows[i]![j]!) > Math.abs(rows[pivot]![j]!)) pivot = i;
    const top = rows[pivot]!;
    rows[pivot] = rows[j]!;
    rows[j] = top;
    for (let i = j + 1; i < n; i++) eliminate(rows[i]!, top, j);
  }
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i]!;
    let sum = row[n]!;
    for (let k = i + 1; k < n; k++) sum -= row[k]! * panels[k]!.strength;
    panels[i]!.strength = sum / row[i]!;
  }
  let circulation = 0;
  for (const p of panels) circulation += p.strength;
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
  },
);
const wing = (
  opening: number,
  profiles: typeof sections,
  width: number,
  { layerScale, beta }: FlowRegime,
  groundGap?: number,
  onset = 0,
) => wingAt(opening, profiles, width, layerScale, beta, groundGap, onset);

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
// The front wing's horseshoes: six along each edge, with 6 m of wake.
const tipLines = tipEdges.flatMap(({ share, at }) =>
  Array.from({ length: 6 }, (_, i) => {
    const [x, y, z] = at((i + 0.5) / 6);
    const line = (x: number, z: number): V => [x, y, z];
    return { share: share / 6, right: line(x, z), left: line(x, -z), rightEnd: line(x + 6, z), leftEnd: line(x + 6, -z) };
  }),
);
// Vertical velocity a straight vortex from a to b adds at p (Biot–Savart).
function lift(p: V, a: V, b: V, strength: number) {
  const ax = p[0] - a[0],
    ay = p[1] - a[1],
    az = p[2] - a[2];
  const bx = p[0] - b[0],
    by = p[1] - b[1],
    bz = p[2] - b[2];
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2];
  const tx = y * az - z * ay,
    ty = z * ax - x * az,
    tz = x * ay - y * ax;
  const from = 1 / Math.hypot(ax, ay, az),
    to = 1 / Math.hypot(bx, by, bz);
  const reach = x * (ax * from - bx * to) + y * (ay * from - by * to) + z * (az * from - bz * to);
  // The core keeps the velocity finite close to the line.
  const core = 0.02 ** 2 * (x * x + y * y + z * z);
  return (strength * reach * ty) / (4 * pi * (tx * tx + ty * ty + tz * tz + core));
}
// Downwash that the front wing's horseshoe of vortices puts on the diveplane,
// with its mirror image under the road.
function diveOnset([x, y, z]: V, circulation: number, gap: number) {
  let w = 0;
  for (const [level, sign] of [
    [y, 1],
    [-y - 2 * gap, -1],
  ] as const) {
    const p: V = [x, level, z];
    for (const { share, right, left, rightEnd, leftEnd } of tipLines) {
      const strength = sign * share * circulation;
      w += lift(p, right, rightEnd, strength) + lift(p, left, leftEnd, -strength) + lift(p, left, right, strength);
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
  frontWingX = -4.22;
export const platform = { contact: plankContact, stiffness: heaveStiffness(deflection), throat: throatX, wing: frontWingX };
const frontChord = frontSections.reduce((a, b) => a + b.c, 0);
const foreArea = 2 * frontHalf * frontChord;

// Outboard of the diffuser walls the suction bleeds to ambient at the open
// floor edge, so that strip carries half the channel pressure on average.
const floorStrips = Array.from({ length: 160 }, (_, i) => {
  const { lead, exit, wall, corner } = floorPlan;
  const dx = (exit - lead) / 160;
  const x = lead + (i + 0.5) * dx;
  const width = 2 * wall + Math.max(0, floorHalf(x) - wall) * (1 - smooth((x - corner + 0.12) / 0.12));
  return { x, dx, width, rise: channelRise(x), climb: channelRise(x + dx / 2) - channelRise(x - dx / 2) };
});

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
  const { lead, kick, exit } = floorPlan;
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
    (_, rise) => (predicted * effective) / (effective + rise),
  );
  const core = coreVelocity(diffuserFlow.mean(exit));
  const throat = (core * effective) / gap;
  const floorCp = (x: number, rise?: number) => {
    const losses = 0.06 + friction * clamp((x - lead) / runup);
    const recovered = efficiency * expansion(diffuserFlow.mean(Math.min(exit, x), rise));
    // Suction builds behind the leading edge as the edge vortices seal the floor.
    return (smooth((x - lead) / 0.5) * (1 - core ** 2 * (1 + losses - recovered))) / regime.beta;
  };
  // Section mean includes the stagnant region above the separated core.
  const floorSpeed = (x: number) => (throat * gap) / (gap + channelRise(x));
  let floorLoad = 0,
    floorMoment = 0,
    pressureDrag = 0;
  let floorArea = 0;
  for (const { x, dx, width, rise, climb } of floorStrips) {
    const suction = -q * floorCp(x, rise);
    floorArea += width * dx;
    floorLoad += suction * width * dx;
    floorMoment += suction * width * dx * x;
    pressureDrag += suction * 2 * floorPlan.wall * climb;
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
  [-4.444, 0.178, 0.162, 0.039, 0],
  [-4.415, 0.208, 0.14, 0.069, 0],
  [-4.31, 0.238, 0.134, 0.087, 0],
  [-4.07, 0.334, 0.162, 0.101, 0],
  [-3.69, 0.452, 0.222, 0.109, 0],
  [-3.33, 0.552, 0.262, 0.147, 0],
  [-2.88, 0.624, 0.249, 0.197, 0],
  [-2.7, 0.638, 0.16, 0.255, 0],
  [-2.55, 0.644, 0.063, 0.282, 0],
  [-2.435, 0.65, 0.025, 0.296, 0],
  [-2.23, 0.655, 0.017, 0.313, 0.179],
  [-2.045, 0.665, 0.017, 0.317, 0.192],
  [-1.79, 0.685, 0.018, 0.312, 0.176],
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
export function wallWidth(x: number, y: number, first = openingStart) {
  const [, top, base, width] = sectionAtX(tub, x, first);
  const mid = mix(base, top, 0.59);
  const h = clamp(Math.abs(y - mid) / (y > mid ? top - mid : mid - base));
  return width * (1 - h ** (2 / 0.78)) ** 0.36;
}
// Section of the survival cell. It follows the painted tub to the driver's back,
// then closes on the rear bulkhead that carries the engine.
const cellStations = [
  ...tub.slice(4, 13).map((row) => row.slice(0, 4)),
  [-1.484, 0.7, 0.024, 0.29],
  [-1.3, 0.672, 0.027, 0.284],
  [-1.146, 0.655, 0.03, 0.276],
];
const cellWidth = (x: number) => sectionAtX(cellStations, x)[3];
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

const coverCrown = (x: number, z: number) => {
  const [, mid, , ry, rz] = sectionAtX(engineCover, x);
  return mid + ry * (1 - clamp(Math.abs(z) / rz) ** (2 / coverShape)) ** (coverShape / 2);
};
// Centreline of the halo, from inside the engine cover to the pillar.
const haloRail = [
  [-1.12, 0.7, 0.142],
  [-1.29, 0.764, 0.18],
  [-1.42, 0.79, 0.213],
  [-1.55, 0.799, 0.242],
  [-1.7, 0.806, 0.264],
  [-1.87, 0.814, 0.274],
  [-2.04, 0.826, 0.266],
  [-2.17, 0.832, 0.235],
  [-2.27, 0.824, 0.168],
  [-2.335, 0.802, 0.084],
  [-2.357, 0.788, 0],
];

const haloTop = haloRail.at(-1) as V;
// x, shoulder height, undercut height, outer beam, inner edge, downwash channel depth.
const podStations = [
  [-2.08, 0.578, 0.352, 0.662, 0.325, 0.006],
  [-1.97, 0.571, 0.336, 0.684, 0.323, 0.014],
  [-1.71, 0.502, 0.3, 0.69, 0.324, 0.036],
  [-1.29, 0.408, 0.246, 0.682, 0.178, 0.05],
  [-1.05, 0.368, 0.215, 0.658, 0.167, 0.054],
  [-0.83, 0.348, 0.197, 0.604, 0.151, 0.05],
  [-0.63, 0.334, 0.204, 0.508, 0.152, 0.036],
  [-0.48, 0.32, 0.23, 0.4, 0.127, 0.018],
  [-0.32, 0.302, 0.23, 0.29, 0.088, 0.006],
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
  [-2.121, 0.484, 0.497],
  [-2.137, 0.5277, 0.508],
  [-2.158, 0.549, 0.506],
  [-2.18, 0.557, 0.488],
  [-2.2, 0.558, 0.458],
  [-2.215, 0.556, 0.425],
  [-2.227, 0.551, 0.383],
  [-2.235, 0.54, 0.344],
  [-2.227, 0.4932, 0.327],
  [-2.21, 0.3805, 0.325],
  [-2.197, 0.299, 0.331],
  [-2.183, 0.279, 0.355],
  [-2.163, 0.276, 0.386],
  [-2.141, 0.287, 0.417],
  [-2.123, 0.3265, 0.442],
  [-2.115, 0.4058, 0.471],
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
  const back: V = [-1.65, 0.385 + 0.56 * (b[1] - 0.425), s * 0.494 + 0.85 * (b[2] - s * 0.47)];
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
  Assembly: { target: -1.84, yaw: -0.42, pitch: 0.36, zoom: 0.62 },
  V6: { target: -0.878, yaw: -0.29, pitch: 0.24, zoom: 3.26 },
  Battery: { target: -1.537, yaw: -0.29, pitch: 0.88, zoom: 2.94 },
  Gearbox: { target: -0.282, yaw: 0.31, pitch: 0.41, zoom: 2.94 },
  "Front axle": { target: -3.21, yaw: -1.16, pitch: 0.38, zoom: 1.68 },
  "Rear axle": { target: -0.12, yaw: 1.16, pitch: 0.38, zoom: 1.68 },
  Cockpit: { target: -2.17, yaw: pi / 2, pitch: 0.3, zoom: 1 },
};
type Study = keyof typeof driveViews;
// Where the driver's eyes sit, and two places to look at the wheel from.
const perches = {
  Driver: { eye: [-1.7, 0.71, 0], yaw: pi / 2, pitch: 0.3, zoom: 1 },
  Wheel: { eye: [-1.763, 0.646, 0], yaw: pi / 2, pitch: 0.3, zoom: 1.32 },
  // The wheel comes off its column and turns round for this one.
  Paddles: { eye: [-1.7, 0.7, 0], yaw: pi / 2, pitch: 0.36, zoom: 1.3 },
} as const satisfies Record<string, { eye: V } & Omit<View, "target">>;
type Perch = keyof typeof perches;
function inspectionView(study: Study, brakes = false) {
  if (!brakes) return driveViews[study];
  // Each view faces the open side of the shroud, where the caliper sits.
  return study === "Front axle"
    ? { target: frontAxle, yaw: -1.22, pitch: 0.2, zoom: 3.5 }
    : { target: -0.035, yaw: -1.84, pitch: 0.145, zoom: 4.17 };
}
const driveDefaults = { spread: 100, rpm: 9600, gear: 5, play: 1, brakes: false, perch: "Driver" as Perch };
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
type UnitPart = "exhaust" | "cooling" | "engine" | "battery" | "gearbox" | "cell" | "frame";
type UnitRange = { part: UnitPart; caseSide: number; start: number; end: number };
type Panel = { start: number; end: number; delta: V; housing: boolean; wheels: boolean; steering: boolean };

// Steering rack centre, carried by the front bulkhead.
const rackX = -3.545,
  rackHeight = 0.318;
export const brakeOpening = (front: boolean) =>
  front
    ? { width: 0.076, height: 0.122, x: 0.205, y: 0.074, diameter: 0.335 }
    : { width: 0.05, height: 0.088, x: 0.184, y: 0.056, diameter: 0.27 };
type RunningPart =
  | "duct"
  | "drum"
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
  | "piston"
  | "canister"
  | "spring";
type AxleRange = { front: boolean; side: number; kind: RunningPart; start: number; end: number };
const along = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const axleName = (view?: Study) => view === "Front axle" || view === "Rear axle";
// The pushrod fixes the distance to a point on the rocker. Solve the
// intersection in the rocker's plane, choosing the outboard branch.
export function suspensionPose(front: boolean, s: number, mm: number) {
  const tyre = front ? frontTyre : rearTyre;
  const gap = mm * 0.001;
  const hub: V = [front ? frontAxle : 0, hubHeight(tyre), s * (wheelCenter(tyre) - tyre.rim * 0.56)];
  const diff: V = [-0.055, 0.318 + gap, s * 0.137];
  const mount = hub[2] + s * 0.041;
  const apex: V = [hub[0] - 0.012, hub[1] + (front ? 0.1 : 0.104), mount];
  const base: V = [hub[0] - (front ? 0.041 : 0.061), hub[1] - (front ? 0.086 : 0.031), mount];
  const foot: V = [base[0] - 0.014, base[1] + 0.011, mount - s * 0.013];
  // The front track rod runs ahead of the lower arm and parallel to it, the
  // rear one behind the axle. The rear lower leg meets the front upright
  // above the forward one, so the two form no conventional wishbone.
  const toe: V = front ? [hub[0] - 0.115, hub[1] - 0.05, mount] : [hub[0] + 0.09, hub[1] - 0.012, mount];
  const heel: V = front ? [hub[0] + 0.034, hub[1] - 0.052, mount] : base;
  const pivot: V = front ? [-3.1, 0.455 + gap, s * 0.084] : [-0.163, 0.376 + gap, s * 0.07];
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
  // The heave spring joins the two front rockers across the car.
  const tie = turn(0.076, -0.024);
  tie[0] += 0.034;
  const centre: V = [tie[0], tie[1], 0];
  const anchor: V = [
    pivot[0] + (front ? -0.238 : 0.216),
    pivot[1] - (front ? 0.085 : 0.114),
    s * (front ? 0.077 : 0.071),
  ];
  return { hub, diff, foot, pivot, head, pin, anchor, apex, base, heel, toe, tie, centre };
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
        if (front) {
          frames.canister = axisFrame(rest.centre, rest.tie, pose.centre, pose.tie, 0, true);
          frames.spring = axisFrame(rest.centre, rest.tie, pose.centre, pose.tie);
        }
      }
      if (!front) frames.halfshaft = axisFrame(rest.diff, rest.hub, pose.diff, pose.hub, side * angle);
      frames.rim = frames.brake = frames.hub = axisFrame(h, axis, h, axis, front ? angle * rollingRatio : angle);
    },
  };
}
// The parts that turn with the front wheels.
const steeredParts = new Set<RunningPart>(["rim", "tread", "carcass", "hub", "brake", "drum", "duct"]);
function steeredFrame(frame: Float32Array, side: number, angle: number) {
  const { hub } = suspensionPose(true, side, 0);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const turned = new Float32Array(frame);
  for (let i = 0; i < 16; i += 4) {
    const w = i === 12 ? 1 : 0;
    const x = frame[i]! - w * hub[0],
      z = frame[i + 2]! - w * hub[2];
    turned[i] = c * x + s * z + w * hub[0];
    turned[i + 2] = c * z - s * x + w * hub[2];
  }
  return turned;
}
// Run a job in the background a few milliseconds at a time, so the view that
// needs its result opens at once. Asking for it early runs the rest in one go.
function ahead(job: Generator<void, void>, delay: number) {
  let done = false;
  const advance = () => (done = !!job.next().done);
  function slice() {
    const until = performance.now() + 3;
    while (!done && performance.now() < until) advance();
    if (!done) timer = setTimeout(slice, 12);
  }
  let timer = setTimeout(slice, delay);
  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    finish() {
      cancel();
      while (!done) advance();
    },
  };
}
// Corner points of the surface under construction, reused by every surface.
let scratch = new Float64Array(0);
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
    const offset = vertices.length / stride,
      width = cols + 1,
      tagged = material + (removable && material < 20 ? 20 : 0);
    if (scratch.length < 3 * (rows + 1) * width) scratch = new Float64Array(6 * (rows + 1) * width);
    const pts = scratch;
    let at = 0;
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const q = point(i / rows, j / cols);
        if (wheelHardware) {
          if (wheelHardware === frontTyre) q[0] += frontAxle;
          q[1] += hubHeight(wheelHardware) - rearTyre.radius;
          const depth = (Math.abs(q[2]) - 0.757) / 0.181;
          q[2] = Math.sign(q[2]) * (wheelCenter(wheelHardware) + (depth * wheelHardware.rim) / 2);
        }
        pts[at++] = q[0];
        pts[at++] = q[1];
        pts[at++] = q[2];
      }
    for (let i = 0; i <= rows; i++) {
      const above = 3 * Math.max(0, i - 1) * width,
        below = 3 * Math.min(rows, i + 1) * width,
        row = 3 * i * width,
        u = i / rows;
      for (let j = 0; j <= cols; j++) {
        // A wrapped surface takes its seam normals from across the seam.
        const across = 3 * (wrap ? j % cols : j),
          next = row + 3 * (wrap ? (j + 1) % cols : Math.min(cols, j + 1)),
          last = row + 3 * (wrap ? (j + cols - 1) % cols : Math.max(0, j - 1)),
          p = row + 3 * j;
        const ax = pts[below + across]! - pts[above + across]!,
          ay = pts[below + across + 1]! - pts[above + across + 1]!,
          az = pts[below + across + 2]! - pts[above + across + 2]!,
          bx = pts[next]! - pts[last]!,
          by = pts[next + 1]! - pts[last + 1]!,
          bz = pts[next + 2]! - pts[last + 2]!;
        const nx = ay * bz - az * by,
          ny = az * bx - ax * bz,
          nz = ax * by - ay * bx,
          size = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        const v = j / cols;
        vertices.push(
          pts[p]!,
          pts[p + 1]!,
          pts[p + 2]!,
          nx / size,
          ny / size,
          nz / size,
          tagged,
          u,
          v,
          move ? move(u, v) : ride,
        );
        if (i < rows && j < cols) {
          const a = offset + i * width + j,
            b = a + width;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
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
  function brakeDuct(front: boolean, s: number, hub: V, mark: (kind: RunningPart) => void) {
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
        // The mouth narrows downward to clear the pushrod.
        const lateral = (rz + r) * across * (out ? 1 : 1 + 0.3 * vertical * (1 - smooth(u / 0.3)));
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
    // Two tracts over the disc feed the caliper halves. A shroud on the far
    // side ducts the rest through the disc vents.
    const disc = mouth.diameter / 2,
      toward = front ? 1 : -1;
    for (const dz of [0.047, 0.113])
      grid(
        weave,
        28,
        16,
        (u, v) => {
          const a = mix(1.95, 0.62, u),
            r = disc + 0.0125 + 0.0065 * Math.sin(tau * v);
          const w = mix(0.012, 0.017, u) * Math.cos(tau * v);
          return [
            x + toward * r * Math.cos(a),
            y + r * Math.sin(a),
            z + s * (mix(0.083, dz, smooth(u / 0.55)) + w),
          ];
        },
        true,
      );
    const shroud = (m: number, from: number, to: number, a: number, b: number) =>
      grid(m, 4, 56, (u, v) => {
        const r = mix(from, to, u),
          angle = mix(1.85, 4.2, v);
        return [x + toward * r * Math.cos(angle), y + r * Math.sin(angle), z + s * mix(a, b, u)];
      });
    for (const wall of [0, 0.002]) {
      shroud(weave, disc * 0.6, disc - 0.002, 0.056 - wall, 0.057 - wall);
      shroud(weave, disc - 0.002, disc + 0.006, 0.057 - wall, 0.065 - wall);
      shroud(weave, disc + 0.006 + wall, disc + 0.006 + wall, 0.065, 0.1);
      shroud(weave, disc + 0.006, disc - 0.002, 0.1 + wall, 0.108 + wall);
      shroud(weave, disc - 0.002, disc * 0.74, 0.108 + wall, 0.109 + wall);
    }
    for (let i = 0; i < 7; i++) {
      const a = mix(2.05, 4, i / 6),
        r = disc * 0.89;
      const p: V = [x + toward * r * Math.cos(a), y + r * Math.sin(a), z + s * 0.1105];
      tube(graphite, p, [p[0], p[1], p[2] + s * 0.0016], 0.009, 0.0075, 14);
    }
    mark("duct");
    // Curved blade ahead of the drum. It turns tyre wake into the wheel.
    const blade: Surface = (u, v) => {
      const a = mix(front ? 2.42 : 2.2, front ? 4.08 : 3.98, u);
      const r = drumRadius + 0.016 + (front ? 0.044 : 0.056) * v * Math.sin(pi * mix(0.16, 0.86, u));
      return [
        x + r * Math.cos(a),
        y + r * Math.sin(a),
        z + s * (-0.022 - 0.012 * v - 0.016 * Math.sin(pi * u)),
      ];
    };
    laminate(weave, blade, 2, 0.0022, 40, 8);
    for (const u of [0.14, 0.5, 0.86]) {
      const seat = blade(u, 0.1),
        a = Math.atan2(seat[1] - y, seat[0] - x);
      tube(satin, seat, [x + (drumRadius - 0.012) * Math.cos(a), y + (drumRadius - 0.012) * Math.sin(a), z + s * 0.005], 0.005, 0.005, 10, 0.5);
    }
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
    const center: V = [front ? frontAxle : 0, hubHeight(tyre), s * wheelCenter(tyre)];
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
    const { hub, foot, head, diff, apex, base, heel, toe } = suspensionPose(front, s, 0);
    brakeDuct(front, s, hub, mark);
    mark("drum");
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
    for (const end of front ? [apex, base, heel, toe] : [apex, base, toe]) {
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
    // The joints sit in pockets, so each carbon leg emerges from the skin.
    const socket = (x: number, y: number) => wallWidth(x, y, 0) - 0.02;
    for (const [x, y, z, end, width] of front
      ? ([
          // The upper rear leg drops well below the forward one for anti-dive.
          [-3.47, 0.435, socket(-3.47, 0.435), apex, 0.034],
          [-2.87, 0.345, socket(-2.87, 0.345), apex, 0.033],
          [-3.47, 0.285, socket(-3.47, 0.285), base, 0.037],
          [-2.77, 0.262, socket(-2.77, 0.262), heel, 0.034],
          [rackX, rackHeight, socket(rackX, rackHeight), toe, 0.019],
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
      if (front) tube(titanium, [x, y, s * (z - 0.034)], a, 0.024, 0.015, 16, 0.6);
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
        const { pivot, head, pin, anchor, tie, centre } = suspensionPose(front, s, 0);
        const [x, y, z] = pivot;
        const dx = front ? -0.28 : 0.245;
        ride = 1;
        if (!front && s === 1) {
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
          const seat: V = front ? [pt[0], y - 0.012, s * (cellWidth(pt[0]) - 0.03)] : [pt[0], 0.282, s * 0.102];
          tube(graphite, pt, seat, 0.015, 0.023);
          ellipsoid(titanium, seat, front ? 0.019 : 0.023, front ? 0.019 : 0.024, front ? 0.012 : 0.023);
          if (!front) tube(graphite, seat, [pt[0], 0.26, 0], 0.024, 0.023);
        }
        for (const k of [-1, 1])
          tube(
            alloy,
            anchor,
            front
              ? [anchor[0] + k * 0.03, anchor[1] - 0.02, s * (cellWidth(anchor[0]) - 0.03)]
              : [anchor[0] + k * 0.04, 0.24, s * 0.093],
            0.012,
          );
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
        if (front) {
          tube(alloy, pivot, tie, 0.017, 0.011, 12, 0.84);
          tube(titanium, [tie[0] - 0.012, tie[1], tie[2]], [tie[0] + 0.012, tie[1], tie[2]], 0.012);
        }
        mark("rocker");
        tube(weave, anchor, along(anchor, pin, 0.59), 0.022, 0.022, 20);
        for (const f of [0.03, 0.13, 0.52, 0.56])
          tube(titanium, along(anchor, pin, f), along(anchor, pin, f + 0.024), 0.023, 0.023, 20);

        ellipsoid(titanium, anchor, 0.018, 0.018, 0.018);
        mark("damper");
        tube(steel, along(anchor, pin, 0.32), pin, 0.008);
        mark("piston");
        if (front) {
          const [cx, cy] = centre,
            reach = Math.abs(tie[2]);
          tube(satin, centre, [cx, cy, s * 0.02], 0.0135, 0.0135, 20);
          tube(titanium, [cx, cy, s * 0.02], [cx, cy, s * 0.025], 0.02, 0.02, 20);
          mark("canister");
          tube(steel, centre, tie, 0.006);
          grid(
            orange,
            96,
            6,
            (u, v) => {
              const a = tau * 4 * u,
                r = 0.0165 + 0.0032 * Math.cos(tau * v);
              return [
                cx + r * Math.cos(a),
                cy + r * Math.sin(a),
                s * (mix(0.028, reach - 0.012, u) + 0.0032 * Math.sin(tau * v)),
              ];
            },
            true,
          );
          mark("spring");
        }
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
    const edge = (x: number) => 0.886 - 0.134 * clamp((x + 2.425) / 0.525);
    laminate(
      weave,
      (u, v) => {
        const x = mix(-2.595 + 0.075 * v ** 1.6, -1.93, u);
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
      const x = mix(-2.592 + 0.03 * v ** 2, -2, u);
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
    for (const x of [-2.45, -2.25, -2.07]) {
      const u = (x + 2.592) / 0.592;
      const base = slats[0]!(u, 0.5);
      tube(carbon, [x, 0.056, base[2]], base, 0.006, 0.005, 12, 0.5);
      tube(carbon, base, slats[1]!(u, 0.5), 0.005, 0.005, 12, 0.5);
      tube(carbon, slats[1]!(u, 0.3), x < -2.4 ? blade((x + 2.556) / 0.148, 0.02) : fence((x + 2.4) / 0.398, 0.02), 0.005);
    }
    const brace = blade(0.5, 0.2);
    tube(weave, [-2.59, 0.27, s * (wallWidth(-2.59, 0.27) - 0.01)], brace, 0.009, 0.007, 16, 0.6);
    ellipsoid(carbon, brace, 0.016, 0.012, 0.008);
    ellipsoid(carbon, [-2.59, 0.27, s * wallWidth(-2.59, 0.27)], 0.019, 0.014, 0.008);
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
      [-2.075, 0.606, 0.612, 0.028, 0.008],
      [-2.125, 0.628, 0.607, 0.026, 0.008],
      [-2.195, 0.654, 0.599, 0.023, 0.008],
      [-2.248, 0.682, 0.595, 0.024, 0.01],
    ]);
    stay(0.096, 0.384, 0.028, 0.013, [
      [-2.075, 0.592, 0.402, 0.031, 0.009],
      [-2.14, 0.619, 0.445, 0.03, 0.007],
      [-2.215, 0.65, 0.487, 0.027, 0.007],
      [-2.267, 0.682, 0.536, 0.024, 0.01],
    ]);
    const sections = [
      [-2.315, 0.0001, 0.0001],
      [-2.31, 0.018, 0.073],
      [-2.29, 0.034, 0.103],
      [-2.257, 0.039, 0.112],
      [-2.219, 0.038, 0.113],
      [-2.211, 0.035, 0.11],
      [-2.211, 0.03, 0.104],
      [-2.218, 0.028, 0.101],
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
        return [mix(-2.215, x, u) - bow * u * (1 - u), mix(0.7, y, u), mix(0.595 * s, z, u)];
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
    grid(carbon, 1, 1, (u, v) => [mix(-2.234, -1.484, u), 0.365, (v - 0.5) * 0.414]);
    const nose: Surface = (u, v) => body(split * u, 1 - 2 * Math.abs(v - 0.25), v > 0.25 ? -1 : 1);
    ellipsoid(carbon, [-4.444, 0.17, 0], 0.004, 0.009, 0.038);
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
    ellipsoid(graphite, [-1.735, 0.49, 0], 0.115, 0.156, 0.191);
    ellipsoid(carbon, [-1.69, 0.627, 0], 0.092, 0.065, 0.144);
    // Lift the painted skin clear. The steering stays with the survival cell.
    panel([0, 0.82, 0]);
    tube(graphite, [-2.36, 0.46, 0], [-2.188, 0.516, 0], 0.023);
    fairing(
      weave,
      [
        [-2.211, 0.523, 0, 0.059, 0.102],
        [-2.191, 0.523, 0, 0.074, 0.119],
        [-2.169, 0.523, 0, 0.071, 0.116],
      ],
      1,
      0.39,
    );
    fairing(
      carbon,
      [
        [-2.17, 0.54, 0, 0.038, 0.064],
        [-2.165, 0.54, 0, 0.035, 0.062],
      ],
      1,
      0.22,
    );
    for (let i = -4.9; i <= 5; i++) ellipsoid(i < 1 ? alloy : orange, [-2.168, 0.584, 0.009 * i], 0.003, 0.003, 0.003);
    for (const s of [-1, 1]) {
      tube(rubber, [-2.19, 0.47, 0.114 * s], [-2.19, 0.58, 0.114 * s], 0.02);
      tube(orange, [-2.17, 0.5, s * 0.065], [-2.159, 0.5, s * 0.065], 0.012);
      for (const h of [0.5, 0.565]) ellipsoid(alloy, [-2.168, h, s * 0.084], 0.006, 0.009, 0.009);
    }
    // A stand-in seen from outside. The detailed wheel replaces it up close.
    panel([0, 0, 0], false, false, true);
    for (const s of [-1, 1]) {
      tube(graphite, [-1.76, 0.61, 0.105 * s], [-1.87, 0.416, 0.067 * s], 0.027, 0.027, 12, 0.32);
      // One continuous halo arc: out of the engine cover's shoulder, along the
      // cockpit and in to the central pillar.
      grid(
        weave,
        72,
        20,
        (u, v) => {
          const [x, y, z] = station(haloRail, u) as V;
          const a = station(haloRail, Math.max(0, u - 0.001)) as V,
            b = station(haloRail, Math.min(1, u + 0.001)) as V;
          const t = unit(minus(b, a)),
            across = unit(cross(t, [0, 1, 0])),
            up = cross(across, t);
          const root = x > -1.72 ? smooth(1 - (y - coverCrown(x, z)) / 0.085) : 0;
          const r = 0.043 * (1 - 0.55 * smooth((x + 1.46) / 0.26)) * Math.cos(tau * v),
            h = 0.022 * Math.sin(tau * v);
          const px = x + r * across[0] + h * up[0],
            py = y + r * across[1] + h * up[1],
            pz = z + r * across[2] + h * up[2];
          // The leg's edges settle onto the skin, which leaves a fillet either side.
          const settled = root > 0 ? mix(py, coverCrown(px, pz) - 0.003, root * Math.cos(tau * v) ** 2) : py;
          return [px, settled, s * pz];
        },
        true,
      );
    }
    tube(weave, haloTop, [-2.525, 0.62, 0], 0.037, 0.052, 24, 0.44);
    ellipsoid(weave, haloTop, 0.029, 0.024, 0.027);
    panel([0, 0.82, 0]);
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
            -4.227 + 0.085 * u + r * Math.cos(tau * v),
            0.064 + 0.12 * u,
            s * (0.113 - 0.052 * u + 0.014 * Math.sin(pi * u) + 0.009 * Math.sin(tau * v)),
          ];
        },
        true,
      );
      ellipsoid(carbon, [-4.228, 0.063, s * 0.113], 0.047, 0.011, 0.018);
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
      const blend = smooth((x + 2.115) / 0.12) * (1 - smooth((x + 0.785) / 0.29));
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
        return [-1.65, mix(0.385, y, u), mix(0.494 * s, z, u)];
      },
      true,
    );
    for (let i = 0; i < 31; i++) {
      const z = s * (0.413 + i * 0.0054);
      tube(graphite, [-1.654, 0.335, z], [-1.654, 0.434, z], 0.0014, 0.0014, 6);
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
  function panel(delta: V = [0, 0, 0], housing = false, wheels = false, steering = false) {
    panels.push({ start: panels.at(-1)?.end ?? 0, end: indices.length, delta, housing, wheels, steering });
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
        const rise = 0.016 * smooth((x + 1.9) / 0.3);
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
    const bib = -2.825;
    // Reference plane: the bib, the body under the chassis and its boat tail.
    const keel = (x: number, v: number): V => {
      const t = 2 * v - 1,
        half = keelHalf(x);
      const z = half * Math.min(1, Math.abs(t) / 0.8);
      const flank = smooth((Math.abs(t) - 0.8) / 0.2);
      const top = x < lead ? 0.028 : step + ramp(x);
      return [x, mix(0.08 * Math.max(0, z - 0.25), top, flank), Math.sign(t) * (z + 0.006 * flank)];
    };
    grid(carbon, 96, 60, (u, v) => keel(mix(bib, exit, u), v));
    grid(weave, 24, 24, (u, v) => {
      const x = mix(bib, lead + 0.03, u);
      return [x, 0.028, mix(-1, 1, v) * (keelHalf(x) + 0.006)];
    });
    for (const x of [bib, exit])
      grid(carbon, 1, 60, (u, v) => {
        const [, y, z] = keel(x, v);
        return [x, mix(y, x < lead ? 0.028 : step + ramp(x), u), z];
      });
    tube(carbon, [-2.71, 0.027, 0], [-2.68, 0.17, 0], 0.009, 0.007, 14, 0.5);
    // Plank, 10 mm thick, with its skid blocks flush in the lower face.
    const plankHalf = table([
      [-2.82, 0.075],
      [-2.56, 0.125],
      [-1.3, 0.125],
      [-0.35, 0.05],
    ]);
    const plank = (x: number, v: number): V => {
      const t = 2 * v - 1;
      return [x, -0.01 * (1 - smooth((Math.abs(t) - 0.96) / 0.04)), plankHalf(x) * clamp(t / 0.96, -1, 1)];
    };
    grid(satin, 48, 50, (u, v) => plank(mix(-2.82, -0.35, u), v));
    for (const x of [-2.82, -0.35])
      grid(satin, 1, 50, (u, v) => {
        const [, y, z] = plank(x, v);
        return [x, y * u, z];
      });
    for (const [x, half] of [
      [-2.57, 0.05],
      [-1.5, 0.05],
      [-0.75, 0.035],
    ] as const)
      for (const s of [-1, 1])
        grid(titanium, 1, 1, (u, v) => [x + (u - 0.5) * 0.13, -0.0104, s * (0.028 + half * v)]);
    // Floor inlet: four strakes under one thick partition.
    for (const s of [-1, 1]) {
      const partition: Surface = (u, v) => [
        mix(-2.17 + 0.05 * (2 * v - 1) ** 2, -2.03, u),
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
        [-1.382, 0.968],
        [-1.205, 0.963],
        [-0.44, 0.868],
        [-0.201, 0.827],
        [-0.157, 0.812],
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
        [-1.493, 0.868, 0, 0.101, 0.128],
        [-1.363, 0.858, 0, 0.111, 0.128],
        [-1.04, 0.79, 0, 0.09, 0.094],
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
      [-1.493, 0.101, 0.128],
      [-1.509, 0.097, 0.123],
      [-1.516, 0.087, 0.109],
      [-1.498, 0.078, 0.097],
      [-1.44, 0.072, 0.09],
    ];
    const throat: Surface = (u, v) => {
      const [x, ry, rz] = station(lip, u) as V;
      const a = tau * v,
        round = (n: number) => Math.sign(n) * Math.abs(n) ** 0.88;
      return [x, 0.868 + ry * round(Math.sin(a)), rz * round(Math.cos(a)) * (1 - 0.24 * Math.sin(a))];
    };
    grid(carbon, 24, 64, throat, true);
    for (const s of [-1, 1]) tube(carbon, [-1.49, 0.79, 0.045 * s], [-1.47, 0.945, 0.02 * s], 0.007, 0.006, 12, 0.6);
    for (const s of [-1, 1]) {
      grid(decal, 18, 4, (u, v) => [
        -0.959 + 0.459 * (s > 0 ? u : 1 - u),
        0.83 + 0.066 * v - 0.04 * (s > 0 ? u : 1 - u),
        s * 0.0101,
      ]);
    }
    tube(carbon, [-1.446, 0.95, 0], [-1.446, 1.06, 0], 0.019);
    tube(graphite, [-1.446, 1.063, -0.131], [-1.446, 1.063, 0.131], 0.026, 0.026, 20, 0.78);
    tube(orange, [-1.446, 1.063, -0.033], [-1.446, 1.063, 0.033], 0.027, 0.027, 20, 0.8);
    panel([0.4, 0.8, 0]);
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
          const y = mix(0.305, 0.737 + 0.01 * t, u);
          return [x, y, s * (0.104 + 0.011 * u + 0.013 * Math.sin(tau * v) * (1.32 - 0.75 * t))];
        },
        true,
      );
      laminate(
        rearPaint,
        (u, v) => {
          const [x, base, top] = station(rearEndplate, u) as V;
          const y = mix(base, top, v);
          return [x, y, s * endplateBeam(y)];
        },
        2,
        0.005,
        40,
        40,
      );
      // Carbon stays turn inboard below the endplates and seat in the crash structure.
      const stay = [
        [0.4, 0.262, 0.052, 0.055, 0.008],
        [0.44, 0.262, 0.14, 0.06, 0.009],
        [0.48, 0.264, 0.24, 0.066, 0.008],
        [0.51, 0.268, 0.345, 0.07, 0.006],
        [0.514, 0.278, 0.368, 0.07, 0.005],
        [0.514, 0.296, 0.37, 0.07, 0.004],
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
      tube(alloy, [hinge[0], hinge[1], s * (span / 2 - 0.015)], [hinge[0], hinge[1], s * (span / 2 + 0.012)], 0.008);
      for (const [x, y] of [
        [hinge[0], hinge[1]],
        [0.28, 0.79],
        [0.4, 0.79],
        [0.5, 0.34],
      ] as const)
        fastener([x, y, s * (endplateBeam(y) + 0.004)], s, 0.008);
      tube(graphite, [0.735, 0.69, s * endplateBeam(1)], [0.735, 0.868, s * endplateBeam(1)], 0.008);
      tube(lamp, [0.74, 0.698, s * endplateBeam(1)], [0.74, 0.86, s * endplateBeam(1)], 0.005);
    }
    grid(
      weave,
      24,
      24,
      (u, v) => [
        0.289 + 0.046 * Math.cos(tau * v) * (1 - 0.46 * u) + 0.013 * u,
        mix(0.736, 0.925, u),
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
      tube(graphite, [-3.89, 0.24, 0.088 * s], joint, 0.006);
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
  // Yields between parts, so a page can build the unit in short slices.
  function* powerUnitSteps() {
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
    ride = 0;
    const forks = Array.from({ length: 4 }, (_, j) => motion.push((_, __, g) => [selector(j, g), 0, 0, 0]) - 1);
    for (const s of [-1, 1]) {
      yield;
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
    ride = 0;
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
    ride = 0;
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
  function powerUnit() {
    const steps = powerUnitSteps();
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  }
  return { vertices, indices, chassis, bargeboard, flaps, linkages, panels, powerUnit, powerUnitSteps, axleParts, suspension };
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
    rest: low.vertices,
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
      if (step > 0 ? x >= 0.75 : x <= -2.8) break;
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
const wakeScales = [0.011998073322566475,0.001593092881788419,0.0026019943042064277,0.004925729721549928,0.0005901802595206133,0.00015239998346238624,0.00010308718646135856,0.00043320808354325183,0.0000019563933995765024,2.6135698078185557e-7,2.578663544392023e-7,0.0000012436016338078055,0.00005272437092356794,0.00001634670216150171,0.000008810456387522652,0.000030837777092700866];
const wakeMotion = "gICAfYCAgX2AgIF9gIGAfICBf3uAgXx6gIF5eoCBd3qAgXd7f4B4fH6AeX19gHp/f4SAfn+DgH5/g399f4R+fYCHeXyBh3N7goZseoKEaXqBgWl7foBsfHyAb315gHJ/fYyAgH2Lf4B/iH6Af4l9foCMd3yCjG97hIlneoWEYnqEf2J6gH5lfHx/aX14gG1/fJeBgH2WgYB/j4CAgI1/f4GPfHyEjnR6holqeYiBY3mHemB6hHpie359Zn15gGp/fZyCgH6bhX9/lYZ+gI+DfIKNf3qFjXh5iYZveIt8Z3iLdGJ6iHRhe4J5ZH17fmd/f52Df4CciH6BmIt9gZGJe4KKgneHh3l2jYByd5B1a3iQbmV5jG9ie4V2Yn19fGV/gZmDfYKYiX2ClY17go+NeYOGhXWJf3d0knZzdpZtbniVaWh6j2tjfIdyYX1/eWN/hIuCe4SLh3qFiYt5hYWMdoR+hHOOdHdymGx1dppmcHiXZWl6kGljfIdwYX5/d2J/iH6Beop+hHmMfYd4jXiJdo5vhHOVaHt0m2R3d5thcHmWYml7jmdjfIZtYX5+dGJ/i3SAeY10gXmQc4N4km+Ed5VpgneYY353mV93eJdfcHqRYWl8imVkfYNsYX59c2N/im2AeoxsgXqOa4F5kWiBeZNkgHmUYHt6k111e49eb3yLYGh9hWVkfoBsY397cmSAhmiAe4dngXuJZoF7i2OAe4xhfXuMXnl7i15zfIhfbn2EYml+gWdlf31tZH96c2aAfoJ/e36CfXt+gnt8foJ5fH+Cd3x/gXV8f4F0fX+AdH1/gHV+foB2fn2AeH98gHmAe419fXuNeH18jHJ9fYpsfX+IZn2AhmF9gYNffYKAYH2Af2N9fX5ofnt/bH94f3CAeZt8fnqadH58mGx9fpRkfYGPXX2EiVd8hoNUfIZ9VX2Eell9gHpgfnt7ZX93fWqAead9f3qldn59oW9+gJpofYSSYHyIiFl7i39Ve4x3VHyJc1d9hHNcfn53Yn94e2eAe6x/fn2pfH1/o3h8g5tye4eQa3uMhGN6kHhdepFvWXuPa1l8iW1bfYJyX396eGSAf6mBfYCmgnyDn4J7hpV+eouJdnmQfG15lXBleZdnX3qVY1x7jmZcfYZuXn59dWKAhJ6De4Wbh3uHlYl6iouHeY5+fniVcXN4m2ZqeJ1fZHmaXWB7kmJdfYhqXX5+cmB/iY2DeoqLiXqMhYx5j3yKeJNwgniaZXd3n11ueKFZaHmcWWJ7k15efYlnXX5/b19/jnuCeY96h3mSdYl4lG2Jd5hjgneeW3l3oVZxeKBUaXqaV2N7kVxefYdkXX5+bV5/kG2BeZFrg3mUaIV4l2KEeJtbgHidVXl4nlJxeZtSanuVVmR8jFxffYRjXX98a1+AjWOAeY9igXmRYIJ5lFyBeZZXfXmYU3h6llFxe5NSanyNVmR9hlxgfn9kX396a2CAh1+Ae4legHuLXIB7jVl+e45We3uOVHZ8jVNwfIlVan2FWWR+gF9hf3tmYH93bWKAfIJ+f3yCe398gniAfYF1gH6Bc4B/gHGBf4BygX+Ac4F/f3WBfn93gX1/eIJ8gHqCd4x7gXiMcoF6immBfIhhgX6FW4GAgliBgX9ZgYF9XIGAfGKBfXxngXp9bIF3fXGBeJp5gXmYa4F7lV+Bf49UgYOITYCGgUqAiHtLgId2UICFdFeBgHVegXt3ZYF2emuBeqR5gXyha4F/m16AhJJUgIiHTX+NfEl/j3NKf45sTYCLalOAhWxbgH5xYYF3dWeBf6h7gIGjcICEm2Z/iY9efo6BV36TdFN+lmlRfpZiUn6SYFV/i2RagIJqX4B5cWSBhKJ+foadeH6KlHN9joZsfJR3ZnyZaV98nV5bfZ1YWH2ZWFh+kF1af4ZlXYB8bWGAi5WAfYyQgHyPh358lHl5e5prcnufXmp7o1Rje6NQXnyeUlt+lFhaf4lhXIB+al+AkYOCe5J/hHuVd4R6mWuBep9feXqkVHB6p01oe6ZLYnygTl19llVbfopeW39+Z12AlXGCepZthXqZZ4V6nV6CeaJUfHmmTHN6qEhre6VIZHyeTF59k1NbfohcWn99ZVyAlWKBepZgg3qZW4N6nVWAeqFOe3qjSHR6o0Zse59HZXyXS199jVJbfoRbWn97ZFyAkFmAe5JXgXuUVIB6l1B+e5pLeXubSHN7mUZsfJVIZX2OTV9+hlRcf35cW394ZV2AiFWAfIpUf3yMUn58jk98fI9Md3yPSnJ9jkprfYpMZX6FUWB+f1hcf3lfXIB0Z16Ae4F+hXyBeoV8gXeFfYF0hn6AcoZ/gHGGf39yhn9/dIV/f3aFfn94hX1/eoR8f3yEd4h6hniHb4Z6hmWGfIRdhn+BWIaBfleGgntZhYJ6XoWAeWSFfXpqhHp7cIR3fHSDepF4h3uQaIZ+jFmGgYdPhoWASIWIeUeFinNKhYlwUYSGb1mEgXBhhHtzaIN2dm6DgJl3hoGWZoaFkFeFiYZMhY57RYSRcUSEk2hHhJFkToSNY1WDhmZdg39qZIN3b2qChpx4hYiXaYSMjV2EkYFTg5ZzToOaZkyCm1xNgppXUYKVV1aCjFxcgoNiYoJ5ameCjZZ7g4+QcYKThWiCmHdhgZ1nW4GhWViBo1BWgaFMV4GcTlmBklRcgodcYIJ8ZWSBlIh+gZaCeYCZeHSAnmluf6RbaH+oTmJ/qkZef6hEW4ChR1uAlk5bgYpYXYF9YWGBmXeAf5tyf3+faHx+o1x3fqhPcX6sRWp+rkBjfqs/Xn+jRFuAl0tagIpVW4B+X16BnGWAfp5igX2hWn99pVF7fapHdX2tQG19rTxmfqk9YH6gQlx/lEpZgIhUWoB8XVyAmliAfZxVgH2fUH99okl7faZDdX2oPm59pjxnfqE+YH6ZQ1t/jktZf4NUWIB5XVuAk1CAfZVOf32XS319mkZ5fZ1CdH2dP25+mz5nfpZBYH6PRlt/hk1Yf31WWIB1X1qAiU5/fopNfn6MSnt+jkd4fpBFc36QQ21+jkNmf4pGYH+ES1t/fVJYgHdaWIBxYlqAfIB+i3yAeot9gHeLfoB1i3+Ac4t/f3OLgH90ioB/dop/f3iJf397iH5/fYZ9f36FeoN6jHuDcIx8gmaLf4Bfi4F9W4uDe1uKhHleioN3Y4mCd2mIf3hwh3x5dYZ4enmFf4h4jICHaIyChFqLhn9Qi4l5S4qLc0uKjG5PiYtrV4iIa1+Hg2xnhn1vboV3cnSEh413i4mKZYuMhFaLj3xMipNyR4mWaUeJlmFLiJRdU4ePXVuGiGBkhoBlaoV4anCEkI13ipKJZ4qVgVmJmXVQiJ1oTIigXEyHoFRPh51PVYaXUFyGjlVihYRbaIR6Ym2DmIh5iJqCbYideGKHoWtbhqVcVoaoUFWFqUdWhaVEWYWeRl2ElExhhIhUZYN8XWmDn3x8hqF2dIakbG2FqF5mhKxQYYSvRV6Erz5dg6s8XIOjQF6Dl0dgg4pQYoN9WWWCpG1+hKVoeYSoXnSDrFJvg7BGaYKzPWSCsjhggq04XoKkPV2CmERdgopOX4J8WGKCpF5/g6ZafIKpUniCrEhzgrA/bYGyOGeBsDVigas3XoGhPFuBlERagYdOW4F6V16BoFJ/gqFPfYGkSXmBp0N0gao8boGrOGiBqTZigaM5XYGZPlqBjkZYgYFPWIF2WFuBlkx/gZhKfIGaRniBnUF0gZ89boGfOmiBnDphgZc9XIGOQliBhElWgXpSVoByWlmAiUt/gopKe4GMR3iBj0RzgZBBbYGQQGeBjUBhgYlDW4GCSFeBe09UgHNWVYBtXliAfoB+kX6Ae5F+gHmRf393kIB/dpCBf3aPgX93joF+eY2AfnyMgH5+i39/gIl+f4GHfoB7kX9/cpGAfmqRgn1kkIR7Yo+GeWKPhndljoZ2a42EdnGLgXZ3in54fIh7eX+HhYB5kYZ/a5GIfV+Qi3lXkI11U4+PcFSOkGxZjY5pYIyLaGiKhmpwiYBtdoh6cHuGj4F3kZF/Z5CTe1qQlnRRj5lsTY6aZE6Nml5UjJhaXIuSWmWKi1xtiINhc4d7ZneFmoB3j5x9Z4+edluOoW1SjaNiT42lWFGMpFBWi6BMXYqaTGSJkVBrh4ZWcIZ8XXSFpHt5jaV2a42nbmCMqmNZjK1XVouuS1eKrURaiahBX4igQmWIlUdpholPboV8V3GEq3J6i6xtcIuuZGeKsVhhirNMXom0QV2IszteiK05YYekPGSGmENnhYpLaoR8U2yDrmZ8ia9hdImxWG6JtE5oiLdDZIe3OmGHtTZghq82YIalOmGFl0FjhIlKZYR7UmeDrVp9iK5Wd4iwT3KHs0Zsh7U+Z4a1N2OGsjRghas2XoWhOl2ElEJeg4VKX4N4U2KCplF+h6dOeYepSXOGrEJuhq08aIWtOGOFqjZfhKM4XISYPVqDjEVZg39NW4JzVV6BmUx+hptKeYadR3OGn0JuhaA+aIWgO2KEnDtdhJY9WYONQlaDgklVgndRVoFuWFqBik1+hotLeYWNSXOFj0ZthZBDZ4SPQmGEjEJbg4dFV4OASVOCd09SgW9WU4FoXVeAgH9/l4B/fZeAf3uWgX96loF/eZWCf3qUgn97k4J+fZGCfn+QgX6BjoB/g4x/f4SKg318l4R8dpaFfHCWhntslYh6apSJeGuTiXdvkol2dJGHdXqPhHZ/jYF3g4t+eIaJjHp6lo15b5aOeGeVkHZhlZJyXpSTb2CTk2tlkZFpbJCOaHSOiWl7jIRrgIp+boSJmHd5lpl2a5Wac2GVnG9alJ5pWJOeY1qSnl5gkJtaaI+VWXGNjlt4jIZffop+Y4GIpHR4laVyapSmbl+UqGdZk6lgV5KpWFqRp1Fgj6NNaI6cTXCMk092i4hUe4l+Wn6Hr295k69sbJOwZ2GSsV9bkbJWWpCyTVyPr0ZijqpDaI2hQ2+Llkd0iopNeIh9VHuGtml6kbZlbpG3X2WQuFZfj7lNXo64RF+NtD5jjK48aIukPmyKl0NwiYlJdId8UXaFuGF7j7ldcY+6V2mPu05jjrtGYY26PmGMtjpii646ZYqkPGiJlkJrh4dJbYZ5UXCEtVl8jrZWc463UGyNuElmjLhCYoy3PWCLsjpgiqo6YYmfPmKHkURkhoNLZoV1UmmDrFR8ja1RdIyuTW2Mr0dni7BCY4quPl+JqT1diaE+XIeWQl2GiUhehXxPYINwVmOCnVJ8jJ5QdYugTG6LoUhoiqFEYomgQl6Im0Jah5REWIaKSFeFf01XhHRUWYJpWl2Bi1N8i4xSdYqOT26Kj01oiY9KYomOSVyIiklXhoRLVIV8T1KEc1RSg2pZVIFiX1iAgn9/noJ/f52Cf36dg399nIN/fZuDf36ahH+AmIN+gZeDfoOVgn6Fk4J/h5CBf4eOiHp+nYl6ep2Jenecinp2m4t6dpqMeHeZjHd7mIx2gJaKdoWUiHaJkoV3jJCCeY6Nk3R8nZR0dpyUdHGclXNtm5ZybZqXb3CYlmx1l5Vqe5WSaoKTjWqIkYhsjI+Db46NoG97nKFvcpyhbmubomxnmqJpZ5miZWqYoGFwlp1eeJSYXYCSkl6GkIpgi46DZI2MrWp6m61pcJutaGiarWVjma1hY5isW2eXqVZulaRTdpOeUX6RlVOEj4tWiI2BW4qLuGZ6mrhlb5m3YmaZt15imLZZYpe0U2aVsE5tlKpKdZKhSnyQlkyCjotQhYx/VYeKv2J6mL9gb5i+XWaXvVhilrxSYpW5TGWUtEhrkq1FcpGjRniPlkl9jYlOgIp8U4KIwV56l8Bcb5bAWWeWv1Rilb1OYZS6SWOStUVokaxEbY+hRnKNlEl2i4VPeYl3VHuHvFt6lbxZcJW8VmiUu1Fjk7pMYJK2SGGRsUZjj6hGZ46cSGuMjk1uioBScYdyWHOFslp7lLJYcZOyVWmTslFjkrBOX5GtS16Pp0lfjp5KYIyTTWOKhlFliHhXaIZsXGuDoVt7kqJZcpKiV2mRolRjkKFRXo+eT1uOmU9ajJFQWoqHU1uIe1ddhm9cYIRkYWOCjV57kY5dcpGPW2qQj1ljj49WXY6NVVmMiFVWioFXVIl5WlSGb11WhGZiWIJdZlyAg3+Ap4R/gaaEf4GmhH+CpYR/gqOEf4SihX+FoIV/h56Ef4mchH+KmYN/i5eDf4qUjXmApo15gKaNeYCljnqBpI56g6OPeYWhj3mJn454jZ2NeJKbi3iVmIl5l5aHepeTmXF/pplxfaWZcn2kmXJ9o5lyf6KZcYOhmXCIn5dujp2VbpOakW6YmI1vmpWIcZqTp2l+padpeqSmanikpmt4o6VreqKkaX6gomeFnp9ljJybZJKalWSXl45mmpSIaZqStGN9pLRjd6OyZXSjsWVzoq9ldaGtY3qfqWCBnaVdiZueXJGZl1yWlo5emZOFYpiQv198o75gdKK8YG+iumFuobdgcJ+0XXaer1p+nKhYhpqgV42XlleTlYtalZKBXpWPxl17ocVecqHDXmygwF5qn7xda564WnGdslh5m6pWgZigVYiWlFeNk4hakJB7XZCNx156oMZecKDEXmmfwV1mnr1cZ524WWybsVdzmahWepedV4GUkFmGkYNciI52YImLwmB6n8FgcJ6/X2ievV5jnbldY5u0W2aZrVpsl6NZcpWXW3iSil18jnxhf4tvZIGItmR6nbZjb521Ymecs2Fim69gYJmqXmGXo15llZpeaZKOYG6PgWNyjHRmdYloaXiFpWh6nKVncJukZmeao2VhmaBkXZecY12VlmNeko1kYZCCZWWMd2hoiWtra4Zgbm6DkWx7mZFrcJmRa2eYkGpgl45oXJWLaFmThWhZkH5pWo11a1yKa21fhmFwYoNYc2aAhX+BtYV/g7SFf4WzhX+HsoV/iLCFf4quhX+MrIV/jamFf4+nhX+PpIV/kKCEgI+dkHiCtJB5hrOQeYqykHqPsZB7k7CQe5eukHuarJB7nqmPe6Gmjnujo418o6CLfaGdnm+Cs51wh7OccYuynHOQsZt1la+adZqtmnWfq5l1pKiXdammlHWropF2q5+OeKmcq2WCsqtnhbKpaomxp22NsKVvk66kcZitonGfqp9wpaicb6qll2+topJxrZ6Nc6ubuF+AsbdhgrG1ZYSwsmmIr69sja6rbpOsqG6bqaNtoqeebKikl2ysoJBurJ2IcKqZw1x/sMFefrC+Y36vumeArrZrha2xbY2rrG2VqKVsnaWea6SilWypnoxtqpuCcKeXyV19r8dgea/EZHeuv2h4rbpsfau0boWprW6Op6Vul6OcbZ6gkW6jnIZwpJh7cqKUymJ8rshkda7FaHGtwGxxrLpvdaq0cXynrHGFpaNxjqGYcZadjHKbmYB0nZV0d5yRxWl7rcNrc6zAbm2ru3FrqrZzbqivdXSlp3V8op12hJ6Sd4yahXiRlnl6k5FsfJONuXF7q7hycau1dGqpsXZnqKx4aKWmeWyjnnpzn5R7epuJfIGXfX6GknB/iI1lgYmJqHl6qad5cKile2mno3xkpZ59ZKKZfmafkX9rm4iAcJd+gXaTcoJ6jmeEfYlchX+ElH57ppN/cKWSf2ikkIBjoo2BYJ+JgWGcgoJjmHqDZ5NxhGuOZ4VviV6Gc4VViHaAhX+CyoV/hsmFf4nIhX+NxoV/kMSFgJLBhYCUvoaAlbuGgJa4hoCWtIaAlbCFgJStkXmFyZF5jsiQepfHkHufxpB9psOQfqvBkH6wvpB/s7uQf7W3kIC1tI+BsrCOgq6sn2+GyJ5wksedc57Gm3aoxZp5sMOZe7fBmX29vph+wbqXf8O3loDDs5SCwK+RhLqrrGWGx6tok8aobJ7FpnGpxKN3ssKhe7rAn37AvZ1/xbqbgce2mILIspSExa6Qhr6quF+FxrZikMWzaZrFr3Ckw6t4rcKnfbW/o4G9vKCDw7ibhMe0loXIsJGHxayLir+nwV6Exb9ii8W7apPEtnObw7B7pMGrgq2+poa2u6CIvreZisOyk4vFrouNw6mEj72kx2KCxMRnhcTAb4rDunmRwrOCmb+tiKO8po2tuZ6PtrSWkLyvjpK/qoSTvqV7lbmfyGyAw8VxgMPAeILCuoGHwLOJjr2skJi6pJSjtpuWrLGSmLSriJm4pn2auKBznLOaw3l+wsF8e8G8g3vAtot+vq+ShLuol463n5uYspadoq2Ln6mngaCuoHahr5proqyUuIZ9wLaIeL+zjna9rZN3u6eZfLegnoSzl6GNro6jl6iDpJ6heKWjmm6mpJRjp6KNqZB8vKeSdruklnK6oJpyt5uedbOUonyujKSEqIOmjKJ6p5Obb6eXlGWomY1cqJiGl5d8uJWYdbeTm3C1kJ5vsoygcK6Go3Wpf6R7o3elgZxvpoeVZaeMjlynjodUp46AgICAfX+AgX1/gIF8f4GBe3+CfnmAgnp4gIJ2d4CBc3eAgXJ4foBzen2AdXx8gHd+foWAfn6EgH5+hH99f4Z9fH+KdnqBi2x5g4ljeIOFXXeCgl14foBhenqAZnx2gGp+fJKBgXyQf4F+i32Af418foCSc3uDkmd5ho1ad4eFU3eGflN3gX1Yent/Xnx1gGN+eqGBgnufgYF+loCBgJJ/f4GWenqFlG54io1fdoyBVHaLd1B3hnZTeX57WHx2f15+e6mDgX2niIB/n4l+gJWFe4OTf3iIknV2johndZF6WnWRblN3jG5SeYN1VXx5fVp+f6qEgICojX+Bo5F8gpiPeYOOhHSKinVyk39rc5hvYXSYZVh3kmZTeYdwVHx8eVd+gaWFfYKjjXyDoJN6g5eTd4SJiHGOf3Nvm3BtcqBjZnSeXVx3lmFVeoprU3x+dVV+hZKEeoaRi3mHjpF2h4iSc4Z9h26Ub3Rto2FwcqZZaXWiV153mF1WeotnUnx/cVR+i36CeI5+hneRfIt1knWOcpRoh26fXXpvp1Z0c6dSanagU194lVpWe4lkUn1+blR/j3CAd5JwgneWboV2mmiHdJ5fhXOjVn50pFB0daFPaXiZUV56j1hXfIRiVH58bFV/jmWAeJBkgXeUYoJ3mF2Cd5tXgHecUXp3m01yeJZNZ3qPUV58h1hYfYBiVn55a1eAiV6BeYpdgXmNWoF5j1eAeZFTfXmRT3d6j05veoxQZnyGVF99gVtafntkWH93bFqAfYN/en2DfHp9g3l6foN2en6Cc3p/gnB7f4Fue3+Abnx/gG99fYBxfnyAc397gHaAeJR8fHmTc3x6kWt8fI9ie36MWXuBiVJ7g4ROe4OBT3yAflR8fX5bfXh+YX90fmeAdal6fnenbn15o2J9fZ5WfIKXS3uGjkJ7ioQ9e4p8P3uHd0V8gXdOfXl5V35zfF6Adbp7f3e3cX57sWZ9gKdbfIabT3qNjUV6kX8+eZJzPXqObEF7h21JfX5zUX50eFmAeMJ+fnu+eX1/tXN8hKhreouYYHmShlR4mHVKd5pnRXiXYUR6j2NIfINrTn54dFWAfr+CfIC6hHuEsIN6iaF9eJCOcXeYemN2n2lXdqJbT3efVkp5llpJfIlkTX57b1J/ha+Eeoeri3qKoY54jpKKdpV+fnaea210p1pgdapQV3amTVB5m1NMe4xeTH5+alB/jZeFeY+TjXiRipJ3lXyQdZxqhHSlWXN0rkxmdbBGXHepRlR5nE5Ne41aTH1/Zk5/lHyEd5Z5ineZc492nWaNdKNYhHSrSnZ0sEJqda9AX3emQ1Z5mUtPfIpXTH59Y05/lmeCd5lkhXacX4h1oVaHdaZMgXWqQnd1qz1rdqc9YHieQVd6kkpQfIVVTX56YVB/k1iBd5VXgneZUoN3nUyBd6BFfXeiP3V3oDxreZs9YXqSQlh8iUtSfX9WT393YVKAilGAeYxQgXmPTIB5kkh+eZRDeXmUQHJ6kj9qe41BYHyHR1h9gE9TfnlZUn90Y1SAeoN9gHqDeIB7g3SAfIJvgH2BbIF+gWqBf4Bqgn+AbIJ+f26CfX9xgnt/dIJ6f3eDc5N5gXSSaoF3kFyBeoxRgX2ISIGAg0SBgn9EgYJ8SYGAelGCfHpZgnd7YYJzfGiCc6h1gnWlYIJ5oE2Cfpg9gYSNMoGJgy2BjHkvgYtyNoGHcECBgXFLgXl0VoFxd16Cd7l1gnq0X4J/qkyBhp08gI2MMYCTfCx/l24sf5ZkMX+RYTuAiGRFgH1qUIFzcFmCfr94gYG4aICGq1l/jZlLfpWEQX2dcDp9oV83faFVOH6bUj1/kVdEgIRgTIF3alSBhrd8f4iwdH6OoWx9lYxhfJ51V3umYE17q1BGe6tGQnylRkJ+mU1Ff4pYSoB7ZFGBj6SAfJGcgHuWjn16nXp1eaZkanmuUF55tEJTebQ7THusPEd8nkVGfo5SSX99X06Al4mDepqDhnmedoZ5pWWBeK1Sdne1QWh4ujZcebgyUnqvNkt8oEBIfY5NSH9+WkyAnW6DeKBph3ikX4h3qlKEd7FDene3Nm13ui5geLYuVnqrM018nD1IfYtKR398V0uAnliCeKBUhHikTYR3qkOBd685eXezMG54sitiea0sWHqiMk98lDxKfYVJSH94VkuAl0qAeZpHgXmdQoB4ojt9eKU0dnmnL215pSxjep4uWXuVNVB9iT9Lfn5LSX90V0yAjESAeo5Cf3qRP316lDp6epY1dHuWMmx7lDJifI41WX2HO1F+fkRMf3ZPS39vWk6AeYJ9iHmCd4l6gnKJe4FtiX2Aaol+gGmJf39qiX9/bYh+f3CIfX90h3x/d4Z6f3mFc413inSLZop3iVeKeoZLiX6CRImBfUGJg3pEiIN3S4eAd1SHfHddhnd4ZYVzemyFdpxzi3mZWop9k0WKgos0iYiBK4iMdyiIjm8th41qNoeJaUOGgWpPhXluWoVxcmKEf6lyioKkV4mHmkCJjYwviJR8JYeabCOGnGAnhppZMIWUVzyFiltIhH5hU4RzaFyEia50iIymXYeRmEqGmYQ7haBvMYSmXC6EqU4vhKZGNYSfRj2Ek0xGg4RWT4N2YFiDk6Z4hZadaYScjFuDo3ZPgqtfRoKySz+BtTw9gbI2PYKpOEGCm0BGgopMTIJ6WVOCnZJ9gqCJdYGleW2ArWNjf7VNWX+7OlB/vi5Jf7sqRYCxLkSBoThGgY5GSoJ8U0+CpXh/f6hwfX+tYnl+tFBxfbs9Z33BLVt9wyRSfr8jS36zKEZ/ojNFgI9BR4F9T0yBqV6AfatYgH2wTX58tj93fL0wbXzBJWF8wR9WfbsgTn6vJkh/njFFf4s/RYB6TUmApkqAfKhFgHytPX18sjN3e7cpbny6IWN8uB5ZfbEgT32kJ0h+lTJEf4Q/RIB1TEiAnD1/fJ46fnyiNXp8py51fKonbXyrImR8qCFZfaAkUH6VK0l+iDVEf3tCRIBwTkiAjTp/fY84fH2SNHh9lS9zfZcrbH2XKGN+lChZfo4rUH+FMkl/fDxFf3JHRIBqU0iAeoF9knqBd5J7gHKRfIBukX5/bJF/f2yQf35tj39+cI5/fnSNfn53i3x+eop7f3yIdoZ3kniFZ5J6g1iSfYBOkYF9SJGEeUeQhXZLj4R0U42CdFyMfnVlinl2bYl0eHOHfY9zk3+MWpKDh0aSiIA3kY13L5CRby6Pkmg0jpBkP4yLY0uLhGVYiXtpYohybWqHipdxkoySVpGRiT+Ql3wvj5xuJ46gYCaNoVYtjJ5QOIuXUESKjFRRiIBaW4d0YWSGl5lzkJqSWY+fhESOpXM1jatgLoyvTy2LsEIxiqw8OomiPUSIlUNOh4ZNV4Z3Vl+Fo5F2jaaJYoyreVKLsmRFirhPPYm8PTqIvDA7iLcsP4etLkaHnTdMhotCU4V6TlqEroB6ibB3bYm1Z2GIvFJWh8I+TobGLUiGxiJFhcAgRYW0JUeFoi9KhY88T4R7SVWDtGl8hrdhdYa7U22FwkFjhMcvWoTLIVKDyhpLg8MZR4O1IEaDoytHg444SoN7RVCCtVJ+hLhMeYS8QHODwjJqgsclYYLJGleCxxZOgr8XSIKwH0WCnipEgoo3RoJ3REuCr0B+grE8eoK1M3SCuilsgb4gY4G/GVmBvBZPgbMZSIGlIUOBlCxBgYI4Q4FyRUeBoTZ+gqMzeYKnLXOBqydsga4gY4GuHFmBqhtQgaEfSIGVJkKBhjA/gXg8QIFrSEWAjjV+gpAzeIKTL3KCliprgpgmYoGXJFiBlCRPgY0oR4GDL0GBeDg+gW1DPoBjTkOAfIB9mnyAeZp9gHWafn9ymYB/cJiAfnCXgX5yloF+dZSAfnmSf358kH5+f418f4CLfIB4mn2AapqAfl6ag3xVmYV5UZiHdlKWiHRWlYdyXpOFcmeRgXNwj3x1d4x3dnyKh4N0moiBX5qMfU2Zj3dAmJNwOpeWaTuVlmNClJRgTZKPYFmQh2Jljn9lbot2anWJloVymZiBWZmcekSYoHA3l6RkMZWnWTKUplA6kqJMRZGaS1KPkE9ejYNVaIp3W2+JpoRzl6h+WpesdEaWsWU5lbVVM5O3RzSStj07kLA4RY+mOVCNmD5ai4hGY4l4T2qItX11lbd2YJS6aE+Tv1dDksNFPZDENj2PwitBjrsoR42vKk+MnzJXiow8Xoh6RmWGv294kcFnZ5HFWVmQyUdPj802SI7OJ0aNyx9GjMMdSYu1IU6KoypTiI42WId6QV6FxF16jsZVbo7KSWONzjlZjNIpUYvSHUyKzxdJisUXSYm2HUqIoidNh40zUoV4P1eEwkt7jMRFcovIOmiLzC1fis8hVonPGE+IyhVJiMAWRoewHUaGnShHhYg0S4R0QFCDuD18iro4dIm+MGuJwSdhiMQeWIjDGE+HvhdIhrMaRIakIUGFkitChH82RINtQkqCpzV8iagydIirLWuIryZih7AhWIevHU+Gqh1HhaAgQYWTJz2EgzE9g3M7P4JlR0SBjzZ8iJE0dIiUMGuHlyxhh5goWIaXJk6GkiZFhYoqPoR/MTqDczk4gmdDOoFcTUCAf39+o39/e6KAf3iigX92oYJ+daCCfnaeg354nYN+e5qCfn+YgX6ClX9+hJJ+foWPhHx6o4V7cKKGemehiHlhoIt3Xp+MdWCdjHNmm4tybZmJcXaXhXJ9lIB0g5F8doeOkXh3opJ3ZqKVdFihl3BPoJprTJ6bZk6cm2JVmphfYJiTX2uVjGF1k4RkfZB7aIKNo3V1oaVzYKGnbk+gqmdFnqxeQZ2tVkSbq09NmaZLWJeeS2SUlE5vkYdTeI97WX2MtnF0n7dtX5+5Zk2eu1xDnb1QQJu9RUOZuj1Ll7M5VpWoOWGTmz1rkItEc417THiLxWp1ncZlYZzIXFGbyk9HmstCRJnLNkaXxi1Mlb4qVZOwLF+RoDJnj406box7Q3KK0GB3mtFaZZnTT1eZ1EJNl9U1SZbUKUmVziJNk8QhU5G1JFqPoithjY01Zop5P2uI1FN4l9VNaZfXQ1yW2DdTldkrTZTXIkuS0R1MkcUdT4+1IlSNoCpYi4o0XYl1P2KG0Ed5ldFCbJTSOmCT1C9WktUmT5HSH0uQyxxJj78eSY2uI0yLmixPiYQ2VIdvQVmFwj56ksM6bpLFNGKRxyxYkMglT4/FIEmOvh9FjbIiQ4uhKESJjjFGh3o7SoVnRVCDrTp6ka44bpCwM2OQsi5Yj7IpT46wJkeMqSZBi54pPomPMD2Hfjg+hW1BQoNeSkiBkj16j5Q7b4+WOGOOmDRYjZgxToyWL0WLkDA+iYczOYh7OTaGbUE3hGBJOoJUUUGAgn9/rYJ/fa2Df3ysg357q4R+fKmEfn2nhX5/pYR+gqKEfoWfg36InIJ+ipiAfoqVjHh9rIx4dqyNeHKrjndvqpB2b6iRdHKmkXN4pJByf6GNcoeeinONmoZ0kpeBdpOUnHB6rJxvb6uebmeqn2xiqaBpYqehZmaln2Nuo51hd6CYYIKdkWKKmYllkJaCaJOTsGh4q7BnaqqxZV+psmFZqLJcWKayV12kr1JmoqpPcZ+iTnycmFGGmI1VjJWBWo+Rw2F3qcRfZ6nEXFqoxFZUpsNPU6TBSFmivUJioLU/bZ2qP3ianUKBl45IiJN/TouQ1Fp3p9RYZqbTU1ml00xSpNFEUqLOPFegyDZfnr4zapywNHSZoDl8lY4/gZJ8R4SO3lN3pN5QZ6TeSlqj3UJTots6UaDWM1Sezy5bnMMtZJmzL22XoDV0k4w8eZB4RHyM4Ux4ouFJaKHhQ1uh4DxTn900UJ7YLlGc0CtWmsMrXJexL2OUnTVpkYc9bo1yRXKK20d4oNtEaZ/bP1ye2jhTndgyTpvTLk2aySxPl7wuU5WqM1iSlTldjn9BYotrSWeIy0R4ncxCaZ3MPVyczDhSm8o0S5nEMUiXuzFHla4zSZKcOU2PiUBRjHRHVohhT1uFs0V4m7RDapu1QF2atTxSmLM5SZevOESVpjhBkpo7QY+KQEKMeUdFiWdOSoZXVVGDlkl5mZdIapiYRl2YmUNRlphBSJSUQECSjUE7kINEOY12STmKZ087hllWQINMXEeAhX6Au4V+gLqFfoG5hX6CuIZ+g7aGfoWzhn6IsYZ+i62Gfo2qhX6PpYR+kKGDf5Cdk3Z/upN2f7mTdn+4lHaAt5R2g7WVdYizlHSOsJN0layRdJuojnWgpIt2o6CHeKKcpWp+uaVqe7mlanm4pWp6tqVqfbSlaIOyo2eLr6BllaucZZ2olmeko5Bpp5+Jbaabul99uLpfdre5X3O2uF9ytbdddrO1W32xsVmGrqxXkaqlV5qnnFmiopJdpZ6IYaWazlV7ts1Wc7bMVm21ylVstMdTb7LDUHevvU6BrLZMjKmrTJaln06doZFToZyEWKGY3096td1Pb7TbTmiz2E1mstRLabDOSHCtx0Z6q7xFhqevRZCjn0mXn49Om5p+VJuW6Ut5s+hLbbLlSmSx4UlgsNxGYq7VRGmrzEJyqL9CfaWvRIehnUiOnIpNkph3VJOT60p4sepJarDnSGCv40dbrt5FW6zWQ2Cpy0Jopr1DcqKsRnuemEuCmYNRhpVvV4iQ5Et4ruNLaa7hSl2t3UhWq9hHVanQRlemxUZdo7ZIZZ+jTG2bj1FzlnpXeJFmXXuM0094rNJPaKvQTluqzkxTqMlLT6bBS0+jtkxToKhPWJyWU16Xgllkkm5eaY1bZG6IuVV4qblUaKm4U1qntlJQpbNSSqOsUkigolRJnJRXTJiEW1GTcmBWjmFlW4lQamGEm1x4pptbaKabWlqkmlpPopdZR5+SWkKciVxBmH5eQZRwYkSPYWdIilJrToVEcFWAh36B0Id+hM+HfofOh36JzId/jMmHf4/Gh3+Swod/lb6Hf5e6h3+YtYZ/mLCFf5ermHWDzpd1iM6Xdo7Ml3eUy5d3m8iXd6LFl3epwpZ3r72VeLS5k3m3tJB6t6+NfLSqrGeDzatoic2qaY/LqWuWyqhsn8enbafEpW2wwaJuuL2fbr+4m3DDs5Vywq6Qdr6pwVmCzMBbh8u+XozKu2CTybhjm8a1ZKXDsWWvwKxlubymZsC3n2jEspdsxKyOcMCn1U+BytNRg8rQVYbJy1mMx8dclMXBXp7Cu1+pv7RgtLqqYby1oGTBsJRowaqIbb2l5Up/yeJMfcjeUX7H2FWCxtJaisTLXJXBwl6hvbhfrLirYbWznWS7rY9ou6eAbbii7kp9x+xNeMfnUXbG4VZ4xNlaf8LQXom+xWCVurhiobapZKuwmWixqohssqR3cbCe8E97xu1Rc8XpVm7E4lpuwtpfc7/QYny8xGWIt7Vok7Kka52skm+kpn9zpp9teKWZ6Fh6xOZab8PiXWfC22Flv9NlaLzJaW+4vWx5tK1vhK6cc42oiHeUoXV7mJpif5iT12J5wdVkbMDSZmK/zGpevMVtXrm8cGO0r3Rrr6B3dKmOe32ifH+Dm2mDiJRXhomNvW14vbxuar26cF+7tnJYuLB1VrSneFmvnHteqo5+ZaN+gmycbIVzlVuId41Li3uGn3V4uZ92abidd122m3lVs5Z7Ua+PfVCqhYBTpHmDV51rhl2WXIljjk2MaIdAjm2Ah36D74d+iO6Hf47sh3+T6od/l+eHf5vjiH+f3oh/odiIgKPTiICjzIiAosaHgZ/AmXaH7pl2lO2Yd6HrmHit6Zd5uOaXe8Lil3zK3Zd9z9iWftPSlX/TzJOB0MaSg8nArmeJ7K1pmuyra6vqqW+66KdyyOWlddThpHje3aJ65degfOnRnX/py5mC5MWWhtu/wlmJ68Bcm+q9Ya3puWe957Vty+Syctjgrnfj3Kp669alfe/QoIHvypqF6sOTiuC91FCI6dJUmOnNW6jox2S35sJsxuO8dNPftXnf2q9+6NWngu7Onobux5WL6sCMkOC5402G6OBSkujaW5/m02as5MtxuuLCesjduoDV2LCF4NKliufLmo7pxI6T5byCmdy061OD5+hYiubiYpPl2W6e49B5q+DGg7rbu4rI1a+Q1M+ilNzHk5nfvoWe3bZ3o9Wu7V+B5ullg+Xjbojj2nmQ4dCEnN3FjqrYuZW40aubxcqcoM7Bi6TTuHup0q9rrcum5XB+4+J0fOLcfX7g1IeD3cqRjdm/mZnTsqCnzKOmtMSTq766gq/EsHCzxKZgtr+d1YF94NOFd9/NjHbcxpR42b2cf9SypIrNpqqXxZevo7yHs6yydreyqGW6tJ1VvLGTvpB827yTdNq4mHDXsp9w06uldM2hq33GlbCHvYe0krR4uJupaLqhnli8o5RKvqKJopp71aGcctOeoGvQmqVpy5Spa8WMrnG+gbF5tXW1gqtot4mgWrmPlUy6k4o/u5OAf4CAfH+AgXx/gIJ7f4GBen+CfniAgnp3gIJ1doCCcnZ/gXF3foFyeXyAdHx7gHV+foWAfn6FgH1+hH98fod9e3+LdXmBjGp4g4pfd4OGWnaBg1p3fYFfeXiCY3x0gmd+e5OBgXyRf4F+jH2Af457foCUcnqElGR4h49WdoiGTnaFf053gH9TeXmCWXxyg19+eqWBgnuigoF+mICBgJR/foKYeXqGl2t3i45bdY2CTnWLeEp2hXlNeXx/U3x0hFl+e66DgXyriYB+o4t+gJeGe4OVgHeJlHR1j4pkdJJ6VXSRcEx2i3FLeYF6T3x3g1R+fq+FgH+tj3+Bp5R8gpuReYOPhXOLi3VxlX9pcppwXHSZZlF2kmpMeYd1THx6gFB+gaqGfoKokHyDo5d6hJmXd4SKiXCPf3NunXBrcaJjYXOgXlZ2l2RNeYpwS3x9fE5+hJaFeoaUjXmHkZR2h4mVcod9iGyVbnNrpWBucalYZXSjV1h3mGBOeotsSnx+eEx+i4CDd46AiHeRfY50k3WRcZVmiWygWntuqVRycqlRZnWhVFh4lVxOeohoSn19dE1/j2+BdpJvhHaXbYd0m2aJc6Bdh3KkU39zpk5ydKJNZXeaUlh5j1pQe4RlTX17cU9/jmKBd5Fhg3aVX4R2mVqEdZxUgXWeTnp2nEtvd5dMY3mQUll7iFpSfYBlUH55b1KAiluBeItZgniOV4N3kVOBeJNPfXiTTHZ4kUxseY1PYnuHVVp8gV1VfntmVH93b1aAfIR/eX2EfHl9g3h5fYN1eX6DcXp/gm56f4Fse3+BbHt+gG18fYBwfXuAcn96gHSAd5Z7e3iVcnt5k2h7e5Fee36OVHuBiU17g4VJe4KBSnt/f098e35XfXZ/XX9xgGOAdK55fXWsbH15qF98faJSfIKZRXuHjzp7ioU2eop8N3uGeD57f3hIfXZ7UX5vflqAdMJ7f3a+b356t2R9gKxYe4eeSnqOjj55k343eZNyNXmObDl7hm9BfHt2Sn5xfFOAd8t+fnnHen1+vXN7ha5qeoybXXiVh1B3m3REd5xlPXiYYDx6jmQ/fIFvRn51eU6AfciCfH/ChXuEt4V6iqV/d5KQcnabemJ1o2dTdaZYSHehVEJ5lltBfIhoRH55dUqAhLeFeoayjnmKppJ3kJWOdZd+gXWiaW5zq1dedK5MUnapSkl4nFNDe4xiQ318cEd/jZyGeI+XkXeSjZd2l32VdJ5piHOpVXVzskdldLNBWHasRE14nk5Fe41cQ319a0Z/lH6FdpZ6jXaacpN0n2STc6ZUiHOuRXhztDxpdLI6XHapP095mkpHe4pYRH18Z0d/l2SDdpliiHWeXIx0o1KMdKlGhXSuPHl0rzZrdao3XXegPlF6kklJfIVWRn56ZEl/k1SBdpZRhHaaTYZ1n0aFdaM+gHakOHd2ozVqd504XnmUP1N7iUpMfX9WSX52Y0yAi0uBeI1JgniQRoN3lEGBeJY8e3iWOXN5lDlpeo88XnuIRFV9gE5PfnlZTX9zZVCAeYR9f3mEd396g3KAe4JtgHyCaYF+gWeBfoBngn5/aYJ9f2yCfH9wg3p/c4N5gHWDcZZ4gXOVZ4F1kleBeY5Kgn2JQYKAhDyCgn89goF7Q4J+ekyCeXpVgnR8XYJvfWSDca50g3SrXIN4pUaCfps0goSPKIGKgyOBjXgkgYxxLIGGbjiBfnBFgXV0UIJseFmCdcJ0g3m8W4J+sUaBhqE0gI6OJ4CVeyF/mWshf5hhJ4CRXzKAh2M9gXprSIFuc1KCfMl3gYDBZYCGslR/j51GfpiFOn2gbTF9pVsufaRQL36dTjR/kVU7gIFhRIFzbU2ChcF8f4i4dH6Pp2t9l49ge6F0VHqqXEl6sElAe7BAO3yoQDp+mko8f4lYQYB4Z0iBjquBfJKignuYkX96oHp3eapha3izSlx4ujlQebkzRnqwNkB8oEE+fo1RP4B7YUWBmIyEeZuFiXmgdop4qGKFd7FMeXe6OWl3wCxaeL4pTnmzL0R7ojs/fY9MP398XEOAn22EeKFninenXI12rkyJdrY6fna9LG92vyRgd7skUnmvK0h7njhBfYxIP397WEKAn1ODd6JPh3enRol2rTuGdrMvfXa3JXF3tyBieLEiVXqlKkp7lTdDfYVGQX94VkSAmEKBeJs/hHifOYR3pDGBd6kpeniqI3B4qCFjeaEkV3uXLUx8ijlFfn5HQ39zVkaAjDqBeY44gXmSNIF5li99eZgqd3qZJ256lidje5ArWHyIM059fz9IfnZMR39vWUqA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5y9LoeUmRZ/gH0Od1hxEm8YdSZiyIU6UmihUkIEwWY1pOV+J0z53otQ7ZqHVNVeg1S5Mn9QnQ53PIj+axSE9mLYiP5WjJ0KRjC5GjXU3TIpfP1KGuD14n7k7Z5+6NlmeuzFMnLosQpq1KTuYrSg3lZ8rNpKOLzeOejY6imY+P4ZUR0aDlkF4nZc/aJyZPFqbmjhMmZo1QZeWMziVjzMykoQ1Lo92Oi2LZkAvh1ZINIRITzyAhX6Aw4V+gMOFfoDChn6BwIZ+g76HfoW7h36IuId+i7SGfo+whX6Rq4R+kqeCfpKilHV/wpR1fcKUdXzBlXV9v5Z0gb2Wc4a6lnKNt5VylbOScp2vj3Kjqot0pqWGdqahqWl9walpeMGpaXXAqWh2vqlmebypZIC5p2KKtqRglLKfYJ6umGGmqZBkqqSHaKqgwF17wMBdc7/AXW6+v1ttvb5Zcbu8VXi4uFKDtbJPj7GpT5qtn1GiqJJUp6OGWaee2FR6vtdTb77WUmi91FBlu9FNabnNSXG2x0R8s75Cia+yQZSro0OdppNIoqGCTaKc6015vOlMa7znSmK75UhfueFEYbfbP2m00jt0scY5ga23OYyppDyVpJFBmp59R5uZ9kh4uvVHabnzRV6470JYt+s+WrXjOmCy2Tdrrso1dqu4NoGmozqKoYw/j5t2RpCW+Ud3uPhFZrf2Q1q28kBTtO08UrLlOVev2TdfrMk3aae1OXOjnT17nYVDgZhuSYOS8Ed3tfBGZbXuRFez60FOseU+S6/dO02s0TpTqMA7W6SrP2OflENrmXtJcZRkT3WO3Et2stxJZLLbR1Ww2UVKrtRCRazMQUSowEFHpLBDTaCcRlOahUtalW5RYI9YV2WJv1B2r79PZK+/TVStvUtIq7pJQKizSD2kqEk9oJlLP5uHT0SWc1RJkF9ZUIpMXlaFm1d3rJxWZaucVFSpnFNHp5pRPaSUUTegjFI0nH9UNJdwVzaRX1w7i05hQYU/ZUmAh36B24d+hNqHfofZh36K14h+jdSIfpDRiH6UzYh+l8iIfprDh36cvYZ/nLeFf5qxmXSD2pl0iNmZdY7YmXWV1pl1nNOZdaTQmXWszJh1tMeWdrrClHe+vJF4vraNerqxsGWD2K9miNivZ4/WrmiX1a1poNKraarPqmm0y6dpvsaiasbBnWvKu5duyrWQcsavyFeC18dYhtbFWovVw1yT08BenNG9X6fOuF+zyrNevsWrX8a/omHLuphlzLOOacet30yA1d1NgdXaUYXU1lSL0tFXlM/MWJ/MxVisyLxYuMOxWcG+pFzHt5Zfx7GIZMOr8kZ+1O9IfNPrTHzS5lCA0N9TiM7XVZTKzVahxsFXrsGzWLi7olu+tZFfwK5/ZLyn/UZ80vpIdtH2THLQ71B0zuhUe8zeV4bI0liTw8NaoL6yXKu4nl+ysYpjtKl2aLKi/0t60P1NcM/4UWnO8VVozOlZbcneXHbF0V6DwMBgj7qsY5qzl2airIBqpaRrb6Sc9lR5zvRWa83wWWLL6l1eyeFgYMXXY2fByWZyvLdpfbWjbIiujG+PpnVzlJ5fd5WW4l94y+BhaMrdY1zI2GZVxdFpVcHGbFm8uW9htqhya6+TdXSofnh8n2d8gZdTf4SPxGt3x8NrZsXBbVnDvm9QwLhxTLyvdE23onZSsJJ5WamAfGGhbIBomFiDbo9FhXOHoXR3wqF1ZcCgdle+nndMu5l4RraSekSwh3xGqXp/SqJqglCZWYRWkUiHXIg4iWOAiH6D/4h+if6Ifo/8iH+U+oh/mvaIf57yiH+j7Il/puaJf6jfiYCp2IiAp9GIgKTKm3WH/pt1lv2adqT7mney+Zp4vvWZecnxmXrT7Jl72uaYfN/fl37g2JWA3NGTgtTKsmWK/LFmnfuvaa/6rWzA96xv0PSqct7wqXXq66d38+WkefjeoHz415yA89CXhOjJyVaK+shYnvrEXbH4wWPD9r1p1PO5buPvtXLw6rB2+uSref/dpH3/1ZyC+c2ViO7G30uJ+dxPmvjXVqz30l+99ctozvLFb97uvnXr6LZ69uKtfvzao4P90piI+MqNjuzC8EiG+O1NlPfnV6H232Kx9NdtwPDOdtDsxH3f5rmC69+sh/PXnoz1zpCR8cWCl+e8+k6D9vdUi/bwXpT06Gqg8t52r+7TgL/pxojP47iO3Nupk+bSmJjpyIad5752ot61/FyA9fhhgvTya4fy6XeQ796DnOvSjazlxJW83rSbytaiodTMj6XawXyp2bZprdKs825+8vBze/HqfHvv4oeA7NeRiufLm5jgvKKn2Kuotc+YrcDEhLHHuHC0yK1dt8Oh4YJ87t6Gde3ZjXHr0pZz5sifeuG9p4bZrq2T0J2zoMaLt6u6d7qyrmO9tKJQvrKWxpN66cSWcefAm2vkuqJp37Kpbdmor3bRm7WBx4u5jLx5vJawZ7+do1TAoJdDwaCLpZ564aSgbuCipGbcnqli15euY9CPsmjHg7ZwvXa6ebJmvIKlVr6JmUa+jYw3v4+AgICAeoCAgXqAgIF6gIGAeYCBf3iAgXx3gIF5d4CBeHd/gXd4foF4eX2BeHt8gXl8f4OAe3+DgHt/g396f4R+eoCHeHmBh3F4gYZreIGEaHd/g2l4fIRreXmEbXt3hG99fY2Bfn2MgH5/iH5+f4p9fICNdnqCjW15hIpkeISGXneBhF94fYVieXmIZXt1iGh9e5mBf3yYgn9/kYF/gI6AfYGRe3qEkHF4hotmd4eFXXeFgVp4gYVbenuKX3x2jWN9fKCDf32eh35/mIl9gJCFe4KPgHmGj3d4iYlrd4uCYHeJfll4hYJYen+KW3x4j19+fqKEf3+gi36BnI98gpONeoKLhHaHinh2jYRvd499ZHeOelt5iYBXeoKJV3x7j1t+gJ+EfYGejH2CmpF7g5KQeYOIh3WJgnd0kXxwdpN3ZneRdl15jH1We4SGVXx8jVl+gZSEe4KSinqEj495hImPdoSAhnOMeHhzlXNxdpZxaHiTc115jHtWe4SDVX19ilh+hYWDeYaEh3mJgot3inyNdoxzhnOSbnt0l2xyd5ZtaHiRcV56inhXfIOAVn19h1l/iHmCeIp4hHiMd4d3j3OHdpJuhHaUanx3lWlyeJJrZ3mNcF57h3ZZfIF9WH58g1t/iXCBeIpvg3iMboN4jmyCeJBpf3iRZ3h4kGhveY1qZnuJb198hHVbfX97W397gV+AiGuAeYhqgXmKaYF5i2h/eYxnenmMZ3R6imhte4hsZnyEcGF9gXVffn17X396f2KAfoN/eH6DfXh+gnt4foJ4eH+Cdnl/gXR5f4Fzen+AdHp+gHV7fYB2fHyAd317gHh+epB9eXqPdnl8jnB5fYxpen+JYnqAhl56gYNceoCBXnp9gWF7eoJlfHaCaX1zg2x+d6F8e3ifc3t7nGp7fphheoGRWHqEilF6hoNOeoR/UHqBflR7e4FafHWEYH1xhmR+d7B9fHitdnx8qG57gKBme4WVXXqJilR5i4BOeot6THqGek57gH5TfHiFWX1yiV5+eLd/fHuzfXx+rHp7g6F0eomUa3mOhmB4kXtXeZF0UHmNdE57hnpQfH2DVH11ill/fLWCe36xhnuCqYd6hpyDeYyNeniSf214lnNheJdtV3mTblF6i3ZPfIGBUX14ilZ/gaqFeoOmjHmGnpB4ipKOd4+ChXeWdHZ3m2ppd5xmXXiXaVR6j3JPfIR+T317h1N/hpiFeYiVjniLjpR3joKSd5N1iXaaaHt2n2Ftd59gYXiZZVd6kG9QfIV6T318hFN/i4OEd4yAjHePe5F2k3KRdpdniXacXnx2n1pvd51cY3mXYlh6jmxSfIR3UH58gFR/jXCDd49viHaSaox2lWSLdpldhXacWHt3nFdveJhaZHmSYVp7impUfYJ0U357fVZ/jGSCd41ihXeQX4Z3k1yFd5VYgXeWVXl4lVZueZFaZHqLYVx8hWpXfX9zV396e1qAiV2BeIpcg3iMWoN4jViBeY9XfHmPVnV6jVhte4pdZXyFY199gWtbfnxzW395el6Ae4N+fHuDenx8gnZ9fYJzfX2BcH5+gW9+foBwf36Acn99gHR/fIB2f3uAd4B6gHmAdpB6fnePbn54jWN+e4pafn2GVH5/glJ/gH9Uf399WH98fV5/eH5kf3SAaX9xgWyAdaN3f3egZ396m1h/fpRMf4OLRH6GgkF+h3pDfoV3SX+Ad1B/enpYf3N/Xn9tgmSAd7F4f3qtZ39+pFh+hJhMfoqKRH6OfUB9kHJAfo1tRH6Hb0p+f3VRf3Z8V39ugl2Ae7d6fn6xb36DpmR9ipZbfJGEUnyWc0x8mGhJfJZjSH2QZkl+hm5Nf3x5Un9ygliAgbF+fYOqenyJnnV7j4xve5d5ZnqdaF56oF1We55ZUHyYXkx9jWlMfoF1T392gFSAh6GCe4mbhXqOj4R5lX6AeZxseHmjXGx5plNheqVSV3udWFB8kmRMfoVyTX95flGAjYuEeY+GinmUe414mm2LeKFegninUXZ4qktoeadMXHqfU1N8k2BNfYZuTH97elCAkXSEeJRwi3eYaI93nV2Nd6NRhnenSHp4qUVseaVIYHqdUVV8kV1PfYVqTX57dlB/kmCDd5RdiXeYV4x3nVCLd6FIhHekQ3p4o0JueZ5GYnqWT1h8jFtSfYJoUH56c1N/j1OCeJFRhniUTYh4l0iGeJpEgXibQnh5mkNuepVIY3uOUFp9hltVfn9nVH94cVeAiU2BeYpLhHmMSYR5j0aCepFEfnqRRHZ7j0dufItMZX2GVF5+gF5Zf3toWX92cVuAeoJ9g3qCeIR7gXSEfIFxhH2Ab4R+gG6Ffn9vhX5/coR9f3WEe393g3qAeYN5gHqCdIx5hXaLa4V4iV6Fe4ZVhX6CT4WAfk6EgHtShH95WIR7emCDd3tmg3N9bIJvfnCCdpt1hXmYYYV8klCFgYtDhYWCPISIeTuEiHI/hIZvSIOAcFGDeXNagnJ4YYJrfGeCfKd1hX+iYIWEmU2EioxAhI99OYOTbzeDlGU7g5BhQoKJY0uCf2pTgnVyWoJseWCCg6t3hIakZoOMl1eDk4ZMgplzRYGeYkKBn1dCgZtTRoGTV0qBiGBQgXtsVYFwdluBiqV7go2ccYGTjmiAmnpfgKJlWH+nVFN/qUlPf6VGTYCcTE2Aj1hOgYFmUYF0c1aBkZN/f5SLfH+afXh+oWpzfahWa32uRmN9sD1bfqw9VH+jRVB/lVJOgIZiToB4cFKBl3yCfZp1hH2faYR8pliAfK1IeXyyO298szVkfa83Wn6lQFJ+l05Of4heTYB6bFCAmWSDfJxfh3uhVYl7p0iHe608f3uxM3V7sTBpfKw0Xn2iPlV+lEtPf4ZaTX96aFCAmFCDe5pMh3ueRYl7pD2Heqg0gXurL3d7qi5rfKQzYH2aPVd+j0pRfoNYT395ZlKAkkOCe5RBhnuXPId7mzeFe58ygHugL3d8njBtfJg2Yn2QP1p+h0tUf35ZU392ZVWAiD+BfYo9hH2MOoR8jzeDfJI0fn2SM3Z9kDZtfYw8ZH6GRF1/f09Yf3lbV4BzZlmAeoF9i3uBeIt8gXSLfYBxi36Ab4t+f2+Lfn9xin5/dIl9f3eIfH96h3p/fIZ5f32Fdod5jHiGaox6hF6MfYFVi39+UYuBelGKgXhVioB2XIl8d2SIeHhrhnN6cYVvfHWEe5F1jH2OYIyBiU+MhYJCi4l5PIqLcT2Ki2tDiYhoTIiCaVeHe2xghnJxZ4Vrdm2EhJp0jIeVXYuLjEqLkX89ipZyN4mZZTeJmFs9iJRXRoeMWVCGgV9ZhXZnYIRrb2aDjpx1ipGVYYqWiVGJnHhFiKJlP4elVT+HpUpChqBGSIaXSU+FilJWhHxeXIRvaGGDl5Z5iJqOa4iffl+HpmtVhqxWUIWwRU2FsDpNhKs3ToSgPVGEkkhUg4JWV4N0Y1yCnoZ8hqF9dYWnbm6ErVtnhLRHYYO4N1yDuC1Yg7ItVYOnNFODmEFTgodQVIJ4X1eConB/g6VpfYOrW3qCsUp2grg5b4G8K2iBuyVggbUmWYGpL1SBmj1RgYlMUYF6W1SBo1qBgqZTgoGrSIGBsTt+gLYud4C5JG+AuCBlgLIjXYCmLVaAlzpRgYdKUIF5WVKBnkeBgaFChIGlOoSAqjCBgK8ne3+xIXJ/rx9of6gkX4CeLVeAkDpSgINJUIB3V1KAlDuBgZY4g4CaMoSAniuBgKIlfICjInSAoSJqgJsnYYCSMFmAhz1UgH1KUoB0WFSAhzeBgYk1g4GMMYOBjy2AgZIpe4CSKHSAkCprgIwvY4CFN1uAfkJWgHZPVYBwW1eAfIB+knyAeZJ9gHWSfoBzkn9/cpF/f3KRgH50kH9+d49+fnqNfX59i3t/f4p6f4CIe4N5k3yCbJN+gGGSgH5akoN7VpGEeFeQhHVcj4J0Y45/dGuMenVzinZ3eIlxeXyHgod2k4SFY5OHgVOSi3tIkY50Q5CQbESPj2dLjoxkVY2GZF+LfmdpinVrcIhtcHWGjox0kpCIXpKUgEyRmHZBkJxqPI+eXj2OnVVEjZhRToyQUlmKhVZiiXldaodtZW+Gmo11kZ2HYJGhfFCQpm1Fj6pdQI6sTkGNq0NHjKU+T4qbQFeJjUdfiH5RZYZwW2qFpYd3j6eAZ46sclmNsWFQjLZOTIu4PUyLtzJOirAuU4mkMliIlTtdh4RHYYV0VGSErHp6ja9yb4yzZGaLuVJfir4/WonAL1eIvyVXiLcjV4erKFiGmjNahYlBXIR4Tl+DsGh9irJhd4q3U3GJvEJriMEyZofDJGGHwR1dhrodWoatI1iFnC9XhIo9WIN5S1qDrVV/ibBPfIi0Q3iIujVzh74obobAHmeFvRlhhbYaXISpIVeEmS1Vg4g7VIJ4SlaCpUWAiKdAf4esN3yHsC14hrQjcoW2G2uEsxlkhKsbXYOfI1eDkS9TgoI8UoJ1SlSBlzqAh5k3f4edMX6GoSl6haQidIWlHW2EoxxlhJwgXoOSKFeChzNTgns/UoFwTFSAhjiAh4g1gIeLMX6Gjix7hpEndYWSJG6EkCVmhIsoXoOEMFiCezpTgXNFUoFrUVSAfoB+mn6Ae5p/f3iZgH92mYB/dZiBfnaXgX54loF+e5SAfn6Sfn6BkH1+go57f4SMgH96moF+cJqDfWeZhXthmId5X5eIdmGWh3RmlYZzbZOCc3WRfnR8j3l1gY10d4SLin93mox+Z5mOelqZkXZSmJNwTpeUalGWk2VXlJBiYZKKYWuQgmN0jnpne4xxa3+KmIB2mZp9Y5mdd1OYoG9Jl6NlRpakW0mUolNQk51OWpGUTmWPiVFvjX1WdotyXXqJpn92mKh7YperclOXr2ZKlbJYR5SzS0mTsEFQkak8WZCfPGOOkUBrjIJIcYp0UXWIsnp3lrR0Zpa3aViVu1tQlL5LTZK/PU+RuzJUkLQtW46nLWKNmDRoi4c9bIl2R3CHunB5lLxqa5S/XmCTw09ZkcY+VpDHMFaPwyZYjrsiXI2tJGCLnCxkiYo2Z4h4QmmGvWN7kr5dcZLCUWiRxkJikMkzXo7JJlyNxR5cjLwcXIuuIF2JnShfiIozYIZ4P2OEuFV8kLpPdZC+RW+PwThpjsQrZI3EIWCMwBtdi7caW4mqH1qImShahoczWoV2P12DrUl9j69EeI+yPHOOtjJtjbkoaIy5IGOKtRxeiawcWoifIleHkCpVhYA2VYRyQViCm0F+jp0+eo6gOHWNpDBwjKYoaoumI2SKoyBeiJwiWIeRJ1SFhDBShHg6UYJsRVSBhkB+jYg9e42LOXeMjjNyi5AubIqRKmWJjileh4krV4aBMFKEeDhPg25CT4FmTFKAgH9/ooF/faKBf3uhgn96oYJ/eqCDfnufg359nYJ+gJuBfoOZgH6Fln9+h5R9foeRhnx8ood8daKIe2+hiXpsoIt4a5+Ldm6ei3RznIlzepqHc4GYg3OHlX50jJJ6do6Qknl6opN4bqGVdmWhl3JfoJhuXp+ZaWKdmGVpm5RicpmPYXuXiGKDlIBliZF4aIyPonZ4oaN0aqGlcF6gp2pYn6hjVp6oW1qcplRimqFQbJiZTnaWjlB/k4NUhZB4WYiOsnN3oLNwaKC1aluftmJVnrhYU5y3Tlebs0Vfmaw/aZeiPnOVlUB7koZFgI94S4OMv294nsBraJ7BY1ydw1lVnMRNVJvDQliZvjhfl7YyZ5WpMXCTmjR2kIk6e455Qn6Lx2h4nchkapzKW1+by1BZmsxEV5nKOFmXxS9flrwpZZSuKWyRnS1xj4o0dIx5PXaJyWB5m8pcbZrLU2OazUhdmM48WpfMMVuVxilelLwlYpKuJmaPnCtpjYkzbIp3O26Iwlh6mcRUcJnGTGeYyEJgl8k3XJXHLluUwSdbkrclXZCoJ1+Nlyxhi4U0Y4hzPWaGtFJ7mLZOcpe4R2qWuj5jlbs2XpS6LluStClZkKsoWI6dK1iLjjFZiX04W4ZuQV6EoE58lqFLdJakRm2Vpj9mlKg4YJKmMluQoi9XjpouVIyOMVKJgTdSh3M/U4RnR1eCh058lYlMdZSLSG6TjkNnkpA9YJCPOVqPjDdVjIY3UIp9Ok2Ic0BMhWlHTYJfTlGAgn+AroN/f62Df36tg39/rIR/f6uEfoGphH6Dp4R+hqWDfomign6Ln4F+jJyAfoyYjHp+rYx6e62Nenmsjnl5q494e6qPdn6oj3WEpo10iqSLc5GhiHSWnoR1mZuAdpmXmnR9rZpzd6ybcnOsnHFyq51udKmda3iom2d/pphliKOUZJCgjmSXnYdmm5p/aZuWq258rKttc6ysbG6rrGlrqqxkbaisX3OnqVp7paRWhKKdVI2flFSUnIlWmJl/WpmVu2l6q7tocKu8ZmmqvGJmqbtcaKe5VW6mtU52o65JgKGkRomemEeQm4tJlJd+TpWUyWZ6qslkbqnJYWapyFxip8dVZKbETWmkv0VyorZAe5+qPYScmz6LmYxBjpV8Ro+S0WN5qNFhbajRXWSn0Fdgps9PYKTLR2WixEBtoLo7dZ2sOX2anDqDl4o9hpN5QoiP0mF5p9JebabSWmOl0lNepNBMXaPMRGGgxT5nnro6bpurOHSYmjp5lIc+fJB1Q36Ny195pctdbaXMWGOkzFJdospLW6HGRFyevz9gnLQ8ZZmlO2qVlD5ukYFCcY1wR3SKu196o7xcbqO9WGSivVJdoLxMWZ65RlicskJamahAXJaaQV+SikNijnlHZYppTWmGpWB6oaZeb6GnWmagqFVenqhPWJylS1WZoEhUlpZGVJOKR1WPfEpYi25OWodhU16Di2J7n4xgcJ6NXWedj1lfm5BVWJmOUVOWiU9Pk4JOTZB5T02MblJOiGNWUIRYWlWAhH+Bv4R/gr6Ef4O+hX+FvIV/h7uFf4m5hX+MtoV+jrOFfpGwhH6SrIN/k6iCf5KkkHmBvpB5g76QeYa9kHmKvJF5jrqReJO4kXeatpB2oLOPdqWvjHapq4l3qqeGeaijn3GBvZ9xg72fcYa8n3GKu59wj7qfb5a3nm2etZtrpbKYaqyuk2qwqo1ssqaIbq+isGiAvbBpgbyvaoO7r2qGuq5pjLmsZ5S3qmSctKVhpbGfX6ytmF+xqY9hsqWHZK+hwWN/vMBjfbu/ZH26vmWAubtkhri5YY62tF2Xs65aobClV6ism1etqI9Yr6ODW6yfzmB9us5hebrMYne5ymJ4uMZhfrfCXoa0vFqQsrNWma6oVKKqm1Onpo1UqaF/V6ec12F8udZidbnUY3C40WNwt81hdLXIXnyzwFqGsLZXkKypVJiomlSeo4lVoJ56V5+Z2GV7uNdlcbjVZWu30mVptc5jbLPIYHKxwF17rbRahKmmWIyklliSn4RZlZp0W5SU0Gt6t9Brb7bOame1zGljs8hnZLHDZGmuumFwqq5feKafXn+hj16Em31fiJVsYYiQwHF6tMBxbrTAcGWzvm5fsbtsXq62aWCqrmdlpqJla6GUZHGchGR2lnRmeZBkaHyKqnd6sqp2brGqdWSvqXNdradxWqqjblqmnGxcopJrYJ2FamSXd2tokWlsa4tcbm+Fj3t6ro97bq2QeWSrkHdcqZB1V6aNc1Sih3FUnX9wVZh0cFeSaXFajF1yXoZSc2OAhH+C2YV/hdmFf4nYhX+M1oV/kNSFf5PRhn+WzoZ/mcqGf5vGhn+cwYV/m7yFgJm3kXmE2JF5jdiRepbXkXqf1ZF7p9OSe67Rknu1zZJ7u8mRe7/FkHzBwI59wLuMfru3oHCG16Bwktegcp3Wn3So1Z91s9OedbzQnnXFzZx1zMmadtDEl3fSwJN5z7uPe8m2sWaG1rBoktava57VrW6q1KxxtdKqcsDPqHPJzKRy0cigc9XDmnTXvpR21LmNecy0wWCF1cBjj9W9aJrUu22l07dxsNG0c7vOsHTFy6p0zsejc9PCm3TVvJJ20raIecuxzmCD1cxjitTJaZHTxW+a0sF1pdC8eLHNtXm8ya54xcWkeMy/mXjPuY15zbOCfMas1mWB1NRpg9PRb4fSzHaO0cd7mM/Af6PLuICvx66AusKjf8K8ln/FtYiAxK56gr+n13B/09V0fdLSeX3RzX+Cz8eEiszAiJXJt4mhxKyJrL6fiLS3kIi5sIGIuahyibWg0H590c+Ad9DMhXXPyIp3zcKOfcm7kYfFspKSv6aSnLmYkaWxiZGqqXmRq6FqkamZwYt8zsCNdM2+kXDLu5RvybaXc8WwmXrAp5mDupuZjbOOmZSrf5iaonCYnJlhl5uRrJZ7yquYcsmqmmzHqJxpw6Wda7+fnm+6l592s42efquAnoSjc52JmmWcjJFYm42Ik517xJOeccOTn2rBkqBmvY+gZbiLoWeyhKBrq3ygcKNxn3WbZp55klqdfYlQnH+AgICAfoCAgH6AgIB+gICAfoCAf36AgH9+gIB+foCBfn1/gX59f4F+fn+BfX9+gX1/gIGAf4CBgH+AgX9/gIF/f4CCfX6Agnt+gIJ6fn+Den5+hHp+fYV6fnyFeX98hXmAf4WAgH+EgICAg3+AgIR/f4CEfH+BhHl/gYR2foCFdH5+h3R+fYp1fnyLdX97inWAfoqBgH+JgoCAhoGAgIWAgIGGfn+Bhnp/gYZ1f4GHcX6AinB+fo5wf3yQcX98kHKAfo2BgH+MhICAioSAgIeDf4GGgH+Ch3t/god2f4KJcH+BjG1/f5Fsf36UbX98lHCAf4+CgX+OhYCAjIeAgYiGf4GFgX6Ch3x/goh3f4KKcH+Bjmt/gJNpf36Wa4B9lm2Af5CCgICPhYCAjYeAgYmGf4GFg36Chn1+gol3f4KMcH+Bj2p/gJRof36XaYB+lmyAfo6Cf3+NhX9/i4Z+gIiFfoGEgn6ChXx+gol2foGMb3+AkGp/f5Rnf36WaYB+lWyAf4mCfn+IhH6Ah4V9gIWEfYGEgH2BhXp+gYl0foCMbn5/kGl/f5Jof36UaoB+k22AgIWBfICEg3yBhIN8gYOBfIGEfX2BhXh9gYhyfYCMbX5/j2p+f5Fqf3+RbIB+kG+AgoKAfIKCgXyCgoB8goN+fIKEenyChnV9gYlxfYCLbX6Ajmx+f49sf3+Pbn9/jnKAhYGAe4SBf3uEgn18hIN6fIOEd3yDhnN9golwfYGLbn6BjG5+gIxvf3+McX9/i3SAf4GAfX+Bf31/gX59gIF9foCBfH6AgHx+f4B9fn+AfX5+gX1+foF9fn2BfX99gX2Afod/fX6HfH5/hnl+f4V3foCDdX6AgnV+f4F1fn6Cdn58g3d+e4V4f3qFeH95hXiAfI5+fn2Oe35+jHh+f4p1f4GGcn+BhHB/gIJvf3+DcH98hnF/eopyf3iLcoB3i3OAe5V/f3yUfX9+kXt/gI14f4KJdH+DhXB/g4Ntf4GFa39+iWt/fI5sf3mRbYB4km+BfJmAf32XgX9/lIB/gY9+foOKen6FhXR/hYRvf4OGan+Bi2h/fpFngHuWaYB5l2yBfJqCf36YhX+AlIZ+go+FfoSJgH6GhXp+hoRyf4WHa3+CjGZ/f5NlgHyYZoB7mWmBfpiDfn+Wh36Bkop+g42JfoWHhX6GhH1+hoR1foWHbX+DjWZ/gJNjgH2YZIB8mmiBf5KDfYCQiH2CjYt9g4mKfYWFhn2Ggn59hoN2foWHbX6CjWZ/gJJjf36XZIB9mGiBgIqDfIGIh3yChol8hIOJfIWBhHyFgH19hYJ1fYSGbX6CjGd+gJFkf36UZYB9lmmAgoKCe4KBhXuDgIZ7hH+Fe4V+gXyFf3t8hIFzfYOGbX2Bimh+gI9mf36SaIB+k2uAg3yBeoR8g3qEe4N7hHuBe4V8fXuEfnh8hIFyfYKFbX2BiWp+gI1pf3+Pa4B+kG6AhXmAeoV5gXuFeYB7hXp+e4V8enuFfnZ8hIFyfYOFbn2CiG1+gIptf4CMb39/jXGAfoF/fn6BfX5+gXx/f4F6f3+Aen9/gHqAf4B7gH6AfIB9gH2AfYF9gHyBfYB8gX2AfIh9f3yIeH99hnR/foVxf3+CcIB/gXCAfoBygHyAdIB6gnaAeIN3gHeEeIB2hXiBe5F9f3yQdn99jXB/f4lsgICEaoCBgGmAgH9rgH6AbYB7g3CAd4dxgHWKcoBzi3OBe5h9f3yWd39+knJ/gYxuf4OFa4CEf2mAg31pgIF/aYB9hGqAeYprgHaPbIFzkW6Be5x/f32ZfH+Ak3h/g4t1f4aDcn+HfW5/h3trgIV+aICBhWeAfI1mgXiTZ4F1lmqBfZqBfn6XgX6BkYF+hYl/foiBe36Ke3Z/inpwf4h+aoCEhWWAf45jgHuVZIF4mWeBfpSCfYCRhn2Di4h9hoSHfYp9g32LeXx+i3l0fol9bH+FhWWAgY5igH2VYoF6mmWBgIqDfIKIiHyEg4x8h36LfIp5h3yMdoB9jHd2fol8bX6GhGZ/gY1igH6UYoB7mGWBgoCDe4N+iXuGe4x7iHiLe4p0h3yLdIB8inZ3fYh7bn6Fg2d/gYtjf36RY4B8lWaBhHeDeoR2h3qGdIp6iHKJe4lxhXuJcn58iHV2fYZ6b32EgWl+gYhmf3+OZoB9kmmAhHCCeoVvhXqGb4Z6h26Fe4hvgnuIcXx8h3V2fYV6cH2DgGt+gYZpf3+LaoB+j22AhW2BeoVtg3qGbYN7hm2Ce4dvf3uGcnt8hnZ2fYR6cX6DgG5+gYVtf4CJboB/jHGAfYF/gX6BfYF+gXuBfoF5gn6AeYJ/gHmCfoB7gn6AfIJ9gH2CfIB+gXyAfoF7gX6Beod9gXuGd4F8hXGCfYNugn6BbYJ+f26CfX5wgnx+dIJ5gHeBd4F4gXWDeYF0hHmBeo98gnyNc4J9imyCf4ZngoGBZYKBfGaCgHppgn17bYJ5fnCCdYJygXKGc4FwiHSBfJZ8gn2Tc4GAjm2Cg4ZogYV/ZYKGeGWChXZngoF3aYJ9fWuCd4NtgXOJboFwjW+Cfph9gX+UeIGDjXOBhoRvgYl7bYGLc2uBinFqgYZ0aYGBe2iBe4RogXaMaYFykWuCgJV/gIKRfoCFiXyAiX96gI11d4CObnSAjm1vgItxa4GGeWeBf4RlgXqNZYF1lGeCgYyBf4OIhH+HgYV+i3iEfo9vgX+Ranx/kWp1gI5vboCIeGiBgoNkgX2NY4F4lGWBg4CDfYV9iH2Id4t9jHCLfZBqiH6SZoF+kWd5f45tcH+Jd2mAhIFkgH+LY4F7k2WBhXSDfIZyiXyJbY18jGiOfI9kin2QY4N9kGZ7fo1scn+JdWp/hH9lgH+IZIB8kGaBhWmDfIZoiXyJZYx8i2KNfI1hinyOYYN9jWV7fYtrc36HdGx/g31of4CFZ4B9jGmAhWKDfIZhh3yHYIp8iV+KfIpfiHyLYYJ9imV7fYhrdX6Fc29/gntsf4CDa4B+iW2AhF+CfIVfhnyGX4h8h1+IfIhghX2IY4F9h2d8foZtd36EdHN/gntwf4CBcIB/hnKAfYF/hH2BfIR+gXqEfoB5hH6AeYV+gHmFfn97hX5/fIR9gH6EfIB+g3uAf4J6gH+Ce4V8hHuEdoR8g3CFfYFthX5/bIV+fW2EfXxwhHx8dIR5fXiDdn96g3SBe4JygnyCfIt7hX2KcoV/h2qFgYJlhYJ9ZISCeWWEgXZphH52boR5eXKDdX11g3GBdoJthHeCfpF7hYCOcYSCiWqEhYFlhId5Y4SIcmSEhm9nhINva4N9dG6Dd3pwg3KBcYJthnKCgpN8hIOPdYSGh2+Din1rg41zaYOOa2mDjWdqg4loa4ODb2yDfHhsgnWBbYJwiG6ChI9+g4aKe4OKgniCjnd2gpFsdIKTY3KCkmBwgo5jboKIa2yCgXZqgnqAaYJ0iWqChoaBgoiBgYGMeYKBkG6BgZRkf4GWXXyBllt3gZJfcYGMaGyChXRpgn1/Z4J3iWiCh3mCgIl1h4CNbomAkWWKgJVciICXV4OAl1d8gJNcdIGOZm2Bh3JogYB9ZoF6h2eBiGyDf4loiX+NY41/kVyOf5RWjH+WU4d/lVV/gJJbd4CNZG+Ah29qgIF7Z4F8hGiBh2CEf4hein+LWo5+jlaQfpFSjn+SUYh/klSBf49aeX+LY3GAhm5sgIF4aoB+gWqAhFiDf4ZXiX+IVI1/ilKPfoxRjX+NUYl/jVWCf4tbe3+IZHWAhG1wgIF2boB+f2+AglWDf4NUiH+EU4x/hlKNf4hSjH+IVIh/iFiDf4defn+FZXiAgm51gIB2c4B/fXSAfYF/h36AfId+gHuHfoB5h3+AeYd/f3qHfn97h35/fYd9f36GfH+AhXuAgIR6gICDfIN9h3yDdod9gnGHf4Bth39+bId/fG6Hfntxh3x6dYZ6e3mFd3x8hXR+foRxgH+Dfoh7iH+GcoiBg2qHg39lh4R6ZIeEdmaHgnNqhn9yb4Z7dHSFdnd4hHF7eoRtf3uDgox7h4OJcYeGhGmHiH1kh4p1YoaLbmSGiWlohoVobYV/a3GFeXF0hHJ3doNsfXeDho17h4iKc4eLgm2GjnhphpFuaIaSZGmFkF9rhYxfboWFY3CEfWtxhHZ0coNvfHKDiop9hoyFeIaPfXSFk3FyhZZlcYWYW3GEllZxhJJXcYSLXXCEg2Zvg3txb4Nze2+CjIJ/hY59foWSdH6Elmh9hJlcfIObU3qDmk94g5ZRdYOQWHGDh2Nug39ubIJ4eWyCjHaBhI5xhISSaYaDll6Gg5pUhYOcTYKCnEp+gphNeIKSVXOCimBugoJsa4J7d2uBi2mDg41liIORXouDlVWNgphOjIKaSIiCmkeCgpdLe4GRU3SBil5vgYNqbIF9dWuBiF2Dg4paioKNVY6CkU+QgpRJj4GWRouBlUeFgZNLfoGOU3eBiF1xgYNoboF+c22BhFWEgoVTioKIT4+Ci0uRgo5IkIGPRo2Bj0iHgY1NgIGKVHqBhl51gYJocYB/cXGAf1GDg4BQioKCTo6ChEuRgodKkIKISo2BiEyJgYdRg4GFWH2Bg2B5gIFpdoB/cXWAfoB/in6AfYp/gHuKf4B6in+Aeop/f3qKf398in5/fYl+f3+IfX+Bh3x/gYZ7gIKFfYJ9i36Bd4t/gHKKgH9vioF9boqBe2+KgHpziX55d4l7eXuIeHp/h3V8gYZyfYKFgYV7i4KEc4uDgWyKhX1nioZ5ZoqGdGiJhXFsiYJvcoh9cHeHeHJ7hnN1foVueX+Fhoh7i4eFcYqJgWmKjHplio5zZImOa2aJjGZqiIhkb4iCZXSHe2l4hnRue4VudHyEi4l7io2FcoqQf2yJk3ZoiZVrZ4iWYmmIlFtsh49YcIeIWnSGgGB2hXhneIRwb3iEkIZ8iZGCdomUenGJmG9viJtjboecWHCHmlFyh5ZPc4aPUnWFhll1hX1idYR0a3WDkoB+iZR7e4iXcnmIm2d4h55aeIegUHiGn0l4hppId4WTTHaFilR0hIFecoN5aHKDknaAiJRxgIeXaYCHm16Bhp9SgIahSX+FoEN9hZxDeoSVSHeEjVFzg4RbcYN8ZnCCj2uCh5FnhIeVX4eGmVWIhpxMh4WeRIWFnkCChJpBfYSUR3iDjU9zg4VacIJ+ZG+BimCDh4xdh4aPVouGk0+MhZdHjIWYQomEmECFg5VBf4ORR3qCik91goRZcYF/Y3CBg1iDhoVWiYaIUY2Fi0uPhY5Gj4SQQoyEkUGHg49EgoOLSXyCh1F3gYJac4F/ZHKAfFWDhn1TiYZ/UI6Fg0yQhYVIkISHRo6EiEaJg4dJhIKFTn6Cg1V6gYBddoF+ZnWAf4B/jn+AfY5/gHyOgIB7joB/e46Af3uOgH99jX9/f41+f4CMfX+Ci3x/g4l7f4OIgIF9joCAeI6BgHSOgn5yjoN9cY6De3KNgnl2jYB4eox+eH6Le3mCinh6hYl1e4aIhIJ8joWBdY6Gf2+OiHxrjol4ao2JdGyNiHBwjIVudYuBbXuKe26AiXZxg4hxdISHioR7jouCc46Nf2yOj3lojZFyZ42Ra2mMj2VujItic4uGYXmKf2N9iXhngIhxa4GGkIV7jpKCc42UfWyNlnVpjZhsaIyZYmuLl1tvi5NWdIqMVXmJhFh8iHtdfodzY3+GlYR8jZeAdY2ZeXCMnHBtjJ5lbYufWm+KnVFziplMdomSTHmIiU97h39We4Z3XXuFmIB9jJl8eIycdHWMn2lzi6Jdc4qjUnWKokl3iZ1FeYiWRXmHjUp5hoNReYV6WXiEmHl/jJl1fIucbXuLoGJ6iqJWeomkTHuJo0R7iJ9Be4eYQnmGj0d4hYZOdoR9V3WDlHGAi5ZtgIuZZYCKnFuAiZ9RgImhSICIoEF+h50/fIaWQXmFj0Z3hYZOdIN+VnOCjWmBi49lg4qSXoWKlVaFiZlNhYiaRoSHmkGBhpdAfYWSQnqFjEd2hIVPc4N/V3KChGKCioVfhYqIWoiJjFOJiI9MiIiRRoaHkUODho9Cf4WMRXqEh0p2g4JSc4J+WXKBeV+CiXtdhol+WYmJgVOLiIROioeGSoiGh0iEhYdIgISFS3uDglB3gn9WdIF8XXKAgIB/k4CAfpOAgH2TgIB9k4F/fZKBf32SgX9/koB/gJGAf4KQf3+Ej35/hY19f4WMgoB+k4KAe5ODf3iThH52koR9dpKFe3eShHl6kYN4f5CBeIOPfniHjnt4iY14eYqLh4B9k4iAeJOJfnOSinxxkot4cZKLdHORinF3kYhufJCEbIGPgG2GjXtuiYx2cIqLjoF8k4+AdpKQfXGSknlukpN0bpGTbXCRkmd1kI5je4+JYICOg2CFjXxih4t2ZYiKlYJ8kpaAdZKXfHCSmXdtkZtvbZGbZnCQmV51j5VYeo6PVX+NiFWDjH9YhYp3XIaJmoJ8kpt/dZGdenCRn3NukKFqb5ChYHKPn1d2jptQe46UTX+MjE2Ci4NQg4l6VIOInYB9kZ59dpGgd3KQo29xkKVlcY+lWnSOo1F4jZ9Ke4yYR36Lj0h/ioVLgIh8UH+HnX19kZ56eZCgc3aQo2p0j6VgdY6mVneNpE15jKBHe4uZRHyKkEV8iYdJfId+TnuFmHl+kJl1e5Ccb3qPn2Z5jqFceY2iU3mMoUt6i51GeoqXRHqJj0Z5h4ZKeIZ+T3eEkHR/j5Fxfo+Ua32Ol2N9jZpafIybUnyLm0t7iphHeomSRniHjEh2hoRMdYR9UnSDhXCAjoZtgI6JaIGNjGGAjI9Zf4uRU36KkU18iY9KeYiLSnaGhkxzhIFQcoN8VXGBeG6BjXprgo19Z4OMgGGCi4NbgYqFVn+JhlJ8iIVQeIaDUHSFgFJxg31Wb4J6W2+AgICAmoCAf5qBgH+ZgYB/mYGAf5mBf4CZgX+BmIF/g5eBf4WWgH+GlX9/h5N+f4eSg39/moR/fpmEf32ZhX58mYZ9fZmGfH+YhnqCmIV5hpeDeIqWgXiNlH94j5N8eY+RiX9/mYp+fJmKfnuZjHx6mYx6e5mNd36YjHOCl4pwh5aIbouVhG2PlIBukZJ7b5KQkH9+mZF+e5mSfXmZk3t4mJR3eZiUcX2Yk2yBl5FnhpaNZIuUh2KPk4FjkZF7ZJGPmH9+mZh+eZmZfXeYm3l2mJt0d5ibbXuXmmaAlpdfhpWRW4qUi1mOkoNZkJB8W4+OnoB9mJ5/eJiffXWYoXh0l6FydZehanmWn2F/lZxahJSVVYmTjlKMkYVSjY99VI2NoYF9mKKAd5ijfXOXpHhyl6VwdJalZ3iVo159lJ9XgpOYUYaRkE+Ij4dPiY19UYmLoIJ9l6GBd5ejfXOXpHdylqVvc5WlZneUo117k59Wf5KYUYKQkE+EjodPhIt+UISJnIN9l52BeJaefHWWoHZzlaJudJSiZXaToF15kZxWe5CWUn2OjlB+jIVRfol9U36Hk4J+lpSAepWWe3eVmHV2lJptdZObZXaRml53kJZZeI6RVXiMilR5iYNVeId7V3iFh4F/lIh/fJSKe3mTjXV4kpBud5GRZ3aPkGF1jo5cdIyKWXSKhFlzh39Zc4V5W3OCeYB/knt+fZJ9enuRgHV6kINveI+FaXWNhWRzi4RhcYmBX2+Hfl5uhXpfbYJ2YW6AgYCApIGAgaSBgIGkgYCCpIGAg6OCgISjgn+FooJ/h6GCf4mggX+KnoF/ipyAf4qahH+BpIR/gqSFf4SkhX+FpIZ+h6OHfYqjh3yNood7kaGGepWfhHqXnoN6mJyBepeZin2BpIp+g6SLfoWkjH2Ho4x8iqONeo6ijXeSoox1lqCKc5qfiHKdnYVynpuBc52ZkXyBpJF9gqSSfYSjk32Ho5N7iqOUeI+ik3SUoZJvmKCPbJyei2qfnIZqoJqBap6YmH2Ao5l9gaOZfoKjmn6Eo5p8iKKad42imXKSoZZsmJ+SaJydjWWem4djn5mBZJ2Wnn9/o5+AfqOfgX6in4CAoqB9g6KfeImhnXKPoJprlJ6VZpmcjmKcmodgnJeAYJqUooR+oqKEe6KjhHmio4N6oaOAfqGieoOgoHOKn5xskJ2WZpSbj2KXmIdgmJV/X5aSool9oqKJeaKjiXaho4Z2oaOCeaCjfX6foHaEnZxvipuWaY6YjmWRlYZikpJ9YZGPnY99oZ6OeKGfjXSgoIp0n6CFdp6gf3qdnXl/m5lyhJmTbYeWjGmKkoNmi497ZYqLlZN9n5aSeJ+XkHSemI1znZmIdJyZgnaal3x6mJR2fZWOcYCSh22Cj4Brg4t5aoOIiZZ9nYqVeZyMknWbjo5zmo+Jc5mQhHOXj351lYx5d5KHdXiPgnJ6i3xve4d2bnuEe5Z+mX2Vepl/knaYgY50l4OKcpWEhXGThIBxkYJ8cY5/eHGLe3Vyh3d0c4Rzc3SAgICAg4CAgIOAgH+DgIB/g4CAgIOAgIGDgICCgoCAgoKAgIKBgIGBgYCBgIGAgYCBgH+AgoB/gIOAgH+DgH9/g4B/gIOAf4GDf3+Dgn+BhIJ+g4SCf4SCgX+EgIGAhH+BgH+Ag4B/gIOAf4CDgH9/g4B+f4OAfoCDf4CBg36DgoJ+h4KCfoqBgn+Kf4GAiH6CgH+Ag4B/gYOAf4GDgH+Ag4B+f4OAf3+EfoJ/g36Hf4N9jH6CfpB+gn+QfYGAjX2CgICAg4CAgYOAgIGDgICBg4CAf4R/gX6EfoV9hH2LfIN8kXuDfZV6gn6Ue4GAkXyBf4GAhICBgYSAgIGEgICAhICBgIR/g3+FfIl8hHuQeYR6lniDe5l4gn6XeYGAk3uBf4SAhH+EgYR/goCEgIGAhICCgIV9hoCGeo58hXiVeIR4mnaDeZt2gnyZeIF/lHuBfYmAg32IgYR9h4CEfoV/hX+Ff4Z7i3+GdpN6hHWZdoN1nHSCeJx2gnyZeYF/lHyBfIuBg3uKgYN7iYCDeop+hHqMfIV3knqFdJd2g3SbdIN1nXSCeZt3gXyYeoF/k32BfIyAgnuLgYJ6i3+CeY19gniQeYN2lXaDdZl0gnacdIJ4nHWBepp4gX6We4GAkX6Afo2AgX6Nf4F8jn2Be5B6gXqTd4F5l3WBeJp0gXmbdYF7m3eBfZh6gH+UfYCBj3+Ago5/gIGPfYCAkHqAf5J4gH6VdoB9l3WAfZl1gH2ZdoB+mHmAf5V8gIGRfoCBjYCAgICAgoCAgIKAgICCgICAg4CAgIOAgIGCgICCgn+Ag4F/gYKBf4GBgX+BgIF/gX+BgIGAgoCBgIKBgICCgICAgoB/gYN/f4OCfoCEgn2ChYJ9hISBfYaCgX2GgIF+hX6CgIKAgoCCgIKAgYGCgICBg4B/goN/gIKDfYKDgnyGg4J7ioKCfI2AgnyNfoJ+jH2Cf4OBgn+DgYOAgoKDgIGCg4CAgoN/gYGDfYWAg3yLf4N7kX2Ce5R8gnyVe4J+k3uCfoWBg3+FgoN/hIODgIODg4CDgoN/hYCEfYl9hHuQe4N6l3iDe5t3gnybeIJ+mHmCfYiBg36Hg4N/hoSDf4WEg3+Gg4R+iYCEfI58hHqVeIN5nHWDeZ90gnufdYJ+m3eCfIqBgn2Kg4N+iYSDfomEg36Kg4N8jYCEeZN8hHead4N3n3OCeKJzgnuhdIJ+nXeCe42BgnyMg4J8jIOCfIyDg3yOgYN6kn+Dd5d6g3WddYN1oXKCd6JygnuhdYF+nXiBe46BgXuNgoF7joKBeo+BgnmSf4J3lnyCdZp4gnSedIJ1oXKCeKFzgXufdoF/m3mBfI2BgHuNgYB6joGAepB/gXiTfIF3l3mBdpt2gXaedIF3oHOBeqB1gX2deIGAmXuBfo2Af36NgH99jn9/fJF8gHqUeYB5l3eAeZt1gHmddIB7nnWAfZ13gH+aeoCBln2Ag4x/foKNfn+Bj3x/gJF6f3+UeH9+l3Z/fZl1gH6bdYB/m3eAgJl5gIGWfICCk36AgICAgYCAf4KAgH+CgICAgoCAgIKAgIGCf4CCgn+Ag4F+gYKBfoGBgX6BgIF+gX+BgIOAgoCCf4KAgX+CgIF/gn+AgYJ+gIOCfYGEgnyDhYJ7hYSBe4aCgXuGgIF8hn6Bf4WAgn+FgIJ/g4CCf4GAgn+AgYJ+gIOCfIKEgnqGhIJ5i4KCeI6AgnmPfoJ6jnyCfYiAgn6HgYJ/hYKCf4OCgn+BgoJ+goKCfIWBgnqLgIJ4kn2CeJZ7gniYeoJ6l3mCfImBgn2Ig4J+h4SCf4WFgn+DhIJ+hYKDfIl/g3qRe4N4mHiCeJ12gnmfdoJ6nnaCe4qCgXyJhIF9iIaCfoeHgn+GhoJ+iYKDfI5+g3mWeYN4nXWCeKJzgnmkc4J7onSCeouCgXuKhYF8iYeBfYmIgX2JhoJ8jYOCepJ9gniad4J3oHOCd6VxgnmmcYJ8pHSCeYuCgHqKhYB7ioeAfIqIgXyMhoF6kIKCeJV8gnacdoJ2onKCd6VwgXqmcoF9pHSCeoqCf3qKhX96ioZ/e4uGgHqOhIB5koCBd5d7gXacdYF2oXKBeKRxgXukc4F+onaBe4iBfnuIhH57iYR/e4uEf3qOgX95kn2AeJd5gHecdYB4oHOAeqFzgX2hdoGAn3iBf4aBfn6Hgn5+iIJ+fYuBfnyOfn97knt/epZ4f3uadoB8nXWAfZ52gH+eeYCBm3uAg4aAfYOGgH2CiIB+gYp+foCOfH5/kXp/f5V4f3+Yd3+Amnh/gZp5gIKZfICDl36AgIGAgYCAf4KAgH+CgIB/gn+AgIJ/gIGCf4CCgn6AgoF+gYKBfYGBgX2BgIF9gX+Bf4N/gn+DfoJ/gn6Cf4F+gn6AgIJ9gIKCfICDgnuChIJ5hISBeIWCgXiGgIF5hn6BfYd/gn6Gf4J+hH6CfoJ/gn6AgIJ9f4KCe4GDgnmEhIJ3iYKCdYyAgXWOfoJ2j3yCfIqAgX2IgIJ+hoCCfoOBgn6AgoJ9gIKCe4KCgniIgYJ2jn6CdZR8gnWXeoJ1mHmCe4uBgXyJgoF9h4SBfoOFgn+BhIJ+gYOCfIWBgnmMfYJ3lHqCdpt3gnafdYJ3oHWCeYqCgXqJhYF8hoiBfoOJgX6CiIF+g4WCfIiBgnqQe4J4mXaCd6BzgnekcoJ4pXOCeIiDgHmHh4B7hYuAfYOMgX6Di4F9hYeBfIuBgnqTeoJ4m3WCd6JxgnimcYJ6p3KCeIWDf3mEiH96g4x/fIONgHyEjIB8h4eBe42BgXmUeoF4nHSBeKJxgXqmcYF8p3KCeYGDfnmBiH56gYx/e4KNf3uEi397iIaAeo2AgHmUeoB5m3WBeaFygXukcoF+pXSBe36Dfnt+h357f4p+fICKfnyDiX97h4V/eo1/gHqTeoB6mXeAfJ51gH6hdoGAoXiBfnyCfX58hX1+fYd9fn+Ifn2Dhn59h4N/fYx/f32Se39+l3mAf5t4gIGdeYCCnXuAg3uBfYJ7hH2CfYV+gn+FfoGChH6Bh4F+gYx/f4GQfX+BlHx/gpd9gISYfoCFmH+Af4GAgn+Bf4J/gH+Cf4B/gn+Af4J/gICCfoCBgn6AgoJ9gIKCfYGBgXyBgYF8gYCBfoR/gn6DfoJ+gn2CfoF9gn6AfoJ9f4CCe3+CgnqBg4J4goOCd4SCgXaFgYF2hn+BfId/gn2GfYJ9hHyCfoJ9gn1/foJ8foCCen+CgniBg4J1hYKCc4mBgnKMf4JyjX2Ce4qAgnyJf4J9hn6CfoJ/gn5+gIJ9fIGCe36BgniCgYJ1iH+Cc459gnGTe4JxlXmCeoyAgXuJgoF9hoOBfoGDgn99hIJ+e4OCfH2CgnqDf4J3i3yCdJN5gnOZd4JznXaCeYqCgXqIhYF8hIiBfn+JgX97iYF/e4eCfn6EgnuFf4J5jnqCdpd2gnWec4J2onOCeIaDgHmEiIB7gYyAfX2PgH96joF/eouBfn6GgXyGf4J6kHmCeJl0gnigcoJ5pHKCd4CEgHh/ioB6fJCAfXqSgH55koB/eo6Afn+IgXyHgIF7kHmBepl1gXqfcoF8o3OBeHqEf3l5i396eJF/fHeUf313k39+eo+AfX+JgHyGgYB8j3uBfJd2gX2ddIF+oXWBeXSEfnp0i357dJB+fXSTf311kn9+eY5/fn+JgH2GgoB9jX2AfpR5gH+aeIGBnXmBfHCDfn1win5+cY5+fnKQfn91kH9/eY1/f36Jf3+FhICAi4CAgZF+gIKWfYCEmX2AgW+DfoFviH6BcIx+gXKOf4J1jn+CeYx/gn6Jf4OEh3+DiYSAhI6DgIWSgoCHlYKAf4GAgn+Bf4J/gH6Cf4B+g3+AfoN+gH+DfoCAg32AgYJ9gIGCfICBgnyBgYF7gYCBfYN/gn2DfYJ9gnuCfYF7g32Ae4N8f32De35/g3l/gYJ3gIKCdoKCgnSDgYJ0hICCfId/gnyGfIJ9hHqCfYF6gn1+e4N8fH2Denx/gnh9gYJ1gIGCcoSBgnCHf4Jvin6Ce4t/gnyJfYJ9hXyCfoF8gn58fYJ+eX6CfHmAgnh7gIJ1gICCcoZ+gnCMfIJuj3uCeoyAgnuKgIJ9hYCCf3+BgoB5goKAdoKCfnWCgnt5gIJ3gH6CdIh7gnKPeYJwlXeCeYqBgnqIhIF9goaBf3yIgYF2iIKBcoiCgHOFgn54goJ6gH2Cd4p5gnWSdoJ0mHWCeIWDgXmDiIF8foyBf3iPgYFykIGCcI6BgXGKgX93hIF9gH6Beop5gXmTdYF4mnSBd36EgXh8i4F7eJGAfnOVgIBvloCCbZOBgnCOgYB2h4F/f4CBfYl6gXySdoF8mXSBd3aFgHh0jYB7cZSAfW6ZgIBrmYCBbJaAgW+RgIF1iYCAfoKBf4d8gX+QeIGAlneBeG6FgHltjoB7a5WAfWqagH9pmoCAapiAgW6SgIF1jICBfYWAgYWAgIKNfICDk3uAemmFgHtojoB8Z5WAfmeZgIBomoCBapiAgm6UgIJ0joCDfImAhIOFgIWKgoCGj4CAfWeEgH5mjIB/ZpOAgGeXgIFomYCCa5iAg2+VgIR1kYCFe42AhoGKgIiHiICJjIaAfoF/gn6AfoN/gH6Df4B9g3+AfYN+gH6DfoB/g32AgIN8gICDfICBg3uAgYJ7gIGCfIN/g3yDfIN9gnqDfYF5g31/eYN8fnqDe318g3l+f4N3foCDdYCBgnSBgYJygoCCe4d+g3yGe4N9hHiDfYF3g35+d4N9e3mDe3l7g3h6foN1fICCcn+Agm+CgIJuhX+Ce4t+g3yJe4N9hnmDf4F4g397eYN/d3qDfXR8g3p1foJ2eH+Ccn1+gm+CfYJth3yCeo1/gnyKfoJ+hX2CgH99goF4foKBcn+CgG+Agn1wgIJ5dX+CdXt9gnKDe4JviXmBeoyAgnuJgYJ+g4OCgHuEgoNzhYKEbYaCg2qFgoFsg4J9coCCeXp8gnaCeYF0ineBeYeCgnqEhoJ9foqCgHaMgYNujoGFaI2BhWaLgYNph4GAb4GBfXh9gXuCeYF5inaBd4CEgnl9ioJ8d5CBgHCUgYNploGFZJSBhWORgYVmi4GDbYSBgHd+gX+AeoF+iXeBd3eFgnh0joF7b5WBfmmagYJknIGEYZqBhWGVgYVlj4GEbIiBg3WBgYJ+fIGChnmBdm6FgXhsj4F6aJiBfmSdgYFhn4GDX56AhGCZgIVkk4CFa4yAhXOFgIV8gICFhH6Ad2iGgXhmkIF6Y5mBfWGegYBfoYGCXqCAhGCcgIVlloCGa5CAhnKKgId6hoCIgYOAeWSFgnpjkIF7YZiBfmCegYBfoYGCYKGBhGKegIZmmoCHbJWAiHKQgIp5jICLf4mAfoF/g36AfoN+gH2Df4B8g3+AfIN+gH2EfoB9hH1/foR9gH+EfICAg3uAgYN7gIGCfIN+g3yDe4N9gniDfYF3g31/doN9fneDfH15hHp8fIN4fX6Ddn2Ag3R/gINygIGCe4d+g3yGeoN9hHaDfoF0g35+dIN+enWDfHh3g3p3eoN3eH2Dc3l/g3B8f4Juf3+Ce4x+g3yKeoN+hnaDf4F1g4B7dYOAdnaDf3F4g3xwe4N4cX2DdHR+gnB5foJtfX2Ce45+g3yMe4N/h3mDgYB5g4N4eYKEcHqCg2t8goBpfYJ8a36CeG99gnN1fIJwe3uBe45/g3yLf4N/hX6Cgnx/goVzgIKGaoGChmWBgoRjgYKAZYCCfGt9gnhye4F1eXqBeouBg3yHg4J/gIWCgneHgoZtiIKIZYmCiF+IgodehoGEYYKBgWd/gX1ve4F6d3mBeIWCgnqBh4J+eoyCgXGPgoVokYGIYJGBiVuPgYlbi4GHXoaBhGWBgYJtfIF/dXmBd3yEgnl5i4J8cpKCgGqWgYRimIGHXJiBiViVgYlYkIGIXIqBh2OEgYVrf4GEc3uAdXSFgndxjoJ6a5aCfmWbgYJenoGFWZ2Bh1eagYhYlIGJXI6AiGKHgIhqgoCIcn+AdGyFgnZqkIJ5ZpiCfGGegYBcoYGDWKGBhleegYdZmICJXZKAiWOMgIpqh4CLcYOAdGiGgnVmkIJ4Y5mCe1+ggX5co4GBWqOBhFqhgYdbnICJX5eAimWRgIxrjICNcYiAfoF/gn6AfoJ/gH2Df4B8g3+Ae4N/gHyEfn98hH5/fYR9f36EfH+AhHx/gIR7gIGDfIN+g3yDeoN9gneDfoF1g35/dIN+fnWEfXx3hHt7eYR5e3yEd3t+hHV8gINzfYGDe4d9g3yHeYN9hXWDfoJyg39+cYN/enKDfnd0g3x1d4N5dHqDdnV9g3J3f4NveX+CfIx9g32KeIN+h3SDgIJyg4J8cYOCdnKDgXB0g39td4N7bHqDd218g3NwfoJvc36CfI9+g32NeYOAiXaDgoJ0g4V5dIKGcXaDhWl4g4NleoN/ZHuCe2V8gnZpfYJybX2CfJF+g36OfIOBiHqChH95god1eoKJa3uCiWN8godefYKEXX6Cf199gntjfIJ3aXuBfI+Ag32Mf4KBhX+ChHuAgohwgYKKZoKCi12CgopYgoKIV4CChFp+gYBffIF8ZXuBeouBgnyHg4J/gIWChHaHgohriYGLYYmBjFmJgYxUh4GKVISBh1eAgYRcfYGBY3uBeISCgnqAh4J9eYuCgXCOgYZmkIGJXJCBjFaPgYxSi4GLUoeBilaCgYhbfoGGYXuAdX2Egnd5ioJ6c5CCf2qUgYNil4GHWpaBilSUgYtSkIGLUoqAi1aFgIpbgYCJYX2AcnaEgnRzjYJ3bZSBe2aZgYBfm4GEWZuBh1WYgIlTk4CKVI6Ai1eJgItchICMYoCAcHGFgXJujoF1apaBeGWbgXxfnoGBW56AhFebgIdWl4CJWJKAi1uMgIxfh4COZYSAfoB/gn6AfoJ/gHyCf4B7g3+Ae4N/gHuEf397hH5/fIV+f36FfX9/hXx/gIR8f4GEfIN+gnyDeoJ9gneCfoF1g36Ac4N/fnOEfnx1hH17d4R7enqEeXp9hHd6f4R1e4GDfId9gnyHeIJ+hXSCf4Nxg4B/cIOAe3CDgHdyhH50dYR8cniEeXF8hHVyfoNyc4CDfIx9gn2LeIJ/iHOCgYRwg4N+b4OEd3CDg3Fyg4FsdYN+aXiDe2h7g3dpfYNzan+CfZB9gn+OeIKBinSCg4RygoZ8cYKHc3KDh2t0g4Zkd4OCYHqDfl98g3pgfYJ1Yn6CfpJ+gn+QeYKCi3aChYN0goh6dIKKb3aCi2V4gopdeoKHWXuCg1d8gn5ZfYJ6W32BfpN+gn+Qe4KCinmChoF4gop2eYKMa3qCjWB8go1YfYKKVH2Ch1J9goJUfIJ+V3yBfJF/gn6OfoKBh32BhX1+gYpyf4GNZ4CBj1yAgY5VgIKNUX+CilB9gYZRfIGDVHuBeo2AgXuJgYF/g4KBg3mEgYhuhYGLY4WBjlqFgY5Tg4GOT4GBjE9+gYlRfIGHVHqBdoiCgXiEhYF7foeBgHWJgYRrioCIYYqAi1mJgY1ThoGNUIOBjFB/gYtSfIGJVXqAcoKDgHR/h4B3eYuAe3GOgIBpj4CEYI6AiFmMgIpViICLU4SAjFOAgIxVfYCMWHuAbn2DgHB7iX9zdo5/d2+Rf3xokn+AYpF/hFyOgIdZi4CJV4aAi1iCgIxafoCNXXyAfoB/gX6AfoJ/gHyCf4B7gn+Ae4N/gHuEf397hH9/fIV/f32Ffn9/hX1/gIV9f4GFfIN+gn2De4J9gneCfoF1gn+Ac4N/fnOEf3x1hH97d4V9enqFfHl9hXp5gIR4eYGEfIZ+gn2GeYJ+hXWCf4NygoGAcIOBfHCDgXhyhIB0dYR/cXmFfHB8hHlvf4R3cIGDfYt9gn6KeIJ/iHSCgYVxgoOAcIOEenCDhXNyhIRtdYSBaHmEfmZ8hHtlf4R3ZYGDfo99gn+OeIKBi3OChIdxgoaAcIKId3GDiG9zg4dndoSFYXqEgV19hH1bf4N5W4CDgJN9gYGRd4GDjnOChohxgol/cYKLdXKDjGt1g4tieIOJW3qEhVZ9g4FUfoN9VH+CgJV9gYGTeIGEj3SBh4hygYt+coKNc3SCjmh2g45eeIOMV3uDiFJ8g4RQfYOAT32Cf5d+gYCUeYGDj3aBh4d0gYt8dYGOcXaCj2Z4go9ceYOOVXqDi1B7g4dOe4KDTnyCfJZ+gH6Te4CBjXmAhYV4gIl6eIGMb3mBj2V5go9ceoKOVXqCjFF6golPeYKGTnmBeJR/f3qRfn99i31/gYJ8gIZ5fICJbnyAjGV7gY1deoGNV3mBjFN4gYpRd4GIUXeBc5CAfnWNgH54iIB+fICAfoF3f3+Fbn5/iGZ8gIpfeoCLWniBi1d3gYpWdYGKVnWAboyBfHCKgnxzhYN9d36DfXx3gn2Ab4B+hGh9f4djen+IXneAiVx1gIpbdICKW3OAgICAgYCAf4GAgH+CgIB/goB/gIOAf4KDgH+EgoCAhYKAgIWBgICEgYGAgoCBgIGAgX6AgYF+gIGBf3+CgX5/goB8goKAfIaCf32Jgn+Ai4J/goqCgIOIgYKDhoCEgoSAgXqAgYF7gIGBfIGBgXyAgYB5goJ/eoaDfn2Kg32CjIN+h4yCgIiJgYKHh4CEhYWAgXeAgYF3gIGBeoCBgHqAgoB5gIN+eoOEfX6GhHyGiYN8jIqDfo6IgYGMh4GEiYWAgXaAgoF2f4KAeH6DgHp/g396f4R9fICFe4KDhXmKhYR6koaDfJSGgoCRhoGDi4aAgHd/g4B3foOAeHyEgHp8hX99foZ8gIGHeIeBhnaRgoV2mIODeZiEgn2UhYGCjYaAf3t/hH96fYR/enuFf3t6hn9/fYh6hoOJdI+Bh3GYf4VynYCEdpuDgnuWhoGBjoeBfYN/hXyDfYZ8gnuGfYN5iH2GfIp3joGKb5h+h22efYVvoH+EdJ2DgnuWhoGAj4mBeoqAhXmKf4Z3iXyHd4x5iHaReYpxmXuJbJ96hmyie4VvoX+DdZ2EgnuXiIGAj4qBeY+AhXiPf4V2kHyGdJJ5hnGXd4dvnXaGbqJ4hW+jfIRzoYCDeJ2Fgn2WiYGBj4qAe5N/hHqUfYR4lXuEdph4hHScdoRyoHaEc6J5g3SjfYN4oIKCfJuGgX+UiYGCjouAf5Z/g36XfIN8mXqDe5t4g3med4N4oHiDeaF7gnqgf4J8nYOBf5iHgYGSiYCDjIqAgX+AgoF/gIKBf4GCgX+CgoF/g4KAf4WCgICGgYCAhoGAgYWAgIGEgIGBg3+BgYF/gnyBgYJ8goKCfISCgXyHgoF8ioJ/fY2CfoCPgX6Cj4F+hY2Af4WJgIGFhoCDhISAg3iBgYJ4hIGCeIeCgXiKgn96jYJ+fZCCfIGSgnuHkYF8jI6Bfo2KgICMh4CDioSAgnWBgYJ1hIKBdoeCgHeKgn56jIN8f46DeoaOg3mOjYJ5lIuCfJaIgX+UhoCDkISAgHWBgoB2g4KAd4WDf3mGg319iIR6hImEd4yJhHaWiIN2nIaCeZ2FgX2ahIGClISAfnmAg355gYN+eoKEfX6ChHuDhIV4i4SFdJSEhXKdg4Rzo4KDdqOCgnueg4GBmISBfH+Ag3yAf4R8gX6Ee4V+hXmLgIV1k4KGcJyBhW6kgIRvqH+Dc6eBgnqhg4GAmYWBeYh/hHmIfoR4inyFeI58hXWUfYZxnH+GbKN+hWqpfYRtq36DcqiBgnmihIF/moaBd49/hHaQfoR1knyEdJZ6hXGceoVto3uFaql7hWqsfIRtq36Dc6iBgnqihYGAmoeBd5WAg3aWfoN0mHyEcpt6hHCheIRtpniEbKp5hG2se4Nxq3+Cd6eCgXyghoGBmYiBe5h/gnmZfoN3m3uDdZ95g3OjeINxp3eDcap5gnOrfIJ3qICBe6SEgX+eh4GDl4mAgJp/gX+bfYJ9nXqCe6B4gnmjeIJ5pniCead6gXqnfYF9pIGBf6CFgIKaiICElImAgoCAgIKAgYCBgIKAgYCDgIGAhYCAgIaAgICHgH+Bh39/gYZ/gIGEf4CBgn+BgYF/g36BgIN+hICCfYeAgX2KgIB+joB/f5GAfYGSgHyEkX98ho5/fYeKf3+Hhn+BhoN/gnuCgIJ7h4CBe4uAgHyQgH59k4B8gJaAeoWWgHmLk4B5j4+Ae5GLgH2QhoCAjoOAgHqDgIB6iIB/e42AfnyRgXx/lIF5hJWBd4uTgXaTkIF2moyAeJyIgHyahICAloKAfXqDgH17iIF9fIyBfH+PgXqEkYJ3i5CCdJSOgnOdioJzo4aBdqWDgXqjgoB/noGAen6CgXp/hoF6gYmCeYWLgneLjIN0k4uDcZyIg3ClhIJwq4KCdKyAgXmpgIF/o4GBd4OBgXeEhIJ3h4WCdoyHg3STh4Nxm4aDbaSDg2ysgINtsX+CcrB+gXisf4F+pYGBdYqBgXWMgoJ0j4KCc5ODg3Gag4NtooKDaqqAg2mwfoNss32CcbJ+gXitgIF+poKBdJGAgXSSgIFzlYCCcZqAgm6gf4Nrp3+Daa59g2myfIJts32CcrF/gXmsgoGApYSBdpWAgXWXgIFzmn+BcZ5+gW+kfYJtqnyCbK98gm2xfIJxsX6Bdq+AgXypg4GBo4aBepiAgHmZf4B3nH6AdaB8gXOle4FyqXqBcq17gXOvfIF3rn+Be6uCgYCmhYCEoIeAgZl/f4Cafn9+nX2AfKB7gHqkeoB5p3qAeqp7gHurfoB+qYGAgaaEgIShh4CGm4mAgYCAfoGAgX6BgIJ+gYCEfoCAhX6AgIZ+f4CHfn+Bhn5+gYV+f4GEfn+Bgn6AgYF+goCBfoKAhH6BgIh+gH+Lfn+Ajn59gZB+fIKRfnuFkH56h41+e4iJfnyIhX9+h4J/gICDfoCAiH5/f4x+fn+RfnyAlH96gpZ/eIaWf3aLlH92kI9/d5KKf3qThX99kYKAfYCDfn1/in58f49+e4CUf3mCln93hpd/dI2Vf3OUkX9zm4x/dZ6Hf3ieg4B8nICAeYCEfnmAin55gZB/eIOUf3eGlYB0jJSAcpWRgHCejIBxpYeAc6mDgHepgIB8pX6AdoKDf3aCin92hI9/dYeSgHSMk4BxlJCBb52MgW6nh4FuroKBcrF/gHawfYB8rH2Bc4WDf3OGiH9ziY1/co2PgHGTj4Fum42BbKSIgWutg4Fss3+BcLV9gXa0fYF9r36BcYmCf3GKh39xjYp/cJKMgG6Zi4FsoYmBaqmFgWmxgYFstX6BcLd9gXe0fYF+r3+BcY2Cf3CPhX9wkod/b5aIgG2diIBrpIaBaayDgWqygIFttX6BcrV+gXmzf4GAroGBc5CBfnORhH5ylIV/cJmFf2+fhYBtpoOAbKyBgG6wgIBxs3+Ad7KAgHyvgoCCq4SBeZKBfniTgn53loN+dZqDf3Sfgn9zpYF/c6qAgHSugIB4r4GAfK6DgIGrhYCFpoeAgZKAfoCTgX5/loF+fZqBfnyegH97o4B/e6eBf32pgoB/qoSAgqiGgIaliICIoYmAgYCAfIGAgXyAgIJ8gICDfYCAhH1/gIV9foCFfX6BhX1+gYR9foGDfX6BgX1+gYB+gIKBfICChHyAgYZ8f4GJfX2AjH18gY59eoKPfXmEjn14hot9eIeIfnmIhH57iIF+fYOCfH2Dh3x9got8fIGPfXqBkn14g5R9doaUfXSKkn5zjo5+dJGJfnaThH94koF/eYSDfHmEiXx5g459eIKTfXeDlX11hZZ+c4uVfnGRkX5wmIx+cZ2Hf3Sfgn93nn9/dYWEfHWEi3x1hJF9dYSVfXSFl35yipZ+cJCTf2+Zjn9voYh/cKeCf3Spf394qHyAcYWEfXGFjH1yhZJ9coeWfnGJl35wj5V/bpeQf22gin9uqYR/cK9/gHSxfIB5sHuAboaEfW6GjH1vh5J9b4mWfm+Ol35tlJR/bJyPf2ymiIBtroKAcLN9gHW1e4B7s3uAbIaEfWyHjH1tiZJ9bYyVfm2RlX9smJJ/a6CNf2uph4BtsIGAcbR+gHe2fYB9tH2BbYeEfW2Iin1tipB9bY6TfmyTk35rmpB/a6KMf2yqh4Bvr4KAdLOAgHq0f4CAsoCAcIeDfXCIiX1wi459cI+Qfm+UkH5um45/bqKLf3Coh39zrYSAeLCDgH6wg4CEroSAd4eDfXeJh312i4t9dY+NfXSUjX50mox+daCKf3emiH96qYd/fquHgIOrh4CIqYiAgIeCfX+Ihn1/i4l9fo+KfX2Ti358mYt+fZ6Kf3+iin+BpYp/haaLgIiljICLo4yAgIGAeoCAgHqAgIF7f4CCe3+Agnt+gIN8foCEfH2BhHx9gYN8fYGCfH2BgX19gYB9foOBen6Dgnt+goR7fYGGe3yBiHt7gYl8eYKKfHeDinx2hYh9doaGfXeHg314h4B+eoaCenqGhXt6hId7eoOKe3iCjXx3go98dYSPfHOHjn1xi4t9cY6HfXKRg350kYB+domCe3aIh3t2hot7doSPe3WDkXx0g5J8coaRfXCMj31vkop9b5eFfnCbgX5znH5/cYqDe3KJintyh497c4WTfHKElXxxhZV9cImSfW6Qjn1umYh+b6CDfnGkfn90pnt/bYmEe26IjHtvh5N8cIWXfHCFmX1wh5d9b42Tfm6VjX5unoZ+cKaAf3OrfH93rXp/aYiFfGqHjnxshpZ8bYWafG6GnH1uipp9bZCUfm2YjX5uooZ/camAf3WufH96sXqAaIWFfGmFj3xqhZd8a4WdfWyHnn1ti5t+bZKWfm6ajn5wo4d/c6qBf3ivfYB+sXyAaYKFfGmCkHxqg5h8bISdfWyHnn1tjJx+bpOWfm+bkH5yool/dqmEf3ytgYCCroCAbX+FfG2Aj3xugZd8b4ObfW+HnX1wjJt9cZKXfnOZkn53oIx/e6WIf4GphoCGqoWAdH2FfHR+jXx0f5R8dIKZfXWGm312i5p+d5GXfnmXlH59nZB/gaGNf4akjICLpYqAfXyEfH19jH19fpJ9fYGWfX2FmX1+ipl+f4+YfoGVln+EmZV/iJyTf4yekoCPn5CAf4GAeX+BgHl/gYB5f4CAen6AgHp+gIF6fYCBe32AgXt8gIF7fIGBfHyBgHx8gX98fISAeXyEgHl8g4B5e4KBenuBgnp5gYN7eIGEe3aChXt1g4R8dISCfHSFgH10hn99eImBeXiIgnl4hoN5eISEeneChnp2gYd7dIGIe3KDiHtwhoZ8b4qDfG+MgX1wjn59c4yBeXOLhHl0iIZ6dIWIenSCinpzgYt7coGLe3CFiXxuioZ8bY+DfW6Tf31vlnx+bo6Cem+Nh3pwiot6cYWOenKCkHtygJB7cYGOfG+Gi3xujYZ8bpSBfW+afX1xnnp+aY6EemqMinpsiZB6boWUenCBlntwgJV7cIKSfHCHjXxwj4d9cJeBfXKefH51o3l+ZoyFemeKjnpph5V6bIObe26AnXtvf5t8cIKXfHCIkH1xkIh9c5mCfnagfX56pnp/ZIeGe2WGkXtog5p7aoCge21+ontvfqF8cIKbfHKIlH10kIx9d5mEfnqgf35/pXx/ZYGGe2aAk3tofp17a32ke218pnxvfaV8cYGffXSImH13j5B+epeJfn+ehH+Eo4F/aXuHe2p7k3trep57bXmlfHB6qHxyfKd8dICifXeGnH17jZV+f5SOfoSain+Jn4eAcHeGfHB2k3xxdp18c3ekfHV4p3x3e6d9en+kfX2Fn36Bi5p+hZGVf4qWkX+Omo2AeHSGfHl0kXx6dJt8e3WifHx3pn1+e6d9gX+mfoSEo36HiZ9/i46cf5CSmICUlZSAfoGAdn6Bf3Z+gX53foB+d36Afnh9gH55fYB+eXyAf3p8gH96e4B/e3uAf3t7gX58eoV/d3qEfnd6hHx3eoN8eHqBfHh5gHx5d4B9eXaAfnp0gX56c4J+e3KDfXtyhH18dYt/d3WKfnd2iH13doV9eHaCfXh1gH55dH9/eXJ/f3pwgX96boR+e26GfXxtiHt8cJCAd3GOgHdyi4B4c4eAeHSCgXh0f4J5cn2CeXF+gXpvgYB7bYV+e22JfHxtjXp8a5OBeGyRg3hujYV4cIeGeHKBh3hzfId5cnqHeXF8hXpwgIJ7b4Z+e2+Me3xwkXl8Z5SCeGiRh3hrjIt4boaOeHB/j3lyeo95c3iNenN6iXpyf4R7coZ/fHONe3x1k3h9Y5GEeGWPi3hoiZF4bIKWeG98mHlyd5d5c3WUenR4jnt1fYh7doWCfHiNfH17lHl9YoyFeWOJj3lmhJh5an6eeW54oXlxdKB6dHOcenZ2lXt4fI18e4SGfH6LgH2Bknx+YoSHeWSCk3lnfp15anileW50qHpycad6dXGie3h0m3t8epN8f4GLfYOJhX6HkIF+ZXyHemd6lXppd6F6bXOpenBwrXp0bqx6eG+oe3xzoXyAeJl9hH+SfYiGjH6NjId/a3WIemx0lnpucqJ6cW+qenVtr3t4ba97fG6sfIByp3yFd6B9iX2Zfo6Dk3+TiY5/c3GHe3RwlXt1b6F7eG2qe3tssHt+bbF8gm+wfIZyrH2Kd6Z+j3yhf5OBm3+YhpaAfYF/c32BfnN9gX1zfYF8dH2Ae3V9gHt2fYB7d3yAfHh8gHx4e4B9eXqAfXp6gH16eIV+c3iFe3N5hHh0eYN2dHmBdXV4gHR2d391d3Z/dnd0f3d4c394eXKAeXpxgXl6c4x+c3SLenR1iXd0doZ1dHaDc3V2f3N2dX10d3N8dXdxfHZ4b313eW1/d3psgXh6bpN+dG+Re3Rxjnl0c4l3dXSDdnV1fXZ2dHl2d3J4d3dweHd4bnt3eW1+dnpsgXZ6aph/dGuVfnRukH10cIl8dXOBfHV0enx2dXV7dnRze3dzdHl4cXd4eXB8dnpwgHZ6ZpmAdGeWgnVrkIN1boiEdXJ/hHV0doR2dnCDd3ZugHd2b314dXR6eXV5d3p2f3Z7YpiCdWSUhnVojYp1bISNdXF6jnV0cY52d2uLd3lph3h6a4J5enB+ent2ent9fXd7YJOEdWKPi3VmiJJ1a3+WdXB1mHZ1bZh2eGeVd3tmj3h9aIl5f22CeoF0fXuEenp8YIuFdmKHkHZmgJh2a3ifdnBvonZ1aKF3eWSdeH1jl3mBZpB6hGuJe4dxg3yKeH59YoKHdmR+k3ZoeZ52bHKldnFrqXd3Zal3e2KleIBhn3mEZJd7iGmQfIxviX2QdYR+Z3mHd2h3lXdrcqF3cG2pd3Rnrnd5Y654fmGreYNhpXqIZJ57jWmXfZJukX6WdIt/bXOId25xlndxbqJ3dGqreHlmsXh9Y7J5gmKweohjq3uNZaV8kmqffpdumH+bc5KAfYF/bX2BfW19gXtufYF5bn2AeHB9gHhxfYB4cnyAeHN8f3l1e396dnt/e3Z6gHx3d4Z9bXeFeG54hHRueYNwb3mCbXB5gGxxeH5scnd9bXN1fG90dHxxdXJ9c3ZxfXV3co19bnOMdm50inFudYdsb3aDaXB3f2hxdntocnR4anNzd2x0cHdudW54cHZteXJ3bZR9bm6Tdm5xj3Fvc4ptb3WDanB2fGlxdnZpcnVyanNzcGx0cXBtdW9xb3Ztc3F3aZp9bmuYeG9uk3RvcYtxb3SCb3B2eW5xd3FucndrbnN2aW50dGlvdXJrcHZxbnF3Zp5+b2iae29rlHlvcIp3b3R/dnB3dHVxeWt1cnpkdHN6YnN0eWJydnhlcXd3aHF4Y52Ab2WZf29pkn9vbod/b3N7f3B4b39xe2V9cn1ee3N+XHh1flx1dn5gc3d/ZHJ4YZmBb2OVhG9ojIdvbYGJcHN1iXB4aYlxfGCGc4BZgnSCV351g1h6d4VcdniGYHV6YJKDb2ONiW9nhY5wbHuScHNvk3F4ZJJyfluPc4JWinWFVIV2iFZ/eIpZe3qNXnh7YYmFcGOFjXBofZVwbXSacHNpnHF5YJtyf1mXdIRUknaIU4x3jFWFeY9YgHuTXX19ZICGcGZ9kHBqdplwb26gcXVmonJ7XqJzgViedYZVmXeLVJJ5kFaMe5RZhn2YXoJ+aHmGcGp2knBtcZxxcmujcndkp3N9Xqd0g1qkdolYn3iOWJl6lFmSfJhcjX6dYIiAfYF/ZH2BfGR9gXllfYB3Zn6AdWd9gHRpfYB0a31/dG18f3VufH93b3t/eHB7f3pxd4V8ZHeFdWV4hG9leYNqZnmBZmh6f2NpeX1ja3h7ZGx3emdudXlqb3R5bXByeXFxco17ZXOMcmV0impmdodjZneDXmh4flxpeHlca3d1Xmx1cmFuc3Bkb3FwaHBvcGxxbpR7ZW+TcWVxkGlmdIpiZ3aDXWh4e1tpeHNba3htXWx2aGBudGZjb3JlZ3BwZWtxapt7ZWyZcmZvlGpmc4xkZ3aCYGh5eF5pem1ea3plX2x5X2FueFtkb3ZaZ3F0WmpyaJ98ZmqcdGZtlW1mcoxoZ3eAZWh6c2RpfWdja35dZG1+VmVufVJmcHtRaHJ6UWtzZaB9Zmicd2ZslHJmcYlvZ3d8bGh7bmtpf2Fqa4FWaW2CT2lvgktpcYFKanOBS2t0ZJ1+ZmaZe2ZrkHhmcIR2Z3Z2dWh8aHNqgFtxbINRb26FSm5whkdsc4dGbHWHR2x2YpiAZWWTgGZqin9mb35/Z3ZxfWh8Y3tqgVd5bYVOdm+ISHJyi0RwdIxEbneORW55YpCBZWWLhGZpg4Zmb3iGZ3Zshml8X4NrglWAbodNfHGLR3dzjkV0dpFFcXmTRnB7ZIiDZWaEh2ZqfItmcHONaHZojGp8Xopsg1WGb4hOgXKNSnx1kUh4eJRIdXuXSXN+ZoGDZWh+imZseI5ncXCRaHdnkWp9Xo9tg1eLcIlShnOPToF3k018ephOeX2bT3eAgICAf4CAf4CAgH+AgH9/gYB/gIKAf4OCgH+FgoCAhoKAgIaCgYCFgYKAhICCgIOAgX2Af4F+gH+BfoCAgX2AgIB7hIGAeomCf3yOgn9/kIKAgY+CgoKMgYSCioGGgYeAgneAfoJ4gH6BeoF+gXmBf4B3hIF/d4qCfXuQg32Ak4N+hZOCgYaQgoSEjYGHgoqAgnGAfoJygH+BdoB/gHeAgH91gYJ9doaDe3yMhHqEkYR7ipKDf4uRgoOIjoGHhIyAgm5/f4FvfYCBcnyBgHZ9gn93f4N8eIOEeX+IhXeJjYR4kJCDe5CQgoCLj4GFhY6AgG9+gIBve4F/cXmCf3V5hH96fYZ7fYOHdYWGhnOPiYV0lo2Ed5WPgn2OkIGDh4+Af3N+gn5zeoJ+dHeEfnd2hX59e4l4hIWJcI+Fh22YhoZvm4qEdJiOgnuQkYGCiJGAfH5+hHx+e4V7f3iGfIB2iHyFe4t0j4SLa5mCiGmfhIZsn4mEcpqOgnqSkoGBipOBeYl/hXeIfYV2iXqGdYx2iHOTeIttm32KaKB/h2ijg4VsoYmEdJuPgnuTk4GBi5SAd5B/hXaQfoVzkXuGcJR4h22ad4droHmHaqR9hmykhIRxoYqDd5uQgn2Tk4GCi5SAeZd/hHiXfYR1mXuEcpt5hXCfeIVvo3qFb6V/hHKkhYN2oIyCe5qRgYCTk4GDi5OAfZp/g3ybfIN6nXqDeJ95g3aieoN2o32DdqSCgniih4J7nY2Bf5eRgYKRkoCFi5KAgn+AgIJ/gYGBf4KBgX+EgYF/hoGBf4eBgICJgICAiYCBgYiAgYGGf4KBhH+DgIN/hHiBgIR5hICDeYiAgnmMgIF6kIB/fJWAfn+XgH6CloB/hJOAgYWPgISEi4CGg4h/hXCCf4Rxh3+DcoyAgXORgH92loF9e5qBe4GcgXuHm4F8i5eAgIySgIOKjoCHh4qAhGuCf4NrhoCCbYuAgHCPgX11k4J6fZeCd4aZgnePmIJ5lJaBfZSSgIKQj4CHi4yAgmmBgIFqg4CAbYaBfnKIgnt5jIN3go+DdI2Rg3OXkoN0nJKCeZuQgX+Vj4CFjo2Af22AgX9uf4J+cX+DfHeBg3mAhIR0i4iFcJaLhW6fjYRvpI6CdaGPgXyaj4CDkY6AfHZ+gnt3fIN6enqEeYF6hXWKfoVwlYOGaqCGhWiniIRrqYuDcaWOgnmdkIGBk5CAeIJ+g3eDeoR2h3eFdI13hXGWeoZroH+GZqmDhWSthoRorYmDcKeNgniekYGBlZKAdY9+hHSQe4Ryk3eFcJl2hmyheIZnqnyGZK+AhWSxhIRpromDcaiOgnqfkoGBlZOAdZl/hHOafIRxnXmEbqJ3hWqod4VnrnqFZrJ/hGixhINuroqCdaePgXyekoGClZOAeJ9/g3agfIN0o3qDcad4hG6reIRsr3qDbbF/g3CwhIJ0rIqCeqWPgYCdkoGElJOAfaJ/gnyjfIJ6pXqCd6h5gnareoJ1rXyCdq6BgnishoF7p4uBf6GQgIOakoCGkpKAg3+BfoN/g36Cf4R+gn+GfoF/iH6BgIp+gICKfYCBiX2AgYh9gYGGfYKBhH6CgYJ+hXqDfYV6iH2Eeo19g3uTfoF9l35/f5p+fYKbfn2FmH5+h5R+gIePfoOGin6FhYd/hXSEfYR0jH2DdZR9gHebfn57oH57gKN+eYeifniNn356kZl+fZGSf4KPjX+GjIl/gm+FfYFwjX2AcpV+fXecf3p9oH92hqJ/dI+gf3OYnH92nZd/epyRf3+YjX+Fk4p/f2+Efn5wi358dJF/enuWgHaDmYByjpqBb5qYgW+jlYBxqJKAdqePgH2hjH+EmYqAenOCf3p2hoB4e4qAdoONgXKNkIJumZCCaqWQgmmujoFssY2Bcq6MgHqnjICCnouAdn2AgHZ/goF0hYOBco6Fgm6Yh4NppIiDZa+Jg2S2iYJnt4qBbrOLgXiqjICBoI2Acol/gXKMfoFwkX6CbZl+g2mjgINlroKDYbaEg2G7hoJluoiCbbSLgXesjYCAoY+AcJV/gW+XfYFtnHuCaqN7g2asfINitX+DYLuBg2G9hIJnu4iCb7SMgXirj4GBopCAcp9/gXChfYFupHuCa6p6gmexeoJkuHyCZLyAgma8hIJsuYiBdLONgXyqkIGDoZGAd6R/gHWmfYFzqXuBcK56gW2zeoFrt3yBbLp/gW+6hIF0tomBeq+OgICnkYCGnpKAfqZ/gH2ofYB7qnuAeK56gHaye4B1tH2AdraBgHi0hYB8sIqAgKqPgIWjkYCIm5KAg4CBeoOAg3qCgIV6goCHeoGAiXuAgIp7gIGKe3+BiXt/gYd7gIGFfIGBg3yCgYF9hX6DeYR+iXqDfo96gn6UeoB/mXt+gZt7fISbe3yHmHt8iJN8fomOfICIiX2Dh4V+g3qFeYJ6jnqAe5d6fn2eenuAo3t4haV7doujfHaQn3x3lJh8epWRfX6Ti36DkYd+fneGen14kXp8epp6eX6he3aDpXxzi6Z8cJSjfXCdnX1yopZ9dqOQfnygin6Cm4d/eXeFe3h5kHt3fJh7dIKefHGKoX1tlaB9a6Ccfmuql35tr5F+c6+MfnqriX+BpId/dHuEfHN9jHxygpN9b4qXfWyUmX5poJh/ZqyUf2a1kH9puox/b7iJf3eyiH+AqoeAb4KDfG+FiH1ti4x+a5SPfmifkH9kq5CAYbaNgGG+i4BlwImAbb6If3a3iIB/roiAbIyBfWuPhH1qlYZ+Z56If2SoiYBgs4mAXr2IgF/Ch4Bkw4eAbL+IgHa4iYCAr4uAbJaBfWuZgn5pnoJ+ZqaDf2OwhIBfuYWAXsCFgGDEhoBmw4eAbr+JgHi3i4CBro2Ab56AfW6hgH5rpYB+aKyAf2WzgX9ju4KAY8CDgGbChYBrwYiAc7yLgHy0joCErI+AdqOAfXSlf31yqX9+b65/fm20f39ruoB/bL2Cf2+/hoB0vImAereNgIGwkICHqJGAf6SAfX6mf318qX59ea1+fneyfn52toB/d7iDf3m4h399tot/grGPgIeqkYCLo5KAgoCBdoKAg3aBgIR3gYCGd4CAiHh/gIl4f4GJeH6BiHl+gYZ5f4KEeoCBgnuAgYB8g4CDdoKAiHaBgI53gICTd36Blnh8g5h4eoWYeXmHlXl6iZB6e4qLe32JhnyAiIJ8f4CFdn6AjnZ9gJZ3e4Gcd3iDoXh2h6J5dIyheXORnHp0lZZ7d5ePe3qWiHx/lIR9eX+Gdnh/kXd3gJp3dYOheHKHpXlvjaV5bZWiem2dnHtvo5V7cqWNfHikiH1+oYR+cn+Gd3KAkXdxgpt4b4eheWyNpHpqlqN6aKCee2iqmHxqsJB8b7OKfXaxhX59rIN+bIGGeGyDkHhrh5l5aY2eemeVoHtln518Y6uYfGS1kn1nu4x9bb2HfnW6hH5+tIN/Z4aFeWeIjXlmjZR6ZZSZe2OemnxgqZh8X7STfWC9jn5kwol+a8OGfnS/hH9+uIR/ZYyEemWPi3pklJB7YpyTe2CllHxesJN9XbqPfl/Bi35kxYh+bMSGf3XAhn9/uYaAZpODemWViHpkm4x7YqKPfGCrj31etI59Xr2MfmDCin5mxYl/b8OIf3i+iX+CuIqAa5iCemqahnton4l7ZqaLfGSui3xjtot9Y7yKfmbBin5swop/dMCLf327jICGtI2AdJuBenOdhHtxooZ7b6eIfG2uiXxstIl9bbqKfnC9i351vYx/fLqOf4O2kICKr5CAf5yBen6eg3t8oYR7eqaGfHmsh3x4sYh9ebWKfny3jH6Ato9/hbOSf4qvk4COqZOAgYGBc4GAgnOAgIN0gICEdH+AhnV+gIZ1foGGdn2Bhnd9gYR3foGCeH6BgXl/gX96f4OCc3+Ch3N+got0fYKOdHuCkXV6g5N2eIWSdneGkHd3iIx4eImIeXqJg3p8iYB7eoWEc3qEi3N5hJJ0d4SXdXWFm3Vzh5x2cYubd3CPl3hxk5F5c5aLenaWhXt6lYF8c4aFc3OGj3Ryhpd0cYaddW+IoHZtjKF3a5KeeGqZmHhrn5F5b6OKenOkhHt5o4B8bIeGdGuHkXRriJp1aomgdmmMo3dnkqJ4ZpqdeWajlnloq496bLCIe3Kxgnx5r399ZYiGdWWJknVlipt2ZY2hd2SSo3himaF5YqObemOtk3pmtYx7a7qFfHO6gX17uH9+YIqGdmCLkXZgjZp3YJKgeGCYonlfoJ95X6qZemCzkntlu4p8a7+FfXTAgX19vYB+XoyGd16NkHdekZl3XpaeeF2doHldpZ16Xa+Ye2C3kXxlvot8bcGGfXbBhH6AvoN/YI6Fd2CQj3dfk5Z4X5mbeV6gnXpeqJt7X7GXe2O4knxovY19cMCKfnq/iH6Du4d/ZpCEeGaRjXhllZN4ZJuYeWShmXpkqZl7ZbCWfGm3k31vu5B9d7yOfoC6jX+It4x/cJGEeHCSi3hvlpB5bpuUeW2hlnptqJZ7b66WfHOzlH14tpN+f7aTfoa1kn+NsZGAfZCDeH2SiXl8lY55epqRenqflHp6pZV7e6qWfH6ul32Dr5d+iK+Yf46tl3+TqpaAf4GAcH+BgXB/gYJxf4GCcX6Ag3J+gINzfYGDdH2Bg3R8gYJ1fIGAdn2Bf3d9gX55fISBcHyEhHB7hIZxeoOIcXmDinJ4g4tzdoSLdHWFiXV1h4d2dYiDd3aJgHh4iX15dYmCcHWIh3B1h4xxdIaPcnOFkXNxhpJzb4iSdG6Mj3Vuj4p2b5KFeHGUgXl0lH16bYyEcW6Li3FuipFxbYmVcmyImHNriph0aY2WdWmTkXZpmIx3bJ2GeG+ggHlzoXx7ZY6FcWaNjnFmjJVyZ4ubc2aLnXRmjZx1ZZKYdmWZkndnoYt4aqeEeW+rf3p1rHt7Xo+Gcl+OkXJgjZlzYY2fdGGOoXRikaB1Ypead2Ofk3hmqIt5a6+DenGzfnt4tHt8WY+Gc1qOk3Nbjp10XY6jdF6QpXVflKN2YJudd2KklHhmrIx5bLOEe3S3f3x8uX19V42HdFiNlHRZjp90W4+ldVySqHZel6V3YJ6feGOml3loro96b7SIe3i4g3yBuYB9WouHdFqLlHVbjJ91XI+mdl6SqXdfmKd4Yp+heWammnpsrZN7dLONfH22iH2GtoZ+YYiHdWGJk3Vhi552Yo6ldmOSqHdlmKd4aJ6jeWylnXpzq5d7e6+TfYOxj36Msox/bIaGdmyHknZsiZt3bIyid22RpnhvlqZ5cZykenaioHt8p518g6qZfYqsln6SrJN/eoSFd3mGkHd5iJl3eYufeHqPo3l7lKV6fZmle4GepHyGoqJ9jKSgfpKlnX+YpZqAfoGAbH6BgGx+gX9tfoF/bX2Bf259gH9vfIB/cXyBf3J7gX9ze4F+dHuBfXV8gX12eIaAbHiFgGx4hYBteISBbneDgW92g4FwdYOBcXSDgHJzhX9zc4Z9dHOGe3Z0h3l3cYyBbXGLgm1xioRtcYiFbnGGhm9vhYZwboWFcW2HhHJsioF0bY1+dW6Pe3ZwkHh3aZKCbWmQhW1qjohuaouKbmqIjG9qh4twaYiKcWiLh3Noj4N0apR+dWyXendvmnh4YJWDbmGUiW5jkY5uZI2Rb2WJk3BmiJJxZomPcmaOinNnlIR1app+dm2fendyond5WZeEblqVjW9ckZRvX42ZcGGKmnFiiJlyZIqUc2WQjnRol4Z1bJ5/d3Gkenh2qHd6VJWGb1WTkW9YkJpwW4ygcF6JonFgiKByY4ubdGaRk3VqmIp2b6CCeHWmfXl8q3l6UpGHcFOPlHBWjJ9xWYmncVyHqXJgiKdzY4uhdGeRmXZtmJB3c6CIeXumgXqDqn58VIuIcVWKl3FYiKNxW4arcl6Fr3Nihq10ZoqodWuQn3dxl5Z4eZ2OeoGjiHuJp4R9W4WIclyEmHJeg6VyYIKuc2ODsnRnhbF1bImsdnGOpXh4lJ15f5qWe4ifkHyQo4x+Zn+Ic2d/l3Nof6Rzan+tdG2AsnVwg7N2dIewd3qMq3mAkaV6iJaefI+amX2XnZR/dHuIdHR8lnR1fKJ0d32sdXl/sXZ7grR3f4WzeISKsHqKjqt7kZKnfZeVon+emJ2AfYF/Zn2BfmZ9gX1nfYF8aH2Be2l8gHtqfIB7bHuAe217gHtveoB7cHqBe3F6gXtzdod/ZnaGfGd2hXpndoR4aHaDd2l1gnZqdIF2bHOBdW1ygnVvcYN0cHGDdHJxhHRzbY9/Z26OfWdvjHpob4l5aG+Gd2lvg3ZrboJ2bG2CdW1shHRva4ZzcWuIcnJsiXJzZZaAZ2aVf2hnkX5oaY19aWqIfGpqhHtraoJ5bGmCeG5phHVvaYhzcWqLcXJsjnF0XZyBaF6ZgmhglYNpY4+EaWWIg2png4JraICAbWiBfG5phHhwaol1cW2OcnNvknF1Vp6CaVebh2lalYppXo6NamGGjWtkgYtsZ36IbWl/g29rg31xbol4cnKPdHR2lHF2UJyEaVKZjGlWk5JqWouXal+DmGtjfZZsZ3uRbmp8i3BugYNxc4d8c3iOd3V9lHR3TpaGalCTkWpUjZpqWYaha15/o2xjeqFtaHicb216lHFyf4tzeIWDdX6MfXeFknl5UI6Ha1KLlWtWhqFrWoCpbF96rG1ldqtua3WlcHF3nXJ3fJR0foKLdoWJhHiNjoB6VoWIbFiDmGxbf6ZsX3qvbWR1s25qc7JwcHOtcXZ1pnN9eZ12hX+UeI2FjXqUioh8YH2JbWJ7mm1keKhuaHWybmxyt3BycLdxd3G0c350rnWFeKZ3jX2eepSCl3ych5F+bXeJbm52mW5wdKhvc3KycHdwuXF8cLtzgXG5dYdztHeOd655lXuofJyAoX6jhJuAfIF/XHyBfF18gXpdfIF4X3yAd2B8gHZifIB1ZHuAdmZ6gHZoeoB2aXqAd2t5gHhtdId9XXSHeF11hnNedYRuX3WDa2B1gWlidIBoZHN/aGZxf2locH9qaW9/a2tvgG1ta5B9XWyPdl5tjXBeboprX2+GZ2FvgmRib39jZG19Y2ZsfWRoa31lamp+Zmtqf2ltY5l9XmSXd15mk3FfaI5sYGqHaWFsgWZibHxlZGt5ZGZreWRoanpkamp8ZWxqfmdtW6B+X12del9gmHZfY5ByYGeGb2Fpfm1ja3drZGx0aWZsdGhobXVma214Zm1vfGduVKN/X1egfl9amH1gX457YGSDemFoeXdja3J0ZW1ucWdvbm1pcXFqa3R0aW52eGlwUKKBYFKehGBWlYZgXIqGYWJ+hmJndINkbGx/ZnBoemhzaXVqd2xwbXtwbW9/dWxyTZyDYFCXimBVj49hW4SSYmF4k2NnbpBlbWeLZ3NjhWl4ZH1sfWd3b4JscnKIcXB0T5KFYVGOj2FWhphiXHydY2JxnmRpaJxmcGKXaHdfj2t9YIdug2OAcYpoenSQbnd3VIeHYlaElGJafZ5jYHSlZGZrqGVtY6ZodF6hanxcmm2DXpFwimGJdJFmg3eYa396XH2IY156l2NidKNkZ22rZW1mr2dzYK5pe12qbIJco2+KXZtzkWCTdphljXqfaoh9Z3aIZGlzmGVsb6VmcGquZ3Vks2l7YLRsgl6xb4ldrHKRX6V2mGKdeZ9mln2mapCAfIF+TXyBe058gXdPfIF0UHyAclJ8gHBVfIBvV3t/b1p7f3Bcen9xXnp/c2B5f3Vic4d7TnSHck50hmpPdYRjUXaCXVN1gFpVdX5YV3R8WVlye1pccXtdXnB6YWBvemVia5B6T2yPbk9tjWNQb4laUXCEVFNxf09VcHtOV293TlludFFcbXNUXmtzWGBqc15iY5p6T2SYbVBnlGJQao1ZUWyFUlNufU5Vb3VMV25vTVpua09cbWlSX2xpVmFraVtjXKJ6UF6fb1BimGVRZo9dUmqEV1NteFNVb25RWHBmUVpwYVFdcF9TYHBfV2JwYFtkVqZ7UFmic1BdmWtRYo1lUmh/YFRsclxWcGZZWHJdWFt0WFdedVZXYXdWWWR4V1xnUqV9UVWgeFFalnNRYIhvUmd5a1RsamdWcl1kWXZUYF15T15gfE1cY35OXGeBT19qUJ9/UVOZflFYj31SX4F6U2ZxeFVtYnRYc1ZvW3lNal99SGZigkdjZoZIYWqKSmJuUZWBUVOPhFJZhYZSX3iGVGdphFZvW4BZdlB7XXxIdWGCRG9liENqao1EZ26SR2dyVImDUleEiVJce45TYm+QVWpij1hxVotbeUyFX4BFf2SHQnhpjkFybpRDb3KZRm13W36FU116jVNhcpRVZ2iXV25dl1p2U5RefkuPYoVGiGeNQ4FtlEN7cppFdnegSHR7Y3aFVGVykFVpbJhXbmScWXVbnlx8VJthg02XZYtJkGuSSIpwmUiDdqBKf3umTXuAgICAgYCAf4GAgH+CgH9/goB/gYOAf4SEgH+GhIB/h4SBgIeDgYCGgoKAhYGDgISBgX2AgIF9gICBfYCBgXyBgoB6hYOAeouDf3uRhH9+k4SAgJKDg4GPgoWAjYGHgIqBgnWAf4J2gX+BeYJ/gXiCgIB1hoJ+dY2DfXmUhHx/mIR+g5iEgYOUg4WBkYGJf46Bg21/f4Nuf3+Bc4B/gHWAgH9zg4N9dImEe3mRhXqBl4V7h5mEf4eXg4ODlIGIf5GBg2l/gIJqfICBbnuBgHR9g391gIR7dYWFeHyMhnaGk4Z3jJeEe4yYg4GGloKGgJSBgGl+gYBqeYF/bHaDf3J3hX94fYh6e4WIdIKKh3KMj4ZzkpWFd5CXg32ImIKEgZaBf259g35ueIN+b3WFfnR0hn58e4p3goeLb4yJiGyUjYdul5KFc5OXg3uLmYKCg5iBfHp+hXx6eYV7e3aHe350iXyEe4xzjoaMaZeHiWebi4drm5KFcpWYg3qNm4KChZqBeYZ/hneGfIZ1h3iIdIt1iXKTeYxsmoCLZp6EiGegioZsnZKEc5eYg3uOm4KCh5uBdpB/hnWPfYZykHuHb5R5iGyZeYlpn32IaKKDh2uii4VwnpOEd5eZgn2Qm4GDiJqAeJd/hnaXfYZ0mHyGcZt6hm6fe4Zton+GbqOFhXGijYR2nZSDe5eYgoCQmoGEiZmAe5t/hXqcfYV4nXyFdp98hXWhfoR0o4KEdaKIg3igj4J7m5SCf5WYgYKPmYCFiZeAgn6BgoJ+goKCfoOCgX6FgoF/h4KBf4mCgICKgYGAioGBgImBgoCHgIOAhoCDgISAhXaCgYR2hoGEd4uCgneQgoF5lYKAe5mBf3+bgX+BmoGAg5eBg4OSgIaCjoCIgYuAhmuDgIVsiYGEbY+Bgm+VgX9znIJ8eaGCe4CjgnuGooJ9iZ2BgYmYgYaGk4CKg4+AhmODgIVkiIGDZ42BgGuTgnxymIN5e52DdoWgg3aNoIJ5kZ6CfpCagYSLloCJhpKAg2CBgYNig4KBZYaCfmyKg3p1j4R1gZSEcoyYhHGWm4N0mZuCeZaagYCPl4CHiJWAgGN/gn9lfoN+an6Ee3KAhXd9hYVyiYuGbZWRhWuelYRuoJiDdJyZgnyTmYGEipeAfG5+hHtweYR6dHeFd314hnOIfYZtlIWHZ5+MhmalkIVpppWEcKCYgnqWmoGDjJmAd319hXd+d4V1g3SGc4t0h2+WeYdooIGHY6iIh2KsjoVmqZOEb6KYgnmYm4GCjpuAdIx9hnKOeYZwknWHbZl0iGmieIhkqn+HYa+GhmKvjIVnq5OEcKOZgnqZnIGCkJyAc5l+hnGae4ZunneHa6N2h2epeIdkr36GZLKFhmawjIRsq5ODdaOZgn2anIGDkZuAdqF/hXSifIVxpXqFbql5hmute4VqsX+Fa7KFhG6vjYN0qpSCeqKZgYCZm4GFkZuAe6V/hHqmfYR3qHuEdat7hHOtfYRzr4KDdK6Ig3erjoJ7ppSBf5+YgYSXmoCHkJmAhH+Bf4N/hH+Df4Z/gn+Jf4J/i36BgIx+gYCMfoGBi32BgYl9goGHfoOBhX6EgYR+h3eEfoZ4i36FeJJ+g3qZfoF8nn5/f6F+foKhfn6FnX6Ahph+goaSfoWFjX6IhIp/h26FfYZvkH6EcZp+gXSjfn16qX56gax/eYirfnmOpn98kJ9/gI+Yf4WMkn+KiI5/hGeGfoNpkX6AbJt+fXOjf3h8qH91hquAcpGpgHOZpX92nJ9/fJqZf4OUlH+JjpB/gGWEf39ojX98bpWAeHebgHSDn4FvkKGBbJ2ggWylnoBwp5uAd6OYf3+blX+HkpJ/e2uCgHpuhoF4doqBdICOgm+OkoNqnJWDZqiWgmavl4JqsJeBcqqXgHugloCElpSAdneAgnV7gIJzgoCDb42Dg2qbhoRkqIqEYLKOg2C3kYNltpSBba6WgXikl4CCmJeAcYd+g3CKe4NukXqEapt7hGWnfoVfs4SEXLqJhF29joNiuZOCbLGWgXemmYGCmpmAb5d+g22ZeoRqn3iEZ6h4hWKxe4VduoCFW7+GhF2/jINkupKCbrGXgXmmmoGCm5qAb6N+g26le4NrqniEZ7B4hGO3eoRgvX+EYMCFhGO/jINquZKCc7CYgXymm4GEm5uAdKt/g3OtfINwsHqDbLV5g2m6e4NovX+Dab6Gg2y8jIJytpOBea6YgYGkm4CHmpqAfK5/gXqvfYJ4snuCdbV7gnO4fYJyuoGCc7qHgXa3jYF7sZOBgKmYgIWgmoCJmJqAhH+BeoR/hHqDf4d6goCKeoGAjHqBgI16gIGMeoCBi3qAgYh6gYGGe4KBhHyDgYJ9h3uEeYZ7jHmFfJR5g32beoB/oHp+gqJ6fYWhen2InXt+iZd7gYmQfISHi32Hhod9hHWGeYN2k3mBeJ55fnunenuArXp4h697do2se3aTpnt5lZ58fZWWfIOSj32Ijot+f3CHeX5ylXl7dqF6eHyqe3SFr3twj7B8bpmsfG+hpXxzpJ59eaKWfYCdkX6Hl41+eW+Henhyk3t1eJ17coKlfG2NqH1pm6h9Z6ekfWiwn31sspl+dK+Ufn2nkX6Fno5/c3SFfHJ4jXxvgJR9bIyafmeZnH5jqJx/YbSaf2G8l39mvZV/b7iTfnmukX+Do5B/bn+CfW2Eh35qjIt+ZpiOf2KmkIBdtJGAW7+RgFzFkYBixJF/a72Sf3eykn+Cp5J/ao6AfmmSgX9mmoN/YqWEgF2yh4FZvomBV8eLgVnKjoBgx5CAar+TgHa0lICBqJWAaZx/f2egfn9lp36AYbB/gVy7gYFZxISBV8qIgVrLjIFix5CAbL+UgHi0loCDqJeAbKh/f2qrfX9nsHyAY7h9gGDAf4FdxoKBXcqGgWHKjIFoxZGAcr2VgHyymICFp5iAc69/f3GxfX9utXx/a7t8gGjBfoBmxYKAZ8eGgGvGjIBywJKAeriWgIKvmYCJpZmAfbF/fnyyfn55tn1/drp9f3S+f39zwIJ/dMGHgHe/jYB8upOAgrKXgIeqmoCMoZqAg4CBdYOAhHWCgIZ1goCJdYGAinaAgYt2f4GLdn+BiXd/god4gIKEeYGBgnqCgYF7hH+EdIR/jHWCf5N1gICZdX6CnnZ8hJ92e4aed3uJmXh8ipN4foqNeYGJiHuEiIR8gH2GdH99k3V9fp11eoGmdneFq3Z0iqx3c5CpeHOVo3h2mJp5epiSen+Wi3uFk4d8eXqIdXh7lnV1fqJ2coOrdm+Kr3dsk694apyreWuko3lvqJp6daiSe3ykjHyEn4h9cXqIdnB8lnZugaF3a4mpeGeTrHlkn6p5Y6qlemS0nntpuJZ7cLeQfHmxi32DqYh+an6Gd2mBkndniJx4ZJKieWCeo3pdq6J7XLide17Bl3xjxJJ8bMGOfXe6i36CsYp+ZIaFeGOKjXlhkZR6Xp2Ye1uqmntYt5l8V8OWfVnKkn1fzI99aceNfnW/jH6BtYx/YZGDeWCViHpenY17W6iQfFi0kXxVwJF9VMqQfVfPj35ez45+acmOfnXAj3+Bto9/YpyCemGghXtfp4d7W7GJfFi8i31Vxox9Vs2MflnQjX5hz49+bMmQf3i/kn+DtZOAZ6WBe2apgntkr4R8YLeFfF2/h31bx4l+XM2LfmHOjX5ozJB/csWTf328lX+Hs5WAcauAe3CugXtts4J7armDfGjAhX1mxod9aMmKfmzJjn5zxpJ/e8CVf4O4mICLrpiAfq2Ae32vgHt6soF7d7eCfHW8hHx0wId9dsKLfnnCj35+vpR/hLiYf4qxmoCQqZqAgoCBcIGAg3CBgIVxgICHcYCBiHJ/gYlzfoGIc36Bh3R+goV1f4KCdoCCgHeBgX95gYKDcICCinB/gpBxfYKVcnuDmHJ5hZlzeIeYdHiJlHV5io92e4uJd36KhHiBiYB6e4OFcHqDkHF4g5lxdoSgcnOHpHNxi6V0cJCidHCVnHZymJV3dpmNeHqZhnmAloJ7coOHcXGDlHFvhZ9ybYinc2qMq3Nok6p0Z5umdWijnnZrqJZ4caqNeXioh3p/pIJ7aISHcWiFlXJniKFzZY2odGKUq3Vgnal2X6ikd2Gxm3hmt5N5bbmLenW2hnt/sYJ8YIaHc2CIlXNfjZ90XZSmdVudqHZaqKV3WbSfeFy9l3lhw496asSJe3TAhXx/uoN9W4uGdFqOknRZk5t1WJyhdlamondVsqB4Vb2aeVjGlHpfy457aMuJfHTGh32Av4Z+WJGFdViUj3VXm5d2VaScd1OunXhSupt5U8SXelfLkntezo58ac2LfXXHin2CwIp+W5iEdlqbjHZZoZJ3V6qWeFW0mHlUvpd6VceUe1rMknxizpB8bcyPfXnGjn6Fvo5/Yp6Dd2GhiXdgpo54Xq6ReFy3k3lbv5R6XcaTe2LKknxqy5J9dMiSfn/Ck3+JupN/bqKCd22kh3drqYt4aa+OeWe3kHpnvpF7acOSe27FlHx1xZV9fcGXfoa8l3+PtZeAfaKCd3ykhXh6qIh4eK6LeXezjnp2uZB7eL2TfHy+ln2BvZh9h7mbfo60m3+UrpuAgIGBbICBgmx/gYNsf4GEbX6BhW5+gYVvfYGFcH2BhHF9goJyfYKAc36CfnV/gn12fISCbHyEh2x7hItteoOObXiEkG53hZFvdoaPcHWIjHJ2iYhzd4qDdHmKf3Z8inx3dYiEbHSIjGxzh5JtcoeXbnCImm9ui5twbY6YcW2Sk3Julo10cZiGdXWYgHd6l3x4a4uGbWqLkG1qipluaIufbmeNom9lkaFxZJedcmWelnNoo490bKeHdnKogXh5pn15YI2HbWCNk25gjZ1uX4+jb16TpnBemKRyXqCec1+plnRjsI51abSGd3G1gHh6s3x6WI6HbliPlG9YkZ9wWJSmcFeZp3JXoKRzWKmedFuzlXVguox3aL+FeHK/gHp8vX17UpCHcFKRlXBSlKBxU5imclOeqHNTp6R0VbGedVm6lXZfwY14aMWGeXPFgnp/woB8UJKHcVCUlHFQl59yUZylc1Gjp3RSrKR1VLWedlm+lndgxI95a8eJenbGhnuCwoR9U5SHclOWk3JTmZ1zU5+jdFOnpXVUr6N2V7eed12/mHhlw5N6b8WOe3vDjHyHwIp+XJWGclyXkXNbm5pzW6GfdFuoonVcr6F3X7eeeGW9m3ltwJd7d8GUfIK/kn2Nu5B/apWFc2mXjnNpm5Z0aKCcdWenn3Zorp93a7SfeXG4nXp4u5x7gbuafYq4mX6TtJd/e5WEdHqXjHR5mpN1eJ+YdneknHd4qp54eq+feX+yoHuFtKB8jLOgfpOwn3+arZ2AfoGAZn6BgGd+gYFnfoGBaH2BgWl9gYFqfIGBbHyBgG18gX9ufIF9cHyBfHF9gXtzeIaBZ3iGg2d3hYRod4SFaHaEhml0hIZrc4WFbHOGgm1ziH9vdIl8cXWJeXJ3iXd0b4yCZ2+MhmdviolobomMaW2JjWpsiY1ra4uLbGqOh25rkYJvbZR9cXCVeXN0lXZ1ZJKDZ2SRimhlj49oZY2TaWSNlGpjjpNsY5GQbWSWim9mm4RwaZ9+cm6ieXRzonZ2WpWFaFqUjmlbkpVpXJGZalyQm2tckpltXZeUbl+djW9ipIVxZ6p+c26teXV1rnZ3UJeGaVGWkWpTlJpqVJOga1aToWxXlp5uWZuYb1yjkHFhq4dyaLF/dHC1eXZ5tnd4SpaHakuWlGtNlZ9rT5SlbFGVp21UmaRvV5+dcFunk3Jir4pzarWCdXS5fHd+unp5SJSIa0mUlmxLlKJsTZSpbVCWq25Tm6hwV6GhcVypmHNksI91braHd3m5gniEun96TJGIbE2Rl21OkqRtUJOsblOWrm9Wm6xxWqKmcmGpnnRpr5V2dLSOeH+2iXqKt4Z8Vo2IbVaOl25Xj6NuWZGrb1uVr3Femq5yYqCpdGmno3VyrJx3fLCWeYaxkXuRso59ZIqHbmWLlW9ljaFvZo+pcGeTrXJqmK5zbp6sdXWjp3d8p6N5hqqee4+rmn2Yq5Z/doeHcHaIk3B2ip5xdo2mcneRq3N5lq51fZuudoKfrHiJoql6kaSmfJilon6gpJ6AfYGAXn2Bf199gX5gfIF9YXyBfGJ8gXxje4F7ZXuBe2d7gXpoe4F5anuBeWx7gXludId/X3SHfl90hnxgdIV7YXSEemJzhHhkcoR3ZXGEdmdxhXRpcYZya3KGcW1zhnBvao+AYGuPf2BrjX5ha4p9YWuIfGNqh3tkaod5ZmmIdmdpi3Npao1wa2yObm1uj25vX5eBYGCWgmBhk4NhYo+DYmOMgmNjioBlY4p9ZmOMeWhlkHVqZ5RxbGqXbm5umG1wVJ2CYVWbhmFXl4liWpKKY1uNimRdi4dlXouDZ2CPfmljlHhrZ5lybWydbm9xoG1xS5+EYk2ci2JPmJBjU5KTY1aNlGVZi5FmXIyLaF+QhGpklnxsaZx1bnChcHB3pW5zRZ2GY0eakGNKlphjTpCdZFKMnmVWiptnWouUaV+Qi2tmloJtbZ16cHajdXJ+p3J0Q5iHZEWWlWRIkZ9kTI2mZVGJqGdWiKRoW4qdamKPlGxplYpvcpyBcXyhe3SGpXh3R5GIZUiPmGVLi6VmT4itZ1SGr2hZha1qX4imbGeMnW5vkpNxeZmKc4OehHaOoYB5UIiJZlGHmmZUhadnV4OxaFuCtGlhg7NrZ4atbm6KpXB3j5xzgZWUdoyZjniWnIl7XoGJZ1+Ammdhf6hoZH+yaWd/t2tsgLdtcoOzcHmHrXKCjKZ1i5GfeJWUmHuel5N+cHyJaXF8mWlye6dqdHyxa3Z9t216f7lvf4K3coaFs3SOia53lo2oep6Qo32mkp2AfIF/UnyBfVN8gXpUfIF4VXyBd1d7gHZZe4B1W3qAdF16gHRfeoB0YnqAdWR6gHZmcoh9U3KHeFRzhnNUc4VvVnOEa1dygmhZcYJnW3CBZl1vgWVfb4JlYm+CZmRvgmhmZ5J9VGiQd1RpjnFVaotsVmqHZ1hqhGRZaoJiW2mCYV1ogmBgaINfYmmFYGRqhWJnXJt9VV2ZeFVflXNWYZBuV2OKalhkhWdaZIJkXGWBYl5lgmBgZoRfY2iGX2VqiGFoUqJ/VVOffFZWmXlWWpJ2V12Kclhfg29aYX9rXGN+Z19lgGRhaINhZGuHYGZviWFpSaWAVkuhgVZPmoFXU5GAWFiHfllcf3pbYHt1XWR6b2BnfGpibIFlZXGFY2h3iWNrQ6KDV0Weh1dKlotYT4yMWVWCi1paeodcYHaBXmV2eWFreHJkcX1sZ3iCaGt/h2duQZuFWEOXjlhIj5VYToWZWlR8mFtbdZVdYXGOYGhxhWNwdHxmeHl0aoB+b22Ig21xRJGHWEaNk1lLhp1aUH2jW1d1pF1eb6FfZWyaYm1tkWV2cIdpf3V+bYh6eHGRf3V0TIWIWk6Cl1pSfKNbV3WrXF1vrl9kaqthbGmlZHRpnGh9bZJsh3GKcJF2g3Sae394WXuJW1t4mVxedKddYm+wX2hrtGFuZ7NkdmeuZ35opmuHa55wkG+VdJl0j3iieIl8aXOJXWtyml5tb6hfcGuyYXVpt2R7Z7hngWe1a4lor2+Ra6hzmm+heKJymnyqdpSAe4F+QHyBekB8gXZBfIFzQ3yAcEV7gG5Ie4BtSnqAbU16f21QeX9uU3l/cFV5f3JYcYh7QHKHcUFyhmhCc4VgQ3ODWkVzgVVIcn9TSnF+Uk1wfVNQb3xVU258WVVufF1YZ5J5QWeRbEJpjmFDaopXRGuFT0ZsgUpIa3xHS2t6Rk1qeEhQaXdKU2h3TlZod1RYXJ15Ql6abEJglV9DY45VRGWGTkZnfkhIaHhFS2hzRE5ocUVRaHBHVGhwS1dpcVFaU6V6Q1WhbkNYmmREXI9bRWCEVEdkeU5JZnBLTGhrSU9paEhSa2dJVWxoTFlvaVFcS6h8Q02jc0RSmWxEV41lRV1/X0dicllKZmhVTWlhUVBtXk5UcF5NWHNgT1t3YlNfRaV+REifekRNlHZFVIZyRlt3bUhhaWdLZ19hTmxYXFJxVldWdlZUW3tYU1+BW1ZjQ5yBREaWgUVMi4FFUn1/R1pufEliYHZMaVZvUHBQaFV2TmFafU9cXoRRWmOKVVtoRY+DRUiJiEVNf4tHVHKMSFxkiktkWIRPbE99U3RKdFh8SGxehElmY4xMY2mUUGJuTIGFRk98jUdTc5RIWmiXSmFclU5pUpFSckqJV3pGgVyDRXhijEdxaJRKbW6cTmt0V3SGSFlwkUldaZlLY2CeTWpWn1FxTptVeUmUW4JGjGGLRYRnlEd9bpxKeHSkTnV6ZGyHS2Zok0xpY51OblyjUXRVpVV7T6Nag0ueX4tJlmaTSY9snEuIc6ROgnqrUX+AgICAg4CAf4OAgH+DgH+AhIB/gYWAf4SFgH+GhYB/iIWBgIiEgoCHg4KAhoKDgIWBgX2AgoF9gIKBfYCDgXyCg4B6hoSAeYyFf3uShX99lIWAf5OEg3+Rg4V/joKHf4yAg3R/gIJ1gYGBeIKBgXeCgoB0h4R+dI+EfXiXhX19m4V+gZqFgoCXg4Z+lIKJfZGAhGt/gINsf4GBcoCBgHSAgn9yg4R9c4uFeniUhnp/moZ7hJ2Ff4Obg4R/mIKIfJSAg2Z+gYJne4KBbHqDgHJ9hH5zgIZ7dIaGeHqPh3aDl4Z3iZyFe4edg4GBm4KGfJiAgWZ9goBneIN/anWEf3B3hn53fYl6eYaJdICNiHKJlIdyjZqFd4udhH2DnYKEfZqBf2p9hH9qd4V+bHOGfnJzh356e4t3gIiLb4mMiWyQkYdukpiFc46dhHuGnoKDf52BfXZ9hnx2eYd7eHWIe3x0i3yDe41zi4iNapOKiWiXkIdrlpeFcpCdg3qIoIKCgZ6BeYN/iHeDe4h1hHiJdIl2i3ORe45sl4OMZ5qIiWebkIdsmJiFdJKeg3yKoIKCg5+Bdo1/iHSNfYhyjnuJb5F6imyWe4ppm4CJaZ6IiGudkYZxmZiEd5Oeg36Mn4GDhp6Ad5V/iHWVfohzln2IcJl9iG6cf4htnoSHbp+LhnKekoV2mZmDe5OdgoCNnoGEh5yAeZl/h3mafod3m36HdZx/h3SegoZ0n4eGdZ6NhXick4R7mJmDf5KcgoOMnIGGh5qAgn6BhYJ+goWCfoSFgn6GhIF/iISBf4qDgYCLg4GAi4KBgImCgoCIgYOAh4CEgIWAhXSChIV1h4SEdYyEg3aSg4F4l4OAe5yDf36eg3+BnIKBgpiChIKUgYeBkICJgI2Ah2iDg4ZoioOEapGDgm2Yg39yn4N8eKSDe3+ng3uFpYN+h6GCgoWbgYeDloGLgJKAh16DgoVfiIKDY46DgGiVhHxwm4R4eqGEdoOlhHaLpoN5jaOCfoufgYWGmoGKgZaAhVqBg4Ncg4OBYYaEfWiKhXlzkYV1f5eGcYqdhXGSoYR0lKKDeZCggoGJnYGIgpqAgV1/hIBffYV+ZXyGem5/hnZ6hYdxh46HbJKVhmuZm4Vum5+EdJWggn2Mn4GFhJyAfWd9hnxqeIZ6b3WHd3l2iHKFfYhskYeIZ5uQh2Wgl4ZpoJyEcZmggnqPoYGDhp+AeHd8h3d5dod1f3KIcodyiW6TeYlonYSJYqSNiGGmlIZmo5uEb5ugg3mSooGCiKCAdIl9iHKKd4hwjnSJbZZzimmfeYlkp4KJYKuLiGKqk4ZopZuEcZ2gg3qUooGDi6GAcpd+iHGYeolum3eJaqF3iWene4lkrIKIY66Kh2esk4VtppuEdZ6ggn2VooGEjKCAdKB/iHOhfIhwpHuIbad7iGurfodproSHa66Lhm6rk4R0pZqDep6fgoGVoYGGjZ+AeaR/h3ilfod2p32GdKl+hnKrgYZyrIeFc6uNhHeolIN7opqCf5uegYSUn4GIjZ2AhH6BgYR+hIGDfoeBg3+KgIJ/jICBgI1/gYCNf4GBjH6CgYp+g4GIfoOBhn6EgIR+iHWEgId2jYCGd5WAhHmcgIJ7oX+Af6R/f4Kjf3+Fn3+BhZp/hIWUf4eDj3+Kgox+iGqGf4drkn+Ebp6AgXKngH15roB6gLCAeYivf3qNqn99jqJ/goybf4eIln+MhZF/hWGGf4Rjk4CBaJ6AfHCngXh7rYF0hq+BcpGugHOXqoB3mKSAfpSef4WOmX+LiJV/gV6FgX9ijoF8aZaCeHSdgnOCooJukKWCa5ymgmyipYFxoqKAeJyfgIGTnH+Ji5h/fGSCgntphoN3cYqDc36OhG2Nk4RonJiEZaebg2WsnoJqqp+BcqOfgHyYnoCGjpt/d3J/hHV2foRyf36FbouBhWiahoZip4yFXrGThF+0mINksJyCbqefgXmboICEkJ6AcoN+hXCHeYZtj3eGaJp5hmOnfoZdsoaGWriOhVy5lYRis5uDbKmggXieoYCDkqCAbpV9hmyYeIZpnnaHZad2h2Cxe4dcuYOGWr2LhV27lIRktZuDbquggnmfooGDlKGAbqN+hm2meodpqneHZbF4h2G4fIdfvYOGX76LhWK7k4RqtJuDc6uggn2gooGFlaGAc6x+hnGufIZusXqGarZ7hmi6foZmvYSFaLyMhGy5lINyspuCeqmggYGfoYGHlaCAerB/hXixfYV2s3yFc7Z+hHG4gYRxuYaEcriNg3a0lIJ7rZqCgKWfgYWcoICKlJ+AhH+Ce4R/hXuEf4h7g3+Le4KAjXuBgI57gYGNeoGBi3uBgYl7goGGe4OBhHyEgYN9iHqFeod6j3uFe5h7g32fe4F/pHt/gqZ7foake36In3uAiJh8g4iSfIeGjH2KhIl9hnKHeoRzlnqCdaN7fnqse3uAsnt4iLR7d4+wfHiTqXx7lKF8gJKZfYaOkn2Mio5+gGuIe39tmHt8c6V7d3uvfHOFtHxvkbV8bpuxfXChqn10oqJ9e56bfYOYlX6LkZF+emqHfHhtlHx1dZ99cIGnfWuPq35nnax+ZqmpfmiwpH5tr59+dqmbfn+gl36JlpR+dHCEfnJ1jX5vfpR/aoyaf2WcnYBgq56AXreef2C8nX9mupx/cLGafnummX6Gmpd/bn2Cf2yChYBpjIiAZJqMgV+qj4FauJKBWMGVgVrEl4BhwJmAa7abf3ipm3+EnZp/ao6AgWiTf4FknH+CYKiBglq2hYJWwoqCVMmPglfJlIFfw5iAaricgHesnYCDn51/aJ9+gmajfIJjq3uDXrV8g1m/f4NVyIWDVcyMglnKkoJhw5iBbLmdgHmsn4CEoJ+Aaq1+gmmwfIJltXqDYb17g13EfoNayoSDW8yLgl/JkoJowpmBcreegX2soICGoKCAcbV/gm+3fIJsu3uCacB8gmbFf4JkyISCZsmLgmrFk4FxvpmBerSegYKqoICJn6CAe7d/gXm5fYF3u32BdL9+gXLCgYFxw4aBcsKNgXa+lIF7uJqBgq+egIiloICNnJ+AhICCdoOAhXaDgIh2goCKdoGAjHaAgYx2gIGMdoCCineAgod4gYKEeYKBgnqEgYF7hn6FdYV+jnWDf5d2gYCedn+ConZ9haN3fIigd3yKm3h+ipR4gYqOeoWIiHqIh4R8gXqHdYB7lnV9faJ2eoCrdneGsXd0jLF3c5KteHWXpXh4mZx5fZeUeoSUjXuKkIh8eXaJdXh4mXZ1fKd2cYOwd26MtXhrl7R4aqGveWynp3lxqZ56eKaWe4Ghj3yJmot9cXWId3B5l3dtgKR4aYqseGWXr3lipK56YbCpemO4ontpuZt7crSVfH2skHyHoo19aXqGeGh/knlliJx5YZWiel2kpHtas6N7Wb+ffFzFm3xjxZd8bb6UfXm0kn2FqJB+ZIWEemKKjHpflJJ7W6KWfFexmHxTwJh9U8qXfVbPln1ezJV9acSUfXe4lH6DrJN+YJOCe1+YhXxcool8WK+LfVO9jX5QyY9+UNGRflTUkn5cz5R+aMaWfna6l3+DrZd/YaKAfF+ngX1cr4J9WLqEflTFh35Rz4p/UdSNf1bUkX9fz5V/a8WYf3i6mn+FrZp/Zq6AfWSyf31huH9+XcGBflrJg39Y0Id/WdSMf17SkX9nzJZ/csOaf323nH+IrJyAcLZ/fW64f31rvX9+Z8OAfmTJgn9jzod/Zc+Mf2rNkn9xx5h/er6cgIS0noCMqZ6AfLd/fXu5f314vX99dcGAfnPFg35yyId+c8iNf3fFk399v5l/hLedgIqun4CQpJ6AgoCBcIKAhHCBgIZxgYCIcYCBinJ/gYpyf4GJc3+Ch3N/goV0gIKCdoGCgHeCgX94goGEcIGBjHCAgZNxfoKZcXyEnHJ6hp1yeYiac3mKlXR7i491fouId4GKg3iFiYB5e4GHcHqBk3B4gp5xdoWmcnOJqnJxjqpzcJSmdHGYn3V0m5Z2eZqOd3+Yh3mFlIJ6coCIcHCBl3FuhKRxa4mtcmiQsHNmma90ZqKpdWipoXZtrJh3dKuPeHyniXqFoYR7aICIcWaDmHJkiKRzYo+sdF+ar3Vdpax1XbGmdl+5nndmvJV4b7uOeXm1iXqErYZ8X4SHc16IlXNcjqB0WZindValqHZVsqV3Vb6geFnHmXhgyZJ5asaNene+inuDtYh8WYuGdFiQkXVWmJp2U6Ofd1CxoHhPvp54T8qZeVTQlHpc0ZB6aMyOe3XEjHyDuYt9VpWEdlWajHZTopJ3Ua6WeE67mHlMx5d6TdGVelLWkntb1ZF7aM+QfHbFkH2DupB+WaCDd1ikiHdVrIx4UrePeVDCkXpOzJJ6UNSSe1bXknxf1JJ8a82TfXnElH6GuZR/YamCeF+thXhds4h5WryKeVfFjHpWzo57WNOQfF7Uknxn0ZV9csqXfn/AmH6Ktph/ba+BeGyyg3hpt4V5Zr6HemTFinpjy417Zc6QfGvOlH1yy5d9fMSafoa7nH+PsZuAfbCBeHyygnl5toR5dryGenTBiXt0xYx7dceRfHnGln1/wpp+h7ydf460n3+Uq56AgIGBa4CBg2uAgYRrf4GGbH6Bhm1+gYZufYGGbn2ChG9+goJxfoKAcn+CfnSBgX11fYSDa32DiWt7g45seoSSbHiFlG13hpRudoiSb3aKjnB4i4hyeouCc32LfnWAint2dYeFa3SHj2tzh5dscYidbW+KoG5tjqBvbJKccG2XlXFwmo5ydJuGdHqagHaAl3x3aomHa2mJk2xoip5tZo2lbWSRp25il6ZwYp+hcWSmmXJpqo9zb6yHdXeqgXd/pn14XouIbF6Mlm1djqFuW5KoblqZqnBZoadxWqugcl20mHNjuY50a7uGdnW4gXh/s355VY2IblWPlm5Uk6FvU5mncFKhqXFRrKVyU7eec1fAlXRexo12aMaGd3TDgnmAvYB6T5GHb06UlG9OmZ9wTaClcUyqpnJMtaJzTsCbdVPJlHZczY13Z82HeHTIhHqBwYN7TZaGcEyZknFMn5txS6ehckqxonRKvJ91TcaadlPOlHdc0Y54aM+LenbKiXuEwoh8UZuFcVCfj3JPpZdyTq2cc023nXROwZx2UcmZd1fOlXhh0JJ5bc2Qe3vHjnyIwI59W6CEclqjjHNZqZNzV7CXdFa5mXVWwZl2WsiYeGDMl3lpzJV6dcmVfIHDlH2Nu5N+aqODc2mlinNnqo90ZbGTdWS4lnZkv5d3Z8SYeW3HmXp1xpl7f8KafYm8mn6TtZl/fKODdHuliHR5qYx1d6+Qdna1k3d2upZ4eL6ZeXy/m3uDvp18irqffZK0n3+Zrp6Af4GAZH6BgWV+gYJlfoGCZn2Bgmd9gYJofIGBaXyBgGp8gn5sfYJ8bn6Ce3B+gXpxeIaCZXiFhWV3hYdmdoWJZnWFimd0holpc4eHanOIg2t0in9tdop6b3iKd3B7inVybouDZW6LiWVtio5mbIqRZ2uLkmhqjJFpaZCOamqTiWxsloJucJh8b3SYd3F5l3RzYpCFZmKQjWZij5RmYY+YZ2CQmmlglJhqYJmTa2KfjG1lpIRua6d9cHGnd3J5pnR0VpSGZlaTkWdXk5lnV5OeaFeWn2pXm5xrWKKWbFuqjm5hsIVwaLR9cXG1eHN6s3V1TJaHZ02Wk2hNlp1oTpijaU+bo2tQoaBsUqqYbVeyj29euoVxZ75+c3K+eXV9vHd3RpeHaUaXlWlHmKBqSJuma0qgpmxMp6JtT7Cab1W5kXBdv4hyaMOBdHTDfHaBwHp4RJeIakWYlmpGmqFrR56nbEikqG1Lq6RvT7SdcFW8lHJfwox0a8SGdnjEgniFwYB6SZaHa0mYlWtKm6BsS5+mbUymqG5OraVwU7WfcVq8mHNkwZF1cMKMd33BiXmKvYd7VJaHbFSXk2xUm51tVKCkblWmpnBYraVxXLShc2O6nHVtvZd3eb2UeYW8kXuRuI99ZZWGbWWWkW1kmppuZJ+gb2SlpHFmq6RyarGjdHG1oHZ5t514g7ebeo61mXyYsZZ+eZOFbniVjm93mJdvdp2dcXaioXJ4p6N0e6ykdoCvpHiHsKN6j6+ifJetoH6fqp2AfYGAW32Bf1x9gX9cfIF+XXyBfV98gX1ge4F8YnuBe2N7gXple4F4Z3yBeGl8gXhrdIeAXHSHf1x0hn9ddIV+XnOFfV9yhXthcYV5YnGGdmRxh3NmcohwaHSIbmp2iG5saY+AXWmOgV1pjYJeaYuCXmmKgWBoin9haIt7Y2iOd2RpkHNma5JvaW+TbGtzk2ttXJaCXV2VhV1dk4deXpCIX16Ph2Bfj4RiX5GAY2GVemVjmXRnZ51vaW2fa2xyn2puUJuDXlGaiV5Sl41fVJSPYFWSjmFXkotiWZaFZFybfmZgoXdoZqZwa22pbG11qWtvRp2FX0ebjV9JmJRgTJWXYU6Ul2JRlZNjVJmMZVmfg2dfpnpqZ6xzbHCvbm96sGxxP5yGYEGakmBDmJthRpWfYkqUn2NNlptlUpuTZ1ihiWlgqH9raq53bnWycnCAs3BzPpiHYT+XlWFClaBiRZOmY0mTp2RNlqJmU5uaaFqikGpjqIZtbq5+cHqxeXOHsnd1Q5KIYkSSl2JGkaNjSZCqZE2SrGZRlahoV5qhal+gmGxppo9vdauHcoGtgnWOrn94ToyIY0+MmGRRjKRkU42sZlaPr2dak6xqYJinbGien29yopdyfqaRdYqojHiVqIh7X4eIZWCHl2VhiKNmYoqrZ2SNr2loka5sbpWrbnWapnF+nqB0iaGad5OilnqdopJ9dIOHZ3SElWd0haBodYepanaKrmt5jq9ufpKucYSWq3SMmah3lJukep2cn32lnJuAfIF/TnyBfU58gXtPfIF5UXuBd1J7gXZUe4F1VnqBdFh6gXRbeoFzXXqBc196gXRicYh+T3KHeU9yhnRQcoVwUXGEbVNxg2pUcINoVm+DZVlvhGRbb4RjXXCEY2ByhGViZZF9T2aQeFBnjnNRZ4tuUmeJalNnh2dVZ4ZjV2eGYVlniF5baIldXmqKXGFtil5jWZt+UFqZelFblXZRXZByUl6MblNfiGpVYIdmV2GIYlpji15cZY5cX2mQW2JtkV1kTaF/UU6eflFRmXxSVJJ5U1aMdlRZiHJWW4dsWF6IZ1phjGFdZpBdYGuTXGNxlV1mQ6OBUkWfhFJImYVTTJGEVFCKgVVUhnxXWIV2WV2Hblxii2dfaZBhYnCVX2V4mF9oPKCEUz6cilNClY5TR46QVEyGjlZSgolYV4GBW16Ed15liW9hbY9oZHeTZGiAl2NrO5mGUz2VkFRBj5hURoebVkyBmldSfpVaWX2NXWGAgmBphXhjc4twZ36Qa2uJlGpvP46HVUGLlVVFhp9WSoCkV097pVlWeaBcXXqYX2Z9jWJwgYNme4d7a4aLdW+Rj3NzSoOIVkuBl1ZPfaNYU3mqWVh2rFtedaleZnahYm95mGZ5fo9qhIKHb4+HgXOZin13WnqIWFt5mFlddqVaYXStXGVysF5rcq9hcnSpZXp3ommEe5pujn+Sc5iCjHeihYh8bnSIWm5zmFtwcqVccnGuX3ZwsmF6cbNlgHOvaYh2qm2QeaRymXyed6J/mHyqgpOAe4F+OXyBejp8gXY7fIFzPHuAcD57gG5Be4BtRHqAbEd6gGxKeYBtTXmAbk95gG9ScYh7OnGHcTpxhmg7coVgPXKDWT9xgVVBcIBSRHB/UEdvf1BKbn9STW5+VFBufllSZZJ5O2WRbTtnjmE8aIpXPWmGTz9pgklBaH9FRGh9REdofERKaHxFTWh8SVBpfE5TWZ15PFqabDxclWA9X45WPmGHTkBigEhCY3tERWR4QUhkeEFLZnhCTmd5RVJqeUtVTaR6PE+gbz1TmGU9V45cP1qEVUBde05DYHVJRWJxRkllcUNMaHJDUGtzRVRvdUtXRKV8PUegdT1Ll24+UItnP1V+YUFadFpDX21UR2NpTkpnaUpObGtIUnJtSVd3b01bPqF/PkGbfT5GkHk/TIN1QFJ2cEJZa2lFX2RhSGVhWU1rYVNRcmNPVnpmTluBaVFfPJaCPj+RhD9EhoVAS3mDQVJsf0RZYnhHYVtvS2hZZlBxWV5VeVxYWoJgVWCKY1dlQIiEP0ODi0BHeY9BTm6QQ1VjjUZdWoZKZVR9Tm5Sc1R3U2pagFZjYIpaX2aTXl9rSXmFQUt1j0JQbZdDVWOaRlxamElkU5JNbE+KU3VOgFl/T3dfiVNvZpNWa2ycWmlyV2yHRFlpkkVcY5tGYVygSWdVoE1uUJxSdk2VWH9NjF6IToNlklJ8bJtVd3OkWXR5aGSHR2pilEhsXZ5KcFikTXVUplJ7UKNXgk+eXYpPl2STUY9rnFSIcqRXg3msW3+AgICAg4CAgIOAgH+DgH+AhIB/gYWAf4SFgH+GhYB/h4WBf4eFgoCHhIKAhoKDgIWBgX2AgoF9gIKBfYGDgXyCg4B6hoSAeYyFf3uShX99lIWAfpOFg36RhIV+j4KHfo2Bg3R/gIJ1gYCBeIKAgXeDgYB0iIN+dZCEfXiXhX18m4V+f5uFgn6YhIV9lYKJfJKBhGp/gINsf4CBcYCAgHSAgX9yhIN9c4uFe3eVhnp9nIZ7gZ6Ff4CdhIN8mYKIepaBg2V+gIJme4GBbHqCgHJ8hH5zgIV7c4eGeHmQh3eAmYZ3hZ6Fe4OfhIB9nYKGeZmBgWR9gYBleIJ/aXWDf3B2hX53foh6eIeIdX6Oh3KFlodziZ2Fd4aghH1/n4KEepyBf2h9g39od4N+a3OFfnFzhn55e4p3f4iKcIWOiG6LlIdvjZuFdImghHuCoYKCfJ6BfXN9hX10eIZ8dnWHfHp0iXyBfIx0iIiMbI6MiWqRk4dtkJuFc4ughHuEooKCf5+BeYB+h3iAe4d2gniIdYZ3inSOfIxuk4WLaZWLiGqVk4Zuk5uFdY2gg3yHooKCgZ+Bd4p/h3WKfohzi3yIcI57iW6Tfolrl4SIa5iMh22XlIVylJuEeI+gg36JoYGDhJ6Ad5GAh3WSf4dzk36HcZV/h2+XgodvmYeHcJqOhnOYlYR3lZuDfJCegoGKn4GEhZ2AeZWAhniWgIZ3l4CGdZiChnSahYZ1moqFdpqQhHmXloN8lJqCf4+dgYOKnYGGhpqAgn6BhYJ+goSCfoSEgn6GhIF/iISBf4qDgX+Lg4GAioKCgImCgoCIgYOAh4GEgIaAhXODg4V0iIOEdY2Dg3aTg4F4mIOAe5yDf36dg4CAnIKCgZmChICVgYeAkYGJf46Ah2aDgoZni4KEaZKCgm2Zg39yoIN8eKWDe36og3yDpoN/hKKCg4KdgoeAmIGLfpSAh1uDgoZdiYKDYY+CgGeVg3xvnIR5eaOEdoKnhHeIqIN6iaaDf4aigoWBnYGKfZmAhVaBgoRZg4OBXoaDfWeLhHlxkYV1fZmFcoeghXGOpIR0j6aDeoqkgoGDoYGIfpyAgll+hIBcfIR+YnyFemx/hnZ4hoZxhI+GbY6YhmyUn4VvlKODdY6lgn2Go4GFf5+AfWN9hXxmd4Z6bHSGd3V2h3KCfodtjYmHaJaTh2eam4ZqmKGEcpKlgnuJpYGDgaKAeHN8hnd1dYd1enKIcoNziG6OeohpmIaIZJ6Qh2OfmYZonKCEcZWlg3qMpoGChKOAdIR9iHOGd4hxinSIbpF0iWqae4lloYWIYqSPh2SjmIZqnp+Ecpekg3uOpoGDhqOAc5N+iHGUe4hul3iJa5x5iWiifYhmpoWIZaePh2ilmIVvn5+Edpikgn6QpYGEiaKAdJx/iHOdfYhwn3yIbqJ9iGumgYdrqIiHbKiQhW+lmIR1n56De5iigoGRo4GGiqCAeKF/hnehf4Z1o3+Gc6WBhnKmhYZyp4uFdKaRhHeimIN7nZ2CgJeggYSQoYGHip6AhH6CgYR+hYGDfoiBg3+KgIJ/jICBgI1/gYCNf4GAjH+CgYp/g4CIf4SAhn+FgIV/iHSEgIh1jYCGdpaAhHidf4J7on+Af6V/gIKjf4CEn3+ChJp/hYOVf4iCkX+LgY1/iGeHf4dpk3+FbJ9/gXGof354r397gLF/eoewf3uKq39/i6R/g4idf4mFmH+NgpN/hl2Hf4Rgk4CBZp+AfW+ogHh6roB0hrGBc4+wgHSUrYB5k6eAf46if4aInX+Mg5h/glqFgIBejoF9ZpaBeHKdgnKBo4JujqeCbJmpgm2dqYFynKeAeZWkgIKMoH+KhZx/fWCCgntlhYJ4bomDc3uOhG2Lk4RomZmEZaKfg2amo4JroqWBc5qlgH2Po4CHhp9/eG1/hHZyfYRze32FboiAhWiXhoVio46FX6uXhGCsnoNmp6OCb56lgXqSpYCEiaJ/cn99hnGDeIZti3aGaZd4hmOjf4ZerYiGW7KShV2xm4RkqqKCbqCmgXmVp4CDi6SAb5J9h22VeIdqm3WHZaR3h2GtfYddtIaGW7aQhV6zmYRmrKGDcKKmgnqYp4GEjqWAbqF+h22jeodpp3iHZq15h2Kzfodgt4aGYLeQhWS0mYRrrKGDdKOlgn2Zp4GFkKSAcqp/hnCsfIZtrnuGarJ9hmi1gYZnt4iFaLaRhG2ymYNzq6CCeqKkgYGZpYGHkKOAeK1/hXeufoV1sH6FcrKAhXG0hIVxtIuEcrKSg3aumYJ7p5+CgKCigYWXo4CKkKGAhX+Ce4R/hXuEf4l7g3+Me4KAjnuBgI56gYGNeoGBi3qCgYh7g4GGfISBhHyFgIN9iXiFeoh5kHqGepl6hHyheoF/pXp/g6d7f4Wke4CHnnuCh5h8hYaSfIiEjX2Mg4p9h2+IeoVxl3qCdKR6f3muenuAtHt5iLV7eI6xe3mSqnx9kaJ8g46afYmKlH2OhpB9gWeIen9qmXt8caZ7eHqwfHOFtnxwkbZ8b5qyfHGfrHx3nqV9fpiefYaRmH2NipR+e2WHfHlqlHx1c6B9cICofWuPrH5nna1+ZqirfmmsqH5vqaR9eKGgfYGXnH6Ljph+dWyEfnNxjH5vfJN/aouZf2ScnX9gqp9/XrShf2G2on9osqF+cqigfn2cn36HkZx+b3qBgG1/g4BpioaBZJmKgV6pjoFatpOBWL6YgVu+nIBit6B/bayhf3mfoX+Fk59/a4x/gWmRfYJlm32CYKh/g1q1hINWv4uCVMSSgljCmYFgup+AbK6jgHihpH+ElqJ/aJ5+g2aieoNjqnmDXrR7g1m+gINWxYeDVceQglrDmIJiu5+Bbq+kgHqjpYCFl6SAaq1+g2iwe4NltXmEYbx7hF3Df4Rbx4eDXMeQg2DCmIJpup+Bc6+kgX2jpoCHmKSAcLZ/g264fINru3uDaMB9g2XDgYNkxYiDZsSQgmq/mIJyt5+Beq2kgYKipYCJmKOAebh/gni5foJ1u36Ccr6AgnHAhIJwwIqCcr6RgXa5mYF7sp+BgamjgIegpICMl6KAhICCdYSAhXWDgIh1goCLdYGAjXaBgY12gIGMdoGBiXeBgod3goGEeYOBgnqEgYF7h32FdYZ9j3WEfpl1gYCgdX+CpHZ+haR2fYihd36Jm3eAipR4hImNeYeHiHqLhYV7gneIdYF5l3V+e6R1e4CudneGs3Z1jbJ3dZOtd3eXpnh7l515gZSVeoeQjnuNjIp8enOJdXl1mnV2e6h2coOyd26OtndrmbV4a6KweG6nqHlzpp96e6GYe4SaknyNk458cnKIdnB2mHdtfqR3aIqseGSZr3lhp655YbGqemW2pHpstJ57da2Ze4CjlXyKmZF9a3iGeGl9kXllh5p5YZagelymo3tZtaJ7Wb+ge1zDnntkv5t8b7aZfHyql32HnpV9ZYSDemOKiXtflY57W6SSfFa0lXxSwpd9UsqYfVbLmX1fxpp9a7uafXitmn6FoZl+YZSBfF+ag3xcpIV9V7KHfVLAin5Py45+T9GSflTQln5dyZp+ar2dfnivnn6Eop1/YaV/fV+qf35csn9+V72Bf1PIhH9Q0Il/UdOPf1bRlX9gyJt/bL2ff3mwoH+Fo59/ZrJ/fmS2fX5hvH1/XMR+f1nMgn9X0Yh/WNKPf17Oln9nxpx/crugf36von+Io6F/b7p/fm29fX5qwn1/Zsd+f2PMgn9iz4h/ZM6Pf2nKln9xwp1/erehf4Sso4CMoaKAe7x/fnm+fn52wX5+c8SAfnHHhH9xyIp/cseQf3bCl398u55/g7KigIqoo4CQnqKAg4CCcIKAhHCCgIdwgYCJcICBinGAgYpxf4GJcoCCh3OAgoR0gYKCdYKBgHeDgX95g4CFb4KAjXCAgZVwfoKbcXyEnnF7h55yeombc3uLlXR+i451gYqIdoWJg3iIh4B5fH+Hb3t/lXB5gqBwdoWpcXOKrXJxkKxycZanc3OZn3R3mpZ2fZmOd4SVh3mKkYN6cn2JcHF/mXBug6Zxa4qvcmiSsnNmnLBzZ6WqdGqqoXVwq5h3eKiQeIGiinmKm4Z7aH2IcWeBmHJkh6VyYZGsc16dr3Rcqqx1XLWmdmC7nndou5d4craQeX2ujHqIpYl7YIKHc16GlHNcj590WJuldVWqpnZTuKR3VMOfd1nJmXhhyJR5bcGQenq2jnuGq4x8WouFdFiQj3VWmpZ2Uqiad0+3m3dNxJp4Ts6YeVPSlXlcz5N6aceSe3e7kXyFr5B9V5iDdladiXZTp413T7SQeEzCknlKzpJ6TNWTelHXk3tb0pR7acmVfHe8lX2FsJV+WqWBd1iqhHhVs4d4Ub6JeU7Ji3pN0417TtiQe1XXk3xf0pZ8bMiYfXq8mX6Hr5l+YbGAeF+0gXlcu4N5WcSFelbNh3pV1It7V9aPfF3Vk3xnzph9csWbfn+5nX6KrZx/bbeAeWu6gHlowIF6ZcaDemPMhnti0Yp7ZNKPfGrPlX1yyZp9fL+efoa1n3+Pqp+AfLmAeXq7gHl4v4F6dcODenPHhntyyot8dMqRfHjGl31+wJx+hrigf42voX+UpaCAgYGBaoGBg2qAgYVrf4GHa3+Bh2x+gYdtfoGGbX6ChG9/goFwgIJ/coGCfXSCgXx1foOEan2Dimp8g5BreoSUa3mFl2x4h5Ztd4mTbniLjXB6jIdxfYuBc4GKfXWEiXp2doWGanWFkWtzhpprcYigbG+Mo21tkKJubZWdb2+ZlXBzm41yeJuFdH+Yf3WFlXx3aoaHa2mHlWtoiaBsZY6nbWOUqm5inKdvY6OhcGaqmHFrrI9zc6yHdXyogXaFon54X4iIbF6KlmxcjqJtWpSpblidqm9XqKdwWbKgcV25l3NkvI50bruHdnm1gneEroB5VYuIbVSOlW5TlKBuUZ2mb0+opnBPtKNyUb+cc1bHlHRfyY11asaHd3e/hHiEtoJ6T5GGb06Vkm9NnJtwS6agcUmyoHJJv51zTMqYdFHQkXVb0Yx3aMyJeHbEh3qEuod7TZmFcE2dj3BLpZZxSa+acke7mnNHx5h0StCUdlHVkXdb1I54aM6NeXfFjHuFu4x8UaGEcVCli3JPrZByTLeTc0vClHRLzJR2TtOTd1XVknhf05F5bM2RenvDkXyIuZF9W6mDclqsh3NYs4tzVruOdFTFkHVUzJF3V9GSeF7Sk3loz5V6dMiWe4G/l32NtZZ+aq2Cc2mwhXNntoh0ZL2LdWLEjXZiyZB3Zc2SeGvNlXp0yZh7fsKafYi5m36SsJt/fK6BdHuwhHR5tYZ1drqJdnS/jHd0w5B4dsWUeXvEmHuBwJt8ibqefZGyn3+Yqp6Af4GBY3+BgmR+gYNkfoGDZX2Bg2Z9gYNnfYGCaH2CgGl9gn5rfoJ8bX+Cem+AgXpxeYWCZHmFhmR4hYlkd4WMZXaFjGZ1h4tndIiIaXWKhGp2i35seYt5bnyLdXCAiXNyb4qEZG+Ki2RuipFlbIqVZmuMlmdqj5RoapOQaWyXiWtvmYJtc5p7b3mZdnF/lnNzY46FZGKOj2VhjpdlYJCcZl+TnWdfmJppYJ+UamKljGxnqYRubqp8cHaod3J/pXR0VpGGZVaRkmZWkptmVZWgZ1SaoWlVop1qV6qWa1uyjW1ht4Rvarh8cXW2d3N/snV1TJOHZkyUlGdMl51oTJuiaUyiompNq55rULSWbVW9jW5dwoRwaMN9cnXAeXSBunh2RpaHaEaXlGhGm51pRqGiakapomtIsp1tS7yWblLEjXBbyYVyaMmAdHXFfXaDv3x4RJiHaUSbk2lEn5xqRKaha0WvoW1HuJ1uS8GWcFLIj3Fdy4lzasqEdXjFgneGv4J6SpuGakmekWpJo5lrSaqdbUmynm5Lu5tvT8OXcVfIknNiyo11b8iLd33DiXmKvIh7VZ2Fa1WgjmxUpZVtU6yablO0m29VvJpxWcKYcmDFlXRqxpN2d8OReYS+kHuQt499Z5+EbGahi21kppFuY6yWb2OzmHBkuZlyaL6ZdG7AmHZ3wJh4gbyYeoy3l3yWsZZ+e56DbnqgiW54pI5vd6mTcHavlnJ2tJhzebeadX65nHeFt516jbSefJWvnX6dqZuAfYGAWn2BgFp9gX9bfYF/XHyBf118gX5ffIF9YHyBe2J8gXlkfIJ4Zn2Bd2h+gXdrdYaAW3WGgVt0hoFcdIWBXXOFgF5yhn5fcod7YXKId2NziXNldYlvZ3eJbWl6iWxraY2BW2mNg1xpjIVcaYuFXWiLhV5njIJgaI9+YWmSeGNrlHNlb5ZtaHOWamp4lWlsXJSCXFyTh1xdkopdXZCMXl2Ri19dk4dgXpeCYmCce2RkoHRmaqNuaXGjamt4omluT5iEXVCXi11RlpBeUpWSX1OVkWBUmY1hVp6GY1qlfmVgqnVnaK5vanGva2x6rWpvRZqFXkaZj15HmJZfSZeZYEqZmGFNnZJjUaSKZFargWZesnhpZ7Zxa3K3bW5+tWxxPpqGXz+Zkl9BmJpgQ5meYUacnWJJoZhkTqiPZlSwhWhetnxrabp1bXW6cXCCuHBzPZeHYD6XlGBAmJ1hQpmiYkWdoWRJo5xlTqqUaFaximpgt4FtbLl7b3q5d3KHt3Z1Q5SHYUSVlGFFlp5iR5mkZEmdpGVNo6BnU6qYaVuwkGxmtIlvcraDcoC2gHWNs354UJGHYlCSk2NRlJ1kUpejZVScpGdXoqFpXaica2Wtlm5vsJBxe7GMdIiwiXiUrYd7Yo6GZGKPkWRikZtlYpWgZ2Oao2lmoKJra6WfbnKpm3F7q5h0hquUd5Gqknqbp499d4uFZneMj2Z2j5hndpOeaXaXoWt4nKJtfKCicIKjoHOJpZ92kqScepqjmn2ioJeAfIF/THyBfU18gXxOfIF6T3yBeVB7gXdSe4F2VHuBdVZ7gXRZe4FzW3uBc158gXNgcod+TXKHek5yhndOcoVzT3GEcFFxhG1TcIRqVXCFZ1dwhmRZcYZiXHOGYV91hmNhZZB+TmaPek5mjXZPZ4tyUGeJblFmiGpTZolmVWeLYldojF5aa45cXW6OW19xjlxiWJh/T1mWfE9ak3lQW5B2UVyNclJdjG5UXo1oVmCPY1hjk15bZ5VaXWyXWWByl1tjTJ6AT02bgFBPl39QUZJ9UVOOelNVjXRVWI9uV1ySZ1lgl2BcZptcX26dWmJ1nltlQZ+CUEOchlFFl4dRSZKHUkyOhFRQjH5WVI92WFmTbVtgmWVeaJ5fYXGhXGR7ol1oO5yEUTyZi1JAlJBSQ4+RU0iLjlVNi4hXUo1/WlmSdV1imGtgbJ1lY3ahYWeBomJrOpWGUjuSkFM/jpdTQ4qaVUeImFZNiJJZVIuIXFyQfl9llnRjcZttZ32eaWuJn2hvP4yHU0GKk1RDh51VR4WhVkyDoFhShZpbWYiRXmGNh2Jskn5md5Z2aoSZcm6QmnFzS4OHVU2ClVVPgJ9XUn+lWFZ/pVtbgaFeYoWZYWqJkGV1johqgJGBboyUfXOXlXt3XXuHV157lVhfe59ZYXulW2V8p15pf6Vhb4KfZXeGmWmAipJui42McpWOiHefj4V8c3eHWnN3k1tzd55cdHikXnd6qGF6fadlf4CkaYaDoG2NhptylomXd5+Kk3unio+AfIF+N3yBejh8gXc5fIF0OnyAcTx7gG8/e4BuQXqAbUR6gGxHeoBsSnqAbU16gG9QcYd7OHGHcjlxhmo6coRiO3GDXD1xglc/cIFUQnCBUkRvgVFHb4FRS3CBU05xgFdRZZF6OWWPbjlmjWM6Z4laPGiGUj1og0w/Z4FIQmeBRUVogURIaYFES2qBR09sgUxSWJp6OlmXbjpbk2M7XY1aPF+HUj5ggktAYX9GQ2J+Q0Zkf0FJZoBATGmBQ1BtgUhTTKB7O06ccTtRlWg8VI1gPVeEWD9aflJBXXpLRF96Rkdje0NKZ31BTmx/Q1JygEhWQqB9O0ScdzxIk3I8TYlrPlF/ZD9Wd11CWnRVRV9zTklkdkhNa3lFUXJ7RlV5fUpaPJuAPD+VfzxDjH09SIF5P053ckFUb2pDWmxhR2BsWEtob1FQcHNMVXl2S1qBeE5fO5CCPT2Khj1Cgoc+R3eGQE5ugUNUZ3hGXGRuSmNlZE9saFtUdmxVWYBwU1+Kc1RkQIGEPkJ9jD9GdZBAS22RQlJljUVZYIVJYF57TWlfcFNzYmZZfWZgX4hqXGWSbV1rSnOGQExvj0FQapZDVGOZRVpdlklhWpBNaFmGUnFbfFh7XnNehWJsZZBlaGyaaGdyWmeGRFxlkUVeYZpGYlydSWdZnU1tV5hSdFeQV3xZh16FXH9lj194bJljdHOiZnJ5bmCGSG5fkklwXJtLc1qgTnZYoVJ7V55XgViYXYlakWSRXYprmWCEcqJjgHmpZn6AgICAgoCAgIKAgICCgH+Ag4B/gYSAf4OEgH+FhYB/h4WBf4eFgX+HhIKAhoKDgIaBgX2AgYF9gIGBfoGBgXyCgoB6hoOAeoyEf3uRhH98k4WAfZOFg36RhIV9j4KHfo2Bg3WAf4J2gX+BeYJ/gXiDgYB1iIJ+dY+DfXiWhH17moV+fZqFgX2YhIV7lYKIe5KBhGt/foNsf3+BcoB/gHSBgH9zhIJ9c4yEe3eVhXp8nIV7f56Ff36chIN6mYKHeZaBg2Z+f4Jne3+BbHqAgHN9gn50gYR7dIiFeXiRhnd+mYV4gp6Fe4CfhIB7nYKFeJmBgWV9gIBmeIB/anWCf3B3g353foZ6eIeHdnyPhnSCl4Z0hZ2FeIKgg319n4KDeZyBf2d9gX9od4J+a3SDfnF0hH55fIh4fYiIcoKOh3CHlYZxiJyFdoWgg3x/oYKCep6BfnJ9g31zeYR8dXWFfHl1h3yAfYp1hYmKboqNh22MlIZwi5yFdYegg3yBoYKCfZ+Ben5/hXl+fIV4f3mGd4R4iHWKfopwjoeJbI+Nh22PlIVxjZyEd4mgg32EoYKCgJ6BeId/hnaHfoZ0iH2Gcop9h3COgIdukYaHbpKOhnCSlYV0j5yDeYufgn+GoIGDgp2Ad42AhnaNgIZ1joCGc5CBhnKShIZxlImFcpSQhXWTloR5kJuDfYyegoGInoGEhJuAeZGAhXiRgYV3koKFdpOEhXaUh4V2lYyEd5SRhHqSloN9j5qCgIycgYOIm4GFhZmAgn6BhIJ+g4OCfoSDgX6Gg4F/iIOBf4mDgX+KgoGAioKCgImCgoCIgoOAh4GEgIaAhXSDgoR0iIKEdY2CgneSgoF5l4KAe5uCgH6cgoB/m4KCf5iChH+Ugod/koGJfo+Ah2aDgYZnioGEapGBgm6Zgn9zn4J9eKSCfH2mgnyBpYJ/gaKCg4CdgYd+mYGLfJWAh1uDgIZdiIGDYY6BgGeVgnxwnIJ5eKKDd4Cng3iEqIN7haaCf4KigoV+noGKe5mAhVaBgYRZg4GBXoaCfWaKg3lxkYR1e5mEc4ShhHOJpYN1iaeDe4WlgoF/ooGHe52Aglh+goFbfIJ+YXyDe2p/hHd2hoVygZCFbomahW6OoYRxjaWDdoimgn6BpIGFfKCAfmF9g31kd4R7anWFeHN3hnN/f4ZuiYqGapCVhmmTnYVtkaODc4umgnuEpoGDfqKAem98hXhydoV2d3KGdH90hnCJfIdrkoiHZ5eShmeYm4VrlKKEc46mgnuHpoGCgKOAdoB9hnSCeIZyhnWHb4x2h2yUfYdomoeHZpyRhmibmoVtl6GEdJCmgnyJpoGDg6OAdI5+h3KPe4dwknqHbZZ7h2ubgIdpn4iHaZ+ShmydmoRxmKCDeJKkgn6MpYGEhqKAdZd/hnOYfodxmn6Hb5yAh26fhIZtoIuGbqCShXKdmoR2mZ+DfJOigoGNooGFh6CAeJuAhnecgIZ2nYGGdJ6DhXOgiIV0oI2EdZ+UhHicmYN8l56CgJKggYSNoICHiJ2AhH6CgIR+hYCDfoiAg3+Kf4J/jH+CgI1/gYCMfoKAi36CgIl/g4CIf4SAhn+FgIV/iHSFf4d0jX+GdpZ/hHidf4J8oX+Bf6N+gIGifoGDnn+Dgpl/hoGVf4mAkX+LgI5/iGaGfodok36FbJ5+gXKof355rn98gLB/e4Wuf3yIqX+Ah6N/hISdf4mBmX+Nf5R/hlyGfoVfk3+BZZ5/fW+nf3l6rYB1hLCAdIywgHaPrX96jah/gImjf4aDnn+Mf5l/g1mEf4FdjYB9ZZWAeHGcgXN/ooFvi6eBbZSpgW+XqoBzlKmAeo2mf4KFon+Kf55/fl2BgXxihIF5bIiCdHmNg26Ik4NplJqCZ5yhgmidpYFtmaiAdZGogH6IpX+HgKF/eWp/g3dvfYN0eH2Eb4WAhGmSh4RknZCEYqOZg2OjoYJpnaaBcZSpgHuLqICEg6R/dHt9hXJ/eIVvh3eFapF5hWWcgIVhpYqFX6mVhGGnnoNnoKWCcJepgXqOqYCDhaWAcI19hm6QeIZrlnaGZ514hmOlf4Zgq4mFX6yUhWKpnYNpoqWCcpmpgXuQqYCEiKaAb5t+hm6de4ZroXmGaKZ7hmSrgYZjroqFY66UhGeqnYNuo6SCdpungX6SqIGFiqWAcqV/hnGmfYZuqH2GbKuAhmquhYVpr4yFa62UhG+pnIN1o6KCe5umgYKTpoGHjKOAd6iAhXapf4V1qoCFc6yDhXKtiIRyrY6EdKqVg3emnIJ7oKGCgJmkgYWSo4CJjKGAhX+Ce4R/hnuEf4l6g3+MeoKAjXqCgI16gYGMeoKBinqCgYh7g4GGfISAhXyFgIR9iXiFeoh4kHqGepl6hHygeoJ/pXqAgqV6gIWieoGGnXuDhZd8hoSSfImDjn2MgYt9h26IeYVvl3mDc6R6f3mtenyAs3p6h7N7eY2ve3uPqXt/jqF8hYqafYqGlX2Pg5F9gmWIeoBpmHp9cKV6eHmve3SFtHtxkLV8cZexfHOarHx5l6Z8gJGgfYeKmn2OhZZ+fGOHe3pok3t2cp58cX+mfWyOqn1pm6x9aKOsfWulqX1xoKZ9epijfYOOn32Lhpt+d2mEfXRvi35wepF+a4mXf2aZm39ipp9/Ya2ifmStpH5qp6V+dJ2kfn6Son6IiJ9+cXeBf299goBriISAZpaIgGCljYFcsJSAW7WagF60oH9lrKR/b6Cmf3uUpX+GiqJ+bYl+gWuOfIFnl3yCYaR/glyvhIJYuI2CWLuWgVu3noBjrqSAbqOnf3qXqH+EjaV/apt+g2ifeoNlpnmDYK97g1u3gYNYvYqDWb2Ugl24nYFlsKSBcKWogHuZqYCFj6Z/a6l+g2mse4NmsXqEYrd8hF+8goNdv4qDXr2UgmO4nYJrsKSBdaWogH6bqICHkaaAcLJ/g2+0fYNst32Dabp/g2a9hINmvYyDaLuUgmy2nYFzrqOBe6SngIKbp4CJkqWAeLR/gne1f4J0t4CCcrmCgnG6h4JxuY6Cc7aVgnaxnIF7qqKBgaKlgIeZpYCMkaOAhH+CdYR/hXWDgIl1goCLdYKAjHWBgYx1gYGLdoGBiXeCgYZ4g4GEeYSBgnqFgIF7h3yFdIZ8kHSEfpl1goCgdYCCo3V/haN2foifdoCJmXeCiJN4hYeNeYmFiXqMg4Z7g3aIdIF3l3R/e6R1e4CtdXmHsXZ3jbF2d5Ksd3mVpHh+k5x5g5CVeomMj3uPh4t8fHCJdXpzmnV3eqd2c4Oxdm+OtXdtmLN3baCueHCjp3l3oKB5fpqZeoeTlHuPjJB8dG+IdnJ0lnZufaJ3aoqqeGaYrXhjpq15Y66peWewpXpvrKB6eKObe4KZmHyMkJV9bXWFeGt7j3hnhpd5YpWdel6loHpbs6F6W7uhe1+7oHtntZ97cqqdfH6em3yJk5l9Z4KCemWIh3phlIt7XKOPfFeyknxUvpZ8VcSZfFnDnHxiup58bq6ffXqhn32GlZ1+ZJOAfGKZgHxeo4J9WbCEfVS9iH5Rxo5+UsqUflfGmn1gvZ99bLCifnmjon6Fl6B+Y6R/fmGpfX5esX1+Wbt/f1XFg39Ty4p/VMySf1nHmX5jvaB+brGkfnukpX+GmKN/Z7J/fmW1fH9iu3x/XsJ+f1rIgn9Zy4l/W8qSf2DFmn9pvKF/dLClf36kpn+ImaR/b7p/f228fX9qwH1/Z8R/f2TIhH9jyYt/ZseTf2vBmn9yuKF/e66lf4SjpoCLmaSAebx/fni9fn51v39/c8KBf3HDhn9ww4x/csCUf3a7m398s6F/g6qkgImgpYCOl6OAg4CCb4OAhXCCgIdwgYCJcIGBinGAgYpxgIGJcoCChnOBgoR0goGBdoOBgHeEgX95g3+Fb4KAjm+BgJZwf4KccH2EnnF8h55yfImac32KlHSAio11g4mHdoeHg3iLhYB5fX2Hb3x+lW96gaFwd4WpcXSLrHFzkatyc5alc3aYnXR7mJV2gZWNd4eRiHmNjIR6dHqIcHN9mHBwgqVxbIqucmqTsXJona5zaaWodG2ooHVzp5h2fKKReIWbjHmNlIh7anuIcWl/l3FmhqNyYpGqc1+erHRdq6p1X7SldWO4nnZrtZd3dq6SeYGkj3qLm4x7YoCGc2GFknNej5t0WpyhdVaronZVuaF2VsKdd1vEmnhkwJZ5cLeUen2rknuJn5B8XYqEdVuQjHVYm5F2VKmVd1C4l3dOxZd4UMyWeFXNlnlfxpZ6bLuWe3qulnyHopV9WpmCdlmehXdVqIh3UbWLeE7DjXlMzY95TdKSelTRlHpeyZd7a72ZfHmwmn2Go5l9XKeAeFqsgXhXtYJ5U8CEeVDKh3pO0ot7UNSPe1fRlHthyZl8bb2cfXuwnn2Ho51+Y7R/eWG3f3levn96WsaBelfNhHtW0ol7WNKPfF7Olnxoxpt9c7uffX+uoX6Ko59/bbt/eWy+fnppwn56ZciAe2PMhHtiz4p8Zc6QfGrJl31ywZ19fLehfoWson+OoaGAe7x/enm+f3p3wX96dMSBe3LHhXtxyIt8c8aSfXfBmH19up5+hbGif4yno3+SnqGAgYCBaoGAhGqAgIZrgIGHa3+BiGx/gYdsf4KGbX+Cg2+AgoFwgYJ/coKBfXSDgXx2f4KEan6Ci2p9g5Fre4SVa3qFl2x5iJZteYqSbnqLjXB9i4ZxgIqAc4SJfHWIh3p3d4OGanaEkWt0hZtrcoihbHCNo21vkqJucJacb3KalHB3moxyfZiEdIOVf3aKkXx3bIOHa2uFlWtpiKBsZ46nbWSVqW5knqZvZaWgcGmql3Fvq45zeKiHdYGignaKnH94YYWIbGCIlmxejaFtW5WnblmgqG9Zq6RwW7SecWC6lnJouo50crWIdn6uhHeJpYJ5WImHbVeNk25VlJ1uUp+ib1CronBQuJ9xUsKZc1jHknRhxo11bb+Jd3q2h3iHq4Z6UpCFb1GVj29PnZZwTKmacUq3mnJKw5hzTcyUdFPPkHVdzY12asWLeHm6i3mGrop7UZqEcFCfinFNqI9yS7OScknAk3NIy5J0S9KQdVLUj3Zdz494asaPeXm7kHuGr5B8VaWCclOphnJRsolzTryLdEzHjXVMz412T9SOd1bUkHhgzpJ5bcWUenu5lXyIrpR9Xq6Bc1yyg3NauYV0V8GHdVXKiXZV0It3WNOOeF7Rknloy5V6dMGYe4C2mX2Mq5l+bLSAdGq3gXRnvIN1ZcKEdWLIh3ZizIt4Zc2PeWvLlHpzxZh7fbybfIeynX6RqJx/fLWAdHq3gXV4u4J1db+EdnPDh3dzxox4dcWReXnClnuAvZt8h7WefY+sn3+Wo56Af4GBZH+BgmR/gYNkfoGEZX6BhGZ9gYRnfYGCaH6CgGl+gn5rf4J7bYCCem+BgXlyeoSCZHqEh2R5hItleIWNZXeGjmZ2h41ndomJaXeKhGp5i35sfIt5boCKdXCDiHNycYiEZHCIjGRviJJlbYqWZmyNl2drkZVobJWQaW6YiWtymoFteJl6b36XdXGElHNzZYuGZWSLkGVjjZhmYZCdZ2CVnmhgm5ppYqKUamWni2xrqoNuc6l8cHymd3KEoHV0WY2GZliPkmZXkZtnVpagaFWdoGlWpptqWK+UbF22i21luINvbrd8cXmyeHOErHd2T5CHZ06SkmdOlptoTZ2faUymn2pNsZpsULqSbVbBim9gxINwa8F9cni7e3WFs3p3SZSGaEiXkWlInJlpR6SdakevnGxIupdtTMOQblLJiXBdyoRyaseAdHi/f3aFt394SJmFaUicj2pHo5VrRquYbEW2mG1HwJRuS8mPcFLNinFdzYdzasiFdXnAhHiHt4R6TZ+Ea02ijGtMqJFsSrGUbUq7lG5LxJJwT8qPcVfNjHNhy4t1b8aKd329inmKtIp7WaODbFiniGxWrI1tVbSPblS8kHBVxJBxWcmPc2DKj3Vqx493dsGQeYO5kHuOsJB9aaaCbWiphm5mroluZLWMb2O7jnFjwY9zZ8SRdG3EknZ1wZR4gLuVeoqzlnyUq5V+fKeBbnuphG95rYdwdrKKcXW3jHJ1u490d72Sdny8lXiDuJh6irOafJKsm36apZqAfoGAW36BgFt9gYBcfYGAXX2BgF58gX9ffIF9YHyBfGJ9gnpkfoJ4Zn6Bd2l/gXdrdoWBW3aFglx1hYNcdYWDXXSFg15zhoBgc4h9YXSJeGN2inNleIpvZ3uJbGp+iGxsa4uCXGuLhVxqiohdaouJXmmMiF9pjoVgaZGAYmuUemRul3Nmc5dtaHiWamt+lGltXpCDXV6QiV1ekI1dXpCOXl2SjWBelolhX5uDY2Oge2RopHRnbqVuaXakamx+oWluUpSEXVKUjF5SlJFeUpWTX1OYkmBUno1iV6WFZFurfWZisHVoa7FuanWwa21/rGpwSJaFXkiWjl9Jl5VfSZmXYEudlmJNpJBjUKyHZVa0fmdfuHZparpwbHW4bW+Bs21xQpeGX0KXkGBDmZdhRJyaYkWimGNIqZJlTbKKZlS5gWlevXlrar5zbne7cXGEtnFzQZaGYUGXkGFCmphiQ5+bY0WlmWRIrZRmTbWMaFW7hGpfvn1tbL55cHq7d3OItXd2R5aGYkeXkGJIm5djSKCaZEqnmWZMrpVoUrWPalq6iG1kvINvcbuAcn+3f3WMsX94VJWFY1SXjmRTm5RlU6CXZlSnmGhXrpVqW7ORbGO3jW9tuIpyebaIdYayh3iRrIZ7ZpSEZWWWi2VkmpFmZJ+UaGSllmplq5Vsaq+TbnCyknF5spB0g6+Pd46rjnqYpo19epODZ3qViWd4mI5od52SanailGx3ppVueqqWcX+rlnSGq5Z3jqiWepeklX2en5SAfYF/TnyBfk98gX1PfIF8UHyBelJ8gXlTe4F3VXuBdld8gXRafIFzXH2Bc199gXNic4Z/T3OGfE9zhXlQc4V3UXKEdFJyhXFUcoVtVnKGaVhzh2ZadIdjXXeHYmB5hmNiZ41/T2eNfFBni3pQZ4p3UWeJc1Nnim9UaIxqVmmOZVhrkGBbbpFdXnKRW2B3kFxjWpSAUFuTflFbkX1RXI56Ul2Od1Ndj3JVX5FsV2GVZVllmV9ca5tbX3GbWWJ3mVtlTpiBUU6XglFQlIJSUZGBU1OQfVRVkndWWJZwWFybaFpin2FdaaJcYHGjWmN6oltnRJmCUkWXh1JHlIlTSZGIVEyRhVVPk35XU5h1WVmebFxgo2RfaadeYnSoXGZ+p15pPpeEUz+Vi1NBko9URJCQVUeQjFdLk4VZUZh8W1ifcl5hpGlha6hjZXepYWiDp2JsPZGFVD6QjlRAjpVVQ42WVkeOk1hLkoxaUZiDXVmeeGBko3Bkb6ZqZ3ymaGyIpWhwQ4uGVUSKkFZGiZdXSIqaWEyMmFpQkJJdVpWJYF+bgGNpn3hndaFza4KicG+OoHBzUISGV1GEkFdShZhZU4abWlaJml1ajpVfYJOPY2iXh2Zym4FrfZx8b4mcenOVmnl4Yn+FWWJ/j1pjgZZbY4OaXWWHm2Boi5hjbY+TZnSTjmp9lolvh5eGc5KWhHiblIJ8d3yFXHd9jV13fpRed4GZYHeFmmN6iJpmfYyXaoOPlG6KkZFzkpGPd5uRjXyij4uAfIF+OnyBezt8gXg8fIF2PXyAcz98gHFBe4BwQ3uAbkZ7gG1Je4BtTHuAbU98gG9ScoZ8O3KGdDxyhW08coRnPnKDYT9ygl1BcYJZRHGCVkZxg1RJcoNTTHOCVFB0gldTZo57PGeNcTxni2g9aIhgPmiGWUBohFNCaIRORGmESkdqhUdKbIZHTW6GSFFxhU1UWpZ7PVqUcT1ckGg+XYtgP1+HWEBghFJCYYRMRWOFR0hlh0RLaYhCTm2JRFJyiElWTpp8Pk+XdD5RkW0/VIplQFeFXkFZgVdDXIFQRl+DSkljhkVMaYhDUG+KRFR2iUhYRJp+PkaVej9JjnU/TYdvQFCAaEJUfWBEWHxYR15/UEtkg0lPa4ZGU3OIRld8iEpcPpOAP0CPgUBEiH9ASIB7Qk15dERSdmxGV3ZiSV55WE1mflBSb4JLVnmES1uChU5gPomCQECFhkFDfohCSHeGQ01ygEZSb3dJWXBsTGF0YlFqeFlWdHxTW39/UmGJgFRmQ3yEQkV4i0JIc49DTG6ORVFqikhXaYFMXmt3UGZubFVvcmNaenZdYIV5W2aQel1sT2+FRFBtjUVTaZNGVmaUSVpkkUxgZIlQZmaAVW5qdlp4bW5ggnFoZo10Zm2XdWZzYGWFSGBkjkhiYpRKZGGXTWhglVBsYZBVcmSIWnlngGCCanlmi250bZVwcXOecXF5c2CFTHRgjk10X5RPdl+XUnhfl1Z7YZRbgGSPYIZniWaNaoNslWx/c51ufHqkcHuAgICAgoCAgIKAgICCgICAg4B/gYOAf4OEgH+FhIB/hoWBf4aEgX+Gg4J/hoKCgIWBgX2AgYF+gIGBfoGCgX2DgoB7hoOAe4uDf3uPhH98kYSAfZGEgn2Pg4R9joKGfo2AgnaAf4J3gX+BeoKAgXmDgYB3iIJ+d46DfXiUhH17mIR+fJiEgXyWg4R7lIKGe5GAg21/f4Nvf3+BdIB/gHaBgH90hIJ9dYuDfHeThHt7moV8fZyEfnybg4J5mIKGeJWAg2h+f4Jqe4CBbnuAgHR9gn91gYN8dYeEeniQhXl9mIV5f52EfH6dg4B6m4KEeJiAgWd9gIBoeYCAbHaBf3J4g394f4V7eIeGd3uOhXaAloV2gpyEeYCeg357nYKDeJqAgGl9gX9qeIF/bXWCfnJ2hH56fYd6fYiHdICOhnOElIV0hJuEd4Geg3x9noKCepuAf3F+g35yeoN9dXeEfXl3hn1/foh3g4iIcoaNhnGHlIVzh5qEd4Oeg3x/n4GBfJyAfHx/hHt8fIR5fXqFeYF6hniHf4h0iYeHcIqNhnGKlIV0iJqDeYWegn2CnoGCf5uAeYOAhXiDf4V3hH6GdYd/hnOKgoZyjIiGco2OhXOMlYR3ipqDe4ecgn+EnIGCgZqAeYmAhXiJgIV3ioGFdYuDhnSNhoV0joqFdY6QhHeNlYN6i5mCfoibgoGFmoGDg5iAeoyAhXmMgYV5jYOFeI6FhXeOiIR4j4yEeY6Rg3uNlYN9i5iCgIiZgYKGmIGEg5WAgn6BhIJ+goSBfoSDgX+Gg4F/h4OBf4iCgX+JgoGAiYKBgIiCgoCHgYOAh4GDgIaAhHWCg4R1h4ODdoyCgniRgoF6lYKAfJiCgH2ZgoB+mIKCfpaChH6TgYZ+kYCIfo+AhmiDgYVpioGEbJCCgW+Xgn90nYJ9eaGCfH2jgn1/ooJ/f5+Cg32bgYZ8mICJe5R/h16CgYVgiIGDZI2BgGqTgn1xmoJ6eKCDeH6kg3mBpoJ7gaSCf36hgYR7nYCIeZh/hViBgYRbgoGBYIWCfmiKg3pxkIN3epiDdYGfg3WEpIN3hKaCe4CkgYF8oYCGeZx/g1l+goFcfIJ/YnyDe2t/hHh1h4R0fpCEcYWZhHCIoINzh6SDeIOlgn59o4GEeZ+Af2F9g35jeIR8aXaEeXJ4hXV8gIVxhIuFboqVhW2MnYRwiqODdoalgnyApIGDe6CAe219hHpwd4V4dHSFdnx2hnKFfoZujImGa5CThWuQm4RvjaGDdYilgnyCpIGCfqGAd3x9hnZ+eYZ0gXeGcod4hnCNf4ZskomGa5SShWyTmoRxj6CDd4qkgn2Fo4GDgKCAdYh/hnSJfIZzjHuHcJB9h26UgoZtloqGbZeShXCVmoR0kZ+DeYyign+HooGDg5+AdpGAhnWRf4Zzk4CGcpWChnGXhoZwmIyFcpiThHSVmYR4kp6DfY2ggoGJn4GFhZyAeJWAhniVgYZ3loKGdpeFhXWYiYV2mI6Ed5eUhHqUmYN9kZyCgI2egYOJnYGGhZqAg36CgYN+hYCDfoeAgn+KgIJ/i3+CgIx/gYCLf4KAin+CgIh/g4CHf4SAhn+EgIV+h3SEf4d1jX+Fd5R/hHmbf4J8n3+Bf6B/gYGef4GBm3+DgZd/hoCTf4h/kH+Kf45+iGeGf4dpkn+EbZx/gXKlf355qn98f6x/fIOqf32Fpn+AhKF/hYGcf4l/mH+MfZR+hl2Gf4RgkX+BZpt/fW+kgHp5qoB3gq2AdoitgHiKq4B7iKd/gYOif4Z/nn+LfJl+g1mEgIFejIB+ZpOAeXGagXV9oIFxiKWBcI6ogXGPqYB2jKmAfIamf4OAon+Je51+gF2BgX1ihIJ6a4eCdXeMgnCEkoJsjpqCapShgmyUpoFwkKiAd4mogH+BpX+GfKF/e2h/g3ltfYN2dX2EcYGAhGyMiIRolZGEZpqag2iZooJsk6eBdIypgHyEp4CEfqN/dnh9hXR7eYVxgniFbYx7hWmVgoVlnIyEZJ6XhGacoINrlqaCc4+pgXyHqICDgKR/cod9hnGKeYZuj3iGa5Z6hmecgYZloYuFZKGVhGeenoNtmKWCdZGogX2KqICEg6SAcZV+h3CWfIdumnuHa55+hmiihIZnpIyFaKOVhGugnoNxmqSCeJOmgX+MpoGFhqOAc51/hnKefoZwoH+GbqKChm2kh4ZtpY6FbqOWhHKfnYN3mqKCfJSkgYKNpIGGiKCAd6GAhnehgIZ1ooKFdKOFhXOkioV0o5CEdaGWg3idnIJ8mKCCgJOigYSNoYCIiJ6AhH+CfIR/hXuDf4l7g3+Le4KAjHuCgIx7goGLe4KBiXuDgYd7g4CGfISAhX2FgIR9iHiFe4d4j3uGeph7hHyee4J/onuBgqJ7gYSfe4KEmnuEhJV8h4KRfImBjn2MgIt9h22HeoVvlXqDc6F7gHmqe32Ar3t7hq97e4qre32LpXyBiZ98hoaZfYqClX2PgJF9g2WIe4Fplnt9cKJ7eXmrfHaEsHxzjbF8c5OufHaTqnx7kKR9gYqffYiEm32OgJd9fmKGfHxokXx4cZt9c36ifW+Lp31slql9bJyqfW6cqX10lqZ9fI6jfYSGoH2LgJt9eWiDfnduiX5yeI9/bYaUf2mUmX9ln55/ZaSif2iipX5um6d+dpKmfoCIo36IgZ9+dHSAgHJ6gYBuhIOBaZGHgWSejYFgp5SAX6qcgGOnon9pn6Z/c5Wofn2Lpn6Gg6N+cIV+gm6KfIJqknyCZZ1/gmCnhYJdrY6CXa6YgWGqoIBooqaAcZepf3uNqH+EhaV/bZZ+g2uZeoRon3qEZKd8hGCug4NesYyDXrGWgmKsn4Fqo6aBc5qpgHyQqX+FiKV/baN+hGylfIRpqXuEZq5+hGOyhIRis42DY7GWg2isn4JvpKWBd5uogH+SqICGiqWAcat/hHCsfoRur36Ea7GBhGmzh4Rpso+Da7CXgm+qnoJ1o6SBfJumgYKTpoCIjKOAd62AhHaugIR1r4GDc7CFg3KwioNyr5CDdKyXgnennYF8oaKBgZqkgIaSpICKjKGAhH+CdoR/hXaDgIh2goCLdoKAjHaBgYt2gYGKd4KBiHeCgYV4g4GEeYSAgnqFgIJ7h3uFdoZ8j3aEfZh2goCedoGCoHaAhaB3gIecd4GHlniEhpF5h4WMeoqDiXuMgYd7g3WIdoJ2lnZ/eqJ2fYCqdnqGrnd5jKx3eZCoeHyRoXmAj5p5hYuUeouHj3uQg4x8fW+IdntymHZ4eaR3dIKtd3GNsHhvlq94cJyreXScpXl6mZ96gZKZe4mLlXuPhpJ8dm6HeHRzlHhxfJ94bImmeWiWqXlmoql5Z6inemunpHpyoqB7e5mde4SPmnyNh5Z8cHSEeW55jXpqhZR6ZZOZe2GhnXtfrZ97X7Kge2SwoXtrqKF7dZ2gfICSnnyKiZt9a4CCe2mGhXxlkYh8YJ+MfVyskH1ZtpV9WrmZfV62nn1mraF8caGifXyVon2Hi599aJB/fWaWf35in4B+XauCflm2h35WvY5+V76Vfly5nH5lr6J+cKOlfnuXpX6GjaJ+Z6F+f2WlfH9hrHyAXbV+gFm8hIBYwIuAWb+Uf165nH9nr6N/caSmf3yZpn+Gj6R/aq5+gGixfIBltXyAYbt+gV6/hIBdwYyAX76UgGS4nYBsr6N/dqSmf3+ap3+HkKR/cLV/gG63foFsun6Bab2BgWe/hoFmv42AabuVgG21nYB0raOAfKOmgIOapoCKkaOAeLeAgHe4f4B1uYCAc7qDgHG7iIBxuo+Ac7aWgHewnYB8qaKAgqGkgIiYpICMkKKAg4CCcYOAhXGCgIdygYCJcoGBinKAgYlygIGIc4GBhXSCgYN1g4GBd4SBgHiFgH95hH6FcYN/jnGBgJVxgIKacn6EnHJ9h5tzfoiXdH+JkXWCiIt2hYeGd4mFg3mMg4F6fnuHcX19lHF7gJ9yeIWmcnaKqXN1kKdzdpSidHmVmnV+lJN2hJCMeIqMiHmPiIV6dniIcnV7l3JygaNyb4mqc2yTrXRrnKp0baKldXGjnnZ3oJd3f5qReIeTjXqPjIp7bnmHc2x9lXNphZ90ZZGmdGKdqHVhqaZ2Y7CidmixnXdwrJh4eaOUeYSZkXqNkI97Zn6FdWWDj3Vhjpd2XZucdlqpnXdZtZ13WrubeGC7mXhptJh5dKqWen+elXuKk5N8YYmDdmCPiHdcmY13WKeQeFS1knhTv5R5VcSVeVrCl3pkuZh6cK2Ze3yhmXyIlZh8X5eBeF2dgnlap4R5VrOGelK+iXpRx416UsmRe1jFlntiu5p7bq+dfHuinX2Glpx9YKZ/el+rf3pbs396V7yBe1TFhHtTyop8VcqQfFvFlnxlu5x8cK+ffXyjoH2Hl59+ZrJ/e2S2fXthu318XcJ/fFrIg3xayol8XMiQfWLDmH1ruZ19da6hfoCion6JmKF/b7l/fG28fnxqv358Z8OAfGXGhH1lx4p9Z8SSfWy+mX5ztp5+fKuifoSho3+Ml6F/erp/fHi8f3x2vn98dMCCfHLBhn1ywYx9dL6Tfni4mn59sJ9+g6eif4qeo3+PlqGAgYCBbIGAhGyBgIZtgIGHbYCBiG1/gYduf4GFb4CCg3CBgoBxgoF+c4OBfXWEgXx3gIGEbH+Bi2x+gpFtfIOVbXuFlm57iJVve4mRcH2Ki3F/ioVyg4mAdIaHfHaKhXt3eYGGbHiCkW12hJptdIigbnKNom5ykp9vc5aacHaYknJ7l4pzgJSEdYeQf3aNjH14b4GHbW6DlG1sh55uaY2lb2eWpm9nnqNwaaSdcW2nlXJ0po10fKGHdYWag3eNlIF5ZYKHbmSFlG5ijJ1vX5WjcF2gpHFdq6BxX7ObcmS1lHNss451d6yJdoGjhniMmoV5XYaGb1yLkHBZk5hwVp6ccVSrnXJUt5pzV7+WdF3BkXVmvY52crSLd36pinmJn4l6WI+EcVaUi3FUnZFyUamTc0+2lHROwpJ0UciQdVjIj3Ziw453briOeHusjnqIoY57V5qCc1WfhnNSqIl0T7SLdE3AjHVNyYx2T82Nd1bMjndgxZB4bbqSenqtk3uHoZN8WqaBdFiqgnRWsoN1UryFdlDGhnZQzYl3U8+MeFnMj3ljxJN6cLmWe3ytl3yIoZd9YrCAdWCzgHVduoB2WsGBd1jIhHdYzIh4W82MeWHJkXpqwZZ7dbaZfICrm32LoJp+bbZ/dmy4f3ZpvX93ZsKAd2THg3hkyYh5Z8iOemzDk3t0vJh8fbKcfYaonX6Onpx/e7d/d3q4f3d4vH93db+BeHPBhXlzwol6dcCPe3m8lXx/tZp9hayefoyjn3+Sm52AgIGBZ4CBgmd/gYRnf4GEaH6BhWh+gYRpfoGCan+CgGt/gn5tgIJ7b4GBenGDgXpzfIODZ3uDiGd6g4xneYSOaHiGj2l4h41qeImJa3qKg2x8i31uf4p4cIOIdXKGhnR0c4WEZ3KGjGdxh5NocImXaG6Nl2lukZVqb5WPa3KYiG13mIBvfJd6cYKTdnOIkHR0aIeFZ2eIkGhmi5hoZI+caWOVnGpjnJlrZaOSbGqnim5wp4JveKV8cYGgeHOJmnd1XYqGaFyLkWlbkJlpWpadalmfnWtZqJhsXLCRbWG1iW9ptYJwc7F9cn6qenSIonp2VI2GalSQkGpSlZdrUZ6abFComW1Rs5VuVLyOb1rAiHBkv4Jyb7p/dHyxfXaIqH14T5KFa06WjWtNnJNsTKaVbUuxlG5MvJBvT8SLcFbHh3FgxYNzbb6CdXq1gneHq4J5T5mEbE6dim1MpI5tS66Qbkq5j29Kw4xwTsmJclXLh3Ngx4Z1bb+Gdnq1h3iHq4d6U6CCbVKkhm5Rq4luT7SKb02+inFOxolyUsqJc1nKiXRjxop2cL2LeH2zjHqJqY18XqeBb1yqg29asIVwWLiGcVfAh3JXxohzW8iJdGHHi3Zrwo54drmQeYKwkXuMppF9bKuAcGuugXBos4JxZrmEcmS+hXNlwoh0Z8OLdm3Bjnd1vJJ5frSUe4irln2RopV/fayAcXuugHF5sYFyd7aDc3W5hXR1vIl1d7yNd3u5kXmBtJV7iK2YfI+lmX6WnZiAfoGAX36BgV9+gYFffoGBYH2BgWF9gYBifYF+Y32BfGV+gnpmf4J4aYCBd2uBgXdteISBX3eEg193hIVgdoSGYXWFhWF1h4Jjdoh+ZHeJeWV5inRnfIpwan+JbWyCh21ubomCYG2JhmBtiYpgbIqLYWuMimJrj4djbJOBZW+Ve2Zzl3RoeJZuan2Ua22DkWpvYoyDYGKNiWBhjY5hYY+QYmCTjmNhmIpkY56EZWeifGdspXRpc6Rua3uha26DnGtwV4+EYVaQjGFWkZFiVpSTY1aakWRXoYxlWqiEZl+ufGhnsXVqcLBvbHqsbW+Epm1xTZGFYk2SjWJNlZNjTZmUZE6gkmVQqYxmU7GEaFq3fGliunVsbbhxbnmzb3CFrHBzSJOFY0iVjWNImJNkSJ6UZUmmkmZLr4xoT7eEaVa9fWtgvndtbLx0cHm2c3KGr3R1SJWEZEiXjGRIm5FlSKKSZkiqkGhLs4tpT7uFa1e/f21hv3tvbbx5cXu1eXSIrnp3TpeEZU6ZimZNno5mTaWPaE2tjmlPtYprU7uGbVu+gm9lvYBxcbl/dH6yf3aLqoB5WpmDZ1mbiGdYoItoV6eMaVeui2tYtIpsXbmIbmO7hnFtuYVzeLSFdoSthnmPpod7apqCaGmchWlnoYhqZqaJa2WsimxmsYpuarWKcW+1inN3s4t1ga6MeIuojHuUoYx+fZqBanuchGp6n4ZreKSHbXepiW53rIpwea6Mc32ujnWErJB4i6eRe5Khkn2Zm5GAfYGAU32Bf1R9gX5UfYF9VXyBfFZ8gXtXfIF5WXyBd1t9gXVdfYF0X36Bc2J/gXRldYV/VHWEflR1hHxVdIR7VnSEeFdzhXVYdIZxWnSHbVx2iGheeIhlYHqHY2N9hmRmaoqAVWqKf1VqiX1Vaol7VmqJeFdqi3RZao5vWmyQaVxvkmNec5JfYXiRXWR8j15mXo+AVV6PgVZejoBWX41+V1+Oe1hgkXZZYpVvW2WZaF1pnGJfb51eYnacXGV9mV1oU5OBVlOShFZUkIRXVZCDWFaSf1lXlXlaWptyXF+hal5lpWNhbaZeY3alXGZ/oV5pSZODV0qSh1dLkYlYTZGIWU6UhFpRmX1bVZ91XVulbGBjqmVibKtgZXeqX2iBpmBsRJGEWEWRilhGkI1ZSJGNWkqViVtNmoFdUqF4X1mob2FirGhkba1kZ3mrY2uFp2VuRI6EWUWOi1lGjpBaSJGQW0qVjF1Nm4VfU6J8YVqndGRkq21ncKtpanypaW6IpWpxSoqEWkuKi1pMjJBbTY+RXU+Ujl9SmohhV6CAY1+leWZpp3RqdKdxbYClcHGMoXF1V4aEXFeHilxXio9dV46QX1mTjmFbmIpjYJ2EZmehf2lwo3tte6J5cYafeHWRm3l5aIODXmeFiV9niI1gZ4yOYWeRjWRplotmbZqIaXOdhG17nYJxhJyBdY2ZgHmWloF8e4KCYXuDh2J5hopjeIqMZXiOjWd5koxqfJaLbYCYinCHmIl0jpaIeJWUiHyckYiAfYF/Qn2BfEJ9gXpDfYB4RHyAdkZ8gHRHfIBySXyBcUx8gW9OfIFvUX2BblR9gG9XdIV9Q3SEd0N0hHFEdINsRXSDaEZzg2NIc4NfSnOEW0x0hFhPdYRXUneEV1V5g1lYaYt8Q2mKdURqiG1EaodnRWqGYUdqhVtIaoZWSmuIUU1tiU1PcIpLU3OJTFZ2iFBZXZF8RF6PdUVfjG5FYIlnRmGHYEdih1pJY4hTS2WLTk1ojUlQbY5HVHKOSFd3jUxbUpN9RVOReEVVjXJGV4hsR1mGZUhbhl1KXYhWTGGLT09mj0pSbJFHVXORSFl6kExdSpJ/RkuPfEZNinlHUIV0SFKCbUlWg2RLWYVbTV+KU1Bljk1UbZFJWHaSSVx+kU1gRYyBR0aJgkdIhIBIS4B8SU9+dkpTfm1NWIJjT16HWVNmi1JXb45OW3mPTWCDjlFkRYOCSEaAhkhIfIdJS3mESk94fkxTeXVPWX1qUmCCYFZphllac4lUX36LVGSIildpSniDSUt2iUpNdItLUHKKTVNyhE9YdXxSXXlyVWV9aFpugWFfeIRdZIOFXGmNhF5vVm6ETFdtikxYbI1OWmyMUFxtiFJgcIFWZnR5Wm15cV51fGpkf39maYl/ZW+Tf2d0ZmeDT2ZniVBnZ41RaGiNVGpqi1dtboVacXJ/X3d1eGR/eHNph3pwb5B7b3WYe3B6eWSDVHlkiFV4ZYxWeWeNWXlqjFx7bYlgf3CEZIN0gGmJdnxvkHh6dZd4eXueeHmAgICAgoCAgIKAgICDgICAg4B/gYSAf4KEgH+EhYB/hYWAf4WEgX+Fg4F/hYKCgIWBgX6AgoF+gIKBfoGCgH6Cg4B8hYOAfImEf3yMhH99joSAfY6Egn2Ng4N9jIKEfouBgniAgIJ5gYCBe4KAgHuDgYB5h4N/eYyDfnqRhH57lIR/fJSEgHuTg4N7kYKFe4+Bg3F/gIJyf4CBdoCAgHiBgX93hIJ+d4qDfHmRhHx7loR8fJiEfnuXg4F5lYKEeZKBgmx+gIJufICBcXuBgHZ+gn93gYN9d4eEe3mOhHp8lYR6fpmEfHyZg395l4KDeJSBgWt+gIBseoCAb3iBf3R5g395f4V8eYaFeXuMhXh+k4R4f5iEen2ag356mYKCeJaBgGx+gYBteYF/b3eCf3R4g356fYV7fIaGd36MhXaAkoR3gZeEeX+ag318moKBepeBf3J+gn9ze4J+dXmDfnl5hH5+foZ6gYeGdoKMhXWDkoR3gpeDeoCagn1+moGBfJeBfXp/g3x7fYN7fHyEe398hXqEgIZ3hYeGdYWMhXWFkoR4hJeDe4KZgn6AmYGBfpaAe4CAhHqAf4R5gX+EeIOAhXeFg4V2h4iFdoeNhHeGkoN6hZaDfYOYgn+Cl4GCgJWAeoWAhHqFgYR5hYKEeIaDhHiHhoR4iIqEeIiPhHqHkoN8hpWCfoWWgYGDlYGDgZOAe4eBhHuHgoR6iIOEeoiFhHqJiIR6iYyDe4iPg3yIkoJ+h5SCgIWUgYKEk4GDgpGAgX6BhIF+goSBf4SEgX+FhIF/hoOBf4eDgX+Hg4GAh4OBgIeDgoCGgoKAhoGDgIWAhHaCg4N3hoODeIuDgnmOg4F7koOAfJSDgH6Vg4B+lIOCfpKCg36RgoV9j4GHfo2AhWuDgoRsiIKDb46CgXKTgn92mIJ+epyDfXyeg35+nYOAfZuCgnyYgoV7lYGIe5KAhmKCgYVkhoKCaIuCgG2Qgn1zloN7eZyDen2fg3p/oYN8fqCCgHydgoN6moGHeZaAhV2AgYNggoKBZISCfmuIg3tzjoN4epWDd36cg3eBoIN5gKKDfH2ggoF5nYGFeJmAg11/goFgfYJ/ZX2DfG2Ag3l1hoR2fI+EdIGXhHSDnYN2gqGDen+hgn97n4GDeJuAgGN9g39leYN9aniEenJ6hHd6gYR0gYqEcoSThHKGmoR0hJ+DeIGhgn18oIGCepyAfW19hHxveYR6c3aEeHl4hXaAf4VzhomFcIiRhHGJmYR0hp6DeIOhgn1/oIGCfJyAenl+hXl6e4V3fXmFdoJ7hXSHgYVxi4mFcIyRhXGLmIR1iJ2DeYWfgn6Bn4GCfpuAeIN/hXeEfYZ2hn2GdIl/hnOMhIVyjoqFco6RhXSNl4R3ipyDe4edgn+DnYGDgJqAeIqAhneLgIZ2jIGGdY2DhXSPh4V0kIyFdY+ShHiNl4N7i5qCfoibgoGFmoGEgpiAeY6AhXmOgYV4j4OFeI+GhXiQiYR4kI6EeY+Sg3uNloN+i5iCgIiZgYOFmIGFg5WAg36BgoN+hIKCf4aBgn+IgYJ/iYCBgIqAgYCJgIKAiICCgIeAg4CGgIOAhoCEgIV/hnWEgYZ2i4GEeJKAg3qXgIJ8moCBf5uAgYCZgIKAl4CDgJSAhX+RgId+j3+Jfo1/h2qFgIZsj4CEb5iAgXSfgH96pIB9f6WAfYGkgH6CoYCBgJ2AhH6ZgIh9ln+LfJN/hmCFgIRjj4CBaZeAfnGfgHt6pIF5gaeBeIWngHqFpoB9gqOAgX+fgIZ7m3+Kepd/hF2DgYJgioF+aJCBenKWgXd8nIF0hKCBc4ikgXWIpoF4haWAfYCjgIN7oH+IeJt/gF+Bgn9kg4J7bIaCd3aKg3OBkYNwiZiCb4yegnCMo4F0iKaBeYKlgIB8ooCFeZ5/fWh/g3tsfYN4c32EdH2BhHCGiIRtjZCDbJCZg22OoIJxiqWBd4SmgX5+pICEeqB/eXV+hXd4eoV1fnmFcYV8hW6Ng4Vrko2EapOWg2yRnoNwjKOCd4elgX2BpICDfaB/doJ+hnSEe4ZyiHqGb459hm2Tg4VrloyFa5aVhG2TnYNyj6KCeImkgX6Eo4CDf6CAdI1/hnOPfYZxkX2Gb5SAhm6XhYVtmY2FbpiVhHGVnIN1kKCCeouigYCGoYCEgp6AdZWAhnWVf4Zzl4CGcpiDhnGZiIVxmo6FcpiVhHWVm4N5kZ6CfYyggYKIn4GFhJyAeJiAhXiYgYV3mYOFdpmGhXaZioR2mY+EeJeVg3qUmYJ9kJyCgIydgYOInICGhZmAhH+CfYN/hX2Df4h9gn+JfYKAin2CgIp8goCJfIKAiH2CgIZ9g4CFfYSAhH6EgIR+h3iFfYZ5jX2FepV9g32afIJ/nXyBgpx8gYOafYKDln2EgpJ9h4GPfYl/jX6Lf4t+hm6GfIVwk3yDdJ18gHqkfH6AqH19hah9fYelfX+HoH2ChZt9hoKXfop/lH6NfZF+g2aHfYFqk31+cZ19e3mlfXiDqX12iqp9do2ofXmNpX19iaF+goOdfoh/mX6NfJZ+f2SFfn1ojn56cZd+dn2dfnKIon5wkKV+cJSmfnKSpn53jaR+foaifoR/nn6Ke5p+e2iCf3lth391d4yAcYORgG2PloBql5yAapmgf22XpH9ykKV/eYilfoGAon6Ie55+d3OAgXV4gIFxgYKBbYyGgWmWjIFmnJSBZp6bgGmaoYBuk6V/doqmf36CpX+FfaF+c4F+g3GFfINujHyDapV/g2adhoNkoY+CZKGYgWecoIFtlaWAdYyngH2Fpn+Ef6J/cY9+hG+Se4Rsl3uEaZ1+hGaihYRkpI6DZaOXgmmen4Jvl6SBdo+ngH6IpoCEgqJ/cZp/hW+cfYVtn32Fa6OAhGmlhoRopo6DaaOXg22enoJzmKOBeZGlgYCKpICFhKGAc6F/hXKif4VxpICFb6aDhG6miYRupY+Db6OXg3OenYJ4mKGBfZKjgYKLooCGhp+AeKSAhHekgYR2pYOEdaWGhHSli4N0o5CDdqCWgnmcnIJ9l5+BgZGggYWMn4CIh5yAg3+CeYN/hXmDgId5goCJeYKAinmBgYl5goGIeYKBhnqDgYR6g4CDe4SAgnyFgIJ8hnuFeIV8jXiEfZV5goCaeYGCnHmAhJt5gYWXeYKFk3qEhI57h4OLe4qBiHyMgId8hHSHeIJ2k3iAep55foCkeXyFp3l7iqZ5fI2ien6MnHqCipd7h4aSfIuDj3yPgIx9fm+HeX1ylHl6eZ95d4KmeXSLqXpzkql6dJaleneVoXt9kJx7g4qYfImElXyPgJJ9eW6GendykXp0e5p6cIege22To3trm6R7bJ+je3CdoXt2lp98fo6cfIaGmn2MgJd9dHODfHJ4inxugpB8ao+UfGabmHxkpJt8ZaaefGmjoHxwm6B8eZGgfYGHnn2JgJt9cH6BfW6Dg35qjYZ+ZZmJfmKkjn5gq5N+YayZfmWnnn1snqF9dZOjfX6Jon6HgZ5+bYx/f2uRfn9nmX6AY6OBgF+rh4BesI5/X6+Wf2OpnX9rn6J+dJWkfn2LpH6Fg6F+bJt+gWqefIFnpHyBY6t+gWCwhIFfsoyAYLCVgGWqnX9soaN/dZelf36NpX+FhqJ/baZ/gmyofYJprH2CZrB/gmSzhYFjs42BZbCVgWqpnYBxoaKAeJilgICPpX+GiKF/cq1/gnCufoJusH+CbLKCgmuzh4JrsY6Bba6WgXGonIB2oKGAfZijgIOQo4CIiaCAeK6AgnevgIJ2r4GCdLCFgXOviYFzrZCBdaqWgXmknIB9nqCAgZehgIaQoYCKip6Ag4CBdYKAhHWCgId1gYCIdYGBiXWBgYh1gYGGdoGBhHaCgYJ3g4GBeYSAgHqFgIB7hH6EdIN+jHSCgJN1gIKXdX+EmXV/hpd2f4eTdoGHjneEhol4hoWGeYmDg3qMgYJ7gHqGdH58knR8f5x1eoSidXmJpHV4jqJ2eZGdd3yRlneBj5B4houLeYuHiHqPg4Z7eXeHdXd6lHV1gJ51coikdnCRpnZvmKR3cZygd3Wcmnh7mJV5gpGQeomLjXuQhYt8cneGdnB7kXZthJp3ao+fd2eaoXdno6B4aaieeG2mmnl0oJd6fZeUeoaOknuOh5B8bHyEd2qBjHhni5J4Y5iWeWCkmHlfrZl5YbGZeWaumHpupph6eJuYe4KRl3yKiJV8aIaCeWaMhXliloh6XqKLeluujnpatpF7XLeUe2Gzl3tqqpp7dJ6bfH6Tm3yIiZl9ZpSAe2SZgHtgooF7XKyDfFm2hnxYu4t8WruRfGC1l3xoq5t8cp+efX2Unn2Gi5x+ZqJ/fGSmfXxhrX19XrR/fVu7g31avol9XLyQfWK1l31qq519dKCgfX6VoX6GjJ5+aq1/fWiwfH1mtHx+Yrl+fmC9g35gvYl+YrqRfme0mH5vqp5+d6ChfoCWoX+IjZ9/cbN/fm+1fX5tuH5+arqAfmm8hH5pu4t+a7eSfm+xmX52qJ5/fZ+hf4SWoX+Kjp9/ebR/fni1f352toB+dLeCfnO3h35zto1+dbKTf3ismX99pZ1/gp2gf4eVoICMjp6AgYCBcIGAhHCBgIVxgICHcYCBh3GAgYZxgIGEcoGBgnOBgYB0goF+doOBfXeEgH15gYCEcICAinB/gZBxfoOTcX2FlHF9h5JyfYiOc3+JiXSCiIR1hYZ/doiFfXiLg3x5e3+FcHqAkHB4g5hxdoedcXWMnnJ1kJtyd5SWc3qUj3R+k4l2hI+Dd4mLgHiOh396c36GcXGBknFvhZtxbYygcmyUoXNsnJ5zbqCYdHKhknV5nox2gJiHd4iShHmPjIN6an+GcmmDkXJniplyZJOdc2KennRip5t0Za2XdWqtknZyqI13e6GKeIWYiHmNj4d7ZISFc2KIjXNgkZN0XZyWdFuolnVbspV1XbeSdmO2kHdssI54dqaNeYGbjXqLkox7X4yDdF6Rh3Vbmot1WKaNdlayjXZVu413WL+Od168jnhntI95cqmRen6dkXuIk5F8XpiBdl2cgnZapYR3V7CFd1S6hnhUwYh4V8OLeV2+jnlmtpJ6caqUe3yelXyHlJV9YaSAd1+of3dcr394WbiAeFe/gnlWxIZ5WcOKel++j3potZR7c6qXfH2emX2HlJh+Z65/eGWxfXhjtn15YLx+eV3BgXpdw4V6YMGLe2a8kXtus5Z8d6iafYCem36JlJp+cLN/eW+1fXlsuX16ar1+emi/gXpowId7ar2Ne2+3k3x1r5h9faabfoWcnH6Lk5t/e7R/eXq1fnp4t356dbmAenS7g3t0uoh7dbeOfHmxlH1+qpl+hKKcfomanX+OkpuAgICBa4CAgmuAgIRsf4GFbH+BhWx/gYRtf4GCboCBgG+AgX5wgYF8coKBe3SDgXt2fYKDbH2CiGx8g4xse4SObHqFjm16h4xue4mIbn2JgnB/iX1xgoh5c4aGdnSJhHZ2doOEbHWEjGx0hZJsc4iVbXKMlm1ykZNuc5SNb3eWhnB7lYBygZJ6c4aPd3WMi3Z3bYSFbGyFjmxqiZVtaY6ZbWiVmW5onJVva6GPcG+jiHF1ooJyfZ59dIWYenaMknl3Y4aFbWKIj21hjZVuX5WZbl6emG9fp5RwYq2OcWewiHJvrYJzeKh/dYKgfXeLmH14XImEbluNjW5Zk5JvWJyUb1enk3BXsY9xWriLcmG5hnNptoN0dK6Bdn+lgXeKm4F5WI+Db1eTiW9Vm41wU6WOcVKwjXFSuYpyVr+Hc1zAhXRmu4R1cbKEd32nhXiInYZ6V5eCcFabhXFUo4dxUq2HclG3h3NRv4ZzVcOFdFvChXVlvId3cLKIeHyninqHnYp7W6CBcVqkgXJYq4JyVrOCc1S8gnRUwoN1WMSEdV7Bh3dnuop4crGMeX6mjnuInI98ZKeAcmKrf3NgsH9zXrd/dFy9gHVcwYJ2X8KFd2W+iXhtt415d66Qe4GkknyKmpJ+b6x/c26vfnRss310abh+dWi8gHZovoN3ar2HeG+5jHl2spB6fqqTfIahlX2NmJV/fa1/dHyufnV5sX11d7V+dnW3gXd1uIR4draJeXqyjnp/rJJ8haWVfYudl3+RlZaAf4CAZX+AgWV+gYJlfoGCZn6BgmZ+gYFnfoF/aH6BfWl/gXtrgIF5bYGBeG+CgXhxeoOBZXmDhGV5g4ZmeISHZniFhmd4h4RoeIiAaXqJe2p8iXVsf4lxboKHb3CFhm9ycYaDZXGGh2Zwh4tmb4mMZ2+Li2dvj4hocZKCaXOVe2t4lXVsfZRwboKRbXCHjW1yZ4iDZmeJiWZmio5nZY6PZ2WTjmhmmIppaJ6DamyhfGtyonZteaBxb4GbbnGIlm5zXoqEZ12Li2dcjo9nXJORaFyaj2ldoopqYKmDa2WtfGxsrXZudapycH+kcHKInXF0VoyEZ1aOi2hVko9oVJiQaVShjWpVqohrWbGBbF+1e21otXZvcrFzcX2qc3OHonR2Uo+DaFGSiWlQl41pUJ6NalCnimtRsIVsVbiAbVy7e29lunhwcLR2cnysd3WHpHl3UpODaVGWh2pQm4pqT6OJa0+sh2xRtYNtVLt/b1u9fHBluntycLR7dHysfHaHo355V5eCalaahGtVoIZrVKeFbFOwhG1Ut4FvWLt/cF+8fnJouH90c7KAdn6pgXiJoIN6YZuBbGCegmxeo4JtXaqCblyxgW9dtoFwYLmBcma4gXNutIN1eK2FeIKlh3qLnYh8b56AbW2ggG1spIBuaqqAb2ivgHBps4Fya7SCc3CzhXV3r4d3f6iKeoehi3yPmox+fp6Ab32gf297o39wead/cXergHJ3roJ0eK6FdXysiHeBqIt5h6KOfI2cj36Tlo+AfoGAXH6BgFx+gH9cfYF/XX2Bfl19gX1efYF7YH6BeWF+gXdjf4F1ZYCBdWiAgXVqd4OAXHeDgFx3g39ddoN+XXaEfF52hXlfdod1YHiIcGJ5iGxkfIhoZn6HZmiBhmdrboeAXG6HgV1uh4FdbYd/Xm2JfV5tjHlfb49zYXGRbWJ0kmdkeJJjZ32QYWmCjmJsZIqBXWSKgl1kioNeY4uCXmSOf19kknpgZpdzYWqbbGNvnWZldZ1iZ3yaYGqDlmJtWoyCXlqMhF5ajIZeWo6FX1uSgWBcmHthX550YmSjbGRqpmZmcqViaXuiYWuEnmNuUo2CXlKNhl9TjohfU5GHYFSWg2FWnXxiWqR0Y1+pbWVnrGdncatkanunY22FomVwToyDX06Nh19OjopgT5KIYVCYhGJSoH1jV6d1ZV2sbmdmrmlpcK1nbHupZ2+Go2lyTouDYE6Mh2BPj4lhT5OIYlCahGNSoX5lV6h3Zl2scWlmrm1rcatrbnynbHGHoW90VImCYVSLhmFUj4hiVJSHY1SahGVWoX5mW6d5aGGqdWtqqnJudKhxcX+jcnSKnXR3X4mCY16KhGNejoZkXZSFZV2agmdfoH9pYqR7a2imeW1wpnhweqN4c4SeeXeNmHt6boiBZW2Kg2VsjoNmapODZ2qYgmlrnYBrbqB+bnKifXB5oH1zgZ1+d4mZf3qRlIB9foiAZ32KgWh8jYJpepGCanmVgWx5mYFue5yBcX6cgnODm4N2iZiEeo+UhX2Vj4aAfoB/TX6Afk59gHxOfYB6T32AeVB9gHdRfYF1U32BdFV9gXJXfoFxWn6BcF1/gXFfdoN+TnaDek52g3ZPdoJyT3aDb1B1g2tSdoRmU3aFYlV3hV9XeYVcWnuFXF19hF1gbYd9Tm2HeE9thnRPbYVvUG2FalFth2RSbolfVG+LWlZyjFVYdYxSW3iLUl58iVVhY4t+T2OKeU9kiHRQZIdvUGWHaVFliWNTZ4xcVGqQVlZtklFZcpNPXHeST199j1JiWox+UFqLe1BbiHdQXIdyUV2HbFJfimVTYY5dVWWTVldqllFacZdOXXiWTmF/k1JkUoqAUFOIflFUhnxRVYV3UleFcVNZiWlUXY5gVmKTWFlol1JccJlPX3mYUGOClVRnToWBUU+EglFQgoFSUoF9U1SDdlRXh25WW4xkWGGSXFtollZecZdTYnuWU2aElFdqTn6CUk99hFJQfIRTUnyBVFR/e1ZXhHJYW4lpWmKPYV1qklthc5NYZX2SWWmHkFxuVHaCU1R2hVRVdoZVVniDVlh7flhbgHZaX4ZuXWaKZmFujWFkd45faYGNX26Ki2NyX2+CVl9whVZfcYZXX3SEWWB4f1tjfXleZ4JyYWyGbGR0iGhpfIlnbYWIZ3KOhmp3bWuCWW1shFpsboVbbHKEXWx2gF9uenxicX93ZXaCc2l8hHBtg4RvcouDb3eSgnF7fWqBXX1rg158bYRfe3GDYXp1gWN7eX5mfX17aoF/eW6FgXdyi4F3d5GAd3yXf3iAgICAgoCAgIKAgICCgICAg4CAgYOAf4KDgH+ChIB/g4SAf4SEgX+Eg4GAhIKBgISCgH+AgYB/gIKAf4GCgH6CgoB+hIOAfYaDf32JhH99ioSAfYuEgX2Kg4J9ioKDfomBgXuAgIF7gICBfYGBgHyCgYB7hYJ/e4mDfnuNg358j4R/fJCEgHuPg4J7jYKDe4yBgnV/gIJ2f4CBeYCAgHqBgX95g4J+eYiDfXqNg317kYR9fJOEf3uSg4F5kIKDeY6BgnF/f4FyfYCAdXyAgHl+gX96gYJ+eYWDfHqLg3x8kIN8fJODfXuUg395koKCeJCBgXB+f4Bxe3+Ac3mAf3d7gX97f4N9e4WDfHuKg3t8j4N7fZODfHuVgn55lIKBeZGBgHB+f4Bxe4B/c3mAf3d6gX98foN9fYWDe32Jg3p+joN6fpODfHyVgn56lIKBepKBgHR/gIB1fIF/d3uBf3p7gn99f4N8f4WDen+Jg3p/joN7fpKCfH2Ugn58lIGBe5GBf3l/gX56foF+e32CfX19gn2AgYN7gYaDeoCKg3qAj4J7f5KCfX6Tgn99k4GBfZCAfX2Agn1+gIJ8foCCfICBg3uBhIN7gYiDe4GMg3uBj4J9gJGCfoCSgYB/kYGBf4+AfICAgnyAgYJ8gYKCe4GEg3uChoJ7gomCfIKMgn2Cj4J+gZCBf4GQgYGAj4GCgI2AfIKBgnyCgoJ8goOCfIKFgnyDh4J8g4qCfYOMgn6CjoF/go+BgIGPgYGBjoCCgIyAgX+Bg4F/goOBf4ODgX+Eg4F/hIOBf4WDgYCFg4GAhYOBf4WDgX+FgoKAhYKCgIWBg3iCg4J5hYOCeoiCgXuLgoF8jYKAfY+CgH6Pg4B+j4OBfY6Cg32NgoR9jIGFfouBhHCCgoNxhoKCc4uCgXWPgn94k4J+e5WCfnyXgn99l4OAfJWCgnuTgoR6kYGGe4+AhWiCgYRqhYGCbYiBgHGNgn52kYJ8epaCfHyZgnx9moN9fJqCgHqYgoJ4lYGFeJKAhGSAgYNmgYGBaoOBf2+Ggnx1i4J6epGCeXyXg3p9moJ7fJuCfnqagoF4mIGEd5SAg2N/gYFmfYGAan2CfXCAgnt2hYJ5e4yDeH6Tg3h+mIN5fZuCfHubgn94mYGCd5aAgWd+gYBpe4J+bXqCfHN8gnp5gYN4fYmDd3+Qg3eAloN4f5qCe3ybgn56moGCeJaAfm5+gn5veoJ8c3mDe3h7g3l9gIN3gIeDdoKPg3eBlYN4gJmCe36agn58mYGBepaAfHZ+g3x4fIN7enuDen19g3iBgoN3g4iDdoSOg3eDlIN5gZeCfH+ZgX99mIGCfJWAe35/g3p/foR6gH6EeYKAhHiEhIN3hYmDeIWPg3mEk4N7g5aCfoGXgYB/loGCfpOAeoSAhHqEgIR6hYGEeYaDhHmGh4N5h4uDeoaPg3uFkoJ9hJSCf4KVgYGBlIGDf5GAe4aBg3uHgoN7h4ODeoeGg3qHiIN7h4yDfIePgn2GkYJ/hJOBgIOTgYKCkoCDgJCAgn+BgoJ/g4KCf4WBgn+GgYF/h4GBgIeBgYCHgYGAhoGCgIWBgoCFgYOAhYCDgISAhXeDgYR4iYGDeY6BgnuSgYJ9lICBf5SAgX+TgYJ/kYGDfo+BhH6OgIZ+jICHfouAhW6EgIRvjICDcpOAgXeYgH97nIB+fp2AfoCcgH9/moGBfpeBhHyVgIZ7koCIe5CAhWaEgIRoi4CBbZKAf3OYgXx6nIF7f56Be4GfgXyAn4F+fp2BgnuagIV5l4CIeJR/g2KCgYJlh4F/a4yBfHORgXl7loF3gJqBd4OegXiBoIF7fqCBfnuegIJ4m4CGdpd/gWOAgYBngoF9bYSCenaIgnd9joJ1g5SCdISagXWDnoF4gKCBfHuggIB4nYCEdpl/f2p/gn1tfYJ7c36DeHqBg3WBh4NzhY6CcoaWgnOFnIJ2gZ+Ben2ggX95noCDd5qAfHN+g3p1fIN4enuDdoB+g3OFhINyiIyDcYiUg3OGmoJ2g56Ben+fgX98noCCeZqAeX1+hHh+fIR3gnyEdYV+hHOJhIRyi4uDcoqTg3SImYJ3hZ2Ce4GegX9+nYCDfJmAeIV/hXeGfoV2iH6FdYqBhHSMhoRzjYyEdIySg3aKmIJ5h5uCfYOcgYCAm4CDfpiAeIuAhXiMgIV3jYGFdo6EhHaOiIR2jo2Dd42Sg3mKloJ8iJmCf4WZgYGCmICDgJWAeo6AhHmOgoR5j4OEeY+GhHmPioN5jo6DeoySgnyKlYJ+iJaBgIWXgYKDloCEgZOAg3+Bf4N/hH6Cf4Z+goCHfoKAiH6BgIh+goCHfoKAhn6CgIV/g4CEf4OAhH+EgIR/hnmEfoV6i36Ee5F+g32VfoJ/ln6CgZZ+goGTfoOBkX6EgI5/hn+Mf4h+i3+Jfop/hXGFfoRyj36Cdpd+gHucfn9/n35+g59+f4SdfoCDmX6DgZZ/hn6Tf4l8kX+Le49/g2qFfoJtj35/cpd+fXqdfnqBoH55hqF+eoegfnyGnn9/gpx/g36Zf4d6ln+LeZN/gGeEf39ri398cpF/eHuXf3aEm390ip5/dYugf3eIoH97g6B/gH6ef4R5m3+Jd5d/fmqCgHxuhYB5domAdYCNgHKIkoBwjZeAcI6cgHOKoH93haF/fH6hf4J5nn+Gdpp/e3KAgXl2gIF2fYGBcoWFgW+NioFtkZGBbZCYgHCMnoB0hqGAeoCif4B7oH+Fd5x/eH1/g3aAfYNzhX2DcIyAg26RhoJsk46CbZKWgW+OnYF0iKGAeYKigH99oYCEeZ1/doh/hHSKfIRyjnyEcJJ/g26VhYNtlo2DbpSVgnCQnIF1iqCBeoWhgH+AoICDfJx/dZF/hHSSfoRylH6EcZaBhG+Xh4Nvl46DcZWVgnORmoJ3jJ6BfIefgYCCnoCEfpuAdpaAhHaXgIR0mIGEc5mEhHOZiYNzl46DdZWUgneRmYJ7jZyBfoidgYKEnICFgJmAeZiAhHiYgYR4mYOEd5mGg3eYioN4lo+DeZSTgnuQl4J+jZqBgYmagYOFmYCFgpaAg3+Be4N/hHuCgIZ7goCHe4KAiHuBgId7goGGe4KAhXyDgIN8g4CDfYSAgn6EgIJ+hXuEe4V8i3uDfZF7gn+Ve4KClnuBg5V7goSSe4ODjnyFgot9h4CJfYl/iH2Kf4d+g3WFe4J3j3uBe5h7f3+de36En3t9h557fomafICHlnyEhJJ9h4GQfYp/jX6NfYx+gHCGe35zkHt8eZh7eoGee3iIoHx3jaB8eI+efHuMm3yAiJh9hIKVfYl+k36Ne5F+fG6EfHpzjXx3e5R8dISYfHKNm3xxk519cpSdfXWRnX16ipx9gIOafYZ9mH6LeZV+eHKCfXZ3h31zgIt9cIqPfm2Tk35smZd+bZmafXCUnX12jZ5+fISefoN+nH6IeZl+dXuAf3OAgX9wiIN/bJGGf2mZi39onZF/aZyXfm2WnH5yjp9+eYagfoB/n36Gepx+c4d/gHGLfoBukX6Aa5iBgGiehoBnoI2AaJ6Vf2yYm39xkKB/eIihf3+BoH+Fe51/cZN/gXCVfIFtmnyBa55/gWiihYFoooyBaZ+UgG2Zm4BykaCAeYqhf3+DoX+Efp1/cpx/gnGefYJvoH6CbaKAgmukhoJro42BbZ+UgXCZmoB1k5+Ae4yggICFn4CFgJx/daF/gnSif4Jyo4CCcaSDgnCkiIJwoo6Bcp6UgXWZmYF5k52Afo2egIKHnYCGgpqAeaOAgnijgYJ3o4KCdqOFgnaiiYJ2oI6BeJyUgXqXmIF9kpuAgY2cgISIm4CHhJiAgoCBeIKAhHiCgIZ4gYCHeIGBh3iBgYZ4gYGFeIKBg3mCgYJ6g4CBe4SAgHyEgIB9hH2EeIN+iniCf5B4gYGTeICDlHiAhZJ4gYWPeYOFi3qFhId6h4KFe4mBg3yLgIN9gXqFd4B7j3d+f5Z4fIObeHuInHh7i5p5fY2WeYCMkXqDiY17h4WKe4uCiHyPf4d9fHaGeHp5kHh4f5h4doadeHWOnnl0k515dpWZenqTlXp/jpJ7hYiPfIqDjXyPf4x9dnaFeXV6jXlygpR5cIuYeW6Vmnptm5l6b52YenOal3t5k5V7gIuUfIeEkn2NfpB9cnqDenB/iHptiIx6apKPe2ickntno5N7aaOVe26flnt0lpd8fI2XfIOEl32KfpV9b4OBe22IgnxqkYR8Z5uHfGSjinxjqI18ZaiSfGqilnxwmZl9eI+bfYCFmn2Hfph+bY9/fWuTfn1omn59ZaKAfWOphH1irIp9ZKqQfWijln1vmpp9d5Cdfn+HnX6GgJp+bZt/fmyefH5po3x+Zql9fmStgn5jrYh+ZaqQfmqjln5wm5t+eJGefn+Jnn6Fgpx/cKR/f26mfH9sqXx/aa1+f2iug39orYl/aqmQf26jl390m5x/epKef4CKnn+GhJt/dKp/f3Orfn9xrH5/b66Af26uhX9urIp/cKeRf3Shl394mpt/fZOdf4KMnX+HhZqAeqqAf3mrf393q4B/dquCf3Wqhn92qIx/d6SRf3qfln99mJl/gZKbgIWMm4CIhpiAgYCBdIGAg3SBgIV1gYCGdYCBhnWAgYV1gYGDdoGBgXaCgYB4g4F/eYSAfnqEgH57gX+DdIGAiXSAgY51f4KQdX6EkXV/ho91f4eLdoGHh3eEhoJ4hoSAeYmCfnqLgX57fX2FdHx/jXR7gpR1eYaYdXmKmHV5jpZ2e5CRd36PjHeCjYd4homDeouGgXuPgoF8d3yFdXZ+jnV0g5Z1coqadXGRmnZxl5h2dJqTd3iZjnh9lYp5hI+HeoqJhnuPhIV8cX2FdW+AjXZth5N2a5CWdmqZl3dqoZV3bKSSeHGij3h4nI15f5SLeoeMinuOhYl8bIGDd2qFiXdojY13ZZiPd2Oij3hjqY94ZquPeWuojnlyoY56e5ePe4ONjnyLhY59aYmBeGeNhHhkloV4YaCHeV+qiHlfsIl5YbGLemesjnpuo5B7d5mSe4CPknyIhpJ9aJOAeWaYf3ljn395YKiAel6wgnpetIV6YLOJemWujnttpJJ7dpqVfH6Pln2Gh5V+aZ5/emiifHplqHt7Yq58e2C0f3tgtoN7YrSJe2etj3xupJR8dpqXfX+QmH6GiJd+bad+e2yqfHtprnp7Z7J7fGW1f3xltYR8Z7KKfGyskH1yo5V9eZqYfoCRmX6GiZh/dK1/fHKufHxwsHt8brN9fG20gHxts4V9bq+LfXKpkX13oZZ+fZmZfoORmX+Iiph/e61/fHqufXx5r318d7B/fHawgn11rod9d6qMfXqlkX59npZ+gpeYf4aQmH+JipeAgICBcYCAgnGAgIRxgICEcYCBhHGAgYNygIGCcoCBgHOBgX50goF8doOBfHeEgHx5f4CCcX6Bh3F9gotxfYONcXyFjXJ8hopyfoeGc3+IgnSCh311hYZ6doeEeHiKgnh5eYCEcXmBi3F3hJBxdoeTcXaLk3J2j5BzeJGLc3uShXR/kIB1hI18d4mJeniNhnl6coCEcXGCjHFwhpJyb4yVcm6SlXJumJFzcZyMdHWdh3V7moJ2gZV+d4iPfXmOinx6a4KEcmqEi3JpipFyZ5KTc2aaknNnoo90aaeLdW6nhnV1o4N3fZyBeIaUgHmNjYB6ZoWDc2WJiXNjkIxzYZmOdGCjjXRgq4p1Y6+HdWiuhXZwqYR3eaCEeIKXhHqLjoV7Y4uCdGGPhXRfl4Z0XaGHdVyqhnVcsoV2X7WEdmSzhHdsrIV4dqOHeX+YiHqIj4l8YpSAdGGYgXVfn4F1XKiAdluxgHZbt4F3XriCd2O1hXhrrYh5dKOKen6ZjHuHj418ZZ1/dWSgfnZipnx2X658d121fHdduH54YLiCeGW0hnltrIp6daKNe36Yj3yGj5B9a6R/dmqnfHdorHp3ZbF6d2O2e3hjuH55ZraDeWqxiHpxqox7eKCQfICXkn2Hj5J+dKl+d3KrfHdwrnp4brJ6eGy0fHlstYB5brKEenKtint3po58fZ6SfYOWk36JjpN/fap/eHyrfHh6rXt4eK97eXewfnl2r4F6d62Ge3qoi3x+oo99gpuSfoeUk3+LjZOAf4CBbH+Agmx/gIJsf4CDbH+Bgm1/gYFtf4GAboCBfm+AgXxwgYF6coKBeXSDgXl2fIGCbHyBhWx7godse4OIbXqEh217hoVue4eBbn2IfHCAiHdxgod0c4WFcnSIhHJ2doKDbHWDh2x0hIttdIeMbXOKi210johudpGDb3mSfXB9kndygZBzc4aMcXWLiXF3boODbG2FiW1sh41tbIuObWuRjW5sl4lvbpuDb3KefXF4nXhyfpl0dIWUc3WMj3N3ZoWDbWaHiW1lio1uZJCObmOYjG9koIdvZ6WCcGyofHFzpnhze6F2dIObdXaLlHZ4YYeDbmCJiG5fj4tuXpaLb12fiG9ep4RwYa1/cWeve3JurXl0d6d4dYGfeHeJlnl5XouCbl2OhW9blIdvWpyGcFmlhHBaroBxXbN9cmO0e3NrsHp0dal6dn6gfHiIl356XpCBb12Tgm9bmYJwWqKBcVmqf3FZsn1yXbZ7c2K1e3RqsHx2dKl+d32ggHmHl4J7YpWAcGGZf3Bfn35xXaZ9cVyue3Jcs3tzX7Z7dGW0fXVsr393daeCeH6ehHqHlYZ8apt/cWiefXFmo3tyZKl6c2OveXNjs3p0ZbN8dWqxf3dxq4J4eKSFeoCbiHyIlIl9dJ5/cnOhfHJxpHpzbql5dG2teXVsr3t2bq9+d3KsgXh3p4V6fqCIe4SZin2KkYt/f59/c36hfHR8pHp0eqd5dXipenZ3qn13eKqAeHumhHp/ooh7g5yLfYiVjX6Mj42Af4CAZX+AgGV+gIBlfoCAZn6BgGZ+gX5nfoF9aH+Be2l/gXlqgIF3bIGBd26CgXdxeoKBZXqCgWV5goJmeYOCZnmEgGZ5hX1neoZ5aHuHdGl9iHBrf4dtbYKGa2+FhGtxc4OBZXOEg2ZyhIRmcoaDZnKIgWdyjH1odI94aXaRcmp6kW1sfpBpbYKOZ3CGi2hya4WBZmuFhGZqh4VmaomFZ2qNgmdrkn1obZd3aXCacWp1m2xse5poboGWZ3CHkmhzY4aCZmOHhWdjiIZnYoyFZ2KSgmhjmX1pZp92amujcGtxpGtteKFob4CdaHGHl2pzXYaCZ12HhWddioZoXI+FaFyWgWlenntqYaV1a2apb2xtqWtudqZqcH6hanKHm2x1WoeCaFqIhWhZjIVoWZKEaVmaf2paonprXql0bGOscG1rrG1vdKhscX2ibXSGm3B2W4eBaFuKg2hajoNpWZWBalmcfWtapHhsXap0bWOtcW9rq29xdKdwc32hcnWGmnR4YImBaV+LgWlekIBqXZd+a1yee2xdpXdtYKl0b2Wrc3BtqXNydaR0dX6edneHl3l6aIuAamiNf2tmkn5rZZh8bGSeeW1ko3dvZ6d2cGundnJypXd0eaB5d4Gae3mJlH18dIx/bHOOfWxxknxtb5d6bm6deG9uoXhxb6N4cnOieXR4oHt3fpt9eYWWgHuLkIF+gY1/boCPfW5+kntvfJZ5cHqaeXF5nXlzep57dXydfXeAm395hZeCe4mShH6OjYWAfoCAW36Af1t+gH5bfoB9W36AfFx+gXtdfoF5Xn6Bd2B/gXVif4F0ZICBc2aAgXRpeYJ/W3mBfVt5gXtbeYJ5XHiCdlx4g3NdeYVvX3qGamB7hmZifYZjZH+FYmeBhGNqcoN/W3KDfFtyg3pccoR3XHGFc11yh25ec4ppX3SMZGF3jV9jeo1cZX6MW2iCiV1qaoV/XGqFfVxqhHpcaoV3XWqHcl1ri21ebY9mX2+TYGFzlVtjeJVZZn2TWGiDj1trY4V/XGOEflxjhHxdY4V4XWSIc15ljW1fZ5NmYGuYX2JwmlpkdppYZ32YWGqDlFttXYOAXV2CgF1dg35dXoR7Xl6IdV9gjm5gY5VmYWeaX2NtnVtldZ1ZaHyaWWuEll1uWn+BXVp/gV5agIBeW4N9X1uHd2Bdjm9hYJVoYmWaYWRsnV1ndJxban2aXG2FlWBxW3qBXlt7gl5bfYFfW4F+YFyGeGFdjXFiYJNpZGaYZGZsmmBpdZpfbH2XYXCGk2RzYHaBX193gmBfeoFgX359YV+EeGNgi3JkY5FsZmiVZ2lvlmRsd5Vkb3+SZnOHj2l2aXOAYWh1gGJneH9iZn18ZGaCeGVniHNnaY1vaW6Qa2x0kWpve5BqcoKObHaJim95dHKAZHRzf2Ryd35lcXt7ZnCBeGhwhnVqcopybHWMcG96jW9ygIxwdoaJcnmMh3R9gXJ/aIB0fmh/d31pfXt7anx/eWx7hHdufId1cH6JdXOCiXV2hoh2eYqGeH2PhHqAgICAgYCAgIGAgICBgICAgYCAgIKAgIGCgICBgoCAgoOAgIKDgICDgoCAg4KBgIOBgICAgYCAgIGAgIGBgH+BgYB/goGAf4SCgH6FgoB+hoOAfoaCgH6HgoF+h4GBfoaBgX2AgIF+gICAfoGAgH6CgIB+g4F/fYaBf32Ign99iYJ/fIqCgHyKgoF7iYGBfIiBgXqAf4F6f3+AfIB/gH2AgIB9goF/fIWBf3yIgn58i4J+e4yCf3qMgoB6i4GBeoqBgXd/f4F4fn+Aen1/gHx/gH98gYF/fISBfnyIgX58i4J+e42CfnqNgn95jIGAeYuBgXZ/f4B3fX+AeHx/gHt9gIB9gIF/fIOBfnyHgX57ioF+e42CfnqOgX95jYGAeYuBgXV/f4B2fX+AeHx/gHp8gH99f4B/fYOBfnyGgX57ioF+e42BfnqOgX95jYGAeouAgXZ/f4F3fX+AeX1/gHt+gIB9gIB/fYOBf3yHgX97ioF/eo2Bf3qOgYB6jYGAe4uAgHl/gIB5foCAen6AgHx/gIB9gYF/fIWBf3uIgX97ioF/e4yBgHuNgYB7jIGAfIqAf3uAgH97gIB/fICAf3yBgX99hIF/fIaBf3yJgYB7i4GAe4uBgHyLgYB8ioCBfYmAf3yAgX98gYF/fYKBf32DgX99hYF/fIeBf3yJgYB8ioGAfIqBgH2KgIF9iYCBfoeAfn2BgX59goF+fYOBfn2EgX99hoF/fYeBf32IgYB9iYGAfYmBgH6IgIF+h4CBf4aAgH+AgoB/gYKAf4KCgH+CgoCAg4KAgIOCgICDgoCAg4KBf4OCgX+DgoGAg4GBgIOAgXuBgYF7g4GBfIWBgX2HgYB+iIGAfomBgH6JgoB+iYKBfYmCgn2JgYJ9iIGDfoiAgnWBgYJ2hIGBeIeBgHqKgYB7jIF/fY2Bf32OgX98j4KAe46CgXqNgYJ6jIGDe4uAg3CBgIJxg4CBdIWAgHaIgX95i4F+e46BfnyRgX57koF/epKBgHiRgYF4j4GDeY2Ag22AgIJugICBcYKAf3WEgX54iIF9eoyBfXuQgX16koF+eZOBf3eTgYB3kYGCd46Agmx/gIFtfoCAcH6Af3SAgX14hIF8eomBfHuNgXx6kYF9eZSBfneUgYB3koGBd4+AgW1/gIFufYB/cXyAfnV9gX14gYF8eoaBfHuMgXx6kIF9eZOBfniTgYB3koCBd4+AgHB/gIBxfIF/dHyBfnd9gX15gYF9e4aBfHuLgX17j4F+epKBf3mSgYB4kYCBeY+Af3V/gX92foF+d32Bfnl/gX17goF9fIaBfXyLgX57joF+e5GBf3qRgYB6kICBeo6AfnqAgn56f4J+e4CCfnyBgn19hIJ9fYiCfn2LgX58joF/fI+BgHuPgYF7joCBe4yAfX2Agn19gYJ9foKCfX6Dgn1+hoJ+fomCfn6LgX99jYF/fY6BgH2NgYF9jICBfYqAfX+Bgn1/goJ9f4OCfX+Fgn1/h4J+f4mCfn6LgX9+jIGAfoyBgH6MgYF+ioCBfomAgX+BgYF/goGBf4OBgX+EgYGAhICBgISAgYCEgYGAhIGBgIOBgn+DgYKAhICCgIOAg3qCgYN6hoCCe4mAgn2MgIF+jYCBf4yAgX+MgIJ+i4GCfoqBg32JgIR9iYCFfYmAhHODgIN0iICCdo2AgXmQgIB8koB/fpKAgH6SgIF9kYCCe5CAg3qPgIV6jYCGeoyAhG2DgINvh4CBcoyAf3eQgH57koB9fZSAfX2VgH58lYCAeZWAgniTgIR3kYCFd49/g2mBgIJshYCAcIiAfnaLgHx6j4B7fZKAe32VgHx7l4B+eJiAgHaWgIJ1lICEdZF/gmqAgIFsgYB/cYKBfXaFgXt7ioF6fY+Ben2TgXt7l4F8eJiAf3aYgIF0loCDdJN/gW1/gYBvfoF+c3+BfHiBgXp7hYF5fYuBeX2RgXp7lYF8eZiBfneYgIB1loCCdZOAf3J/gn50fYJ9d32Ce3p/gnp9hIJ5fomCeX6PgXt8lIF8epeBfniXgIB3loCCdpOAfXh/gn15foJ8e36Ce32Agnp/hIJ6gImCen+Ognt9k4F9e5WBf3qWgYB5lICCeJGAfH6Ag3x+f4N7f4CDe4CCg3uBhYJ7gYqCe4COgn1/koF+fZOBf3yUgYF6koCCepCAfIKAg3uCgIN7goKDe4OEg3uDh4J8goqCfIGOgn6AkIF/fpGBgH2RgYF8kICCfI6Ae4SAg3uEgoN8hIODfISFg3yDiIJ9g4qCfYKNgn6Bj4F/f4+BgH6PgYF+joCCfYyAgn+Bf4J/g3+Cf4R/gYCFf4GAhX+BgIV/gYCEf4KAg3+CgIN/goCDgIKAg3+DgIN/hHqDf4N7iH+DfIt/gn6Of4J/jn+CgI5/goCMf4N/in+Efol/hX6Jf4Z9iH+HfYh/hHSEfoN1in6CeI9+gXyTfoB/lH+AgZR/gIGTf4J/kX+DfY9/hXuOf4d6jX+Ieox/g26Df4Jxin+AdY9/fnuTf31/lX99gpZ/fYGWf39/ln+Be5V/hHiTf4Z3kn+Ido9/gmyCf4Bvh39+dIt/fHuPf3qAkn95g5V/eoKXf3x/mH9+eph/gXeXf4R0lX+HdJN/gG2BgH9wg4B8doWAenyIgHiCjYB3hJGAd4OWgHl/mYB8epp/f3aaf4J0mH+Fc5V/fnKAgX11f4F7eoCBeH+DgXaDiIF2hY6AdoOUgHh/mIB7e5uAfnebgIF0mX+Ec5Z/fXl/gnt7fYJ6f36Cd4OAgnaFhYF1hoyBdoSSgXiAl4B7fJqAfnmbgIF2mYCDdZZ/e4B/g3qCfoN5hH6Dd4aAgnaHhYJ2h4uCd4WRgXmCloF7fpmBfnuZgIF4mICCd5WAeoZ/g3qHf4N5iH+DeImCg3eJhoN4iIuCeYaQgnqDlIF9gJeBf32XgIF7loCCeZOAeoqAhHqLgIN5i4GDeYuEg3mKiIN5iYyCeoeQgnyEk4F+gZSBgH+VgYF9k4CCe5GAe4yAg3qMgYN6jIODeouFg3qKiIJ7iYyCfIePgn2FkYF/gpKBgICSgYF+kICCfY6Agn+BfYJ/g32CgIR9gYCFfYGAhX2BgIV9goCEfYKAg32CgIJ+g4CCfoOAgn+DgIJ/hHyDfYN8iH2Dfox9gn+OfYKBj32Cgo19goKLfYSBiX2FgId+hn+Hfod+hn6IfoZ+g3eEfYJ4i32Be5B8gH+UfX+ClX2AhJN9gYSRfYKCj36Ff41+h32Mfol7i36Leop+gXKEfYB1i31+epB9fX+UfXyEln18h5Z9fYeVfX+Dk36Cf5J+hnuRfoh4kH6Ld45+f3CDfX50iH18eox+eYGQfniHkn53ipR+eYmVfnuFln5/f5Z+g3qWfoZ2lH6JdJJ+fXOBfnx3hH55fYZ+doSJfnWKjX50jJB+dYuUfniGl358f5l+gHmZfoR1mH6Hc5V+e3mAf3p9gH93goF/dIiDf3KNh39yjo1/c4yTf3aGl395gJp/fnqbf4J1mn+Fc5d/eYF/gXiEfYF2iH2BdI2AgHKQhIBxj4uAcoyRgHWHl395gZp/fXubf4F3mn+EdJd/eIp/gneLfYJ1jn2CdJB/gXKShIFykIqBc42RgHaIloB5g5qAfX2bgIB5mX+Dd5Z/eJB/gneRfoJ2kn6CdZOBgnSThYJ0kYuBdo6RgXiJlYF7hJiAfoCZgIF8mICDeZWAeZSAg3iVf4N3lYCCd5WDgnaUh4J3kYuBeI6QgXqKlIF9hpaAf4KWgIF+lYCDfJOAepWAgnqVgYJ5lYKCeZSEgnmTiIJ6kIuBe42PgXyKkoF+hpOBgIOUgIKAkoCDfZCAgoCBe4KAg3uBgIR7gYCFe4GAhXuBgYR7gYGDe4KAgnyCgIF8g4CBfYOAgX6EgIF+g32De4N+iHuCf4x7gYGOe4GCjnuBg4x7goOJe4SCh3yFgYV8h4CEfYl/g36KfoN+gnmEe4F7i3uAfpB7f4KTe36Fk3t/h5J7gIiPfIKGjHyFg4l9iICIfYt9h32NfId+f3aEe355i3t8fpB7e4STe3qJlHt6jJN7fIyRfH+Jj3yDhY59h4CNfYp8jH2NeYt+fHaDe3p5iHt4gI18doePfHWOkXx1kZF8d5GSfHqMknx/hpJ9g3+RfYh6kX6Ld49+eXmBfHh9hHx1hIZ9c4yJfXGSi31xlY19c5SQfXaOkn17h5R9gH+VfYV5lH6JdZN+d4CAfXaDgH5zioB+cJGCfm+XhX5umIl+cJaOfXOQk314iJZ+fYCYfoJ5l36GdZV+dol/f3WMfX9ykXx/cJZ+f26agn9tmod+b5eNfnKQk353iZd+fIGZfoF7mX6FdpZ/dpJ+gHSUfIByl3uAcJp9gG+cgX9um4d/cJeNf3ORk393ipd/fIOZf4B9mX+EeZZ/dpl/gHWafIB0nHyAcp1+gHGdgoBxm4eAc5eOgHWRk395i5d/fYWYf4B/mH+De5V/eJ1/gXedfoF2nn6BdZ6AgHWdg4B1moiAdpaNgHiRkoB7jJWAfoaWgIGBloCDfZOAe56AgXqef4F5nYCBeZ2CgHibhYB5mImAepWNgHuQkIB+i5OAgIeUgIKDk4CDf5GAgYCBeYGAg3mBgIR5gYCEeIGAhHmBgYN5gYGCeYKBgXqCgIB7g4B/fISAf3yEgH99gn6CeIF/h3iBgIt5gIKMeYCDjHmBhIp5goWHeoOEhHqFg4F7h4GAfImAf3yKf399gHyDeH99inl+gI95fYSReX2HkXl9io95f4uMeoKKiHqFh4V7iIODfIuAgn2OfoJ9fHqEeXt9inl5gY95eIeSeXeNknl4kZB6epKNen6PinuCi4h7h4WHfIuAhn2PfYZ9eHqDeXd+iHl1hIx6c4uOenKTj3pyl456dZiNe3mUjHt+jot8g4eLfIiAi32Ne4p9dX6CenSBhHpxiIZ6b5GIe26ZiXtunYl7cJ2Ke3SYjHt5kI18f4iPfIWAj32Keo5+c4SAe3KIgHtvj4B7bZeBe2uegnxroYV8baCIfHGajHx2ko98fIiRfYKAkn2HepF+co1/fHGRfXxul3t8bJ18fGqifnxqpIJ8bKGHfW+bjH11kpF9e4mUfYCBlH6Fe5N+c5Z+fXKZe31vnXl9baJ5fWulfH1rpYF9baGHfXCbjX11kpJ+eoqVfoCDlX6EfZR/dZ5+fnSge35yonl+cKV6fm6mfX5upIJ+cKCIfnOajX53k5J+fIuVfoCElX+Ef5R/eKJ+fnejfH52pHt+dKV8fnOlf35zooN+dJ6IfneZjX96kpF/foyTf4GGlH+EgZKAfKN/fnujfX56o31+eaN+fniigH94n4R/eZyJf3uXjX99kZB/gIySf4KGkoCEgpCAgYCBdoGAgnaAgIN2gICEdoCBhHaAgYN3gYGBd4GBgHiCgX55g4B9eoOAfXuEgH18gH+CdoCAhnZ/gYl2f4KLdn+Eind/hYh3gIaFd4KFgXiEhH55hoN8eoiCe3uKgHt8fX6Ddn1/iXZ8go12e4WPd3uJjnd7jIx3fY2IeICNg3iDioB5h4d+eouEfXuOgX18eX2Dd3h/iXd3g453dYmPd3WOj3d2k4x4eJWJeHyUhXmAkYJ6houAeouGgHuPgoB8dH6Dd3OAiHdyhot3cI2MeG+VjHhwm4p4cp2HeXebhXl8loR6go+De4iIhHyNgoR9cYCCeHCEhXhui4Z4bJOHeGubhnhroYV5baOEeXKghHp4moV6fpGGe4WJh3yLgoh9b4aAeG6KgXlskYF5aZmAeWihgHlopoB5aqeCem6jhHp0m4d7e5KJfIKKi3yIgot9b45/eW6SfXlrmHt5aaB6ememe3pnqn16aamAem2khHtznIh7eZOLfICKjX2Fgo5+cZd+em+aenptn3h6a6R3emmpeHtoq3t7aqmAe26jhXxzm4p8eZONfX+Kj36Eg49+dJ5+e3OgentxpHd7bqd2e22qeHtsqnt8bqeAfHGihnx1mot9epKOfX+LkH6EhJB/eaJ+e3ikent2pnh7dKh3fHKpeXxyqH18c6SCfHWfh315mYt9fZKOfoGLkH+EhY9/fqN+fH2ke3x8pXl8eqZ5fHmle3x4pH59eaGDfXqch359lot+gJCNf4KKjn+EhY6AgICBc4CAgnOAgINzgICDdICBg3SAgYJ0gIGAdIGBfnWBgX12goF8d4OAe3mDgHt6f4CCc36AhXR+gYd0fYKIdH2Eh3R+hYV0f4aCdYCGfnaDhnp3hYV4eIeDdnmJgnd6e3+Cc3qAh3R5gop0eYWLdHmIi3R5jIh1e46DdX6OfnaBjXp3hYt3eImHdnmNhHd7dn+DdHWAh3R0hIt0c4iMdHOOi3V0k4h1dpeDdnmXf3Z+lXt3hJF5eImMeHqOh3l7cX+CdHCCh3Rvhol0bY2KdW2UiHVum4V1cJ+BdnSffnd6nHx4gJZ7eYeQe3qMiXx7bYGCdWyEhHVrioZ1aZKFdWiahHZpoYF2a6V+d3ClfXd2oXx4fZp9eYSSfnuKi398a4WBdWqJgXVpj4F2Z5eAdmWgfnZmp3x3aKp7d2yofHhyo315ept/eoGTgXuHi4N8bIt/dmuOfnZplXx2Z516d2WkeXdlqnh3Z6x5eGupe3lxo355eJuBe3+ThHyFi4Z9b5J+dm2Ve3drmnh3aaF2d2endXhnq3Z4aax5eWyofHlyooB6eJqEe36ShnyEioh+c5h+d3KaeXdwn3Z4bqR0eGyodHhrqnZ5bap5eXCmfXp0oIJ7eZmGfH+RiH2Eiol+epx+eHieeXh2oXZ4dKR0eXKndHlyqHd6cqZ6enWjf3t4nYN8fJaHfYCQiX6Eiop/gZ1+eYCeenl+oHd5fKJ1enqkdnp5pHh7eaJ8e3qegHx9mYR9gJSHfoKOiX+FiYqAgICAb4CAgW9/gIFvf4CCcH+AgXB/gYBwgIF/cICBfXGBgXtygYF6dIKBeXaDgHl3fYCBb32Ag299gYRwfIKFcHyDhHB8hIFwfYZ9cX+GeXKBhnVzg4ZzdIWEcXaHg3F4eYCBcHmAhHB4goZwd4SGcHeHhXB4ioJxeY19cXyPeHJ/jnNzg41wdYeKb3aKh3B4dICCcHOBhXByg4dwcoeHcHGMhXFykYFxdJV8cneXd3N8l3N0gZRwdYaQb3eLjHB5bn+CcG6BhXBthIZxbIqGcWyQg3Fsl39yb516cnOfdXN4nnJ0fptxdoSWcXeKkHJ5a4CBcWqChHFphoRxaI2DcWeVgHJonXxyaqJ3c26ldHR0o3J1e59ydoKZc3iIknV6aYGBcWiEgnFniYFxZZB/cmSZfHJloXhzZ6Z1c2uoc3RxpXN2eKB0d4CadnmGk3h7aoSAcmmHf3JnjH5yZZR7c2SceHNko3V0ZqhzdGqoc3VwpXR2d6B2eH6ZeXqFknt7bYd/cmyKfXJqkHpzaJd3c2eedXRnpHN0aKdzdWyndHZxo3Z3d555eX6XfHuEkH58c4t+c3KOe3Nwk3d0bpl0dGyfc3Vro3J2baVzdm+kdXd0oHh5eZt8en+Vf3yEjoF+e45+dHqReXV4lHZ1dZlzdXOecnZyoXN3c6F1eHWgd3l4nHt6fJd+fICSgX2EjYN/g5B+doKSeXaAlHZ2fZh0d3ubc3d6nXR4ep13eXubenp9mH18gJSAfYOPg3+Gi4SAf4CAaX+AgGp/gIBqf4CAan+Af2p/gX5qf4F8a3+Be2yAgXltgYF3b4GBd3GCgXdzfYCAanyAgGp8gIBqfIF/anyCfmp8g3trfIV3a32Gc2x/hm9ugYZscIOFa3KFhGt0eICAaniAgGp3gYBqd4J/aneFfWt3iHlreIt0bHqNb219jmpugI1ncIOLZnKGiWd0c3+AanJ/gWpygYBqcYN/a3GHfGtyjHdrc5FybHaUbG16lWhvfpRlcYOSZXOHjmZ1bn6Aam1+gWttgIBrbIR+a2yJe2ttkHVsb5ZwbXKaam52m2ZvfJpkcYKXZXOHk2d2anyBa2l9gWtpgIBraIR+a2iLeWxpknRsa5lubW6daW5zn2ZweZ1lcoCaZnSGlWl3aHqBa2h7gWtnf4BsZoR9bGaMeGxmlHJtaJptbmyfaW9xoGdxeJ5nc3+aaHWFlWx4aXiAbGl6gGxofn5sZoV7bWaMdm1mlHFuaJptb2ueanBxn2hyd5xpdH6Ya3eElG95bXeAbWx6fm1rfnxtaYV4bmiMdG5ok3BvapltcG2ba3JynGt0eJltdn6Vb3iEkXJ7dHh/bnN6fG5xf3pvb4V2b22Lc3BtkXBxbpZucnCYbnR1mG91epVxeH+Sc3qEjnZ8fHl+cHt7e3F5f3hxd4V1cnWKcnJ0j3FzdJNwdHaUcXZ5k3J4fZF1eoGOd3yFi3p+hXt+c4R8e3OCgHd0f4R1dH2Jc3V7jXJ2e49zd3yQdHh+j3Z6gI14fIOLe36GiH2AgICAgICAgICAgICAgICAgICAgICAgICBgICAgYCAgIGAgICBgICBgYCAgYGAgIGAgICAgICAgICAgICAgICBgICAgYCAgIGBgICBgYB/gYGAfoKBgH6CgYB+g4GAf4OAgICAgICAgICAgICAgICBgICAgYCAgIKAgH+CgYB+g4GAfYOBgHyEgYB8hIF/fYSAgH+Af4B/f3+AgICAgICAgICAgYCAgIKAgH+DgIB9hIGAe4WBgHqFgX96hYF/e4SAgX6Af4B+f3+Af39/gH9/f4CAgYCAf4KAgH6DgIB8hYCAeoaAgHmGgX95hYB/eoWAgX1/foB9f36Afn5/gH9/f4B/gH+Af4F/gX2Df4F6hYCBeYaAgHiGgIB5hoB/eoWAgXuAfoF8f36AfX9+gH5/foB/gH6BfoB+gnuDf4N5hYCCd4aAgXeGgIB4hoCAeoSAgnqAfoJ6f36Be39+gX2AfoF9gH6Ce4F+hHmDf4R3hX+Dd4aAgneGgIF5hYCAe4OAgnmAfoJ6f36CeoB+gnuBfoN6gn6EeYN+hHeFf4V2hoCEdoaAgneFgIF5hICAe4KAgnmAf4J5gH+DeYF/g3mCf4R5g3+Ed4V/hHaFf4R2hoCDd4WAgniEgIF6g4CAfIKAgXmAf4F5gX+CeYJ/gniDf4N4hH+Dd4WAg3aFgIN2hYCCd4SAgXmDgIB6goCAfIGAgHmBgIB4goCAeIOAgXiEgIF3hICCd4WAgneEgIF3hICBeIOAgHqCgIB7gYCAfYCAgICAgYCAgYGAgIGBgICBgYCAgYGAgICBgICAgYCAgIGAgIGBgICBgYCAgoGAgIKAgH6BgYB+gYGAf4KBgH+CgYCAgoGAgIKBgH+CgYF+goGBfYOBgX2DgYF9hIGBfoSAgXyBgIF8goCAfYKAgH6DgIB/hICAf4SAgH6FgYB8hYGBe4WBgXqGgYF6hoCBe4aAgXmAgIF6gYCAe4KAgH2DgIB+hICAfYWAgHyHgIB6iIGAeIiBgXeIgYF4iICBeYeAgneAf4F4gH+AeYCAgHuBgH98g4B/fIWAgHqHgIB4iYCBdoqAgXWKgIB2iYCAd4eAgnWAf4F2f3+BeH9/gHmAf4B6gn+AeoSAgHiHgIF2iYCBdYqAgXSKgIF1iYCAd4iAgnR/f4J1fn+Bd35/gHh/f4B5gX+BeIN/gneGgIJ1iYCCdIqAgnSKgIF1iYCAd4eAgnR/f4J1f3+Cdn9/gXeAf4F3gX+CdoN/g3WGgIR0iICDdImAgnSJgIF1iICAd4aAgnWAf4J1f3+CdoB/gnaBf4N2gn+DdYR/hHSGgIR0iICEdImAg3WIgIF2h4CAeIWAgnaAgIJ2gICCdoGAg3aCgIN2g4CEdYWAhHSHgIR0h4CDdYeAgnaHgIF3hYCAeYSAgHeAgIF3gYCBd4KAgneDgIJ2hICDdYaAg3WGgIN1h4CCdoaAgXeFgIB4hICAeoOAf3iAgX94gYGAeIOBgHeEgYF3hYGBdoWBgXaGgYF2hYCBd4WAgHiEgIB5g4B/e4KAgH+AgYCAgYGAgIKBgICCgYCAgYGAgIGBgYCBgYGAgYGBf4GBgX+BgYF/goCBgIKAgX2BgYF9g4GBfoSBgX+EgIF/hICBf4SBgX+DgYJ+g4GCfYSBgn2EgYJ9hYCCfYWAgnmBgIF6g4CBe4WAgH2GgIB+hoCBfoaAgX2GgIJ7h4GCeYeBg3mHgIN5h4CDeoeAgnWBgIJ3g4CBeYSAgHuGgIB8h4CAfIiAgHuJgIF4ioCCdouAgnWKgIJ1ioCCdomAg3OAgIJ0gYCBd4KAgHmEgH97hoB/eoiAgHiLgIF2jICBc42AgnKNgIJzjICCdIqAg3KAgIJzgICBdYCAgHeCgH95hIB/eIiAgHaLgIF0jYCBco6AgnGOgIJxjYCCc4uAg3J/gIJzf4CBdX+AgHaAgIB3g4CAdoaAgXWKgIJzjYCCcY6AgnGOgIJxjYCBc4uAgnN/gYJ0f4GBdX+AgXaAgIF2g4CBdYaAgnSJgINyjICDcY2Ag3GNgIJyjICBc4qAgnWAgYJ1f4GBdn+BgXaBgYF2g4GCdYaAg3SJgINzi4CDcoyAg3KMgIJzioCBdYiAgXeAgYF3gIGBd4GBgXeCgYJ2hIGCdYaBg3WIgYN0ioGDdIqAgnSKgIF1iICAdoeAf3mAgoB5gYKAeYKCgXiDgYF3hYGCdoeBgnaIgYJ1iYGCdYmBgXWIgIB2hoCAd4WAfnqAgn56gYJ/eoKCf3mEgoB4hYGAeIaBgHeHgYB2h4GAd4eBgHeGgIB4hYB/eYOAgX+BgIF/gYCBgIKAgYCCgIGAgoCBgIGAgYCBgIGAgYCBgIGAgX+BgIJ/goCCgIKAgnyBgIJ9hICBfoWAgX+GgIF/hYCCf4SAgn+EgIN+g4CDfYSAhH2EgIR9hYCEfYWAgniCgIJ5hYCBe4eAgX2IgIF/iICBf4eAgn2HgIN7h4CEeYeAhXiIgIV4iICFeYh/g3SBgIJ2hICBeYaAgHyIgIB+iYCAfomAgXyKgIJ4i4CDdouAhHSMgIV0i4CFdYp/g3KBgIJ0goCBd4SAgHuGgH99iIB/fIqAgHmMgIF2joCCco+Ag3CPgIRwjoCEcYx/g3KAgIJ0gICBd4GAf3qDgH57hoB+eomAf3iNgIB0kICCcZGAg2+RgINukH+Db41/g3R/gYJ1f4GAd3+Bf3mBgX56hIB/eYiAf3aMgIFzkICCcJGAgm6RgINukICCb45/gnZ/gYF3foGAeX6Bf3qAgX96g4F/eIeBgHaMgIFzj4CCcZGAgm+RgIJvj4CCcI1/gXl/goF6f4KAen+CgHqBgoB6hIGAeIeBgXaLgYJ0joGCco+AgnGPgIJxjoCBcouAgHyAgoB8f4KAfICCgHyCgoB7hIKAeYeBgXeKgYJ1jIGCdI2BgnONgIFzi4CBdImAfn6Ag35+gIN/foGCf32Dgn98hYKAeoeCgXiJgYF3i4GBdouBgXWKgIB1iYCAdoeAfYCAg31/gYN9f4KCfn6Egn59hYJ/e4eCf3qIgYB5iYGAeImBgHeIgH93h4B/eIWAgX+BgIGAgoCBgIJ/gYCCf4GAgn+BgIJ/gYCBf4KAgYCCgIGAgn+BgIJ/gYCCgIKAgn2Bf4J9hH+CfoZ/gn+Hf4KAhn+CgIV/g4CEf4R/g3+FfoOAhX2EgIZ9hICGfYV/g3mCf4J6hX+CfIh/gX+Jf4GAiX+CgYh/g3+Hf4R9hn+Ge4Z/h3mHf4d4h3+IeId/g3WCf4J3hX+Be4d/gH6If4CBiX+AgYl/gn+Kf4N7in+Fd4t/hnWLf4dzi3+IdIp/gnSBgIF2g4CAeoSAf36Gf36Bh39/gYl/gH6Lf4F5jX+DdI9/hXGPf4Zwjn+HcI1/gnWAgIF3gICAe4GAfn+CgH2BhYB9gIiAfnyMf4B3j3+CcpF/g2+Sf4VtkX+Fbo9/gnh/gYF6foF/fX6Bfn9/gH2Ag4B9f4eAfnuMgH92kICBcpKAgm+Tf4Ntkn+EbZB/gXx/gYB9fYF/f32BfoF+gX2AgoF9foeAfnuMgH93kICBc5KAgnCTgIJukn+Dbo9/gIB/gn+BfYJ/gn2CfoJ/gn2BgoF+f4eBf3uLgYB4j4CBdJGAgXKRgIJwkICCcI5/f4R/g3+EfoN+hH6CfoOAgn6Cg4J+f4eBf3yLgYB5jYGBdo+AgXSPgIFzjoCBc4yAfoaAg36Gf4N9hYCDfYSBgn6DhIJ+gIeCf32KgX97jIGAeIyBgHeMgIB2i4CAdYmAfIeAg3yHgIN9hoGCfYWCgn2DhIJ+gYaCfn6IgX98iYF/eoqBf3mJgH94iIB/d4eAgYCBf4GAgn+BgIJ/gYCDfoGAgn6BgIJ+goCBfoKAgH+CgIB/g4CAf4OAgYCDgIGAgn2Cf4J+hH6Cf4Z+goCHfoKBh36DgYV+g4GDf4WAgn+Gf4J/h36Cf4d9g3+IfYN/g3qCfoJ7hn6Cfoh+gYCJfoGCiX6Cg4h+g4KGf4WAhX+HfYV/iHuFf4l5hn+KeYZ/gneCf4F5hX+AfYd+gIGJfn+EiX6AhYh+goOIf4R/iH+Ge4l/iHeJf4p1iX+KdIl/gXaBf4B5g39/fYR/foKFf32Gh39+hoh/f4SJf4F/i3+EeYx/hnSNf4hxjX+JcIx/gXiAf4B7gH9+f4B/fISBf3uHg398h4Z/fYSJf39+jX+CeI9/hHOQf4ZvkH+Hbo9/gHx/gH9+fYB9gnyAfIZ9gHqIgIB6h4R/fIOJf359jX+Ad5F/gnKSf4Rvkn+FbZB/gIJ+gX+DfIF9hnqBe4h7gXqJfoB6h4OAe4OJgH19joB/eJF/gXOTf4Jwkn+DbpB/f4d+gX6Ie4F9inqBfIt7gXuKfoF7h4OAfIOJgH1+jYB/eZCAgHWSgIFykYCCcI9/fox/gn6MfIJ9jHyCfIx9gXyLgIF8iISBfISIgX5/jIB/e4+AgHeQgIB1j4CBc42AfY5/gn2OfoJ9jn2CfI1+gnyLgYF8iISBfYSIgX6Bi4F/fYyAf3qNgH93jIB/doqAfY9/gnyPf4J8jn+CfI2AgnyLgoF8iISBfYWGgX2CiIF+fomAfnyKgH56iYB+eIiAgYCBfoGAgn6BgIN+gYCDfYGAg32BgIJ9goCBfoKAgH6CgIB+g4CAf4OAgH+DgIB/gn6CfoJ+hX6Cf4d+goGHfYKCh32CgoV+g4KDfoWBgX6GgIB+h3+Af4h+gX+JfoF/gnuCfoJ8hn6Bf4h+gYKKfoGEiX6ChYd+g4WFfoWDhH6HgIN+iX2Df4t7g3+MeoR/gXmCfoB7hX5/f4h+foOJfn6HiX5/iYh+gYiGfoOFhn6GgIZ+iXyGf4t4h3+Ndod/gHiBfn97g35+gIV+fIaFfnyKhn58jIZ+fouGfoGGh36EgIl+h3qKf4l2in+Lc4p/f3qAfn59gH98g4B/eomAfnmNgX56j4N+e4yFfn6HiH6BgIt+hHmNf4d0jn+JcY1/f39/f32CfX97h3t/eYx7f3iQfX94kIB/eY2Ef3yHiX9/gI1/gnmPf4R0kH+GcI9/foZ+gH2IeoB7jHiAeZB4gHiSen93kX5/eI2Ef3uHiX99gI1/gHmQf4J0kX+DcZB/fox+gH2OeYB7kHeAepJ3gHiTeYB4kX6AeY2Df3uHiX99gY1/f3uQf4B2kH+Cc49/fpJ+gX2TeoF8lHiBepR4gHmUeoB5kX+Aeo2EgHuIiIB9goyAfn2OgH95joCAdo2AfpV+gX2Ve4F8lXqBe5V6gXuTfIB7kX+Ae42DgHyIh4B9g4qAfn+MgH97jIB/eIuAfpZ/gX2VfYF9lXuBfJR8gXySfYF8j4CAfIyDgHyIhoB9hIiAfYCJgH59iYB+e4iAgYCBfYGAgn2BgIN9gYCDfYGAg3yBgIJ8gYGBfYKAgH2CgH9+g4B/foOAf3+EgH9/gn6CfYJ/hX2BgId9gYGIfYGCh32Cg4V9g4ODfYSDgX2Ggn9+iIB+fol/fn+Kf39/gXyCfYF9hn2Af4l9gIKKfYCFiX2Bh4d9goiFfYSGgn2HhIB+ioGAfox+gH+NfYF/gHqCfX98hn1+gIh9fYSJfX2JiH1+jId9gI2FfYKKg36GhoJ+iYKCfox9g3+OeoN/fnqBfX18hH18gYV9e4iFfXqNhX16kYR9fJGEfX+OhH6DiIR+h4KFfop8hn+NeId/fXyAfnx/gH56hIB+eIuAfneRgH53lYB+eZSBfnyQhH6AiYZ+g4KIfod8iX+Kd4p/fYB/fnyEfX56iXt+d5B6fnaVen51mHx+d5Z/fnmRg359iod+gIKKf4R7jH+Gdox/fYd+fnyKen95j3d/d5R2f3WYdn51mXl+dpd+fniRg357ioh/foOLf4F8jX+Dd41/fY59f3yQeH96lHV/eJhzf3aadH91mnh/dpd9f3iRg396ioh/fYOLf399jX+BeY1/fpR9f32WeH97mHR/eZpzf3ibdX93mXh/d5Z9f3mRg397iod/fYSKf35/jH+AeoyAf5h9gH6ZeYB9mnaAe5t1gHqadn95mHl/eZV+f3qQgn97i4Z/fYWJgH6AioB+fYqAgJl+gH+ZeoB+mneAfZl3gHyYeIB7lnqAe5N+gHuPgYB8ioSAfYaGgH2Ch4B9foeAgYCBfIGAgnyBgIN8gYCDfIGAg3yBgYJ8gYGBfIKBgHyCgX99g4B+fYOAfn6EgH5/gX6CfIF/hHyBgId8gIGIfICCh3yBhIV8goSDfISEgHyFg359h4J8fomBfH6KgHx/gHyCfIB9hnx/f4l8f4KKfH+GiXx/iId8gYqEfIOJgX2GiH59iYV9foyCfH6OgH1/fnqCfH58hnx9gIh8fIWJfHuKiHx8joZ8fpCDfYGPgX2EjH99iIh+foyEf3+OgH9/fXqBfHx8hHx6gYV8eYiGfHiOhXx4k4N9epaBfX2UgH2BkIB9hoqAfoqFgX+NgIJ/e3uAfXp+gX14hIF9d4yAfXWTf311mH59d5p+fXqYf31+k4B+goyCfoaFhH+KgIV/e39/fXqCfn14iXx9dZB6fXSXeX1znHl9dJ17fXeafn17lIF+f42EfoOGhn+GgId/e4V+fXqIen14jnd9dZV1fnObdH1znnZ+c555fnWbfX55lIF+fI2FfoCGh3+DgIl/fYx9fnuOeH55k3R+d5lxfnSdcX5zn3N+dJ53fnWafH54lIF+e42Ff36GiH+BgYmAfpJ9fn2Ud357mHJ+eZtwfneecH51n3N+dZ13fneZfH55k4F/e42Ff32HiH9/gomAgJZ9fn+Yd35+mnN+e5xwfnmecX94nXN/eJt3f3iXfH96koF/e4yEf32Hh39+g4eAgph9f4KZeH+AmnR/fptyf3ybcn97mnV/e5h4f3uVfH97kIB/fIyDf3yHhYB9g4aAgYCBe4GAgnuAgIJ7gICDe4CAg3uAgYJ7gYGBe4GBf3uCgX58goF9fYOAfH6DgHx/gX6Be4B/hHuAf4Z7gIGHe4CCh3uAhIV7gYWCe4OFf3uEhXx8hoR6fYiDeX6Jgnl/f3yCe399hXt+f4h7foKJe32FiHt+iIZ7f4uDe4KLf3yEi3x8h4l5fYqGeH6NhHl/fXqCe318hXt8f4h7e4OIe3qJh3t7joV7fJGBfH+SfnyDkXt8ho56fYqKeX6Nhnp/e3mCe3p7hHt5f4Z7eIaGe3eNhHx3k4F8eZd/fHuYfHx/lnt9hJJ7fYiNe36MiHx/enmBfHl8gnx3gYJ8dYmBfHSRf3x0mH18dZx7fHidenx8mnp9gJV8foWPfX6Jin9/eXuAfHh/f3x2hX58dI18fHKVenxynHh8cqB4fHWgeH15nHp9fZd9foKQf3+GioF/eoB/fHmDfHx3iXl8dJF2fHKYdHxxnnR8caF1fXSgd313nXp9e5d+fn+QgX+CioN/fIV+fHuIeX15jnV9dpRyfXObcX1yn3F9cqFzfXSgd312nHt+epZ/fn2Qgn+AioSAf4p9fX6Nd317kXN9eZdvfXacbn10n3B9dKByfXWed353mnt+epR/fnyPgn9+ioSAgo99foGRd35/lHJ+fJhvfnqbbn54nXB+d51zfnebd355l3x+epN/f3yOgn99iYSAhZF9foSSd36ClXJ+gJdwfn2Zb358mnF+epp0fnqYeH96lHx/e5B/f3yMgoB9iIOAgICAeoCAgXqAgIJ6gICCeoCAgnqAgIJ5gIGAeoGBf3qBgX17goF8fIKBe32DgXt+gH6BeoB/g3qAf4V6f4CGen+ChXp/g4R6gISBeoGFfXqDhnp7hIV3fIaEdX2Hg3V/f3yCen59hHp+foZ6fYCHen2Ehnp9h4R6foqAeoCMfHuCjXh7hYx1fIiKdH6KiHR/fXqCenx7hHp7fYZ6eoGHenqGhXp6jIJ6e5B+en2TenuAlHd7hJJ0fIiQc36LjHR/eneBenp5hHp4fIV6d4KFenaJg3p2kH96d5Z7enqZeHt9mnV8gph0fYaVdH6KkHV/eXaBenh4g3t2fYN7dYOCe3OMf3tzlHx7dJp4e3eednt6nnR8f5x0fYOYdX6Hk3d/eHaAe3d4gXt2foB7c4V+e3KOe3txl3h7cp11e3SgdHt4oHR8fJ11fYCZd36ElHl/eXd/e3h6fnt2gHx7dIh5e3KQd3txmHR7cZ5ze3Ogc3t2oHR8ep12fX6ZeX6ClHt/fHl/fHt8fHx4gnl8dop1fHOSc3xymXF8cp1xfHOfc3x1nnV8eZt4fXyXe36Ak32Af31+fH6Aenx8hXZ8eYxzfHaScXx0mHB8dJxxfHWdc312m3Z9eZl5fnyVfH9+kX+Ag4B9foKDeH6Ah3R+fYxxfXqScH14lnB9d5lxfXeZdH14mHd+epV7fnySfn99j4CAiIN9f4aFeH+EiHR/gYxxf3+QcH98lHF+e5VzfnqWdn56lHl+e5J8f3yPf399jYGAgICAgICAgICAgICAgICAgICAgICAgH+AgIB+gICAfoCAgH6AgIB/gH+Af4F/gICBgIGAgICBgICAgYCAgIGAgICCf4CAgn2AgIF8gICAe4CAf3yAf399gH9/foB+f3+Af4OAgH+DgICAgn+AgIKAgICDf4CAg36AgYJ8gIF/e4CAfXyAgHx9gH99foB+fn+Af4WAgH+FgICAg3+AgIOAgICEgH+Bg39/gYF+f4J+fH+Be3yAgHp9gH97foB+fH6AgIWAf4CFgH+AhIB/gIOAf4CDgH+Bg4B+goB/foN8fn+CeX1/gXh9gIB5foB+e36AgISAf4CEgX+AhIF+gIOBfoCCgH2CgX99hH5/foV5f36Edn5/g3Z+gIF4foB/e32AgYKAfoGCgX6Bg4J9gYKCfYGBgXyDfn58hnp/fYd2f36HdH9/hXV+f4J3fYB/en2Agn2AfYJ+gX2CfoJ9gn6DfIJ9gXuFen57iHaAfYlzgH6Ic39/hXR+f4J3fICAenyAhHqAfYR6gH2Fe4F8hXqDfIV3gnuIdYF8inOBfYpxgX6Icn9/hXR9f4J3e4CAenuAhHeAfYV4gH2GeIF9h3eCfYh1g32JcoN9iXGCfolwgH+GcX5/hHR8f4F3e4B/enqAg3WAfoR1gX6FdYJ+hnSCfodzg36HcYN+h3CBf4Zwf3+Ecn1/gnR7gIB3eoB/enqAgXSAfoJ0gX6Dc4J+g3KCfoRxgn+EcYJ/hHGAf4Nxfn+Cc3yAgHV7gH94eoB+e3qAf4CAgH+AgIB/gICAgIB/gICAfoCAgH6AgIB9gICAfoGAgH6BgIB/gYCAgIF/gICBf4KAgH+Cf4B/gn6Af4J9gICCfICAgXuAgIB6gIF+eoGAfnyBgH19gX9+f4F/foCAf4OAgH+Df4B/g32Af4N8gICDe4CBgXqAgX96gIJ8eoCBenyAgHp9gX97f4B+fICAf4R/gH+EfoCAhH2AgIN9gIGCfH+CgHx/gnx8gIN5fICCd32AgXZ+gIB4f4B+eYCAgIOAf4CDf3+Ag35/gIJ+f4GAfn+CfX5/hHp+f4R2fn+Ec3+AgnN/gIF1gIB/eICAgYGAf4GBgH+BgX9+gYB/foJ9f36Een9+hXZ/foZzgH+GcYCAhHGAgIJzf4B/dn+Ag32AfoN9gH6CfYF+g3yBfoR5gH6Fdn9+iHOAfolwgH+Ib4B/hnCAgINyf4CAdn6AhHmAfoR5gX6EeYJ9hXeCfYZ1gX2IcoB+im+AfopugX+JboB/hm9/gINyfoCAdX2AhXWAfoZ1gX6GdYJ+h3OCfYhxgn2Kb4F+i22BfotsgX+JbYB/hm9+gINyfYCAdXyAhXOAfoZzgX6HcoJ+iHGCfolvg36KbYJ+imyBfolsgH+HbX9/hXB9gIJzfIB/dnuAhHKAf4RxgX+FcYJ+hnCCfodug3+IbYJ/iGyBf4dtgH+Fbn6AgnB8gIBze4B+d3qAgXGAf4JxgX+CcIJ/g2+Cf4Rugn+EboJ/hG2Af4Nuf4CCcH2AgHJ7gH91eoB+eHqAf4CAgX+AgIF/gH+BgIB/gYCAfoGAgH2BgIB9gYCAfoKAf36CgH9/gYB/gIGAgICBf4CAgX+Af4F/gX6Bf4F8gYCAe4GBgHqBgX56gYF9e4GBfHyBgXx+gYB9gIGAfYGBf4B/gX+AfoGAgX2BgIF7gYGAeoGCfnmBgnx5gYN5e4GDeH2Bgnh/gYF4gIGAeoGAgH9/gYCAfYGBgHyBgYB7gIJ/eoCDfHqAhHh7gIR1fYGEc3+Bg3OAgYF0gYGAdoKAgn5/gIJ+foCCfnyAgn18gIN7fICEeH2AhXR+gIVwgICFboGAhG+CgIJwgoCAc4KAg3x/gIN8foCDe32Ag3p9f4R3fn+FdH9/h3CBgIdtgoCHa4OAhWyDgINugoCAcYKAhXmAf4V4f3+FeH9/hXZ/f4ZzgH+HcIB/iWyCf4lqg4CJaYOAhmuDgINtgoCAcYGAhnWAf4Z1gH+GdIB/h3KBf4hvgX+JbIF/i2qCf4tpg3+KaYOAh2qCgIRtgYCAcYCAhnKAf4dygH+HcYF/iG+Bf4ltgn+La4J/jGmCf4togn+JaYKAh2uBgINuf4CAcX6AhnGAgIZwgYCHb4F/iG6Cf4lsgn+KaoJ/i2mCf4ppgYCIaoCAhWx/gIJvfoB/cn2AhHCAgIRwgYCFb4GAhm6CgIdsgoCIa4KAiGqCgIdqgICFa3+Agm1+gIBwfIB+c3uAgHGAgIFwgYCCb4GAg26CgIRtgoCEbIKAhGyBgINsf4CBbn6AgHB8gH5ye4B9dXqAf4CAgoCAgIKAgH+CgIB/goCAfoKAgH6CgYB+goF/foKBf3+CgX+AgoB/gIGAf4GBf3+Agn9/f4KAf36CgIB9goGAe4KBf3qCgn56goN9e4KDfH2Cgnx/gYJ8gYGBfYKBgH1/goB+foKBf32CgX97goJ/eoKDfXmBhHp6gYR4e4GEdn6BhHaAgYN3goGBeIOAgnx/goJ9fYKCfXyBgn57gYN9eoGEenuBhXZ8gYZzfoGGcICBhXCCgYNxg4GCc4SAhHt/gYR7fYGDe3uBhHt7gYR5e4GFdn2BhnF/gYdtgYGGa4OBhWuFgYRshYCCb4SAhXl/gYV5fYGFeXyBhXh8gYZ1fYCHcX+AiG2CgIhphIGIZ4WBhmiGgIRqhoCBbYWAh3d/gYd3foGGdn2BhnR9gYdxf4CIboGAiWqDgIpnhYCJZoaAh2aGgIRphYCBbISAiHV/gYd0f4GHc36BiHF/gIlugICKa4KAi2iDgItmhYCKZYWAh2eFgIRphICBbIKAh3OAgYhzf4GIcX+BiW+AgYptgYCLaoKAi2eDgItmhICJZoSAh2iDgINqgoCAbYGAhnKAgYZygIGHcICBiG+BgYlsgYGKaoKBimiDgIlog4CHaIKAhWmBgIJsgIB/bn+Ag3KAgYRygIGFcYCBhm+BgYdtgoGHa4KBh2qCgYZqgYCEaoCAgmx/gIBufoB9cH2AgHOAgoBygIKBcYGBgnCBgYNvgYGDbYGBg2yAgYJsf4GBbX6Af259gH1wfIB8c3uAgICAg4CAgIOAgICCgIB/goCAf4KBgH6CgYB+goF/foKBf3+CgX+AgoF/gYKBf4GBgH6Ag4F+gIKBf3+CgX9+goJ/fYKDf3yCg357goR9fIKEfH6ChHuAgoN8gYGDfIOBgnyAgoJ8f4KCfn6Cg358goN+e4KEfXuChXt7goZ4fIKGdn6ChnWBgYV2g4GEd4SBhHp/goR7foKEfHyChH17goR9e4KFenuCh3d9godzf4GHcIGBh2+DgYZvhYGEcYWAhnl/goV5fYKFe3uChXt6goV6e4GGd32Bh3J/gYhugoGIaoWBh2mGgYZqh4CEbIeAh3h/god4fIKGeXqChnl6goZ3fIGHc36BiG6CgYlqhYGIZ4eBh2aIgYVniICDaYeAiXd+goh3fIKId3qCh3Z7goh0fYGIcICBiWuDgYpnhoGJZYiBh2SJgIVliICCaIeAiXd/gol3fIKIdnuCiHR8golxfoGKboCBimqDgYpmhoGJZYiBh2WIgIRmh4CBaIaAiHd/goh2fYKIdX2CiXN9golwf4GKbYGBimqDgYpnhYGIZoaBhmaGgINohYCAaoOAhnd/g4d2foKHdX6Ch3N+gohwf4KJbYGBiWuCgYhpg4GGaISBhGmDgIFqgoB+bIGAg3eAg4N3f4OEdX+ChXR/goZxgIKGb4GChm2BgYVrgYGDa4GBgWyAgH9tf4B8b36Af3iAg394f4KAdn+CgXV/goJzgIKCcYCCgm+AgYFuf4GAbn6Bfm99gHxwfYB7cXyAgICAg4CAgIOBgICDgYCAg4GAgIOBgH+CgoB/goKAf4KCf3+Cgn+AgoJ/gYKCf4GCgn2Ag4J+gIOCf4CDgn+Ag4OAfoKEf32ChH59goV9fYKGfH6ChnyAgoV8goKFfIOBg3uAg4N8gIODfX+DhH9+g4R/fYKFfnyChnx8god6fYKId3+CiHaBgoh2g4GHdoSBhXl/g4V6foOFfH2DhX58goV+fIKGfXyCiHp9gol1f4KJcoKCiXCEgYhvhoGHcIaBh3d/g4d5fYOGe3uDhn17goZ9e4KHe32CiHZ/golxgoGJbYWBiWqHgYhqiIGGa4iAiXh+g4h5e4OIe3mDh3x5god7eoKHeH2CiHOBgYluhIGJaYiBiGeKgYdmioGFZ4mAinl+g4p5eoOJeniDiHt4goh5eoKIdn2CiHGBgYlshoGIZ4mBh2WKgYVlioCDZomAinp+g4p7eoOJe3iDiHp4goh4eoKIdH2CiW+CgYlrhoGIaIiBhmaKgYRmiYCBZ4iAiXx+g4l8e4OJe3mDiHp5g4h3e4KIc36CiW+BgohshYGHaYeBhWiHgYJoh4CAaYaAh31/g4d9fIOHfHuDh3p7g4d3fIKHdH6Ch3CBgoZtg4GFa4SBg2qFgYBrhIB+a4OAhH9/g4R+fYOEfXyDhHt8g4R4fYKFdX6ChHJ/goNwgYGCboGBgG6BgX5ugYB7boCAf39/g39/foOAfX2DgHt9g4F5fYKBd32CgHR+goBzfoF+cX6BfXF+gXtxfYB5cn2AgYCAhIGAgYSBgIGDgYCBg4GAgIOCgICDgoCAg4KAf4OCgICDg3+Ag4N/gYKDf4GCg32BhIN+gYODfoKDg3+Cg4OAgYOEgH+DhX9/g4Z+f4OHfX+Ch3yAgod8goKHfIOChXqAhIR7gYOEfYGDhH+Bg4WAgIOGgH+Dh39+g4h8f4KJeoCCiniCgop3g4KKd4WCh3iAg4Z5gIOGfH+DhX9/g4aAfoOHgH6DiH5/gol6gIKKdoKCi3OEgotxhoKKcYeBiHd/g4h4foOHfHyDhn98g4aBfIOHgH2CiHx/gol3goKKcoWCim6HgopsiYGJbImBind+g4l5e4OIfHmDh394g4aAeYOGf3uCh3t/goh1g4KJcIeCiWuJgYhpi4GGaIuBi3p+hIp7eYOJfnaDiIB1g4eAd4OHfnqCh3l/god0hIKHboiBh2qKgYZoi4GEZ4uBjH19hIt+eISJf3WDiIB0g4eAdoOHfXmCh3h+godzg4KGboeBhWqKgYNoi4GBaIqAioF9hIqBeISJgnWDiIF0g4eAdoOGfHmChnh+goZ0goKFb4aBg2yIgYFriIF/aoiAiIR+hIiEeYSHg3aEhoJ1g4aAd4OFfXqChXl9goR1gYKDcoOBgW+FgX9uhYF8bYWAhIZ+hISFeoSEhXiDhIN3g4OBeIODfnqCgnp8goF3f4GAdICBfnKBgXxxgoB6cIGAgId+g4CGfIOAhXmDgIN4g4CBeIOAfnmCf3x7gn55fIF9d32Be3V9gXl0foB4dH6AgYCAhYGAgYWBgIKEgYCChIGAgoSCgIGDgoCAg4OAgIODgICDg4CAg4OAgYODgIGDhH2BhIN+g4SDfoSEg3+EhISAg4SFgYKDhoGBg4eAgIOIf4CDiH6Bg4l9goOJfYODhnqBhIV7g4SFfYSEhX+EhIWBg4SGgoKDh4KBg4mAgYOKfYGDi3uCg4x5g4OMeYSDh3eBhId5gYSGfIKEhn+ChIaCgYSGhIGDiIOAg4mAgYOLfIODjHiEg411hoKMdIeCiXaAhIh4f4SHfH6EhoB+hIaEfYOGhX6Dh4N/g4h/goOKeoSDi3WHgotyiIKLcImCi3Z/hIp5fISIfXqEh4J5hIWFeYOFhnuDhoR+g4d/goOIeYaCiHOJgohvioKIbYuCjHp+hIt8eYSJgHaEh4R0hIWGdYOFhniDhYN8g4V+gYKGeIaChnOJgoVvi4KEbIuBjH59hIuAd4SJg3OEh4ZxhIWIcoOEh3aDhIN7g4R+gIKEeIWCg3OJgoJvi4GBbYuBi4N9hIqFdoSJh3KEh4hwhIWIcYOEh3SDg4N5g4N+f4KCeYSCgXWHgYBxiYF+b4mBiYh9hImJdoSHinKEhopwhISJcYODh3SDgoN5g4F/fYKAe4GCf3eEgX10hoF7coaBhot9hIaLeISFi3SEhItyhIKJcoOBh3SDgIR4gn+Ae4J+fH6BfHmBgXp3goF4dYKAgo19hIKMeYSBjHWEgYtzg4CJc4N/h3WDfoR3gn2BeYJ7fnuBeXt9gXh5foB2eH+AgoCBhoGAgoaBgIKGgYCDhYKAg4WCgIKEgoCChIOAgYSDgIGEg4CAhISAgISEgIGEhH2BhoR9hIaEfoaGhH+HhYSBhoWEgoWFhYKEhIeBg4SIgYKEiYCChIp/goSKfoKEhnmChoZ6hIaFfIaFhX+HhYWCh4WGhIaFh4SFhImDg4SKgYOEjH+DhI19g4SOfISEiHaBhod4g4WGe4WFhYCFhYWEhYWFh4SFh4eDhIiGg4SKgoSEjH+EhI17hYSOeYaEiXSAhYh3gYWHe4GFhYGBhYSGgYWEioGFhYqBhIeIgoSJg4SEin6GhIx6iISMd4iDi3V/hYp4foWIfXyFhoN7hYSJe4WDjHyEhIx+hIWJgYSGhISEh36Hg4h5iYOJdoqDjHh+hYt7eoWIgHeFhoZ2hYSMdoWCjneEgo17hIOKgISDhISDhH6Ig4V5ioOEdYuDjX19hYuAd4WJhXOFhopxhYSOcYWCkHOEgY54hIGKfoOBhYODgX+Hg4F6ioKAdouCjIR8hYuGdYWJiXCFho1uhYSQboWCkHGEgI52hICKfIN/hYGDf4CGgn57iIJ9eImCi4l8hYqLdYWIjW+FhZBthYORbYSBkXCEgI51g36KeoN+hn+CfIGDgnt9hoF6eoeBiI58hYePdYWGkHCFhJFthYKRbYSAkHCEfo50g32KeIN8h32CeoOAgXl/goF3fIOBhZB9hYSQdoWDkXKFgpFvhICRboR+j3CDfY1zg3uKdoJ5h3qCeIR9gXaBf4B0foCAgoCBiIKAgoiBgIOIgYCEiIGAhIeCgISGgoCDhoKAgoaDgIGGg4CBhoSAgIaEgICGhH2CiIR9hYiEfoiIhH+Jh4SBioeEgomHhYOHhoaDhYaHgoSGiYKChoqBgoaKgIKGhnmCiIZ6hoiFfImIhX+Lh4SCi4eFhYuHhoeJhoiHh4aKhoWGi4SEho2Cg4aOgIOGiHWCiId3hoiGeoiIhX+Kh4SEioeEiYmHhYuIhoeLhoaJiYWGi4eFho2DhYaPgYWGiXOBiIh1hIiGeoWIhYCGh4OHhoeDjYWHg5CEhoWPhIaHjYWGiYmGhouFh4aMgYeGinOAiIl2gIiHfICIhIOAh4KLf4eBkYCHgZOAhoKTgoaEj4SGhouGhYeGiIWJgomFi3V/iIp5fYiHf3uIhId5h4KOeYeAlHqHf5Z8hoCVf4aBkYOFgoyGhYOHiYWEgoqFjHp+iIt+eYiIhHaHhYtzh4KSc4d/lnWGfph4hn6WfYV+koKFf42GhICIiYSAhIqEjIF9iIuEdoiIiXKHhY9vh4KUbod/mHGGfph1hX2WeoV8koCEfI6EhHyJh4N8hYmDjId8iIqKdYeIjm+HhZJsh4KWbIZ/mG+GfZhzhXyWeIR7kn6Deo6Cg3mKhoJ5hoeCiox8h4mOdYeHkW+HhJRsh4GWa4Z/mG6FfZdyhXuVd4R5knyDeI6AgneKg4F2h4SBiI98h4eQdYeFknCHg5RthoCVbIZ+lm6FfJVxhHqTdYN4kHqCdo19gXWKgIFzh4KAgoCBjIGAg4yBgISMgYCFi4GAhYuBgIWKgoGFiYKBg4mDgYKJg4GBiYOBgIqEgICKhH2CjIR9hoyEfoqMg3+Mi4OBjYuDgo2KhISLioWEiImGhYaJiISEiomDgoqKg4GKhnmDjIZ6iIyFfIyMhH+Pi4SCkIuEho+KhYmNioaKiomIioiJiomFioyIhIqNhoOKh3SDjIZ2iIyFeYyLhH6Pi4OEj4uDio6KhI6MioWQiomHkYiJio+GiYyNhYqOioSKiHGCjId0h4yFeIqLg3+Li4KHjIuBjouKgZSJioOWiImFloeJh5SGiYqRhomMjoaJiXCBjIhzhIyGeYaLg4KGi4GLhot/k4WKf5mFiYCbhYmCm4WJhJiGiIaVh4iIkYeJinGAjIl1gYyGfIGLg4WAi4COgIt+l4CKfZyAiX2fgoh/noSIgJuGiIKXh4eDk4iHi3V/jIp5fYyHgHuLg4l6i4CSeYp9mnqKfJ98iXugf4h8n4KHfZyFh36Yh4Z/lImGjHt+jIp+eoyHhXeLhI11i4CVdIp9nHaJe595iHqgfYd6n4GGepyEhXuYh4V7lYiFjIF9jIuEeIyIinSLhJBxi4GXcYp9nHOJe592h3qfe4Z5nn+FeZuDhHiYhoR4lYiDjIZ9jIqJd4yIjXKLhJNwioGYb4l+m3GIe511h3mdeoZ4nH6Ed5mCg3aXhYJ2lIaBi4p9jImMd4yHj3KLhJNvioGWb4l+mXGIe5p0hnmaeYV3mX2DdpeBgnWUg4F0koWAgICAf4CAgH+AgIB/gICAf4CBf36AgX5+gIF9foCAfH6AgHx/f4B9f3+AfYB/gH6Af4KAgH+CgIB/goB/f4J/f4CDfX+AhHp+gYN3foGBdn6AgHZ/f394f35/eoB8f3uAf4aAgH+Gf4B/hH+Af4V/gICGfX+Bhnl+goR1foKBc36BfnR+gH12f35+eIB8f3mAfouAgH+KgIB/h3+AgIaAgICHf36Ch3t+g4R3fYN/dH2De3N+gXp0f398dn98fniAf42Bf3+Mgn+AioJ/gIeBfoGGgH2Chn19hIJ6fIV8dn2FeHV+g3d0foB5dX99fHeAgIyBf4CMg36Ai4R+gYiEfYGEgXuDg317h357fIh4eHyIdHZ9hnR1foJ3dX9+e3WAgYmBfoGJg32BiYV8gYeFfIGDgnqFf3t6inl7e4xzenyLcXd9iHJ1foN2dH9/enSAg4KBfIOCg3yDgYV7g4CFeoJ9gniIeHx4jnN8e49ve3yNbnh9iXB1foR1c39/eXOAhXuAfIZ7gXyHe4N7iHmEeoh1gniMcH95kG5+e49se3yNbXh+iHB1foN0c39/eHOAh3aAfIh2gHyJdoF7i3SDe4xxg3uObYF7j2t+fI1re32KbHd+hm90f4Jzcn9/eHKAhnKAfIZygXyIcYF8inCCfItugnyLa4B9i2p9fYlqen6GbHZ/g290f4BzcoB+eHOAg3CAfYRvgX2Fb4F9hm2BfYdsgX2Ha39+hmp8foVreX+DbnZ/gHF0f351c4B9eHOAf4GAf3+Bf39/gX5/f4F9f3+BfH+AgXt/gIB6f4CAe4CAgHuAf4B8gH+AfYF+gH6BfYV/f36FfX9+hXp/f4V4f3+EdX+AgnN/gYFyf4F/coCAfnSAf353gH5+eYB8fnuAfYt+gH2Ke39+inh/f4l1f4CHcn+ChG9/g4Buf4N8b3+CenGAgHp0gH57d4B8fHmAfY9/gH6OfH9/jXl/gIt2f4KHc36EgnF+hX1vfoV4cH+EdXF/gnV0gH93doB8eniAf5B/f3+Pfn+AjXx+gYp6foOFeH6Ff3V9h3lzfoh0c36HcXN/hXF0f4F0dYB9eHeAgY2AfoGMgH6CioB9g4Z/fYWBfH2Ie3l9inR3fYxvdX2KbXV+h250f4NydYB+dnaAg4eBfYOGg32EhIN9hYCDfId7f3yKdHt8jm95fI9rd32OaXZ+imt1f4RwdH9/dXWAhn+BfYZ+g3yHfIV8iHiEfIpzgXyObn18kWl6fJJneH2PZ3Z+i2p0f4Vvc3+AdHOAiHeBfIl2g3yKdIR8i3GEe41sgnuQaH58kmV7fJJleX2PZnZ+iml0f4Ruc39/c3KAiXCAfIpwgXyLboN8jWyDfI9ognyQZX98kWN8fY9keX6MZnZ+h2lzf4Jucn9+c3KAh22AfYhsgX2Ja4F9i2mCfYxmgX2NZH99jWN8fotkeX6HZnV/hGpzf4BucoB9c3KAg2uAfoRqgX6FaYF+hmiBfodmgH6IZX5+h2V7foVmeH+DaHV/gGxzgH5wcoB8dHKAfoF/gX6BfoF+gX2Bf4F8gX+AeoF/gHqBgIB6gYCAeoKAf3uCf399gn9/foF/gH+BfIR+gX2Ee4F9hHeBfoN0gX+CcYGAgG+BgX5vgYF9cYGBfHSBgHx3gX59eoF9fXyBfYh9gX2IeIF+h3OBgIVvgYGDbIGDf2qBhHtrgYR4bYGDdnGBgXd1gX94eIF8enqBf4t9gX+KeIGAiHOBgoVvgISBbICGfGuAh3ZsgIdyboCGcHGBg3B1gYBzd4F9dnmBgYt+gIGKeYCDh3aAhINzgIZ9cX+JdnB/inBwf4trcoCJanSAhmt2gIJud4B+c3mAhId/f4SGfH+Fgnp/h314f4l3d36McHV+jmp1f45mdX+MZXaAiWd2gIRrd4B/cHiAh4GAf4d/gH6IfH9+inZ9foxwfH6PaXp+kWR4fpJid3+PYnd/i2V2gIVpdoCAb3aAinmBfop3gX6LdIJ+jW+BfY9pf32SZHx9lGB6fpRfeH6RYHd/jGN1f4ZodYCAbnWAi3GBfoxwgn6NbYJ9j2mCfZFkgH2UYH19lV57fpReeH6QX3Z/i2N0f4Voc4B/bXOAi2uAfoxqgX6NaIJ+j2WBfZFigH6SX35+k117fpFeeH+NYHZ/iGRzf4JocoB+bnKAiGiAfolngX6KZoF+jGOAfo1hf36OX31+jV57f4tfeH+IYXV/hGVzgH9qcYB8b3KAg2eAf4RngH+FZYB/hmSAf4dif3+IYXx/h2F6f4Vid3+CZHSAf2hygH1scYB6cHGAfoB/g36AfoN/gH2Df4B7g3+AeoOAgHqDgIB6g4B/e4OAf3yDgH99g39/f4J/f3+CfYF+hH2BeoN+gXaDf4Fzg4CAcIOBfm+Dgn1wg4J7coOCe3WDgXt5gn97fIJ+fH6CfoN9hH+Dd4SAg3KDgYFtg4N/a4OFe2qDhnhrg4Z1boOFdHOCg3R3goB1eoJ+d32BgYV9g4KEdoODg3CDhYBsg4Z8aoKIdmqCiXFsgoltb4KIbHOChWx3goJveoF+cnyBhYR9g4WDd4KGgHKCiHxvgop2boKMcG6BjWpwgY1mc4GLZHaBiGZ4gYNpeoF/bXyBiIF+gol/eYKJfHaBi3d0gY1wc4GPaXOBkGN1gZBfdoGOX3iBimF5gYVleoF/anuBi3t/gYx5fIGNdXqAjnB5gJBpeICTY3iAlF54gJNbeICRW3mAjF55gYZjeYCAaHmAjXSAgI5yf4CPb36AkWl9gJNjfICVXnuAllp6gJVZeYCSWniAjF54gIZid4CAaHeAjm6AgI9sgICQaX+AkmR/f5RgfX+WXHx/lll6gJVZeYCRWneAi152gIVjdYB/aHWAjWmAgI1ngICPZYCAkWJ/gJJefn+UW3x/k1p6gJFaeICNXHaAiF90gIJkc4B9aXOAiGaAgIllgICLZH+AjGF/gI5efYCOXHuAjlt5gItcd4CIXnSAg2JzgH9mcoB7a3KAgmaAgYNmgIGFZH+AhmJ+gIdhfYCHX3uAh194gIVgdYCCYnOAfmVxgHtpcIB4bXGAf4B/hn+AfoZ/gH2Ff4B8hYCAe4WAgHuFgX97hYF/fIWBf32EgH9+hIB/gIOAf4CDfn9+hn+Ae4Z/gHeFgH90hYJ/coWDfXGFg3xyhYR7dISDeniEgnp7g4F7foOAe4CCgX99hoF/eIaCf3OFhH5vhYV8bIWHemyFiHZuhIh0cYSHcnWEhXJ5g4NzfYKAdX+ChX99hYV/doWGfnCFiHxthYl5a4SLdGuEjG9uhItrcoOKaXaDh2l6g4RrfYKAbn+BiX58hYl+doWKfHGEi3luhI10bYSObm6Dj2hxg49jdYONYXmDiWJ8goVlfoKBaX+BjXx9hI17d4SOeHOEj3Nxg5BtcYOSZ3KDk2F1gpJdeIKPW3uCi119goZgfoGBZX6BkHh+g5B2eoORc3eDkm51g5NndYKVYXaClVt4gpRYeoKRWHyCjFp9gYZefYGAY32BknN+g5JxfIOTbXqClGh4gpZieIKXXXmCl1l5gZZXeoGSV3uBjFp7gYZee4GAY3uAkW5/g5JsfYKTaXyClGR7gpZfeoGXW3qBl1h5gZVXeYGQWHmBi1t4gYRfeIF+ZHiAj2p/go9pfoKQZn2CkmN8gpNfe4GUW3qBk1l5gZFZeIGNWneBh112gYFhdYB8ZXWAiWl/gopofoKLZX2CjWN8go5ge4GOXXmBjVx4gYtcdoGHXnSBgmBzgH1kcoB5aHOAgml/goNofoKEZ32ChWR8goZieoKGYXiBhmB2gYRgdIGAYnKBfWRwgHlocIB2a3CAgICAiICAf4iAgH6HgIB9h4GAfIeBgHyHgX98hoJ/fYaCf36GgX+AhYF/gYSAf4GEgX5/iIF+fIiBfnqHgn93h4N+dYeEfXWGhXx1hoV7eIaFenuFhHp+hYN6gISCe4KDhHx+iIR8eYiFfXWHhn1yh4d8cIeJeXCGindxhop0dYWJcnmFh3J9hIVygIODdIKDiXt9h4l7d4eJe3KHinpvh4x4boaNdG6GjnBxhY1sdYWMaXmEiml+hIdqgYODbIKCjXl9h455doeOeXGGjnduho90boaQb3CFkWlzhZBkeISPYXyEi2F/g4djgoODZoOCknh9hpJ3doaSdnKGknNvhZNvcIWUaXKElGN2hJNeeoSQXH6DjFyBg4degoKCYYOClXZ9hpV1d4aVcnOFlW9xhZVqcoSWZHSEll54hJRae4ORWH6DjVmAgodcgYKBX4GBlnN9hZZyeYWWb3WFlmt0hJdmdISXYHaDl1x4g5VZe4ORWH2CjFl+goZcf4F/YH6BlXB+hZVveoWVbHeElmh2hJdkdoSXX3eDllt4g5RZeoKPWXuCilt7goNee4F9YXuBkW9+hZFte4SSa3mEk2d3hJNjd4OTYHeDkl13g5Bcd4KLXHiChl54gYBhd4F6ZHiAim5/hIttfISMa3qEjWh4hI1ld4ONYnaDjGB1golfdYKFYHSCgWF0gXxkdIF3Z3SAgm9/hINufISEbHqEhWp4g4Vnd4OFZXWDhGRzgoJjcoJ/ZHGBe2ZwgXdocIBza3GAgX+AioGAgIqBgH+KgYB/iYGAfomCgH6Ign9+iIJ/f4iCf4CHgn+BhoJ/goaCf4KFg31/ioN9foqEfnyJhH57iYV+eomGfnmIh316iId7e4eHe36Hh3qAhoZ6g4WEe4SEh3p/iod6fImIe3mJiHx3iYl8doiKenWIi3h3h4x2eYeLdH2GinOAhYhzg4WGdIWEjHd+iYx4eYmMeXaJjXpziI55coiOd3OHj3N2h49veYaObH2GjGqBhYprhISHbIaEkXV9iZF2eImRd3OIkXdxiJF2cYeSc3OHkm52hpFpe4aQZX+FjWODhYpkhYSGZYeDlnR9iJV1doiVdXKIlHVvh5RycIeUbnOGlGl3hpNkfIWRYIGFjV6EhIlfhoOEYYeDmXR8iJh0doiYc3GHl3Jvh5dvcIaWanOGlWV3hZRgfIWRXYGEjFyEhIddhYOBX4WCmnR8h5lzdoeZcnGHmHBvh5hscIaXaHOFlmN3hZNfe4SQXX+Ei1yBg4Vdg4J/YIOCmHR9h5hzd4eXcnOHl29xhpdrcYaWZ3OFlGN2hZJgeYSNX3yDiF5+g4Jgf4J8Yn+Bk3R9h5NzeIeTcnSGk29yhpNrcoWSaHOFkGV0hI1id4SJYXiDhGJ6gn5jeoF4ZXuBjHV+hox0eYaNcnWGjXBzhY1tcoWManKEimdzhIdmc4ODZXSCf2Z1gnlndYF1aXaAg3Z+hoR1eoaEdHeFhXJ0hYVvcoWEbXGEg2twg4BqcIN9aXCCeWpwgXVrcYFxbXKAgX+AjYF/gIyCgIGMgoCAjIKAgIuCgICLg4CAioN/gImDf4GJg3+CiIN/g4iDf4OHhXyAjIV8gIyFfYCMhn6Ai4Z+f4uHfn+KiH5/ioh9gImJfIKJiHuEiIh7hYeHe4aGiniAjIp5f4yKen6Minx9i4t8fIuMfHyKjHt9io15f4mNd4KIjHWEh4t1h4eKdYiGj3R/jI91fYyPd3uLj3l5i497eYqPenqKkHh8iZB0f4mQcYKIjm+Gh4xuiIaKbomFlXJ+i5RzeouTdneLknh2i5J5doqSeHeJknV7iZFwf4iQbIOHjmmHh4xoiYaIaIqFmXF9i5hyeIuXdXSLlndyipV3coqUdnWJk3J6iJJtf4iQaISHjWWIholkioWFZIuEnHJ8i5tzdoqadXGKmHZvipZ2b4mVdHOIlHB4iJJrfoePZ4OGi2SHhYdjiYWCY4mEnXR8ipx1dYqadm+KmXZtiZd1bYmVcnGIk292h5FqfIaNZ4GGiWSFhYRkhoR+ZIeDm3d8ipp3dIqZd2+Jl3dsiZZ1bYiUcm+Hkm90h49reYaLaH2FhWeBhIBmgoN6Z4OClnp8iZV6dYmUeXCJk3htiJJ2bYiQc2+HjnByhottdoWGa3mEgWp8g3xqfYJ2an6Cjnx9iY58domOe3GIjXpuiIx3bYeKdW6GiHJwhoVwcoWBbnWEfG53g3dteIJybnmBhX59iIV+d4iFfXKIhXtvh4R5bYaDd22GgXVuhX5zb4R6cnCDdnFxgnJxc4FucnSAgn+AkYJ/gZCCf4KQgoCDj4KAg4+DgIOOg4CDjYOAg4yEgIOMhICDi4R/hIqEf4SKh3yBkId8g5CHfYSQh36Fj4d/hY6If4WOiX+FjYl+hoyKfoeLin2Ii4p9iIqJfYmJjHaBkIx3gpCMeYSPi3uEj4x9hY6MfoWOjX6FjY59hoyOe4iLjnmKio54i4qNeIuJknGAj5FzgY+QdoGPkHqBj499go6PfoKNkH2EjZB7hoyQeIiLkHWLio50jImNc42Il25/j5Zxfo+VdH2Pk3l8jpJ8fY6Rfn+NkX2BjJF6hYuQdomKj3KMio1wjomLb46Im25+j5pwe4+YdHiOlnl3jpR9eI2TfnqMkXx+jJB5g4uPdIiKjXCMiYpujoiHbY+HnnB9jp1yd46bdnOOmHpxjZV9co2TfnaMkXx7i494gYqNdIeJinCLiIZujYeCbI6Gn3R8jp52dY6beW+NmH1tjZZ/boyTf3KLkHx3i455fomKdYSIhnGIh4Jvi4Z9bouFnXl8jpx7c42afW2Nl39qjJSAa4yRf26Ljn10iot6eomHd4CHg3SEhn5yh4V5cIiEmH97jZd/c42VgW2Mk4JpjJGCaYuOgWyKi35xiYd8doiDeXuGfnZ/hXl1goR0dIOCkYN8jJCDdIyPhG2MjYRqi4uDaYqJgmuJhoBuiIJ9cod+e3aFeXl6hHR4fINwd36BiIV8jIiFdYuHhW+LhoVrioSEaYmCg2qIf4Fsh3x/b4Z4fXKEdHx0g297d4FreniAg3+Bl4N/gpaDf4SWg4CFlYOAhZSDgIaTg4CGkoSAhZGEgIWQhICFkISAhY+EgIWOiHuCloh8hpaIfYmViH6LlYh/jZSIgI2TiYGNkoqAjZGKgI2Qi4CMj4t/jI+Lf4uOjnWClo13h5WNeYqVjHyNlIx+j5SMgY+TjYKQko2BkJGOgJCQj3+Qj49+kI6PfY+Ok3CClZJyhpWRdYmVkHqLlI9/jZSOgo6Tj4OPko+DkJGQgZGQkH+Rj5B9ko6PfJGNmGyBlZdvg5WVdIWUk3qGlJGAh5OQhImSj4aLkY+FjpCPgpCPjn+Sjo18k42Me5KMnGuAlJtvf5SYdH+UlXt/lJKCgZOQhoOSj4iHkY6Hi5CMhI+Pi4CSjYl9k4yHe5OLn25+lJ1xe5Sad3mUl354k5OFeZKQiX2RjoqCkIyIh4+KhYyOh4GQjIV+kouCfJKKoHN9lJ53d5SbfHOTl4Jyk5OIc5KQi3eRjIx8j4qKg46Hh4mMg4ONi4CAkIl8fpGInnt8k5x9dZOZgm+TlodtkpKLbpGOjnKQio54joeMfo2DiYWLf4aKiXuDjIh3gY2GmoJ8k5iEc5OWh22Sk4tqkY+Oa5CLj26Ph490jYONeot/i4CJe4iFiHeFiIZyg4mEk4h7kpKJc5KQi22RjY5pkIqPaY+HkGyNg49xjH+Odop7jHuIdol/hnKHgoRuhYSCi4t8kYuMdJGJjm2Qh49qj4SQaY6BkGuMfo9uinqOcoh2jHaGcop6hG2IfYJqh3+Ag3+BoIN/hKCDgIafgoCInoKAiZ2DgImcg4CJmoOAiZmEgYiYhICHl4SAh5aEgIaWiHuDn4h8iZ+IfY6fh36SnoeAlZ2HgZaciIKWm4mDlZmKg5SYi4OSl4uDkJaMgo+WjnWEn413jJ+MeZKei3yXnouAmp2Lg5ybi4acmoyHm5mNh5mYjoeYl4+GlpaPhZOVk2+En5JxjJ6QdZKejnuXnY2BmpyMhpybjYqcmo2MnJmOjJuYj4ual4+KmJaPiZaVl2uDnpZuiZ6TdI+ekXyTnY+ElpyNi5ebjI+ZmoyRmpiMkZqXjZCalo2OmZSMjJiTm2qCnpluhp6WdYmdk36MnY+Ij5yNj5Gbi5STmYqWlpiKlpiWiZSalIiSmpOHkJiSnW2AnptxgZ2YeYOdlIOEnJCMhpuMlIqaipmNmIibkpaGmpWUhZiYk4OVmZGBk5iPnnN/nZx3fZ2Zf3ydlIh9nJCRf5qMmIKZiJ2Hl4WejZWDnZKTgJuWkX6Yl497lpeNnXt+nZt/ep2Yhneck452m4+WeJmKnHyYhp+ClYOgiJOAn46QfJ2SjnmalIx2mJSKmoR9nJiHd5yVjXObkZNymoyZdJiInniWhKB9k4ChhJF8oIqOeJ6Oi3WckYlxmpGGlYt8m5OOdpuQknKajZdwmImbcZaEnnSUgKB6kXyggI54n4WLdJ2KiXGbjIZtmo2DjpB8mo2SdpmLlHGYiJhvl4Sbb5WAnXKSfJ53j3iefIx0nYGJcZuFhm2ah4NqmIiAgICAfoCAgH6AgIF+gIGAfYCBf3yAgX18gIF7fICBenyAgHp8f4B6fX6Ae35+gHx/f4OAf3+DgH9/gn9+f4N+foCFe32AhXZ8gYRyfIGCb3yAgHB8f4ByfX2AdH57gHZ/fomAgH6Jf4B/hn6Af4d+f4CJen2BiXR9g4ZufIOCa3yCfmt8gH1ufX1+cX56f3N/fZGAgH6QgIB/i3+AgIl/f4GLfX2Dinh8hYZxe4aAbHuFe2p8gnprfX58bn57f3F/fpSBf36Tg39/kIR+gIuCfYGKgHyEiXt7h4R1eoh8b3uIdmt8hXZrfYF5bX58fW9/gJSCf4CUhX6BkYh9gYyGfIGHgXmFhXt5in92eYx3cnqMcW57iXJsfYN3bH5+fG1/gZGCfYGQhn2Cj4l8gouJe4KEg3eHf3l3jnh3eZFwdHqQbXB7i29sfYV0a35/emx/g4aCfISGhXuEhYh6hIOIeIN+g3aLdnl1k294eZVrdXqSanB8jG1sfYZyan5/eGt/h3yBe4h8gnqKfIV5iniHeItyg3aRbH13lWl6eZVndnuRaHB8i2tsfYVxan5/dmp/iXWAe4p1gHqMdIJ6j3KDeZFtgnmTaIB5lGV7epJldXyNZnB9iGpsfoJwan9+dWuAiG+Ae4lvgXuLboF7jWyBe49pgHuQZn57j2R5fIxkdH2IZm9+hGtsf4Bwa399dWuAhWyAfIZrgXyHaoF8iGiAfIlmf3yKZXx9iGR4fYZlc36EaG9+gWxsf35xa4B7dm2AfoJ/fX6Cfn1/gX19f4F7fX+Ben1/gXh+gIB3foCAd35/gHh/f4B5f36Ae4B9gHyAfIl+fnyJen59iHZ+fodyfn+Gbn6AhGp+gYJofoGAaX6Afmx+fn5vf3x+c396f3aAe5N9f3uSeH99kXJ+fo5tfoGLZ36DhmN+hIFhfoV9Yn6DemZ+gHpqf317bn95fXKAe5p+f3yZeX9+l3R+gJJvfoOMan2GhWV9iH5ifYh4Yn2HdGR+g3Rof353bH96enCAfZ1/fn6cfX6AmHp9gpJ2fYWKcXyJgmx8jHlofI1yZnyLbmZ9h29ofoFza398eG6AgJuBfYGZgX2ClYF8hI5+e4iFeXuMe3N7kHJue5FranyPaGl9i2pofoRwan99dmyAhJKCfISRhXyFjIZ7h4WEeot8f3qPc3d6lGtyepZlbnuUZGt9jmdpfoZtaX9/c2qAiIaCe4iEhnuKgYh6i3qHeo9ygXqUaXp6mGN0eplgcHuWYGx8j2RpfodraH9/cWl/i3mCe4x4hXqOdYd6kG+GeZNognmXYXt5ml52epldcXuUXm19jWNpfoVpaH9/cGl/jG6Be45tgnqQa4R6kmeEepVigXqXXXx6l1t3e5VbcnyQXm19imNpfoNpaH99b2iAimiAe4tngXuNZYF7kGKBe5Fff3uSXHt7kVp3fI9bcX2KXm1+hWNpf4BpaH97b2mAhWWAfIZkgXyIYoB8imB/fItefXyLXHp9ilx1fYdecX6EYW1/gGZqf31raYB6cWqAfYF/gH2BfYB9gXqAfoF4gH6Bd4F/gHaBf4B2gX+Ad4F/f3iBf396gX5/e4F9gHyBeoh9gXqIdoF8h3CBfYVqgX+DZoGAgWSBgX9kgYF9Z4GAfGuBfnxwgXx9c4F6fXeBepF7gXuQcoF9jmmBf4pigYKFXYGEgFqBhntbgYZ3X4GEdWSBgXZqgX14b4F5enOBfZd7gX6VcYGAkWmAg4xigIaEXYCJfFuAi3RbgItvXoCIbWOAhG5ogH9ybYF6dnCBgJl8gIGWdYCDkW5/h4hpf4p/ZH+OdWJ+kGxhf5BnYn+NZWWAiGhogIJsa4B7cm+AhJR+f4WRe36Hi3d+i4FzfY53bn2SbGt9lWRofpVfZ36SXmd/jGJogIVoaoB9b22AiYqAfYqHgH2MgX59j3h7fJNtd3yXZHJ8mlxufZpZa36WWml+kF5pf4dlaYB/bGuAjX2BfI56g3yQdYN8k22BfJdkfHybXHZ8nldxfJ1VbX2YV2p+kVxof4hjaH9/ammAkHCBfJFug3yTaoR7lmOCe5lcfnudVnh8nlNzfJxTbn2XVmp+j1tof4ZiZ39+aWiAkGaBfJFlgnyTYYJ8ll2BfJlYfXybU3l8m1FzfZhSbn2SVmp+i1tof4NiZn98aWeAjGCAfI1fgXyPXYB8kll/fJRWfH2UU3h9k1JzfZBUbn6LV2p/hV1nf39jZoB6ameAhl6AfYddgH2IW399ill+fYtXe36MVnd+ilVzfodXbn+EW2p/f2Bnf3tmZoB3bGeAfYF/hH2BfIR9gXqEfoB4hH+AdoR/gHaFgH92hYB/d4R/f3mEf397hH5/fYN+f36DeoR8hXuEdYV8g26FfoJohX+AZYSBfmOEgnxlhIJ6aISBem2Ef3pyg317doN7fHmCfIp6hX2JcIV/h2aFgYRfhIR/WoSGelmEiHZbhIdyYIOFcWaDgnJsg350coJ6dnaCgY96hYKNboSEiWSEh4NchIp7WIONc1iDjm1ag41oX4OKZ2WDhmlrgoBscIJ7cXOCho97hIeMcIOJhmiDjH5igpB0XoKTa16ClGNfgpNeY4KQXmeCimFrgoNmb4J8a3KBi4t8goyHdoKOgHCCkXZrgZVraIGYYWaBmllmgZlWZ4GVVmmBjlprgYZhbYF+aHCBkIF+gZF9e4GTdniAlmx0gJpicYCdWG6An1JsgJ1QaoCZUWqAkVdrgYhebIF/ZW2Bk3WAgJVxf3+Xa31/mmJ6f55Zdn+hUnJ/ok1vf6BMbH+aT2qAklVpgIhcaoB/Y2uAlWmAf5ZmgH+YYX9/m1p9fp9TeX6hTnR+oUtwf55LbH+YT2qAkFRogIZbaIB9Y2mAk2CAf5VegH+XWn9+mVV9fpxQeX6eTHV+nUtwf5lMbH+TUGl/i1VngIJcZoB7Y2eAjluAf49af3+RV35/k1N8f5VQeX+WTnV/lU1wf5FObH+LUmiAhVhmgH5eZYB4ZWaAhlqAf4dZf3+IV31/ilV7f4xTeH+MUXR/ilFvf4dTa4CDV2eAflxlgHliZIB1Z2aAfYB/iX6AfIh+gHqIf4B4iH+Ad4iAf3eIgH93iIB/eYeAf3uHgH99hn9/foV+f3+EfIF8iX2BdYl+gW+IgIBqiIF+Z4iDfGaHhHpoh4N5bIeCeHGGgXl2hX56eoR8e32DgIR7iYGDcImCgWeIhX9giId7XIiJdlyHinJfh4lvZIaHbmuFhG9xhYBxdoR8dHqDhoZ6iIeEboiJgWSIi3xdh451WYeQblqGkWhdhpBkY4WNY2mFiGVvhIJodIN8bHiDjYV6h46Db4ePfmaHknZghpVuXYaXZV6Fl11hhZZZZoSSWGuEjFtwg4VgdIN9ZXaCk4F7hpR+coaVd2uFmG9mhZtkZISdW2WEnVRnhJtQaoSXUG2Dj1Rwg4dacoJ+YXSCmHl9hZh2d4Sab3KEnWVug6BbbIOiUmuDokxrg6BKbIOaTG2CklFvgohXcIJ/XnKBm29+hJtse4OdZXeDoF10gqNUcYKlTW+CpEhtgqFHbYKbSmyCkk9tgohWbYF+XW6Bm2V/g5xifYKeXXqCoFZ3gqNPdIGkSnGBo0dugaBHbIGZSmuBj1BqgYZWaoF8XWuBl15/gphcfYKaWHuCnFJ4gZ9NdYGfSXGBnkhugZpJa4GTTGmBilJngYFYZ4F5X2iAkFp/gpFYfYKTVXuClVJ4gZZOdYGXTHGBlUttgZFMaYGLUGeBg1VlgXxbZYB1YWaAhVp/goZZfYKIV3qCilR3gotSdIGLUHCBiVBsgYZSaIGBVWWBfFpjgHZfYoBxZWSAf4B/jH+AfYx/gHuMgIB6jIB/eYuBf3mLgX96ioF/e4qBf32JgH9/iIB/gId/f4GFf399jIB/d4yBfnKMgn5ui4R9bIuFe2yKhnpuioZ4cYmFeHaIg3h7h4F5foZ+eoGFhX57jIV+coyHfWuMiHtli4p4YouMdWKKjXFmiYxua4iKbXGIh253h4NvfIV/cn+EjH56jI19b4yOe2aLkHdgi5JyXoqTbF+JlGdjiZJjaYiPYXCHi2J2hoVleoV/aX2ElHx6i5R7b4uWd2aKl3JhiplrX4maY2GImlxliJhYa4eUV3GGjlh2hYdceoR/YXyDm3l7ipt2cYqccmmJnmtliJ9iZIigWmWHoFNph51PboaYT3KFkVF2hYhWeYR/XHqDn3N8iaBwdIiha26Io2Nqh6RaaYelUmqGpExshqFJb4WaSnKFkk50hIhTdoN/WXeComx9h6Jpd4ejY3KHpVxuhqdUbYanTWyFpklthaJHboSbSXCEkk1xg4dTcoJ9WXOCoGV+hqFieYaiXXWGpFdxhaVQb4WmS22EpEhthJ9HbYSYSm2Dj05tgoRUboJ7Wm+Bm2B+hpxeeoadWnaFn1VzhaBQcISgTG2EnkprhJlKaoOSTWmDiVFpgoBXaoF3XGuBkl1+hZNce4WUWXeFllVzhJdRcISWT22ElE1qg5BOZ4OJUWaCgVVlgnpaZYFyYGeAhl5+hYdde4WIWneFilhzhItVb4SKU2uDiFNog4RUZYJ/V2OCeVthgXNfYoFuZGSAgH9/kIB/fpCBf32QgX98j4F/fI+Cf3yOgn99jYJ/foyCf3+Lgn+BioF/gomAf4OHg31+kIN9epCEfXaPhX10j4Z8co6He3OOiHp1jYh5eIyHeHyLhniAiYR5g4iBeoWHinl8kIp6dpCLeXCPjHlsj453ao6PdGuNj3JujI9vc4uNbnmKim5+iYZvgoiCcYWGknd7j5N3c4+TdmyPlHRnjpZxZo2WbWeMlmhrjJVkcYuSYniJjWN9iIhkgYeDZ4SGm3R7j5t0cY6bcmqOnG9ljZ1rZIydZWeMnF9si5pbcoqWWXiJkFl9iIlcgYaCX4OFonJ7jqJwcY2ibmqNo2pmjKNkZYujXWiLoVdtip5Tc4mZUXmIkVJ9h4lWgIaBWoGEp257jKdscoynaWuMp2Roi6deZ4qnV2qKpVFuiaBOc4iaTXeHkk97hohTfYV/WH6EqWp8i6lodIupZG6LqV9qiqlZaYmoU2uJpk9uiKFMcYeZTHSGkE93hYZTeYR8WHqDpmd8iqZldYqnYXCKp1xsiadXaommUmqIo05sh55NboaWTnCFjVFyhIJVc4N5WnWCn2R9iqBidomgX3GJoVttiaFXa4igU2qHnVFqhpdQaoWQUmuFh1Vsg31ZboJ0XW+BlGR9iZVid4mWYHKIl1xuiJdZa4eWVmmGk1Vnho5VZoWHVmaEf1lng3ddaIJvYWqBh2V9iIhkeIiJYnOIil9uh4pdaoaJW2eGhlplhYJaY4R9XGKDdl9ignBiY4FqZmWAgn+AlYJ/gJSCf3+Ugn9/k4N/f5ODf3+Sg3+AkYN/gZCDf4KPg3+EjYJ/hYyCf4WKh3t/lId7fZSHfHyUiHx7k4l8epKKe3uRint9kIp6gI+KeYOOiHmHjYd5iYuFeoqKj3Z+lI92epSPd3eTkHh2k5B3dZKRdnaRkXR5kJFxfY+PcIKNjXCGjIpwiouHcouJmHF9lJhyd5OYc3OTmHNxkphycJGYcHKQmGx2j5dpfI6UZ4GNkGaGi4xnioqHaYuIoW58k6BudZOgb3CSoG9tkp9tbZGfanCQnWV1j5the46XXoGMkl6Gi4xfiYmFYYuIqGt7kqhsc5KnbG2RpmtqkaVoa5CkZG6PoWB0jp5be42ZWYGLkliFiopaiIiCXImHrWp7ka1qcpGraWyQqmdpkKlkaY+nYG2OpFxyjZ9YeYyZVn+KkVaDiYhYhYd/W4aGrml7kK5pcpCtaGuPq2Voj6piaI6nXmuNpFpwjJ5XdouXVnuJjld+iIVZgYZ7XIGFq2p7j6tpco+qZ2yPqWRojqdhZ42lXWmMoVpti5tYcYqTWHWIill4h4BceoV2X3yEo2p8jqNpc46jaG2OomVojaFiZ4yeX2eLml1pipRcbImNXG+HhF1xhXpgdIRxY3WCl2x8jZhrdI2YaW6Nl2dpjJZkZouUYmWKkGBmiYtgZ4eEYWmGfGJrhHNlbYNrZ2+BiW58jIludYyKbG+Mimpqi4loZoqIZmSJhGVjiIBlYoZ6ZmOFc2dkg2xpZoFlbGmAg3+Am4N/gZuDf4Kag3+CmoN/g5mEf4OYhH+EloR/hZWEf4aUhH+HkoR/h5CDf4ePinqAm4p7gZqKe4KainyDmYt8hJiLfIWXjHyHlox7iZWMe4yTi3qOkYp7kJCIe5COk3OAmpN0gJqSdoCakneBmZJ4gpiTeISXk3eHlpJ2ipSSdI2TkHSRkY10ko+LdZOOnG1/mpxufpqbcX2ZmnN9mJp0fpeZdIGWmXKElZdwiZSVbo2SkmyRkI9sk4+LbpSNpWl+maVqe5mjbXiYonB4mKBxeZefcX2WnW6ClJtrh5OXaY2Rk2eRkI5nk46IaJSMrWd9mKxod5iqa3SYqG1yl6VvdJajbniVoGx+lJxohZKXZYuQkmSQj4tkko2EZZKLsmd8mLBodZeua2+Xq21tlqhub5WlbXSUoWp6k5xngpGWZIiPj2ONjYdjj4t/ZJCJs2p7l7Frc5evbGyWrG1qlalua5SlbG+ToGp2kptnfZCUZYOOi2WIjIJliop6ZouIr217lq5ucZasb2qVqW9nlKZvZ5OibWuSnWtxkJdqd46PaH2MhmiBin1phIh0aoWGp3J7laZycZWlcmqUonJmk6BxZZKccGeRl25sj5BtcY2JbHaLgGx5iHdtfIZubn6Em3Z7lJp2cpSZdmqTmHVmkpV0ZJGSc2WPjXFnjYdwa4uAcG6JeHFyh3BxdIRoc3eCjHl7kox5c5KLeWuRi3hmkIl3Y4+GdWKNgnVji310ZYl2dGeHb3RqhWh1bYJidnCAhH+BpYR/g6WEf4SkhH+Go4SAh6KEgIighICJn4WAiZ2FgIqbhYCKmYWAipiEgImWjHqCpIx6hqSMe4qjjHyNo4x9kKGMfpKgjH6Tno1+lZ2NfZabjX2XmYx9l5eLfpaVlXKCpJVzh6SUdYujlHiPopN6kqGTe5Wgk3yXnpN7mpyTe5ybknqdmZB6nZeOepuVn2uCo55shaOdcImim3SMopp4j6GZepOfmHqWnpd6mpyWeJ2alHefmJF3n5aOd56UqGWBo6dogqKkbYSionKHoZ93iqCdeo6fm3qTnZl5mJuWd5yZk3Wfl491oJWLdZ6Tr2R/oq1nfqKqbH6hp3KAoaN3g5+geoienXuOnJl6lJqVd5qYkHWdlot1n5OFdZ2Rs2Z+obJpeqGubnihqnR4oKZ5e5+ifICdnX2Im5h7j5mTeZWXjHealIZ2nJF/dpuPtGt8obJudqCvc3Kgq3hxn6Z8dJ2hf3mcnH+BmpZ+iZePfJCViHqVkoB6l494epaMsXN8oK91c5+seW6fqH1snqOAbpyegnOamIJ6mJKBgpWKgImSgn6Oj3p+kIxyfpGJqXp7n6h8cp6lf2ydoYFpnJ2EaZqYhW6YkoV0loyEe5OEg4GQfIKGjXSCiYlsgoqGnYF7nZyCcp2ahGucl4VnmpSHZ5iPh2qWioduk4OHdJB8hnmNdIV9im2FgIZlhYKDj4Z7m4+GcpuNh2uai4hnmIiJZZaFiWaUgIlpkXqIbY5ziHKKbYd1h2aHeINfh3uAhH+CtIR/hbSEf4izhICKsoSAjLCEgI2uhICOrISAj6qFgI+ohYCOpYWAjqOFgIyhjXqEs4x7jLOMfJOyjH2ZsYt+nbCMgKCujIGirI2Bo6qNgaOnjYGjpY2CoaONgp6hlnKFs5Vzj7KUdpiyk3mfsZJ9pa+SgKmukoKsrJKDramSg62nkoOspZKEqqORhKagn2qFsp5tj7KccZixmnegsJh9pq+XgaqtloWtq5WGr6mUh7Cmk4awpJKHrqKQh6mfp2WEsaVojbGjb5Sxn3ebsJx+oa6ahaatmImqqpaLraiUi7Clkoqwo4+Kr6CMi6udrmSDsaxoiLGocI6wpHmTr5+Cma6bip6smI6kqZWQqaeRkK2kjo+voYqPrp6Gj6qbsmiBsK9tg7CrdYavpn+KrqGIj62cj5arl5SdqJOVo6WOlaiiiZSrnoSUq5t/lKmXs3B/sLB1fq+sfH6vp4aBraGOhqublY2plpmVppCanKOKmqOfhJqnm36Zp5d4mKWTsHt+r61/eq6phXitpI15rJ6VfqqYmoSnkp6No4yflaCFn5ybfp6gl3idopNxnaCPqYZ9raeJd62jjnSsn5R0qpmad6eTnn6kjaGFoIeijZyAopSXeKGZk3Ggm45roJqKno98q52RdqualXKplplxp5Gdc6SMoHihhqJ/nYCjhph5o4yTcqKRjmuhk4lloJOFkpR8qZGWdaiPmHGmjJtvpIiecKGDoHSdfqF5mXiif5RyoYWPa6GJimWgi4Vfn4yA";
const motionScale = [0.01684883050620556,0.00433762650936842,0.004340177867561579,0.022623971104621887];
const motionGain = [1.006247138424399,1.0072302234272068,1.0096379696305302,1.0106385551183341,0.9986893941540729,0.999687339757081,1.0000998365406673,1.0010975296140303];
const wakeBytes = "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YMXl+2TJ5v1ozOn+Rcr/8UbJ/PFIyPnyS8b28k7F8/NSxPD1V8Tt9lvF6/hgx+v6ZMrr/GjN7P1r0O7/T87/8VDO/fJSzfvyVMz581fM9vRay/T1Xszy92LN8fllzvD7aNHw/GvT8P5u1vIASP//7En//OxJ//rsSv/47Ur/9u5L//XvTP/08U3/9PJO//T0T//09lD/9vdR//f5Nfr86zb69es3+e/rOfnp7Dv55e0++OHuQfjf8ET43vFH+N/zSvnh9Uz55PZO+ej4KPP76yny8esr8ufrLvHf7DHw2O0179PuOu7Q7z7uz/BD79DyR+/T9Evw1/ZP8d34Iez66iLr7usk6uPrKOjZ6yzm0ewx5MvtN+PI7j3jx/BD48jySOTL9E3l0PZR59f3HuX66h/k7uoi4uLrJt/Y6yvc0Owx2srtN9nG7j7YxfBE2cXyS9rJ9FDczvZV3tX4H9766iDd7+oj2uXqKNfb6y3T0+sz0c3sOs/J7kHOx/BHz8jyTtHL9FTT0PZZ1tb4I9f76STV8ukn0ujqLM/g6jHL2es3ydPsPsfP7kTHzfBLx83yUsnP9FjM1Pddz9r5KtD86SvP9OkuzO3pMsjm6jfF4Os8w9rsQ8HW7knB1PBQwtTzVsXW9VvI2fhgy976Msv96TPJ9+k2x/HpOcTr6j7C5utDwOHtSb/e70+/3PFVwNv0WsPc9l/G3/ljyuP7O8j+6T3H+ek/xfTqQsPw60bB6+xKwOfuT7/k8FXA4vJawuH1XsTi+GLH5Ppmy+f9Rcn+6kbI++pIx/frS8Xz7E7E8O1Sw+3vVsPq8VrE6PRfxuf3Ysno+WbL6fxpz+z+T83/61DN/OtRzPnsU8v27VbK8+9ZyvHxXMrv82DL7fZjzez4Zs/s+2nS7f5r1O8ASv//2kv//NtL//rcS//43Uz/9t5N//XgTv/04k7/8+VP//TnUP/06lH/9e1R//fvOvn82jv59to8+e/bPfnp3D/45d1B+OHfRPjf4Ub43uRI+N/mS/ng6U354+xO+efvL/H72i/x8dox8efbM/Df3Dbv2N067tPfPe7Q4UHuz+NF7tDmSe/T6Uzv1+xP8N3uKOr62inp7tor6OPbLubZ2zLl0d0248veO+PI4EDix+NF48jmSePL6U3k0OxR5dfvJeL62ibh7dop3+LbLN3X2zHaz9022MneO9fF4UHXxONG18XmS9jI6VDZzuxU29XwJtr62ifZ7toq1uPbLtPZ2zLR0d04zsvfPc3H4UPMxuRJzcbnTs7J6lPQz+5Y0tXxKdP72ivR8NotzubbMcvd3DbI1t07xtDfQcTM4kfEyuVMxcvoUsfN7FfJ0u9bzNjzL8z82jDK89szx+rbNsTj3DvB3N5Av9bgRb7T40u+0eZQv9HqVsHS7lrE1vFex9z1Nsb82zfF9dw5w+7cPcDo3kG94uBFvN3iSrvZ5U+71+hVvdfsWb/Y8F3C2/RhxuD3PsP93T/C991BwPLeRL7s4Ei95+JMu+PkULvf51S83etZvt3vXcDe82HD4Pdkx+T6R8T+30fD+d9JwvTgTMHw4k+/6+RSv+jnVr/l6lnA4+5dwuLyYMXj9mPH5fpmy+j9T8j+4U/I+uJRx/bjU8bz5VXG7+dYxuzqW8bp7V7H6PFhyef1ZMvo+WbO6f1o0ewATf//wU3//MFN//nCTf/3xE7/9cdO//TKT//zzU//8tFQ//LVUf/z2VH/9N5R//biP/j8wED49cBB+O7CQvjow0P448ZF+N/JR/jdzEn43NBK+NzUTPje2U744d1P+OXhNe/6wDbv8MA47ubBOe7dwzzt1sU/7dHIQezNzETszNBH7M3USu3Q2E3t1d1P7dvhMOX5wDDl7cEy5OHCNeLWwzjhzsU74MjIP+DFzEPfw9BH38XUSuDI2U7gzt5Q4dXiLdz5wS7b7MEw2d/CM9fUxDfVy8Y71MXJP9PBzETSwNFI0sHVTNPF2lDUy99T1tLkLtL5wS/R7MIxz+DDNMzVxTjKzcc8yMbKQcfCzkbGwdJLx8LXT8jF3FPKy+JWzNLmMMn6wjLI7sM0xePEN8LZxjvA0cg/vsrMRL3G0Em9xdVOvsXaUr/I31bCzeVaxNTqNcH7xDbA8MU4vebGO7veyD+41stDttDOSLXM00y2ythRt8rdVbnN41m80elcv9fuO7v7xzy688c+uOrJQLXiy0Sz285IstbSTLLS11Cz0NxUtNDiWLfS51y61u1fvdvyQbj8ykK39ctEte3NRrTnz0my4dJNstzWUbLY21Sz1uFYtdbmW7jX7F672/Jhv9/3SLn9zkm49s9Kt/DRTbbq1E+15ddSteHbVbbd4Fi33OZbutvrXr3c8WHA3/djw+P8T77900+++NRRvfLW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";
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
const wakeHeight = (ride: number) => 0.79 + ride * 0.001;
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
    [frontTyre, frontAxle, "Front tyre", -0.3],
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
  const plate = ([x, y]: number[]) => [x!, y!, endplateBeam(y!)];
  along("Rear wing tip", 0.7 * rear, rearEndplate.map(([x, , top]) => plate([x!, top!])), 3.25);
  along("Rear endplate", 0.3 * rear, rearEndplate.slice(4).map(([x, base]) => plate([x!, base!])), 3.25);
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
const diffuserRoof = Array.from({ length: 97 }, (_, i) => {
  const x = mix(floorPlan.kick, floorPlan.exit, i / 96);
  return { x, y: channelRise(x) };
});
export function diffuserLayer(speed: number, floorSpeed: (x: number, rise: number) => number) {
  const { lead, kick, exit } = floorPlan;
  const edge = diffuserRoof.map(({ x, y }) => ({ x, y, speed: floorSpeed(x, y) }));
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
    mean: (x: number, rise?: number) => (rise !== undefined && x <= release ? rise : shed(x, channelRise)),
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
  yield;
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
  yield;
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
  yield;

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
        h = fraction * mix(Math.min(floor * throat, floor + 0.019), gap, Math.max(entering, smooth((x + 3.35) / 0.4)));
        h += fraction * (0.25 + 0.24 * induced) * (1 - Math.exp(-exit * 2.35));
        side += z * 0.45 * smooth(exit / 0.88);
        cp =
          (entering === 1
            ? 0
            : foreWing.field(x - sweep(z / frontHalf), h - floor - frontRise(z / frontHalf, 0)).cp * (1 - entering)) +
          entering * floorCp(x) -
          0.16 * bell((x - tail - 0.14) / 0.32);
      } else if (layer === "outer") {
        const wheelX = x < -1.7 ? x - frontAxle : x;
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
            (0.843 + 0.058 * smooth((x + 2.2) / 0.75)) *
              smooth((x + 3.14) / 0.9) *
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
      const axle = tyre === frontTyre ? frontAxle : 0;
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
        const separation = smooth((x + 3.02) / 0.55);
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
        const x = distance - (rear ? 0 : -frontAxle);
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
          const deflection = smooth((x + 2.88) / 0.29);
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
  yield* endplateFlow(flow, solution.dive, floor, frontAxle, frontTyre.radius, hubHeight(frontTyre), outboard(frontTyre));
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
      const envelope = 0.071 + (flapExit - 0.052) * smooth((local + 4.445) / 0.558) + 0.055 * f;
      y = Math.max(y, envelope);
      // Inwash passes between the wishbones. The separate tyre
      // stream tubes carry the shoulder and outboard branches.
      const split = smooth((x + 3.87) / 0.6);
      const side = mix(v * frontHalf, 0.274 + 0.163 * f, split);
      const h = mix(y + floor + dy, 0.284 + 0.018 * f + floor * (0.59 - 0.3 * f) + 0.07 * foreWing.induced, split);
      const radius = frontTyre.radius;
      const front = x - frontAxle;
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
      const fade = 1 - smooth((x + 3.17) / 0.49);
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
      const pillar = smooth((x + 3.05) / 0.61);
      const shoulder = smooth((x + 2.12) / 0.7);
      const z = 0.013 + 0.061 * f + 0.08 * pillar + 0.126 * shoulder;
      const y =
        floor +
        mix(crown + 0.045 + 0.075 * f + displacementChange * smooth((x + 4.15) / 1.2), 0.918 + 0.071 * f, pillar) -
        0.116 * smooth((x + 1.42) / 0.48);
      const slope = prev ? (y - prev[1]) / 0.025 : 0;
      const cp = 0.4 * bell((x + 4.44) / 0.13) - 0.31 * bell((x + 2.5) / 0.26) - 0.34 * slope * slope;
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
      const x = -2.83 + j * 0.015;
      const u = clamp((x + 2.56) / 0.71);
      const arch = Math.sin(pi * u);
      const z = 0.751 + 0.04 * f + 0.035 * bell((x + 2.67) / 0.16) - 0.068 * smooth((x + 2.31) / 0.72);
      const y = floor + 0.07 + 0.018 * (i % 2) + 0.009 * arch - 0.004 * smooth((x + 2.16) / 0.46);
      const deficit = 0.26 * Math.exp(-(x + 2.83) / 0.65);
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
    const spread = frontHalf + 0.095 * Math.max(0, x + 3.88);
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
          entry = smooth((x + 2.55) / 0.36),
          inside = smooth((x + 2.19) / 0.53);
        const z = s * (0.365 + 0.049 * i + 0.021 * entry + (0.036 - 0.003 * i) * inside);
        const { rise, deficit } = frontWake(x, z);
        const h = floor + 0.379 + 0.028 * i + 0.018 * entry - 0.026 * inside + rise * (x + 3.88) * 0.32 * (1 - entry);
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
        if (front && x > -3.67) break;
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
        drop += frontWake(x, z).rise * (1 - smooth((x + 2.75) / 0.6)) * (next - x);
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
    const ahead = mix(-4.45, -1.5, i / 120);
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
export function* wingCoordinates(vertices: Float32Array) {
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
    if (p % (2048 * stride) === 0) yield;
    const x = vertices[p]!,
      y = vertices[p + 1]!,
      z = Math.abs(vertices[p + 2]!);
    if (x > 0.1 && y > 0.6 && z <= span / 2 + 0.001) {
      const rise = spoon(z);
      for (let i = 2; i >= 0; i--) {
        const f = sections[i]!;
        const u = clamp((x - f.x) / f.c);
        const lift = i ? 1 : 1 + tipLift * (1 - u) ** 2;
        place(p, x, y - rise * lift, shape(z / (span / 2)), 13 + 2 * i, sections, i);
      }
    } else if (x < -3.65 && y < 0.45 && z < 0.73) {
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
    } else if (x < -3.65 && y < 0.45 && z < diveTip + 0.002) {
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

// Each finish sets the card's ground and everything drawn on it. Real
// paints the car and lights it. The others draw it in line, on a ground that
// runs from paperTop to paperBottom. There, surfaces take their own colour,
// or follow the ground behind them to sit a small step off it. Glow is the
// falloff inside an edge, light added in the dark finishes and shade taken
// away in Paper. Base starts Paper's shading below white so bright parts keep
// their form, and depth sets how far shadows and occlusion fall. Ice marks
// suction, and ember pressure and the one warm accent, in every line finish.
const ember = "#ff8f45";
// A diverging scale over a dark neutral: both signs brighten away from
// ambient, so strong loads stand out in either direction.
const pressureStops = [
  [-1, "#d8f6ff"],
  [-0.62, "#38c1ff"],
  [-0.28, "#2268cf"],
  [0, "#30363f"],
  [0.35, "#a5512a"],
  [0.7, "#ff9d3c"],
  [1, "#ffe9b0"],
] as const;
const tones = {
  real: {
    paperTop: "#181c21",
    paperBottom: "#0d1013",
    surface: "#30363f",
    ink: "#f4f5f5",
    calm: "#87a1b8",
    ice: "#36c4ff",
    sand: "#ffe441",
    glow: [0, 0, 0],
    follow: 0,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f4f5f5",
      muted: "#a3aab2",
      body: "#c9ced3",
      quiet: "#ffffffa8",
      fade: "#ffffff12",
      hair: "#ffffff26",
      hairStrong: "#ffffff63",
      rim: "#ffffff1f",
      drop: "#00000088",
      sheen: "linear-gradient(#1f242aeb,#15181deb)",
      glass: "#15181df2",
      mark: "linear-gradient(#ffffff2e,#ffffff14 70%)",
      markEdge: "#ffffff70",
      ground: "radial-gradient(ellipse at 50% 47%,#22282e 0%,#111418 59%,#0d1013)",
      cpScale: "linear-gradient(90deg,#288fff,#3cdb9f 64%,#ffe441 78%,#ff462f)",
      skinScale: `linear-gradient(90deg,${pressureStops.map(([at, hex]) => `${hex} ${50 + 50 * at}%`).join(",")})`,
      speedScale: "linear-gradient(90deg,#ff462f,#ffe441 45%,#3cdb9f 71%,#288fff)",
    },
  },
  paper: {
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
  ink: {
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
uniform bool painted;
uniform vec3 ${toneColors.map((name) => name + "Tone").join(",")},glowTone;
uniform float followTone,baseTone,depthTone;`;
const toneRules = toneOrder
  .map((name) => {
    const { page, paperTop, paperBottom, surface, calm, ice, sand } = tones[name];
    const { scheme, ...colors } = page;
    const variables = Object.entries({ paperTop, paperBottom, surface, calm, ice, sand, ...colors })
      .map(([key, value]) => `--${key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}:${value}`)
      .join(";");
    return `.f1-aero[data-tone=${name}]{color-scheme:${scheme};${variables}}`;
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
// Metres rolled, metres rolled this frame, and whether to draw a track.
uniform vec3 road;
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
  if(kind==11.&&road.z>0.)P.xz*=40.;
  P.y+=(ride+pitch*(P.x+${-throatX}))*lift;
  N=mat3(frame)*normal;
  part=kind>50.&&kind<60.?(int(kind)==50+selectedGear?46:41):int(kind);
  uv=tex;
  gl_Position=project(P);
  // The track runs past the far plane, behind everything else.
  if(kind==11.&&road.z>0.)gl_Position.z=.9999*gl_Position.w;
}`;
// Ambient skin keeps the surface tone. Suction cools to ice and pressure
// warms to ember, and both extremes lean towards the ink.
const stopColor = (hex: string) =>
  `vec3(${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(",")})`;
const pressurePaint = `
vec3 pressureTint(float cp){
  float s=pressureScale(cp);
  if(painted){
    vec3 c=${stopColor(pressureStops[0][1])};
    ${pressureStops
      .slice(1)
      .map(([at, hex], i) => `c=mix(c,${stopColor(hex)},smoothstep(float(${pressureStops[i]![0]}),float(${at}),s));`)
      .join("\n    ")}
    return c;
  }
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
uniform sampler2D art;
uniform sampler2D dash;
// The track's sideways offset and curvature at even distances ahead.
uniform vec2 lane[${roadPoints}];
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
// 1 paints the pressure field, 2 writes it out for the probe and -1 mutes the car.
uniform int paintMode;
${surfacePressure({
  half: frontHalf,
  sweep: halfWing(sweep),
  rise: halfWing((v) => frontRise(v, 0)),
  rearHalf: span / 2,
  tyres: [frontTyre, rearTyre].map((tyre, i) => ({ x: i ? 0 : frontAxle, height: hubHeight(tyre), radius: tyre.radius })),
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
vec3 studio(vec3 r,float rough){
  float ceiling=soft(r.y-.69,.05+.27*rough);
  float stripe=soft(r.x+.31*r.z-.17,.051+.3*rough);
  float edge=soft(abs(r.z)-.88,.04+.22*rough);
  return vec3(.12,.15,.18)*(.51+.48*r.y)+
    vec3(.94,.965,1.)*(ceiling*(.62+.38*r.z)+stripe*.52*smoothstep(.02,.33,r.y)+edge*.29+.31*soft(r.x-.73,.04+.13*rough))
    +vec3(.45,.29,.17)*soft(r.y-.04,.056+.11*rough)*max(r.x,0.)
    +vec3(.43,.52,.63)*soft(r.y+.19*r.z-.23,.016+.19*rough)*smoothstep(.2,.82,-r.x);
}
// Two-over, two-under twill. Fade the tow relief before its projected
// period falls below the pixel footprint. Keep the resin reflection smooth.
float twill(vec3 p,vec3 r){
  vec2 q=vec2(p.x+.81*p.z,p.y-.73*p.z)*385.;
  q=mat2(.7071,-.7071,.7071,.7071)*q;
  float footprint=max(length(dFdx(q)),length(dFdy(q)));
  float warp=step(2.,mod(floor(q.x)+floor(q.y),4.));
  vec2 tow=fract(q)*2.-1.;
  float crown=1.-mix(tow.x*tow.x,tow.y*tow.y,warp);
  float lobe=mix(r.x+.61*r.z,r.y-.51*r.z,warp);
  return (crown*(.34+.94*soft(lobe,.45))-.47)*(1.-smoothstep(.20,.92,footprint));
}
void main(){
  int k=part>=40?part:part%20;
  vec3 p=P;
  bool frontAxle=p.x< -2.;
  float hubHeight=frontAxle?${hubHeight(frontTyre)}:${hubHeight(rearTyre)};
  if(k==11){
    if(eye.y<0.||paintMode==2)discard;
    vec2 g=abs(fract(p.xz*2.+.5)-.5);
    vec2 line=1.-smoothstep(vec2(0.),fwidth(p.xz)*2.1,g);
    float fade=1.-smoothstep(.89,2.84,length(vec2(max(0.,abs(p.x+1.72)-1.54),p.z)));
    float halfWidth=frontAxle?${frontTyre.width / 2}:${rearTyre.width / 2};
    float wheelZ=frontAxle?${wheelCenter(frontTyre)}:${wheelCenter(rearTyre)};
    float contact=exp(-sq(min(abs(p.x),abs(p.x+${-frontAxle}))/.244)-sq((abs(p.z)-wheelZ)/halfWidth));
    float pool=exp(-sq((p.x+1.55)/2.)-sq(p.z/.735));
    float lit=visibility(p);
    float shade=painted?(.46+.54*lit)*(1.-.68*contact)*(1.-.51*pool):
      (1.-.38*(1.-lit)*(1.-smoothstep(1.4,2.6,length(vec2(p.x+1.72,p.z)))))*(1.-.5*contact)*(1.-.1*pool);
    vec3 ground=backdrop();
    if(road.z>0.){
      float ahead=max(0.,-1.8-p.x),along=road.x-1.8-p.x,at=min(ahead/${roadSpacing}.,${roadPoints - 1.01}),t=fract(at);
      vec2 from=lane[int(at)],to=lane[int(at)+1];
      float offset=mix(from.x,to.x,t)+${roadSpacing ** 2 / 2}.*mix(from.y,to.y,t)*t*(1.-t);
      float wide=abs(p.z-offset),px=fwidth(wide)+.01;
      // Marks across the road blur over the distance rolled in one frame.
      float blur=max(fwidth(along)*1.5,road.y);
      float stripe=clamp((abs(fract(along/2.)-.5)-.25)*2./max(blur,.02)+.5,0.,1.);
      stripe=mix(stripe,.5,smoothstep(.9,2.4,blur));
      float seam=(1.-smoothstep(.04,.04+blur*.5+px,abs(fract(along/12.)-.5)*12.))*.12/(.12+blur);
      float edge=1.-smoothstep(.09,.09+px,abs(wide-5.6));
      float kerb=smoothstep(5.7,5.7+px,wide)*(1.-smoothstep(6.7,6.7+px,wide))*smoothstep(.001,.004,abs(mix(from.y,to.y,t)));
      float verge=smoothstep(6.7,6.7+px,wide)*(1.-kerb);
      float rubber=exp(-sq((abs(p.z-offset)-.78)/.42));
      float grit=(hash(floor(vec2(along*3.,p.z*22.)))-.5)*(1.-smoothstep(.05,.5,max(blur*.6,px*6.)));
      float haze=exp(-sq(length(p.xz-eye.xz)/95.));
      if(painted){
        vec3 tone=vec3(.92,1.,1.08)*(.15-.045*rubber+.03*grit-.05*seam-.07*verge);
        tone=mix(tone,vec3(.62),edge);
        tone=mix(tone,mix(vec3(.86,.36,.04),vec3(.7),stripe),kerb);
        color=vec4(tone*shade*haze,haze);return;
      }
      float tone=.09+.05*rubber+.03*grit+.05*seam-.05*verge;
      tone=mix(tone,.5,edge*.8);
      vec3 mark=mix(mix(ground,inkTone,tone),mix(vec3(1.,.42,.12),surfaceTone,stripe),kerb*.85);
      color=vec4(mix(ground,mark*shade,haze),1.);return;
    }
    if(painted){
      float value=(.104+.032*max(line.x,line.y)+.027*pool)*shade;
      color=vec4(vec3(.92,1.,1.08)*value*fade,fade);return;
    }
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
    if(painted){
      // Even light from every side keeps the scale readable, also from below.
      float form=.62+.22*n.y*n.y+.16*max(dot(key,n),0.)+.16*facing;
      vec3 c=tint*(form*mix(1.,ao,.45)+.4*pow(1.-min(facing,1.),4.))+.05*soft(reflect(-v,n).y-.69,.11);
      color=vec4(mix(c,vec3(1.),.34*isobars(cp)),1.);
      return;
    }
    float form=(.5+.5*dot(key,n))*(1.-.1*depthTone),rim=1.-min(facing,1.);
    vec3 c=tint*(eye.y<0.?.86+.14*facing:(.8+.3*form+.05*n.y)*mix(1.,ao,.4));
    c+=glowTone*(.2*pow(rim,2.6)+.34*pow(rim,7.)+.02)*.7*tint;
    color=vec4(mix(c,inkTone,.3*isobars(cp)),1.);
    return;
  }
  vec3 r=reflect(-v,n);
  float sun=visibility(p+n*(lightFrame.z>1.?.0007:.003));
  p-=shift;
  float ao=1.,z=abs(p.z);
  // Contact shade follows the bodywork. The power unit sets its own below.
  if(part<40){
    // A work light from below while the camera inspects the painted floor.
    ao=painted&&eye.y<0.?1.:.57+.43*smoothstep(.0,.32,p.y);
    ao*=1.-.39*soft(length(vec2(p.x,p.y-${hubHeight(rearTyre)})),.394)*soft(abs(p.z)-.54,.21);
    if(p.x< -3.64){
      ao*=1.-.39*soft(z-.715,.031)*soft(p.y-rideAt(p)-.136,.116);
      ao*=1.-.45*soft(z-.103,.038)*soft(p.x+4.206,.091)*soft(p.y-rideAt(p)-.097,.075);
    }
    ao*=1.-.39*soft(p.x+2.23,.43)*soft(z-.818,.068)*soft(p.y-rideAt(p)-.11,.09);
    ao*=1.-.34*soft(p.x+2.23,.38)*soft(z-.814,.125)*soft(p.y-rideAt(p)-.06,.055);
    ao*=1.-.58*soft(p.x+1.97,.215)*soft(z-.465,.151)*soft(p.y-rideAt(p)-.43,.105);
    ao*=1.-.35*soft(p.x+2.055,.046)*soft(z-.621,.029)*soft(p.y-rideAt(p)-.585,.025);
    ao*=1.-.32*soft(p.x+2.03,.059)*soft(z-.368,.04)*soft(p.y-rideAt(p)-.565,.035);
    ao*=1.-.43*soft(p.x+1.34,.61)*soft(z-.46,.22)*soft(p.y-rideAt(p)-.185,.21);
    ao*=1.-.41*soft(length(vec2(p.x+${-frontAxle},p.y-${hubHeight(frontTyre)})),.334)*soft(z-.61,.192);
    if(lightFrame.z>1.6&&lightFrame.w<1.)ao=mix(ao,1.,.54);
  }
  float grain=hash(floor(gl_FragCoord.xy))-.5;
  if(painted){
    float diffuse=.32+.293*max(n.y,0.)+.53*max(dot(key,n),0.)*sun+.09*max(n.x,0.);
    if(part<40&&lightFrame.z>1.6&&lightFrame.w<1.)
      diffuse+=.19*facing+.21*max(dot(n,normalize(vec3(-.8,.52,-.69))),0.);
    vec3 ink=vec3(.057,.058,.062);
    float rough=.24,shine=.36;
    if(part<40){
      if(k==1||k==13){
        ink=vec3(1.,.475,.047);
        rough=.165;shine=.25;
        if(k==1){
          float h=p.y-rideAt(p);
          float belt=.213+.147*(p.x+3.9)-.058*smoothstep(-2.59,-1.99,p.x);
          belt=mix(belt,.502,smoothstep(-2.29,-2.05,p.x));
          belt*=1.-smoothstep(-1.605,-1.28,p.x);
          float aa=max(.0005,.55*fwidth(h-belt));
          if(p.x< -1.28)ink=mix(vec3(.065,.069,.078),ink,smoothstep(-aa,aa,h-belt));
          if(p.x< -3.86)ink=vec3(.065,.069,.078);
          if(p.x> -1.65 && p.x<-.27 && p.x+.93*h>-.954 && p.x+.93*h<-.336)ink=vec3(.06,.067,.086);
          // Bare carbon below the sidepod overhang.
          if(p.x> -1.65 && p.x<-.42 && h<.31)ink=vec3(.057,.058,.062);
        }
        if(k==13){
          float edge=p.y-rideAt(p)-.196-.11*(p.x+.84);
          if(abs(p.z)<.024)edge=p.y-rideAt(p)-.724+.239*(p.x+.78);
          ink=mix(vec3(.061,.071,.094),vec3(1.,.265,.046),smoothstep(.044,.05,edge));
          ink=mix(ink,vec3(1.,.475,.047),smoothstep(.156,.162,edge));
          ink*=1.-.68*soft(edge-.024,.007);
          if(abs(p.z)<.024)ink=mix(vec3(.054,.057,.06),vec3(1.,.46,.036),smoothstep(-.037,-.032,edge));
        }
      }
      if(k==14){
        float angle=fract(uv.y+.17);
        float bodyU=max(0.,(uv.x-.2)/.8);
        float split=sin(bodyU*10.+.35)*.023+.068;
        float paintMask=smoothstep(split,split+.002,angle)*(1.-smoothstep(.38,.382,angle));
        paintMask*=smoothstep(.166,.168,uv.x);
        paintMask*=1.-smoothstep(.32,.322,bodyU+.49*(angle-.18)) + smoothstep(.57,.572,bodyU+.49*(angle-.18));
        ink=mix(vec3(.063,.072,.09),vec3(1.,.475,.047),paintMask);
        float panel=min(abs(bodyU-.12),abs(bodyU-.57));
        float footprint=max(fwidth(bodyU),.0001);
        float seam=(1.-smoothstep(.00045,.00045+footprint,panel))*min(1.,.0015/footprint);
        ink*=1.-.77*seam*(1.-smoothstep(.36,.414,angle));
        rough=.174;
      }
      if(k==18){
        float line=p.y-rideAt(p)-.679+.097*(p.x-.42);
        ink=mix(vec3(.054,.055,.057),vec3(1.,.46,.034),smoothstep(0.,.002,line));
        rough=.18;
      }
      if(k==15){
        bool face=abs(n.z)>.72&&z>.65;
        float band=face?min(min(min(uv.y-.124,.939-uv.y),uv.x-.048),.72-uv.x+.58*(uv.y-.5)):min(min(z-.156,.646-z),min(uv.x-.12,.91-uv.x)*.31);
        if(face && n.z*p.z<0.)band=-1.;
        ink=mix(vec3(.067,.073,.082),vec3(1.,.49,.054),smoothstep(0.,.007,band));
        rough=.155;shine=.29;
      }
      if(k==16){ink=vec3(.095,.097,.101);rough=.28;shine=.3;}
      if(k==17){
        float radius=length(vec2(frontAxle?p.x+${-frontAxle}:p.x,p.y-hubHeight));
        ink=mix(vec3(.12,.124,.128),vec3(1.,.48,.043),soft(radius-.181,.0017));
        shine=.61;
        rough=.197;
      }
      if(k==2||k==9){
        rough=.74;shine=.196;
        float wear=sin(840.*p.z+sin(p.y*55.)*.08)*(1.-smoothstep(.3,2.7,fwidth(p.z)*840.));
        ink=vec3(.083,.084,.087)+.036*grain+.034*soft(abs(n.z)-.49,.23)+.007*wear;
        if(k==9){
          vec2 d=vec2(p.x< -2.?p.x+${-frontAxle}:p.x,p.y-hubHeight);
          float angle=frontAxle?tireSpin.x:tireSpin.y;
          d=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*d;
          vec2 st=vec2(d.x*sign(p.z),-d.y)/.7+.5;
          float mark=texture(marks,vec2(st.x,st.y*.80)).r;
          ink=mix(ink,vec3(.89,.901,.905),mark);
        }
      }
      if(k==3||k==7){
        ink=k==3?vec3(.32,.341,.366):vec3(.334,.328,.317);
        rough=k==3?.25:.185;shine=.86;
      }
      if(k==19){ink=vec3(.24,.295,.338);rough=.055;shine=1.12;}
      if(k==4)ink=vec3(.11,.125,.153);
      if(k==5){color=vec4(1.,.078+.28*pow(facing,6.),.02,1.);return;}
      if(k==6){ink=vec3(.18,.20,.223);shine=.323;}
      if(k==8){
        float stamp=texture(marks,vec2(uv.x,.802+.194*(1.-uv.y))).r;
        if(stamp<.25)discard;
        ink=abs(p.z)<.08?vec3(.96):vec3(.03,.04,.058);
        shine=.13;
      }
      if(k==0||k==12||k==10||k==16){
        float loom=twill(p,r);
        ink=(k==16?vec3(.078,.081,.086):vec3(.049,.05,.053))+loom*.05;
        rough=k==0?.31:.164;
        shine=(k==0?.178:.276)+.092*loom;
        if(k==10){
          float t=.5+.5*cos(uv.x*3.14159);
          float text=texture(marks,vec2(1.-uv.y,.802+.194*t)).r;
          ink=mix(ink,vec3(1.95,2.,2.1),text);
        }
      }
    }else{
      float tool=.012*grain;
      diffuse=.34+.24*max(n.y,0.)+.61*max(dot(key,n),0.)*sun+.17*facing;
      ao=.82+.18*smoothstep(0.,.19,p.y);
      ink=vec3(.291,.309,.331);rough=.19;shine=.83;
      if(part==41){ink=vec3(.424,.437,.449);rough=.116;shine=.95;}
      if(part==60){ink=texture(art,uv).rgb*1.12;rough=.42;shine=.16;}
      if(part==61){
        vec3 lit=texture(dash,uv).rgb;
        color=vec4(lit+studio(r,.12)*(.018+.12*pow(1.-facing,4.)),1.);
        return;
      }
      if(part==62){
        float loom=twill(vec3(uv,0.),r);
        ink=vec3(.086,.09,.096)+.05*loom;rough=.2;shine=.25+.09*loom;tool*=.3;
      }
      if(part==42){ink=vec3(.07,.078,.083);rough=.35;shine=.21;}
      if(part==49){
        float phase=uv.y*150.79645;
        float twillAmt=cos(phase)*sin(uv.x*760.+phase)*(1.-smoothstep(.7,2.8,fwidth(phase)));
        ink=vec3(.079,.082,.087)+.005*twillAmt;rough=.31;shine=.205+.009*twillAmt;
        tool*=.18;
      }
      if(part==44||part==46){ink=vec3(.77,.322,.118);rough=.23;}
      if(part==45){ink=vec3(1.,.405,.043);rough=.22;shine=.29;}
      if(part==47){
        float heat=(1.-smoothstep(.31,.78,uv.x))*step(p.x,-.5);
        ink=mix(vec3(.114,.102,.098),vec3(.279,.191,.123),heat*.76);
        ink=mix(ink,vec3(.167,.146,.19),soft(heat-.55,.25));
        rough=.33;shine=.42;
      }
      if(part==48){ink=vec3(.279,.287,.295);rough=.34;shine=.49;tool*=2.4;}
      ink+=tool;
    }
    float fresnel=pow(1.-clamp(facing,0.,1.),4.);
    vec3 env=studio(r,rough);
    if(k==3||k==7||k==41||k==43||k==44||k==46||k==47||k==48){
      // Brushed metals broaden the strip light along the grinding direction.
      float brush=soft(r.y-.45*r.z-.31,.045+rough*.32)*(.27+.73*abs(r.x));
      env=(env+vec3(.42,.435,.45)*brush)*mix(vec3(1.),ink/max(.001,max(ink.r,ink.b)),k==47?.35:.78);
      env=env/(1.+.34*env);
      if(k==7)env*=vec3(1.,.995,.98);
    }
    vec3 c=ink*diffuse+env*(shine+.33*fresnel)*(part>=40?.55+.45*sun:.31+.69*sun);
    // Daylight fills the open cockpit.
    if(road.z>0.&&k!=1&&(k<13||k>18||k==16))c=c*1.3+ink*.14;
    c+=vec3(.26,.315,.407)*fresnel*(1.-rough*.64);
    if(k==1||k==13||k==14||k==15||k==18){
      c+=vec3(.255,.257,.26)*soft(r.y+.21*r.z-.45,.025)*smoothstep(.28,.81,-r.x)*(.48+.52*sun);
      c+=vec3(.119,.118,.111)*soft(r.x+.47*r.z-.35,.082)*smoothstep(.2,.7,r.y);
    }else if(k==0||k==12){
      c+=vec3(.264,.257,.242)*soft(r.z-.39*r.x-.275,.023)*smoothstep(-.06,.52,r.y);
    }
    if(eye.y<0.)c+=vec3(.44,.46,.49)*pow(max(dot(n,normalize(vec3(.42,-1.,.2*sign(p.z)))),0.),7.);
    c*=ao;
    // Vortices glow orange and blue. A quiet car keeps them apart from its paint.
    if(paintMode<0)c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,.2)*.55;
    color=vec4(c+.012*grain,1.);
    return;
  }
  // Every line surface is one tone close to the ground. Form comes from a
  // wrapped key light and a thin falloff at grazing angles.
  float lift=.06,sheen=1.;
  if(k==2||k==9){lift=-.05;sheen=.6;}
  if(k==0||k==6||k==12||k==16){lift=.03;sheen=.9;}
  if(k==3||k==7||k==17||k==19){lift=.1;sheen=1.2;}
  if(part>=40){
    lift=part==42||part==49||part==62?.02:part==41?.14:.09;
    ao=.82+.18*smoothstep(0.,.19,p.y);
  }
  float form=(.5+.5*dot(key,n))*mix(1.-.4*depthTone,1.,sun);
  vec3 c=mix(surfaceTone,backdrop(),followTone)*(baseTone+lift+.2*(form-.55)+.06*n.y)*mix(1.,ao,.65*depthTone);
  float rim=1.-facing;
  float falloff=.2*pow(rim,2.6)+.34*pow(rim,7.);
  c+=glowTone*(falloff+.035*soft(r.y-.62,.22))*sheen*mix(.5,1.,ao);
  if(k==9){
    vec2 d=vec2(p.x< -2.?p.x+${-frontAxle}:p.x,p.y-hubHeight);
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
  if(part==61){
    // Ink on paper: the display keeps its hues and inverts its greys.
    vec3 lit=texture(dash,uv).rgb;
    float top=max(lit.r,max(lit.g,lit.b)),hue=top-min(lit.r,min(lit.g,lit.b));
    c=mix(mix(surfaceTone,inkTone,smoothstep(.05,.9,top)),lit,smoothstep(.12,.4,hue));
  }
  if(part==60){
    vec3 paint=texture(art,uv).rgb;
    float top=max(paint.r,max(paint.g,paint.b)),hue=top-min(paint.r,min(paint.g,paint.b));
    c=mix(mix(c,inkTone,.86*smoothstep(.2,.85,top)),paint*(.72+.34*form)+glowTone*falloff*.5,smoothstep(.1,.34,hue));
  }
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
// Real runs blue, green and red. In line, suction cools to ice, pressure warms to ember,
// and air near ambient settles to a quiet tone close to the ground.
vec3 pressure(float cp){
  if(painted){
    vec3 green=vec3(.20,.909,.58);
    vec3 yellow=vec3(1.,.85,.16);
    return cp<0.?mix(green,vec3(.09,.564,1.),smoothstep(0.,1.36,-cp)):
      mix(mix(green,yellow,smoothstep(.0,.275,cp)),vec3(1.,.157,.048),smoothstep(.275,.75,cp));
  }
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
      dye=speed>1.?pressure(-2.72*slow):painted?pressure(.625*slow):mix(mix(calmTone,sandTone,smoothstep(.05,.9,slow)),vec3(${rgb(ember)}),smoothstep(.85,1.2,slow));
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
    float wheel=pos.x< -1.7?pos.x+${-frontAxle}:pos.x;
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
  // While a flap is dragged or the car drives past, every third tap stands in for the full set.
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
const home: View = { target: -1.79, yaw: -0.57, pitch: 0.255, zoom: 0.594 };
const views = {
  Full: home,
  Volume: home,
  Front: { target: -3.88, yaw: -1.18, pitch: 0.376, zoom: 1.31 },
  Bargeboard: { target: -2.21, yaw: -0.29, pitch: 0.196, zoom: 1.4 },
  Sidepod: { target: -1.39, yaw: -0.38, pitch: 0.145, zoom: 1.24 },
  Rear: { target: -0.36, yaw: 0.684, pitch: 0.219, zoom: 1 },
  Floor: { target: -1.79, yaw: 0.36, pitch: -0.98, zoom: 0.62 },
  Wake: { target: 1.32, yaw: 0.22, pitch: 0.78, zoom: 0.88 },
};
type Settings = Setup & {
  // Loaded rise per metre downstream, in metres.
  pitch: number;
  drive: Drive | null;
  car: RaceCar;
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
  const count = vertices.length / stride;
  // Whether each vertex can reach the front cut (1) or the rear cut (2).
  const reach = new Uint8Array(count);
  for (let i = 0, p = 0; i < count; i++, p += stride) {
    const lightX = (ride: number) =>
      0.5 + 0.1605 * (vertices[p]! + 0.44 * (vertices[p + 1]! + ride * vertices[p + 9]!) + 1.78);
    reach[i] = (lightX(0.018) <= frontCutoff + 0.001 ? 1 : 0) | (lightX(0.095) >= rearCutoff - 0.001 ? 2 : 0);
  }
  let split = 0;
  for (const side of [1, 2]) {
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!,
        b = indices[i + 1]!,
        c = indices[i + 2]!;
      if (!((reach[a]! | reach[b]! | reach[c]!) & side)) continue;
      combined[tail++] = a;
      combined[tail++] = b;
      combined[tail++] = c;
    }
    if (side === 1) split = tail - indices.length;
  }
  return { indices: combined.subarray(0, tail), split };
}

type ShadowAtlas = { depth: WebGLTexture | null; target: WebGLFramebuffer | null };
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
    // Show the finished colour as it is, or bind the finished colour and depth on units 5 and 6 for the contour
    // pass, resolving the multisampled target into its own pair first.
    present(multisampled: boolean, line: boolean) {
      if (!line) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, multisampled ? target : resolved);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        // Clear before blitting so the browser cannot defer its canvas clear until the dye draw.
        gl.clear(gl.COLOR_BUFFER_BIT);
        copy(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return;
      }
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

export function* voxelize(parts: Batch[], ride: number, dims: number[], spacing: number[], start: number[]) {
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
    // Sampling starts here, so the endplates' last 50 mm are left out.
    if (p % 160 >= 99) {
      mask[p] = 0;
      continue;
    }
    const x = ((p % 160) + 0.5) / 16 - 5.5,
      y = ((Math.floor(p / 160) % 32) + 0.5) / 16,
      z = (Math.floor(p / 5120) + 0.5) / 16;
    const tyre = x < -2 ? frontTyre : rearTyre;
    if (
      (mask[p] || Math.hypot(x < -2 ? x - frontAxle : x, y - hubHeight(tyre)) < tyre.radius) &&
      Math.abs(z - wheelCenter(tyre)) < tyre.width / 2 + 0.032 &&
      Math.hypot(x < -2 ? x - frontAxle : x, y - hubHeight(tyre)) < tyre.radius + 0.05
    )
      mask[p] = 2;
  }
  return mask;
}

// Finite-volume potential flow on a symmetric half tunnel. Each solid face
// has zero normal flux. Only the exterior field is used for visualization.
export function* volumeFlow(parts: Batch[], ride: number, count: number, raster = voxelize, solver = multigrid) {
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
  // Only solve cells the inlet air can flow through. Sealed cavities have an
  // arbitrary potential. A pocket joined by a single face carries no net flow,
  // yet would govern convergence. A depth-first walk finds both: nothing past
  // such a face links back to a cell met before it.
  const met = new Int32Array(n),
    walk = new Int32Array(n),
    from = new Int32Array(n).fill(-1),
    tried = new Uint8Array(n);
  let tail = 1;
  met[0] = 1;
  for (let p = 0; p >= 0; ) {
    if (tried[p] === 6) {
      p = from[p]!;
      continue;
    }
    const q = links[6 * p + tried[p]!++]!;
    if (met[q]) continue;
    from[q] = p;
    walk[tail++] = q;
    met[q] = tail;
    if (tail % 16384 === 0) yield;
    p = q;
  }
  const earliest = met.slice();
  for (let i = tail - 1; i > 0; i--) {
    const p = walk[i]!;
    for (let k = 0; k < 6; k++) {
      const q = links[6 * p + k]!;
      if (q !== from[p]) earliest[p] = Math.min(earliest[p]!, from[q] === p ? earliest[q]! : met[q]!);
    }
    if (i % 16384 === 0) yield;
  }
  const open = new Uint8Array(n);
  open[0] = 1;
  for (let i = 1; i < tail; i++) {
    const p = walk[i]!;
    if (open[from[p]!] && earliest[p]! < met[p]!) open[p] = 1;
  }
  for (let p = 0; p < n; p++) for (let k = 0; k < 6; k++) if (!open[links[6 * p + k]!]) links[6 * p + k] = p;
  // Fixed potential at the two ends. Reflecting walls, road and body. The
  // solver's grid holds the cells between the ends, with padding all round.
  const mx = nx - 2,
    row = mx + 2,
    slab = row * (ny + 2);
  const make = () => new Float32Array(slab * (nz + 2));
  const grid = { n: [mx, ny, nz], row, slab, a: make(), b: make(), c: make() };
  const outlets = make(),
    right = make();
  // The vertical second derivative carries sixteen times the horizontal weight.
  const vertical = (spacing[0]! / spacing[1]!) ** 2;
  function* cells(visit: (p: number, q: number, x: number) => void) {
    for (let k = 0; k < nz; k++) {
      yield;
      for (let j = 0; j < ny; j++)
        for (let x = 1; x <= mx; x++) {
          const p = x + j * nx + k * xy;
          if (open[p]) visit(p, x + (j + 1) * row + (k + 1) * slab, x);
        }
    }
  }
  // Solve for the change the car makes to a uniform stream. Its sources are
  // the faces the stream would cross into the body.
  yield* cells((p, q, x) => {
    const behind = links[6 * p] !== p,
      ahead = links[6 * p + 1] !== p;
    right[q] = Number(ahead) - Number(behind);
    outlets[q] = Number(behind && x === 1) + Number(ahead && x === mx);
    if (ahead && x < mx) grid.a[q] = 1;
    if (links[6 * p + 3] !== p) grid.b[q] = vertical;
    if (links[6 * p + 5] !== p) grid.c[q] = 1;
  });
  // The largest correction one relaxation of any cell would still make.
  function* remaining() {
    let most = 0;
    yield* cells((p) => {
      let sum = 0,
        diagonal = 0;
      for (let k = 0; k < 6; k++) {
        const to = links[6 * p + k]!;
        if (to === p) continue;
        const weight = k === 2 || k === 3 ? vertical : 1;
        diagonal += weight;
        sum += weight * (phi[to]! - phi[p]!);
      }
      if (diagonal) most = Math.max(most, Math.abs(sum) / diagonal);
    });
    return most;
  }
  let residual = yield* remaining(),
    iterations = 0;
  if (residual > 0) {
    const flow = yield* solver(grid, spacing, outlets, right, 1e-4);
    iterations = flow.iterations;
    yield* cells((p, q) => {
      phi[p]! += flow.phi[q]!;
    });
    residual = yield* remaining();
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
function renderer(gl: WebGL2RenderingContext, status: HTMLElement, tags: HTMLElement, spots: HTMLElement) {
  const cover = `#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
  // The browser compiles the shaders while the car is built here.
  const links = {
    solid: beginLink(gl, vertex, fragment),
    flow: beginLink(gl, dyeVertex, dyeFragment),
    vortex: beginLink(gl, vortexVertex(projection, -throatX), vortexFragment),
    shadow: beginLink(gl, shadowVertex, shadowFragment),
    backdrop: beginLink(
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
    ),
    contour: beginLink(gl, cover, contourFragment),
  };
  const pack = (part: Batch) => ({ vertices: new Float32Array(part.vertices), indices: new Uint32Array(part.indices) });
  const wings = wingBuffer();
  const car = geometry();
  car.chassis();
  const { panels, axleParts } = car,
    chassis = pack(car),
    shadow = shadowRanges(chassis);
  const shadowStart = chassis.indices.length,
    shadowSplit = shadowStart + shadow.split;
  const solid = links.solid?.finish() ?? null,
    flow = links.flow?.finish() ?? null,
    vortexProgram = links.vortex?.finish() ?? null,
    shadowProgram = links.shadow?.finish() ?? null,
    backdrop = links.backdrop?.finish() ?? null,
    contour = links.contour?.finish() ?? null;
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
  const corners = [true, false].flatMap((front) => [-1, 1].map((side) => runningFrames(front, side)));
  const unitMesh = mesh([3, 3, 1, 2, 1]);
  type PowerUnit = ReturnType<ReturnType<typeof geometry>["powerUnit"]> & { mounts: AxleRange[] };
  let unit: PowerUnit | undefined;
  function* unitSteps() {
    const car = geometry();
    const result = yield* car.powerUnitSteps();
    for (let i = 9; i < car.vertices.length; i += stride) car.vertices[i] = -1 - car.vertices[i]!;
    yield;
    car.suspension();
    yield;
    unitMesh.upload(car);
    unit = { ...result, mounts: car.axleParts };
  }
  const unitJob = ahead(unitSteps(), 900);
  // The driver's wheel: its mesh, printed artwork and live display.
  const wheelPart = mesh([3, 3, 1, 2, 1]);
  const dashboard = wheelDisplay();
  let dashClock = -1,
    dashPresses = -1;
  const sheets = [11, 12].map((slot) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return texture;
  });
  gl.useProgram(solid);
  gl.uniform1i(gl.getUniformLocation(solid, "art"), 11);
  gl.uniform1i(gl.getUniformLocation(solid, "dash"), 12);
  const roadAt = gl.getUniformLocation(solid, "road"),
    laneAt = gl.getUniformLocation(solid, "lane");
  function* wheelSteps() {
    wheelPart.upload(wheelMesh(stride));
    yield;
    gl.activeTexture(gl.TEXTURE11);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wheelArt());
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  const wheelJob = ahead(wheelSteps(), 1400);
  function drawDash(car: RaceCar) {
    const { clock } = car.state;
    if (Math.abs(clock - dashClock) < 0.045 && car.presses() === dashPresses) return;
    dashClock = clock;
    dashPresses = car.presses();
    dashboard.draw(car);
    gl.activeTexture(gl.TEXTURE12);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dashboard.page);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  // Keep each clickable control over the part it stands for.
  function placeSpots(shot: { eye: V; across: V; up: V; forward: V; scale: number; aspect: number }, base: number[], lift: number) {
    const canvas = gl.canvas as HTMLCanvasElement,
      { clientWidth: w, clientHeight: h, offsetTop } = canvas;
    for (const [i, target] of wheelTargets(base).entries()) {
      const spot = spots.children[i + 1] as HTMLElement;
      const d = minus([target.point[0], target.point[1] + lift, target.point[2]], shot.eye);
      const depth = dot(d, shot.forward);
      const seen = depth > 0.12 && (!target.facing || dot(target.facing, d) < 0);
      spot.style.visibility = seen ? "visible" : "hidden";
      if (!seen) continue;
      const pixels = (shot.scale * h) / 2 / depth,
        x = w / 2 + dot(d, shot.across) * pixels,
        y = offsetTop + h / 2 - dot(d, shot.up) * pixels;
      const kind = spot.dataset.kind;
      const size = Math.max(24, 2.3 * target.radius * pixels),
        height = kind === "screen" ? size * 0.68 : kind === "thumb" && spot.dataset.upright === undefined ? size * 1.24 : size;
      spot.style.width = size + "px";
      spot.style.height = height + "px";
      spot.style.transform = `translate(${x - size / 2}px,${y - height / 2}px)`;
      spot.dataset.edge = x < 128 ? "left" : x > w - 128 ? "right" : "";
    }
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
      gl.uniform1i(gl.getUniformLocation(program, "painted"), next === "real" ? 1 : 0);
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
    seated = 0,
    turned = 0,
    lastCast: string | false = false,
    shownRide = -1,
    shownPitch = 0,
    lastPitch = 0;
  const flaps = { vertices: wings.vertices, indices: wings.indices };
  wingMesh.upload(flaps);
  body.upload({ vertices: chassis.vertices, indices: shadow.indices });
  const paintMode = gl.getUniformLocation(solid, "paintMode"),
    solvedAmount = gl.getUniformLocation(solid, "solved"),
    floorField = gl.getUniformLocation(solid, "floorField[0]");
  const airflow = carFlow(() => [chassis, bulkheads()], voxelize);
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
    revealed = 0,
    solving = false;
  // Where each vertex sits on the wings, for the pressure paint.
  function* paintSteps() {
    body.attach(yield* wingCoordinates(chassis.vertices));
    wingMesh.attach(yield* wingCoordinates(wings.rest));
  }
  const paintJob = ahead(paintSteps(), 500);
  // Bring the pressure textures up to date with the setup and the solve.
  function pressureUpdate(state: Settings) {
    gl.useProgram(solid);
    paintJob.finish();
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
  // The second atlas keeps the shade of the parts that stand still.
  const resolution = 2048;
  const [shadows, shellShadows] = [0, 1].map(() => {
    const depth = gl.createTexture(),
      target = gl.createFramebuffer();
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
    return { depth, target };
  }) as [ShadowAtlas, ShadowAtlas];
  let shellShade = "";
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
  const perch: V = [...perches.Driver.eye];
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
        "),(" +
        multigrid.toString() +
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
    const { ride, view } = state;
    const cockpit = state.drive?.study === "Cockpit";
    const { car } = state;
    const rolled = cockpit && !state.paused ? dt * state.progress : 0;
    if (rolled) {
      car.step(rolled / 1000);
      shaft = (shaft + (Math.min(car.state.speed, 14) * dt * finalDrive) / (1000 * rearTyre.radius)) % (tau * 1000);
    }
    // In the cockpit the wings follow the driver's straight mode.
    const opening = cockpit ? car.state.flap : state.opening,
      frontOpening = cockpit ? car.state.flap : (state.frontOpening ?? 0);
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
    const assembling = study === "Assembly" || cockpit;
    const axle = axleName(study);
    const explode = drive && !cockpit ? drive.spread * 0.01 : 0;
    const aim = study
      ? {
          Assembly: 0.34,
          V6: drive?.cutaway ? 0.266 : 0.316,
          Battery: 0.183,
          Gearbox: 0.245,
          "Front axle": 0.355,
          "Rear axle": 0.355,
          Cockpit: 0.526,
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
    seated = approach(seated, cockpit ? 1 : 0);
    turned = approach(turned, cockpit && drive?.perch === "Paddles" ? 1 : 0);
    const place = perches[drive?.perch ?? "Driver"].eye;
    for (const k of [0, 1, 2] as const) perch[k] = approach(perch[k], place[k]);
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
    const running = !!drive && !state.paused && state.progress > 0 && (!assembling || cockpit || spread > 0.01);
    if (drive && running && !cockpit) {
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
    const fullView = (1 - seated) * bell((camera.target - home.target) / 0.24);
    const portrait = smooth((1.18 - aspectRatio) / 0.55) * fullView;
    // Leave space for the nose as the car turns across a square viewport.
    const framing = 1 - 0.115 * fullView * bell((aspectRatio - 1.08) / 0.27);
    const wakePortrait = smooth((1.05 - aspectRatio) / 0.54) * bell((camera.target - views.Wake.target) / 0.44);
    const yaw = camera.yaw - 0.825 * portrait + 0.56 * wakePortrait;
    const pitch = Math.min(1.42, camera.pitch + 0.425 * portrait - 0.32 * wakePortrait);
    const scale =
      mix(
        Math.min(3.77, aspectRatio * (2.35 + 0.38 * portrait)) * framing * (1 - 0.06 * wakePortrait),
        Math.min(2.45, aspectRatio * 2.9),
        seated,
      ) * zoom;
    const forward: V = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const across: V = [Math.cos(yaw), 0, -Math.sin(yaw)],
      up = cross(across, forward);
    const orbitEye: V = [
      camera.target + 0.318 * exhaustView - 0.45 * wakePortrait - forward[0] * 4.53,
      centre -
        0.193 * bell((camera.target + 4.03) / 0.39) -
        0.12 * bell((camera.target + 2.34) / 0.26) -
        forward[1] * 4.53,
      lateralFocus - forward[2] * 4.53,
    ];
    const eye = orbitEye.map((from, k) => mix(from, perch[k]! + (k === 1 ? shownRide * 0.001 : 0), seated)) as V;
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
      const line = state.tone !== "real";
      cache.present(multisampled, line);
      if (!line) {
        rough = false;
        return;
      }
      // A running power unit changes every frame, so its contours skip the kept copy.
      const direct = running && !!drive;
      if (stale || direct) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, direct ? null : contoured);
        if (dirty) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(...dirty);
        }
        gl.useProgram(contour);
        project(contourUniforms);
        gl.uniform1i(contourUniforms.reach, contourReach());
        const coarse = redraw && (!!dirty || seated > 0);
        gl.uniform1i(contourUniforms.stride, coarse ? 3 : 1);
        rough = coarse;
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        stale = direct;
      }
      if (direct) return;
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
    const muted = swirling && state.tone === "real";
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
      muted,
      drive?.cutaway,
      drive?.gear,
      cockpit && car.presses(),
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
    const reuseShell = assembling && !orbit && (cockpit || spread > 0.01);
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
      gl.uniform1i(paintMode, painted ? 1 : muted ? -1 : 0);
      gl.uniform1f(solvedAmount, smooth(revealed));
      gl.uniform1i(model.depthMap, 1);

      const lightFrame = axle
        ? [study === "Front axle" ? 3.06 : -0.02, 0.2, 1.65, 0.78]
        : study === "V6"
          ? drive?.cutaway
            ? [0.74, 0.19, 2.3, 2]
            : [0.39, 0.19, 1.15, 2]
          : study === "Battery"
            ? [1.34, 0.1, 1.55, 2.7]
            : study === "Gearbox"
              ? [0.18, 0.17, 1.75, 2.8]
              : cockpit
                ? [2.42, 0, 0.62, 0.8]
                : [1.78, 0, 0.321, 0.53];
      gl.uniform4fv(motionUniforms[0]!.lightFrame, lightFrame);
      // The shadow atlas follows the body in 1.5 mm steps, with pitch
      // measured over the 4.6 m from the throat to the nose. In between,
      // receivers offset their lookup by their own share of the travel.
      const settled =
        !drive && spread <= 0 && Math.abs(shownRide - lastRide) <= 1.5 && Math.abs(shownPitch - lastPitch) * 4600 <= 1.5;
      // From the seat, only the steering and the wings move a visible shadow.
      const cast = cockpit && [Math.round(car.state.wheel * 60), Math.round(turned * 60), frame].join("/");
      const change = (cast ? cast !== lastCast : !settled) || rewing;
      lastCast = cast;
      const scissored = settled && (lastOpening !== opening) !== (lastFront !== frontOpening);
      const assembly = drive ? (unitJob.finish(), unit!) : null;
      if (drive) gl.uniform1i(selectedGear, drive.gear);
      const wheelAngle = drive ? shaft / finalDrive : 0;
      if (axle || assembling) for (const corner of corners) corner.update(shownRide, wheelAngle);
      gl.uniform2f(tireSpin, (wheelAngle * rollingRatio) % tau, wheelAngle % tau);
      const transforms = assembly?.pose(crank, shaft, drive?.gear ?? 1, turboAngle);
      const lift = 1.48 * smooth((pitch - 0.5) / 0.65);
      const wheel = drive && assembling ? (wheelJob.finish(), wheelPose(cockpit ? car : null, smooth(turned))) : null;
      if (wheel && cockpit) placeSpots(shot, wheel.base, shownRide * 0.001);
      if (wheel) drawDash(car);
      gl.uniform3f(roadAt, car.state.distance % 240, (car.state.speed * rolled) / 1000, cockpit ? 1 : 0);
      if (cockpit) gl.uniform2fv(laneAt, car.road());
      const steer = cockpit ? -0.24 * car.state.steer : 0;
      function drawAssembly(depth: boolean, pass: "all" | "shell" | "mechanism" = "all") {
        if (!drive || !assembly || !transforms) return;
        const u = motionUniforms[depth ? 1 : 0]!;
        gl.uniformMatrix4fv(u.joints, false, transforms);
        function drawRunning(part: AxleRange, mesh: typeof body) {
          const { front, side, kind } = part;
          if (cockpit && !front && !depth) return;
          const steered = cockpit && front && steeredParts.has(kind);
          const wheel = kind === "rim" || kind === "tread" || kind === "carcass";
          if (axle && (front !== (study === "Front axle") || (drive!.cutaway && (wheel || kind === "drum")))) return;
          if (assembling) {
            const moving = kind === "rim" || kind === "tread" || kind === "halfshaft" || kind === "hub" || kind === "brake" || steered;
            if ((pass === "shell" && moving) || (pass === "mechanism" && !moving)) return;
          }
          const rolling = corners[(front ? 0 : 2) + (side > 0 ? 1 : 0)]!.frames[kind];
          const transform = steered ? steeredFrame(rolling ?? identityFrame, side, steer) : rolling;
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, transform);
            gl.uniform1f(u.ride, 0);
            gl.uniform1f(u.pitch, 0);
          }
          // The wheel slides off its hub, then the drum off the brake.
          const reach = assembling ? (wheel ? 0.46 : kind === "drum" ? 0.2 : 0) : 0;
          gl.uniform3f(u.shift, 0, 0, side * reach * spread);
          mesh.draw(part.start, part.end);
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, identityFrame);
            gl.uniform1f(u.ride, shownRide * 0.001);
            gl.uniform1f(u.pitch, shownPitch);
          }
        }
        if (axle || assembling) {
          for (const part of axleParts) drawRunning(part, body);
        }
        if (axle || (assembling && spread > 0.01)) {
          for (const part of assembly.mounts) drawRunning(part, unitMesh);
        }
        gl.uniform3f(u.shift, 0, 0, 0);
        if (assembling && pass !== "mechanism") {
          for (const part of panels) {
            if (cockpit && part === panels.at(-1)) continue;
            if (part.wheels || part.steering || (part.housing && spread > 0.015)) continue;
            const [x, y, z] = part.delta;
            gl.uniform3f(
              u.shift,
              x * spread,
              y * spread,
              (z - (y > 0.7 ? lift : 0)) * spread,
            );
            body.draw(part.start, part.end);
          }
          gl.uniform3f(u.shift, 0, 0, 0);
          wingMesh.draw();
        }
        if (cockpit && pass !== "shell" && !depth) {
          // The road rolls by, so it cannot rest with the bodywork.
          const { start, end } = panels.at(-1)!;
          body.draw(start, end);
        }
        if (wheel && pass !== "shell") {
          gl.uniformMatrix4fv(u.joints, false, wheel.joints);
          wheelPart.draw();
          gl.uniformMatrix4fv(u.joints, false, transforms);
        }
        if (pass !== "shell" && (!assembling || spread > 0.01)) {
          for (const piece of assembly.parts) {
            if (drive.cutaway && (piece.caseSide === 2 || (piece.caseSide * across[0] >= 0 && piece.caseSide !== 0)))
              continue;
            const visible =
              assembling ||
              (study === "V6" && (piece.part === "engine" || (!drive.cutaway && piece.part === "exhaust"))) ||
              (study === "Battery" && piece.part === "battery") ||
              ((study === "Gearbox" || study === "Rear axle") && piece.part === "gearbox") ||
              (study === "Front axle" && !drive.brakes && piece.part === "cell");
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
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadows.target);
        gl.viewport(0, 0, resolution, resolution);
        if (scissored) {
          gl.enable(gl.SCISSOR_TEST);
          const cut = Math.floor(resolution * (front ? frontCutoff : rearCutoff));
          gl.scissor(front ? 0 : cut, 0, front ? cut : resolution - cut, resolution);
        }
        gl.useProgram(shadowProgram);
        gl.uniform4fv(motionUniforms[1]!.lightFrame, lightFrame);
        gl.uniform1f(shadowRide, (settled ? lastRide : shownRide) * 0.001);
        gl.uniform1f(shadowPitch, settled ? lastPitch : shownPitch);
        if (assembling) {
          const shade = [cockpit, spread, lift, drive?.cutaway, shownRide, shownPitch, opening, frontOpening].join("/");
          if (shade !== shellShade) {
            shellShade = shade;
            gl.bindFramebuffer(gl.FRAMEBUFFER, shellShadows.target);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            drawAssembly(true, "shell");
          }
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, shellShadows.target);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, shadows.target);
          const size = [0, 0, resolution, resolution] as const;
          gl.blitFramebuffer(...size, ...size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
          drawAssembly(true, "mechanism");
        } else gl.clear(gl.DEPTH_BUFFER_BIT);
        if (drive) {
          if (!assembling) drawAssembly(true);
        } else if (!scissored) body.draw(0, shadowStart);
        else if (front) body.draw(shadowStart, shadowSplit);
        else body.draw(shadowSplit);
        if (!drive) wingMesh.draw();
        gl.useProgram(solid);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, shadows.depth);
        if (!settled) {
          lastRide = shownRide;
          lastPitch = shownPitch;
        }
        if (scissored && !partial) gl.disable(gl.SCISSOR_TEST);
        lastOpening = opening;
        lastFront = frontOpening;
      }
      gl.uniform2f(shadowLag, drive ? 0 : (shownRide - lastRide) * 0.001, drive ? 0 : shownPitch - lastPitch);
      if (partial) {
        gl.enable(gl.SCISSOR_TEST);
        // Project a conservative box around the moving blades and all shadow
        // receivers down to road level, including the shadow filter radius.
        let l = 1,
          r = -1,
          b = 1,
          t = -1;
        bounds: for (const x of front ? [-4.45, -3.38] : [0.02, 1.25])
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
        // The first field has nothing to stand in for it, so it may take most of a frame.
        const deadline = performance.now() + (flowKey ? 3 : 12);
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
      vortexRenderer.draw(() => project(swirl), direct, state.tone === "paper");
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
      unitJob.cancel();
      paintJob.cancel();
      wheelJob.cancel();
      wheelPart.dispose();
      for (const sheet of sheets) gl.deleteTexture(sheet);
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
      for (const atlas of [shadows, shellShadows]) {
        gl.deleteTexture(atlas.depth);
        gl.deleteFramebuffer(atlas.target);
      }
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
  spots: HTMLElement,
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
      pipeline = renderer(gl, status, tags, spots);
      return !!pipeline;
    },
    lost() {
      pipeline?.dispose();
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
  const seated = () => state.drive?.study === "Cockpit";
  const lowest = () => (seated() ? -0.35 : state.drive ? 0.018 : -1.38);
  const maxZoom = () => (seated() ? 3 : state.drive ? 6 : 1.95);
  // Dragging turns the car around, or the driver's head inside it.
  function turn(yaw: number, pitch: number) {
    const { view, drive } = state;
    if (!seated()) {
      view.yaw += yaw;
      view.pitch = clamp(view.pitch + pitch, lowest(), 1.38);
      return;
    }
    const ahead = perches[drive!.perch].yaw;
    view.yaw = clamp(view.yaw - 0.2 * yaw, ahead - 1.3, ahead + 1.3);
    view.pitch = clamp(view.pitch - 0.2 * pitch, lowest(), 1);
  }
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
    turn((prevX - e.clientX) * 0.008, (e.clientY - prevY) * 0.007);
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
    const { drive } = state;
    const { yaw, pitch, zoom } = !drive ? views[state.focus] : seated() ? perches[drive.perch] : inspectionView(drive.study, drive.brakes);
    Object.assign(state.view, { yaw, pitch, zoom }, !drive && { target: views[state.focus].target });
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
    const step = seated() ? -0.6 : 0.18;
    if (e.key === "ArrowLeft") turn(step, 0);
    else if (e.key === "ArrowRight") turn(-step, 0);
    else if (e.key === "ArrowUp") turn(0, seated() ? 0.5 : 0.12);
    else if (e.key === "ArrowDown") turn(0, seated() ? -0.5 : -0.12);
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
.f1-aero{position:relative;isolation:isolate;container:rig / size;width:100%;height:100%;color:var(--fg);background:var(--ground,linear-gradient(var(--paper-top),var(--paper-bottom)));font:400 13px/1.3 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;font-variant-numeric:tabular-nums;--pad:16px;--bar:40px;--accent:${ember};--spring:linear(0,.14 3%,.5 10%,.85 19%,1.03 28%,1.05 35%,1.04 42%,1.01 54%,.998 68%,1);overflow:hidden;border-radius:24px;-webkit-tap-highlight-color:transparent}
${toneRules}
.f1-aero *{box-sizing:border-box}
.f1-aero canvas{position:absolute;left:0;top:6%;width:100%;height:83%;mask-image:linear-gradient(transparent 4%,#000 24%,#000 77%,transparent 92%);cursor:grab;touch-action:none;outline:none}
.f1-aero canvas:active{cursor:grabbing}
.f1-aero[data-pressure="true"] canvas:not(:active){cursor:crosshair}
.f1-aero:has(canvas:focus-visible):after{content:"";position:absolute;inset:8px;border-radius:16px;box-shadow:inset 0 0 0 1px var(--hair-strong);pointer-events:none}
.f1-aero .tags{position:absolute;inset:0;overflow:hidden;pointer-events:none;font-size:11px;white-space:nowrap}
.f1-aero .tags>div{position:absolute;left:0;top:0;width:0;height:0}
.f1-aero .tags [hidden],.f1-aero .tags[hidden]{display:none}
.f1-aero .tags>div:before{content:"";position:absolute;left:-3px;top:-3px;width:6px;height:6px;border-radius:50%;background:var(--swirl)}
.f1-aero .tags [data-spin=cw]{--swirl:var(--spin,#36c4ff)}
.f1-aero .tags [data-spin=ccw]{--swirl:var(--reverse,#ff9145)}
.f1-aero .tags p{position:absolute;left:12px;top:-12px;display:flex;align-items:center;gap:8px;height:24px;margin:0;padding:0 8px;border-radius:12px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair);color:var(--muted);font-variant-numeric:tabular-nums}
.f1-aero .tags i{font-style:normal;font-size:14px;line-height:1;color:var(--swirl)}
.f1-aero .tags b{font-weight:500;color:var(--fg)}
.f1-aero .tags [data-flip] p{left:auto;right:12px}
.f1-aero .probe[hidden]{display:none}
.f1-aero .probe b{display:block;font-weight:400;color:var(--muted)}
.f1-aero .probe b:empty{display:none}
.f1-aero .probe span{font-variant-numeric:tabular-nums}
.f1-aero .probe{position:absolute;pointer-events:none;white-space:nowrap;border-radius:8px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair),inset 0 1px var(--rim);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);font-size:12px;color:var(--fg);padding:8px 12px;z-index:1}
.f1-aero button{position:relative;appearance:none;border:0;margin:0;padding:0;background:none;color:inherit;font:inherit;cursor:pointer;pointer-events:auto;touch-action:manipulation;-webkit-user-select:none;user-select:none}
.f1-aero button:focus-visible{outline:1px solid var(--fg);outline-offset:2px}
.f1-aero svg{width:20px;height:20px;flex:none;stroke:currentColor;stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round;fill:none}
.f1-aero .pill,.f1-aero .toggle{display:flex;align-items:center;height:var(--bar);border-radius:999px;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);pointer-events:auto}
.f1-aero header,.f1-aero footer{position:absolute;left:var(--pad);right:var(--pad);display:flex;pointer-events:none}
.f1-aero header{top:var(--pad);justify-content:space-between;align-items:flex-start;gap:16px}
.f1-aero header>div:first-child{min-width:0}
.f1-aero .instruments{display:flex;gap:24px}
.f1-aero .label .figure{margin-left:8px}
.f1-aero .label{white-space:nowrap;color:var(--muted);font-size:12px;letter-spacing:.01em}
.f1-aero strong{display:block;font-size:28px;font-weight:300;letter-spacing:-.04em;line-height:1.2;white-space:nowrap}
.f1-aero strong small{font-size:max(12px,.36em);font-weight:400;letter-spacing:0;color:var(--muted)}
.f1-aero .meter{height:1px;background:var(--hair);margin-top:8px}
.f1-aero .meter span{display:block;height:100%;background:linear-gradient(90deg,var(--fade),var(--fg));transition:width .3s cubic-bezier(.23,1,.32,1)}
.f1-aero .status:not(:empty):after{content:" · "}
.f1-aero .estimate{color:var(--muted);margin-top:8px;font-size:12px}
.f1-aero .figure{color:var(--fg);font-variant-numeric:tabular-nums}
.f1-aero .figure[data-plank]{color:var(--accent)}
.f1-aero .tools{padding:0 4px}
.f1-aero .tool{display:grid;place-items:center;width:calc(var(--bar) - 4px);height:calc(var(--bar) - 4px);border-radius:50%;color:var(--quiet);transition:color .16s}
.f1-aero .tool:before{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair-strong);opacity:0;transition:opacity .16s}
.f1-aero .tool svg{position:relative;transition:transform .18s cubic-bezier(.23,1,.32,1)}
.f1-aero .tool:active svg{transform:scale(.88)}
.f1-aero .tone path{fill:currentColor;stroke:none;transform-origin:12px 12px;transition:transform .5s var(--spring)}
.f1-aero .tool:is([aria-pressed=true],[aria-expanded=true]){color:var(--fg)}
.f1-aero .tool:is([aria-pressed=true],[aria-expanded=true]):before{opacity:1}
.f1-aero .tool:after,.f1-aero .seg button:after,.f1-aero .toggle:after{content:"";position:absolute;inset:-4px 0}
.f1-aero .mode-switch{position:absolute;top:var(--pad);left:50%;transform:translateX(-50%);max-width:calc(100% - 2 * var(--pad))}
.f1-aero .seg{max-width:100%;min-width:0;overflow:hidden}
.f1-aero .strip{position:relative;display:flex;height:100%;padding:4px;overflow-x:auto;scrollbar-width:none;overscroll-behavior-inline:contain;border-radius:inherit}
.f1-aero .strip::-webkit-scrollbar{display:none}
.f1-aero .seg[data-fade=start] .strip{mask-image:linear-gradient(90deg,transparent,#000 32px)}
.f1-aero .seg[data-fade=end] .strip{mask-image:linear-gradient(270deg,transparent,#000 32px)}
.f1-aero .seg[data-fade="start end"] .strip{mask-image:linear-gradient(90deg,transparent,#000 32px calc(100% - 32px),transparent)}
.f1-aero .seg button{flex:none;height:100%;padding:0 16px;border-radius:999px;color:var(--quiet);white-space:nowrap;transition:color .16s}
.f1-aero .seg button[aria-pressed=true]{color:var(--fg)}
.f1-aero .mark{position:absolute;left:0;top:4px;bottom:4px;border-radius:999px;background:var(--mark);box-shadow:inset 0 0 0 1px var(--mark-edge),0 2px 8px var(--fade);transition:transform .5s var(--spring),width .5s var(--spring);pointer-events:none}
.f1-aero .toggle{flex:none;gap:8px;padding:0 16px 0 12px;color:var(--quiet);white-space:nowrap;transition:color .2s,box-shadow .2s}
.f1-aero .toggle svg{width:18px;height:18px}
.f1-aero .toggle[aria-pressed=true]{color:var(--fg);background:var(--mark);box-shadow:inset 0 0 0 1px var(--mark-edge),0 2px 8px var(--fade)}
@media (hover:hover){
.f1-aero .tool:hover,.f1-aero .seg button:hover,.f1-aero .toggle:hover{color:var(--fg)}
.f1-aero .tool:not([aria-pressed=true],[aria-expanded=true]):hover:before{opacity:.55}
.f1-aero .toggle:not([aria-pressed=true]):hover{box-shadow:inset 0 0 0 1px var(--hair-strong)}
}
.f1-aero footer{bottom:var(--pad);flex-direction:column;gap:16px}
.f1-aero .meta{position:relative;display:flex;align-items:center;gap:8px;min-width:0;color:var(--muted);font-size:12px}
.f1-aero .hint{display:flex;flex:1;flex-wrap:wrap;justify-content:center;min-width:0;height:1lh;white-space:nowrap;overflow:hidden;transition:opacity .4s}
/* A hint too long for its space wraps below this pixel, out of sight. */
.f1-aero .hint:before{content:"";width:1px;height:1lh}
.f1-aero .hint:last-child{justify-content:flex-end}
.f1-aero[data-moved] .hint.orbit{opacity:0}
.f1-aero .scale{display:flex;flex:none;align-items:center;gap:8px;margin-left:auto;font-size:11px;white-space:nowrap}
.f1-aero .rotation span{display:flex;align-items:center;gap:4px;font-weight:600;color:var(--spin,#36c4ff)}
.f1-aero .rotation span:last-child{color:var(--reverse,#ff9145)}
@container rig (max-width:560px){
.f1-aero .compact{width:var(--bar);padding:0;justify-content:center}
.f1-aero .compact span{display:none}
.f1-aero .seg button{padding:0 12px}
}
.f1-aero[data-tone=paper] :is(.rotation,.tags){--spin:#065998;--reverse:#ac380a}
.f1-aero .spectrum{position:relative;height:2px;width:128px;border-radius:1px;background:var(--cp-scale,linear-gradient(90deg,var(--ice),var(--calm) 63.6%,${ember} 97%))}
.f1-aero .spectrum:after{content:"";position:absolute;left:63.6%;top:-4px;width:1px;height:10px;background:var(--fg)}
.f1-aero .spectrum.skin{background:var(--skin-scale,linear-gradient(90deg,color-mix(in srgb,var(--ice),var(--fg) 40%),var(--ice) 19%,var(--surface) 50%,${ember} 85%,color-mix(in srgb,${ember},var(--fg) 22%)))}
.f1-aero .spectrum.skin:after{left:50%}
.f1-aero .spectrum.velocity{background:var(--speed-scale,linear-gradient(90deg,${ember} 3%,var(--sand) 17.6%,var(--calm) 67.6%,var(--ice)))}
.f1-aero .spectrum.velocity:after{left:70.59%}
.f1-aero .inputs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 24px;border-top:1px solid var(--hair);padding-top:16px;pointer-events:auto}
.f1-aero label{display:block;min-width:0;cursor:pointer;--fill:var(--fg)}
.f1-aero label[data-accent]{--fill:var(--accent)}
.f1-aero .setting{display:flex;align-items:baseline;justify-content:space-between;gap:8px;color:var(--muted);white-space:nowrap}
.f1-aero output{color:var(--fg)}
.f1-aero output span{margin-left:4px;color:var(--muted)}
.f1-aero .rail{position:relative;display:block;margin:0 -10px}
.f1-aero .ticks{position:absolute;left:10px;right:10px;top:50%;height:14px;margin-top:-7px;border-radius:2px;pointer-events:none}
.f1-aero .ticks i{position:absolute;bottom:0;left:round(calc((100% - 1px) * var(--at)),1px);width:1px;height:100%;background:var(--hair-strong);transform-origin:50% 100%;transition:background-color .3s}
.f1-aero .ticks i[data-on]{background:var(--fill)}
@media (hover:hover){.f1-aero .rail:hover input:not(:disabled)+.ticks i:not([data-on]){background:var(--quiet)}}
.f1-aero .rail:has(input:focus-visible) .ticks{outline:1px solid var(--fg);outline-offset:6px}
.f1-aero input{position:relative;z-index:1;display:block;width:100%;height:32px;margin:0;appearance:none;-webkit-appearance:none;background:none;cursor:pointer;touch-action:pan-y;outline:none}
.f1-aero input::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:32px;border:0;background:none}
.f1-aero input::-moz-range-thumb{width:20px;height:32px;border:0;background:none}
.f1-aero input::-moz-range-track{background:none}
.f1-aero label:has(input:disabled){opacity:.4;cursor:default}
.f1-aero input:disabled{cursor:default}
.f1-aero .notes{position:absolute;right:var(--pad);top:calc(var(--pad) + var(--bar) + 8px);z-index:2;overflow:auto;overscroll-behavior:contain;width:min(384px,calc(100% - 2 * var(--pad)));max-height:min(560px,calc(100% - 2 * var(--pad) - var(--bar) - 160px));border-radius:16px;background:var(--glass);box-shadow:inset 0 0 0 1px var(--hair),inset 0 1px var(--rim),0 24px 48px var(--drop);-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);color:var(--body);line-height:1.55;transform-origin:top right;animation:f1-aero-in .22s cubic-bezier(.23,1,.32,1)}
.f1-aero .notes>div:first-child{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;padding:4px 4px 0 24px;background:var(--paper-top)}
.f1-aero .notes b{color:var(--fg);font-weight:600}
.f1-aero .notes>div:last-child{padding:0 24px 24px}
.f1-aero .notes p{margin:8px 0 0}
.f1-aero .notes p:first-child{margin:0}
@keyframes f1-aero-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.f1-aero .empty{position:absolute;inset:42% 10% auto;text-align:center}
@media (pointer:coarse){.f1-aero input{height:40px}}
@container rig (min-width:561px){.f1-aero>*{--pad:24px}.f1-aero strong{font-size:32px}.f1-aero .instruments{gap:32px}}
@container rig (min-width:900px){.f1-aero>*{--pad:32px}.f1-aero strong{font-size:40px}.f1-aero .instruments{gap:48px}.f1-aero .inputs{gap:8px 32px}.f1-aero .setting{font-size:14px}}
@container rig (min-width:1200px){.f1-aero>*{--pad:48px}.f1-aero strong{font-size:48px}.f1-aero .inputs{gap:8px 48px}}
@container rig (max-width:1099px){.f1-aero .hint{display:none}}
@container rig (max-width:999px) and (min-height:471px){.f1-aero .mode-switch{top:calc(var(--pad) + 104px)}}
@container rig (max-width:899px){
.f1-aero .scale{position:absolute;bottom:calc(100% + 16px);left:50%;transform:translateX(-50%);height:32px;margin:0;padding:0 16px;border-radius:999px;background:var(--sheen);box-shadow:inset 0 0 0 1px var(--hair);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);color:var(--muted)}
.f1-aero .spectrum{width:96px}
}
@container rig (max-width:560px){
.f1-aero .tools{flex-direction:column;width:var(--bar);height:auto;padding:4px 0}
.f1-aero .mode-switch{top:calc(var(--pad) + 112px);left:var(--pad);transform:none}
.f1-aero .notes{top:var(--pad);right:calc(var(--pad) + var(--bar) + 8px);width:auto;left:var(--pad);max-height:calc(100% - 2 * var(--pad) - 232px)}
.f1-aero .inputs{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px}
.f1-aero .toggle{padding:0 12px}
}
@container rig (max-width:560px) and (min-height:471px){
.f1-aero .meta:has(.rotation){margin-bottom:20px}
.f1-aero .meta .rotation{bottom:-24px;height:16px;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;color:var(--muted)}
}
@container rig (max-width:560px) and (min-height:471px) and (max-height:740px){
.f1-aero canvas{--view:min(96cqw,100% - 272px);height:var(--view);top:calc(46% - var(--view) / 2);mask-image:linear-gradient(transparent,#000 12%,#000 88%,transparent)}
}
@container rig (max-height:470px){
.f1-aero>*{--pad:16px;--bar:36px}
.f1-aero canvas{height:76%}
.f1-aero strong{font-size:28px}
.f1-aero footer{gap:8px}
.f1-aero .inputs{padding-top:8px}
.f1-aero .notes{max-height:calc(100% - 2 * var(--pad) - var(--bar) - 8px)}
}
@container rig (max-height:470px) and (min-width:561px){
.f1-aero .inputs{grid-template-columns:repeat(4,minmax(0,1fr))}
.f1-aero .scale{position:static;transform:none;height:auto;margin-left:auto;padding:0;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
}
@container rig (max-height:470px) and (max-width:719px){.f1-aero .mode-switch{top:calc(var(--pad) + 104px);left:var(--pad);transform:none}}
@media (prefers-reduced-motion:reduce){.f1-aero *,.f1-aero *:before,.f1-aero *:after{transition:none!important;animation:none!important}}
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
const modes = ["Aero", "Power unit", "Cockpit"] as const;
const viewNames = Object.keys(views) as (keyof typeof views)[];
const studies = (Object.keys(driveViews) as Study[]).filter((name) => name !== "Cockpit");
const perchNames = Object.keys(perches) as Perch[];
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
function DriverReadings({ car }: { car: RaceCar }) {
  const { speed, battery } = useRaceCar(car);
  return (
    <>
      <div className="reading">
        <div className="label">Speed</div>
        <strong>
          {Math.round(speed * 3.6)} <small>km/h</small>
        </strong>
      </div>
      <div className="reading">
        <div className="label">Battery</div>
        <strong>
          {battery.toFixed(1)} <small>MJ</small>
        </strong>
      </div>
    </>
  );
}
function DriverModes({ car }: { car: RaceCar }) {
  const { auto, straight } = useRaceCar(car);
  return (
    <>
      <button type="button" className="toggle compact" aria-label="Drive a lap" aria-pressed={auto} onClick={() => car.set({ auto: !auto })}>
        {icon("M20 11a8 8 0 1 0-2 6M20 5v6h-6")}
        <span>Drive a lap</span>
      </button>
      <button type="button" className="toggle compact" aria-label="Straight mode" aria-pressed={straight} onClick={() => car.set({ straight: !straight })}>
        {icon("M3 7h18M3 12h12M3 17h18")}
        <span>Straight mode</span>
      </button>
    </>
  );
}
function DriverInputs({ car }: { car: RaceCar }) {
  const { throttle, brake, steer, gap } = useRaceCar(car);
  return (
    <>
      <Slider label="Throttle" min={0} max={100} step={1} unit="%" value={Math.round(throttle * 100)} onChange={(v) => car.set({ throttle: v / 100 })} />
      <Slider label="Brake" min={0} max={100} step={1} unit="%" value={Math.round(brake * 100)} onChange={(v) => car.set({ brake: v / 100 })} />
      <Slider label="Steering" min={-100} max={100} step={1} unit="°" value={Math.round((steer * wheelLock * 180) / pi)} onChange={(v) => car.set({ steer: (v * pi) / 180 / wheelLock })} />
      <Slider label="Gap ahead" min={0.2} max={3} step={0.1} unit="s" value={Math.round(gap * 10) / 10} onChange={(v) => car.set({ gap: v })} />
    </>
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
  const [car] = useState(() => raceCar((gear) => finalDrive / driveRatio(gear), rearTyre.radius));
  const cockpit = drive?.study === "Cockpit";
  function study(part: Study) {
    if (!drive) savedCamera.current = { view: { ...state.current.view }, pressure };
    setDrive({ ...driveDefaults, cutaway: true, ...drive, brakes: false, study: part });
    Object.assign(state.current.view, driveViews[part]);
    paintPressure(false);
    explain(false);
  }
  function sit(perch: Perch) {
    if (!drive) return;
    const { yaw, pitch, zoom } = perches[perch];
    setDrive({ ...drive, perch });
    Object.assign(state.current.view, { yaw, pitch, zoom });
  }
  function switchMode(mode: (typeof modes)[number]) {
    if (mode !== "Aero") {
      study(mode === "Cockpit" ? "Cockpit" : "Assembly");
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
  const [siteTone, setSiteTone] = useState<Tone>("paper");
  const [chosenTone, chooseTone] = useState<Tone | null>(null);
  const [turns, turn] = useState(0);
  const tone = chosenTone ?? siteTone;
  const real = tone === "real";
  const toneName = tone[0]!.toUpperCase() + tone.slice(1);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () =>
      watchTone(root.current!.parentElement ?? root.current!, (dark) => {
        setSiteTone(dark ? "real" : "paper");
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
  const spots = useRef<HTMLDivElement>(null);
  const notes = useRef<HTMLElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const state = useRef<Settings>({
    ...baseline,
    drive,
    car,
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
  // The driver feels the forces this setup makes with the wings shut and open.
  useEffect(() => {
    const shape = (opening: number) => {
      const solution = operatingLoads({ ...setup, opening, frontOpening: opening }, density);
      const { down, drag } = totals(solution);
      return { downforce: down / solution.q, drag: drag / solution.q };
    };
    if (cockpit) car.aero({ corner: shape(0), straight: shape(100) });
  }, [cockpit, setup, density, car]);
  // A press must show at once, also while the lap is paused.
  useEffect(() => car.subscribe(() => sim.current?.wake()), [car]);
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
      spots.current!,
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
    if (cockpit) {
      car.reset();
      sit("Driver");
      pause(matchMedia("(prefers-reduced-motion: reduce)").matches);
      explain(false);
      return;
    }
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
          : "Steering rack · pushrods · heave spring"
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
      className="f1-aero"
      role="region"
      aria-label="F1 aerodynamics simulator"
      data-pressure={pressure} data-cockpit={cockpit || undefined}
      data-tone={tone}
    >
      <style>{styles}</style>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="2026 F1 aerodynamic model. Drag or use arrows to orbit. Scroll, pinch or use plus and minus to zoom. Double-click or Home restores the camera. Space plays or pauses."
      />
      <RaceControls car={car} spots={spots} active={cockpit} />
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
            {cockpit ? (
              <DriverReadings car={car} />
            ) : drive ? (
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
            {cockpit
              ? "Press, turn or drag any control"
              : drive
              ? {
                  Assembly: "Hybrid power unit",
                  Battery: "Battery & MGU-K",
                  Gearbox: "Transmission",
                  V6: "1.6 L V6",
                  "Front axle": "Front suspension",
                  "Rear axle": "Rear suspension",
                  Cockpit: "",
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
          {cockpit ? null : drive ? (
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
            aria-label={cockpit ? (paused ? "Play lap" : "Pause lap") : drive ? (paused ? "Play engine" : "Pause engine") : stopped ? "Play airflow" : "Pause airflow"}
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
            aria-label={"Finish: " + toneName}
            title={"Finish: " + toneName}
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
          value={cockpit ? "Cockpit" : drive ? "Power unit" : "Aero"}
          onSelect={switchMode}
        />
      </div>
      <footer>
        <div className="meta">
          {cockpit ? (
            <>
              <Segmented label="Viewpoint" options={perchNames} value={drive.perch} onSelect={sit} />
              <DriverModes car={car} />
            </>
          ) : drive ? (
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
                className="toggle compact"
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
          <span className={hint ? "hint" : "hint orbit"}>{hint ?? (cockpit ? "Drag to look around · scroll or pinch to zoom" : "Drag to orbit · scroll or pinch to zoom")}</span>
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
          {cockpit ? (
            <DriverInputs car={car} />
          ) : drive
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
                  accent={!real && ((key === "opening" && accent === "rear") || (key === "frontOpening" && accent === "front"))}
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
            <b>{cockpit ? "Cockpit · 2026" : drive ? "Power unit · 2026" : "Aerodynamics · 2026"}</b>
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
          {cockpit ? (
            <div>
              <p>
                Shapes, colours and labels follow photographs of this season's McLaren wheel. The display follows its
                published layout: the bar above the gear grows right as the motor spends energy and left as it charges.
              </p>
              <p>
                McLaren does not publish what each control does. B, N, PLS and the centre strategy dial are well
                established. ANTI, FORCE, C, X, the C and H dials and the thumb dials have the jobs that best fit the 2026
                rules.
              </p>
              <p>
                The car follows a made-up lap using this model's own drag and downforce, 400 kW from the engine and up to
                350 kW from the motor. Motor power fades above 290 km/h, or 337 km/h in overtake, which needs a car within
                a second ahead. The battery holds 4 MJ.
              </p>
              <p>
                Straight mode opens both wings and closes them when you brake. On the real wheel its button sits behind
                the rim. Click a dial to raise it. Shift-click, drag, scroll or use arrow keys to go either way.
              </p>
            </div>
          ) : drive ? (
            <div>
              <p>
                Bodywork lifts the painted panels off the survival cell, halo, roll hoop and crash structures. Select a subsystem to inspect it in place. Cutaway reveals the near
                bank, motor windings and gear train. The engaged gear {real ? "is copper" : "glows orange"}. Pause to study a stroke.
              </p>
              <p>
                The car is rear-wheel drive. Half-shafts turn the rear hubs. The front hubs carry only steering and brakes. Axle cutaways remove the wheels. Adjust ride height to move the pushrods, rockers, dampers and front heave spring. The steel
                rear shafts and brake discs follow axle speed. Brake detail centres the inboard scoop. Orbit around the
                drum to inspect the rotor and caliper. The duct routing, structure and suspension hardpoints are estimated from photographs and the 2026 rules.
              </p>
              <p>
                The 90° V6 uses an 80 mm bore, 53 mm stroke, 120 mm rods and three shared journals. The cams run at half
                crank speed. Playback at 1% slows 9,600 rpm to 1.6 revolutions per second.
              </p>
              <p>
                {real ? "Orange" : "Warm-tinted"} high-voltage cables connect the pack and inverter to the crank-driven MGU-K. The turbo is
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
                incoming air. {real ? "Red includes" : "Slow air turns sand, and orange marks stalled or"} reversed flow. Grey traces show the approach.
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
                <b>Wing.</b> The front pair rotates up to 18° about its leading hinge and the rear pair up to 28° about
                its trailing hinge. A vortex panel model estimates circulation and finite-span induced drag. Three
                sections per fixed diveplane contribute to the loads and guide flow on both faces. Footplate flow uses a
                variable-area channel and an estimated turn around the tyre. Intermediate positions let you inspect the transition. {!real && "The flap you last moved glows orange at its trailing edge, and so does its slider. "}Near-surface traces on both wings and the diffuser use Head’s
                turbulent boundary-layer model. They leave the surface at predicted separation. Wing separation affects
                the traces only.
              </p>
              <p>
                <b>Floor.</b> The plan, the 50 mm step beside the plank and the diffuser follow the reference volumes
                in the FIA’s 2026 technical regulations. The wheelbase, sidepod position, nose and halo were scaled from photos and drawings of the McLaren MCL40, to within a few percent. The bargeboards, sidepods and visible edges were matched by eye to the car as upgraded for the 2026 British and Azerbaijan Grands Prix. Teams do not publish their undersides, so the fences and the edge detail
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
                41 mm at 240 km/h and 25 mm at 340 km/h, past the peak, and the balance moves forward by about half a point.
              </p>
              <p>
                <b>Pressure.</b> {real ? "Amber" : "Orange"} marks pressure above ambient and blue marks suction. Lines join equal pressure.
                Point at any part to read it. The bodywork comes from a 3D potential solve around the whole car on a 36
                × 22 × 28 mm grid, run once in your browser. The wings use their panel loads on every element, scaled
                to match the lift shown above. The floor uses its channel model. Tyres and steep rear faces take an
                estimated base pressure, since ideal flow cannot separate. Parts in another part’s wake, such as the
                rear tyres, see less pressure on a real car.
              </p>
              <p>
                <b>Particles.</b> Blue indicates suction, {real ? "green ambient and red" : "grey ambient and orange"} higher pressure. Particle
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
