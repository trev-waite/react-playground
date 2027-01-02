import { cayLight } from "./bakes/cayLight";
import { dice, disc, ring, rod, slab, stairs, strip, stroke, turn, turned } from "./craft";
import { Mesh, type XYZ } from "./mesh";
import type { AnimationView, Diorama } from "./scene";
import { moonlight, materials } from "./moonlight";

const { sand, sea, glass, bulb, halo, timber, straw, leaf, bark, reef, post, brass } = materials;
const cedar = 0x9a5136, honey = 0xd78e51, cream = 0xffda9a, lagoon = 0x288d87;
const sides = 160, edge = 12.4, bands = 14;

// Distance inland follows the same scalloped contour for the dune, surf and walking surface.
function shore(a: number) {
  return 8.85 + .44 * Math.sin(3 * a + .6) + .3 * Math.cos(5 * a + 2) + .13 * Math.sin(9 * a);
}
function inland(x: number, z: number) {
  return shore(Math.atan2(x, z / .72)) - Math.hypot(x, z / .72);
}
function ground(x: number, z: number) {
  const d = inland(x, z);
  const dune = .07 * Math.sin(1.2 * x + .9 * z) + .048 * Math.cos(2.3 * z - .4 * x) + .026 * Math.sin(2 * x - 2.6 * z);
  return .83 * Math.tanh(.35 * d) + dune * Math.min(1, Math.max(0, d * .52));
}
function island(m: Mesh) {
  m.material = reef;
  turned(m, [0, 0, 0], [[-1.42, 12.2], [-1.4, 12.34], [-1.32, 12.46], [-1.21, 12.5], [-.09, 12.5], [-.025, 12.48], [0, edge]], 0x073f59, sides);
  m.material = sea;
  strip(m, 0xffffff, lip, ring(0, 0, 0, edge - .08, edge - .08, sides));
  m.material = sand;
  let last: XYZ[] = [];
  let lower: XYZ[] = [];
  for (let j = 1; j <= 44; j++) {
    const rim: XYZ[] = [], normals: XYZ[] = [];
    for (let i = 0; i < sides; i++) {
      const a = turn * i / sides, r = (shore(a) + .9) * j / 44;
      const x = r * Math.sin(a), z = .72 * r * Math.cos(a);
      rim.push([x, ground(x, z), z]);
      normals.push([ground(x - .05, z) - ground(x + .05, z), .1, ground(x, z - .05) - ground(x, z + .05)]);
    }
    if (j === 1) disc(m, 0xffdda2, rim, [0, ground(0, 0), 0]);
    else for (let i = 0; i < sides; i++) {
      const k = (i + 1) % sides;
      m.face(0xffdda2, last[i]!, rim[i]!, rim[k]!, last[k]!, [lower[i]!, normals[i]!, normals[k]!, lower[k]!]);
    }
    last = rim;
    lower = normals;
  }
}

// Store signed distance in the red channel so the foam follows the displaced waterline.
const swell = Array.from({ length: bands + 1 }, (_, j) => Array.from({ length: sides }, (_, i) => {
  const a = turn * i / sides, x = Math.sin(a), z = Math.cos(a);
  const scale = Math.hypot(x, z / .72);
  const beach = shore(Math.atan2(x, z / .72));
  const r0 = (beach - .85) / scale;
  const u = j / bands;
  const r = r0 + (edge - .08 - r0) * u * (.39 + .61 * u);
  const d = r * scale - beach;
  return { p: [r * x, 0, r * z] as XYZ, phase: d * 2.65 + .68 * Math.sin(5 * a) + .32 * Math.cos(11 * a),
    cross: 3 * r * x + r * z + d, amplitude: (1 - u * u * u) * (.074 + .021 * Math.cos(8 * a)),
    color: Math.round(Math.min(1, (d + 1.2) / 12) * 255) << 16 };
}));
const breakers = swell.slice(1).flatMap((row, j) => row.map((b, i) => {
  const k = (i + 1) % sides;
  const a = swell[j]![i]!, c = row[k]!, e = swell[j]![k]!;
  return { color: [a.color, b.color, c.color, e.color] as const, a: a.p, b: b.p, c: c.p, e: e.p };
}));
const horizon = ring(0, 0, 0, 132, 132, sides);
const lip = ring(0, 0, 0, edge, edge, sides);
function surf(m: Mesh, t: number, _action?: number, view?: AnimationView) {
  m.material = sea;
  for (const row of swell) {
    for (const { p, phase, cross, amplitude } of row) {
      const u = phase + 1.17 * t;
      p[1] = amplitude * (.39 + Math.sin(u) + .23 * Math.sin(2 * u) + .28 * Math.sin(cross - .81 * t));
    }
  }
  for (const { color, a, b, c, e } of breakers) m.face(color, a, b, c, e);
  // The static background is cached while standing still. Keep the distant ripples in the moving pass.
  if (view && view !== "pilot" && view.inside) strip(m, 0xff0000, lip, horizon);
}

const colors = [0xff290c, 0xffb536, 0x0bef84, 0xffbf45, 0xff2121, 0x279bff, 0xffce6c];
const lean = (t: number) => -3.47 - 3.45 * t + 1.29 * t * t;
const girth = (t: number) => .245 + .162 * (1 - t) + .22 * Math.exp(-18 * t);
const height = (t: number) => .54 + 8.88 * t;
const bulbs: { point: XYZ; color: number }[] = [];
const wires: XYZ[][] = [];
function string(count: number, segments: number, path: (u: number) => XYZ) {
  const wire = Array.from({ length: count * segments + 1 }, (_, i) => path(i / (count * segments)));
  wires.push(wire);
  for (let i = segments; i < wire.length; i += segments) {
    bulbs.push({ point: wire[i]!, color: colors[bulbs.length % colors.length]! });
  }
}
string(58, 4, u => {
  const t = .063 + .895 * u, a = turn * 8.5 * u, r = girth(t) + .092;
  return [lean(t) + r * Math.sin(a), height(t), r * Math.cos(a)];
});
string(12, 3, u => [lean(.73) * (1 - u) + .04 * u, height(.73) * (1 - u) + 4.46 * u - 3.32 * u * (1 - u), .22 + 1.45 * u]);
for (const side of [-1, 1]) {
  string(15, 2, u => [3.1 + side * (6.12 * u - 3.06), 4.46 - .29 * Math.abs(Math.sin(turn * u)), -1.07 + side * 2.74]);
  string(13, 2, u => [3.1 + side * 3.06, 4.46 - .35 * Math.sin(Math.PI * u), -1.07 + side * (2.74 - 5.48 * u)]);
}

function lights(m: Mesh) {
  m.material = 0;
  for (const wire of wires) stroke(m, wire, .018, 0x30332a);
  for (const x of [.04, 6.16]) for (const z of [-3.81, 1.67])
    rod(m, [x, 4.46, z], [x, 4.92, z], .023, 0x30332a);
  for (const z of [-3.81, 1.67]) rod(m, [3.1, 4.46, z], [3.1, 4.84, z], .023, 0x30332a);
  for (const { point, color } of bulbs) {
    const [x, y, z] = point;
    m.material = 0;
    rod(m, point, [x, y - .087, z], .041, 0x624729, .055, 6);
    m.material = bulb;
    m.oval(x, y - .124, z, .086, .112, .086, color, 14, 8);
  }
}

// Composite after the surf so a light hanging in front of a wave keeps its halo.
const glow = new Mesh(32);
glow.material = halo;
glow.oval(0, 0, 0, 1, 1, 1, 0xffffff, 8, 3);
function halos(m: Mesh, _time: number, action: number) {
  if (action === 1) return;
  for (const { point: [x, y, z], color } of bulbs) {
    m.stamp(glow, x, y - .124, z, .54, (color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255);
  }
}

function palm(m: Mesh) {
  const random = dice(58);
  m.material = bark;
  let rim: XYZ[] = [], lower: XYZ[] = [];
  for (let j = 0; j <= 38; j++) {
    for (const [h, dr] of [[0, .021], [.22, 0], [.98, -.012]] as const) {
      const t = (j + h) / 39, r = girth(t) + dr;
      const row = ring(lean(t), height(t), 0, r, r, 20);
      for (const p of row) p[1] += .061 * Math.sin(4 * p[0] + p[2] + j * .32);
      const normals = row.map(([x, , z]): XYZ => [x - lean(t), (x - lean(t)) * (3.45 - 2.58 * t) / 8.88 + r * (h === 0 ? -.91 : .093), z]);
      const color = h === 0 ? 0x6b432f : h === .22 ? 0xd39b64 : 0xa76d45;
      for (let i = 0; i < rim.length; i++) {
        const k = (i + 1) % rim.length;
        m.face(color, rim[i]!, rim[k]!, row[k]!, row[i]!, [lower[i]!, lower[k]!, normals[k]!, normals[i]!]);
      }
      lower = normals;
      rim = row;
    }
  }
  m.material = leaf;
  // Each frond has a bowed spine and two ranks of folded, tapering leaflets.
  for (let i = 0; i < 19; i++) {
    const angle = i * 2.4 + .58, tier = i / 18;
    const length = 2.45 + 2.66 * tier + .54 * random();
    const lift = 3.6 - 2.52 * tier, fall = 1.24 + 2.09 * tier + .42 * random();
    const twist = (random() - .5) * 1.39;
    const spine = (t: number): XYZ => [length * t, lift * t * (2 - t) - fall * t * t, twist * t * t];
    m.place(lean(1), 0, angle, height(1) + .22 - .51 * tier);
    const color = [0x29966c, 0x4cba67, 0x148b68, 0x60ad50, 0x26965a][i % 5]!;
    for (let j = 0; j < 36; j++) {
      const t = j / 36;
      rod(m, spine(t), spine(t + 1 / 36), .073 - .06 * t, 0x89a141, .07 - .06 * t, 5);
      for (const sign of [-1, 1]) {
        const width = (.63 + .41 * tier) * Math.pow(Math.sin(Math.PI * (.04 + .95 * t)), .67) * (.76 + .41 * random());
        const drop = .33 + .39 * random() + sign * twist * .28;
        const point = (f: number, offset: number): XYZ => {
          const [x, y, z] = spine(t + offset / 36);
          return [x + width * f * (.42 + .63 * t), y + width * f * (.35 - .47 * t - drop * f) - Math.abs(offset) * .034, z + sign * width * f];
        };
        m.intensity = .77 + .31 * random();
        for (const s of [-1, 1]) {
          const a = point(0, 0), b = point(0, s * .65), c = point(.57, s * .5), d = point(.57, 0);
          m.face(color, a, b, c, d);
          m.face(color, d, c, point(1, 0));
        }
      }
    }
  }
  m.intensity = 1;
  m.place(0, 0);
  m.material = 0;
  for (let j = 0; j < 7; j++) {
    const a = turn * j / 7;
    m.oval(lean(1) + .438 * Math.sin(a), 9.1 - .17 * (j % 3), .438 * Math.cos(a), .268, .351, .268, j % 2 ? 0xaca633 : 0xa26326, 12, 8);
  }
}

function roof(m: Mesh) {
  const random = dice(405);
  m.material = straw;
  for (let i = 0; i < 4; i++) {
    const side = i % 2, count = side ? 78 : 90;
    m.place(3.1, -1.07, i * Math.PI / 2);
    // The four slopes meet along the hips and kick up slightly at the corners.
    const point = (u: number, t: number, h: number): XYZ => {
      const w = side ? 2.85 * t : 1.08 + 2.1 * t;
      return [w * u, 7.26 - 3.67 * t + .98 * t * t + .135 * u * u * t * t + h, side ? 1.08 + 2.1 * t : 2.85 * t];
    };
    for (let j = 0; j < 10; j++) {
      const t = j / 10;
      m.face(0x9a5b2d, point(-1, t, 0), point(-1, t + .1, 0), point(1, t + .1, 0), point(1, t, 0));
    }
    for (let layer = 0; layer < 7; layer++) {
      const steps = Math.ceil(count * (.46 + .54 * layer / 6));
      for (let j = 0; j < steps; j++) {
        const t = layer / 7, end = t + .157 + random() * .031;
        const u = (2 * j + 1) / steps - 1, w = 1.24 / steps;
        const v = u + (random() - .5) * .03;
        const color = [0xbd7d3e, 0xe6af61, 0xc58943, 0xd59b55, 0xedbb74][Math.floor(random() * 5)]!;
        const h = .114 + .055 * random();
        for (const s of [-1, 1]) {
          m.face(color, point(u, t, .09), point(u + s * w, t, .06), point(v + s * w, end, h - .061), point(v, end, h));
          m.face(0x9f5c32, point(v, end, h), point(v + s * w, end, h - .061), point(v + s * w, end, -.025), point(v, end, -.025));
        }
        if (layer === 6) {
          for (let k = 0; k < 3; k++) {
            const a = v + w * (random() * 2 - 1);
            rod(m, point(a, end - .12, .08), point(a + .014, end + .03 * random(), -.22 * random()), .033, color, .008, 4);
          }
        }
      }
    }
    rod(m, point(1, 0, .06), point(1, .5, -.07), .112, 0x946135, .11, 10);
    rod(m, point(1, .5, -.07), point(1, 1, -.12), .11, 0x946135, .087, 10);
  }
  m.place(3.1, -1.07);
  for (let i = -9; i <= 9; i++) {
    m.oval(i * .126, 7.31, 0, .135, .205, .212, 0xce9146, 10, 6);
  }
}

const porch = stairs(4, 2.905, .779, .385, .12, .42, .098);
function bungalow(m: Mesh) {
  m.place(3.1, -1.07);
  m.material = timber;
  for (const x of [-2.53, 0, 2.53]) for (const z of [-2.1, .74, 2.37]) {
    rod(m, [x, -.1, z], [x, 1.29, z], .149, cedar, .137, 12);
  }
  slab(m, 0, 1.04, .08, 5.64, .238, 5.04, .087, cedar);
  for (let j = 0; j < 18; j++) slab(m, 0, 1.27, -2.335 + j * .288, 5.79, .087, .28, .03, j % 3 ? honey : 0xc37842);
  m.material = post;
  for (const x of [-2.66, 2.66]) {
    for (const z of [-2.29, 2.44]) {
      rod(m, [x, 1.32, z], [x, 4.95, z], .11, honey, .104, 12);
      for (const y of [1.44, 4.09, 4.24]) turned(m, [x, y, z], [[0, .114], [.03, .141], [.112, .14], [.13, .114]], cedar, 12);
      for (const [dx, dz] of [[-Math.sign(x), 0], [0, -Math.sign(z)]] as const)
        rod(m, [x, 3.81, z], [x + dx * .74, 4.58, z + dz * .74], .068, cedar, .094, 10);
    }
    m.material = timber;
    rod(m, [x, 2.13, .97], [x, 2.13, 2.44], .068, honey, .068, 10);
    m.material = post;
    for (let j = 0; j < 5; j++) rod(m, [x, 1.33, 1.16 + j * .253], [x, 2.13, 1.16 + j * .253], .033, cream);
    const dir = Math.sign(x);
    m.material = timber;
    rod(m, [x, 2.13, 2.44], [dir * .98, 2.13, 2.44], .076, honey, .076, 10);
    m.material = post;
    for (let j = 0; j < 7; j++) {
      const a = dir * (1.01 + j * .236);
      rod(m, [a, 1.33, 2.44], [a, j ? 2.13 : 2.24, 2.44], j ? .034 : .081, cream);
    }
  }
  m.material = timber;
  for (let i = 0; i < porch.count; i++) {
    const z = porch.center(i) + 1.07;
    slab(m, 0, porch.bottom(i), z, 2.01, porch.thickness, porch.depth, .049, honey);
    for (const x of [-.81, .81]) m.box(x, .21, z, .13, porch.bottom(i) - .21, .17, cedar);
  }
  for (let i = 0; i < 4; i++) {
    m.material = timber;
    const w = i % 2 ? 1.61 : 2.44;
    m.place(3.1, -1.64, i * Math.PI / 2);
    const z = i % 2 ? 2.44 : 1.61;
    for (let j = 0; j < 15; j++) {
      m.box(0, 1.336 + j * .221, z, w * 2, .214, .108, j % 3 ? lagoon : 0x32988b);
    }
    for (const x of [-w, w]) m.box(x, 1.35, z, .13, 3.26, .14, honey);
    m.box(0, 4.44, z, 2 * w + .19, .18, .18, cedar);
    const windows = i ? [0] : [-1.54, 0, 1.54];
    for (const x of windows) {
      const door = i === 0 && x === 0;
      const width = door ? 1.22 : i ? 1.58 : 1.014, y = door ? 1.36 : 2.15;
      m.material = timber;
      if (door) {
        m.box(x, y, z + .079, width, 2.61, .096, cedar);
        for (const a of [-.258, .258]) slab(m, a, 1.5, z + .138, .44, .6, .06, .026, honey);
        m.material = post;
        for (const side of [-1, 1]) slab(m, side * .5, 1.39, z + .17, .166, 2.36, .087, .023, cedar);
        m.material = brass;
        slab(m, .502, 2.284, z + .222, .112, .313, .034, .018, 0xa6692e);
        rod(m, [.502, 2.44, z + .229], [.502, 2.44, z + .302], .031, 0xe5ac53, .037, 12);
        m.oval(.502, 2.44, z + .326, .067, .067, .061, 0xffc65c, 16, 10);
      }
      m.material = glass;
      m.box(x, 2.204, z + .148, door ? .84 : width - .1, 1.431, .042, 0xffb54c);
      m.material = post;
      for (const s of [-1, 1]) {
        m.box(x + s * width * .5, y, z + .152, .095, 3.86 - y, .135, honey);
        if (!door) {
          m.material = timber;
          const a = x + s * (width * .5 + .208);
          m.box(a, y, z + .095, .302, 1.64, .097, 0x174b4c);
          for (let j = 0; j < 11; j++) m.box(a, y + .046 + j * .143, z + .16, .287, .081, .048, lagoon, .36);
          m.material = post;
        }
      }
      m.material = timber;
      for (const v of [2.154, 3.64, 3.78]) slab(m, x, v, z + .155, width + .22, .091, .26, .032, honey);
      for (const v of [2.68, 3.16]) m.box(x, v, z + .19, width, .043, .049, cedar);
      m.material = post;
      m.box(x, 2.204, z + .195, .054, 1.44, .05, cedar);
    }
  }
  roof(m);
  m.place(0, 0);
}

function garden(m: Mesh) {
  const random = dice(334);
  for (const [x, z, size] of [[-4.52, -.19, .93], [-3.09, -.69, .68], [-3.85, .61, .5], [.11, -2.74, 1.18], [6.31, -.94, 1.12], [5.81, 1.46, .71], [4.17, -3.99, .86], [-6.41, -1.35, .51]] as const) {
    const y = ground(x, z);
    m.material = leaf;
    for (let i = 0; i < 27; i++) {
      const a = i * 2.4, h = (.27 + random()) * size, r = (1.43 - i / 25) * size;
      m.place(x, z, a, y - .13);
      const color = [0x238365, 0x96bb43, 0x45a358, 0x418443][i % 4]!;
      const point = (t: number, s: number): XYZ => [r * t, h * t * (2.5 - 1.62 * t) + .079 * Math.abs(s), s * .18 * size * Math.sin(t * Math.PI)];
      for (let j = 0; j < 5; j++) for (const s of [-1, 1]) {
        const u = j / 5, v = (j + 1) / 5;
        m.face(color, point(u, 0), point(u, s), point(v, s), point(v, 0));
      }
    }
    m.place(0, 0);
    m.material = 0;
    for (let j = 0; j < 10; j++) {
      const a = random() * turn, r = .085 + random() * .23;
      const u = x + Math.sin(a) * size, v = z + Math.cos(a) * size;
      m.oval(u, ground(u, v), v, r, r * .61, r * .81, j % 2 ? 0x967570 : 0xc99e79, 10, 6);
    }
  }
  for (let i = 0; i < 103; i++) {
    const a = i * 2.4, r = shore(a) - .72 - 1.64 * random(), x = r * Math.sin(a), z = r * .72 * Math.cos(a);
    const size = .033 + random() ** 3 * .124;
    m.place(x, z, a, ground(x, z));
    m.oval(0, 0, 0, size, size * .43, size * .71, i % 3 ? 0xf9dbab : 0xe48b60, 11, 6);
  }
  for (const [x, z, r] of [[-4.78, 3.37, .332], [1.52, 4.58, .228], [-.15, -4.91, .265]] as const) {
    const y = ground(x, z);
    for (let i = 0; i < 5; i++) {
      m.place(x, z, i * turn / 5 + x, y);
      const tip: XYZ = [r, .009, .041], root: XYZ = [0, r * .32, 0], ridge: XYZ = [r * .36, r * .23, 0];
      for (const s of [-1, 1]) {
        const base: XYZ = [r * .311, -.024, s * r * .237];
        m.face(0xf16832, root, [0, -.04, s * .087], base, ridge);
        m.face(0xff8c41, ridge, base, tip);
      }
    }
  }
  m.place(0, 0);
}

// In the shade of the palm.
const picnic = { x: -5.3, z: 2, turn: .07, long: 1.52, bench: .67 };
/** A plank table with a bench fixed to either side, laid for lunch. */
function lunch(m: Mesh) {
  const { x, z, turn: angle, long, bench } = picnic;
  m.place(x, z, angle, ground(x, z));
  m.material = timber;
  for (let i = -2; i <= 2; i++) slab(m, 0, .69, i * .146, long, .05, .136, .018, i % 2 ? honey : 0xc37842);
  for (const s of [-1, 1]) {
    for (const d of [-.067, .067]) slab(m, 0, .4, s * bench + d, long, .046, .124, .018, honey);
    // Each end is two crossed legs that go down into the sand, with a rail under the top and a longer one that carries the benches.
    const end = s * (long / 2 - .22);
    for (const way of [-1, 1]) rod(m, [end + way * .025, -.55, way * 1.02], [end + way * .025, .68, -way * .2], .038, cedar, .038, 8);
    m.box(end, .625, 0, .07, .065, .68, cedar);
    m.box(end, .335, 0, .075, .065, 1.56, cedar);
    rod(m, [end, .37, 0], [s * .08, .66, 0], .027, cedar, .027, 8);
  }
  // A woven basket of fruit with its handle up, two plates, and a coconut apiece to drink from.
  m.material = straw;
  const top = .74;
  turned(m, [.02, top, -.02], [[0, .001], [0, .13], [.03, .142], [.06, .139], [.09, .153], [.12, .15], [.15, .165], [.165, .172], [.17, .158], [.13, .14], [.125, .001]], 0xc58943, 20);
  stroke(m, Array.from({ length: 13 }, (_, i): XYZ => [.02 + .158 * Math.cos(Math.PI * i / 12), top + .16 + .17 * Math.sin(Math.PI * i / 12), -.02]), .012, 0x9a5b2d, 6);
  m.material = 0;
  for (const [u, v, r, color] of [[-.05, .03, .055, 0xf08a24], [.07, -.01, .05, 0xd8402c], [0, -.09, .052, 0xa9bf3c], [.02, .05, .045, 0xd8402c]] as const) m.oval(.02 + u, top + .15, -.02 + v, r, r * .94, r, color, 12, 8);
  for (const s of [-1, 1]) {
    const u = s * .43, v = s * .17;
    m.material = 0;
    turned(m, [u, top, v], [[0, .001], [.002, .075], [.018, .125], [.022, .122], [.008, .072], [.007, .001]], 0xf3ead6, 24);
    for (const [a, h, color] of [[0, .01, 0xe6af61], [.02, .03, 0x6fa84a], [-.01, .038, 0xd8402c], [0, .046, 0xe6af61]] as const)
      slab(m, u + a * .3, top + h, v, .125, h === .01 || h === .046 ? .022 : .01, .1, .016, color);
    m.material = bark;
    turned(m, [u - s * .2, top, v + s * .03], [[0, .03], [.02, .058], [.06, .075], [.1, .066], [.118, .05], [.112, .042], [.09, .001]], 0x7a4b2c, 18);
    m.material = 0;
    rod(m, [u - s * .2, top + .08, v + s * .03], [u - s * .2 + .035, top + .21, v + s * .05], .007, s > 0 ? 0xff4a3c : 0x2cc3b4, .007, 6);
  }
  m.place(0, 0);
}

export const cay: Diorama = {
  name: "Noël Cay",
  tint: "#ffbd68",
  triangles: 135000,
  camera: { yaw: .348, tilt: .357, centerY: 3.12, centerDepth: 0, focus: .016, frame: [28, 20.4] },
  art: moonlight, light: cayLight,
  action: {
    label: "Dim Christmas lights", reverseLabel: "Light up the island",
    icon: "M7 14c0-3-3-3-3-7a6 6 0 1 1 12 0c0 4-3 4-3 7ZM8 17h4M9 19h2M2 2l16 16",
    reverseIcon: "M7 14c0-3-3-3-3-7a6 6 0 1 1 12 0c0 4-3 4-3 7ZM8 17h4M9 19h2M8 7l2 2 2-2M10 9v5",
    target: [-4.95, 5.28, 0], radius: 1.54, duration: 1.36,
  },
  walk: {
    height: 1.47, speed: 1.86, start: [-2.54, 4.91], toward: [1.06, 3.58, -1.28],
    floor(x, z) {
      if (inland(x, z) < .31 || Math.hypot(x + 3.77, z) < .84) return;
      const c = Math.cos(picnic.turn), s = Math.sin(picnic.turn), u = x - picnic.x, v = z - picnic.z;
      if (Math.abs(c * u - s * v) < picnic.long / 2 + .25 && Math.abs(s * u + c * v) < picnic.bench + .38) return;
      const dx = Math.abs(x - 3.1);
      if (dx < 2.94 && z > -3.55 && z < 1.58) {
        if (z < .41 || dx > 2.39 || (z >= 1.29 && dx >= .92)) return;
        return 1.357;
      }
      if (dx < .96 && z >= 1.58) return Math.max(ground(x, z), porch.floor(z) ?? 0);
      return ground(x, z);
    },
  },
  build(m) {
    island(m);
    bungalow(m);
    palm(m);
    garden(m);
    lunch(m);
    lights(m);
  },
  mist: halos,
  animate: surf,
};
