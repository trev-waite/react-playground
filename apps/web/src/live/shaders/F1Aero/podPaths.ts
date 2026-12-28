import { podSurface } from "./bodywork";
import { carBox, fieldRide, isAir, sampleCarField } from "./carField";
import { mix, table, type V } from "./maths";
import { endplateBeam, rearEndplate } from "./wings";

const plateFront = rearEndplate[0]![0]!;
const plateFoot = table(rearEndplate.map(([x, foot]) => [x!, foot!]));

const [, cellHeight, cellWidth] = carBox.spacing;
const around = [
  [cellHeight, 0],
  [-cellHeight, 0],
  [0, cellWidth],
  [0, -cellWidth],
] as const;

// Particle paths over and under the sidepod, traced through the solved 3D
// flow. Each passes through a seed spread across the crown, around the
// shoulder or along the undercut. Stations hold x, height above the reference
// plane, z and velocity over inlet speed.
type PodPath = { points: number[]; part: "over" | "under" | "cockpit" };

export function* tracePod(air: Uint32Array, count: number): Generator<void, PodPath[]> {
  const lift = fieldRide / 1000;
  const v: V = [0, 0, 0];
  const open = (x: number, y: number, z: number) => z > 0 && isAir(air, x, y + lift, z);
  function trace([x, y, z]: V, step: number, until = 0.75) {
    const points: number[] = [];
    for (let i = 0; i < 260 && open(x, y, z); i++) {
      sampleCarField(air, x, y + lift, z, v);
      const speed = Math.hypot(...v);
      if (speed < 0.12) break;
      points.push(x, y, z, speed);
      if (step > 0 ? x >= until : x <= -2.8) break;
      const half = step / speed / 2;
      sampleCarField(air, x + half * v[0], y + lift + half * v[1], z + half * v[2], v);
      const k = step / Math.hypot(...v);
      const side = Math.sign(z - endplateBeam(y));
      x += k * v[0];
      y += k * v[1];
      z += k * v[2];
      // The solver's cells are coarser than the inlet's lip and the cover's closing flank, so ease each path off the bodywork there.
      if ((x > -2.45 && x < -1.95) || (x > -0.6 && x < -0.1))
        for (const [dy, dz] of around)
          if (!isAir(air, x, y + dy + lift, z + dz)) {
            y -= 0.3 * dy;
            z -= 0.3 * dz;
          }
      // The rear endplate is thinner than the solver's cells, so hold each path to its own face.
      if (x > plateFront - 0.05 && y > plateFoot(x) - 0.06) z = endplateBeam(y) + side * Math.max(0.008, side * (z - endplateBeam(y)));
    }
    return points;
  }
  const paths: PodPath[] = [];
  function add(seed: V, part: PodPath["part"]) {
    const back = trace(seed, -0.024),
      // The solved air knows no rear wing, so the paths that would meet it stop short.
      ahead = trace(seed, 0.024, part === "cockpit" ? -0.1 : 0.75);
    if (ahead.length < 4 * 40 || back.length < 4 * 20) return;
    const points: number[] = [];
    for (let k = back.length - 4; k > 0; k -= 4) points.push(...back.slice(k, k + 4));
    paths.push({ points: points.concat(ahead), part });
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
    add(at(gap + 0.006 + 0.022 * (i % 2)), "over");
  }
  for (let i = 0; i < under; i++) {
    yield;
    const f = (i + 0.5) / under;
    add([-1.3, mix(0.1, 0.21, (i * 0.618034 + 0.3) % 1), mix(0.42, 0.62, f)], "under");
  }
  // Round the halo and the airbox, from seeds across the cockpit's rim and beside the roll hoop.
  const above = Math.ceil(count / 3);
  for (let i = 0; i < above; i++) {
    yield;
    const f = (i + 0.5) / above;
    add([-1.5, mix(0.72, 0.98, (i * 0.618034 + 0.2) % 1), mix(0.1, 0.32, f)], "cockpit");
  }
  return paths;
}

export const podPaths = new WeakMap<Uint32Array, { count: number; paths: PodPath[] }>();
