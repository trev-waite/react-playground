import type { Vector } from "@/live/shaders/MeasuredBoxes/view";
import { afloat, float, snowOn, swing, wayToShape, type Body } from "./floating";
import { carve, wrap, type Mesh } from "./mesh";
import { distanceAt, growBerg, pastOf, slopeAt, split, type Shape } from "./shape";

/** Growing, carving and breaking ice takes a third of a second, so it is done away from the page. */

/** Grow a berg that will break toward `side` by itself, and turn it so that side faces `facing`. */
type Grow = { berg: number; seed: number; side: number; facing: number };
/** Break the `share` of a berg furthest toward `way` off it. What is left is the berg from then on. */
type Break = { berg: number; way: Vector; share: number; cut: number };
export type Job = { id: number } & (Grow | Break);

/** `rim` holds points where a break reaches the skin, each as x, y, z and then the way out of the ice, in the shape's own space. */
export type Grown = { body: Body; mesh: Mesh; fault: Vector };
export type Broken = { piece: { shape: Shape; mesh: Mesh }; rest: { shape: Shape; mesh: Mesh }; rim: Float32Array<ArrayBuffer> };
export type Made = { id: number; grown?: Grown; broken?: Broken };

/** How near the break, and how near the skin, a point has to be to lie on its rim. */
const BESIDE = 0.16;
const UNDER = 0.34;

/** Each berg's shape as it is now, and the roughened surface that its pieces share. */
const bergs = new Map<number, { shape: Shape; crust: Float32Array }>();

function grow({ berg, seed, side, facing }: Grow): Grown {
  // Lets it find its balance unseen, then snows on it.
  const body = afloat(growBerg(seed));
  for (let i = 0; i < 30 * 40; i++) float(body, 1 / 30);
  body.speed = [0, 0, 0];
  body.spin = [0, 0, 0];
  snowOn(body);
  const crust = carve(body.shape, body.snow);
  const mesh = wrap(body.shape, crust);
  const fault = wayToShape(body, [Math.cos(side), 0.15, Math.sin(side)]);
  swing(body, side - facing);
  // The one before the last has drifted off.
  bergs.delete(berg - 2);
  bergs.set(berg, { shape: body.shape, crust });
  return { body, mesh, fault };
}

function snap({ berg, way, share, cut }: Break): Broken | undefined {
  const from = bergs.get(berg);
  const parts = from && split(from.shape, way, share, cut);
  if (!parts) return;
  const { crust } = from;
  bergs.set(berg, { shape: parts.rest, crust });
  const made = parts.rest.cuts.at(-1)!;
  const rim: number[] = [];
  for (const { points } of [parts.rest, parts.piece]) {
    for (let i = 0; i < points.length; i += 3) {
      const [x, y, z] = [points[i]!, points[i + 1]!, points[i + 2]!];
      if (Math.abs(pastOf(made, x, y, z)) < BESIDE && distanceAt(from.shape, x, y, z) > -UNDER) rim.push(x, y, z, ...slopeAt(from.shape, x, y, z));
    }
  }
  return { piece: { shape: parts.piece, mesh: wrap(parts.piece, crust) }, rest: { shape: parts.rest, mesh: wrap(parts.rest, crust) }, rim: Float32Array.from(rim) };
}

self.onmessage = ({ data }: MessageEvent<Job>) => {
  const made: Made = { id: data.id };
  if ("seed" in data) made.grown = grow(data);
  else made.broken = snap(data);
  const meshes = [made.grown?.mesh, made.broken?.piece.mesh, made.broken?.rest.mesh].filter(mesh => mesh !== undefined);
  self.postMessage(made, { transfer: meshes.flatMap(mesh => [mesh.corners, mesh.triangles.buffer]) });
};
