import type { Plan } from "./grid";
import { boxRuns, hit, type Mesh, smoothNormals } from "./mesh";
import { TAPS } from "./renderShaders";
import { cross, sub, type V3 } from "./vectors";

export type Surface = ReturnType<typeof dress>;

/** Everything drawing needs to know of a model's surface. Large models take a while, so it runs beside the grid. */
export function dress(mesh: Mesh, p: Plan) {
  const { lo, hi } = p.bounds;
  const L = p.length;
  const normals = smoothNormals(mesh.xyz);
  const T = mesh.xyz.length / 9;
  const vf = new Float32Array(T * 21),
    vu = new Uint32Array(vf.buffer);
  for (let i = 0; i < T * 3; i++) {
    vf.set(mesh.xyz.subarray(i * 3, i * 3 + 3), i * 7);
    vf.set(normals.subarray(i * 3, i * 3 + 3), i * 7 + 3);
    vu[i * 7 + 6] = mesh.part[Math.floor(i / 3)]!;
  }

  // Faces to start streaks from, with their running total area.
  const spots: number[] = [],
    areas = [0];
  for (let i = 0; i < T; i++) {
    const [a, b, c] = [0, 3, 6].map(k => [...mesh.xyz.subarray(i * 9 + k, i * 9 + k + 3)] as V3) as [V3, V3, V3];
    const n = cross(sub(b, a), sub(c, a));
    const area = Math.hypot(...n);
    // Faces looking downstream sit in dead air.
    if (n[0] >= 0.5 * area && area) continue;
    spots.push(i);
    areas.push(areas[areas.length - 1]! + area);
  }
  // Pressure taps down the model at an eighth of its half width: the first surface met from above
  // and from below at each station.
  const stations = (TAPS - 1) / 2;
  const tapped: { x: number; top: boolean; under: boolean }[] = [];
  const z = 0.12 * hi[2];
  const taps = new Float32Array(TAPS * 8);
  const runs = boxRuns(mesh.xyz);
  for (let i = 0; i < stations; i++) {
    const x = lo[0] + ((i + 0.5) / stations) * (hi[0] - lo[0]);
    const above = hit(mesh, runs, [x, hi[1] + L, z], [0, -1, 0]),
      below = hit(mesh, runs, [x, lo[1] - L, z], [0, 1, 0]);
    tapped.push({ x, top: !!above, under: !!below });
    if (above) taps.set([...above.at, 1, ...above.normal, 0], (1 + 2 * i) * 8);
    if (below) taps.set([...below.at, 1, ...below.normal, 0], (2 + 2 * i) * 8);
  }
  return { normals, runs, vertices: vf, spots, areas, taps, tapped };
}
