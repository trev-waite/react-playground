import { baseline } from "../../src/live/shaders/F1Aero/car";
import type { Batch } from "../../src/live/shaders/F1Aero/batch";
import { boundaryLayer } from "../../src/live/shaders/F1Aero/boundaryLayer";
import { endplateFace } from "../../src/live/shaders/F1Aero/bodyMesh";
import { sectionAtX } from "../../src/live/shaders/F1Aero/bodywork";
import { fieldRide, plateBox } from "../../src/live/shaders/F1Aero/carField";
import { operatingLoads } from "../../src/live/shaders/F1Aero/loads";
import { clamp, mix, table, type V } from "../../src/live/shaders/F1Aero/maths";
import { chord, endplateBeam, rearEndplate, rearRise, sections, span, wingEnd } from "../../src/live/shaders/F1Aero/wings";
import { boxOver, type Flow, potentialFlow, rasterize, type Sheet } from "./fineAir";
import { wallLayer } from "./wallLayer";

const lift = fieldRide / 1000;
const solution = operatingLoads(baseline);
/** The rear wing's circulation over the car's speed, in metres, in the default setup. */
const circulation = (solution.cl * chord) / 2;

// The wing as a vortex sheet along its panels: how much of its circulation is bound ahead of each station, and how high it runs.
const panels = [...solution.panels].sort((a, b) => a.x - b.x);
const bound = (() => {
  const all = panels.reduce((sum, { strength }) => sum + strength, 0);
  let sum = 0;
  return table([
    [sections[0]!.x, 0],
    ...panels.map(({ x, strength }): [number, number] => [x, ((sum += strength) - strength / 2) / all]),
    [wingEnd, 1],
  ]);
})();
const camber = table(panels.map(({ x, y }) => [x, y]));
/** Behind the wing its wake climbs at about this slope. */
const wakeClimb = 0.3;
const sheetHeight = (x: number, z: number) => lift + camber(x) + rearRise(Math.min(x, wingEnd), z) + wakeClimb * Math.max(0, x - wingEnd);
/** The wing's load across its span, as its painted pressure has it. */
const spread = (z: number) => (1 - 0.4 * (z / (span / 2)) ** 4) / 0.92;

// Air leaves the endplate's back edge smoothly, so the step in potential across the plate there trails off behind it.
const [plateLow, plateHigh] = [0.262, 0.879];
const backEdge = table(rearEndplate.slice(15).map(([x, foot]) => [foot!, x!]));
const stations = 24;
const level = (i: number) => mix(plateLow, plateHigh, (i + 0.5) / stations);
const inboard = (y: number, z: number) => (z < endplateBeam(clamp(y - lift, plateLow, plateHigh)) ? 1 : 0);

/** The steps in potential left in the air by a wing of that circulation, and by an endplate that carries so much at its back edge. */
function wake(load: number, carried: number[]): Sheet {
  const held = table(carried.map((step, i) => [level(i), step]));
  return (x, y, z, axis, next) => {
    const to: V = [x, y, z];
    to[axis] = next;
    const xm = (x + to[0]) / 2,
      ym = (y + to[1]) / 2 - lift,
      zm = (z + to[2]) / 2;
    let step = 0;
    if (load && xm > sections[0]!.x && zm < endplateBeam(ym)) {
      const above = (y > sheetHeight(x, z) ? 1 : 0) - (to[1] > sheetHeight(to[0], to[2]) ? 1 : 0);
      step -= load * above * bound(xm) * spread(zm);
    }
    if (ym > plateLow && ym < plateHigh && xm > backEdge(ym) - 0.004) {
      const taper = Math.min(1, (plateHigh - ym) / 0.012, (ym - plateLow) / 0.012);
      step -= (inboard(y, z) - inboard(to[1], to[2])) * held(ym) * taper;
    }
    return step;
  };
}

/** The hollow between the endplate's two faces, filled with sheets from one to the other. */
export function endplateFill(): Batch {
  const vertices: number[] = [],
    indices: number[] = [];
  for (let x = plateBox.start[0]; x < plateBox.start[0] + plateBox.dims[0] * plateBox.spacing[0]; x += 0.003) {
    if (x <= rearEndplate[0]![0]! || x >= rearEndplate.at(-1)![0]!) continue;
    const [, foot, top] = sectionAtX(rearEndplate, x);
    for (let j = 0; j <= 100; j++) {
      const y = mix(foot! + 0.002, top! - 0.002, j / 100),
        a = vertices.length / 10;
      for (const z of [endplateBeam(y), endplateFace(x, y)]) vertices.push(x, y, z, 0, 0, 0, 0, 0, 0, 1);
      if (j < 100) indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return { vertices, indices };
}

/** The creased face the air follows, and the load and lie of the wing beside it, in metres. */
export function endplateShape() {
  const faces = Array.from({ length: 37 * 32 }, (_, q) => {
    const x = plateBox.start[0] + (q % 37) * 2 * plateBox.spacing[0],
      y = plateBox.start[1] + Math.floor(q / 37) * 2 * plateBox.spacing[1];
    if (x <= rearEndplate[0]![0]! || x >= rearEndplate.at(-1)![0]!) return 0;
    const [, foot, top] = sectionAtX(rearEndplate, x);
    return y > foot! && y < top! ? endplateFace(x, y) : 0;
  });
  // The wing's sheet from its front edge to its back, at five places across the span, and the plate it ends on.
  const sheet = Array.from({ length: 45 }, (_, q) => sheetHeight(mix(sections[0]!.x, wingEnd, (q % 9) / 8), (Math.floor(q / 9) * span) / 8));
  const beam = Array.from({ length: stations }, (_, i) => endplateBeam(level(i)));
  return [...faces, ...sheet, ...beam, circulation, ...panels.flatMap(({ x, y }) => [x, y, bound(x)])];
}

/** What a flow gives along the plate: velocity by column and row of `plateBox`, and distance off the face. */
type Beside = (i: number, j: number, off: number) => V | null;

/** Bricks across each of `plateBox`'s cells, each way. */
const split = 2;
const [across, up] = plateBox.dims;
const nodes = [split * across + 1, split * up + 1] as const;
const step = [plateBox.spacing[0] / split, plateBox.spacing[1] / split] as const;

function outerFace(thicker: (x: number, y: number) => number) {
  const face = new Float64Array(nodes[0] * nodes[1]).fill(NaN);
  for (let j = 0; j < nodes[1]; j++)
    for (let i = 0; i < nodes[0]; i++) {
      const x = plateBox.start[0] + i * step[0],
        y = plateBox.start[1] + j * step[1];
      if (x <= rearEndplate[0]![0]! || x >= rearEndplate.at(-1)![0]!) continue;
      const [, foot, top] = sectionAtX(rearEndplate, x);
      if (y > foot! && y < top!) face[i + j * nodes[0]] = endplateFace(x, y) + thicker(x, y);
    }
  return wallLayer({ size: nodes, start: [plateBox.start[0], plateBox.start[1]], step, face, away: [0, 0.003, 0.0065, 0.0105, 0.0155, 0.022, 0.03, 0.039, 0.05] });
}

/**
 * How much the slow air next to the face thickens it at each cell, by Head's method along the air's own path over the plate
 * at the default speed. The layer starts at the plate's edge, or where the sheltered air behind the tyre meets it.
 */
function displacement(speedAt: (i: number, j: number) => V | null) {
  const out = new Float64Array(across * up).fill(NaN);
  let lifted = 0,
    all = 0;
  for (let j = 0; j < up; j++)
    for (let i = 0; i < across; i++) {
      if (!speedAt(i, j)) continue;
      const path: { x: number; y: number; speed: number }[] = [];
      let x = i + 0.5,
        y = j + 0.5,
        run = 0;
      for (let n = 0; n < 400; n++) {
        const v = speedAt(Math.floor(x), Math.floor(y));
        if (!v) break;
        const pace = Math.hypot(v[0], v[1]);
        if (pace < 0.05) break;
        path.push({ x: run, y: 0, speed: clamp(Math.hypot(...v), 0.3, 1.7) });
        const ds = 0.004;
        x -= ((v[0] / pace) * ds) / plateBox.spacing[0];
        y -= ((v[1] / pace) * ds) / plateBox.spacing[1];
        run -= ds;
      }
      if (path.length < 2) {
        out[i + j * across] = 0.0003;
        continue;
      }
      const layer = boundaryLayer(path.reverse(), baseline.speed / 3.6, 0.015);
      out[i + j * across] = layer.stations.at(-1)!.displacement;
      all++;
      if (layer.separated >= 0) lifted++;
    }
  // Neighbouring paths end in slightly different layers, so even them out.
  for (let pass = 0; pass < 3; pass++) {
    const from = out.slice();
    for (let q = 0; q < out.length; q++) {
      const near = [q, q - 1, q + 1, q - across, q + across].map(p => from[p] ?? NaN).filter(v => !Number.isNaN(v));
      if (!Number.isNaN(from[q]!)) out[q] = near.reduce((a, b) => a + b) / near.length;
    }
  }
  const thicker = (x: number, y: number) => {
    const i = clamp(Math.floor((x - plateBox.start[0]) / plateBox.spacing[0]), 0, across - 1),
      j = clamp(Math.floor((y - plateBox.start[1]) / plateBox.spacing[1]), 0, up - 1);
    return out[i + j * across] || 0;
  };
  return { thicker, lifted: lifted / all };
}

/** The potential beside the plate, where there is always air. */
function beside(flow: Flow, x: number, y: number, z: number) {
  const found = flow.potential(x, y, z);
  if (found === null) throw new Error(`(${x}, ${y}, ${z}) is inside the bodywork, not beside the endplate.`);
  return found;
}

/** The box round the back of the car, with room behind for the wakes. */
export const rearSpans = [[-1.5, 2.4], [0, 1.45], [0, 1.18]] as const;

/** The air along the endplate's outer face, from the flow around the whole car and the car's shape. */
export function endplateAir(parts: Batch[], around: Flow, { cell = 0.011, viscous = true } = {}) {
  const rear = rasterize(parts, boxOver(rearSpans, [0.036, 0.022, 0.028]), 2, 0.02);
  const close = rasterize(parts, boxOver([[-0.1, 1.06], [0.15, 1.15], [0.3, 0.84]], [cell, cell, 0.6 * cell]), 3, 0.007);
  /** The flow round the back of the car, once the endplate's back edge carries what the air there does, then close to the plate. */
  function nested(edge: Flow["potential"], load: number) {
    let carried = Array.from({ length: stations }, () => 0),
      flow = potentialFlow(rear, edge, wake(load, carried));
    // Each round alone closes a little under half of what is left. A long step after every short one closes nearly all of it.
    for (const stride of [1, 2.4, 1, 2.4]) {
      carried = carried.map((held, i) => {
        const y = level(i),
          x = backEdge(y) - 0.02,
          z = endplateBeam(y);
        return mix(held, beside(flow, x, y + lift, z - 0.022) - beside(flow, x, y + lift, z + 0.022), stride);
      });
      flow = potentialFlow(rear, edge, wake(load, carried));
    }
    return { wide: flow, near: potentialFlow(close, flow.potential, wake(load, carried)) };
  }
  // The car's flow, and what one unit of the wing's circulation adds to it.
  const car = nested(around.potential, 0),
    wing = nested(() => 0, 1);
  const flows = [car.near, wing.near] as const;
  const along = (thicker: (x: number, y: number) => number) => {
    const past = outerFace(thicker);
    return flows.map((flow): Beside => {
      const at = past((x, y, z) => beside(flow, x, y + lift, z));
      return (i, j, off) => {
        const sum: V = [0, 0, 0];
        for (let a = 0; a < split; a++) for (let b = 0; b < split; b++) {
          const v = at(split * i + a, split * j + b, off);
          if (!v) return null;
          for (const axis of [0, 1, 2] as const) sum[axis] += v[axis] / split ** 2;
        }
        return sum;
      };
    }) as [Beside, Beside];
  };
  let [body, wash] = along(() => 0),
    lifted = 0;
  for (let pass = 0; viscous && pass < 1; pass++) {
    const layer = displacement((i, j) => {
      const v = body(i, j, 0),
        w = wash(i, j, 0);
      return v && w ? [v[0] + circulation * w[0], v[1] + circulation * w[1], v[2] + circulation * w[2]] : null;
    });
    lifted = layer.lifted;
    [body, wash] = along(layer.thicker);
  }
  return { body, wash, wing: wing.wide, circulation, lifted, moved: Math.max(...flows.map(flow => flow.moved)) };
}
