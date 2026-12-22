import { Builder, type Rotor } from "./mesh";
import type { V3 } from "./vectors";

export function sphereMesh(d = 0.1) {
  const b = new Builder();
  const seg = 160,
    rings = seg / 2,
    r = d / 2;
  const p = (i: number, j: number): V3 => {
    const th = (Math.PI * j) / rings,
      ph = (2 * Math.PI * i) / seg;
    return [r * Math.sin(th) * Math.cos(ph), r * Math.cos(th), r * Math.sin(th) * Math.sin(ph)];
  };
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      if (j > 0) b.tri(p(i, j), p(i + 1, j), p(i + 1, j + 1), 0);
      if (j < rings - 1) b.tri(p(i, j), p(i + 1, j + 1), p(i, j + 1), 0);
    }
  return b.mesh(["Sphere"], false);
}

/**
 * Ahmed, Ramm and Faltin (1984): 1044 × 288 × 389 mm, 100 mm nose radii, 222 mm slant,
 * 50 mm ground clearance on four 30 mm stilts. Half body, z >= 0.
 */
export function ahmedMesh(slant: number) {
  const b = new Builder();
  const L = 1.044,
    H = 0.288,
    hw = 0.1945,
    R = 0.1,
    c = 0.05,
    ls = 0.222;
  const phi = (slant * Math.PI) / 180,
    xs = L - ls * Math.cos(phi);
  const stations: number[] = [];
  for (let i = 0; i <= 24; i++) stations.push(R * (1 - Math.cos((Math.PI / 2) * (i / 24))));
  for (let i = 1; i <= 8; i++) stations.push(R + ((xs - R) * i) / 8);
  for (let i = 1; i <= 4; i++) stations.push(xs + ((L - xs) * i) / 4);
  // Section corners: the nose rounds the top, bottom and side edges with the same radius.
  const ring = (x: number): V3[] => {
    let yb = c,
      yt = c + H,
      z = hw;
    if (x < R) {
      const r = Math.sqrt(Math.max(0, R * R - (R - x) ** 2));
      yb = c + R - r;
      yt = c + H - R + r;
      z = hw - R + r;
    }
    if (x > xs) yt = c + H - (x - xs) * Math.tan(phi);
    return [
      [x, yb, 0],
      [x, yb, z],
      [x, yt, z],
      [x, yt, 0],
    ];
  };
  // Parts follow Ahmed's drag split: nose, skin, slant and base.
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = ring(stations[i]!),
      n = ring(stations[i + 1]!);
    for (let k = 0; k < 3; k++) b.quad(a[k]!, a[k + 1]!, n[k + 1]!, n[k]!, stations[i + 1]! <= R ? 0 : k === 2 && stations[i]! >= xs - 1e-9 ? 2 : 1);
  }
  const f = ring(0),
    e = ring(L);
  b.quad(f[0]!, f[3]!, f[2]!, f[1]!, 0);
  b.quad(e[0]!, e[1]!, e[2]!, e[3]!, 3);
  for (const sx of [0.2, 0.67]) {
    const rings = [-0.02, c + 0.02].map(y =>
      Array.from({ length: 24 }, (_, i): V3 => [sx + 0.015 * Math.cos((i * Math.PI) / 12), y, 0.1635 + 0.015 * Math.sin((i * Math.PI) / 12)]),
    );
    b.loft(rings, 4);
    b.cap(rings[0]!, 4, false);
    b.cap(rings[1]!, 4, true);
  }
  return b.mesh(["Nose", "Skin", "Slant", "Base", "Stilts"], true);
}

// NACA 4-digit section, flipped so the suction side faces the road. Chord 1, leading edge at 0.
function foil(camber: number, at: number, thick: number, n = 28): [number, number][] {
  const upper: [number, number][] = [],
    lower: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const x = (1 - Math.cos((Math.PI * i) / n)) / 2;
    const t = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = x < at ? (camber / at ** 2) * (2 * at * x - x * x) : (camber / (1 - at) ** 2) * (1 - 2 * at + 2 * at * x - x * x);
    upper.push([x, -yc + t]);
    lower.push([x, -yc - t]);
  }
  return [...upper.reverse(), ...lower.slice(1, -1)];
}

// Extrude a section along z. `pose` places chord-normalised (x, y) points at a span station.
function wing(b: Builder, part: number, z0: number, z1: number, section: [number, number][], pose: (x: number, y: number, z: number) => V3, steps = 1) {
  const rings: V3[][] = [];
  for (let i = 0; i <= steps; i++) {
    const z = z0 + ((z1 - z0) * i) / steps;
    rings.push(section.map(([x, y]) => pose(x, y, z)));
  }
  b.loft(rings, part);
  b.cap(rings[0]!, part, false);
  b.cap(rings[steps]!, part, true);
}
// Places a chord-normalised section with its leading edge at `lead`, trailing edge raised by `deg`.
const element = (lead: V3, chord: number, deg: number) => (x: number, y: number, z: number): V3 => {
  const a = (deg * Math.PI) / 180;
  return [lead[0] + chord * (x * Math.cos(a) - y * Math.sin(a)), lead[1] + chord * (x * Math.sin(a) + y * Math.cos(a)), z];
};
/** A NACA 0012 wing of aspect ratio 6 at `deg` incidence, 200 mm chord. Half span, z >= 0. */
export function wingMesh(deg: number) {
  const b = new Builder();
  wing(b, 0, 0, 0.6, foil(0, 0.4, 0.12, 80), element([0, 0, 0], 0.2, -deg));
  return b.mesh(["Wing"], true);
}
function plate(b: Builder, part: number, x0: number, x1: number, y0: number, y1: number, z: number, t: number) {
  const ring = (zz: number): V3[] => [
    [x0, y0, zz],
    [x1, y0, zz],
    [x1, y1, zz],
    [x0, y1, zz],
  ];
  b.loft([ring(z - t / 2), ring(z + t / 2)], part);
  b.cap(ring(z - t / 2), part, false);
  b.cap(ring(z + t / 2), part, true);
}

const carParts = ["Body", "Front wing", "Floor", "Rear wing", "Beam wing", "Front tyres", "Rear tyres"];
const axles = { front: 0.9, rear: 4.5 };
/**
 * A generic open-wheel car in ground effect: 5.4 m long, 2.0 m wide, 3.6 m wheelbase.
 * `ride` is the throat clearance under the floor in metres. Half car, z >= 0.
 */
export function carMesh(ride: number) {
  const b = new Builder();
  // Body sections: x, bottom, top, chassis half-width, sidepod top, sidepod half-width.
  const st = [
    [0.0, 0.2, 0.25, 0.04, 0.22, 0.04],
    [0.4, 0.17, 0.33, 0.1, 0.25, 0.1],
    [1.0, 0.1, 0.48, 0.17, 0.3, 0.17],
    [1.6, 0.07, 0.6, 0.24, 0.4, 0.24],
    [2.0, 0.06, 0.7, 0.24, 0.55, 0.42],
    [2.45, 0.06, 0.96, 0.21, 0.58, 0.56],
    [3.2, 0.06, 0.86, 0.17, 0.45, 0.44],
    [3.9, 0.08, 0.6, 0.13, 0.3, 0.24],
    [4.5, 0.12, 0.44, 0.1, 0.32, 0.1],
    [4.95, 0.2, 0.34, 0.05, 0.3, 0.05],
  ];
  const section = ([x, yb, yt, wc, ys, wp]: number[]): V3[] => {
    const r = Math.min(0.05, (yt! - yb!) / 4);
    const out: V3[] = [];
    const arc = (cz: number, cy: number, rad: number, a0: number, a1: number) => {
      for (let i = 0; i <= 4; i++) {
        const a = a0 + ((a1 - a0) * i) / 4;
        out.push([x!, cy + rad * Math.sin(a), cz + rad * Math.cos(a)]);
      }
    };
    out.push([x!, yt!, 0]);
    arc(wc! - r, yt! - r, r, Math.PI / 2, 0);
    // Without a sidepod its six points collapse onto the chassis corner so every ring lofts alike.
    if (wp! > wc! + 0.02) {
      out.push([x!, ys! + r, wc!]);
      arc(wp! - r, ys! - r, r, Math.PI / 2, 0);
    } else for (let i = 0; i < 6; i++) out.push([x!, Math.min(ys!, yt! - r), wc!]);
    const w = Math.max(wc!, wp!);
    arc(w - r, yb! + r, r, 0, -Math.PI / 2);
    out.push([x!, yb!, 0]);
    return out;
  };
  const rings = st.map(section);
  b.loft(rings, 0, false);
  b.cap(rings[0]!, 0, false);
  b.cap(rings[rings.length - 1]!, 0, true);
  // Floor: plate with a venturi underside, throat at `ride`, rising through the diffuser.
  const under = (x: number) => {
    if (x < 2.2) return 0.11 + (ride - 0.11) * ((x - 1.4) / 0.8) ** 0.7;
    if (x < 3.7) return ride;
    return ride + (0.27 - ride) * ((x - 3.7) / 1.25) ** 1.4;
  };
  const half = (x: number) => (x < 4.1 ? 0.8 : 0.52);
  const xs: number[] = [];
  for (let x = 1.4; x < 4.95; x += 0.05) xs.push(x);
  xs.push(4.95);
  const floorRing = (x: number): V3[] => {
    const y = under(x),
      w = half(x);
    return [
      [x, y, 0],
      [x, y, w],
      [x, y + 0.025, w],
      [x, y + 0.025, 0],
    ];
  };
  // Step the plan width at the rear wheel with a short transition.
  const fx = xs.flatMap(x => (Math.abs(x - 4.1) < 0.026 ? [4.09, 4.1] : [x])).filter((x, i, a) => i === 0 || x > a[i - 1]!);
  b.loft(fx.map(floorRing), 2, false);
  b.quad(...(floorRing(1.4).reverse() as [V3, V3, V3, V3]), 2);
  b.quad(...(floorRing(4.95) as [V3, V3, V3, V3]), 2);
  // Front wing: three elements over the outboard span, a neutral main plane inboard.
  const fw = foil(0.08, 0.4, 0.12);
  wing(b, 1, 0, 0.95, fw, element([0.02, 0.11, 0], 0.3, 2));
  wing(b, 1, 0.25, 0.95, fw, element([0.3, 0.14, 0], 0.17, 18));
  wing(b, 1, 0.3, 0.95, fw, element([0.44, 0.2, 0], 0.13, 32));
  plate(b, 1, 0.0, 0.55, 0.04, 0.33, 0.955, 0.012);
  // Rear wing and beam wing between endplates.
  const rw = foil(0.09, 0.45, 0.12);
  wing(b, 3, 0, 0.5, rw, element([4.95, 0.79, 0], 0.32, 9));
  wing(b, 3, 0, 0.5, rw, element([5.24, 0.87, 0], 0.18, 38));
  plate(b, 3, 4.88, 5.46, 0.55, 1.02, 0.505, 0.012);
  wing(b, 4, 0, 0.48, foil(0.06, 0.4, 0.12), element([4.98, 0.34, 0], 0.16, 12));
  // Tyres: 720 mm diameter, slightly loaded into the road so the contact patch is sealed.
  const rotors: Rotor[] = [];
  for (const [part, x, z0, z1] of [
    [5, axles.front, 0.62, 0.92],
    [6, axles.rear, 0.6, 0.98],
  ] as const) {
    const r = 0.36,
      cy = 0.355;
    const ring = (z: number, rad: number) => Array.from({ length: 48 }, (_, i): V3 => [x + rad * Math.cos((i * Math.PI) / 24), cy + rad * Math.sin((i * Math.PI) / 24), z]);
    const tyre = [ring(z0, r - 0.05), ring(z0 + 0.03, r), ring(z1 - 0.03, r), ring(z1, r - 0.05)];
    b.loft(tyre, part);
    b.cap(tyre[0]!, part, false);
    b.cap(tyre[3]!, part, true);
    rotors.push({ part, center: [x, cy, 0], radius: r });
  }
  return b.mesh(carParts, true, rotors, axles);
}
