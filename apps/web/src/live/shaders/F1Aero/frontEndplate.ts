import { clamp, smooth } from "./maths";

type Point = [number, number, number];
const start = -4.298;
const endplateExit = -3.692;
const chord = endplateExit - start;
export const footSkin = .0036;
const root = (u: number) => .704 + .021 * u ** 3;
const base = (u: number) => .04 - .008 * u + .004 * (1 - smooth(u * 9));
const crown = (u: number) => .157 + .160 * smooth((u + .095) / .79) + .008 * Math.sin(Math.PI * u)
  - .031 * smooth((u - .93) / .07);

/** The endplate's top edge above the reference plane. */
export const endplateCrown = (x: number) => crown(clamp((x - start) / chord));

// The upper wall rolls inboard, then opens out again at the trailing edge.
// Use the same transverse section for the flap ends and the diveplane root.
function width(u: number, v: number) {
  const twist = smooth(u / .68);
  const neck = .008 + .038 * twist - .023 * smooth((u - .72) / .28);
  return root(u) - neck * smooth((v - .27) / .66) + .008 * smooth((v - .87) / .13);
}
export function tipWidth(x: number, y: number) {
  const u = clamp((x - start) / chord);
  return width(u, (y - base(u)) / (crown(u) - base(u)));
}
const lowerExtension = (u: number) => .046 * smooth((u - .88) / .12);
export function endplateWall(u: number, v: number, side: number): Point {
  const tail = lowerExtension(u) * (1 - smooth(v / .36)) - .026 * smooth((u - .88) / .12) * smooth(v / .4) * (1 - smooth((v - .57) / .35));
  const x = start + chord * u + tail;
  const y = base(u) + (crown(u) - base(u)) * v;
  return [x, y, side * tipWidth(x, y)];
}

// The ground-side channel sweeps outboard and flattens into the exit.
// Its shoulder rolls down at the free edge instead of ending on the crest.
const tunnelCrest = (u: number) => .63 + .20 * smooth((u - .42) / .58);
export function footplate(u: number, v: number, side: number): Point {
  const aft = smooth((u - .42) / .58);
  const shoulder = tunnelCrest(u);
  const a = (v - shoulder) / (.34 - .13 * aft);
  const arch = Math.max(0, 1 - a * a) ** 1.45;
  const sweep = .029 * v ** 2 * (1 - u) + lowerExtension(u) - .026 * u * v ** 2;
  const span = .162 + .005 * Math.sin(Math.PI * u) - .023 * aft;
  return [start + chord * u + sweep,
    base(u) + (.047 - .036 * aft) * arch - .009 * v ** 3 + .009 * Math.sin(Math.PI * u) * v,
    side * (root(u) + v * span)];
}

// Span stations of the outboard blade. The swept leading edge shortens
// the chord towards the free tip. Its incidence and camber wash out there.
export const diveTip = .868;
const bladeHeight = (v: number) => .244 - .012 * v - .004 * v ** 2;
export function diveSection(v: number) {
  const cap = 1 - Math.sqrt(Math.max(0, 1 - clamp((v - .92) / .08) ** 2));
  const x = -4.066 + .126 * v ** 1.34 + .015 * cap;
  const end = -3.733 - .016 * v - .013 * cap;
  const angle = -2.2 + 1.25 * v;
  return { x, y: bladeHeight(v), c: (end - x) / Math.cos(angle * Math.PI / 180),
    angle, thickness: .056 - .012 * v, camber: -.022 + .012 * v };
}
export function diveSpan(x: number, y: number, v: number) {
  const z = tipWidth(x, y);
  return z + (diveTip - z) * v;
}

// Integrate each transverse opening once. During a ride-height sweep
// the road changes the area by the section width times the height change.
const channel = Array.from({ length: 61 }, (_, i) => {
  const u = i / 60;
  const [x, h, z] = footplate(u, tunnelCrest(u), 1);
  const width = footplate(u, 1, 1)[2] - root(u);
  let depth = 0;
  for (let j = 0; j < 16; j++) depth += footplate(u, (j + .5) / 16, 1)[1] / 16;
  return { x, h, z, width, depth: depth - footSkin };
});

type Section = {
  v: number;
  profile: ReturnType<typeof diveSection>;
  field: (x: number, y: number) => { u: number; w: number; cp: number };
};
type Flow = {
  begin: () => number;
  sample: (x: number, y: number, z: number, cp: number, travel: number, fade: number) => void;
  end: (index: number, mirror: boolean) => void;
};

// Advect particles on both sides of the blade in its twisted local section.
export function* endplateFlow(flow: Flow, sections: Section[], floor: number, axle: number, radius: number, hub: number, outside: number) {
  // The tyre blocks the passage behind the plate. Turn the outer branch
  // around the shoulder, matching its cylinder pressure field downstream.
  function strip(points: Point[], cp: number[], span?: number) {
    const base = flow.begin();
    let travel = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!, x = p[0], h = p[1], z = p[2];
      const lead = axle - Math.sqrt(Math.max(0, radius ** 2 - (h - hub) ** 2));
      const turnStart = span === undefined ? endplateExit : lead - radius;
      const turn = smooth((x - turnStart) / (lead - turnStart));
      const dz = radius + .02 + .38 * (z - .69);
      const dx = x - axle;
      const r2 = dx * dx + dz * dz;
      const ratio = radius * radius / r2;
      const wheelCp = ratio * (2 * (dx * dx - dz * dz) / r2 - ratio);
      p[2] += turn * (outside + dz - radius + .056 * ratio - z);
      // Maintain clearance below the blade as outwash carries a stream
      // into a section with less camber and a lower leading edge.
      if (span !== undefined && turn > 0) {
        const rootZ = tipWidth(x, h - floor);
        const local = clamp((p[2] - rootZ) / (diveTip - rootZ));
        p[1] += bladeHeight(local) - bladeHeight(span);
      }
      const pressure = cp[i]! * (1 - turn) + turn * wheelCp;
      const prev = points[i - 1];
      if (prev) travel += Math.hypot(x - prev[0], p[1] - prev[1], p[2] - prev[2]) / Math.sqrt(Math.max(.12, 1 - pressure));
      flow.sample(x, p[1], p[2], pressure, travel, smooth(i / 10) * smooth((points.length - 1 - i) / 14));
    }
    flow.end(base, true);
  }
  for (const { v, profile, field } of sections) {
    const { x: x0, y: y0, c, angle, camber } = profile;
    const run = c * Math.cos(angle * Math.PI / 180);
    const slope = (x: number, y: number) => {
      const a = field(x, y);
      return a.w / Math.max(.35, a.u);
    };
    const step = (x: number, y: number, dx: number) => y + dx * slope(x + dx * .5, y + dx * .5 * slope(x, y));
    for (const face of [-1, 1]) for (const offset of [.021, .047]) {
      yield;
      const points: Point[] = [], cp: number[] = [];
      // Integrate out from the thick part of the section in both directions.
      const seed = x0 + .32 * run;
      const ySeed = y0 + .32 * c * Math.sin(angle * Math.PI / 180) - 4 * camber * c * .32 * .68 + face * offset;
      for (const dir of [-1, 1]) {
        let y = ySeed;
        for (let j = 0; j <= 88; j++) {
          const x = seed + dir * j * .012;
          if (x < start - .29 || x > axle + .27) break;
          if (j) y = step(x - dir * .012, y, dir * .012);
          if (!j && dir === 1) continue;
          points.push([x, y + floor, diveSpan(x, y, v)]);
          cp.push(field(x, y).cp);
        }
        if (dir < 0) { points.reverse(); cp.reverse(); }
      }
      strip(points, cp, v);
    }
  }

  // Quasi-one-dimensional continuity along the foot. The open side
  // limits this estimate to the attached stream ahead of the tyre.
  const inlet = channel[0]!;
  const flux = inlet.width * (inlet.depth + floor);
  for (const fraction of [.27, .53, .79]) {
    yield;
    const points: Point[] = [], cp: number[] = [];
    for (let i = -24; i <= channel.length + 80; i++) {
      const k = Math.max(0, Math.min(i, channel.length - 1));
      const { x, h, z, width, depth } = channel[k]!;
      const gap = floor + h - footSkin;
      const speed = flux / (width * (depth + floor));
      const d = (i - k) * .012;
      if (x + d > axle + .27) break;
      points.push([x + d, gap * fraction, z + (fraction - .53) * .047]);
      cp.push(1 - speed * speed);
    }
    strip(points, cp);
  }
}
