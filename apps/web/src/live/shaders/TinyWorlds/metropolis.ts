import { avenue, crossings, curb } from "./avenue";
import { dice, rod, stroke, turn, turned } from "./craft";
import { amber, cyan, dome, glassy, glazed, halo, iron, type Lot, mast, oval, pink, pylon, red, round, rounded, screen, shaft, type Site, soot, stand, tenement, tower, vault, violet, walls, warm, zinc } from "./highrise";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";
import { freighter, tug } from "./vessels";

const { concrete, street, steel, plating, paving, lamp, flats, offices, water } = materials;

/** Half the width of the square of city cut out, in units of two metres. */
export const EDGE = 150;
/** How far the ground is cut away below the street. */
const ROOTS = -17;
/** The harbour's surface, below the quay. */
const TIDE = -2.4;
/** The harbour's two dry sides. */
export const SHORE = { x: -34.5, z: 17 } as const;
const every = (from: number, step: number, to: number) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);
/** Where the quay's hedges and the benches in front of them have their middles, and how far each reaches from there. */
export const beds = { x: every(SHORE.x + 10.5, 9, EDGE - 3), hedge: { half: 2.1, z: [SHORE.z - 2.5, SHORE.z - 1.7] }, bench: { half: 0.9, z: [SHORE.z - 3.1, SHORE.z - 2.85] } } as const;
/** Lamp posts along the gutters of the wider streets, leaving out the junctions. */
export const streetlamps: readonly (readonly [x: number, z: number])[] = (() => {
  const { x: xs, z: zs, half } = crossings, beside = half - 0.1, clear = half + 0.5;
  return [
    ...xs.flatMap(at => every(-EDGE + 5, 10, at > SHORE.x ? avenue.near : EDGE).flatMap(z => [-1, 1].map(s => [at + s * beside, z + s * 2.5] as const)))
      .filter(([x, z]) => zs.every(row => Math.abs(z - row) > clear) && (z < avenue.near - 0.5 || (z > avenue.far + 0.5 && x < SHORE.x))),
    ...zs.flatMap(at => every(-EDGE + 4, 10, EDGE).flatMap(x => [-1, 1].map(s => [x + s * 2.5, at + s * beside] as const))).filter(([x]) => xs.every(column => Math.abs(x - column) > clear)),
  ];
})();
/** Lamp posts down both sides of the avenue, past the finer set's own. */
export const posts = { x: every(-EDGE + 4, 9, EDGE).filter(x => Math.abs(x) > 13), z: [avenue.near - 0.3, avenue.far + 0.3] } as const;

const site = (x0: number, x1: number, z0: number, z1: number, top: number, office = false): Site => ({ x0, x1, z0, z1, top, office, seed: Math.round(x0 * 31 + z0 * 17 + top * 7) });

/** Ordinary towers, two metres to the unit: heights run from a six-storey walk-up to 340 m. */
const sites: readonly Site[] = [
  site(-25.5, -12.6, -17, -0.8, 34), site(12.6, 25.5, -17, -0.8, 25), site(-25.5, -9, -40, -19, 78, true), site(-7.5, 8.5, -40, -13, 50), site(10.5, 25.5, -40, -19, 66, true),
  site(-70, -54, -40, -20.5, 92, true), site(-52, -35, -40, -22.5, 68), site(-70, -55, -18, -0.8, 38), site(-53, -35, -20, -0.8, 46),
  site(-25.5, -3, -90, -72, 128, true), site(0, 25, -90, -70, 98), site(-25.5, -6, -69, -50, 84), site(-3, 25, -67, -50, 106, true),
  site(35, 54, -40, -20.5, 86, true), site(56.5, 75, -40, -20.5, 58), site(35, 50, -18, -0.8, 29), site(52.5, 75, -18, -0.8, 42),
  site(85, 104, -40, -20, 64), site(106.5, 126, -40, -20, 92, true), site(128.5, 149, -40, -20, 52), site(85, 101, -18, -0.8, 24), site(103.5, 124, -18, -0.8, 35), site(126.5, 149, -18, -0.8, 27),
  site(120, 149, -90, -71, 76), site(120, 149, -68.5, -50, 60, true),
  site(-70, -54, -148, -100, 152, true), site(-51, -35, -148, -124, 112), site(-51, -35, -121, -100, 96),
  site(-25.5, -7, -148, -100, 172, true), site(-4.5, 9, -148, -126, 134), site(-4.5, 9, -123, -100, 108, true), site(11.5, 25.5, -148, -100, 146),
  site(35, 53, -148, -101, 166), site(55.5, 75, -148, -122, 120, true), site(55.5, 75, -119, -100, 94),
  site(-148, -128, -90, -71, 88), site(-125.5, -104, -90, -71, 114, true), site(-148, -116, -68.5, -50, 70), site(-113, -80, -68.5, -50, 96), site(-101.5, -80, -90, -71, 74),
  site(-148, -128, -40, -21, 58), site(-125.5, -104, -40, -21, 74, true), site(-101.5, -80, -40, -21, 62), site(-148, -120, -18, -0.8, 34), site(-117.5, -98, -18, -0.8, 44), site(-95.5, -80, -18, -0.8, 30),
];

/** The walled city: narrow blocks built against one another, each to whatever height it could stand. */
const warren: readonly Site[] = (() => {
  const random = dice(1987), lots: Site[] = [];
  const fill = (x0: number, x1: number, z0: number, z1: number, columns: number, rows: number, low: number, high: number) => {
    const w = (x1 - x0) / columns, d = (z1 - z0) / rows;
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++) {
        const inset = () => random() * 0.7;
        lots.push(site(x0 + i * w + inset(), x0 + (i + 1) * w - inset(), z0 + j * d + inset(), z0 + (j + 1) * d - inset(), Math.round(low + (high - low) * random() ** 1.3)));
      }
  };
  fill(-148, -80, 11, 62, 8, 6, 20, 46);
  fill(-70, -36, 11, 62, 4, 6, 12, 32);
  return lots;
})();

/** Where the suspension bridge runs, and how high its deck is over the quay. */
export const bridge = { z: 108, deck: 17, from: -34.5, towers: [8, 104] as const };
/** Masts of screens along the quay. */
export const pylons = [[24, 12.2, 30], [62, 12.2, 38], [104, 12.2, 31], [-24, 12.2, 25]] as const;
const spire = { x: -52, z: -70 };
const drums = [{ x: 98, z: -126, r: 11.5, top: 196 }, { x: 131, z: -116, r: 11.5, top: 166 }] as const;
const stacks = [[-132, 128, 74], [-120, 128, 74], [-108, 128, 74]] as const;
const coolers = [[-88, 138], [-60, 138]] as const;
/** Where the container ship lies at anchor. */
export const berth = { x: 66, z: 62, heading: 1.16 } as const;
/** A box round a part of the ship, from its place along and across the deck. */
const aboard = (across: number, along: number, reach: number, base: number, top: number): Lot => {
  const s = Math.sin(berth.heading), c = Math.cos(berth.heading), x = berth.x + across * c + along * s, z = berth.z - across * s + along * c;
  return { x0: x - reach, x1: x + reach, z0: z - reach, z1: z + reach, base, top };
};
const landmarks: readonly Lot[] = [
  { x0: spire.x - 18, x1: spire.x + 18, z0: spire.z - 20, z1: spire.z + 20, top: 30 },
  { x0: spire.x - 13.5, x1: spire.x + 13.5, z0: spire.z - 14.5, z1: spire.z + 14.5, top: 152 },
  { x0: spire.x - 9.5, x1: spire.x + 9.5, z0: spire.z - 9.5, z1: spire.z + 9.5, top: 296 },
  ...Array.from({ length: 8 }, (_, i): Lot => ({ x0: -114 - 33 + i * 3.1, x1: -114 + 33 - i * 3.1, z0: -124 - 23 + i * 2.1, z1: -124 + 23 - i * 2.1, top: 16 * (i + 1) })),
  ...drums.map(({ x, z, r, top }): Lot => ({ x0: x - r - 1, x1: x + r + 1, z0: z - r - 1, z1: z + r + 1, top })),
  // The slab with a hole through it is four boxes, so there is a way through.
  { x0: 37, x1: 73, z0: -76, z1: -61, top: 62 }, { x0: 37, x1: 47, z0: -76, z1: -61, top: 138 }, { x0: 63, x1: 73, z0: -76, z1: -61, top: 138 },
  // Its opening has round corners.
  ...[47, 60].flatMap(x => [62, 87].map((y): Lot => ({ x0: x, x1: x + 3, z0: -76, z1: -61, base: y, top: y + 3 }))),
  { x0: 37, x1: 73, z0: -76, z1: -61, base: 90, top: 141 },
  { x0: 86, x1: 117, z0: -88, z1: -52, top: 122 },
  { x0: -146, x1: -94, z0: 84, z1: 116, top: 22 },
  ...coolers.map(([x, z]): Lot => ({ x0: x - 10.5, x1: x + 10.5, z0: z - 10.5, z1: z + 10.5, top: 41 })),
  { x0: -11.2, x1: -0.3, z0: -9.8, z1: 0.5, top: 14.6 }, { x0: 2.2, x1: 10.4, z0: -9.8, z1: 0.7, top: 9.7 },
  // The ship lies across the grid, so short boxes step along it.
  ...Array.from({ length: 11 }, (_, i): Lot => {
    const along = -25 + i * 5, x = berth.x + along * Math.sin(berth.heading), z = berth.z + along * Math.cos(berth.heading);
    return { x0: x - 5, x1: x + 5, z0: z - 5.5, z1: z + 5.5, top: along < -18 ? 14 : 10 };
  }),
  // Her cranes and their jibs, the ends of the bridge, the radar, the funnel and the foremast.
  ...[[10.1, -1], [-3.9, 1]].flatMap(([z, way]) => [aboard(0, z!, 1.4, 0, 14.2), ...[2, 4.5, 7, 9.5].map(k => aboard(0, z! + way! * (k + 1), 1.4, 12.2 + k * 0.45, 14 + k * 0.45))]),
  aboard(-6.4, -21.2, 1.6, 10.8, 13.4), aboard(6.4, -21.2, 1.6, 10.8, 13.4), aboard(0, -21.3, 1.5, 0, 18.8), aboard(0, -27, 1.8, 0, 15.8), aboard(0, 27.6, 0.6, 0, 12.2),
  ...stacks.map(([x, z, top]): Lot => ({ x0: x - 4, x1: x + 4, z0: z - 4, z1: z + 4, top })),
  ...pylons.map(([x, z, top]): Lot => ({ x0: x - 3.6, x1: x + 3.6, z0: z - 3.6, z1: z + 3.6, top: top + 7 })),
];
/** Through these points, with each corner eased into a curve that starts `radius` short of it. */
export function bend(points: readonly XYZ[], radius: number): XYZ[] {
  const path: XYZ[] = [points[0]!];
  for (let i = 1; i + 1 < points.length; i++) {
    const b = points[i]!;
    const toward = (to: XYZ): XYZ => {
      const k = Math.min(0.5, radius / Math.hypot(to[0] - b[0], to[1] - b[1], to[2] - b[2]));
      return [b[0] + (to[0] - b[0]) * k, b[1] + (to[1] - b[1]) * k, b[2] + (to[2] - b[2]) * k];
    };
    const [p, q] = [toward(points[i - 1]!), toward(points[i + 1]!)];
    for (let j = 0; j <= 12; j++) {
      const t = j / 12, u = 1 - t;
      path.push([0, 1, 2].map(k => u * u * p[k]! + 2 * u * t * b[k]! + t * t * q[k]!) as XYZ);
    }
  }
  return [...path, points.at(-1)!];
}
/** Where the road off the bridge goes: round over the docks, then north between the towers. `side` is how far right of its middle. */
export const expressway = (side = 0): XYZ[] =>
  bend([[bridge.from, bridge.deck, bridge.z - side], [-75 + side, bridge.deck, bridge.z - side], [-75 + side, bridge.deck, -EDGE]], 34);
const viaduct = expressway();

const solids: readonly Lot[] = [...sites, ...warren, ...landmarks];
/** Every box a craft can meet, for a map of them. */
export const blueprint = solids;

/** Whether a point is in a building or the bridge, or within `margin` of one. */
export function occupied(x: number, y: number, z: number, margin: number) {
  const { z: at, deck, from, towers } = bridge;
  if (x > from && Math.abs(z - at) < 5 + margin && y > deck - 1.2 - margin && y < deck + 1 + margin) return true;
  if (towers.some(tower => Math.abs(x - tower) < 2 + margin && Math.abs(z - at) < 7 + margin && y < 63 + margin)) return true;
  if (Math.abs(y - deck) < 1.6 + margin && viaduct.some(([bx, , bz], i) => {
    const [ax, , az] = viaduct[Math.max(0, i - 1)]!, dx = bx - ax, dz = bz - az, run = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / run));
    return Math.hypot(x - ax - dx * t, z - az - dz * t) < 3.6 + margin;
  })) return true;
  return solids.some(({ x0, x1, z0, z1, top, base = -1e3 }) => x > x0 - margin && x < x1 + margin && z > z0 - margin && z < z1 + margin && y < top + margin && y > base - margin);
}

/** Red lamps on the tallest roofs, blinking so that nobody flies into them. */
export const beacons: readonly XYZ[] = [
  [spire.x, 296.4, spire.z], [spire.x - 6, 262, spire.z], [spire.x + 6, 250, spire.z],
  ...drums.map(({ x, z, top }): XYZ => [x, top + 9, z]),
  ...stacks.map(([x, z, top]): XYZ => [x, top + 0.8, z]),
  ...pylons.map(([x, z, top]): XYZ => [x, top + 7.3, z]),
  ...sites.filter(({ top }) => top > 90).map((lot): XYZ => [mast(lot)[0], lot.top + mast(lot)[2] + 0.4, mast(lot)[1]]),
];

/** 584 m from the street to the lamp on its spire. */
function megatower(m: Mesh) {
  const { x, z } = spire, dark = 0x2e3a40, rib = 0x4d565a;
  // It stands on a flare like a tree's, and every level above is a little slimmer than the last.
  const half = (y: number) => 6.3 + 11.4 * Math.exp(-y / 58), plan = (y: number, by = 0) => rounded(x, z, half(y) + by, half(y) * 1.08 + by, half(y) * 0.42, 4);
  m.material = flats;
  shaft(m, walls[2], [[0, rounded(x, z, 18, 20, 7, 5)], [9, rounded(x, z, 18, 20, 7, 5)], [13, rounded(x, z, 16.4, 18, 6.4, 5)]]);
  m.material = offices;
  shaft(m, glazed(dark, 2), Array.from({ length: 17 }, (_, i) => {
    const y = 12 + 202 * (i / 16) ** 1.25;
    return [y, plan(y)] as const;
  }));
  m.material = lamp;
  m.intensity = 0.5;
  halo(m, amber, plan(13.2, 0.5), 13.2);
  for (const y of [84, 148, 196]) halo(m, y === 148 ? pink : cyan, plan(y, 0.7), y);
  m.intensity = 1;
  // Four legs sweep up against the shaft and let go of it at different heights.
  for (const [sx, sz, h] of [[-1, 1, 152], [1, 1, 138], [1, -1, 158], [-1, -1, 128]] as const) {
    const leg = (y: number, size: number) => {
      const r = half(y) * 0.86 + 1.1 + 2.4 * Math.exp(-y / 24);
      return oval(x + sx * r, z + sz * r * 1.08, size, size * 1.15, 10);
    };
    m.material = concrete;
    shaft(m, 0x6c7274, [...Array.from({ length: 9 }, (_, i) => {
      const y = 10 + (h - 10) * (i / 8) ** 1.4;
      return [y, leg(y, 2.9 - (1.5 * (y - 10)) / (h - 10))] as const;
    }), [h + 9, leg(h + 9, 0.25)]]);
    m.material = lamp;
    m.intensity = 0.55;
    const light = (y: number): XYZ => {
      const r = half(y) * 0.86 + 1.1 + 2.4 * Math.exp(-y / 24), out = 2.9 - (1.5 * (y - 10)) / (h - 10);
      return [x + sx * r, y, z + sz * r * 1.08 + out * 1.15 + 0.1];
    };
    stroke(m, [40, 53, 66, 79, 92].map(light), 0.2, cyan, 4);
    m.intensity = 1;
  }
  m.material = plating;
  for (let y = 46; y < 210; y += 17) shaft(m, rib, [[y, plan(y, 0.55)], [y + 1.5, plan(y, 0.55)]], true);
  // The crown splits into two blades with a lit slot between them.
  m.material = offices;
  shaft(m, dark, [[214, rounded(x - 3.6, z, 2.7, 6, 2)], [258, rounded(x - 2.7, z, 1.1, 2.6, 0.9)]]);
  shaft(m, dark, [[214, rounded(x + 3.6, z, 2.7, 6, 2)], [246, rounded(x + 2.8, z, 1.2, 2.9, 0.9)]]);
  m.material = lamp;
  m.intensity = 0.36;
  stand(m, x - 1.1, x + 1.1, z - 3.6, z + 3.6, 214, 238, 0xffd9a8);
  m.intensity = 1;
  m.material = plating;
  for (const y of [222, 230, 238]) stand(m, x - 2.4, x + 2.4, z - 1.2, z + 1.2, y, y + 1, rib);
  rod(m, [x, 236, z], [x, 272, z], 0.95, rib, 0.5, 8);
  rod(m, [x, 272, z], [x, 296, z], 0.32, iron, 0.08, 6);
  for (const y of [262, 268, 274]) for (const a of [0, 1]) rod(m, [x - (a ? 2 : 0), y, z - (a ? 0 : 2)], [x + (a ? 2 : 0), y, z + (a ? 0 : 2)], 0.09, zinc, 0.09, 4);
  screen(m, plan(98), [x, z, 0, 1], 11.2, 98.5, 35, 2);
}

/** A city in one building: eight oval terraces, each planted and lit along its lip, under a dome. */
function arcology(m: Mesh) {
  const x = -114, z = -124;
  for (let i = 0; i < 8; i++) {
    const y = i * 16, plan = (by: number) => oval(x, z, 33 - i * 3.1 + by, 23 - i * 2.1 + by, 40, 2.5);
    m.material = offices;
    shaft(m, glazed(glassy[i % 2]!, i % 2 ? 1 : 3), [[y, plan(-0.4)], [y + 7, plan(-0.9)], [y + 14, plan(-2.1)]]);
    m.material = concrete;
    shaft(m, 0x757a79, [[y + 13.6, plan(-2.4)], [y + 15, plan(-0.1)], [y + 16, plan(-0.1)]], true);
    m.material = lamp;
    m.intensity = 0.34;
    halo(m, i % 3 === 1 ? 0x9dffcf : warm, plan(0), y + 15.1);
    m.intensity = 1;
  }
  m.material = lamp;
  m.intensity = 0.3;
  for (let i = 0; i < 8; i++) {
    const d = 23 - i * 2.1, y = i * 16;
    for (const [low, high, front, back] of [[0, 7, 0.15, 0.65], [7, 13.5, 0.65, 1.8]] as const) m.face(0xffc98c, [x - 1.6, y + low, z + d - front], [x + 1.6, y + low, z + d - front], [x + 1.6, y + high, z + d - back], [x - 1.6, y + high, z + d - back]);
  }
  m.intensity = 1;
  m.material = offices;
  turned(m, [x, 128, z], dome(7.6, 8.5), glassy[0], 24);
  m.material = plating;
  for (const s of [-1, 1]) rod(m, [x + s * 4, 128, z], [x + s * 4, 150, z], 0.5, iron, 0.12, 6);
}

/** Two drums joined by bridges, with a disc of a restaurant on the taller one. */
function cylinders(m: Mesh) {
  for (const [i, { x, z, r, top }] of drums.entries()) {
    m.material = offices;
    shaft(m, glazed(glassy[i + 1]!, i ? 4 : 2), [[0, round(x, z, r)], [top, round(x, z, r)]]);
    m.material = plating;
    for (let y = 12; y < top; y += 23) shaft(m, 0x596064, [[y, round(x, z, r + 0.7)], [y + 1.6, round(x, z, r + 0.7)]]);
    m.material = lamp;
    m.intensity = 0.5;
    for (const y of i ? [58, 127] : [81, 173]) halo(m, i ? violet : cyan, round(x, z, r + 0.74), y);
    m.intensity = 1;
    m.material = concrete;
    shaft(m, walls[2], [[top, round(x, z, r - 0.9)], [top + 1.4, round(x, z, r - 0.9)]]);
    m.material = offices;
    turned(m, [x, top + 1.4, z], dome(r * 0.78, 5.6), glassy[1], 24);
    m.material = plating;
    rod(m, [x, top + 4, z], [x, top + 8.6, z], 0.3, iron, 0.1, 6);
  }
  const [a, b] = drums;
  m.material = offices;
  shaft(m, 0x46545a, ([[-10, 11.6], [-7.6, 14], [-6, 16.4], [-5, 17], [-3.4, 16.6], [-1.8, 13.6], [-0.5, 10]] as const).map(([y, r]) => [a.top + y, round(a.x, a.z, r)] as const));
  m.material = lamp;
  m.intensity = 0.55;
  halo(m, amber, round(a.x, a.z, 17.1), a.top - 5.2);
  m.intensity = 1;
  const yaw = Math.atan2(b.x - a.x, b.z - a.z);
  m.place(a.x, a.z, yaw);
  const gap = Math.hypot(b.x - a.x, b.z - a.z);
  for (const y of [70, 122]) {
    m.material = offices;
    rod(m, [0, y + 1.6, a.r - 1], [0, y + 1.6, gap - b.r + 1], 2, 0x46545a, 2, 9);
    m.material = plating;
    for (const t of [0.25, 0.5, 0.75]) rod(m, [0, y + 1.6, a.r + (gap - a.r - b.r) * t - 0.3], [0, y + 1.6, a.r + (gap - a.r - b.r) * t + 0.3], 2.3, 0x596064, 2.3, 12);
  }
  m.place(0, 0);
}

/** A slab of flats, round at both ends and arched on top, with a hole through it for the dragon and a hoarding the size of a football pitch. */
function gate(m: Mesh) {
  const x = 55, z = -69, half = 18, hole = { x: 8, y: 14, at: 76, r: 6 }, color = glazed(walls[1], 4);
  const deep = (u: number) => 1.6 + 5.4 * Math.max(0, 1 - Math.abs((u - x) / half) ** 5) ** 0.5;
  const roof = (u: number) => 131 + 8 * Math.cos(((u - x) / half) * 1.35);
  const gape = (u: number) => {
    const over = Math.max(0, Math.abs(u - x) - (hole.x - hole.r));
    return hole.y - hole.r + Math.sqrt(Math.max(0, hole.r ** 2 - over ** 2));
  };
  const ends = Array.from({ length: 7 }, (_, i) => half - (half - hole.x) * (i / 6) ** 1.6), middle = Array.from({ length: 9 }, (_, i) => hole.x * Math.cos((Math.PI * (i + 1)) / 10));
  const across = [...ends.map(u => x - u), ...middle.map(u => x - u), ...ends.toReversed().map(u => x + u)];
  const wall = (u: number, v: number, low: (at: number) => number, high: (at: number) => number) => {
    m.face(color, [u, low(u), z + deep(u)], [v, low(v), z + deep(v)], [v, high(v), z + deep(v)], [u, high(u), z + deep(u)]);
    m.face(color, [v, low(v), z - deep(v)], [u, low(u), z - deep(u)], [u, high(u), z - deep(u)], [v, high(v), z - deep(v)]);
  };
  for (let i = 1; i < across.length; i++) {
    const [u, v] = [across[i - 1]!, across[i]!], inside = Math.abs((u + v) / 2 - x) < hole.x;
    m.material = flats;
    if (!inside) wall(u, v, () => 0, roof);
    else {
      const sill = (at: number) => hole.at - gape(at), lintel = (at: number) => hole.at + gape(at);
      wall(u, v, () => 0, sill);
      wall(u, v, lintel, roof);
      m.material = concrete;
      m.face(walls[3], [u, sill(u), z + deep(u)], [v, sill(v), z + deep(v)], [v, sill(v), z - deep(v)], [u, sill(u), z - deep(u)]);
      m.face(walls[3], [u, lintel(u), z - deep(u)], [v, lintel(v), z - deep(v)], [v, lintel(v), z + deep(v)], [u, lintel(u), z + deep(u)]);
      m.material = lamp;
      m.intensity = 0.5;
      for (const edge of [sill, lintel]) rod(m, [u, edge(u), z + deep(u) + 0.1], [v, edge(v), z + deep(v) + 0.1], 0.3, pink, 0.3, 4);
      m.intensity = 1;
    }
    m.material = concrete;
    m.face(walls[3], [u, roof(u), z + deep(u)], [v, roof(v), z + deep(v)], [v, roof(v), z - deep(v)], [u, roof(u), z - deep(u)]);
  }
  for (const s of [-1, 1]) {
    const u = x + s * half, v = x + s * hole.x, side = hole.y - hole.r, d = deep(u), e = deep(v);
    m.material = flats;
    m.face(color, [u, 0, z + s * d], [u, 0, z - s * d], [u, roof(u), z - s * d], [u, roof(u), z + s * d]);
    m.material = concrete;
    m.face(walls[3], [v, hole.at - side, z - s * e], [v, hole.at - side, z + s * e], [v, hole.at + side, z + s * e], [v, hole.at + side, z - s * e]);
    m.material = lamp;
    m.intensity = 0.5;
    rod(m, [v, hole.at - side, z + e + 0.1], [v, hole.at + side, z + e + 0.1], 0.3, pink, 0.3, 4);
    m.intensity = 1;
  }
  m.material = concrete;
  for (const u of [-15.5, -12.6, -9.6, 9.6, 12.6, 15.5]) stand(m, x + u - 0.3, x + u + 0.3, z + deep(x + u) - 0.5, z + deep(x + u) + 0.6, 0, roof(x + u) + 1, walls[3]);
  m.material = plating;
  for (const u of [-7, 0, 9]) rod(m, [x + u, roof(x + u) - 1, z], [x + u, roof(x + u) + 9 - Math.abs(u) * 0.4, z], 0.2, iron, 0.06, 5);
  screen(m, [...across.map(u => [u, z + deep(u)] as const), ...across.toReversed().map(u => [u, z - deep(u)] as const)], [x + 1, z, 0, 1], 24, 98, 27, 3);
}

/** Five blocks of offices stacked out of line, each hanging over the one below: some rounded, some discs. */
function stacked(m: Mesh) {
  const x = 101, z = -70;
  const blocks = [[0, 0, 14, 16, 0, 26], [-2, 3, 12, 11, 27.5, 50], [3, -2, 12, 13, 51.5, 74], [-1, 1, 10, 12, 75.5, 98], [2, -1, 8, 9, 99.5, 120]] as const;
  for (const [i, [dx, dz, w, d, y0, y1]] of blocks.entries()) {
    const plan = (by: number) => i % 2 ? oval(x + dx, z + dz, w + by, d + by, 28, 2.3) : rounded(x + dx, z + dz, w + by, d + by, 5 + by, 5);
    m.material = offices;
    shaft(m, glazed(glassy[i % 4]!, [4, 1, 3, 0, 4][i]!), [[y0, plan(0)], [y1, plan(0)]], i > 0);
    m.material = concrete;
    shaft(m, 0x75797a, [[y1 - 1.2, plan(0.5)], [y1, plan(0.5)]], true);
    m.material = lamp;
    m.intensity = 0.4;
    shaft(m, i % 2 ? cyan : warm, [[y1, plan(-1)], [y1 + 1.5, plan(-1)]]);
    m.intensity = 1;
    if (i % 2) screen(m, plan(0), [x + dx, z + dz, 0, 1], 9.4, y0 + 4.3, 14.4, i);
  }
  m.material = offices;
  turned(m, [x + 2, 121.5, z - 1], dome(5, 3.4), glassy[0], 20);
}

/** Feeds the city. Its chimneys and cooling towers are what the steam in `plumes` rises from. */
function powerhouse(m: Mesh) {
  const random = dice(404);
  m.material = concrete;
  stand(m, -146, -94, 84, 110, 0, 13, 0x686d6d);
  m.material = steel;
  for (let i = 0; i < 4; i++) vault(m, -146 + i * 13, -133 + i * 13, 84, 110, 13, 6.4, 0x59605f, 10);
  // Tall windows down the turbine hall, lit from the machines inside.
  m.material = lamp;
  for (const x of [-144, -140, -136, -104, -100, -96]) for (const y of [2.5, 7.3]) stand(m, x - 1.1, x + 1.1, 110, 110.06, y, y + 4, random() < 0.75 ? 0x8a5a28 : 0x3a5f66);
  for (let i = 0; i < 6; i++) for (const y of [2.5, 7.3]) stand(m, -94, -93.94, 85.8 + i * 4.1, 88 + i * 4.1, y, y + 4, random() < 0.75 ? 0x8a5a28 : 0x3a5f66);
  m.material = flats;
  shaft(m, walls[2], [[0, rounded(-120, 112, 26, 4, 3.6)], [11, rounded(-120, 112, 26, 4, 3.6)]]);
  for (const [x, z, h] of stacks) {
    const flare = (y: number) => 2.2 + 2 * Math.exp(-y / 17);
    m.material = concrete;
    shaft(m, 0x8a857c, [...[0, 7, 16, 30, 52].map(y => [y, round(x, z, flare(y), 18)] as const), [h, round(x, z, 2.3, 18)]]);
    m.material = lamp;
    m.intensity = 0.34;
    for (const s of [0.6, 0.82, 0.97]) halo(m, red, round(x, z, 2.5, 18), h * s);
    m.intensity = 1;
    m.material = plating;
    rod(m, [x, 12, z], [x, 12, 112], 1.5, 0x6c7274, 1.5, 9);
  }
  // Concrete waists: a hyperbola turned round, open at the top.
  for (const [x, z] of coolers) {
    m.material = concrete;
    const r = (y: number) => 5.6 * Math.sqrt(1 + ((y - 28) / 19) ** 2);
    turned(m, [x, 0, z], [...Array.from({ length: 11 }, (_, i) => [1.6 + i * 3.84, r(1.6 + i * 3.84)] as const), [40, r(40) - 0.5], [34, r(34) - 0.5], [33.9, 0.02]], 0x8a8a83, 28);
    for (let i = 0; i < 14; i++) {
      const a = (turn * i) / 14;
      rod(m, [x + 10 * Math.sin(a), 0, z + 10 * Math.cos(a)], [x + r(2) * Math.sin(a + 0.2), 2, z + r(2) * Math.cos(a + 0.2)], 0.2, walls[3], 0.2, 4);
    }
    m.material = lamp;
    m.intensity = 0.34;
    halo(m, red, round(x, z, r(39) + 0.15), 38.9);
    m.intensity = 1;
  }
  // Gas is kept in spheres, on legs.
  for (const z of [89, 101]) {
    m.material = steel;
    turned(m, [-87, 0, z], Array.from({ length: 11 }, (_, i) => [5.6 - 4.2 * Math.cos((Math.PI * i) / 10), Math.max(0.02, 4.2 * Math.sin((Math.PI * i) / 10))] as const), 0x8d8577, 20);
    for (let i = 0; i < 8; i++) rod(m, [-87 + 4.1 * Math.sin((turn * i) / 8), 0, z + 4.1 * Math.cos((turn * i) / 8)], [-87 + 4.1 * Math.sin((turn * i) / 8), 5.6, z + 4.1 * Math.cos((turn * i) / 8)], 0.16, iron, 0.16, 4);
  }
  for (let i = 0; i < 9; i++) {
    m.material = steel;
    const x = -88 + i * 5.5;
    turned(m, [x, 0, 122], [[0, 1.5], [2 + random(), 1.5], [3.4 + random(), 0.5]], 0x59605f, 10);
  }
}

/** Containers stacked by colour of whoever owns them, under two gantry cranes. */
function docks(m: Mesh) {
  const random = dice(77);
  m.material = steel;
  for (let i = 0; i < 13; i++)
    for (let j = 1; j < 4; j++) {
      const high = Math.floor(random() * 5);
      for (let k = 0; k < high; k++) stand(m, -79 + j * 9, -72.8 + j * 9, 72 + i * 3, 73.2 + i * 3, k * 1.3, k * 1.3 + 1.28, [0x8a3b22, 0x2a5a70, 0x8c7b2a, 0x5f6567, 0x3b6b4c][Math.floor(random() * 5)]!);
    }
  for (const z of [84, 128]) {
    const x = -40, amberish = 0xb0702a;
    for (const [u, v] of [[-4, -4], [4, -4], [-4, 4], [4, 4]] as const) rod(m, [x + u, 0, z + v], [x + u * 0.85, 26, z + v * 0.8], 0.45, amberish, 0.4, 5);
    for (const v of [-3.3, 3.3]) m.box(x + 7, 26, z + v, 44, 1.1, 0.9, amberish);
    for (let i = 0; i < 9; i++) m.box(x - 14 + i * 5.2, 26, z, 0.5, 0.7, 6.6, amberish);
    for (const v of [-3.3, 3.3]) {
      rod(m, [x, 26, z + v], [x, 37, z], 0.34, amberish, 0.3, 5);
      rod(m, [x, 37, z], [x + 27, 27, z + v], 0.13, iron, 0.13, 4);
      rod(m, [x, 37, z], [x - 13, 27, z + v], 0.13, iron, 0.13, 4);
    }
    m.box(x + 12, 23.4, z, 3, 2.2, 3, 0x35607a);
    // Ties and braces between the legs, rails under them, and a container on its way down.
    for (const s of [-1, 1]) {
      rod(m, [x + s * 3.8, 9, z - 3.75], [x + s * 3.8, 9, z + 3.75], 0.3, amberish, 0.3, 4);
      rod(m, [x - 3.8, 9, z + s * 3.75], [x + 3.8, 9, z + s * 3.75], 0.3, amberish, 0.3, 4);
      for (const e of [-1, 1]) rod(m, [x + e * 3.8, 9, z + s * 3.75], [x - e * 3.4, 25.6, z + s * 3.25], 0.17, amberish, 0.17, 4);
      m.box(x + s * 4, 0, z, 1.1, 0.9, 10, 0x3b4144);
    }
    for (const u of [-1, 1]) for (const v of [-1, 1]) rod(m, [x + 12 + u, 23.4, z + v * 0.9], [x + 12 + u, 15.4, z + v * 0.9], 0.05, iron, 0.05, 3);
    m.box(x + 12, 15.2, z, 3.4, 0.25, 2.3, 0xb9a23a);
    m.box(x + 12, 13.9, z, 3.3, 1.28, 2.3, z > 100 ? 0x2a5a70 : 0x8a3b22);
    m.material = lamp;
    m.box(x + 12, 23.9, z + 1.52, 2.2, 1, 0.04, warm);
    m.box(x + 28.6, 27.2, z, 0.5, 0.5, 0.5, red);
    m.box(x, 37.2, z, 0.5, 0.5, 0.5, red);
    for (let i = 0; i < 5; i++) m.box(x - 10 + i * 8.4, 25.8, z, 0.8, 0.16, 0.5, 0xffe2b0);
    m.material = steel;
  }
}

function crossing(m: Mesh) {
  const { z, deck, from, towers } = bridge, top = 62, grey = 0x5b6467;
  m.material = plating;
  m.box((from + EDGE) / 2, deck - 1.1, z, EDGE - from, 1.1, 8.4, grey);
  for (const s of [-1, 1]) m.box((from + EDGE) / 2, deck, z + s * 4, EDGE - from, 0.5, 0.25, 0x394043);
  for (const x of towers) {
    m.material = concrete;
    shaft(m, walls[3], [[ROOTS, oval(x, z, 5, 10, 20, 2.4)], [TIDE + 1.4, oval(x, z, 5, 10, 20, 2.4)], [TIDE + 2.2, oval(x, z, 4.2, 9.2, 20, 2.4)]]);
    m.material = plating;
    for (const s of [-1, 1]) {
      shaft(m, 0x7a3a2c, [[TIDE + 2.2, oval(x, z + s * 5.8, 1.9, 1.5, 12, 3)], [deck, oval(x, z + s * 5.4, 1.4, 1.1, 12, 3)], [top, oval(x, z + s * 4.8, 1, 0.9, 12, 3)]]);
      m.material = lamp;
      m.intensity = 0.5;
      rod(m, [x, deck + 4, z + s * 5.4 + 1.3], [x, top - 2, z + s * 4.9 + 1.1], 0.14, warm, 0.14, 4);
      m.intensity = 1;
      m.material = plating;
    }
    // Each portal is an arch sprung between the legs.
    for (const [y, rise, reach] of [[deck - 6, 4, 5.5], [30, 6, 5.2], [44, 6, 5], [top - 7, 6, 4.7]] as const) {
      const arch = (k: number, lift: number): XYZ => [x, y + lift + rise * Math.sin((Math.PI * k) / 10), z - reach * Math.cos((Math.PI * k) / 10)];
      for (let k = 0; k < 10; k++) rod(m, arch(k, 0), arch(k + 1, 0), 0.75, 0x7a3a2c, 0.75, 6);
    }
  }
  // The main cables hang in parabolas, because the deck they carry is level.
  const span = towers[1] - towers[0], sag = top - deck - 3;
  const hang = (x: number) => {
    const t = (x - towers[0]) / span;
    if (t < 0) return top + ((deck - top) * (towers[0] - x)) / (towers[0] - from);
    if (t > 1) return Math.max(deck, top - ((top - deck) * (x - towers[1])) / 52);
    return top - sag * 4 * t * (1 - t);
  };
  for (const s of [-1, 1]) {
    m.material = plating;
    for (let x = from; x < EDGE - 0.1; x += 4.1) {
      const u = Math.min(EDGE, x + 4.1);
      rod(m, [x, hang(x), z + s * 4.3], [u, hang(u), z + s * 4.3], 0.3, 0x7a3a2c, 0.3, 5);
      if (hang(x) > deck + 1.2) rod(m, [x, deck, z + s * 4.3], [x, hang(x), z + s * 4.3], 0.07, zinc, 0.07, 3);
    }
    m.material = lamp;
    m.intensity = 0.7;
    for (let x = from + 2; x < EDGE; x += 4.1) m.box(x, hang(x) + 0.3, z + s * 4.3, 0.34, 0.34, 0.34, 0xffe0b0);
    m.intensity = 1;
  }
  m.material = lamp;
  for (let x = from + 3; x < EDGE; x += 8) for (const s of [-1, 1]) m.box(x, deck + 3, z + s * 3.6, 0.5, 0.14, 0.9, warm);
}

/** The road off the bridge, on single columns, with a line of light along either edge. */
function flyover(m: Mesh) {
  const { deck } = bridge, lines = new Map([-3.6, -3.35, 3.35, 3.6].map(side => [side, expressway(side)]));
  const run = (color: number, a: number, b: number, low: number, high: number) => {
    const [p, q] = [lines.get(a)!, lines.get(b)!];
    for (let i = 1; i < p.length; i++) {
      const at = ([x, , z]: XYZ, y: number): XYZ => [x, deck + y, z];
      m.face(color, at(p[i - 1]!, low), at(p[i]!, low), at(q[i]!, high), at(q[i - 1]!, high));
    }
  };
  m.material = plating;
  run(0x2c3032, 3.35, -3.35, 0, 0);
  run(0x5b6467, -3.6, 3.6, -1.1, -1.1);
  for (const s of [-1, 1]) {
    run(0x5b6467, s > 0 ? 3.6 : -3.35, s > 0 ? 3.6 : -3.35, s > 0 ? -1.1 : 0, 0.6);
    run(0x5b6467, s > 0 ? 3.35 : -3.6, s > 0 ? 3.35 : -3.6, s > 0 ? 0.6 : 0.6, s > 0 ? 0 : -1.1);
    run(0x5b6467, s * (s > 0 ? 3.6 : 3.35), s * (s > 0 ? 3.35 : 3.6), 0.6, 0.6);
  }
  m.material = lamp;
  m.intensity = 0.5;
  for (const s of [-1, 1]) {
    const edge = lines.get(s * 3.6)!;
    for (let i = 1; i < edge.length; i++) rod(m, [edge[i - 1]![0], deck - 0.2, edge[i - 1]![2]], [edge[i]![0], deck - 0.2, edge[i]![2]], 0.13, amber, 0.13, 4);
  }
  m.intensity = 1;
  m.material = concrete;
  const column = (x: number, z: number) => turned(m, [x, 0, z], [[0, 0.85], [deck - 5, 0.85], [deck - 2.6, 1.3], [deck - 1.1, 2.9]], 0x75797a, 10);
  for (const x of [-46, -58]) column(x, bridge.z);
  column(-68.5, 99);
  for (let z = 80; z > -EDGE; z -= 15) if (![[-2, 20], [-50, -40], [-100, -90]].some(([a, b]) => z > a! && z < b!)) column(-75, z);
}

function ground(m: Mesh) {
  const { x: sx, z: sz } = SHORE;
  const { half } = crossings, { near, far } = avenue;
  m.material = street;
  const road = (x0: number, x1: number, z0: number, z1: number) => m.face(0x1c1d1f, [x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]);
  road(-EDGE, EDGE, -EDGE, sz);
  road(-EDGE, sx, sz, EDGE);
  // Pavements: everything between the streets is raised a curb above them.
  const xs = [-EDGE, ...crossings.x.flatMap(at => [at - half, at + half]), EDGE], rows = [[-EDGE, -99.5], [-90.5, -49.5], [-40.5, near], [far, 66], [70, EDGE]] as const;
  m.material = paving;
  const pave = (x0: number, x1: number, z0: number, z1: number) => stand(m, x0, x1, z0, z1, 0, curb, 0x8c8a84);
  for (let i = 0; i < xs.length; i += 2)
    for (const [z0, z1] of rows) {
      const x0 = xs[i]!, x1 = xs[i + 1]!;
      if (z0 >= far && x0 > sx) continue;
      // The finer set brings its own paving.
      if (x0 < 0 && x1 > 0 && z1 === near) {
        pave(x0, -11.5, z0, z1);
        pave(11.5, x1, z0, z1);
        pave(-11.5, 11.5, z0, -10.5);
      } else pave(x0, x1, z0, z1);
    }
  pave(sx, -11.5, far, sz - 1);
  pave(11.5, EDGE, far, sz - 1);
  pave(-11.5, 11.5, 10.5, sz - 1);
  // The avenue's curbstones, up to the finer set's own.
  m.material = concrete;
  for (const [x0, x1, z] of [[sx, -11.5, far], [11.5, EDGE, far], [-25.5, -11.5, near - 0.12], [11.5, 25.5, near - 0.12], [34.5, 75.5, near - 0.12], [84.5, EDGE, near - 0.12], [-70.5, -34.5, near - 0.12], [-EDGE, -79.5, near - 0.12]] as const)
    stand(m, x0, x1, z - 0.004, z + 0.124, 0, curb + 0.004, 0xa7aaa4);
  // The quay, its wall and the lamps along it.
  m.material = concrete;
  stand(m, sx, EDGE, sz - 1, sz, ROOTS, 0.5, 0x7d7f7c);
  stand(m, sx - 1, sx, sz, EDGE, ROOTS, 0.5, 0x7d7f7c);
  for (let x = sx + 6; x < EDGE; x += 9) {
    m.material = plating;
    rod(m, [x, 0, sz - 1.6], [x, 3.9, sz - 1.6], 0.09, iron, 0.07, 5);
    m.material = lamp;
    m.box(x, 3.93, sz - 1.4, 0.38, 0.03, 0.5, warm);
    m.material = plating;
    m.box(x, 3.96, sz - 1.4, 0.5, 0.09, 0.64, iron);
  }
  // Clipped hedges and benches between the lamps, so the quay is plainly a place to walk.
  const { hedge, bench } = beds;
  for (const x of beds.x) {
    m.material = concrete;
    stand(m, x - hedge.half, x + hedge.half, ...hedge.z, curb, curb + 0.24, 0x7d7f7c);
    m.material = paving;
    stand(m, x - hedge.half + 0.15, x + hedge.half - 0.15, hedge.z[0] + 0.12, hedge.z[1] - 0.12, curb + 0.24, curb + 0.5, 0x4f7a48);
    for (const s of [-1, 1]) stand(m, x + s * 0.7 - 0.05, x + s * 0.7 + 0.05, bench.z[0] + 0.03, bench.z[1] - 0.03, curb, curb + 0.17, 0x3a3d3e);
    m.material = steel;
    stand(m, x - bench.half, x + bench.half, ...bench.z, curb + 0.17, curb + 0.23, 0x8a5a38);
  }
  for (let z = sz + 6; z < EDGE; z += 11) {
    m.material = lamp;
    m.box(sx - 1.6, 3.93, z, 0.5, 0.03, 0.38, warm);
    m.material = plating;
    m.box(sx - 1.6, 0, z, 0.12, 3.94, 0.12, iron);
    m.box(sx - 1.6, 3.96, z, 0.64, 0.09, 0.5, iron);
  }
  // Street lamps read from above as chains of light.
  m.intensity = 0.8;
  for (const [x, z] of streetlamps) {
    m.material = lamp;
    m.box(x, 4, z, 0.5, 0.1, 0.5, warm);
    m.material = plating;
    m.box(x, 0, z, 0.1, 4, 0.1, iron);
  }
  for (const x of posts.x) for (const [side, z] of posts.z.entries()) {
    const out = side ? -1 : 1;
    m.material = lamp;
    m.box(x, 3.98, z + out * 1.2, 0.18, 0.03, 0.5, warm);
    m.material = plating;
    rod(m, [x, 0, z], [x, 4.02, z], 0.06, iron, 0.045, 5);
    m.box(x, 4.01, z + out * 0.75, 0.2, 0.08, 1.5, iron);
  }
  m.intensity = 1;
}

/** The harbour's surface, and the cut through it, the ground and what runs underneath. */
function section(m: Mesh) {
  const { x: sx, z: sz } = SHORE, e = EDGE;
  m.material = water;
  m.face(0x10262b, [sx, TIDE, e], [e, TIDE, e], [e, TIDE, sz], [sx, TIDE, sz]);
  m.face(0x143238, [sx, ROOTS + 3.4, e], [e, ROOTS + 3.4, e], [e, TIDE, e], [sx, TIDE, e]);
  m.face(0x143238, [e, ROOTS + 3.4, e], [e, ROOTS + 3.4, sz], [e, TIDE, sz], [e, TIDE, e]);
  m.material = concrete;
  const wall = (a: readonly [number, number], b: readonly [number, number], y0: number, y1: number, color: number) => m.face(color, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]);
  const strata = [[-1.1, 0, 0x4a4b4b], [-5, -1.1, 0x5d5346], [-10.4, -5, 0x453a31], [ROOTS, -10.4, 0x2f2a27]] as const;
  for (const [y0, y1, color] of strata) {
    wall([-e, e], [sx, e], y0, y1, color);
    wall([e, sz], [e, -e], y0, y1, color);
    wall([e, -e], [-e, -e], y0, y1, color);
    wall([-e, -e], [-e, e], y0, y1, color);
  }
  wall([sx, e], [e, e], ROOTS, ROOTS + 3.4, 0x3a342d);
  wall([e, e], [e, sz], ROOTS, ROOTS + 3.4, 0x3a342d);
  // Metro tubes cut through, still lit, and the piles the towers stand on.
  const mouth = (at: (a: number, b: number, lift: number) => XYZ, r: number, lit: boolean) => {
    const rim = (q: number, lift: number) => Array.from({ length: 20 }, (_, i) => at(q * Math.cos((turn * i) / 20), q * Math.sin((turn * i) / 20), lift));
    const outer = rim(r, 0.1), inner = rim(r * 0.84, 0.1);
    for (let i = 0; i < 20; i++) {
      const j = (i + 1) % 20;
      m.material = concrete;
      m.face(0x8c8a84, outer[i]!, outer[j]!, inner[j]!, inner[i]!);
      m.material = lit ? lamp : concrete;
      m.intensity = lit ? 0.3 : 1;
      m.face(lit ? 0xffdba8 : soot, at(0, 0, 0.06), inner[i]!, inner[j]!);
      m.intensity = 1;
    }
  };
  const east = (z: number, y: number) => (a: number, b: number, lift: number): XYZ => [e + lift, y + b, z - a];
  const south = (x: number, y: number) => (a: number, b: number, lift: number): XYZ => [x + a, y + b, e + lift];
  for (const z of [-42, -48.5]) mouth(east(z, -7.6), 2.5, true);
  for (const x of [-78.5, -72]) mouth(south(x, -7.6), 2.5, true);
  for (const z of [5, -96, 12]) mouth(east(z, -3.4), 1.2, false);
  for (const x of [-120, -52, -100]) mouth(south(x, -3.2), 1.1, false);
  m.material = concrete;
  for (let i = 0; i < 20; i++) {
    const at = -146 + i * 8.2;
    if (Math.abs(at + 45) > 9 && at < 16) stand(m, e, e + 0.3, at - 0.7, at + 0.7, ROOTS + 1, -1.1, 0x46433d);
    if (at < sx - 2 && Math.abs(at + 75) > 8) stand(m, at - 0.7, at + 0.7, e, e + 0.3, ROOTS + 1, -1.1, 0x46433d);
  }
  m.material = plating;
  for (const s of [-1, 1]) {
    m.box(s * (e + 0.3), ROOTS - 2, 0, 1.8, 2.2, 2 * e + 2.2, 0x1b1e20);
    m.box(0, ROOTS - 2, s * (e + 0.3), 2 * e + 2.2, 2.2, 1.8, 0x1b1e20);
  }
}

/** A container ship at anchor and barges on the move between tides. */
function shipping(m: Mesh) {
  m.place(berth.x, berth.z, berth.heading);
  freighter(m, TIDE);
  for (const [x, z, yaw, color] of [[116, 40, 0.5, 0x7a2f22], [20, 84, 2.2, 0x24506a], [128, 134, 2.5, 0x2f5a44], [-16, 132, 0.9, 0x8a6a22]] as const) {
    m.place(x, z, yaw);
    tug(m, TIDE, color);
  }
  m.place(0, 0);
}

/** The block that can be walked, as it looks from across the harbour. The finer set hides it. */
function stub(m: Mesh) {
  m.material = flats;
  stand(m, -10.6, -0.9, -9.2, -1, 0, 12.6, 0x85888a);
  stand(m, 2.9, 9.6, -9.2, -3.4, 0, 7.8, 0x8e4a38);
  stand(m, 2.9, 9.6, -3.4, -1, 2.7, 7.8, 0x8e4a38);
  m.material = lamp;
  m.intensity = 0.3;
  stand(m, 4.2, 8.3, -3.3, -3.2, 0.4, 2.2, 0xffb060);
  m.intensity = 1;
}

export function metropolis(m: Mesh) {
  m.place(0, 0);
  ground(m);
  section(m);
  stub(m);
  for (const lot of sites) tower(m, lot);
  for (const lot of warren) tenement(m, lot);
  megatower(m);
  arcology(m);
  cylinders(m);
  gate(m);
  stacked(m);
  powerhouse(m);
  docks(m);
  crossing(m);
  flyover(m);
  shipping(m);
  for (const [i, [x, z, top]] of pylons.entries()) pylon(m, x, z, top, i * 3 + 2);
  // Streets of the walled city are hung with cable.
  const random = dice(5);
  m.material = plating;
  for (let i = 0; i < 14; i++) {
    const x = -148 + random() * 108, z = 12 + random() * 46, y = 14 + random() * 12;
    stroke(m, [[x, y, z], [x + 5, y - 1.2, z + 2], [x + 11, y + 1, z + 3]], 0.09, 0x0c0d0e, 3);
  }
}

/** Steam from the chimneys: where it starts and how wide it is there. */
export const plumes: readonly (readonly [x: number, y: number, z: number, size: number])[] = [
  ...stacks.map(([x, z, top]) => [x, top + 2, z, 11] as const),
  ...coolers.map(([x, z]) => [x, 41, z, 15] as const),
  [-16, 84, -60, 5], [44, 88, -30, 5], [-60, 94, -30, 5], [101, 124, -70, 5],
];
