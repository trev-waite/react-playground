import { bell, both, clamp, ease, inlay, panel, signed, type Skin, span, through } from "./bodywork";
import { canopy } from "./cockpit";
import { rod, turn } from "./craft";
import { gravity } from "./downpour";
import { materials } from "./materials";
import { Mesh, type XYZ } from "./mesh";
import { occupied } from "./metropolis";
import type { Flyer, Pose, RigidBody } from "./scene";
import type { Shaft } from "./skyway";

const { lacquer, carbon, plating, rubber, lamp } = materials;

const body = 0xb4b8bc, black = 0x0d0e10, stripe = 0xe0301a, alloy = 0x9a9da0, smoke = 0x0a0f12;
const ice = 0xe6f4ff, tail = 0xff1a10, lift = 0xff7a2e;

const nose = 1.1, stern = -1.1;
/** Half the width at the shoulder, the shoulder's height, and the height along the middle, from tail to nose. */
const half = through([stern, 0.4], [-0.98, 0.45], [-0.8, 0.485], [-0.56, 0.495], [-0.3, 0.462], [0, 0.428], [0.34, 0.428], [0.56, 0.446], [0.74, 0.448], [0.92, 0.428], [1.02, 0.404], [nose, 0.37]);
const shoulder = through([stern, 0.3], [-0.98, 0.352], [-0.8, 0.398], [-0.56, 0.418], [-0.3, 0.408], [0, 0.398], [0.34, 0.392], [0.56, 0.394], [0.74, 0.388], [0.9, 0.37], [1, 0.33], [nose, 0.25]);
const middle = through([stern, 0.33], [-0.98, 0.39], [-0.8, 0.432], [-0.5, 0.45], [0.3, 0.43], [0.5, 0.412], [0.66, 0.388], [0.84, 0.348], [0.98, 0.302], [nose, 0.25]);
const sill = through([stern, 0.16], [-0.9, 0.118], [-0.7, 0.1], [0.8, 0.1], [nose, 0.128]);
/** The engine hangs out behind the back axle, so the tail is long and the nose short. */
const axles = [{ z: 0.64, r: 0.16 }, { z: -0.53, r: 0.168 }] as const;
const gap = 0.016;
function hem(z: number) {
  for (const axle of axles) {
    const far = Math.abs(z - axle.z), reach = axle.r + gap;
    if (far < reach - 1e-6) return 0.15 + Math.sqrt(reach * reach - far * far);
  }
  return sill(z);
}
const swept = (x: number, z: number) => z - x * x * (0.95 * ease(0.74, nose, z) - 0.8 * ease(-0.74, stern, z));

/** Half the glasshouse's width at its foot, and the one line that runs from the windscreen over the roof and down to the tail. */
const waist = through([-0.96, 0], [-0.93, 0.13], [-0.8, 0.228], [-0.55, 0.314], [-0.25, 0.36], [0.05, 0.368], [0.26, 0.352], [0.4, 0.304], [0.49, 0.2], [0.535, 0]);
const roof = through([-0.96, 0.388], [-0.8, 0.462], [-0.6, 0.54], [-0.38, 0.604], [-0.14, 0.64], [0.06, 0.642], [0.2, 0.612], [0.34, 0.534], [0.46, 0.45], [0.535, 0.404]);

/** A low bonnet between tall wings in front, and a haunch swelling over each back wheel. It meets the flank at the shoulder. */
function deck(x: number, z: number) {
  const t = Math.abs(x) / edge(z), crest = 0.046 * bell(z, 0.82, 0.25) + 0.026 * bell(z, -0.58, 0.3);
  return middle(z) + (shoulder(z) - middle(z)) * t ** 2.6 + crest * bell(t, 0.78, 0.24) * (1 - t ** 7);
}
function flank(y: number, z: number) {
  const low = sill(z), h = (y - low) / (shoulder(z) - low), wheels = bell(z, 0.64, 0.25) + bell(z, -0.56, 0.3);
  return half(z) - 0.045 * clamp((h - 0.62) / 0.38) ** 2 - 0.034 * (1 - 0.7 * wheels) * ease(0.55, 0, h) ** 1.3;
}
/** How far out the deck reaches before it turns down into the flank. */
const edge = (z: number) => flank(shoulder(z), z);
/** Shared by every panel that meets the deck, so no gap opens between their corners. */
const across = [0, 0.2, 0.36, 0.48, 0.58, 0.66, 0.73, 0.8, 0.86, 0.91, 0.96, 1];
const onDeck: Skin = (x, z) => [x, deck(x, z), swept(x, z)];
const onFlank: Skin = (y, z) => {
  const x = flank(y, z);
  return [x, y, swept(x, z)];
};
/** By how far round it goes, from its foot (0) to the middle of the roof (1). */
const onHouse: Skin = (k, z) => {
  const a = (k * turn) / 4, w = waist(z), low = deck(w, z) - 0.006, high = roof(z);
  return [w * signed(Math.cos(a), 0.86), low + (high - low) * signed(Math.sin(a), 0.94), z];
};
/** Nose and tail, by how far across (0 to 1) and how far up from the chin (0) to the edge of the deck (1). Both finish on the flank. */
const end = (at: number, way: number, bulge: number): Skin => (f, k) => {
  const foot = sill(at), y = foot + (deck(f * edge(at), at) - foot) * k, x = f * flank(foot + (shoulder(at) - foot) * k, at);
  return [x, y, swept(x, at) + way * bulge * (1 - Math.abs(f) ** 5) * Math.sin(Math.PI * clamp(k, 0.0001, 0.9999)) ** 0.7];
};
const onNose = end(nose, 1, 0.05), onTail = end(stern, -1, 0.045);

const sections = (() => {
  const arches = axles.flatMap(({ z, r }) => Array.from({ length: 13 }, (_, i) => z + (r + gap) * Math.cos((Math.PI * i) / 12)));
  const plain = span(stern, nose, 34).filter(v => axles.every(({ z, r }) => Math.abs(Math.abs(v - z) - r - gap) > 0.014));
  return [...new Set([...arches, ...plain])].sort((a, b) => a - b);
})();

function shell(m: Mesh) {
  m.material = lacquer;
  panel(m, body, onDeck, sections, z => across.map(t => Math.max(t * edge(z), waist(clamp(z, -0.96, 0.535)))));
  panel(m, body, onFlank, sections, z => [0, 0.12, 0.26, 0.42, 0.58, 0.7, 0.8, 0.9, 1].map(k => hem(z) + (shoulder(z) - hem(z)) * k));
  for (const { z: at, r } of axles)
    for (const s of [-1, 1]) {
      const z = at + s * (r + gap);
      panel(m, body, onFlank, [z, z + s * 0.004], v => span(sill(v), 0.15, 3));
    }
  // Liners, with a dark lip round each arch.
  m.material = rubber;
  for (const { z: at, r } of axles)
    both(side => {
      const rim = (i: number, x: number | undefined, by = 0): XYZ => {
        const a = (Math.PI * i) / 16, z = at + (r + gap + by) * Math.cos(a), y = 0.15 + (r + gap + by) * Math.sin(a);
        const out = flank(Math.max(y, sill(z)), z);
        return [x ?? out + 0.002, x === undefined ? y : Math.min(y, deck(x, z) - 0.01), swept(out, z)];
      };
      for (let i = 0; i < 16; i++) {
        m.face(black, side(rim(i, undefined, 0.009)), side(rim(i + 1, undefined, 0.009)), side(rim(i + 1, undefined)), side(rim(i, undefined)));
        m.face(black, side(rim(i, undefined)), side(rim(i + 1, undefined)), side(rim(i + 1, 0.2)), side(rim(i, 0.2)));
        m.face(black, side(rim(i, 0.2)), side(rim(i + 1, 0.2)), side([0.2, 0.09, at]));
      }
    });
  // Floor.
  m.material = carbon;
  both(side => {
    const zs = span(stern + 0.04, nose - 0.04, 10), at = (z: number, x: number): XYZ => [x * (flank(sill(z), z) - 0.01), sill(z) - 0.004, swept(x * flank(sill(z), z), z)];
    for (let i = 1; i < zs.length; i++) m.face(black, side(at(zs[i - 1]!, 0)), side(at(zs[i]!, 0)), side(at(zs[i]!, 1)), side(at(zs[i - 1]!, 1)));
  });
}

/** The glass runs right round. Roof, pillars and the long fall to the tail are laid over it in body color. */
function house(m: Mesh) {
  const top = (z: number) => 0.06 + 0.46 * ease(-0.66, -0.22, z);
  // Lacquer over black, for the same sharp reflections as the paint.
  m.material = lacquer;
  panel(m, smoke, onHouse, [...span(-0.95, 0.4, 20), 0.45, 0.49, 0.515, 0.532], () => span(0, 1, 12));
  m.material = lacquer;
  panel(m, body, onHouse, span(-0.95, 0.19, 18), z => span(top(z), 0.64, 6), 0.006);
  panel(m, body, onHouse, span(-0.36, 0.19, 8), () => span(0.64, 1, 5), 0.006);
  panel(m, body, onHouse, [...span(0.19, 0.44, 7), 0.48], z => {
    const k = 0.58 - 0.55 * ease(0.15, 0.49, z);
    return span(Math.max(0, k - 0.06), k + 0.06, 2);
  }, 0.006);
  m.material = rubber;
  for (const k of [0.03, 0.04]) inlay(m, black, onHouse, span(-0.6, 0.24, 12).map(z => [k, z] as const), 0.014, 0.003);
  inlay(m, black, onHouse, span(0.04, 0.5, 5).map(k => [k, -0.14] as const), 0.018, 0.004);
  inlay(m, black, onHouse, span(0.62, 1, 5).map(k => [k, -0.37] as const), 0.012, 0.004);
  inlay(m, black, onHouse, span(0.64, 1, 5).map(k => [k, 0.196] as const), 0.012, 0.004);
  // A bar of cabin light across the back window, and the wiper asleep at the foot of the screen.
  inlay(m, black, onHouse, [[0.72, 0.5], [0.9, 0.44]], 0.006, 0.006);
}

/** Slats over the engine, then the tail that turns up behind them. */
function engine(m: Mesh) {
  m.material = rubber;
  panel(m, 0x08090a, onHouse, span(-0.93, -0.8, 3), () => span(0.66, 1, 4), 0.004);
  m.material = carbon;
  for (let i = 0; i < 5; i++) inlay(m, 0x1b1d20, onHouse, [[0.68, -0.81 - i * 0.027], [1, -0.81 - i * 0.027]], 0.011, 0.009);
  m.material = lamp;
  m.intensity = 0.3;
  for (let i = 0; i < 4; i++) inlay(m, lift, onHouse, [[0.72, -0.8235 - i * 0.027], [1, -0.8235 - i * 0.027]], 0.004, 0.006);
  m.intensity = 1;
  const wide = 0.34;
  const lid: Skin = (x, k) => {
    const t = clamp(Math.abs(x) / wide), z = -0.87 - 0.205 * k + 0.85 * x * x * k;
    const base = deck(x, clamp(z + 0.02, stern, nose));
    return [x, base + 0.002 + (0.436 - 0.02 * t * t - base) * ease(0, 1, k) * (1 - t ** 5), z];
  };
  m.material = lacquer;
  panel(m, body, lid, span(0.02, 1, 7), () => span(0, wide, 10));
  both(side => {
    for (const [a, b] of span(0, wide, 10).slice(1).map((x, i) => [(i * wide) / 10, x] as const)) {
      const lip = (x: number, drop: number, back: number): XYZ => {
        const [, y, z] = lid(x, 1);
        return [x, y - drop, z + back];
      };
      const low = (x: number): XYZ => lip(x, 0.13, 0.002);
      m.material = rubber;
      m.face(black, side(lip(a, 0, 0)), side(lip(b, 0, 0)), side(lip(b, 0.014, -0.004)), side(lip(a, 0.014, -0.004)));
      m.material = lacquer;
      const n = (x: number, y: number): XYZ => side([1.6 * x, y, -1]);
      m.face(body, side(lip(a, 0.014, 0.002)), side(lip(b, 0.014, 0.002)), side(low(b)), side(low(a)), [n(a, 0.75), n(b, 0.75), n(b, 0.1), n(a, 0.1)]);
    }
  });
  m.material = lamp;
  m.intensity = 0.8;
  inlay(m, tail, lid, span(0, 0.13, 4).map(x => [x, 0.985] as const), 0.006, 0.003);
  m.intensity = 1;
}

/** What hangs under it: a keel, a pair of long intakes, landing skids and a row of lamps. */
function belly(m: Mesh) {
  const flat = (z: number) => sill(z) - 0.006;
  m.material = plating;
  both(side => {
    for (const [x0, x1, z0, z1] of [[0.02, 0.15, -0.95, -0.3], [0.02, 0.15, -0.26, 0.3], [0.17, 0.29, -0.3, 0.38], [0.02, 0.2, 0.34, 0.9]] as const) {
      const [a, b] = [flat(z0) - 0.006, flat(z1) - 0.006];
      m.face(0x3c4246, side([x0, a, z0]), side([x1, a, z0]), side([x1, b, z1]), side([x0, b, z1]));
      m.face(0x23272a, side([x1, a, z0]), side([x1, b, z1]), side([x1, flat(z1), z1]), side([x1, flat(z0), z0]));
    }
    rod(m, side([0.235, 0.078, -0.3]), side([0.235, 0.078, 0.36]), 0.016, 0x54595d, 0.016, 8);
    for (const z of [-0.24, 0.3]) rod(m, side([0.235, 0.078, z]), side([0.235, 0.1, z]), 0.01, 0x54595d, 0.01, 6);
    m.material = rubber;
    for (let i = 0; i < 9; i++) m.face(0x0c0d0e, side([0.19, flat(-0.2) - 0.0075, -0.24 + i * 0.06]), side([0.27, flat(-0.2) - 0.0075, -0.24 + i * 0.06]), side([0.27, flat(-0.2) - 0.0075, -0.215 + i * 0.06]), side([0.19, flat(-0.2) - 0.0075, -0.215 + i * 0.06]));
    m.material = lamp;
    m.intensity = 0.6;
    for (let i = 0; i < 6; i++) m.box(side([0.085, 0, 0])[0], flat(0) - 0.012, -0.2 + i * 0.09, 0.035, 0.004, 0.018, lift);
    m.intensity = 1;
    m.material = plating;
  });
}

function trim(m: Mesh) {
  const up = (z: number, a: number, b: number, lean = 0) => span(a, b, 6).map(k => [sill(z) + (shoulder(z) - sill(z)) * k, z + lean * (k - a)] as const);
  // A spoiler under the chin, tow eye, washers, the fuel flap, sill jacks and the seams a bumper bolts up to.
  m.material = rubber;
  panel(m, black, onNose, span(0.015, 0.075, 2), () => across, 0.014);
  inlay(m, black, onNose, across.map(f => [f, 0.6] as const), 0.0048, 0.002);
  inlay(m, black, onTail, across.map(f => [f, 0.47] as const), 0.0048, 0.002);
  for (const z of [0.92, 0.955]) inlay(m, black, onDeck, [[0.05, z], [0.15, z - 0.004]], 0.009, 0.002);
  inlay(m, black, onDeck, [[0.07, 0.478], [0.25, 0.44]], 0.02, 0.002);
  inlay(m, black, onFlank, Array.from({ length: 17 }, (_, i) => [0.315 + 0.024 * Math.sin((turn * i) / 16), 0.5 + 0.024 * Math.cos((turn * i) / 16)] as const), 0.0032, 0.002);
  m.material = plating;
  for (const s of [0.05, 0.2]) {
    const p = onDeck(s, 0.5);
    both(side => rod(m, side([p[0] + 0.02, p[1] + 0.012, p[2] - 0.012]), side([p[0] - 0.13 * (s > 0.1 ? 1 : 0.7), p[1] + 0.05, p[2] - 0.075]), 0.0032, 0x1a1c1e, 0.0022, 5));
  }
  m.material = lamp;
  m.intensity = 0.55;
  inlay(m, 0xff9a2a, onFlank, [[0.3, 0.965], [0.3, 1.02]], 0.014, 0.004);
  m.intensity = 1;
  m.material = rubber;
  const shut = 0.005;
  inlay(m, black, onFlank, up(0.39, 0.16, 1, -0.02), shut);
  inlay(m, black, onFlank, up(-0.17, 0.16, 1, -0.05), shut);
  inlay(m, black, onFlank, span(0.39, -0.17, 8).map(z => [up(z, 0.16, 1)[0]![0], z] as const), shut);
  inlay(m, black, onDeck, [[0, 1.0], [0.08, 0.998], [0.14, 0.985], [0.18, 0.96], [0.206, 0.92], [0.222, 0.86], [0.24, 0.72], [0.255, 0.58], [0.27, 0.48]], shut);
  inlay(m, black, onFlank, [[0.352, -0.06], [0.35, 0.03]], 0.014, 0.003);
  // Two stripes along the doors, the lower one wide, broken where a name would be.
  m.material = lacquer;
  const level = (z: number, k: number) => [sill(z) + (shoulder(z) - sill(z)) * k, z] as const;
  for (const [from, to] of [[0.44, 0.14], [0.06, -0.33]] as const) inlay(m, stripe, onFlank, span(from, to, 8).map(z => level(z, 0.24)), 0.034, 0.003);
  inlay(m, stripe, onFlank, span(0.44, -0.33, 14).map(z => level(z, 0.345)), 0.007, 0.003);
  for (let i = 0; i < 3; i++) inlay(m, stripe, onFlank, [level(0.125 - i * 0.021, 0.19), level(0.137 - i * 0.021, 0.29)], 0.009, 0.003);
  // The intake on the haunch.
  m.material = rubber;
  panel(m, black, onFlank, span(-0.3, -0.25, 3), z => span(0.245, 0.345 - 0.1 * (-0.25 - z), 4), 0.003);
  m.material = carbon;
  for (const y of [0.268, 0.29, 0.312]) inlay(m, 0x24272a, onFlank, [[y, -0.3], [y, -0.25]], 0.005, 0.007);
  // Sills, and a line of light under them.
  m.material = carbon;
  inlay(m, black, onFlank, span(0.44, -0.33, 12).map(z => [sill(z) + 0.014, z] as const), 0.03, 0.006);
  m.material = lamp;
  m.intensity = 0.6;
  inlay(m, lift, onFlank, span(0.42, -0.31, 12).map(z => [sill(z) + 0.002, z] as const), 0.006, 0.01);
  m.intensity = 1;
  both(side => {
    m.material = rubber;
    rod(m, side([0.395, 0.4, 0.3]), side([0.47, 0.438, 0.29]), 0.008, black, 0.006, 6);
    m.material = lacquer;
    const [x, y, z] = side([0.5, 0.43, 0.285]);
    m.oval(x, y, z, 0.046, 0.03, 0.036, body, 14, 8);
    m.material = lacquer;
    m.oval(x, y, z - 0.008, 0.04, 0.025, 0.032, smoke, 14, 8);
  });
}

/** Two round lamps standing up at the ends of the wings, each with four points of light in a ring. */
function face(m: Mesh) {
  m.material = lacquer;
  panel(m, body, onNose, span(0, 1, 10), () => across);
  m.material = rubber;
  panel(m, black, onNose, span(0.08, 0.3, 3), () => span(0, 0.5, 6), 0.004);
  panel(m, black, onNose, span(0.1, 0.38, 3), () => span(0.6, 0.86, 5), 0.004);
  m.material = carbon;
  for (const k of [0.13, 0.19, 0.25]) inlay(m, 0x24272a, onNose, span(0, 0.5, 5).map(f => [f, k] as const), 0.006, 0.009);
  m.material = lamp;
  m.intensity = 0.7;
  inlay(m, ice, onNose, span(0.6, 0.9, 5).map(f => [f, 0.45] as const), 0.009, 0.005);
  m.intensity = 1;
  const middleOf: XYZ = [0.315, 0.338, 0.93], aim: XYZ = [0.1, 0.4, 0.911];
  both(side => {
    const u: XYZ = [1, 0, -0.1097], v: XYZ = [-0.0437, 0.9153, -0.397];
    const at = (r: number, a: number, out: number): XYZ => side([0, 1, 2].map(k => middleOf[k]! + r * (Math.cos(a) * u[k]! + 1.06 * Math.sin(a) * v[k]!) + aim[k]! * out) as XYZ);
    const lathe = (color: number, rings: readonly (readonly [r: number, out: number])[], sides = 28) => {
      for (let j = 1; j < rings.length; j++)
        for (let i = 0; i < sides; i++) {
          const [[r, o], [q, p]] = [rings[j - 1]!, rings[j]!], a = (turn * i) / sides, b = (turn * (i + 1)) / sides;
          const way = (t: number): XYZ => {
            const c = at(0, 0, 0), e = at(p - o, t, r - q);
            return [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
          };
          m.face(color, at(r, a, o), at(r, b, o), at(q, b, p), at(q, a, p), [way(a), way(b), way(b), way(a)]);
        }
    };
    m.material = lacquer;
    lathe(body, [[0.082, -0.15], [0.08, -0.05], [0.071, -0.006], [0.063, 0.003], [0.057, 0.005]]);
    m.material = plating;
    lathe(0xb9bdc0, [[0.057, 0.005], [0.053, 0.008], [0.05, 0.002]]);
    m.material = lacquer;
    lathe(smoke, [[0.05, 0.002], [0.036, 0.01], [0.018, 0.015], [0.0005, 0.016]]);
    m.material = lamp;
    lathe(ice, [[0.0485, 0.0045], [0.044, 0.0085]]);
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const a = Math.atan2(j * 0.7, i), r = 0.026;
      const dot = Array.from({ length: 10 }, (_, k): XYZ => {
        const b = (turn * k) / 10, x = r * Math.cos(a) + 0.0088 * Math.cos(b), y = r * Math.sin(a) + 0.0088 * Math.sin(b);
        return at(Math.hypot(x, y), Math.atan2(y, x), 0.0175);
      });
      for (let k = 1; k < 9; k++) m.face(ice, dot[0]!, dot[k]!, dot[k + 1]!);
    }
  });
}

/** One bar of red right across, over a row of cells. */
function rump(m: Mesh) {
  m.material = lacquer;
  panel(m, body, onTail, span(0, 1, 10), () => across);
  m.material = rubber;
  panel(m, black, onTail, span(0.56, 0.86, 3), () => span(0, 1, 12), 0.003);
  panel(m, black, end(stern, -1, 0.054), [0, 0.1, 0.2, 0.3], () => across.filter(f => f < 0.75));
  m.material = lamp;
  m.intensity = 0.95;
  inlay(m, tail, onTail, span(0, 0.99, 14).map(f => [f, 0.75] as const), 0.016, 0.006);
  m.intensity = 0.4;
  for (let i = 0; i < 9; i++) inlay(m, tail, onTail, [[0.16 + i * 0.088, 0.63], [0.22 + i * 0.088, 0.63]], 0.007, 0.006);
  m.intensity = 1;
}

/** In the air the wheels fold flat, outer face down, and lift on a ring of light between five broad spokes. */
function rings(m: Mesh) {
  for (const { z, r } of axles)
    both(side => {
      const tip = 0.46, c = Math.cos(tip), s = Math.sin(tip), hub: XYZ = [half(z) - 0.075, 0.145, swept(half(z), z)];
      // `down` runs along the axle, which leans out so the face can be seen from the pavement.
      const at = (q: number, a: number, down: number): XYZ => {
        const x = q * Math.cos(a);
        return side([hub[0] + x * c + down * s, hub[1] + x * s - down * c, hub[2] + q * Math.sin(a)]);
      };
      const lathe = (color: number, profile: readonly (readonly [q: number, down: number])[], sides = 32) => {
        for (let j = 1; j < profile.length; j++) {
          const [q, d] = profile[j - 1]!, [p, e] = profile[j]!;
          const o = at(0, 0, 0), way = (a: number): XYZ => {
            const n = at(e - d, a, q - p);
            return [n[0] - o[0], n[1] - o[1], n[2] - o[2]];
          };
          for (let i = 0; i < sides; i++) {
            const a = (turn * i) / sides, b = (turn * (i + 1)) / sides;
            m.face(color, at(q, a, d), at(q, b, d), at(p, b, e), at(p, a, e), [way(a), way(b), way(b), way(a)]);
          }
        }
      };
      const rim = r * 0.74;
      m.material = rubber;
      lathe(black, [[rim, -0.05], [r * 0.93, -0.052], [r, -0.036], [r, 0.036], [r * 0.93, 0.052], [rim, 0.05]]);
      m.material = plating;
      lathe(0xc9cdd0, [[rim, 0.05], [rim - 0.005, 0.054], [rim - 0.012, 0.046], [rim - 0.014, -0.03]]);
      lathe(0x1c1f22, [[rim, -0.05], [0.001, -0.05]], 20);
      m.material = lamp;
      m.intensity = 0.85;
      lathe(lift, [[rim - 0.014, 0.034], [rim - 0.026, 0.03]]);
      m.intensity = 0.7;
      lathe(lift, [[rim - 0.026, 0.011], [0.03, 0.011]], 20);
      m.intensity = 1;
      // Turbine blades show between the spokes, and a brace carries the ring from the arch.
      m.material = plating;
      for (let i = 0; i < 14; i++) {
        const q = (turn * i) / 14;
        m.face(0x3d4246, at(0.035, q, 0.014), at(rim - 0.03, q + 0.1, 0.018), at(rim - 0.03, q + 0.26, 0.028), at(0.035, q + 0.2, 0.022));
      }
      for (const q of [0.6, 2.54]) rod(m, at(r * 0.98, q, -0.02), side([0.3, 0.27, hub[2] + 0.1 * Math.cos(q)]), 0.012, 0x6d7478, 0.014, 7);
      m.material = plating;
      for (let i = 0; i < 5; i++) {
        const from = (turn * (i + 0.5)) / 5;
        const petal = (k: number, edge: number, d: number) => {
          const q = 0.02 + (rim - 0.032) * k, wide = 0.2 + 0.15 * Math.sin(Math.PI * clamp(k * 0.9 + 0.12));
          return at(q, from + edge * wide * (k < 0.15 ? 1.6 : 1), d);
        };
        for (let j = 0; j < 4; j++) {
          const [p, q] = [j / 4, (j + 1) / 4], deep = (k: number) => 0.046 - 0.018 * k;
          m.face(0x2a2d30, petal(p, -1, deep(p)), petal(q, -1, deep(q)), petal(q, 1, deep(q)), petal(p, 1, deep(p)));
          for (const e of [-1, 1]) m.face(alloy, petal(p, e, deep(p)), petal(q, e, deep(q)), petal(q, e, 0.014), petal(p, e, 0.014));
        }
      }
      lathe(alloy, [[0.034, 0.03], [0.03, 0.055], [0.02, 0.06], [0.001, 0.06]], 16);
      // The arm it folds on.
      m.material = plating;
      rod(m, at(0, 0, -0.05), side([0.2, 0.2, hub[2]]), 0.02, 0x3a3e42, 0.026, 8);
    });
}

/** A rear-engined coupe after the one from Stuttgart, 4.5 m long and 1.3 m high, that has given up on roads. Its nose points along +z. */
function build(m: Mesh) {
  shell(m);
  house(m);
  engine(m);
  trim(m);
  face(m);
  rump(m);
  rings(m);
  belly(m);
  m.material = 0;
  m.intensity = 1;
}

/** Model units each second: 27 km/h, a cruise to be seen in. */
const pace = 3.8;
const radius = 4.5, straight = 24;
/** Half a lap's turn, its curvature eased in and out so the car rolls into it as a pilot would. */
const bendOut = (() => {
  const ease01 = (u: number) => ease(0, 0.24, u) * ease(1, 0.76, u), steps = 240;
  const total = span(0, 1, steps).reduce((sum, u) => sum + ease01(u), 0) / steps, length = (Math.PI * radius * 1) / total;
  const points: { x: number; z: number; turned: number; curve: number }[] = [{ x: 0, z: 0, turned: 0, curve: 0 }];
  for (let i = 1; i <= steps; i++) {
    const last = points[i - 1]!, curve = ease01((i - 0.5) / steps) / radius, step = length / steps, turned = last.turned + curve * step, middle = (last.turned + turned) / 2;
    points.push({ x: last.x + Math.cos(middle) * step, z: last.z + Math.sin(middle) * step, turned, curve: ease01(i / steps) / radius });
  }
  const scale = Math.PI / points.at(-1)!.turned;
  return { length, points: points.map(p => ({ ...p, turned: p.turned * scale })), wide: points.at(-1)!.z };
})();
const lap = 2 * (straight + bendOut.length);
const low = { z: 4.25, y: 1.5 }, high = 3.6;

/** Down the avenue over the eastbound lane, out over the quay, and back above the walk. */
export function cruise(seconds: number): Pose {
  const along = (((seconds * pace + 9) % lap) + lap) % lap, back = along >= lap / 2, s = back ? along - lap / 2 : along;
  let x = s - straight / 2, z = 0, turned = 0, curve = 0;
  if (s > straight) {
    const at = ((s - straight) / bendOut.length) * (bendOut.points.length - 1), i = Math.min(bendOut.points.length - 2, Math.floor(at)), t = at - i, a = bendOut.points[i]!, b = bendOut.points[i + 1]!;
    const mix = (k: keyof typeof a) => a[k] + (b[k] - a[k]) * t;
    [x, z, turned, curve] = [straight / 2 + mix("x"), mix("z"), mix("turned"), mix("curve")];
  }
  // It climbs through the first turn and sinks through the second.
  const k = s > straight ? (s - straight) / bendOut.length : 0, rise = ease(0, 1, back ? 1 - k : k), slope = ((back ? -1 : 1) * 6 * k * (1 - k) * (high - low.y)) / bendOut.length;
  return {
    x: back ? -x : x,
    z: low.z + (back ? bendOut.wide - z : z),
    heading: Math.PI / 2 - turned - (back ? Math.PI : 0),
    altitude: low.y + (high - low.y) * rise + 0.03 * Math.sin(seconds * 1.1),
    bank: Math.atan((pace ** 2 * curve) / gravity),
    pitch: -Math.atan(slope),
  };
}

/** Carries points from the car to the world, however it leans. */
const frame = new Mesh(1);
/** Its headlamps, and the glow each ring throws down, as the two ends and the widths of each. */
export function beams(seconds: number): Shaft[] {
  const { x, z, altitude, heading, bank, pitch } = cruise(seconds);
  frame.place(x, z, heading, altitude, bank, pitch);
  const at = (side: number, y: number, ahead: number): XYZ => frame.point(side, y, ahead);
  return [
    ...[-0.316, 0.316].map((side): Shaft => [at(side, 0.34, 1), at(side * 1.6, -0.5, 5.4), 0.05, 0.6, 0.15, true]),
    ...axles.flatMap(({ z: ahead }) => [-1, 1].map((side): Shaft => [at(side * 0.42, 0.1, ahead), at(side * 0.5, -0.75, ahead), 0.1, 0.2, 0.4, false])),
  ];
}

export const flyline: RigidBody & { pilot: Flyer } = {
  build,
  pose: cruise,
  pilot: {
    kind: "skiff",
    color: "#ff9a5c",
    cockpit: canopy,
    // 245 km/h, or 458 with the boost held.
    cruise: 34,
    airspace: { start: [-30, 7, 5], toward: [30, 9, 5], radius: 235, ceiling: 330, floor: () => 2.1, solid: (x, y, z) => occupied(x, y, z, 1.5) },
  },
};
