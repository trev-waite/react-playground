import { rod, slab, stroke, turn } from "./craft";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";

const { lacquer, carbon, plating, rubber, lamp, cloth, tint } = materials;

const body = 0x8a2cff, black = 0x0d0e10, tire = 0x0c0d0e, alloy = 0x7c8084, accent = 0xff4a1a;
const ice = 0xdff3ff, cyan = 0x22dcff, tail = 0xff1a10;

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const ease = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bell = (v: number, at: number, wide: number) => Math.exp(-(((v - at) / wide) ** 2));

/** A curve through these points that never overshoots them (Fritsch and Carlson, 1980). */
function through(...keys: readonly (readonly [at: number, value: number])[]) {
  const n = keys.length, rise = keys.slice(1).map(([x, y], i) => (y - keys[i]![1]) / (x - keys[i]![0]));
  const slope = keys.map((_, i) => {
    const a = rise[i - 1], b = rise[i];
    if (a === undefined || b === undefined) return a ?? b!;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x: number) => {
    let i = 0;
    while (i < n - 2 && x > keys[i + 1]![0]) i++;
    const [x0, y0] = keys[i]!, [x1, y1] = keys[i + 1]!, h = x1 - x0, t = clamp((x - x0) / h), u = 1 - t;
    return u * u * (1 + 2 * t) * y0 + t * t * (3 - 2 * t) * y1 + h * t * u * (u * slope[i]! - t * slope[i + 1]!);
  };
}

/** Half the car's width at the shoulder, the shoulder's height, and the height along the middle, from tail to nose. */
const half = through([-1.13, 0.452], [-1.02, 0.49], [-0.86, 0.515], [-0.675, 0.52], [-0.42, 0.494], [-0.14, 0.462], [0.15, 0.458], [0.42, 0.482], [0.7, 0.502], [0.9, 0.482], [1.05, 0.438], [1.17, 0.392]);
const shoulder = through([-1.13, 0.352], [-0.9, 0.384], [-0.675, 0.398], [-0.42, 0.362], [-0.15, 0.3], [0.15, 0.28], [0.42, 0.292], [0.56, 0.342], [0.7, 0.362], [0.82, 0.348], [0.93, 0.296], [1.05, 0.222], [1.17, 0.156]);
const middle = through([-1.13, 0.372], [-0.9, 0.366], [-0.6, 0.352], [0.3, 0.3], [0.56, 0.288], [0.72, 0.268], [0.9, 0.232], [1.05, 0.188], [1.17, 0.162]);
const sill = through([-1.13, 0.1], [-0.9, 0.072], [0.9, 0.066], [1.17, 0.07]);

const axles = [{ z: 0.7, r: 0.168, wide: 0.132, steer: -0.3 }, { z: -0.675, r: 0.182, wide: 0.17, steer: 0 }] as const;
const gap = 0.015;
/** Where the body ends above a wheel, or along the sill. */
function hem(z: number) {
  for (const axle of axles) {
    const far = Math.abs(z - axle.z), reach = axle.r + gap;
    if (far < reach - 1e-6) return axle.r + Math.sqrt(reach * reach - far * far);
  }
  return sill(z);
}
/** Nose and tail sweep back toward their corners, as they do on anything drawn in plan. */
const swept = (x: number, z: number) => z - x * x * (1.15 * ease(0.88, 1.17, z) - 0.55 * ease(-0.88, -1.13, z));

/** Half the width of the glasshouse where it meets the body, and the line of its roof. */
const waist = through([-1.02, 0], [-0.98, 0.13], [-0.8, 0.235], [-0.55, 0.32], [-0.25, 0.372], [0.05, 0.388], [0.3, 0.372], [0.46, 0.318], [0.57, 0.205], [0.625, 0]);
const roof = through([-1.02, 0.366], [-0.8, 0.43], [-0.55, 0.5], [-0.3, 0.548], [-0.06, 0.563], [0.12, 0.535], [0.32, 0.442], [0.5, 0.34], [0.625, 0.277]);

/** The body seen from above: a raised panel down the bonnet, a valley either side, and a crest over each wheel. */
function deck(x: number, z: number) {
  const t = Math.abs(x) / half(z);
  const crest = 0.02 * bell(z, 0.68, 0.2) + 0.022 * bell(z, -0.68, 0.28);
  const panel = 0.011 * ease(0.43, 0.38, t + 0.16 * ease(0.6, 1.17, z)) * ease(0.5, 0.62, z) * ease(1.17, 1.02, z);
  return middle(z) + (shoulder(z) - middle(z)) * t ** 2.4 + crest * bell(t, 0.78, 0.17) + panel;
}
/** The flank, by how far up it a point is: tucked in over the door, drawn out again along the sill. */
function flank(y: number, z: number) {
  const low = sill(z), h = (y - low) / (shoulder(z) - low);
  const door = ease(0.5, 0.24, z) * ease(-0.62, -0.3, z), wheels = bell(z, 0.7, 0.24) + bell(z, -0.675, 0.27);
  const round = 0.02 * clamp((h - 0.8) / 0.2) ** 2;
  return half(z) - round - 0.05 * door * bell(h, 0.42, 0.26) - 0.02 * (1 - wheels) * ease(0.5, 0.05, h) + 0.022 * door * ease(0.2, 0.02, h);
}
/** A power that carries on through zero, so a normal can be taken right at the edge of a curve. */
const signed = (v: number, power: number) => Math.sign(v) * Math.abs(v) ** power;
/** The glasshouse by how far round it goes, from the body (0) to the roof's middle (1). */
function house(k: number, z: number): XYZ {
  const a = (k * turn) / 4, w = waist(z), low = deck(w, z) - 0.004, high = roof(z);
  return [w * signed(Math.cos(a), 0.8), low + (high - low) * signed(Math.sin(a), 0.92), z];
}

type Skin = (u: number, v: number) => XYZ;
const onDeck: Skin = (x, z) => [x, deck(x, z), swept(x, z)];
const onFlank: Skin = (y, z) => {
  const x = flank(y, z);
  return [x, y, swept(x, z)];
};
const onHouse: Skin = (k, z) => house(k, z);

function normal(skin: Skin, u: number, v: number): XYZ {
  const e = 0.003, a = skin(u - e, v), b = skin(u + e, v), c = skin(u, v - e), d = skin(u, v + e);
  const [px, py, pz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], [qx, qy, qz] = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
  const n: XYZ = [py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx], size = Math.hypot(...n) || 1;
  return [n[0] / size, n[1] / size, n[2] / size];
}
/** A point raised off a surface, on whichever side faces out of the car. */
function off(skin: Skin, u: number, v: number, lift: number): XYZ {
  const p = skin(u, v), n = normal(skin, u, v), out = n[0] * p[0] + n[1] * (p[1] - 0.16) < 0 ? -lift : lift;
  return [p[0] + n[0] * out, p[1] + n[1] * out, p[2] + n[2] * out];
}

/** Draws one half of the car, then the other. */
const both = (draw: (side: (p: XYZ) => XYZ, s: number) => void) => {
  for (const s of [1, -1]) draw(([x, y, z]) => [s * x, y, z], s);
};

/** A patch of a surface, drawn smooth on both sides of the car. `at` gives each row its own span. */
function panel(m: Mesh, color: number, skin: Skin, rows: readonly number[], at: (v: number) => readonly number[], lift = 0) {
  const grid = rows.map(v => at(v).map(u => ({ p: lift ? off(skin, u, v, lift) : skin(u, v), n: normal(skin, u, v) })));
  both(side => {
    for (let j = 1; j < grid.length; j++)
      for (let i = 1; i < grid[j]!.length; i++) {
        const [a, b, c, d] = [grid[j - 1]![i - 1]!, grid[j - 1]![i]!, grid[j]![i]!, grid[j]![i - 1]!];
        m.face(color, side(a.p), side(b.p), side(c.p), side(d.p), [side(a.n), side(b.n), side(c.n), side(d.n)]);
      }
  });
}

/** A line laid on a surface: a shut line, a strip of light, a stripe of paint. */
function inlay(m: Mesh, color: number, skin: Skin, path: readonly (readonly [u: number, v: number])[], wide: number, lift = 0.0026) {
  const steps = path.slice(1).flatMap(([u, v], i) => {
    const [u0, v0] = path[i]!, count = Math.max(1, Math.ceil(Math.hypot(u - u0, v - v0) / 0.025));
    return Array.from({ length: count }, (_, k) => [u0 + ((u - u0) * k) / count, v0 + ((v - v0) * k) / count] as const);
  });
  const points = [...steps, path.at(-1)!].map(([u, v]) => ({ p: off(skin, u, v, lift), n: normal(skin, u, v) }));
  const edges = points.map(({ p, n }, i) => {
    const a = points[Math.max(0, i - 1)]!.p, b = points[Math.min(points.length - 1, i + 1)]!.p;
    const d: XYZ = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], across: XYZ = [n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]];
    const k = wide / 2 / (Math.hypot(...across) || 1);
    return [[p[0] - across[0] * k, p[1] - across[1] * k, p[2] - across[2] * k], [p[0] + across[0] * k, p[1] + across[1] * k, p[2] + across[2] * k]] as [XYZ, XYZ];
  });
  both(side => {
    for (let i = 1; i < edges.length; i++) {
      const n = side(points[i]!.n), o = side(points[i - 1]!.n);
      m.face(color, side(edges[i - 1]![0]), side(edges[i - 1]![1]), side(edges[i]![1]), side(edges[i]![0]), [o, o, n, n]);
    }
  });
}

const span = (a: number, b: number, count: number) => Array.from({ length: count + 1 }, (_, i) => a + ((b - a) * i) / count);
/** Sections along the car, packed where a wheel arch bends. */
const sections = (() => {
  const arches = axles.flatMap(({ z, r }) => Array.from({ length: 15 }, (_, i) => z + (r + gap) * Math.cos((Math.PI * i) / 14)));
  const plain = span(-1.13, 1.17, 46).filter(v => axles.every(({ z, r }) => Math.abs(Math.abs(v - z) - r - gap) > 0.012));
  return [...new Set([...arches, ...plain])].sort((a, b) => a - b);
})();

function shell(m: Mesh) {
  m.material = lacquer;
  const across = [0, 0.16, 0.3, 0.36, 0.385, 0.41, 0.435, 0.47, 0.56, 0.64, 0.7, 0.76, 0.82, 0.88, 0.94, 0.98, 1];
  panel(m, body, onDeck, sections, z => across.map(t => Math.max(t * half(z), waist(clamp(z, -1.02, 0.625)))));
  const rows = (low: number, z: number) => [0, 0.07, 0.15, 0.25, 0.36, 0.47, 0.58, 0.69, 0.8, 0.87, 0.94, 1].map(k => low + (shoulder(z) - low) * k);
  panel(m, body, onFlank, sections, z => rows(hem(z), z));
  // The body runs down to the sill beside an arch, not across to it.
  for (const { z: at, r } of axles)
    for (const s of [-1, 1]) {
      const edge = at + s * (r + gap);
      panel(m, body, onFlank, [edge, edge + s * 0.004], z => span(sill(z), r, 4));
    }
  m.material = rubber;
  for (const { z: at, r, wide } of axles)
    both(side => {
      // A dark lip and the liner behind it.
      const rim = (i: number, x: number, by = 0): XYZ => {
        const a = Math.PI * (-0.12 + (1.24 * i) / 20), z = at + (r + gap + by) * Math.cos(a), y = Math.max(0.07, r + (r + gap + by) * Math.sin(a));
        // The bonnet dips between the wings, so the liner dips under it.
        return [x, x > 0.1 && x < 0.44 ? Math.min(y, deck(x, z) - 0.008) : y, swept(0.46, z)];
      };
      const edge = (i: number, by: number) => {
        const [, y, z] = rim(i, 0, by);
        return flank(Math.max(y, sill(z)), clamp(z, at - r - gap, at + r + gap));
      };
      for (let i = 0; i < 20; i++) {
        m.face(black, side(rim(i, edge(i, 0) + 0.003, 0.012)), side(rim(i + 1, edge(i + 1, 0) + 0.003, 0.012)), side(rim(i + 1, edge(i + 1, 0) + 0.004)), side(rim(i, edge(i, 0) + 0.004)));
        m.face(black, side(rim(i, edge(i, 0) + 0.004)), side(rim(i + 1, edge(i + 1, 0) + 0.004)), side(rim(i + 1, 0.5 - wide - 0.06)), side(rim(i, 0.5 - wide - 0.06)));
        m.face(black, side(rim(i, 0.5 - wide - 0.06)), side(rim(i + 1, 0.5 - wide - 0.06)), side([0.5 - wide - 0.06, r, at]));
      }
    });
  m.material = carbon;
  for (const [x, z, w, d] of [[0, 0, 0.6, 2.1], [0.36, 0.02, 0.17, 0.96], [-0.36, 0.02, 0.17, 0.96]] as const) m.box(x, 0.052, z, w, 0.016, d, black);
}

/** Shut lines, vents, intakes, the sill blades and everything else set into the panels. */
function trim(m: Mesh) {
  m.material = rubber;
  const shut = 0.0052;
  const up = (z: number, a: number, b: number, lean = 0) => span(a, b, 5).map(k => [sill(z) + (shoulder(z) - sill(z)) * k, z + lean * (k - a)] as const);
  inlay(m, black, onFlank, up(0.42, 0.14, 1, -0.05), shut);
  inlay(m, black, onFlank, up(-0.16, 0.14, 1, -0.07), shut);
  inlay(m, black, onFlank, span(0.42, -0.16, 8).map(z => [sill(z) + (shoulder(z) - sill(z)) * 0.14, z] as const), shut);
  inlay(m, black, onDeck, [[0.37, 0.37], [0.45, 0.37]], shut);
  inlay(m, black, onDeck, [[0.37, -0.23], [0.455, -0.23]], shut);
  // The bonnet's edge, from the windscreen down to the nose.
  inlay(m, black, onDeck, [[0.3, 0.52], [0.315, 0.62], [0.285, 0.86], [0.24, 1.03], [0, 1.06]], shut);
  inlay(m, black, onDeck, [[0.26, -1], [0.4, -0.96], [0.44, -0.5]], shut);

  // Two nostrils let air from under the nose out over the bonnet.
  m.material = rubber;
  for (let i = 0; i < 6; i++) panel(m, black, onDeck, [0.75 + i * 0.026, 0.772 + i * 0.026], z => span(0.055 + 0.08 * (0.9 - z), 0.17, 4), 0.0018);
  m.material = carbon;
  for (let i = 0; i < 6; i++) inlay(m, 0x1a1c1f, onDeck, [[0.06 + 0.08 * (0.888 - 0.75 - i * 0.026), 0.751 + i * 0.026], [0.17, 0.751 + i * 0.026]], 0.006, 0.005);
  // Gills over the front wheels.
  for (let i = 0; i < 6; i++) {
    const z = 0.6 + i * 0.034;
    m.material = rubber;
    inlay(m, black, onDeck, [[0.335, z], [0.43, z - 0.014]], 0.017);
    m.material = lacquer;
    inlay(m, body, onDeck, [[0.337, z + 0.01], [0.428, z - 0.004]], 0.005, 0.006);
  }

  // The intake ahead of each back wheel, with blades across it.
  m.material = rubber;
  const mouth = (z: number): readonly [number, number] => {
    const k = (z + 0.455) / 0.25, h = shoulder(z) - sill(z);
    return [sill(z) + h * (0.3 + 0.1 * k), sill(z) + h * (0.86 - 0.34 * k ** 1.6)];
  };
  panel(m, black, onFlank, span(-0.455, -0.205, 8), z => span(...mouth(z), 5), 0.002);
  m.material = carbon;
  for (let i = 0; i < 4; i++) {
    const z = -0.43 + i * 0.052, [low, high] = mouth(z);
    both(side => {
      const at = (y: number, lift: number, dz: number): XYZ => off(onFlank, y, z + dz, lift);
      for (let k = 0; k < 4; k++) {
        const [a, b] = [low + ((high - low) * k) / 4, low + ((high - low) * (k + 1)) / 4];
        m.face(0x202327, side(at(a, 0.003, 0.012)), side(at(b, 0.003, 0.012)), side(at(b, 0.019, -0.012)), side(at(a, 0.019, -0.012)));
      }
    });
  }
  m.material = lamp;
  m.intensity = 0.5;
  inlay(m, cyan, onFlank, span(-0.45, -0.21, 6).map(z => [mouth(z)[1] + 0.004, z] as const), 0.005, 0.003);
  m.intensity = 1;

  // Sill blades, kicked up at the back.
  m.material = carbon;
  both(side => {
    const at = (z: number, lift: number, y: number): XYZ => [flank(sill(z) + 0.01, z) + lift, y, z];
    const zs = span(-0.45, 0.47, 14);
    for (let i = 1; i < zs.length; i++) {
      const [a, b] = [zs[i - 1]!, zs[i]!], lip = (z: number) => 0.062 + 0.045 * ease(-0.3, -0.45, z);
      const rings = (z: number): XYZ[] => [at(z, -0.02, 0.072), at(z, 0.026, lip(z) + 0.004), at(z, 0.028, lip(z) - 0.008), at(z, -0.02, 0.05)];
      const [p, q] = [rings(a), rings(b)];
      for (let k = 1; k < 4; k++) m.face(black, side(p[k - 1]!), side(q[k - 1]!), side(q[k]!), side(p[k]!));
    }
  });
  // Light thrown down onto the road from under each sill.
  m.material = lamp;
  m.intensity = 0.62;
  both(side => {
    const zs = span(-0.44, 0.46, 10), at = (z: number, x: number): XYZ => [flank(sill(z) + 0.01, z) + x, 0.047, z];
    for (let i = 1; i < zs.length; i++) m.face(cyan, side(at(zs[i - 1]!, -0.006)), side(at(zs[i]!, -0.006)), side(at(zs[i]!, 0.012)), side(at(zs[i - 1]!, 0.012)));
  });
  m.intensity = 1;

  // Flush handles, each with a pilot light, then cameras on blades where mirrors would be.
  m.material = rubber;
  inlay(m, black, onFlank, [[0.236, -0.1], [0.233, 0]], 0.015, 0.002);
  m.material = lamp;
  m.intensity = 0.4;
  inlay(m, accent, onFlank, [[0.2361, -0.094], [0.2355, -0.076]], 0.004, 0.003);
  m.intensity = 1;
  both(side => {
    m.material = carbon;
    const root = (z: number): XYZ => [0.392, 0.31, z];
    const tip = (z: number): XYZ => [0.515, 0.356, z - 0.03];
    for (const [a, b] of [[0.4, 0.34], [0.34, 0.4]] as const) m.face(black, side(root(a)), side(root(b)), side(tip(b)), side(tip(a)));
    m.face(black, side([0.392, 0.302, 0.37]), side(root(0.4)), side(tip(0.4)), side([0.515, 0.35, 0.34]));
    const [x, y, z] = side([0.527, 0.345, 0.335]);
    m.material = lacquer;
    slab(m, x, y, z, 0.05, 0.026, 0.092, 0.018, body);
    m.material = lamp;
    m.intensity = 0.5;
    m.box(x, y + 0.008, z - 0.045, 0.03, 0.007, 0.006, cyan);
    m.intensity = 1;
  });

  // Two slashes of bare carbon lean back behind the front wheel.
  m.material = carbon;
  for (const [z, w] of [[0.392, 0.012], [0.352, 0.026]] as const) inlay(m, 0x16181a, onFlank, span(0.36, 0.84, 12).map(k => [sill(z) + (shoulder(z) - sill(z)) * k, z - 0.09 * (k - 0.36)] as const), w, 0.003);
}

function face(m: Mesh) {
  // Everything below the bonnet's edge hangs off one curve across the nose.
  const at = (x: number, y: number, out: number): XYZ => [x, y, swept(x, 1.17) + out];
  const xs = span(0, half(1.17), 12), lip = (x: number) => deck(x, 1.17);
  const band = (color: number, low: (x: number) => number, high: (x: number) => number, outLow: number, outHigh: number, from = 0, to = 12) =>
    both(side => {
      for (let i = from + 1; i <= to; i++) {
        const [a, b] = [xs[i - 1]!, xs[i]!], n = (x: number): XYZ => side([2.3 * x, 0.25, 1]);
        m.face(color, side(at(a, low(a), outLow)), side(at(b, low(b), outLow)), side(at(b, high(b), outHigh)), side(at(a, high(a), outHigh)), [n(a), n(b), n(b), n(a)]);
      }
    });
  m.material = lacquer;
  band(body, () => 0.1365, lip, 0.012, 0);
  m.material = rubber;
  band(black, () => 0.126, () => 0.1365, -0.014, 0.012);
  band(black, () => 0.052, () => 0.127, -0.03, -0.014);
  // One line of light runs the whole width of the nose, broken into cells.
  m.material = lamp;
  for (const [i, x] of span(0.012, 0.372, 30).entries()) {
    m.intensity = i % 10 === 9 ? 0.25 : 0.9;
    both(side => m.face(ice, side(at(x, 0.1268, 0.002)), side(at(x + 0.0105, 0.1268, 0.002)), side(at(x + 0.0105, 0.1342, 0.009)), side(at(x, 0.1342, 0.009))));
  }
  m.intensity = 1;
  // Headlamps: stacked projectors in the corners of the mouth, and a blade of light up each wing.
  both(side => {
    for (let i = 0; i < 4; i++) {
      const x = 0.246 + i * 0.034, z = swept(x, 1.17) - 0.018 - i * 0.002;
      m.material = plating;
      const [cx] = side([x, 0, 0]);
      slab(m, cx, 0.088, z, 0.031, 0.032, 0.026, 0.006, 0x1d2023);
      m.material = lamp;
      m.box(cx, 0.0945, z + 0.0128, 0.021, 0.019, 0.002, ice);
    }
    // A canard at each corner.
    m.material = carbon;
    const p = (x: number, z: number, h: number): XYZ => side([x, h, z]);
    m.face(black, p(0.4, 1.02, 0.1), p(0.472, 0.965, 0.106), p(0.468, 0.915, 0.122), p(0.42, 0.95, 0.114));
  });
  m.material = lamp;
  m.intensity = 0.95;
  inlay(m, ice, onDeck, [[0.366, 1.155], [0.398, 1.08], [0.428, 1.0], [0.44, 0.95]], 0.0065, 0.003);
  m.intensity = 1;
  // Slats across the mouth, a blade in body color, and the splitter underneath.
  m.material = carbon;
  for (const y of [0.066, 0.08, 0.094, 0.108]) band(0x1b1e21, () => y, () => y + 0.0045, -0.019, -0.019, 0, 7);
  m.material = lacquer;
  band(body, x => 0.06 + 0.05 * Math.max(0, x - 0.2), x => 0.0675 + 0.05 * Math.max(0, x - 0.2), 0.004, 0.006);
  m.material = carbon;
  both(side => {
    const edge = span(0, 0.452, 12), front = (x: number, out: number, y: number): XYZ => [x, y, swept(Math.min(x, 0.44), 1.17) + out];
    for (let i = 1; i < edge.length; i++) {
      const [a, b] = [edge[i - 1]!, edge[i]!];
      m.face(black, side(front(a, 0.032, 0.049)), side(front(b, 0.032, 0.049)), side(front(b, -0.16, 0.053)), side(front(a, -0.16, 0.053)));
      m.face(black, side(front(a, 0.032, 0.041)), side(front(b, 0.032, 0.041)), side(front(b, 0.032, 0.049)), side(front(a, 0.032, 0.049)));
      m.face(black, side(front(a, -0.16, 0.041)), side(front(b, -0.16, 0.041)), side(front(b, 0.032, 0.041)), side(front(a, 0.032, 0.041)));
    }
    for (const x of [0.16, 0.452]) {
      const z = swept(Math.min(x, 0.44), 1.17);
      m.face(black, side([x, 0.049, z + 0.03]), side([x, 0.049, z - 0.15]), side([x + 0.004, 0.1, z - 0.15]), side([x + 0.004, 0.066, z + 0.01]));
    }
  });
  badge(m, [0, 0.1455, 1.1865], 0.014, black, (u, v) => [u, v, 0]);
}

/** テラ, the maker's name, in strokes. */
function badge(m: Mesh, [x, y, z]: XYZ, size: number, color: number, turned: (u: number, v: number) => XYZ, r = size * 0.055) {
  const strokes: readonly (readonly (readonly [number, number])[])[] = [
    [[-0.95, 0.42], [-0.35, 0.42]], [[-1.1, 0.12], [-0.2, 0.12]], [[-0.62, 0.12], [-0.68, -0.2], [-0.92, -0.5]],
    [[0.3, 0.42], [1, 0.42]], [[0.22, 0.14], [1.08, 0.14], [1, -0.14], [0.8, -0.36], [0.48, -0.5]],
  ];
  for (const line of strokes)
    stroke(m, line.map(([u, v]) => {
      const [a, b, c] = turned(u * size, v * size);
      return [x + a, y + b, z + c];
    }), r, color, 4);
}

function rump(m: Mesh) {
  const at = (x: number, y: number, out: number): XYZ => [x, y, swept(x, -1.13) - out];
  const xs = span(0, half(-1.13), 12), lip = (x: number) => deck(x, -1.13);
  const band = (color: number, low: (x: number) => number, high: (x: number) => number, outLow: number, outHigh: number, from = 0, to = 12) =>
    both(side => {
      for (let i = from + 1; i <= to; i++) {
        const [a, b] = [xs[i - 1]!, xs[i]!], n = (x: number): XYZ => side([1.1 * x, 0.1, -1]);
        m.face(color, side(at(a, low(a), outLow)), side(at(b, low(b), outLow)), side(at(b, high(b), outHigh)), side(at(a, high(a), outHigh)), [n(a), n(b), n(b), n(a)]);
      }
    });
  m.material = lacquer;
  band(body, x => lip(x) - 0.042, lip, 0.014, 0);
  m.material = rubber;
  band(black, x => lip(x) - 0.046, x => lip(x) - 0.042, -0.012, 0.014);
  band(black, () => 0.15, x => lip(x) - 0.045, -0.014, -0.014);
  // The bumper: a bar in body color under the dark panel, then the diffuser.
  m.material = lacquer;
  const swoop = (x: number) => 0.122 + 0.085 * ease(0.14, 0.45, x) ** 1.2;
  band(body, x => 0.13 - 0.03 * ease(0.2, 0.45, x), swoop, 0.006, 0.018, 4);
  band(body, swoop, x => swoop(x) + 0.006, 0.018, -0.012, 4);
  m.material = carbon;
  for (let i = 0; i < 7; i++) band(0x1c1f22, () => 0.186 + i * 0.0125, () => 0.1905 + i * 0.0125, -0.008, -0.004, 0, 10);
  // Two lines of red right across, closed at the ends like a bracket, over a row of cells.
  m.material = lamp;
  const glow = (low: (x: number) => number, high: (x: number) => number, from: number, to: number) => band(tail, low, high, -0.006, -0.006, from, to);
  m.intensity = 0.85;
  glow(x => lip(x) - 0.062, x => lip(x) - 0.055, 0, 12);
  m.intensity = 0.5;
  glow(x => lip(x) - 0.088, x => lip(x) - 0.0845, 2, 12);
  m.intensity = 0.85;
  both(side => {
    for (let i = 0; i < 9; i++) {
      const x = 0.436 - i * 0.0125;
      m.face(tail, side(at(x, lip(x) - 0.083, -0.005)), side(at(x + 0.007, lip(x) - 0.083, -0.005)), side(at(x + 0.007, lip(x) - 0.064, -0.005)), side(at(x, lip(x) - 0.064, -0.005)));
    }
  });
  m.intensity = 0.7;
  badge(m, [0, lip(0) - 0.099, swept(0, -1.13) + 0.002], 0.021, tail, (u, v) => [-u, v, 0], 0.0016);
  m.intensity = 1;
  // Twin ducts, with the cores still hot inside.
  for (const s of [-1, 1]) {
    const z = -1.125, ring = (r: number, back: number): XYZ[] => Array.from({ length: 24 }, (_, i) => [s * 0.13 + r * 1.35 * Math.sin((turn * i) / 24), 0.222 + r * Math.cos((turn * i) / 24), z - back]);
    const rings = [ring(0.036, -0.01), ring(0.038, 0.012), ring(0.0345, 0.0145), ring(0.031, 0.008), ring(0.029, -0.03)];
    m.material = plating;
    for (let k = 1; k < rings.length; k++) for (let i = 0; i < 24; i++) m.face(k > 2 ? 0x1c1f22 : 0x9a9fa3, rings[k - 1]![i]!, rings[k - 1]![(i + 1) % 24]!, rings[k]![(i + 1) % 24]!, rings[k]![i]!);
    m.material = lamp;
    for (const [r, hue, power] of [[0.029, 0xff4a10, 0.26], [0.0145, 0xffb070, 0.5]] as const) {
      const rim = ring(r, r > 0.02 ? 0.0075 : 0.0085), [cx, cy, cz] = [s * 0.13, 0.222, rim[0]![2]];
      m.intensity = power;
      for (let i = 0; i < 24; i++) m.face(hue, [cx, cy, cz], rim[i]!, rim[(i + 1) % 24]!);
    }
    m.intensity = 1;
  }
  // The diffuser climbs from the floor, split by fins.
  m.material = carbon;
  both(side => {
    const ramp = (x: number, k: number): XYZ => [x, 0.055 + 0.07 * k * k, -0.9 - 0.235 * k + 0.5 * x * x * k];
    for (let i = 0; i < 6; i++) for (let k = 0; k < 4; k++) m.face(black, side(ramp(i * 0.07, k / 4)), side(ramp((i + 1) * 0.07, k / 4)), side(ramp((i + 1) * 0.07, (k + 1) / 4)), side(ramp(i * 0.07, (k + 1) / 4)));
    for (const x of [0.035, 0.12, 0.205, 0.29, 0.37]) {
      const [, y, z] = ramp(x, 1);
      for (const w of [-0.0025, 0.0025]) m.face(0x191b1e, side([x + w, 0.058, -0.92]), side([x + w, 0.04, z - 0.012]), side([x + w, y, z - 0.012]), side([x + w, y, z]));
      m.face(0x191b1e, side([x - 0.0025, 0.04, z - 0.012]), side([x + 0.0025, 0.04, z - 0.012]), side([x + 0.0025, y, z - 0.012]), side([x - 0.0025, y, z - 0.012]));
    }
  });
  m.material = lamp;
  m.intensity = 0.7;
  m.face(tail, [-0.026, 0.096, -1.149], [0.026, 0.096, -1.149], [0, 0.064, -1.149]);
  // Its plate, lit from above.
  m.material = cloth;
  m.intensity = 1;
  m.box(0, 0.12, -1.142, 0.17, 0.042, 0.006, 0xd9d6c8);
  m.material = rubber;
  for (const [i, tall] of [1, 0.6, 1, 0, 0.8, 1, 0.5, 1].entries()) if (tall) m.box(0.065 - i * 0.0185, 0.141 - 0.014 * tall, -1.1455, 0.011, 0.028 * tall, 0.002, 0x1f4a38);

  wing(m);
}

function wing(m: Mesh) {
  m.material = carbon;
  // One blade, turned down at the ends to meet the wings of the body.
  const xs = span(-0.478, 0.478, 24);
  const foil = (x: number): XYZ[] => {
    const k = Math.abs(x) / 0.478, drop = 0.05 * clamp((k - 0.72) / 0.28) ** 2, y = 0.482 - 0.012 * k * k - drop, z = -1.035 + 0.02 * k * k;
    return Array.from({ length: 12 }, (_, i) => {
      const a = (turn * i) / 12, c = Math.cos(a), thick = 0.0085 * Math.sin(a) * (1 - 0.55 * c), chord = 0.052 * (1 - 0.55 * clamp((k - 0.5) / 0.5) ** 2);
      return [x + Math.sign(x) * 0.006 * Math.sin(a) * ease(0.76, 1, k), y + thick - 0.27 * chord * c, z + chord * c];
    });
  };
  for (let i = 1; i < xs.length; i++) {
    const [p, q] = [foil(xs[i - 1]!), foil(xs[i]!)];
    for (let k = 0; k < 12; k++) m.face(black, p[k]!, q[k]!, q[(k + 1) % 12]!, p[(k + 1) % 12]!);
  }
  m.material = lamp;
  m.intensity = 0.8;
  const edge = xs.filter(x => Math.abs(x) < 0.36).map((x): XYZ => {
    const [, y, z] = foil(x)[6]!;
    return [x, y, z - 0.0015];
  });
  stroke(m, edge, 0.0022, tail, 4);
  m.intensity = 1;
  m.material = plating;
  for (const s of [-1, 1]) {
    // Swan necks hold it from above.
    const x = s * 0.2, neck: XYZ[] = [[x, deck(x, -0.95) - 0.004, -0.95], [x, 0.44, -0.92], [x, 0.489, -0.955], [x, 0.486, -1.02]];
    for (let i = 1; i < neck.length; i++) rod(m, neck[i - 1]!, neck[i]!, 0.0065, 0x33373b, 0.0065, 6);
  }
}

/** The pillars, the roof, the slatted cover over the engine and a sail either side of it. */
function hood(m: Mesh) {
  m.material = lacquer;
  // A hoop behind the seats, running forward along the edges of the roof to the foot of the windscreen.
  const hoop = (z: number) => 0.3 + 0.7 * ease(-0.22, -0.36, z);
  panel(m, body, onHouse, span(-0.4, -0.26, 5), () => span(0, 1, 14), 0.006);
  panel(m, body, onHouse, span(-0.26, 0.6, 20), z => span(hoop(z) + 0.18, hoop(z) + 0.27 + 0.09 * ease(0.1, -0.26, z), 2), 0.005);
  // A spine down the middle feeds the scoop behind it.
  panel(m, body, onHouse, span(-0.28, 0.06, 7), z => span(0.985 - 0.17 * ease(0.06, -0.24, z), 1, 2), 0.007);
  m.material = rubber;
  panel(m, black, onHouse, span(-0.408, -0.398, 1), () => span(0, 1, 14), 0.003);
  inlay(m, black, onHouse, span(-0.24, 0.5, 12).map(z => [0.02, z] as const), 0.012, 0.002);
  m.material = carbon;
  panel(m, black, onHouse, span(-1.0, -0.4, 10), () => span(0, 0.5, 5), 0);
  // Light from the drive shows between the slats.
  m.material = lamp;
  m.intensity = 0.2;
  panel(m, accent, onHouse, span(-0.88, -0.44, 8), z => span(0.72, 0.72 + 0.16 * ease(-0.95, -0.5, z), 1), -0.016);
  m.intensity = 1;
  m.material = rubber;
  panel(m, 0x08090a, onHouse, span(-1, -0.4, 8), () => span(0.5, 1, 4), -0.02);
  m.material = carbon;
  for (let i = 0; i < 9; i++) {
    const z = -0.43 - i * 0.062;
    both(side => {
      const at = (k: number, dz: number, lift: number) => side(off(onHouse, k, z + dz, lift));
      for (const [a, b] of [[0.46, 0.64], [0.64, 0.82], [0.82, 0.999]] as const) {
        m.face(0x17191c, at(a, 0, 0.006), at(b, 0, 0.006), at(b, -0.044, 0.001), at(a, -0.044, 0.001));
        m.face(0x17191c, at(a, -0.044, 0.001), at(b, -0.044, 0.001), at(b, -0.044, -0.006), at(a, -0.044, -0.006));
      }
    });
  }
  // Sails run back from the hoop to the haunches, clear of the engine cover.
  m.material = lacquer;
  both(side => {
    const zs = span(-0.3, -1.0, 12);
    const top = (z: number): XYZ => {
      const k = (z + 0.3) / -0.7;
      // It peels away from the glass, then stands clear.
      const [x, y] = house(0.56, z), free = ease(0, 0.55, k);
      return [Math.max(x + 0.008, 0.25) * (1 - free) + 0.378 * free, (y + 0.004) * (1 - free) + (0.49 - 0.088 * k) * free, z];
    };
    const foot = (z: number): XYZ => {
      const k = (z + 0.3) / -0.7, x = waist(-0.3) + 0.002 + (0.404 - waist(-0.3)) * ease(0, 0.6, k);
      return [x, deck(x, z) - 0.004, z];
    };
    for (let i = 1; i < zs.length; i++) {
      const [a, b] = [zs[i - 1]!, zs[i]!], inner = ([x, y, z]: XYZ): XYZ => [x - 0.016, y, z], n = side([0.86, 0.46, -0.12]), o = side([-0.9, 0.2, 0]);
      m.face(body, side(foot(a)), side(foot(b)), side(top(b)), side(top(a)), [n, n, n, n]);
      m.face(body, side(inner(foot(a))), side(inner(foot(b))), side(inner(top(b))), side(inner(top(a))), [o, o, o, o]);
      m.face(body, side(top(a)), side(top(b)), side(inner(top(b))), side(inner(top(a))));
    }
  });
}

function wheels(m: Mesh) {
  for (const { z, r, wide, steer } of axles)
    for (const s of [-1, 1]) {
      const c = Math.cos(steer), n = Math.sin(steer), x0 = s * (half(z) - wide / 2 - 0.012);
      /** A point `out` from the wheel's middle toward the kerb side, at a radius and an angle. */
      const at = (out: number, q: number, a: number): XYZ => {
        const x = s * out, w = q * Math.cos(a);
        return [x0 + x * c + w * n, r + q * Math.sin(a), z - x * n + w * c];
      };
      const lathe = (color: number, profile: readonly (readonly [out: number, q: number])[], sides = 40) => {
        for (let k = 1; k < profile.length; k++) {
          const [u, p] = profile[k - 1]!, [v, q] = profile[k]!;
          const way = (a: number): XYZ => {
            const o = at(0, 0, 0), e = at(p - q, v - u, a);
            return [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
          };
          for (let i = 0; i < sides; i++) {
            const a = (turn * i) / sides, b = (turn * (i + 1)) / sides;
            m.face(color, at(u, p, a), at(u, p, b), at(v, q, b), at(v, q, a), [way(a), way(b), way(b), way(a)]);
          }
        }
      };
      const e = wide / 2, rim = r * 0.735;
      m.material = rubber;
      lathe(tire, [[-e, rim], [-e - 0.003, r * 0.88], [-e + 0.014, r - 0.005], [-e + 0.03, r]]);
      const ribs = 4, tread = (2 * (e - 0.03)) / ribs;
      for (let i = 0; i < ribs; i++) {
        const a = -e + 0.03 + i * tread;
        lathe(tire, [[a, r], [a + tread - 0.008, r], [a + tread - 0.006, r - 0.006], [a + tread - 0.002, r - 0.006], [a + tread, r]], 32);
      }
      lathe(tire, [[e - 0.03, r], [e - 0.014, r - 0.005], [e + 0.003, r * 0.88], [e + 0.001, r * 0.79], [e - 0.003, rim]]);
      // Maker's ring on the sidewall, then the rim: a bright lip and a deep barrel.
      m.material = lacquer;
      lathe(0x2a2c2f, [[e + 0.0042, r * 0.845], [e + 0.0038, r * 0.825]]);
      m.material = plating;
      lathe(0xc9cdd0, [[e - 0.003, rim], [e + 0.003, rim - 0.003], [e + 0.001, rim - 0.01], [e - 0.01, rim - 0.013]]);
      lathe(0x25282b, [[e - 0.01, rim - 0.013], [e - 0.07, rim - 0.02], [-e + 0.02, rim - 0.02]], 28);
      // Brakes: a slotted disc and a caliper over its leading edge.
      lathe(0x8d9194, [[e - 0.07, r * 0.28], [e - 0.07, r * 0.56], [e - 0.085, r * 0.56]], 32);
      m.material = rubber;
      for (let i = 0; i < 18; i++) {
        const a = (turn * i) / 18;
        m.face(tire, at(e - 0.069, r * 0.33, a), at(e - 0.069, r * 0.33, a + 0.06), at(e - 0.069, r * 0.53, a + 0.24), at(e - 0.069, r * 0.53, a + 0.18));
      }
      lathe(tire, [[e - 0.075, r * 0.3], [e - 0.06, r * 0.26], [e - 0.06, 0.001]], 20);
      m.material = lacquer;
      const grip = (i: number, q: number, out: number) => at(out, q, (s > 0 ? 2.5 : 2.5) + i * 0.16);
      for (let i = 0; i < 5; i++) {
        m.face(accent, grip(i, r * 0.37, e - 0.052), grip(i + 1, r * 0.37, e - 0.052), grip(i + 1, r * 0.62, e - 0.052), grip(i, r * 0.62, e - 0.052));
        m.face(accent, grip(i, r * 0.62, e - 0.052), grip(i + 1, r * 0.62, e - 0.052), grip(i + 1, r * 0.62, e - 0.095), grip(i, r * 0.62, e - 0.095));
      }
      for (const i of [0, 5]) m.face(accent, grip(i, r * 0.37, e - 0.052), grip(i, r * 0.62, e - 0.052), grip(i, r * 0.62, e - 0.095), grip(i, r * 0.37, e - 0.095));
      // Ten blades sweep out from the hub like a turbine's, each twisted to draw air through the brake.
      m.material = plating;
      for (let i = 0; i < 10; i++) {
        const from = (turn * i) / 10, way = s;
        const blade = (k: number, edge: number, deep = 0) => {
          const q = r * 0.1 + (rim - 0.012 - r * 0.1) * k, a = from + way * (0.62 * k * k + edge * (0.3 - 0.17 * k));
          return at(e - 0.034 + 0.026 * k ** 1.5 - deep - 0.014 * edge, q, a);
        };
        for (let k = 0; k < 5; k++) {
          const [p, q] = [k / 5, (k + 1) / 5];
          m.face(i % 2 ? 0x1c1f22 : alloy, blade(p, 0), blade(q, 0), blade(q, 1), blade(p, 1));
          m.face(0x1c1f22, blade(p, 0), blade(q, 0), blade(q, 0, 0.018), blade(p, 0, 0.018));
          m.face(0x1c1f22, blade(p, 1), blade(q, 1), blade(q, 1, 0.014), blade(p, 1, 0.014));
        }
      }
      lathe(0x2b2f33, [[e - 0.036, r * 0.19], [e - 0.016, r * 0.17], [e - 0.012, r * 0.13], [e - 0.012, r * 0.07]], 18);
      m.material = lacquer;
      lathe(accent, [[e - 0.012, r * 0.1], [e - 0.002, r * 0.085], [e - 0.001, 0.0005]], 6);
      // A thread of light inside the lip.
      m.material = lamp;
      m.intensity = 0.42;
      lathe(cyan, [[e - 0.0115, rim - 0.0135], [e - 0.0125, rim - 0.0175]], 40);
      m.intensity = 1;
    }
}

/** What shows through the glass. */
function cabin(m: Mesh) {
  m.material = rubber;
  m.box(0, 0.07, 0.08, 0.72, 0.02, 0.94, 0x0a0b0c);
  m.box(0, 0.09, -0.36, 0.66, 0.22, 0.02, 0x0e1012);
  m.box(0, 0.31, -0.36, 0.44, 0.17, 0.02, 0x0e1012);
  for (const s of [-1, 1]) {
    m.face(0x101214, [s * 0.385, 0.08, -0.36], [s * 0.385, 0.08, 0.5], [s * 0.35, 0.3, 0.5], [s * 0.365, 0.3, -0.36]);
    // Seats: a bucket, bolsters and a headrest, with a stitched stripe.
    m.material = cloth;
    const x = s * 0.17;
    slab(m, x, 0.1, 0.03, 0.2, 0.06, 0.27, 0.03, 0x1b1d20);
    for (const e of [-0.088, 0.088]) slab(m, x + e, 0.13, 0.03, 0.034, 0.05, 0.25, 0.015, 0x2a2d31);
    for (let i = 0; i < 4; i++) slab(m, x, 0.15 + i * 0.066, -0.13 - i * 0.028, 0.186 - i * 0.012, 0.064, 0.052, 0.02, i % 2 ? 0x1b1d20 : 0x222529);
    for (const e of [-0.09, 0.09]) for (let i = 0; i < 3; i++) slab(m, x + e, 0.16 + i * 0.066, -0.11 - i * 0.028, 0.03, 0.062, 0.07, 0.014, 0x2a2d31);
    slab(m, x, 0.418, -0.245, 0.11, 0.056, 0.05, 0.02, 0x222529);
    m.box(x, 0.155, 0.168, 0.02, 0.006, 0.004, accent);
    for (let i = 0; i < 4; i++) m.box(x, 0.16 + i * 0.066, -0.101 - i * 0.028, 0.012, 0.05, 0.003, accent);
    m.material = rubber;
  }
  // The dash is one wing across the car, with a screen along it.
  m.material = carbon;
  const wave = (x: number, y: number, z: number): XYZ => [x, y + 0.016 * Math.cos(x * 9), z + 0.25 * x * x * -1];
  const xs = span(-0.35, 0.35, 14);
  for (let i = 1; i < xs.length; i++) {
    const [a, b] = [xs[i - 1]!, xs[i]!];
    m.face(0x141619, wave(a, 0.272, 0.5), wave(b, 0.272, 0.5), wave(b, 0.285, 0.33), wave(a, 0.285, 0.33));
    m.face(0x0c0d0f, wave(a, 0.285, 0.33), wave(b, 0.285, 0.33), wave(b, 0.22, 0.35), wave(a, 0.22, 0.35));
  }
  m.material = lamp;
  for (let i = 0; i < 26; i++) {
    const x = -0.315 + i * 0.0245, tall = 0.006 + 0.022 * Math.abs(Math.sin(i * 1.9) * Math.cos(i * 0.7));
    m.intensity = 0.3;
    m.face(i > 19 ? accent : cyan, wave(x, 0.244, 0.3385), wave(x + 0.018, 0.244, 0.3385), wave(x + 0.018, 0.244 + tall, 0.335), wave(x, 0.244 + tall, 0.335));
  }
  m.intensity = 0.34;
  m.box(0, 0.15, 0.1, 0.03, 0.004, 0.3, accent);
  for (const s of [-1, 1]) m.box(s * 0.36, 0.25, 0.06, 0.004, 0.005, 0.5, cyan);
  m.intensity = 1;
  m.material = rubber;
  m.box(0, 0.09, 0.06, 0.075, 0.056, 0.56, 0x121417);
  // A yoke, on the right.
  const yoke: XYZ[] = [[-0.24, 0.3, 0.262], [-0.255, 0.25, 0.248], [-0.235, 0.215, 0.24], [-0.105, 0.215, 0.24], [-0.085, 0.25, 0.248], [-0.1, 0.3, 0.262]];
  stroke(m, yoke, 0.0085, 0x1a1c1f, 6);
  rod(m, [-0.17, 0.215, 0.24], [-0.17, 0.25, 0.34], 0.014, 0x1a1c1f, 0.014, 8);
  slab(m, -0.17, 0.222, 0.244, 0.06, 0.04, 0.02, 0.008, 0x1a1c1f);
}

/** テラ 07: a mid-engined two-seater, 4.7 m long and 1.13 m high. Its nose points along +z. */
export function coupe(m: Mesh) {
  cabin(m);
  shell(m);
  trim(m);
  face(m);
  rump(m);
  hood(m);
  wheels(m);
  m.intensity = 1;
}

/** Its windows, which are seen through and so drawn last. */
export function glazing(m: Mesh) {
  m.material = tint;
  panel(m, 0x1a2a30, onHouse, [-0.27, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.38, 0.45, 0.51, 0.555, 0.59, 0.612, 0.624], () => span(0, 1, 12));
}
