import { endplateWall } from "./frontEndplate";
import { mix, pi, table, tau } from "./maths";
import { endplateBeam, frontHalf, frontPoint, frontSections, pivotX, rearEndplate, rearPoint, sections, span } from "./wings";

/** Height above the reference plane and distance from the centreline. */
type Point = [number, number];
/** A line on the wing as seen from behind, cut into steps that bunch where the load changes fastest. */
type Trace = { at: (u: number) => Point; steps: number; ease: (u: number) => number };

/** A wing with its endplates, which reach from `foot` to `top` at the distance `plate` gives for each height. */
export function outline(height: number, foot: number, top: number, plate: (y: number) => number): Trace[] {
  const side = (end: number): Trace => ({
    at: u => [mix(height, end, u), plate(mix(height, end, u))],
    steps: 6,
    ease: u => (1 - Math.cos(pi * u)) / 2,
  });
  const half = plate(height);
  return [{ at: u => [height, half * u], steps: 12, ease: u => Math.sin((pi / 2) * u) }, side(top), side(foot)];
}

/**
 * How many times less drag its own lift costs a wing than the same span alone in open air. The endplates hold the tip
 * vortices apart and the road, at `ground` below the reference plane, blocks their downwash. By Munk's theorem the
 * least drag for a given lift comes when the sheet behind the wing moves as if it were rigid.
 */
export function relief(traces: Trace[], ground?: number) {
  const panels = traces.flatMap(({ at, steps, ease }) =>
    Array.from({ length: steps }, (_, i) => {
      const [a, b, middle] = [i, i + 1, i + 0.5].map(k => at(ease(k / steps))) as [Point, Point, Point];
      return { a, b, middle, rise: b[0] - a[0], run: b[1] - a[1] };
    }),
  );
  // Flow through a panel from a unit vortex at a point.
  const through = ({ middle, rise, run }: (typeof panels)[number], y: number, z: number) => {
    const dy = middle[0] - y,
      dz = middle[1] - z;
    return (dz * run + dy * rise) / (tau * Math.hypot(rise, run) * (dy * dy + dz * dz));
  };
  const rows = panels.map(p => [
    ...panels.map(({ a, b }) => {
      let flow = 0;
      for (const side of [1, -1])
        for (const [[y, z], turn] of [
          [a, side],
          [b, -side],
        ] as const) {
          flow += turn * through(p, y, side * z);
          if (ground !== undefined) flow -= turn * through(p, -y - 2 * ground, side * z);
        }
      return flow;
    }),
    -p.run / Math.hypot(p.rise, p.run),
  ]);
  const n = panels.length;
  for (let j = 0; j < n; j++) {
    const pivot = rows[j]!;
    for (let i = 0; i < n; i++) {
      if (i === j) continue;
      const row = rows[i]!,
        f = row[j]! / pivot[j]!;
      for (let k = j; k <= n; k++) row[k] = row[k]! - f * pivot[k]!;
    }
  }
  const lift = panels.reduce((sum, { run }, i) => sum + (2 * run * rows[i]![n]!) / rows[i]![i]!, 0);
  const width = 2 * traces[0]!.at(1)[1];
  return Math.abs((4 * lift) / (pi * width * width));
}

const mean = (values: number[]) => values.reduce((a, b) => a + b) / values.length;
const steps = Array.from({ length: 9 }, (_, i) => i / 8);
/** Mean height of a wing's quarter-chord line, each element counted by its chord. */
const lineHeight = (profiles: { c: number }[], at: (i: number, v: number) => number) =>
  mean(steps.map(v => profiles.reduce((sum, { c }, i) => sum + c * at(i, v), 0) / profiles.reduce((sum, { c }) => sum + c, 0)));

const front = outline(
  lineHeight(frontSections, (i, v) => frontPoint(i, 0.25, v, 0, 1)[1]),
  mean(steps.map(u => endplateWall(u, 0, 1)[1])),
  mean(steps.map(u => endplateWall(u, 1, 1)[1])),
  () => frontHalf,
);
/** The front wing's relief with the reference plane that many metres above the road. */
export const frontRelief = table(Array.from({ length: 17 }, (_, i) => [0.0075 * i, relief(front, 0.0075 * i)]));

const over = steps.map(u => mix(sections[0]!.x, pivotX, u));
const edge = (side: 1 | 2) => mean(over.map(table(rearEndplate.map(row => [row[0]!, row[side]!]))));
/** The rear wing's, too high for the road to matter. */
export const rearRelief = relief(
  outline(lineHeight(sections, (i, v) => rearPoint(i, 0.25, (span / 2) * v, 0, 0)[1]), edge(1), edge(2), endplateBeam),
);
