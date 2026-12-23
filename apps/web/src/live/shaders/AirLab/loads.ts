import type { Laid } from "./cases";
import type { Mesh } from "./mesh";
import type { Loads } from "./solver";
import type { V3 } from "./vectors";

/** Model lengths of travel before loads can be called steady. */
export const settling = (mesh: Mesh) => (mesh.axles ? 3.5 : 9);

export type Sample = { t: number; loads: Loads };

/** Mean whole-model loads once the start-up has passed, times in model lengths of travel. */
export function summarise(samples: Sample[], mesh: Mesh, speed: number) {
  // A bluff shape is short in seconds and slow to settle in lengths; a car is the reverse.
  // Bluff shapes keep averaging as they run, over the stretch the published cases are checked on.
  const [start, window, longest] = mesh.axles ? [1.5, 1, 1] : [5, 2, 5];
  const twice = mesh.half ? 2 : 1;
  const pick = (from: number, to: number) => samples.filter(s => s.t > from && s.t <= to);
  const last = samples[samples.length - 1]?.t ?? 0;
  const settled = last >= start + window;
  const recent = pick(settled ? Math.max(last - longest, start) : last - window, last);
  const before = pick(last - 2 * window, last - window).filter(s => s.t > start);
  const latest = pick(last - window, last);
  const mean = (set: Sample[]) => {
    const parts = new Map<number, { force: V3; moment: V3 }>();
    for (const s of set)
      for (const [part, l] of s.loads) {
        const cur = parts.get(part) ?? { force: [0, 0, 0] as V3, moment: [0, 0, 0] as V3 };
        for (let a = 0; a < 3; a++) {
          cur.force[a] = cur.force[a]! + (l.force[a]! * twice) / set.length;
          cur.moment[a] = cur.moment[a]! + (l.moment[a]! * twice) / set.length;
        }
        parts.set(part, cur);
      }
    parts.delete(255);
    return parts;
  };
  const total = (parts: Map<number, { force: V3; moment: V3 }>) => {
    const t = { force: [0, 0, 0] as V3, moment: [0, 0, 0] as V3 };
    for (const l of parts.values())
      for (let a = 0; a < 3; a++) {
        t.force[a] = t.force[a]! + l.force[a]!;
        t.moment[a] = t.moment[a]! + l.moment[a]!;
      }
    return t;
  };
  const parts = mean(recent);
  const all = total(parts);
  const now = total(mean(latest));
  const prev = before.length >= 4 ? total(mean(before)) : null;
  // How far the loads moved since the window before, against their size.
  const drift = prev ? Math.hypot(now.force[0] - prev.force[0], now.force[1] - prev.force[1]) / (Math.hypot(all.force[0], all.force[1]) || 1) : null;
  const q = 0.5 * 1.225 * speed * speed;
  // Front axle share of the aerodynamic vertical load from the pitching moment about the rear contact.
  const ax = mesh.axles;
  const front = ax ? -(all.moment[2] - ax.rear * all.force[1]) / (ax.front - ax.rear) : NaN;
  return { parts, total: all, q, drift, settled, count: recent.length, balance: ax ? front / -all.force[1] : null, time: last };
}

/** What the page reads off a report: whole-model loads, each part's share, and how settled they are. */
export function readLoads({ laid, samples }: { laid?: Laid; samples: Sample[] }) {
  if (!laid || !samples.length) return null;
  const { mesh, area, plan } = laid;
  const sum = summarise(samples, mesh, plan.speed);
  if (!sum.count) return null;
  // Anything with wheels reads as a vehicle: loads in kilonewtons, areas, balance.
  const vehicle = !!mesh.axles;
  const measure = ([drag, lift]: V3) => (vehicle ? -lift / 1000 : drag / (sum.q * area));
  return {
    q: sum.q,
    drag: sum.total.force[0],
    down: -sum.total.force[1],
    cd: sum.total.force[0] / (sum.q * area),
    cl: sum.total.force[1] / (sum.q * area),
    balance: sum.balance,
    drift: sum.drift,
    // Lift takes several lengths of travel to build, so loads count once they stop moving.
    developing: !sum.settled || sum.drift === null || !(sum.drift <= 0.02),
    /** The load being watched: downforce in kilonewtons for a vehicle, a drag coefficient otherwise. */
    watched: measure(sum.total.force),
    history: samples.map(s => ({ t: s.t, v: measure(summarise([s], mesh, plan.speed).total.force) })),
    parts: [...sum.parts].sort((a, b) => a[0] - b[0]).map(([id, { force }]) => ({ id, name: mesh.names[id] ?? `Part ${id}`, force, share: measure(force) })),
  };
}
export type Figures = NonNullable<ReturnType<typeof readLoads>>;
