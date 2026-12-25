import { alloy, carbon, graphite, lettering, titanium, weave } from "./materials";
import { mix, pi, type V } from "./maths";
import { type Mesher, mesher, stride } from "./mesher";
import { flapRoot, flapTip, frontHalf, frontPoint, frontRotation, rearPoint, rearRotation, span } from "./wings";

// A fixed-axis rotation is affine in sin(theta) and cos(theta). Three
// poses span that basis for the blades. The stays change length and
// orientation independently, so rebuild them from their actual pins.
export function wingBuffer() {
  function pose(opening: number) {
    const part = mesher();
    const { rearStart, links } = flaps(part, opening, opening);
    return { rearStart, links, vertices: new Float32Array(part.vertices), indices: new Uint32Array(part.indices) };
  }
  const low = pose(0),
    mid = pose(50),
    high = pose(100);
  const vertices = low.vertices.slice();
  const stays = mesher();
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
      if (previousFront !== front) rotate(0, low.rearStart, front, frontRotation(50));
      if (previousRear !== rear) rotate(low.rearStart, low.links, rear, rearRotation(50));
      stays.vertices.length = stays.indices.length = 0;
      linkages(stays, rear, front);
      vertices.set(stays.vertices, low.links);
      previousFront = front;
      previousRear = rear;
    },
  };
}

function frontPlanes({ grid }: Mesher, s: number, start: number, end: number, element: number, angle = 0) {
  const section = (u: number, v: number, face: number) =>
    frontPoint(element, (1 - Math.cos(pi * u)) / 2, mix(start, end, v), face, s, angle);
  for (const face of [-1, 1])
    grid(weave, 32, Math.ceil((end - start) * 64), (u, v) => section(u, v, face));
  for (const v of [0, 1]) grid(carbon, 32, 1, (u, t) => section(u, v, 2 * t - 1));
}

/** The front wing without its moving flap. The fixed centre and tips carry the flap's pivots. */
export function fixedFrontPlanes(car: Mesher, s: number) {
  frontPlanes(car, s, 0, 1, 0);
  frontPlanes(car, s, 0, 1, 1);
  frontPlanes(car, s, 0, flapRoot, 2);
  frontPlanes(car, s, flapTip, 1, 2);
}

function linkages(car: Mesher, opening: number, frontOpening: number) {
  const { tube } = car;
  for (const s of [-1, 1]) {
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

export function flaps(car: Mesher, opening: number, frontOpening: number) {
  const { ellipsoid, vertices, grid } = car;
  for (const s of [-1, 1]) {
    const clearance = 0.0015 / frontHalf;
    frontPlanes(car, s, flapRoot + clearance, flapTip - clearance, 2, frontOpening);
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
  linkages(car, opening, frontOpening);
  return { rearStart, links };
}
