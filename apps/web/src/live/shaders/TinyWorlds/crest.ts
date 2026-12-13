import type { Mesh, XYZ } from "./mesh";

type Point = [number, number];

const profile: Point[] = [
  [0, 0], [0.26, 0.074], [0.48, 0.17], [0.69, 0.301], [0.83, 0.445],
  [0.94, 0.60], [1, 0.77], [0.99, 0.895], [0.95, 0.984],
];

// Coordinates on the painted face run from -1 to 1 across and from the tip to the top.
function point([x, y]: Point, depth: number): XYZ {
  return [x * 0.747, y * 1.91, depth];
}

function panel(m: Mesh) {
  const outline: Point[] = [...profile, [0, 1], ...profile.slice(1).reverse().map(([x, y]): Point => [-x, y])];
  const inset = ([x, y]: Point): Point => [x * 0.926, 0.04 + y * 0.93];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    m.face(0x6e4933, point(a, -0.068), point(b, -0.068), point(b, 0.026), point(a, 0.026));
    m.face(0x563824, point(b, -0.068), point(a, -0.068), [0, 0.87, -0.068]);
    m.face(0x382820, point(a, 0), point(b, 0), [0, 0.87, 0]);
    m.face(i % 4 === 0 ? 0xabaaa0 : 0x918e82, point(a, 0.026), point(b, 0.026), point(inset(b), 0.028), point(inset(a), 0.028));
    const [x, y] = inset(a);
    m.oval(...point([(a[0] + x) / 2, (a[1] + y) / 2], 0.03), 0.018, 0.018, 0.009, 0xd9cdb7, 5, 3);
  }
}

export function dunkShield(m: Mesh) {
  panel(m);
  function paint(color: number, layer: number, a: Point, b: Point, c: Point, d?: Point) {
    const z = layer * 0.001;
    m.face(color, point(a, z), point(b, z), point(c, z), d && point(d, z));
  }

  // Darken the edges of the sunset, leaving a halo around the elm.
  const sky: [number, number, number, number][] = [
    [0.35, 0.67, 0x853a26, 0xffb733], [0.42, 0.74, 0xb04a23, 0xffcb44],
    [0.52, 0.8, 0xb34925, 0xff9a24], [0.66, 0.88, 0xa83e24, 0xf2761c],
    [0.78, 0.922, 0x7d3024, 0xcf511d], [0.88, 0.915, 0x582720, 0x9c391f],
    [0.955, 0.88, 0x362226, 0x642b23],
  ];
  for (let i = 1; i < sky.length; i++) {
    const [y, w, lowEdge, lowCenter] = sky[i - 1]!;
    const [top, width, outer, inner] = sky[i]!;
    const p = (x: number, v: number) => point([x, v], 0.001);
    m.face([lowEdge, lowCenter, inner, outer], p(-w, y), p(0, y), p(0, top), p(-width, top));
    m.face([lowCenter, lowEdge, outer, inner], p(0, y), p(w, y), p(width, top), p(0, top));
    for (const s of [-1, 1]) {
      const offset = s * 0.013 * (i % 3);
      paint(outer, 3, [s * 0.17, y + offset], [s * w, y + 0.004], [s * w * 0.81, y + 0.025]);
    }
  }
  for (const s of [-1, 1]) {
    paint(0x392b1d, 4, [0, 0.21], [0.6 * s, 0.31], [0.74 * s, 0.43], [0, 0.38]);
    paint(0x4c542b, 5, [0, 0.056], [0.43 * s, 0.19], [0.52 * s, 0.28], [0, 0.357]);
    paint(0x251f13, 6, [0, 0.29], [0.085 * s, 0.3], [0.066 * s, 0.57], [0, 0.62]);
    paint(0x281d13, 6, [0, 0.435], [0.34 * s, 0.555], [0.29 * s, 0.58], [0, 0.49]);
    paint(0xd89d4d, 7, [0, 0.345], [0.07 * s, 0.29], [0.36 * s, 0.21], [0.105 * s, 0.28]);
    paint(0xaf7033, 7, [0, 0.34], [0.029 * s, 0.24], [0.155 * s, 0.147], [0.07 * s, 0.255]);
    paint(0xb4aea2, 30, [s * 0.94, 0.976], [s * 0.86, 0.969], [s * 0.737, 0.893], [s * 0.797, 0.894]);
  }
  paint(0xffec86, 5, [0.09, 0.39], [0.247, 0.39], [0.218, 0.418], [0.13, 0.418]);
  paint(0x9e602b, 8, [-0.03, 0.275], [0.061, 0.316], [0.048, 0.526], [0.01, 0.44]);

  const crown: Point[] = [
    [0, 0.79], [-0.24, 0.73], [-0.34, 0.748], [-0.47, 0.675], [-0.595, 0.663],
    [-0.57, 0.618], [-0.7, 0.59], [-0.58, 0.543], [-0.42, 0.498], [-0.19, 0.519],
    [0, 0.55], [0.32, 0.503], [0.51, 0.528], [0.635, 0.6], [0.69, 0.635],
    [0.51, 0.66], [0.44, 0.714], [0.31, 0.703], [0.21, 0.756], [0.105, 0.747],
  ];
  for (let i = 0; i < crown.length; i++) {
    const a = crown[i]!, b = crown[(i + 1) % crown.length]!;
    paint(a[1] < 0.59 ? 0x172617 : 0x203a1d, 9, a, b, [0, 0.628]);
    if (i % 3 === 0) paint(0x40501f, 10, a, b, [a[0] * 0.69, 0.64]);
  }

  const light = 0xfff7b1;
  paint(0xffbd44, 11, [0.254, 0.9], [0.478, 0.858], [0.454, 0.88]);
  paint(light, 12, [0.454, 0.88], [0.478, 0.858], [0.65, 0.79], [0.586, 0.843]);
  paint(light, 13, [0.504, 0.795], [0.636, 0.776], [0.77, 0.8], [0.637, 0.82]);
  paint(light, 14, [0.629, 0.723], [0.677, 0.8], [0.633, 0.866], [0.599, 0.796]);
}
