import type { Mesh, XYZ } from "./mesh";
import { bend, lip, pool, radius, waterLevel } from "./valley";

const span = pool - lip;
const jets = Array.from({ length: 62 }, (_, i) => ({
  lane: ((i * .618034) % 1 - .5) * 1.87,
  width: .007 + .018 * Math.sin(13.7 * i) ** 2,
  length: .09 + .25 * Math.cos(7.28 * i) ** 2,
  offset: .026 + .095 * Math.sin(i * 1.9) ** 2,
  rate: .86 + .28 * Math.cos(i * 5.1) ** 2,
}));

export function cascade(m: Mesh, time: number) {
  m.intensity = 1.17;
  jets.forEach(({ lane, width, length, offset, rate }, i) => {
    const phase = (time * rate + i * .179) % 1;
    const tip = phase * (1.24 + length) - .24;
    const point = (k: number, side: number): XYZ => {
      const t = Math.min(1, tip - k * length);
      const z = lip + t * span;
      const foam = Math.sin(k * Math.PI);
      const x = bend(z) + lane * radius(z) + side * width * foam * (1 + t);
      return [x, waterLevel(z) + .012, z + offset * Math.max(0, t)];
    };
    let a = point(0, 0), b = a;
    for (let j = 1; j <= 5; j++) {
      const c = point(j / 5, 1), d = point(j / 5, -1);
      m.face(i % 3 ? 0xcde8e4 : 0xa0c7c4, a, b, c, d);
      a = d;
      b = c;
    }
    const t = (phase * 2) % 1;
    const z = pool + offset + t * (.34 + 5 * width);
    const x = bend(pool) + lane * radius(pool) * (.88 + .13 * t);
    const y = (.9 + offset * 9) * t * (1 - t);
    const r = width * (1 - t);
    m.face(0xf2faf4, [x - r, y, z], [x + r, y, z], [x, y + r * 2.7, z + .015]);
  });

  for (let i = 0; i < 32; i++) {
    const lane = Math.sin(4.25 * i);
    const t = (time * .62 + i * .387) % 1;
    const z = pool + .1 + t * 1.82;
    const x = bend(z) + lane * (radius(pool) * .76 + t * .56);
    const r = .27 * (1 - t);
    const y = .02 + r * (.42 + .23 * Math.cos(9 * time + i));
    m.oval(x, y, z, r, r * .48, r * 1.25, i % 3 ? 0xc1ded5 : 0xe1efe9, 6, 3);
    if (i % 3) continue;
    let a: XYZ | undefined, b: XYZ | undefined;
    for (let j = -5; j <= 5; j++) {
      const angle = j * .21;
      const arc = (w: number): XYZ => [x + w * Math.sin(angle), .024, z + w * .54 * Math.cos(angle)];
      const c = arc(.26 + t * .6), d = arc(.26 + t * .6 + r * .32);
      if (a && b) m.face(0x9ec5b9, b, d, c, a);
      a = c;
      b = d;
    }
  }
}
