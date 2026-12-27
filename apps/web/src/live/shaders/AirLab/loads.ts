import type { Laid } from "./cases";
import { type Estimate, estimate } from "./estimate";
import type { Plan } from "./grid";
import type { Mesh } from "./mesh";
import type { Loads } from "./solver";
import type { V3 } from "./vectors";

export type Sample = { t: number; loads: Loads };
/** Mean loads on one grid, and how many of its finest cells span the model. */
export type Loaded = { cells: number; loads: Loads };

/** Mean loads by part. */
export function average(samples: Sample[]): Loads {
  const parts: Loads = new Map();
  for (const s of samples)
    for (const [part, l] of s.loads) {
      const cur = parts.get(part) ?? { force: [0, 0, 0], moment: [0, 0, 0] };
      for (let a = 0; a < 3; a++) {
        cur.force[a] = cur.force[a]! + l.force[a]! / samples.length;
        cur.moment[a] = cur.moment[a]! + l.moment[a]! / samples.length;
      }
      parts.set(part, cur);
    }
  return parts;
}

const ROAD = 255;
/** The whole model's force and moment, both halves of a mirrored one, without the road's. */
function total(loads: Loads, mesh: Mesh, exclude?: number) {
  const force: V3 = [0, 0, 0],
    moment: V3 = [0, 0, 0];
  for (const [part, l] of loads)
    if (part !== ROAD && part !== exclude)
      for (let a = 0; a < 3; a++) {
        force[a] = force[a]! + l.force[a]! * (mesh.half ? 2 : 1);
        moment[a] = moment[a]! + l.moment[a]! * (mesh.half ? 2 : 1);
      }
  return { force, moment };
}
/**
 * Whether mean loads are beyond what air can do, as when a solve has blown up: its cells hold no speed high enough
 * to overflow. Once air has passed the model a sound one reads about half this at most, by the stream's push on the
 * model's largest side.
 */
export function wild(loads: Loads, { bounds: { lo, hi }, speed }: Plan) {
  const [x, y, z] = hi.map((v, a) => v - lo[a]!) as V3;
  const most = 3 * 0.5 * 1.225 * speed ** 2 * Math.max(x * y, y * z, x * z);
  return [...loads].some(([part, l]) => part !== ROAD && !(Math.hypot(...l.force) < most));
}
/** The front axle's share of the downforce, from the pitching moment about the rear contact. */
export function balance(loads: Loads, mesh: Mesh) {
  const { axles } = mesh;
  if (!axles) return NaN;
  const { force, moment } = total(loads, mesh);
  return (moment[2] - axles.rear * force[1]) / (axles.front - axles.rear) / force[1];
}

/** Fit the body on its own so support forces cannot set its uncertainty. */
export function estimateBody(cells: number[], body: [number, number][]): [Estimate, Estimate] {
  const [cd, cl] = body[body.length - 1]!;
  return [estimate(cells, body.map(v => v[0]), Math.abs(cd)), estimate(cells, body.map(v => v[1]), Math.hypot(cd, cl))];
}

/** What the page reads off a report: whole-model loads and each part's share, each with its error. */
export function readLoads({ laid, readings, samples }: { laid?: Laid; readings: Loaded[]; samples: Sample[] }) {
  if (!laid || !readings.length) return null;
  const { mesh, area, plan } = laid;
  const q = 0.5 * 1.225 * plan.speed ** 2;
  const cells = readings.map(r => r.cells);
  const whole = readings.map(r => total(r.loads, mesh));
  const newest = whole[whole.length - 1]!.force;
  // Lift can pass through nothing, so it is judged against the drag as well.
  const most = Math.hypot(newest[0], newest[1]);
  const read = (of: (k: number) => number, size: number) => estimate(cells, readings.map((_, k) => of(k)), size);
  const scaled = ({ value, error }: Estimate, by: number): Estimate => ({ value: value * by, error: error * Math.abs(by) });
  const drag = read(k => whole[k]!.force[0], Math.abs(newest[0])),
    lift = read(k => whole[k]!.force[1], most);
  // Anything with wheels reads as a vehicle: loads in kilonewtons, areas, balance.
  const vehicle = !!mesh.axles;
  const measure = ([x, y]: V3) => (vehicle ? -y / 1000 : x / (q * area));
  const ids = [...readings[readings.length - 1]!.loads.keys()].filter(id => id !== ROAD).sort((a, b) => a - b);
  const stilts = mesh.names.indexOf("Stilts");
  const body = stilts < 0 ? null : estimateBody(cells, readings.map(({ loads }) => {
    const { force } = total(loads, mesh, stilts);
    return [force[0] / (q * area), force[1] / (q * area)];
  }));
  return {
    q,
    body,
    drag,
    down: scaled(lift, -1),
    cd: scaled(drag, 1 / (q * area)),
    cl: scaled(lift, 1 / (q * area)),
    efficiency: read(k => -whole[k]!.force[1] / whole[k]!.force[0], Math.abs(newest[1] / newest[0])),
    balance: vehicle ? read(k => balance(readings[k]!.loads, mesh), 0.5) : null,
    /** The load being watched: downforce in kilonewtons for a vehicle, a drag coefficient otherwise. */
    watched: vehicle ? -lift.value / 1000 : drag.value / (q * area),
    history: samples.map(s => ({ t: s.t, v: measure(total(s.loads, mesh).force) })),
    parts: ids.map(id => {
      // Weighed as the whole is, so that they add up to it.
      const force = [drag, lift, lift].map(({ weights }, a) => weights.reduce((sum, w, k) => sum + w * (readings[k]!.loads.get(id)?.force[a] ?? 0) * (mesh.half ? 2 : 1), 0)) as V3;
      return { id, name: mesh.names[id] ?? `Part ${id}`, force, share: measure(force) };
    }),
  };
}
export type Figures = NonNullable<ReturnType<typeof readLoads>>;

/** Tunnel measurements exclude the stilts. Keep the whole model's weights on each grid. */
export function withoutStilts({ parts, cd, cl, q }: Figures, area: number): [number, number] | null {
  const supports = parts.find(p => p.name === "Stilts");
  if (!supports) return null;
  return [cd.value - supports.force[0] / (q * area), cl.value - supports.force[1] / (q * area)];
}
