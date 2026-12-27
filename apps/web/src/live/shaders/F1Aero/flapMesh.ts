import { black, bright, carbon, graphite, lettering, rearPaint, steel, titanium, weave, wingPaint } from "./materials";
import { mix, pi, tau, type V } from "./maths";
import { type Mesher, mesher, stride } from "./mesher";
import { flapRoot, flapTip, frontHalf, frontPoint, frontRotation, rearFlapEnd, rearPoint, rearRotation, rearTurn, span } from "./wings";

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

// Seen side on in photos of the shut wing: the lever's foot on the mainplane, its top, and the link's lower end.
export const leverFoot = [0.32, 0.759] as const,
  linkEnd = [0.416, 0.808] as const;
const leverRest = [0.337, 0.955] as const;
const between = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lever = between(leverFoot, leverRest),
  link = between(leverRest, linkEnd);

/** Where the lever's top stands once the link's lower end has moved there. */
export function leverTop(horn: readonly [number, number]): [number, number] {
  const reach = between(leverFoot, horn),
    ex = (horn[0] - leverFoot[0]) / reach,
    ey = (horn[1] - leverFoot[1]) / reach;
  const along = (lever ** 2 - link ** 2 + reach ** 2) / (2 * reach),
    off = Math.sqrt(lever ** 2 - along ** 2);
  return [leverFoot[0] + along * ex - off * ey, leverFoot[1] + along * ey + off * ex];
}

// The lever's foot stays ahead of the flaps while they turn right over, so whatever its shape, the linkage has to pass through
// them from one edge to the other. Both flaps are split down the middle for it. Flexible lips close the slot, and part only
// where a bar comes through. No photo shows how McLaren does it: this is our own answer.
export const slotHalf = 0.006;
const barHalf = 0.0022,
  barOffset = 0.0024,
  barWidest = 0.0095;
const leverTip = 1.13;

/** Where the linkage parts the lips of each rear flap: a share of the chord, and how far the gap reaches either side of it. */
export function parting(opening: number) {
  const horn = rearTurn(...linkEnd, opening),
    top = leverTop(horn);
  const tip = [mix(leverFoot[0], top[0], leverTip), mix(leverFoot[1], top[1], leverTip)] as const;
  return [1, 2].map(i => {
    const steps = 24;
    const line = Array.from({ length: steps + 1 }, (_, k) => rearPoint(i, k / steps, 0, 0, opening));
    let from = Infinity,
      to = -Infinity;
    for (const [a, b] of [
      [leverFoot, tip],
      [top, horn],
    ] as const)
      for (let k = 0; k < steps; k++) {
        const [c, d] = [line[k]!, line[k + 1]!];
        const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
        const cross = rx * sy - ry * sx;
        const along = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / cross,
          share = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / cross;
        // A bar's edge gets there before its middle does.
        const reach = barWidest / Math.hypot(rx, ry),
          early = barWidest / Math.hypot(sx, sy);
        if (!(along >= -reach && along <= 1 + reach && share >= (k ? 0 : -early) && share < (k === steps - 1 ? 1 + early : 1))) continue;
        // The shallower a bar comes through, the longer the gap it needs.
        const chord = steps * Math.hypot(sx, sy);
        const half = Math.min(0.3, (1.25 * barWidest * Math.hypot(rx, ry) * Math.hypot(sx, sy)) / Math.abs(cross) / chord);
        from = Math.min(from, (k + share) / steps - half);
        to = Math.max(to, (k + share) / steps + half);
      }
    return from < to ? { at: (from + to) / 2, half: (to - from) / 2 } : { at: 0, half: 0 };
  });
}

/** Box-shaped, with rounded edges, as an angle runs round it. */
const box = (a: number) => Math.sign(a) * Math.abs(a) ** 0.35;

/** A flat metal bar beside the centreline, by its half-width at shares of the way between two pins. */
function bar({ grid }: Mesher, from: readonly number[], to: readonly number[], z: number, widths: [number, number][]) {
  const dx = to[0]! - from[0]!,
    dy = to[1]! - from[1]!,
    length = Math.hypot(dx, dy);
  grid(
    titanium,
    widths.length - 1,
    16,
    (u, v) => {
      const [t, half] = widths[Math.round(u * (widths.length - 1))]!;
      const across = (half * box(Math.sin(tau * v))) / length;
      return [from[0]! + t * dx - across * dy, from[1]! + t * dy + across * dx, z + barHalf * box(Math.cos(tau * v))];
    },
    true,
  );
}

function linkages(car: Mesher, opening: number, frontOpening: number) {
  const { grid, tube } = car;
  for (const s of [-1, 1]) {
    const joint = frontPoint(2, 0.42, 0.178, 1, s, frontOpening);
    tube(graphite, [-3.89, 0.24, 0.088 * s], joint, 0.006);
  }
  // The rear actuator: a ram out of the pod's back swings a lever, whose top pulls the flaps over by a long link.
  const horn = rearTurn(linkEnd[0], linkEnd[1], opening);
  const top = leverTop(horn);
  const elbow: V = [mix(leverFoot[0], top[0], 0.41), mix(leverFoot[1], top[1], 0.41), 0];
  tube(steel, [0.3, 0.875, 0], elbow, 0.0065, 0.005);
  bar(car, leverFoot, top, barOffset, [
    [-0.05, 0.002],
    [-0.02, 0.0075],
    [0.06, 0.008],
    [0.3, 0.0065],
    [0.41, 0.0115],
    [0.53, 0.0075],
    [0.9, 0.0085],
    [1, 0.0095],
    [1.05, 0.0075],
    [leverTip, 0.001],
  ]);
  // Its tip is forked: a second, shorter prong leans forward.
  const [ux, uy] = [(top[0] - leverFoot[0]) / lever, (top[1] - leverFoot[1]) / lever];
  bar(car, top, [top[0] + 0.014 * ux - 0.021 * uy, top[1] + 0.014 * uy + 0.021 * ux], barOffset, [
    [0, 0.0085],
    [0.55, 0.0055],
    [1, 0.0008],
  ]);
  bar(car, top, horn, -barOffset, [
    [-0.07, 0.002],
    [-0.03, 0.0085],
    [0.06, 0.008],
    [0.2, 0.0055],
    [0.82, 0.0055],
    [0.93, 0.008],
    [1.03, 0.0075],
    [1.07, 0.002],
  ]);
  // The top pin is flush, because it goes through the slot too.
  const flush = barOffset + barHalf + 0.0002;
  for (const [[x, y], half] of [
    [leverFoot, 0.0105],
    [elbow, 0.0105],
    [top, flush],
    [horn, 0.0115],
  ] as const)
    tube(graphite, [x, y, -half], [x, y, half], 0.0048);
  for (const [k, { at, half }] of parting(opening).entries())
    for (const face of [-1, 1])
      grid(black, 1, 16, (u, v) => {
        const t = Math.min(1, Math.max(0, at + u * half * Math.cos(tau * v)));
        const [x, y, z] = rearPoint(k + 1, t, half && u * (slotHalf - 0.0005) * Math.sin(tau * v), face, 0);
        return [...rearTurn(x, y + 0.0012 * face, opening), z];
      }, true);
  for (const side of [-1, 1]) {
    for (const z of [0.255, 0.5]) {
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
      rearPoint(i, (1 - Math.cos(u * pi)) * 0.5, (i ? 2 * (rearFlapEnd - 0.001) : span) * (v - 0.5), face, opening);
    for (const end of [0, 1]) grid(graphite, 36, 1, (u, v) => surface(u, end, 2 * v - 1));
    for (const side of [-1, 1])
      grid(side === 1 ? (i === 1 ? wingPaint : rearPaint) : i === 2 ? lettering : weave, 36, 40, (u, v) => surface(u, v, side));
    // Ringed dots, for the FIA's cameras to measure how far the wing bends.
    for (const z of [-0.515, -0.47, -0.055, 0.055, 0.47, 0.515])
      for (const t of i === 0 ? [0.07] : i === 1 ? [0.12] : [0.14, 0.86])
        for (const [k, tag] of [bright, black].entries())
          grid(tag, 1, 16, (u, v) => {
            const r = u * (k ? 0.0032 : 0.0075),
              p = rearPoint(i, t + (r * Math.cos(tau * v)) / 0.11, z + r * Math.sin(tau * v), 1, opening);
            return [p[0], p[1] + 0.0008 * (k + 1), p[2]];
          }, true);
  }
  // The seam where the lips of the middle slot meet.
  for (const i of [1, 2])
    for (const face of [-1, 1])
      grid(graphite, 36, 1, (u, v) => {
        const [x, y, z] = rearPoint(i, (1 - Math.cos(u * pi)) * 0.5, 0.0012 * (v - 0.5), face, 0);
        return [...rearTurn(x, y + 0.0006 * face, opening), z];
      });
  // The link pulls on a bracket over the middle flap's front edge: a cheek on either side of the slot, joined by its pin.
  const foot = rearPoint(1, 0.14, 0, 1, 0);
  for (const s of [-1, 1])
    grid(
      titanium,
      3,
      16,
      (u, v) => {
        const across = mix(0.016, 0.0075, Math.min(1, 1.2 * u)) * box(Math.sin(tau * v)) * (u === 1 ? 0.3 : 1),
          t = 1.12 * u;
        return [
          ...rearTurn(mix(foot[0], linkEnd[0], t) + 0.9 * across, mix(foot[1] - 0.002, linkEnd[1], t) + mix(0.12, 0.42, Math.min(1, u)) * across, opening),
          s * (slotHalf + 0.0024 + 0.002 * box(Math.cos(tau * v))),
        ];
      },
      true,
    );
  // Hooks over the same edge rest on the mainplane, and hold the slot open while the wing is shut.
  for (const z of [-0.5, -0.28, -0.06, 0.06, 0.28, 0.5]) {
    const [root, edge, seat] = [rearPoint(1, 0.24, z, 1, 0), rearPoint(1, 0, z, 0, 0), rearPoint(0, 0.95, z, 1, 0)];
    const bend = [
      [root[0], root[1] - 0.002],
      [root[0] - 0.012, root[1] + 0.022],
      [edge[0] - 0.018, edge[1] + 0.026],
      [seat[0] - 0.004, seat[1] + 0.001],
    ] as const;
    const at = (u: number, k: 0 | 1) =>
      (1 - u) ** 3 * bend[0][k] + 3 * u * (1 - u) ** 2 * bend[1][k] + 3 * u * u * (1 - u) * bend[2][k] + u ** 3 * bend[3][k];
    grid(
      black,
      10,
      10,
      (u, v) => {
        const e = 0.01,
          dx = at(u + e, 0) - at(u - e, 0),
          dy = at(u + e, 1) - at(u - e, 1),
          n = (0.0034 * Math.sin(tau * v)) / Math.hypot(dx, dy);
        return [...rearTurn(at(u, 0) - n * dy, at(u, 1) + n * dx, opening), z + 0.0045 * Math.cos(tau * v)];
      },
      true,
    );
  }
  // Two tabs stand on the top flap's trailing edge, new in São Paulo.
  for (const s of [-1, 1]) {
    const tab = (v: number, z: number, r = 1): V => {
      const up = 0.0165 * r * box(Math.sin(tau * v));
      return [...rearTurn(0.608 + 0.2 * up + 0.008 * r * box(Math.cos(tau * v)), 0.889 + up, opening), s * z];
    };
    grid(graphite, 1, 24, (u, v) => tab(v, mix(0.012, 0.078, u)), true);
    for (const z of [0.012, 0.078]) grid(graphite, 1, 24, (u, v) => tab(v, z, u), true);
  }
  const links = vertices.length;
  linkages(car, opening, frontOpening);
  return { rearStart, links };
}
