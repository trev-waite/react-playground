import { expect, test } from "bun:test";
import { diveSection, diveSpan, diveTip, endplateFlow, endplateWall, footplate, footSkin, tipWidth } from "@/live/kit/frontEndplate";
import { wheelbase } from "@/live/kit/aeroPlatform";
import * as rear from "./ideas/RearAero/source";
import * as ink from "./ideas/InkAero/source";

test("the upright seats the fixed wing tips, the diveplane and the arched foot", () => {
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const foot = footplate(t, 0, 1);
    const wall = endplateWall(t, 0, 1);
    expect(Math.hypot(foot[0] - wall[0], foot[1] - wall[1], foot[2] - wall[2])).toBeLessThan(.003);
    const [x, y, z] = endplateWall(t, .7, 1);
    expect(diveSpan(x, y, 0)).toBeCloseTo(z, 10);
    expect(diveSpan(x, y, 1)).toBeCloseTo(diveTip, 10);
    for (const k of [0, 1, 2]) for (const face of [-1, 1]) {
      const p = rear.frontPoint(k, t, 1, face, 1);
      expect(ink.frontPoint(k, t, 1, face, 1, 100)).toEqual(p);
      expect(rear.frontPoint(k, t, 1, face, 1, 100)).toEqual(p);
      expect(p[2]).toBeCloseTo(tipWidth(p[0], p[1]), 9);
      const u = (p[0] - endplateWall(0, 1, 1)[0]) / (endplateWall(1, 1, 1)[0] - endplateWall(0, 1, 1)[0]);
      expect(u).toBeGreaterThan(0);
      expect(u).toBeLessThan(1);
      expect(p[1]).toBeLessThan(endplateWall(u, 1, 1)[1]);
    }
  }
  expect(diveSection(0).c).toBeGreaterThan(diveSection(1).c);
  expect(footplate(0, .63, 1)[1]).toBeGreaterThan(footplate(1, .83, 1)[1]);
});

test("both designs count the winglet load, and the wing tip's downwash makes it push down", () => {
  const setup = { ride: 45, opening: 0, speed: 240 };
  const a = rear.operatingLoads(setup);
  const b = ink.operatingLoads({ ...setup, frontOpening: 100 });
  for (const { dive, frontLoad, mainFrontLoad, q } of [a, b]) {
    const contribution = dive.reduce((sum, s) => sum + s.area * s.cl * q, 0);
    expect(frontLoad - mainFrontLoad).toBeCloseTo(contribution, 8);
  }
  // Air falls outboard of a wing that pushes down. Less wing load means less of it.
  for (const [i, { onset, cl }] of a.dive.entries()) {
    expect(onset).toBeLessThan(0);
    expect(cl).toBeGreaterThan(0);
    expect(b.dive[i]!.onset).toBeGreaterThan(onset);
    expect(b.dive[i]!.cl).toBeLessThan(cl);
  }
  expect(b.frontLoad).toBeLessThan(a.frontLoad);
});

test("blade streams split around both faces and footplate flow accelerates with a tighter road gap", () => {
  function pressure(ride: number) {
    const { dive } = rear.operatingLoads({ ride, speed: 240, opening: 0 });
    const floor = ride / 1000;
    let above = 0, below = 0, under = 0, minimum = 0;
    const job = endplateFlow({
      begin: () => 0,
      end: () => {},
      sample(x, h, z, cp) {
        if (Math.hypot(x + wheelbase, h - .3455) < .3525) expect(z).toBeGreaterThan(.931);
        if (x < -4.25 || x > -3.71) return;
        if (h - floor > .12) {
          expect(z).toBeGreaterThan(tipWidth(x, h - floor));
          if (Math.abs(x + 4.02) < .007) {
            if (h - floor > .245) above++;
            if (h - floor < .225) below++;
          }
        } else {
          expect(h).toBeGreaterThan(0);
          // Match the local arch at this x and z, including the swept lip.
          let u = .5, v = .5;
          for (let i = 0; i < 12; i++) {
            const [px, , pz] = footplate(u, v, 1);
            u = Math.max(0, Math.min(1, u + (x - px) / .9));
            v = Math.max(0, Math.min(1, v + (z - pz) / .16));
          }
          expect(h).toBeLessThan(footplate(u, v, 1)[1] + floor - footSkin);
          minimum = Math.min(minimum, cp);
          under++;
        }
      },
    }, dive, floor, -wheelbase, .3525, .3455, .931);
    while (!job.next().done) {}
    expect(above * below * under).toBeGreaterThan(0);
    return minimum;
  }
  expect(pressure(18)).toBeLessThan(pressure(95));
});
