import type { Batch } from "./batch";
import { airboxFoot, coverTail, crownLine, flaredWidth, openingStart, podFoot, podStations, podSurface, sectionAtX, station, tub, wallWidth } from "./bodywork";
import { floorTop } from "./floor";
import { mix, smooth, type V } from "./maths";
import { stride } from "./mesher";

// The drawn bodywork is a hollow shell with open cooling exits. For the 3D
// flow, close it with closely spaced bulkheads from the skin to the
// centreline, so no air passes through the car. A finer grid needs more of
// them, to leave no hollow between two.
export function* bulkheads(count = 120): Generator<void, Batch> {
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
  for (let i = 0; i <= count; i++) {
    if (i % 8 === 0) yield;
    const u = mix(0.02, 0.985, i / count);
    // Join the crown to the underside, so the scoop along the deck stays open.
    close(
      v => podSurface(u, v / 2, 1),
      v => podSurface(u, 1 - v / 2, 1),
    );
    close(v => podSurface(u, mix(6, 11, v) / 16, 1));
    close(v => podFoot(u, v, 1));
    // The undercut closes to less than the grid can carry. Fill it from there.
    const [along, , under, outer] = station(podStations, u) as [number, number, number, number];
    const reach = mix(Math.abs(podFoot(u, 0.5, 1)[2]), 0.94 * outer, smooth((0.175 - under) / 0.09));
    close(v => [along, mix(floorTop(along, reach), under + 0.03, v), reach]);
    const x = mix(airboxFoot, coverTail, i / count);
    const top = crownLine(x)(0);
    close(v => {
      const y = mix(floorTop(x, 0), 0.966, v);
      return [x, y, y < top ? flaredWidth(x, y) : 0];
    });
    const ahead = mix(-4.45, -1.5, i / count);
    const [, rim, base] = sectionAtX(tub, ahead, openingStart);
    close(v => {
      const y = mix(base!, rim!, v);
      return [ahead, y, wallWidth(ahead, y)];
    });
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
