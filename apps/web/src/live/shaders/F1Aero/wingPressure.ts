import type { Setup } from "./car";
import { diveSection, diveTip, tipWidth } from "./frontEndplate";
import { loads } from "./loads";
import { clamp, mix, pi, type V } from "./maths";
import { stride } from "./mesher";
import { chordSamples, elementRows, washBoxes, washSize } from "./surfacePressure";
import { flapGrowth, flapRoot, flapTip, foil, frontHalf, frontRise, frontSections, rearRise, rearSections, sections, span, sweep } from "./wings";

// Where a vertex sits on a lifting element: chord position, table row and
// span loading. Zero marks every other surface. Rows pair the upper and
// lower faces of the front elements, the top front flap's fixed ends, the rear
// elements and the diveplane.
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
    // Upright skin over the mainplane is the foot of the actuator's pod.
    if (z < 0.03 && x > 0.18 && x < 0.34 && y > 0.6 && Math.abs(vertices[p + 4]!) < 0.4) continue;
    if (x > 0.1 && y > 0.6 && z <= span / 2 + 0.001) {
      for (let i = 2; i >= 0; i--) place(p, x, y - rearRise(x, z), shape(z / (span / 2)), 13 + 2 * i, sections, i);
    } else if (x < -3.65 && y < 0.45 && z < 0.73) {
      const tip = tipWidth(x, y);
      const v = z <= inner ? z / frontHalf : flapTip + ((z - inner) / (tip - inner)) * (1 - flapTip);
      if (v > 1.004) continue;
      // The fixed ends and the moving flap meet across a clearance of 0.002.
      const fixed = v < flapRoot + 0.001 || v > flapTip - 0.001;
      for (let i = 2; i >= 0; i--) {
        const f = frontSections[i]!;
        const local = x - sweep(v),
          level = y - frontRise(v, i === 2 ? f.x : local);
        // Take out the top flap's growth, which stretches its chord by the square of the position.
        const angle = (f.angle * pi) / 180,
          along = clamp(((local - f.x) * Math.cos(angle) + (level - f.y) * Math.sin(angle)) / f.c, 0, 2);
        const extra = i === 2 ? flapGrowth(v) / f.c : 0;
        const growth = f.c * extra * ((2 * along) / (1 + Math.sqrt(Math.max(0, 1 + 4 * extra * along)))) ** 2;
        const row = (i === 2 && fixed ? 7 : 1) + 2 * i;
        place(p, local - growth * Math.cos(angle), level - growth * Math.sin(angle), shape(Math.min(v, 1)), row, frontSections, i);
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
  { foreWing, locked, dive, rearParts }: ReturnType<typeof loads>,
  { frontOpening = 0, speed }: Setup,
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
      for (const face of [0, 1]) {
        const cp = (1 - (mean + (face - 0.5) * jump) ** 2 / (1 + slope * slope)) / beta;
        // A real nose bubble bursts before thin leading-edge peaks grow past this.
        const held = cp < -3 ? -3 - 3 * Math.tanh((-3 - cp) / 3) : cp;
        out[(row - 1 + face) * chordSamples + i] = held;
        lift += (face ? -1 : 1) * held * c * step;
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
  surface(19, dive[1]!, [dive[1]!.profile], 0);
  // Turned over, a flap's front is its back and its top its underside, so read its rows the other way round.
  const rear = new Float32Array(chordSamples * 6);
  for (const { open, share, ...solution } of rearParts) {
    surface(13, solution, rearSections(open), 0);
    for (let blade = 0; blade < 3; blade++)
      for (const face of [0, 1])
        for (let i = 0; i < chordSamples; i++) {
          const over = open && blade > 0;
          const from = chordSamples * (12 + 2 * (over ? 3 - blade : blade) + (over ? 1 - face : face)) + (over ? chordSamples - 1 - i : i);
          rear[chordSamples * (2 * blade + face) + i]! += share * out[from]!;
        }
  }
  out.set(rear, 12 * chordSamples);
  return out;
}

// Velocity each wing adds to the air round the body, in its own section plane.
export function wingWash({ foreWing, field, wake }: ReturnType<typeof loads>) {
  const [nx, ny] = washSize;
  const out = new Float32Array(2 * nx * ny * 2);
  for (const [layer, box] of washBoxes.entries())
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = box.x + (box.width * (i + 0.5)) / nx,
          y = box.y + (box.height * (j + 0.5)) / ny;
        const { u, w } = layer ? field(x, y, wake) : foreWing.field(x, y, 0);
        const p = 2 * (i + nx * (j + layer * ny));
        out[p] = u - 1;
        out[p + 1] = w;
      }
  return out;
}
