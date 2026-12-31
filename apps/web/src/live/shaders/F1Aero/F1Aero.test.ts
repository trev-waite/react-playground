import { beforeAll, expect, test } from "bun:test";
import { settle, wheelbase } from "./aeroPlatform";
import { chassis } from "./bodyMesh";
import { coverSkin, coverWidth, crownLine, engineCover, haloAt, intakePoint, openingStart, podFoot, sectionAtX, tub, tubShoulder, wallWidth } from "./bodywork";
import { baseline } from "./car";
import { boundaryLayer, diffuserLayer } from "./boundaryLayer";
import { measured } from "./bodyShapeData";
import { bodyAir } from "./bodyAir";
import { isAir } from "./carField";
import { draft } from "./draft";
import { bankPoint, crankPose, crankX, crankY, crownRadius, diffCentre, driveRatio, engineFront, gearFace, gearWidth, outputY, selector, tailpipeY, valveLift } from "./drivetrain";
import { flaps, leverFoot, leverTop, linkEnd, wingBuffer } from "./flapMesh";
import { channelRise, deck, floorPlan, floorTop, keelHalf, podCrest, podSpan, ramp } from "./floor";
import { loads, operatingLoads, platform } from "./loads";
import { circuitFragment, circuitVertex, scenery } from "./circuit";
import { floorCorner } from "./cornerMesh";
import { frameShot, type Shot } from "./framing";
import { floorBody } from "./floorMesh";
import { bronze, lamp } from "./materials";
import { table } from "./maths";
import { mesher, pack, stride } from "./mesher";
import { boundRuns, partRay, type Shape } from "./partRay";
import { parts as partInfo } from "./parts";
import { powerUnitSteps } from "./powerUnitMesh";
import { finishFragment, fragment, vertex } from "./shaders";
import { wheelMesh } from "./raceWheel";
import { shadowRanges } from "./shadowRanges";
import { streamlines } from "./streamlines";
import { suspension } from "./suspensionMesh";
import { brakeOpening, runningFrames, suspensionPose } from "./suspension";
import { tailpipe } from "./turboMesh";
import { hubHeight, loadedTread, rearTyre, slickProfile, tyreWake, wheelCenter } from "./tyres";
import { volumeFlow } from "./volumeFlow";
import { headrest } from "./seatMesh";
import { home, perches, showsShut } from "./views";
import { motionField, solvedWake, wakeAmplitude, wakeRise } from "./wake";
import { wakeMotion } from "./wakeMotion";
import { washBoxes, washSize } from "./surfacePressure";
import { wingWash } from "./wingPressure";
import { chord, flapBolt, foil, frontPoint, rearFlapEnd, rearPoint, rearRise, rearTurn, sections, span } from "./wings";

function complete<T>(job: Generator<void, T>) {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
const reference = { speed: 240, ride: 45, opening: 0 };
const car = mesher();
let air: Uint32Array;
beforeAll(async () => {
  chassis(car);
  air = await bodyAir();
});

type Point = [number, number, number];
/** The triangles of a mesh's left side, by the 5 cm squares of the plan they span. */
function columnsOf({ vertices: v, indices }: { vertices: number[]; indices: number[] }) {
  const columns = new Map<number, number[]>();
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 10, b = indices[t + 1]! * 10, c = indices[t + 2]! * 10;
    if (v[a + 2]! < 0 && v[b + 2]! < 0 && v[c + 2]! < 0) continue;
    const last = [column(Math.max(v[a]!, v[b]!, v[c]!)), column(Math.max(v[a + 2]!, v[b + 2]!, v[c + 2]!))] as const;
    for (let i = column(Math.min(v[a]!, v[b]!, v[c]!)); i <= last[0]; i++) for (let k = column(Math.min(v[a + 2]!, v[b + 2]!, v[c + 2]!)); k <= last[1]; k++) {
      const held = columns.get(square(i, k));
      if (held) held.push(t);
      else columns.set(square(i, k), [t]);
    }
  }
  return columns;
}
const column = (n: number) => Math.floor(n / .05);
const square = (i: number, k: number) => i * 4096 + k;
const carColumns = (() => {
  let made: ReturnType<typeof columnsOf> | undefined;
  return () => (made ??= columnsOf(car));
})();

/** Whether a segment passes through a mesh, on its left side, with each vertex raised by its own share of the ride. */
function obstacles(mesh: { vertices: number[]; indices: number[] }, lift = 0) {
  const { vertices, indices } = mesh;
  const columns = mesh === car ? carColumns() : columnsOf(mesh);
  const corner = (i: number): Point => {
    const p = indices[i]! * 10;
    return [vertices[p]!, vertices[p + 1]! + lift * vertices[p + 9]!, vertices[p + 2]!];
  };
  const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return (from: Point, to: Point) => {
    const along = minus(to, from);
    const near = new Set([from, to].flatMap(q => columns.get(square(column(q[0]), column(q[2]))) ?? []));
    for (const triangle of near) {
      const a = corner(triangle), b = corner(triangle + 1), c = corner(triangle + 2);
      const e = minus(b, a), f = minus(c, a), s = minus(from, a);
      const h = cross(along, f), q = cross(s, e), det = dot(e, h);
      const u = dot(s, h) / det, v = dot(along, q) / det, t = dot(f, q) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && t >= 0 && t <= 1) return true;
    }
    return false;
  };
}

test("doubling speed quadruples both loads while pressure coefficient is unchanged", () => {
  const a = loads(reference);
  const b = loads({ ...reference, speed: 120 });
  expect(a.down).toBeCloseTo(4 * b.down, 7);
  expect(a.drag).toBeCloseTo(4 * b.drag, 7);
  expect(a.floorCp(floorPlan.kick)).toBe(b.floorCp(floorPlan.kick));
  expect(a.q).toBeCloseTo(0.5 * 1.225 * (240 / 3.6) ** 2, 7);
  expect(loads(reference, 1).down).toBeCloseTo(a.down / 1.225, 7);
});

test("the panel solution has no normal velocity at the wing control points", () => {
  for (const opening of [0, 20, 50, 80, 100]) {
    const { rearParts, wake } = loads({ ...reference, opening });
    expect(rearParts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1, 12);
    for (const { panels, induced } of rearParts) for (const panel of panels) {
      let u = 1, w = induced + measured.upwash.rear + wake;
      for (const vortex of panels) {
        const dx = panel.cx - vortex.x;
        const dy = panel.cy - vortex.y;
        const rate = vortex.strength / (2 * Math.PI * (dx * dx + dy * dy));
        u -= rate * dy;
        w += rate * dx;
      }
      expect(w - panel.slope * u).toBeCloseTo(0, 9);
    }
  }
});

test("the front wing's wake tilts the rear wing's force back, and the drawn air counts the body's push once", () => {
  for (const opening of [0, 60]) {
    const solution = operatingLoads({ ...baseline, opening });
    const { wingDrag, wingLoad, induced, wake, q, profileDrag, foreWing } = solution;
    expect(wake).toBeGreaterThan(.005);
    expect(wingDrag - wingLoad * induced - q * span * chord * profileDrag).toBeCloseTo(wingLoad * wake, 6);
    // The body's solve already holds the air it sends at the wing, so the wash leaves that out.
    const wash = wingWash(solution);
    const [nx, ny] = washSize;
    for (const [layer, wing, onset] of [[0, foreWing, measured.upwash.front], [1, solution, measured.upwash.rear]] as const) {
      const box = washBoxes[layer]!;
      let most = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const { w } = wing.field(box.x + (box.width * (i + .5)) / nx, box.y + (box.height * (j + .5)) / ny);
        const left = (w - wash[2 * (i + nx * (j + layer * ny)) + 1]!) / onset;
        expect(left).toBeGreaterThan(-1e-5);
        most = Math.max(most, left);
      }
      expect(most).toBeCloseTo(1, 4);
    }
  }
});

test("opening the flaps unloads the wing and reduces drag throughout the sweep", () => {
  let previous = loads(reference);
  for (let opening = 1; opening <= 100; opening++) {
    const next = loads({ ...reference, opening });
    expect(next.wingLoad).toBeLessThan(previous.wingLoad);
    expect(next.wingDrag).toBeLessThan(previous.wingDrag);
    expect(next.down).toBeGreaterThan(0);
    expect(next.floorLoad).toBe(previous.floorLoad);
    previous = next;
  }
});

test("diffuser conserves mass flux and returns to ambient static pressure", () => {
  const { kick, exit } = floorPlan;
  for (let ride = 18; ride <= 95; ride++) {
    const a = loads({ ...reference, ride });
    const gap = ride / 1000;
    expect(a.floorSpeed(kick) * (gap + channelRise(kick))).toBeCloseTo(a.floorSpeed(exit) * (gap + channelRise(exit)), 8);
    expect(a.floorCp(exit)).toBeCloseTo(0, 8);
    expect(a.floorCp(kick)).toBeLessThan(0);
    expect(a.floorLoad).toBeGreaterThan(0);
  }
  const nominal = loads(reference).floorLoad;
  expect(loads({ ...reference, ride: 18 }).floorLoad).toBeLessThan(nominal);
  expect(loads({ ...reference, ride: 95 }).floorLoad).toBeLessThan(nominal);
});

test("front assembly scales with dynamic pressure independently of rear flap angle", () => {
  const a = loads(reference);
  const b = loads({ ...reference, speed: 120, opening: 100 });
  expect(a.frontLoad).toBeGreaterThan(0);
  expect(a.frontDrag).toBeGreaterThan(0);
  expect(a.frontLoad).toBeCloseTo(4 * b.frontLoad, 7);
  expect(a.frontDrag).toBeCloseTo(4 * b.frontDrag, 7);
});

test("the keel's tail ends ahead of the diffuser's exit and leaves its middle open", () => {
  const { vertices: v } = car;
  const roof = (x: number) => floorPlan.step + ramp(x);
  expect(deck(-.3, 0)).toBeLessThan(.01);
  expect(deck(floorPlan.exit, 0)).toBeCloseTo(roof(floorPlan.exit), 6);
  for (let i = 0; i < v.length; i += 10) {
    const [x, y, z] = [v[i]!, v[i + 1]!, Math.abs(v[i + 2]!)];
    if (x > .21 && x < floorPlan.exit && z < .2 && y > 0) expect(y).toBeGreaterThan(roof(x) - .001);
  }
});

test("sidepod ribbons cover the crown and undercut without crossing the bodywork", () => {
  for (const setup of [
    { speed: 340, ride: 18, opening: 100 },
    { speed: 240, ride: 38.6, opening: 0 },
    { speed: 60, ride: 95, opening: 0, frontOpening: 100 },
  ]) {
    const lift = setup.ride / 1000;
    const blocked = obstacles(car, lift);
    const { vertices: v, indices, podStart, podEnd } = streamlines(setup, 36, air);
    expect(v.every(Number.isFinite)).toBe(true);
    const at = (i: number): Point => {
      const p = indices[i]! * 6;
      return [v[p]!, v[p + 1]!, v[p + 2]!];
    };
    const crown: number[] = [], undercut: number[] = [];
    let mirrored = 0;
    for (let i = podStart; i < podEnd - 2; i++) {
      if (indices[i]! % 2 || indices[i + 2] !== indices[i]! + 2) continue;
      const a = at(i), b = at(i + 2);
      if (a[2] < 0) {
        if (a[0] <= -1.2 && b[0] > -1.2) mirrored++;
        continue;
      }
      if (b[0] < .75 && blocked(a, b)) throw new Error("Ribbon crosses the car at " + a.map(n => n.toFixed(2)));
      if (a[0] <= -1.2 && b[0] > -1.2) (a[1] - lift > .36 ? crown : undercut).push(a[2]);
    }
    expect(mirrored).toBe(crown.length + undercut.length);
    expect(undercut.length).toBeGreaterThan(5);
    // From the engine cover to the shoulder, no bare strip wider than 6 cm.
    crown.sort((a, b) => a - b);
    expect(crown[0]).toBeLessThan(.4);
    expect(crown.at(-1)).toBeGreaterThan(.66);
    for (let i = 1; i < crown.length; i++) expect(crown[i]! - crown[i - 1]!).toBeLessThan(.06);
  }
});

test("the solver leaves the scoop along the sidepod deck open to the air", () => {
  const lift = .036;
  expect(isAir(air, -1.2, .41 + lift, .45)).toBe(true);
  expect(isAir(air, -1.2, .31 + lift, .45)).toBe(false);
});

test("front flap sweep unloads the movable elements and preserves the road boundary", () => {
  for (const ride of [18, 45, 95]) {
    let previous = loads({ ...reference, ride });
    for (let frontOpening = 5; frontOpening <= 100; frontOpening += 5) {
      const current = loads({ ...reference, ride, frontOpening });
      expect(current.frontLoad).toBeLessThan(previous.frontLoad);
      expect(current.frontDrag).toBeLessThan(previous.frontDrag);
      expect(current.frontLoad).toBeGreaterThan(0);
      // Less upwash trails back from the front wing, so the rear one gains a little.
      expect(current.wingLoad).toBeGreaterThan(previous.wingLoad);
      expect(current.wingLoad / previous.wingLoad).toBeLessThan(1.02);
      expect(current.locked.cl).toBe(previous.locked.cl);
      for (const x of [-4.35, -4.23, -4.03, -3.84, -3.45]) {
        expect(current.foreWing.field(x, -ride / 1000).w).toBeCloseTo(0, 10);
      }
      previous = current;
    }
  }
});

test("upstream flap changes the sidepod approach and preserves stream topology", () => {
  const closed = streamlines(reference, 12, air);
  const open = streamlines({ ...reference, frontOpening: 100 }, 12, air);
  const strips = ({ indices, podStart, podEnd }: typeof open) =>
    indices.slice(podStart, podEnd).filter((n, i, all) => n === all[i + 1]).length;
  expect(strips(open)).toBe(strips(closed));
  const from = closed.indices[closed.podStart]! * 6, to = open.indices[open.podStart]! * 6;
  // Less wing load bends the air upward less, so it sets off higher to pass the same point.
  expect(open.vertices[to + 1]).toBeGreaterThan(closed.vertices[from + 1]!);
  expect(open.vertices[to + 3]).not.toBe(closed.vertices[from + 3]);
});

test("air over the front wing, through the suspension, past the bargeboard and out of the diffuser crosses no bodywork, and fills the wing's outer end", () => {
  // Front, rear, foot and top above the road, then the span between them.
  const spaces = [
    [-4.5, -2.7, 0, .8, .1, .7],
    [-2.8, -1.55, .03, .25, .6, .9],
    [-2.6, -1.55, .03, .3, .3, .6],
    [-.55, .62, .03, .38, .1, .44],
    [-.8, -.3, .03, .25, .44, .72],
  ] as const;
  for (const setup of [
    { speed: 340, ride: 18, opening: 0 },
    { speed: 240, ride: 45, opening: 0, frontOpening: 50 },
    { speed: 60, ride: 95, opening: 100, frontOpening: 100 },
  ]) {
    const moving = mesher();
    flaps(moving, setup.opening, setup.frontOpening ?? 0);
    const walls = [car, moving].map(mesh => obstacles(mesh, setup.ride / 1000));
    const { vertices: v, indices } = streamlines(setup, 36, air);
    const at = (i: number): Point => {
      const p = indices[i]! * 6;
      return [v[p]!, v[p + 1]!, v[p + 2]!];
    };
    const filled = new Set<number>();
    for (let i = 0; i < indices.length - 2; i++) {
      if (indices[i]! % 2 || indices[i + 2] !== indices[i]! + 2) continue;
      const a = at(i), b = at(i + 2);
      if (!spaces.some(([front, rear, foot, top, inner, outer]) => a[0] >= front && b[0] <= rear && a[1] >= foot && a[1] <= top && a[2] >= inner && a[2] <= outer)) continue;
      if (walls.some(blocked => blocked(a, b))) throw new Error("Air crosses the car at " + a.map(n => n.toFixed(2)));
      if (Math.abs(a[0] + 4) < .02 && a[2] > .5) filled.add(Math.floor(a[2] / .025));
    }
    // No bare strip wider than 5 cm between the flaps' outer third and the plate.
    expect([...filled].sort()).toEqual([20, 21, 22, 23, 24, 25, 26, 27]);
  }
});

test("nothing above the diffuser hangs through its roof, and every vertex rides with the body, the wheels or between", () => {
  const floor = mesher();
  complete(floorBody(floor));
  const { start, end } = car.panels.find(p => p.end - p.start === floor.indices.length)!;
  const { vertices: v, indices } = car;
  // A negative share would name a moving joint, which the closed car has none of.
  for (let k = 9; k < v.length; k += 10) if (v[k]! < 0 || v[k]! > 1) throw new Error("Vertex rides by " + v[k]);
  let checked = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (i >= start && i < end) continue;
    const xs = [0, 1, 2].map(k => v[indices[i + k]! * 10]!);
    if (Math.max(...xs) < floorPlan.kick || Math.min(...xs) > floorPlan.exit) continue;
    // Points across each triangle, since a long one can dip between its corners.
    for (let a = 0; a <= 4; a++) for (let b = 0; a + b <= 4; b++) {
      const [x, y, z, share] = [0, 1, 2, 9].map(n =>
        [a, b, 4 - a - b].reduce((sum, weight, k) => sum + (weight / 4) * v[indices[i + k]! * 10 + n]!, 0)) as [number, number, number, number];
      const side = Math.abs(z);
      if (x < floorPlan.kick || x > floorPlan.exit || side < keelHalf(x) + .008 || side > floorPlan.wall - .01) continue;
      checked++;
      for (const ride of [.018, .095]) {
        const height = y + ride * (share - 1);
        if (height > 0 && height < floorPlan.step + ramp(x)) throw new Error("Diffuser roof pierced at " + [x, y, z].map(n => n.toFixed(3)));
      }
    }
  }
  expect(checked).toBeGreaterThan(1000);
});

test("each slat ahead of the rear tyre falls from its lip to pass under the next, and all three slots stay open", () => {
  for (const side of [-1, 1]) {
    const corner = mesher();
    floorCorner(corner, side);
    const { vertices: v, indices } = corner;
    // The highest surface over a point of the plan, or nothing where the slot is open.
    const above = (x: number, z: number) => {
      let top = -Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map(k => v.slice(indices[i + k]! * 10, indices[i + k]! * 10 + 3)) as [Point, Point, Point];
        const area = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
        const p = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / area;
        const q = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / area;
        if (p >= 0 && q >= 0 && p + q <= 1) top = Math.max(top, p * a[1] + q * b[1] + (1 - p - q) * c[1]);
      }
      return top;
    };
    const z = side * .55;
    for (const slot of [-.631, -.4955, -.377]) expect(above(slot, z)).toBe(-Infinity);
    for (const [lip, tail] of [[-.612, -.51], [-.478, -.39]] as const) {
      expect(above(lip, z) - above(tail, z)).toBeGreaterThan(.02);
      expect(above(lip, z)).toBeGreaterThan(floorTop(lip, .55) + .025);
    }
    // The last one climbs to the floor's rear edge instead.
    expect(above(-.342, z)).toBeGreaterThan(above(-.36, z) + .004);
  }
});

test("the floor's rear corner clears the rear tyre at the highest ride", () => {
  const corner = mesher();
  floorCorner(corner, 1);
  const { vertices: v } = corner;
  const highest = .095;
  // The tread and shoulder, from the crown out to the widest point.
  const section = table(slickProfile(false).slice(4).toReversed());
  let clearance = Infinity;
  for (let i = 0; i < v.length; i += 10) {
    const [x, y, z] = v.slice(i, i + 3) as Point;
    const across = Math.abs(z - wheelCenter(rearTyre));
    if (across > rearTyre.width / 2) continue;
    clearance = Math.min(clearance, Math.hypot(x, y + highest - hubHeight(rearTyre)) - section(across));
  }
  expect(clearance).toBeGreaterThan(.002);
});

test("the engine cover starts on the tub's last section, with no step between them", () => {
  const seam = engineCover[0]![0];
  expect(tub.at(-1)![0]!).toBeGreaterThanOrEqual(seam);
  for (let y = .1; y < .7; y += .02) expect(Math.abs(coverWidth(seam, y) - wallWidth(seam, y, 0))).toBeLessThan(.003);
});

test("the shoulder's crown runs into the diffuser's slope without a crease", () => {
  const step = .01, slope = (x: number) => (podCrest(x + step) - podCrest(x)) / step;
  for (let x = podSpan.scoop; x < podSpan.end - 2 * step; x += step) {
    expect(podCrest(x)).toBeGreaterThan(floorTop(x, 0));
    // The slope itself is about 0.2, so a crease would show as a jump near that.
    expect(Math.abs(slope(x + step) - slope(x))).toBeLessThan(.03);
  }
  expect(podCrest(podSpan.end) - floorTop(podSpan.end, 0)).toBeLessThan(.001);
});

test("only the top front flap turns, on a seated hinge, and both slots stay open", () => {
  for (const span of [0.16, 0.185, 0.46, 0.755, 0.905]) {
    const pivot = frontPoint(2, 0, span, 0, 1), fixed = frontPoint(1, 1, span, 0, 1);
    for (let angle = 0; angle <= 100; angle += 5) {
      expect(frontPoint(2, 0, span, 0, 1, angle)).toEqual(pivot);
      expect(frontPoint(1, 1, span, 0, 1, angle)).toEqual(fixed);
      for (const element of [1, 2]) {
        let gap = Infinity;
        for (let i = 0; i <= 30; i++) {
          const upper = frontPoint(element, i / 100, span, -1, 1, angle);
          for (let j = 70; j <= 100; j++) {
            const lower = frontPoint(element - 1, j / 100, span, 1, 1, angle);
            gap = Math.min(gap, Math.hypot(upper[0] - lower[0], upper[1] - lower[1]));
          }
        }
        expect(gap).toBeGreaterThan(0.004);
      }
    }
  }
});

test("both intake lips and duct walls stay outside the cockpit skin", () => {
  for (const side of [-1, 1]) {
    let clearance = Infinity;
    for (let i = 0; i <= 52; i++) {
      const u = i <= 36 ? i / 48 : .75 + (i - 36) / 64;
      for (let j = 0; j < 96; j++) {
        const [x, y, z] = intakePoint(u, j / 96, side);
        clearance = Math.min(clearance, side * z - wallWidth(x, y));
      }
    }
    expect(clearance).toBeGreaterThan(.0019);
    expect(clearance).toBeLessThan(.005);
  }
});

test("the sidepod sills sit on the floor and follow the diffuser ramp on both sides", () => {
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const [x, y] = podFoot(u, 1, 1);
    expect(y).toBeCloseTo(floorTop(x, podFoot(u, 1, 1)[2]), 9);
    for (let j = 0; j <= 20; j++) {
      const [px, h, z] = podFoot(u, j / 20, 1);
      expect(h).toBeGreaterThanOrEqual(y - 1e-9);
      expect(podFoot(u, j / 20, -1)).toEqual([px, h, -z]);
    }
  }
});

test("dense flow uses isolated strips with increasing time of flight", () => {
  for (const traces of [8, 36, 56]) {
    const { vertices, indices, podStart, podEnd } = streamlines({ ...reference, opening: 100, frontOpening: 100 }, traces, air);
    expect(vertices.every(Number.isFinite)).toBe(true);
    let paths = 0;
    for (let i = 0; i < indices.length; ) {
      const start = indices[i++]!;
      if (indices[i] !== start) throw new Error("Missing strip start");
      const first = i;
      while (i + 1 < indices.length && indices[i + 1] !== indices[i]) {
        if (indices[i + 1] !== indices[i]! + 1) throw new Error("Non-contiguous flow strip");
        i++;
      }
      if ((i - first) % 2 !== 1 || indices[i]! * 6 >= vertices.length) throw new Error("Incomplete flow strip");
      for (let k = first + 2; k <= i; k += 2) {
        const offset = indices[k]! * 6;
        if (vertices[offset + 4]! <= vertices[offset - 8]!) throw new Error("Particle travel reversed");
      }
      if (first >= podStart && first < podEnd) paths++;
      i += 2;
    }
    expect(paths).toBeGreaterThan(traces);
    expect(paths % 2).toBe(0);
  }
});

test("slick shoulders transition from the bead to the narrower tread on each axle", () => {
  for (const [front, seat, tread, diameter] of [[true, .315, .28, .705], [false, .4013, .375, .71]] as const) {
    const profile = slickProfile(front);
    expect(2 * profile[0]![0]).toBeCloseTo(seat, 6);
    expect(2 * profile[10]![0]).toBeCloseTo(tread, 6);
    expect(2 * profile.at(-1)![1]).toBeCloseTo(diameter, 6);
    for (let i = 1; i < profile.length; i++) expect(profile[i]![1]).toBeGreaterThan(profile[i - 1]![1]);
  }
});

test("the rear flaps turn right over about a bolt the rules allow, and clear the mainplane all the way", () => {
  const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((x, i) => x - b[i]!));
  const tip = span / 2, end = rearFlapEnd;
  for (const z of [-end, -.34, 0, .34, end]) {
    const hinge = [...flapBolt, z];
    for (let opening = 0; opening <= 100; opening += 5) {
      for (const [i, t] of [[1, 0], [2, 1]] as const)
        expect(distance(hinge, rearPoint(i, t, z, 0, opening))).toBeCloseTo(distance(hinge, rearPoint(i, t, z, 0, 0)), 9);
      let gap = Infinity;
      for (let j = 0; j <= 24; j++) {
        const lower = rearPoint(0, j / 24, z, 1, 0);
        for (const i of [1, 2]) for (const face of [-1, 1]) for (let k = 0; k <= 24; k++) gap = Math.min(gap, distance(lower, rearPoint(i, k / 24, z, face, opening)));
      }
      // The rules allow the slots 8 to 12 mm in either setting. The front edge dips past the mainplane on its way between them.
      expect(gap).toBeGreaterThan(opening % 100 ? .004 : .008);
    }
  }
  expect(rearPoint(2, 1, tip, 0, 100)).toEqual(rearPoint(2, 1, tip, 0, 0));
  // C3.11.6: at Y = 50 the axis lies between the middle and the back of the pair.
  const front = rearPoint(1, 0, .05, 0, 0)[0], back = rearPoint(2, 1, .05, 0, 0)[0];
  expect(flapBolt[0]).toBeGreaterThan((front + back) / 2);
  expect(flapBolt[0]).toBeLessThan(back);
  // Open, the blades have changed places, the old trailing edge leads level across the car, and the pair lies much flatter.
  const lead = rearPoint(2, 1, 0, 0, 100), tail = rearPoint(1, 0, 0, 0, 100);
  expect(lead[0]).toBeLessThan(tail[0] - .18);
  expect(rearPoint(2, 1, .5, 0, 100)[1]).toBeCloseTo(lead[1], 6);
  const slope = (pose: number) => {
    const [a, b] = [rearPoint(1, 0, 0, 0, pose), rearPoint(2, 1, 0, 0, pose)].sort((p, q) => p[0] - q[0]);
    return Math.atan2(b![1] - a![1], b![0] - a![0]) * 180 / Math.PI;
  };
  expect(slope(0)).toBeGreaterThan(25);
  expect(slope(100)).toBeGreaterThan(8);
  expect(slope(100)).toBeLessThan(17);
});

test("a lever and a link of fixed length carry the rear flaps from one setting to the other", () => {
  let before = leverTop(rearTurn(...linkEnd, 0));
  const length = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
  const lever = length(leverFoot, before), link = length(before, linkEnd);
  for (let opening = 1; opening <= 100; opening++) {
    const horn = rearTurn(...linkEnd, opening), top = leverTop(horn);
    expect(length(leverFoot, top)).toBeCloseTo(lever, 9);
    expect(length(top, horn)).toBeCloseTo(link, 9);
    // It never jumps to the other way the two bars could meet.
    expect(length(top, before)).toBeLessThan(.02);
    before = top;
  }
  // Open, the lever has folded back under the flaps.
  const under = Math.min(...Array.from({ length: 41 }, (_, k) => rearPoint(2, k / 40, 0, 1, 100)).filter(p => p[0] > before[0]).map(p => p[1]));
  expect(before[1]).toBeLessThan(under);
});

test("the rear linkage stays on one side of the turning flaps, and never touches them", () => {
  for (let opening = 0; opening <= 100; opening += 4) {
    const horn = rearTurn(...linkEnd, opening), top = leverTop(horn);
    const tip = [0, 1].map(k => leverFoot[k]! + 1.13 * (top[k]! - leverFoot[k]!));
    for (const [a, b] of [[leverFoot, tip], [top, horn]] as const)
      for (const i of [1, 2]) for (const face of [-1, 1]) {
        const skin = Array.from({ length: 25 }, (_, k) => rearPoint(i, k / 24, 0, face, opening));
        for (const [k, [x, y]] of skin.entries()) {
          const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
          const t = Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / (dx * dx + dy * dy)));
          expect(Math.hypot(x - a[0]! - t * dx, y - a[1]! - t * dy)).toBeGreaterThan(.025);
          if (!k) continue;
          // Clear of every point is not enough: a bar could still run through between two of them.
          const [px, py] = skin[k - 1]!;
          const side = (p: readonly number[], q: readonly number[], x: number, y: number) => (q[0]! - p[0]!) * (y - p[1]!) - (q[1]! - p[1]!) * (x - p[0]!);
          expect(side(a, b, px, py) * side(a, b, x, y) < 0 && side([px, py], [x, y], a[0]!, a[1]!) * side([px, py], [x, y], b[0]!, b[1]!) < 0).toBe(false);
        }
      }
  }
});

test("airflow spans both tyre crowns, the engine cover, rear slots and diffuser exits", () => {
  for (const opening of [0, 50, 100]) {
    const { vertices: v } = streamlines({ ...reference, opening }, 36);
    const lanes = new Set<string>();
    for (let j = 0; j < v.length; j += 12) {
      const x = v[j]!, y = v[j + 1]!, z = v[j + 2]!, side = Math.sign(z), span = Math.abs(z);
      if (span > .61 && span < .94 && y > .71 && y < .89) {
        if (Math.abs(x + wheelbase) < .012) lanes.add("front" + side);
        if (Math.abs(x) < .012) lanes.add("rear" + side);
      }
      if (Math.abs(x + 1) < .012 && span < .2 && y - reference.ride / 1000 > crownLine(x)(span) && y < .9) lanes.add("cover" + side);
      if (Math.abs(x - .57) < .016 && y < .19 && span < .5) lanes.add("exit" + side + ":" + Number(span > .15) + Number(span > .33));
      if (Math.abs(x - .32) < .009 && span < .5 && y > .757 && y < .92) lanes.add("slot" + side);
    }
    expect(lanes.size).toBe(14);
  }
});

test("airflow follows the moving rear flaps without crossing their skins midway through the turn", () => {
  for (const opening of [15, 35, 49, 50, 51, 75, 90]) {
    const { vertices: v } = streamlines({ ...reference, opening }, 36);
    let close = 0;
    for (let k = 0; k < v.length; k += 12) {
      const x = v[k]!, y = v[k + 1]! - reference.ride / 1000, z = v[k + 2]!;
      if (x < .4 || x > .71 || y < .63 || y > 1 || z < .15 || z > .5 || Math.abs(v[k + 5]!) < .04) continue;
      // Undo the rotation and sag to measure the distance normal to each chord.
      const [u, h] = rearTurn(x, y, -opening);
      const w = h - rearRise(u, z);
      for (const index of [1, 2]) {
        const f = sections[index]!;
        const a = f.angle * Math.PI / 180;
        const t = ((u - f.x) * Math.cos(a) + (w - f.y) * Math.sin(a)) / f.c;
        if (t <= 0 || t >= 1) continue;
        const clearance = (face: number) => {
          const [px, py] = foil(index, t, 0, face);
          return face * ((w - py) * Math.cos(a) - (u - px) * Math.sin(a));
        };
        const distance = Math.max(clearance(1), clearance(-1));
        if (distance < .01) {
          expect(distance).toBeGreaterThan(0);
          close++;
        }
      }
    }
    expect(close).toBeGreaterThan(0);
  }
});

test("wheel wake has paired circulation, a slower core and downstream recovery", () => {
  for (const x of [.4, .9, 1.6, 3]) {
    const core = tyreWake(x, .25, 0);
    const left = tyreWake(x, .25, -.15);
    const right = tyreWake(x, .25, .15);
    expect(core.axial).toBeGreaterThan(0);
    expect(core.axial).toBeLessThan(left.axial);
    expect(tyreWake(x + .5, .25, 0).axial).toBeGreaterThan(core.axial);
    expect(left.transverse).toBeCloseTo(-right.transverse, 8);
    expect(left.vertical).toBeCloseTo(right.vertical, 8);
    expect(Math.abs(tyreWake(x, 0, .1).vertical)).toBe(0);
    expect(tyreWake(x, .03, .15).transverse * tyreWake(x, .42, .15).transverse).toBeLessThan(0);
  }
});

test("floor entry, cockpit and front suspension routes respect the chassis at both ride limits", () => {
  for (const ride of [18, 95]) for (const opening of [0, 100]) {
    const { vertices: v } = streamlines({ ...reference, ride, opening, frontOpening: 100 - opening }, 36);
    const floor = ride / 1000;
    let inboard = 0, nose = 0, edge = 0, channel = 0;
    for (let k = 0; k < v.length; k += 12) {
      const x = v[k]!, h = v[k + 1]!, z = Math.abs(v[k + 2]!);
      if (Math.abs(v[k + 5]!) < .05) continue;
      const bib = x < floorPlan.lead;
      const base = floor + (bib ? 0 : deck(x, z)), top = floor + (bib ? .028 : floorTop(x, z));
      if (x >= -2.9 && x < -.55 && z < (bib ? keelHalf(x) : .7) && h > base && h < top) throw new Error("Flow inside floor skin");
      if (Math.abs(x + 2.57) < .02 && h < floor && z < .5) channel++;
      if (Math.abs(x + wheelbase) < .014 && z > .27 && z < .45 && h > .27 && h < .39) inboard++;
      if (Math.abs(x + 2.175) < .018 && z < .17 && h > floor + .79) nose++;
      if (Math.abs(x + .82) < .014 && z > .5 && z < .79 && h < floor + deck(x, z)) edge++;
    }
    for (const samples of [inboard, nose, edge, channel]) expect(samples).toBeGreaterThan(0);
  }
});

test("the static contact patch meets the road without sinking the rim", () => {
  expect(loadedTread(0)).toBe(0);
  expect(loadedTread(.007)).toBe(0);
  for (let i = 7; i < 15; i++) expect(loadedTread((i + 1) / 1000)).toBeGreaterThan(loadedTread(i / 1000));
  expect(loadedTread(.355)).toBeCloseTo(.348, 6);
});

function solveVolume(parts: Parameters<typeof volumeFlow>[0]) {
  const solve = volumeFlow(parts, 45, 6);
  let result = solve.next();
  while (!result.done) result = solve.next();
  return result.value;
}

test("empty tunnel preserves uniform flow, pressure and transit time", () => {
  const { paths, residual, imbalance } = solveVolume([]);
  expect(residual).toBe(0);
  expect(imbalance).toBe(0);
  expect(paths.length).toBeGreaterThan(0);
  for (const path of paths) {
    expect(path.length).toBeGreaterThan(500);
    for (let i = 0; i < path.length; i += 5) {
      expect(path[i + 1]).toBe(path[1]);
      expect(path[i + 2]).toBe(path[2]);
      expect(path[i + 3]).toBeCloseTo(0, 6);
      expect(path[i + 4]).toBeCloseTo(path[i]! - path[0]!, 4);
    }
  }
});

test("a thin transverse plate diverts flow while conserving tunnel flux", () => {
  const vertices = [[0, 0], [.5, 0], [.5, .5], [0, .5]].flatMap(([y, z]) => [-2, y!, z!, 0, 0, 0, 0, 0, 0, 0]);
  const { paths, residual, imbalance } = solveVolume([{ vertices, indices: [0, 1, 2, 0, 2, 3] }]);
  expect(residual).toBeLessThanOrEqual(.0002);
  expect(imbalance).toBeLessThan(.01);
  let diverted = 0;
  for (const path of paths) {
    for (let i = 5; i < path.length; i += 5) {
      expect(path[i + 4]!).toBeGreaterThan(path[i - 1]!);
      if (path[i - 5]! < -2 && path[i]! >= -2) {
        expect(Math.max(path[i + 1]!, path[i + 2]!)).toBeGreaterThan(.5);
        if (path[1]! < .5 && path[2]! < .5) diverted++;
      }
    }
  }
  expect(diverted).toBeGreaterThan(0);
}, 15000);

test("wake interpolation respects the road, symmetry plane and signed backflow", () => {
  const sample = solvedWake(reference);
  let lowest = 1;
  for (let x = .75; x <= 3.25; x += .25) {
    for (let y = 0; y <= 1.4; y += .125) {
      expect(sample(x, y, 0).transverse).toBeCloseTo(0, 7);
      for (let z = .0625; z < 1.44; z += .125) {
        const a = sample(x, y, z), b = sample(x, y, -z);
        expect(a.axial).toBeCloseTo(b.axial, 7);
        expect(a.transverse).toBeCloseTo(-b.transverse, 7);
        expect(a.cp).toBeCloseTo(b.cp, 7);
        if (y === 0) expect(a.vertical).toBeCloseTo(0, 7);
        lowest = Math.min(lowest, a.axial);
      }
    }
  }
  expect(lowest).toBeLessThan(0);
  expect(sample(3, .35, .74).axial).toBeGreaterThan(sample(1, .35, .74).axial);
});

test("all three wake modes respond continuously to the setup", () => {
  for (const [key, min, max] of [["ride", 18, 95], ["opening", 0, 100], ["frontOpening", 0, 100]] as const) {
    const [a, b, c] = [min, (max + min) / 2, max].map(n => solvedWake({ ...reference, [key]: n }));
    let distance = 0;
    for (let y = .0625; y < 1.45; y += .125) {
      const start = a!(1, y, .5), mid = b!(1, y, .5), end = c!(1, y, .5);
      expect(mid.axial).toBeCloseTo((start.axial + end.axial) / 2, 5);
      distance += Math.abs(start.axial - end.axial);
    }
    expect(distance).toBeGreaterThan(0);
  }
});

test("rear wing circulation lifts the inboard wake and decreases with flap opening", () => {
  for (const ride of [18, 45, 95]) {
    const shut = solvedWake({ ...reference, ride });
    const open = solvedWake({ ...reference, ride, opening: 100 });
    for (const x of [.85, 1.25, 2]) {
      const y = .84 + ride / 1000;
      expect(shut(x, y, .25).vertical).toBeGreaterThan(open(x, y, .25).vertical);
      expect(open(x, y, .25).vertical).toBeGreaterThan(0);
      expect(shut(x, 0, .25).vertical).toBeCloseTo(0, 7);
      expect(shut(x, y, 0).transverse).toBeCloseTo(0, 7);
    }
  }
});

test("independent flap updates preserve full topology, blade positions and actuator seats", () => {
  const cached = wingBuffer();
  for (const [front, rear] of [[0, 0], [17, 83], [17, 61], [78, 61], [100, 0], [0, 100], [0, 0]] as const) {
    const direct = mesher();
    const { links } = flaps(direct, rear, front);
    cached.update(front, rear);
    expect(cached.sections).toEqual(direct.sections);
    expect(cached.indices).toEqual(new Uint32Array(direct.indices));
    expect(cached.vertices.length).toBe(direct.vertices.length);
    let displacement = 0, normalError = 0;
    for (let i = 0; i < links; i += 10) {
      for (let k = i; k < i + 3; k++) {
        displacement = Math.max(displacement, Math.abs(cached.vertices[k]! - direct.vertices[k]!));
        normalError = Math.max(normalError, Math.abs(cached.vertices[k + 3]! - direct.vertices[k + 3]!));
      }
    }
    expect(displacement).toBeLessThan(1e-6);
    expect(normalError).toBeLessThan(.0004);
    expect(cached.vertices.subarray(links)).toEqual(new Float32Array(direct.vertices.slice(links)));
  }
});

test("car dimensions include the nose, airbox camera and rear overhang", () => {
  const limits = [Infinity, -Infinity, 0, 0];
  for (let i = 0; i < car.vertices.length; i += 10) {
    if (car.vertices[i + 6]! % 20 === 11) continue;
    const x = car.vertices[i]!, h = car.vertices[i + 1]! + .045 * car.vertices[i + 9]!;
    limits[0] = Math.min(limits[0]!, x);
    limits[1] = Math.max(limits[1]!, x);
    limits[2] = Math.max(limits[2]!, h);
    limits[3] = Math.max(limits[3]!, Math.abs(car.vertices[i + 2]!));
  }
  expect(limits[0]).toBeCloseTo(-4.45, 2);
  expect(limits[1]).toBeGreaterThan(.66);
  // The aerials on the camera stand highest, at 1.10 m over the reference plane.
  expect(limits[2]).toBeCloseTo(1.146, 2);
  expect(limits[3]).toBeLessThan(.96);
  expect(frontPoint(0, 0, 0, 0, 1)[0]).toBeCloseTo(-4.38, 3);
  expect(rearPoint(2, 1, span / 2, 0, 0)[0]).toBeGreaterThan(.6);
});

test("full-car paths retain their travel clock and follow the solved wake downstream", () => {
  for (const opening of [0, 100]) {
    const setup = { ...reference, opening, frontOpening: 100 - opening };
    const wake = solvedWake(setup);
    const { vertices: v, indices, podStart, podEnd } = streamlines(setup, 12, air);
    let samples = 0, shoulder = 0;
    for (let i = 0; i < indices.length; i++) {
      const j = indices[i]! * 6;
      const x = v[j]!, y = v[j + 1]!, z = v[j + 2]!;
      if (x < 1.04 || z < 0 || indices[i + 1] !== indices[i]! + 1 || v[j + 5]! > 0) continue;
      const q = wake(x, y, z);
      expect(v[j + 3]).toBeCloseTo(q.cp, 4);
      expect(y).toBeGreaterThan(0);
      if (indices[i + 2] === indices[i]! + 2) {
        const dt = v[j + 16]! - v[j + 4]!;
        expect(dt).toBeGreaterThan(0);
        const mid = wake(x + dt * q.axial / 2, y + dt * q.vertical / 2, z + dt * q.transverse / 2);
        expect(v[j + 12]).toBeCloseTo(x + dt * mid.axial, 4);
        expect(v[j + 13]).toBeCloseTo(y + dt * mid.vertical, 4);
        expect(v[j + 14]).toBeCloseTo(z + dt * mid.transverse, 4);
      }
      if (i >= podStart && i < podEnd) shoulder++;
      samples++;
    }
    expect(samples).toBeGreaterThan(1000);
    expect(shoulder).toBeGreaterThan(100);
    expect(wake(2, 1.8, .25).axial).toBe(1);
    expect(wake(2, .7, 1.8).cp).toBe(0);
  }
});

test("turbulent layers grow on flat walls, thin with acceleration and separate in adverse gradients", () => {
  const solve = (gradient: number, velocity = 65) => boundaryLayer(
    Array.from({ length: 101 }, (_, j) => ({ x: j / 100, y: 0, speed: 1 + gradient * j / 100 })),
    velocity, .1,
  );
  const flat = solve(0);
  expect(flat.separated).toBe(-1);
  const end = flat.stations[100]!;
  expect(end.theta).toBeGreaterThan(.0015);
  expect(end.theta).toBeLessThan(.0022);
  expect(solve(.3).stations[100]!.theta).toBeLessThan(end.theta);
  expect(solve(0, 30).stations[100]!.theta).toBeGreaterThan(end.theta);
  const adverse = solve(-.65);
  expect(adverse.separated).toBeGreaterThan(0);
  expect(adverse.separated).toBeLessThan(100);
  expect(adverse.stations[adverse.separated]!.shape).toBe(2.4);
});

test("the wake cycle preserves mean velocity and pressure within half a quantisation step", () => {
  const history = motionField(wakeMotion);
  const stride = 11 * 12 * 12 * 4;
  expect(history.length).toBe(20 * stride);
  const peak = [0, 0, 0, 0];
  for (let i = 0; i < stride; i++) {
    let sum = 0;
    for (let j = i; j < history.length; j += stride) {
      const value = history[j]! - 128;
      peak[i % 4] = Math.max(peak[i % 4]!, Math.abs(value));
      sum += value;
    }
    expect(Math.abs(sum)).toBeLessThanOrEqual(10);
  }
  expect(peak).toEqual([127, 127, 127, 127]);
  for (const ride of [18, 45, 95]) for (const opening of [0, 50, 100]) {
    const gain = (frontOpening: number) => wakeAmplitude({ ...reference, ride, opening, frontOpening });
    expect(gain(50)).toBeGreaterThan(0);
    expect(gain(50)).toBeCloseTo((gain(0) + gain(100)) / 2, 8);
  }
});

test("the diffuser shear layer releases sooner in the narrower channel and remains inside the roof", () => {
  let previous = floorPlan.kick;
  for (const ride of [18, 45, 95]) {
    const { floorSpeed } = loads({ ...reference, ride });
    const { release, mean, ceiling, edge } = diffuserLayer(reference.speed, floorSpeed);
    expect(release).toBeGreaterThan(previous);
    expect(release).toBeLessThan(floorPlan.exit);
    previous = release;
    for (const { x, y } of edge) {
      const height = mean(x);
      expect(height).toBeGreaterThanOrEqual(0);
      expect(height).toBeLessThanOrEqual(y + 1e-10);
      if (x < release) expect(height).toBeCloseTo(y, 9);
    }
    // Between the keel's flank and the sidewall.
    expect(ceiling(floorPlan.exit, .32)).toBeLessThan(floorPlan.step + ramp(floorPlan.exit));
  }
});

test("the draft a slow machine draws in motion keeps every surface's outline, and strays under 5 mm from the car", () => {
  const points = new Float32Array(car.vertices);
  const indices = complete(draft(points, car.grids));
  expect(car.grids.reduce((sum, { rows, cols }) => sum + 6 * rows * cols, 0)).toBe(car.indices.length);
  expect(indices.length).toBeLessThan(car.indices.length / 3);
  const kept = new Set(indices);
  for (const { first, rows, cols } of car.grids)
    for (const corner of [0, cols, rows * (cols + 1), rows * (cols + 1) + cols]) if (!kept.has(first + corner)) throw new Error("Missing corner " + (first + corner));
  // Each vertex left out lies near a drawn triangle of its own surface.
  let next = 0;
  for (const { first, rows, cols } of car.grids) {
    const width = cols + 1, start = next;
    while (next < indices.length && indices[next]! < first + (rows + 1) * width) next += 6;
    for (let t = start; t < next; t += 6) {
      const [a, b, d] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
      const down = (b - a) / width, right = d - b;
      for (const [i, j] of [[down >> 1, right >> 1], [down >> 1, 0], [0, right >> 1]] as const) {
        const u = i / down, v = j / right;
        const gap = Math.hypot(...[0, 1, 2].map(k => {
          const [p, q, r, s] = [a, b, d, a + right].map(vertex => points[vertex * stride + k]!) as [number, number, number, number];
          // The two triangles meet along the line from the first corner to the last.
          const flat = u > v ? p + u * (q - p) + v * (r - q) : p + v * (s - p) + u * (r - s);
          return flat - points[(a + i * width + j) * stride + k]!;
        }));
        if (gap > .005) throw new Error(`The draft strays ${(1000 * gap).toFixed(1)} mm`);
      }
    }
  }
  expect(next).toBe(indices.length);
});

test("wing shadow updates retain all crossing triangles at both ride limits", () => {
  const { vertices, indices } = car;
  const ranges = shadowRanges(car);
  const middle = indices.length + ranges.split;
  for (const front of [true, false]) {
    const subset = ranges.indices.subarray(front ? indices.length : middle, front ? middle : undefined);
    expect(subset.length).toBeLessThan(indices.length);
    let cursor = 0;
    for (let i = 0; i < indices.length; i += 3) {
      if (indices[i] === subset[cursor] && indices[i + 1] === subset[cursor + 1] && indices[i + 2] === subset[cursor + 2]) {
        cursor += 3;
        continue;
      }
      for (let j = i; j < i + 3; j++) {
        const p = indices[j]! * 10;
        for (const ride of [.018, .095]) {
          const h = vertices[p + 1]! + ride * vertices[p + 9]!;
          const light = (.321 * (vertices[p]! + .44 * h + 1.78) + 1) * 1024;
          if (front ? light < Math.floor(.3 * 2048) : light >= Math.floor(.69 * 2048)) throw new Error("Shadow clipped");
        }
      }
    }
    expect(cursor).toBe(subset.length);
  }
});

test("front feet stay inboard and the rear endplate skirts clear the tyres at minimum ride", () => {
  const v = car.vertices;
  let foot = 0, skirt = Infinity, clearance = Infinity;
  for (let i = 0; i < v.length; i += 10) {
    const x = v[i]!, y = v[i + 1]!, z = Math.abs(v[i + 2]!);
    if (x < -3.65 && y < .115 && v[i + 6]! % 20 === 12) foot = Math.max(foot, z);
    if (v[i + 6]! % 20 === 18 && z > .3) {
      skirt = Math.min(skirt, y);
      if (z > .528) clearance = Math.min(clearance, Math.hypot(x, y + .018 - .348) - .355);
    }
  }
  expect(foot).toBeGreaterThan(.84);
  expect(foot).toBeLessThan(.88);
  expect(skirt).toBeCloseTo(.256, 2);
  expect(clearance).toBeGreaterThan(.035);
});

test("six piston pins follow the bank axes with fixed-length rods through two crank revolutions", () => {
  for (const bank of [-1, 1]) for (let pair = 0; pair < 3; pair++) {
    const axis = bank * Math.PI / 4;
    let low = Infinity, high = -Infinity;
    for (let i = 0; i <= 144; i++) {
      const angle = i * Math.PI / 36;
      const p = crankPose(angle, pair, bank);
      expect(p.y + 0.12 * Math.cos(p.tilt)).toBeCloseTo(p.height * Math.cos(axis), 10);
      expect(p.z + 0.12 * Math.sin(p.tilt)).toBeCloseTo(p.height * Math.sin(axis), 10);
      low = Math.min(low, p.height);
      high = Math.max(high, p.height);
    }
    expect(high - low).toBeCloseTo(0.053, 10);
  }
});

test("exhaust and inlet lift once each per four-stroke cycle and clear the piston", () => {
  for (const type of [-1, 1]) {
    const peak = (type === 1 ? 1.5 : 2.5) * Math.PI;
    expect(valveLift(peak, type)).toBeCloseTo(.01, 9);
    expect(valveLift(peak + 2 * Math.PI, type)).toBeCloseTo(0, 9);
    for (let i = 0; i < 720; i++) {
      const p = crankPose(i * Math.PI / 180, 0, 1);
      const lift = valveLift(p.cycle, type);
      expect(valveLift(p.cycle + 4 * Math.PI, type)).toBeCloseTo(lift, 9);
      expect(.177 - lift).toBeGreaterThan(p.height + .025);
    }
  }
});

test("all eight sequential ratios increase and only the selected fork moves", () => {
  let prior = 0;
  for (let gear = 1; gear <= 8; gear++) {
    expect(driveRatio(gear)).toBeGreaterThan(prior);
    prior = driveRatio(gear);
    for (let fork = 0; fork < 4; fork++) {
      expect(Math.sign(selector(fork, gear))).toBe(fork === Math.floor((gear - 1) / 2) ? (gear % 2 ? -1 : 1) : 0);
    }
  }
  expect(driveRatio(1)).toBeCloseTo(1 / 3, 10);
  expect(driveRatio(8)).toBe(1);
});

test("power unit ranges partition the mesh and every vertex has a valid rigid transform", () => {
  const car = mesher();
  const unit = complete(powerUnitSteps(car));
  const pose = unit.pose(2, 3, 5, 4);
  expect(pose.every(Number.isFinite)).toBe(true);
  let first = 0;
  for (const p of unit.parts) {
    expect(p.start).toBe(first);
    expect(p.end).toBeGreaterThan(first);
    expect(p.end % 3).toBe(0);
    first = p.end;
    // The shade of a part that turns is drawn again every frame, and the rest of it only once.
    expect(p.turning % 3).toBe(0);
    for (let i = p.start; i < p.end; i++) if (car.vertices[car.indices[i]! * 10 + 9]! > 0 !== i >= p.turning) throw new Error(`The ${p.part} mixes what turns with what stands still`);
  }
  expect(first).toBe(car.indices.length);
  let highest = 0;
  for (let i = 9; i < car.vertices.length; i += 10) highest = Math.max(highest, car.vertices[i]!);
  expect(highest + 1).toBe(pose.length / 16);
  for (let i = 0; i < pose.length; i += 16) {
    for (const j of [0, 4, 8]) expect(Math.hypot(pose[i + j]!, pose[i + j + 1]!, pose[i + j + 2]!)).toBeCloseTo(1, 6);
  }
});

test("upright hardpoints stay inside the rims and both rockers preserve the pushrod length", () => {
  type Point = [number, number, number];
  const length = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const front of [true, false]) {
    const rest = suspensionPose(front, 1, 45);
    const innerPlane = front ? .5965 : .52835;
    for (const mm of [0, 18, 25, 45, 62, 80, 95]) {
      const pose = suspensionPose(front, 1, mm);
      const mirrored = suspensionPose(front, -1, mm);
      expect(pose.hub).toEqual(rest.hub);
      expect(pose.pivot[1] - rest.pivot[1]).toBeCloseTo((mm - 45) / 1000, 9);
      expect(length(pose.foot, pose.head)).toBeCloseTo(length(rest.foot, rest.head), 9);
      expect(length(pose.pin, pose.head)).toBeCloseTo(length(rest.pin, rest.head), 9);
      expect(length(pose.pin, pose.pivot)).toBeCloseTo(length(rest.pin, rest.pivot), 9);
      for (const key of ["apex", "base", "heel", "toe", "foot", "head", "pin", "anchor", "pivot", "diff"] as const) {
        const [x, y, z] = pose[key];
        expect(mirrored[key]).toEqual([x, y, -z]);
      }
      for (const [x, y, z] of [pose.apex, pose.base, pose.heel, pose.toe, pose.foot]) {
        expect(z).toBeGreaterThan(innerPlane);
        expect(y - pose.hub[1]).toBeGreaterThan(front ? -.1 : -.04);
        expect(Math.hypot(x - pose.hub[0], y - pose.hub[1])).toBeLessThan(front ? .194 : .174);
      }
      if (!front) for (let i = 0; i <= 32; i++) {
        const x = pose.head[0] + i / 32 * (pose.foot[0] - pose.head[0]);
        const z = pose.head[2] + i / 32 * (pose.foot[2] - pose.head[2]);
        const shaftX = pose.diff[0] * (pose.hub[2] - z) / (pose.hub[2] - pose.diff[2]);
        expect(shaftX - x).toBeGreaterThan(.035 + .019);
      }
    }
  }
});

test("the survival cell and crash structures stay inside the painted skin", () => {
  const skin = car.panels.filter(p => p.delta[1] > .5);
  const section = new Map<number, { wide: number; high: number; low: number }>();
  const at = (x: number) => Math.round(x / .05);
  for (const { start, end } of skin) for (let j = start; j < end; j += 3) {
    const p = [0, 1, 2].map(i => car.indices[j + i]! * 10);
    const xs = p.map(k => car.vertices[k]!);
    for (let i = at(Math.min(...xs)); i <= at(Math.max(...xs)); i++) {
      const s = section.get(i) ?? { wide: 0, high: 0, low: 9 };
      for (const k of p) {
        s.wide = Math.max(s.wide, Math.abs(car.vertices[k + 2]!));
        s.high = Math.max(s.high, car.vertices[k + 1]!);
        s.low = Math.min(s.low, car.vertices[k + 1]!);
      }
      section.set(i, s);
    }
  }
  const mesh = mesher();
  const unit = complete(powerUnitSteps(mesh));
  const cell = unit.parts.filter(p => p.part === "cell" && p.caseSide !== 0);
  expect(cell.map(p => p.caseSide).sort()).toEqual([-1, 1]);
  let nose = 0;
  for (const { start, end } of cell) for (let j = start; j < end; j++) {
    const k = mesh.indices[j]! * 10;
    const [x, y, z] = [mesh.vertices[k]!, mesh.vertices[k + 1]!, Math.abs(mesh.vertices[k + 2]!)];
    const s = section.get(at(x));
    if (!s) throw new Error(`No skin over the cell at ${x}`);
    if (z > s.wide || y > s.high || y < s.low - .001) throw new Error(`Cell breaks the skin at ${x}, ${y}, ${z}`);
    if (x < -3.55) nose++;
  }
  expect(nose).toBeGreaterThan(0);
});

test("the turbo's pipes, the engine and the gearbox meet, and nothing turns through the casing", () => {
  const mesh = mesher();
  const { parts, pose } = complete(powerUnitSteps(mesh));
  const vertices = (part: string, found: (p: [number, number, number], ride: number) => void, cased?: boolean) => {
    for (const range of parts) if (range.part === part && (cased === undefined || cased === (range.caseSide !== 0)))
      for (let j = range.start; j < range.end; j++) {
        const k = mesh.indices[j]! * 10;
        found([mesh.vertices[k]!, mesh.vertices[k + 1]!, mesh.vertices[k + 2]!], mesh.vertices[k + 9]!);
      }
  };
  // Every port has a primary, and the gas has one way out, along the tailpipe.
  for (const s of [-1, 1]) for (let pair = 0; pair < 3; pair++) {
    const port = bankPoint(crankX(pair) + s * .0115, s, .204, .054);
    let gap = Infinity;
    vertices("exhaust", p => { gap = Math.min(gap, Math.hypot(...p.map((n, i) => n - port[i]!))); });
    expect(gap).toBeLessThan(.03);
  }
  let aft = -Infinity, sides = 0;
  vertices("exhaust", ([x, y, z]) => {
    aft = Math.max(aft, x);
    if (x > -.25) sides = Math.max(sides, Math.hypot(y - tailpipeY, z));
  });
  expect(aft).toBeGreaterThan(0);
  expect(sides).toBeLessThan(.065);
  // The car's own pipe starts inside the turbine's, and each wastegate's pipe flares into its skin all the way round.
  const offAxis = (v: ArrayLike<number>, k: number) => {
    const [[, y, z], bore] = tailpipe(v[k]!);
    return Math.hypot(v[k + 1]! - y, v[k + 2]! - z) - bore;
  };
  let hidden = 0;
  for (let k = 0; k < car.vertices.length; k += 10) {
    if (car.vertices[k + 6] !== bronze || car.vertices[k]! > -.22) continue;
    hidden++;
    expect(offAxis(car.vertices, k)).toBeLessThan(-.001);
  }
  expect(hidden).toBeGreaterThan(0);
  const welds = mesh.grids.filter(g => g.rows === 8 && g.cols === 32 && mesh.vertices[10 * g.first]! > -.4);
  expect(welds).toHaveLength(2);
  for (const { first, rows, cols } of welds) {
    const rim = Array.from({ length: cols }, (_, j) => 10 * (first + rows * (cols + 1) + j));
    for (const k of rim) expect(Math.abs(offAxis(mesh.vertices, k))).toBeLessThan(.0005);
    const xs = rim.map(k => mesh.vertices[k]!);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(.06);
  }
  const joints = pose(0, 1, 1);
  // The gear cluster stays inside the casing around it.
  const casing = new Map<number, { low: number; high: number }>();
  const slice = (x: number) => Math.round(x / .02);
  vertices("gearbox", ([x, y, z]) => {
    if (Math.abs(z) > .13) return;
    for (const at of [slice(x) - 1, slice(x), slice(x) + 1]) {
      const c = casing.get(at) ?? { low: 9, high: 0 };
      casing.set(at, { low: Math.min(c.low, y), high: Math.max(c.high, y) });
    }
  }, true);
  vertices("gearbox", ([x, y, z], ride) => {
    const [ahead, height] = joints.subarray(16 * ride + 12) as unknown as [number, number];
    // The suspension's mounts stand still outside it, and the differential turns about the wheels' axis.
    if (!height || joints[16 * ride + 1] || x + ahead < -.48 || x + ahead > -.12) return;
    // What turns sweeps a full circle about its shaft.
    const reach = Math.hypot(y, z);
    const c = casing.get(slice(x + ahead))!;
    for (const at of [height - reach, height + reach])
      if (at < c.low || at > c.high) throw new Error(`The gearbox shows through its casing at ${x + ahead}, ${at}`);
  }, false);
});

test("the cockpit shows the seat with the bodywork on", () => {
  const mesh = mesher();
  const shown = complete(powerUnitSteps(mesh)).parts.filter(showsShut);
  // Each 5 cm square of the seat's middle needs something in it above the cell's floor.
  const covered = new Set<string>();
  for (const { start, end } of shown) for (let j = start; j < end; j++) {
    const k = mesh.indices[j]! * 10;
    if (mesh.vertices[k + 1]! > .2) covered.add(Math.floor(mesh.vertices[k]! / .05) + "/" + Math.floor(mesh.vertices[k + 2]! / .05));
  }
  for (let x = -43; x < -34; x++) for (let z = -3; z < 3; z++) if (!covered.has(x + "/" + z)) throw new Error(`No seat at ${x * .05}, ${z * .05}`);
});

test("the floor's inlet opens forwards under a closed roof, with vanes only below its partition", () => {
  const blocked = obstacles(car);
  for (let z = .36; z < .62; z += .02) {
    // Straight down onto the roof, then up at it from the road.
    for (let x = -2.12; x < -1.6; x += .04) {
      const top = floorTop(x, z), under = deck(x, z);
      expect(blocked([x, .3, z], [x, (top + under) / 2, z])).toBe(true);
      if (z > keelHalf(x) + .07) expect(blocked([x, (top + under) / 2, z], [x, 0, z])).toBe(true);
    }
    // Nothing stands in the mouth above the partition.
    if (z < .55) expect(blocked([-2.25, .174, z], [-2.1, .174, z])).toBe(false);
  }
  // The vanes block a line across the mouth, and hang clear of the road.
  expect(blocked([-2.1, .1, .41], [-2.1, .1, .56])).toBe(true);
  expect(blocked([-2.1, .05, .41], [-2.1, .05, .56])).toBe(false);
  // The chassis side drops straight to the floor at the mouth and on through the duct, with no undercut.
  for (const x of [-2.2, -2.16, -2.12, -2.08]) for (const y of [.035, .05, .08, .12, .16]) {
    const walls = [.335, .32, .305, .29].filter(z => blocked([x, y, z], [x, y, z - .015]));
    expect(walls).not.toBeEmpty();
  }
});

test("the headrest wraps the driver's helmet inside the cockpit's opening, under the halo", () => {
  const body = mesher();
  headrest(body);
  const { vertices: v } = body;
  let behind = 0, left = 0, right = 0;
  for (let k = 0; k < v.length; k += 10) {
    const [x, y, z] = v.slice(k, k + 3) as Point;
    // At its widest the helmet reaches 12 cm round from the driver's eyes.
    if (y > .69 && Math.hypot(x - perches.Driver.eye[0], z) < .12) throw new Error(`Headrest inside the helmet at ${x}, ${y}, ${z}`);
    if (x < -1.55 && Math.abs(z) > sectionAtX(tub, x, openingStart)[4]) throw new Error(`Headrest over the cockpit's rim at ${x}, ${y}, ${z}`);
    expect(y).toBeLessThan(.778);
    if (y < .69) continue;
    if (Math.abs(z) < .1 && x > -1.6) behind++;
    if (Math.abs(x + 1.75) < .05 && z > .14) right++;
    if (Math.abs(x + 1.75) < .05 && z < -.14) left++;
  }
  for (const count of [behind, left, right]) expect(count).toBeGreaterThan(0);

  // Sample both arms along the straight part of the rim, before the pad curves up to the airbox.
  for (const x of [-1.885, -1.83, -1.76, -1.7]) {
    const edge = sectionAtX(tub, x, openingStart)[4];
    const rim = tubShoulder(x, edge);
    for (const side of [-1, 1]) {
      let top = 0, reach = 0;
      for (let k = 0; k < v.length; k += stride) {
        if (Math.abs(v[k]! - x) > .006 || v[k + 2]! * side < 0) continue;
        top = Math.max(top, v[k + 1]!);
        if (Math.abs(v[k + 1]! - rim) < .015) reach = Math.max(reach, Math.abs(v[k + 2]!));
      }
      expect(edge - reach).toBeLessThan(.004);
      expect(top - rim).toBeGreaterThan(.02);
      expect(top - rim).toBeLessThan(.04);
    }
  }
});

test("the halo's two halves meet in one smooth curve over the pillar", () => {
  const [x, y] = haloAt(1), [beforeX, beforeY, beforeZ] = haloAt(.99);
  expect(beforeZ).toBeGreaterThan(.003);
  expect(Math.hypot(x - beforeX, y - beforeY) / beforeZ).toBeLessThan(.03);
});

test("the coolers, exhaust and crash structures stay under the bodywork", () => {
  // The highest and lowest skin in each square centimetre, seen from above.
  const cell = .01, high = new Map<number, number>(), low = new Map<number, number>(), podLow = new Map<number, number>();
  const at = (x: number, z: number) => square(Math.round(x / cell), Math.round(z / cell));
  const ground = car.panels.at(-1);
  for (const panel of car.panels) {
    if (panel === ground || (panel.role && panel.role !== "housing")) continue;
    for (let j = panel.start; j < panel.end; j += 3) {
      const [a, b, c] = [0, 1, 2].map(i => car.vertices.slice(car.indices[j + i]! * 10, car.indices[j + i]! * 10 + 3)) as [Point, Point, Point];
      const edges = ([[a, b], [b, c], [c, a]] as const).map(([p, q]) => Math.hypot(p[0] - q[0], p[2] - q[2]));
      const n = Math.max(1, Math.ceil(Math.max(...edges) / (.7 * cell)));
      for (let i = 0; i <= n; i++) for (let k = 0; k <= n - i; k++) {
        const [x, y, z] = [0, 1, 2].map(m => (i * a[m]! + k * b[m]! + (n - i - k) * c[m]!) / n) as Point;
        const key = at(x, z);
        high.set(key, Math.max(high.get(key) ?? -9, y));
        low.set(key, Math.min(low.get(key) ?? 9, y));
        if (panel.delta[2]) podLow.set(key, Math.min(podLow.get(key) ?? 9, y));
      }
    }
  }
  const mesh = mesher();
  for (const { part, start, end } of complete(powerUnitSteps(mesh)).parts) {
    if (part !== "cooling" && part !== "exhaust" && part !== "frame") continue;
    for (let j = start; j < end; j++) {
      const k = mesh.indices[j]! * 10;
      const [x, y, z] = mesh.vertices.slice(k, k + 3) as Point;
      // The turbo's shaft is drawn about its own axis. The halo and the fuel cell's nose stand in the open cockpit.
      if (mesh.vertices[k + 9] !== 0 || (part === "frame" ? x > -3.6 && x < .1 : x < -1.5 && Math.abs(z) < .3)) continue;
      const key = at(x, z);
      // Under the pods the car's floor would hide what hangs out of them.
      const under = part === "cooling" && Math.abs(z) > .3 ? podLow : low;
      if (!(y < high.get(key)! + .002 && y > under.get(key)! - .002)) throw new Error(`The ${part} breaks the skin at ${x}, ${y}, ${z}`);
    }
  }
});

test("the same suspension links and brakes can be picked on the whole car and on each exposed axle", () => {
  for (const front of [true, false]) for (const side of [-1, 1]) {
    const corner = car.axleParts.filter(p => p.front === front && p.side === side);
    const links = corner.filter(p => p.kind === "arms");
    expect(links.map(p => p.label)).toEqual(front
      ? ["upperWishbone", "upperWishbone", "frontLowerForward", "frontLowerRear", "trackRod"]
      : ["upperWishbone", "upperWishbone", "lowerWishbone", "lowerWishbone", "toeLink"]);
    expect(corner.map(p => p.label)).toContain("caliper");
    expect(corner.map(p => p.label)).toContain("brake");
    for (const { label, start, end } of corner) {
      expect(end).toBeGreaterThan(start);
      expect(car.sections).toContainEqual({ part: label, start, end });
    }
  }
});

test("cutaway picks distinguish the bottom plate, halo, roll hoop and throttle from neighbouring parts", () => {
  const mesh = mesher();
  const { parts } = complete(powerUnitSteps(mesh));
  function nearest(x: number, y: number, z: number) {
    let distance = Infinity, picked;
    for (const { label, start, turning } of parts) for (let i = start; i < turning; i++) {
      const p = mesh.indices[i]! * stride;
      const d = (mesh.vertices[p]! - x) ** 2 + (mesh.vertices[p + 1]! - y) ** 2 + (mesh.vertices[p + 2]! - z) ** 2;
      if (d < distance) {
        distance = d;
        picked = label;
      }
    }
    expect(distance).toBeLessThan(.03 ** 2);
    return picked;
  }
  expect(nearest(-.669, .021, .0975)).toBe("engine");
  expect(nearest(-2.512, .646, 0)).toBe("halo");
  expect(nearest(-1.45, .948, 0)).toBe("rollHoop");
  expect(nearest(-.697, .445, -.118)).toBe("throttle");
});

test("every part that can be tapped has a name, and every name has a part", () => {
  const wings = wingBuffer();
  const unit = mesher();
  const { parts } = complete(powerUnitSteps(unit));
  suspension(unit);
  const labels = new Set([
    ...car.sections.map(p => p.part),
    ...wings.sections.map(p => p.part),
    ...parts.map(p => p.label),
    ...unit.axleParts.map(p => p.label),
  ]);
  expect(Object.keys(partInfo).sort()).toEqual([...labels].sort());
});

test("the opened car draws without flat values, which cost Safari a copy of the mesh's indices per draw", () => {
  for (const source of [vertex, fragment, circuitVertex, circuitFragment]) expect(source).not.toMatch(/^\s*flat\s/m);
  // So a triangle's corners must agree on what the shaders round.
  const works = mesher();
  complete(powerUnitSteps(works));
  suspension(works);
  const meshes = [
    { ...pack(car), stride, at: 6 },
    { ...wingBuffer(), stride, at: 6 },
    { ...pack(works), stride, at: 6 },
    { ...pack(wheelMesh(stride)), stride, at: 6 },
    { ...scenery(), stride: 6, at: 5 },
  ];
  for (const { vertices, indices, stride, at } of meshes) {
    const kind = (i: number) => vertices[indices[i]! * stride + at]!;
    let mixed = 0;
    for (let i = 0; i < indices.length; i += 3) if (!Number.isInteger(kind(i)) || kind(i) !== kind(i + 1) || kind(i) !== kind(i + 2)) mixed++;
    expect(mixed).toBe(0);
  }
});

test("a ray finds the nearest part where the shader places it: shifted, mounted, turned by a joint, and never behind the eye", () => {
  const shot = { eye: [0, 0, 5], across: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], scale: 1, aspect: 1, yaw: 0, pitch: 0 } satisfies Shot;
  const square = (z: number, ride = 0) => {
    const mesh = mesher();
    mesh.ride = ride;
    mesh.grid(0, 1, 1, (u, v) => [u - 0.5, v - 0.5, z]);
    return pack(mesh);
  };
  const ray = (x = 0.02, y = 0.01) => partRay(shot, [x, y], 0, 0);
  const plain = ray();
  plain.meet(square(0), "nose");
  plain.meet(square(6), "seat");
  expect(plain.part).toBe("nose");
  plain.meet(square(1), "halo");
  plain.meet(square(-1), "floor");
  expect(plain.part).toBe("halo");
  const wide = ray(0.3);
  wide.meet(square(0), "nose");
  expect(wide.part).toBeUndefined();
  wide.shift(1.5, 0, 0);
  wide.meet(square(0), "nose");
  expect(wide.part).toBe("nose");
  const moved = (x: number) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);
  const mounted = ray(0.3);
  mounted.mount(moved(1.5), 0, 0);
  mounted.meet(square(0), "rim");
  expect(mounted.part).toBe("rim");
  const jointed = ray(0.3);
  jointed.joints(new Float32Array([...moved(0), ...moved(1.5)]));
  jointed.meet(square(0, -1), "engine");
  expect(jointed.part).toBeUndefined();
  jointed.meet(square(0, -2), "crank");
  expect(jointed.part).toBe("crank");
  const raised = partRay(shot, [0.02, 0.3], 1.5, 0);
  raised.meet(square(0), "floor");
  expect(raised.part).toBeUndefined();
  raised.meet(square(0, 1), "nose");
  expect(raised.part).toBe("nose");
});

test("looking only inside the runs a ray passes finds the same part as looking at every triangle", () => {
  const open = mesher();
  const unit = complete(powerUnitSteps(open));
  for (let i = 9; i < open.vertices.length; i += stride) open.vertices[i] = -1 - open.vertices[i]!;
  suspension(open);
  const joints = unit.pose(1.1, 0.7, 3, 0.4);
  const bounded = (mesh: Shape) => ({ ...mesh, runs: complete(boundRuns(mesh)) });
  const outside = pack(car),
    inside = pack(open);
  const quick = [bounded(outside), bounded(inside)] as const;
  const found = new Set<string>();
  for (const [yaw, pitch, ride, lean] of [[-0.57, 0.255, 0.045, 0], [0.7, 0.4, 0.09, 0.004], [2.2, -0.5, 0.03, -0.004]] as const) {
    const view = { ...home, yaw, pitch, panX: 0, panY: 0, panZ: 0 };
    const shot = frameShot({ view, centre: 0.44, lateral: 0, exhaust: 0, seated: 0, perch: [0, 0, 0], closer: 1, room: 1 }, 1.2);
    for (const [x, y] of [[-0.5, 0], [-0.25, 0.05], [0, 0], [0.2, -0.05], [0.4, 0]] as const) {
      const [every, some] = [[outside, inside] as const, quick].map(([shell, works]) => {
        const skin = partRay(shot, [x, y], ride, lean),
          engine = partRay(shot, [x, y], ride, lean);
        skin.meet(shell, car.sections);
        engine.joints(joints);
        for (const part of unit.parts) engine.meet(works, part.label, part.start, part.end);
        return [skin.part, engine.part];
      });
      expect(some).toEqual(every!);
      for (const part of every!) if (part) found.add(part);
    }
  }
  expect(found.size).toBeGreaterThan(10);
});

test("a ray at any point of the heave spring meets it, however far its mount stretches it", () => {
  const open = mesher();
  suspension(open);
  const every = pack(open),
    some = { ...every, runs: complete(boundRuns(every)) };
  const { side, start, end } = open.axleParts.find(part => part.kind === "spring")!;
  const { frames, update } = runningFrames(true, side);
  update(95, 0);
  const frame = frames.spring!;
  let met = 0;
  for (const yaw of [-1.16, -0.4, 0.5]) for (const pitch of [0.2, 0.8]) {
    const view = { ...home, target: -3.4, yaw, pitch, zoom: 1.68, panX: 0, panY: 0, panZ: 0 };
    const shot = frameShot({ view, centre: 0.355, lateral: 0, exhaust: 0, seated: 0, perch: [0, 0, 0], closer: 1, room: 1 }, 1.5);
    for (let i = start; i < end; i += 9) {
      const [x, y, z] = every.vertices.subarray(every.indices[i]! * stride) as unknown as Point;
      const away = [0, 1, 2].map(k => frame[k]! * x + frame[4 + k]! * y + frame[8 + k]! * z + frame[12 + k]! - shot.eye[k]!) as Point;
      const [across, up, depth] = [shot.across, shot.up, shot.forward].map(axis => axis[0] * away[0] + axis[1] * away[1] + axis[2] * away[2]) as Point;
      const [full, quick] = [every, some].map(shape => {
        const ray = partRay(shot, [(across * shot.scale) / (depth * shot.aspect), (up * shot.scale) / depth], 0.095, 0);
        ray.mount(frame, 0, 0);
        ray.meet(shape, "spring", start, end);
        return ray.part;
      });
      expect(quick).toBe(full!);
      if (full) met++;
    }
  }
  expect(met).toBeGreaterThan(1000);
});

test("all four brake scoops fit their aperture envelopes and feed stationary drums", () => {
  const ducts = car.axleParts.filter(p => p.kind === "duct");
  expect(ducts).toHaveLength(4);
  for (const { front, side, start, end } of ducts) {
    const { diameter, width, height, x, y } = brakeOpening(front);
    expect(diameter).toBeGreaterThanOrEqual(front ? .325 : .26);
    expect(diameter).toBeLessThanOrEqual(front ? .345 : .28);
    expect(width + .014).toBeLessThan(front ? .125 : .1);
    expect(height).toBeLessThan(front ? .2 : .175);
    expect((width + .014) * height).toBeLessThan(front ? .015 : .01);
    expect(x - .008).toBeGreaterThan(front ? .18 : .1);
    expect(y - height / 2).toBeGreaterThan(-.05);
    const { hub } = suspensionPose(front, side, 45);
    let inlet = 0, outlet = 0, depth = 0;
    for (let j = start; j < end; j++) {
      const k = car.indices[j]! * 10;
      const dx = car.vertices[k]! - hub[0];
      const dz = side * (car.vertices[k + 2]! - hub[2]);
      if (car.vertices[k + 9] !== 0 || !Number.isFinite(dx + dz + car.vertices[k + 1]!)) throw new Error("Invalid stationary duct");
      if (dz < 0) {
        inlet = Math.max(inlet, -dx);
        outlet = Math.max(outlet, dx);
      }
      depth = Math.max(depth, dz);
    }
    expect(inlet).toBeGreaterThan(x);
    expect(outlet).toBeGreaterThan(x);
    expect(depth).toBeGreaterThan(.05 + .06 * (front ? .334 : .4203));
  }
});

test("operating speed changes the wing circulation and channel losses independently of dynamic pressure", () => {
  for (const ride of [18, 45, 95]) for (const opening of [0, 50, 100]) {
    const setup = { ride, opening, frontOpening: opening };
    const low = operatingLoads({ ...setup, speed: 60 });
    const high = operatingLoads({ ...setup, speed: 340 });
    expect(low.q / high.q).toBeCloseTo((60 / 340) ** 2, 10);
    // Turned over, the last flap pushes up, so a thinner layer strengthens it against the rest of the wing.
    if (opening < 100) expect(low.cl).toBeLessThan(high.cl);
    else {
      const last = ({ panels }: typeof low) => panels.slice(20).reduce((sum, p) => sum + p.strength, 0);
      expect(last(low)).toBeLessThan(0);
      expect(last(high)).toBeLessThan(last(low));
    }
    expect(low.foreWing.cl).toBeLessThan(high.foreWing.cl);
    expect(low.throat).toBeLessThan(high.throat);
    expect(low.floorCp(floorPlan.kick)).toBeGreaterThan(high.floorCp(floorPlan.kick));
    for (const result of [low, high]) {
      expect(result.foreWing.field(-4.19, -ride / 1000).w).toBeCloseTo(0, 9);
      expect(result.floorCp(floorPlan.exit)).toBeCloseTo(0, 9);
      expect(result.floorSpeed(floorPlan.exit) * (ride + 1000 * channelRise(floorPlan.exit))).toBeCloseTo(result.throat * ride, 8);
      expect(result.wingLoad / result.q).toBeCloseTo(result.cl * span * sections.reduce((sum, s) => sum + s.c, 0), 8);
    }
  }
});

test("mean wake rise changes with speed at fixed geometry and responds more strongly to rear flap opening", () => {
  for (const ride of [18, 45, 95]) {
    const rise = (speed: number, opening: number) => wakeRise({ ride, opening, speed });
    const low = rise(60, 0), high = rise(340, 0), open = rise(340, 100);
    if (low === null || high === null || open === null) throw new Error("Wake tracer did not reach the measurement plane");
    expect(low).toBeGreaterThan(open);
    expect(low).toBeLessThan(high);
    expect(high - low).toBeLessThan(.1 * high);
    for (const speed of [60, 340]) {
      const wake = solvedWake({ ride, speed, opening: 0 });
      expect(wake(1.3, 0, .4).vertical).toBeCloseTo(0, 9);
      expect(wake(1.3, .9, 0).transverse).toBeCloseTo(0, 9);
      expect(wake(1.3, .6, .8).axial).toBeCloseTo(wake(1.3, .6, -.8).axial, 9);
    }
  }
});

test("air speed moves rendered paths through both tyre wakes, the sidepod and the diffuser", () => {
  function points(speed: number) {
    const { vertices: v, indices, podStart, podEnd } = streamlines({ ...reference, speed }, 12, air);
    const samples = new Map<string, number[]>();
    const add = (name: string, k: number) => {
      if (!samples.has(name)) samples.set(name, []);
      samples.get(name)!.push(v[k + 1]!, v[k + 2]!);
    };
    for (let k = 0; k < v.length; k += 12) {
      const x = v[k]!, y = v[k + 1]!, z = v[k + 2]!;
      if (z < 0) continue;
      if (Math.abs(x + 2.79) < .008 && z > .7 && y < .5) add("front", k);
      if (Math.abs(x - .497) < .006 && z > .6 && y < .5) add("rear", k);
      if (Math.abs(x - .45) < .014 && y < .11 && z < .5) add("floor", k);
    }
    for (let j = podStart; j < podEnd; j++) {
      const k = 6 * indices[j]!;
      if (Math.abs(v[k]! + 1.12) < .02) add("pod", k);
    }
    return samples;
  }
  const slow = points(60), fast = points(340);
  for (const region of ["front", "rear", "floor", "pod"]) {
    const a = slow.get(region), b = fast.get(region);
    if (!a || !b) throw new Error("Missing sample " + region);
    expect(a.length).toBe(b.length);
    expect(a.some((n, i) => Math.abs(n - b[i]!) > .0001)).toBe(true);
    if (region === "front" || region === "rear") {
      expect(a.every((n, i) => Math.abs(n - b[i]!) < .01)).toBe(true);
    }
  }
});

test("the diffuser separation point moves continuously between sampling stations", () => {
  for (const ride of [18, 45, 95]) {
    let previous = -Infinity;
    for (let speed = 60; speed <= 340; speed++) {
      const { floorSpeed } = operatingLoads({ ...reference, speed, ride });
      const { release, edge, layer } = diffuserLayer(speed, floorSpeed);
      expect(release).toBeGreaterThan(edge[layer.separated - 1]!.x);
      expect(release).toBeLessThanOrEqual(edge[layer.separated]!.x);
      if (speed > 60) {
        expect(release).toBeGreaterThan(previous);
        expect(release - previous).toBeLessThan(.0003);
      }
      previous = release;
    }
  }
});

test("wake recovery continues to the outlet at every speed without overrunning the baked field", () => {
  const ref = solvedWake(reference);
  for (const speed of [60, 120, 240, 340]) {
    const sample = solvedWake({ ...reference, speed });
    for (const x of [.75, 3.25]) {
      expect(sample(x, .35, .74).axial).toBeCloseTo(ref(x, .35, .74).axial, 8);
    }
    expect(sample(3.25, .35, .74).axial).toBeGreaterThan(sample(3.1, .35, .74).axial);
  }
});

test("rendered diffuser tubes conserve volume flux through separation and lateral expansion", () => {
  for (const ride of [18, 45, 95]) for (const speed of [60, 340]) {
    const setup = { ...reference, ride, speed };
    const { vertices: v } = streamlines(setup, 12);
    let checked = 0;
    // Each particle keeps its lane and its fraction of the gap, so speed
    // times height is its flux. The step time holds the speed at its far end.
    for (let k = 12; k + 12 < v.length; k += 12) {
      if (v[k]! < -1.51 || v[k]! > -1.48 || v[k + 1]! > ride / 1000 || Math.abs(v[k + 2]!) >= .345) continue;
      let flux = 0;
      for (let i = k; v[i]! <= floorPlan.exit; i += 12) {
        const u = (v[i]! - v[i - 12]!) / (v[i + 4]! - v[i - 8]!);
        const current = u * v[i + 1]!;
        if (i === k) flux = current;
        expect(v[i + 2]!).toBe(v[k + 2]!);
        expect(current / flux).toBeCloseTo(1, 3);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(500);
  }
});

test("the slotted wing leaves a forward-flowing wake and modest speed sensitivity at fixed ride", () => {
  const area = (speed: number) => {
    const r = operatingLoads({ ...reference, speed });
    return (r.down + r.frontLoad) / r.q;
  };
  const gain = area(340) / area(60) - 1;
  expect(gain).toBeGreaterThan(.02);
  expect(gain).toBeLessThan(.1);
  // At the loaded attitude of the 55 mm baseline, split the Reynolds gain.
  // Wall friction and displacement in the floor channel dominate it.
  const attitude = settle(
    { ...platform, rest: 55 },
    (ride, frontRide) => operatingLoads({ ride, frontRide, opening: 0, frontOpening: 0, speed: 240 }),
    solution => solution.axles,
  );
  const parts = (speed: number) => {
    const r = operatingLoads({ ride: attitude.ride, frontRide: attitude.wing, opening: 0, frontOpening: 0, speed });
    return { wings: (r.wingLoad + r.frontLoad) / r.q, floor: r.floorLoad / r.q };
  };
  const [slow, fast] = [parts(60), parts(340)];
  expect(fast.wings / slow.wings - 1).toBeGreaterThan(0);
  // Compressibility alone allows 4% at 340 km/h, and the thinner layers open the slots a little.
  expect(fast.wings / slow.wings - 1).toBeLessThan(.05);
  expect(fast.floor / slow.floor - 1).toBeGreaterThan(.1);
  expect(fast.floor / slow.floor - 1).toBeLessThan(.25);
  for (const speed of [60, 240, 340]) {
    const setup = { ...reference, speed };
    const probe = solvedWake(setup)(1, .885, 0);
    expect(probe.axial).toBeGreaterThan(.65);
    expect(probe.axial).toBeLessThan(1);
    expect(probe.vertical / probe.axial).toBeLessThan(.45);
    const rise = wakeRise(setup);
    expect(rise).toBeGreaterThan(.15);
    expect(rise).toBeLessThan(.32);
  }
});

test("the reconstructed mean velocity conserves mass between wake stations", () => {
  const h = .01;
  for (const [ride, opening, speed] of [[18, 100, 60], [45, 0, 240], [95, 50, 340]] as const) {
    const f = solvedWake({ ride, opening, speed });
    let total = 0, count = 0;
    for (let x = .8; x < 3.2; x += .1) for (let y = .02; y < 1.43; y += .1) for (let z = .02; z < 1.43; z += .1) {
      const dx = f(x + h, y, z).axial - f(x - h, y, z).axial;
      const dy = f(x, y + h, z).vertical - f(x, y - h, z).vertical;
      const dz = f(x, y, z + h).transverse - f(x, y, z - h).transverse;
      total += Math.abs(dx + dy + dz) / Math.max(1e-8, Math.abs(dx) + Math.abs(dy) + Math.abs(dz));
      count++;
    }
    expect(total / count).toBeLessThan(.03);
  }
});

test("the wheelbase, rear wing and airbox fit the FIA's 2026 reference volumes", () => {
  // C2.3 and C3.11.1. Heights are from the reference plane, in metres.
  expect(wheelbase).toBeLessThanOrEqual(3.4);
  expect(span / 2).toBeLessThanOrEqual(.575);
  for (const z of [0, .2, .4, span / 2]) for (const element of [0, 1, 2]) for (const face of [-1, 1]) {
    for (let k = 0; k <= 40; k++) {
      const [x, y] = rearPoint(element, k / 40, z, face, 0);
      expect(x).toBeGreaterThan(.165);
      expect(x).toBeLessThan(.631);
      expect(y).toBeGreaterThan(.725);
      expect(y).toBeLessThan(.8805);
    }
  }
  // The airbox and engine cover end at 970 mm. Only the camera and its mast stand higher.
  let top = 0;
  for (let i = 0; i < car.vertices.length; i += 10) {
    const [x, y, z] = car.vertices.slice(i, i + 3) as Point;
    if ((x < -1.48 || x > -1.26) && x < .1 && Math.abs(z) < .15) top = Math.max(top, y);
  }
  expect(top).toBeGreaterThan(.94);
  expect(top).toBeLessThan(.971);
});

test("the rear wing sags in the middle under a straight trailing edge, as photographed from behind", () => {
  const lowest = (z: number) => Math.min(...Array.from({ length: 41 }, (_, k) => rearPoint(0, k / 40, z, -1, 0)[1]));
  const slot = (z: number) => rearPoint(2, 0, z, 0, 0)[1];
  for (const z of [0, .3, span / 2]) expect(rearPoint(2, 1, z, 0, 0)[1]).toBeCloseTo(.874, 3);
  expect(lowest(0)).toBeCloseTo(.73, 2);
  expect(lowest(span / 2)).toBeCloseTo(.785, 2);
  expect(slot(0)).toBeCloseTo(.795, 2);
  expect(slot(span / 2)).toBeCloseTo(.835, 2);
});

test("the engine cover's spine follows the ridge measured from photos of the car raced from Baku", () => {
  for (const [x, height] of [[-.945, .934], [-.79, .877], [-.695, .832], [-.62, .79], [-.53, .744], [-.454, .707], [-.358, .666]] as const)
    expect(Math.abs(coverSkin(x, Math.PI / 2 - .02)[1] - height)).toBeLessThan(.012);
  // Its walls flare into the shoulders without a step, as far as the dip over the tailpipe.
  for (let x = -1.29; x < -.5; x += .05) {
    let last = coverSkin(x, 0);
    for (let angle = .02; angle < Math.PI / 2; angle += .02) {
      const next = coverSkin(x, angle);
      expect(next[1]).toBeGreaterThanOrEqual(last[1] - 1e-6);
      last = next;
    }
  }
});

test("the gearbox, hybrid drive and rear light sit where the FIA's 2026 rules put them", () => {
  // C9.5.1. Lengths are in metres, heights from the reference plane.
  const [axle, height] = diffCentre;
  expect(outputY - crankY).toBeGreaterThanOrEqual(.09);
  expect(outputY - crankY).toBeLessThanOrEqual(.11);
  expect(Math.abs(axle)).toBeLessThanOrEqual(.06);
  expect(height).toBeGreaterThanOrEqual(.26);
  expect(height).toBeLessThanOrEqual(.28);
  expect(axle - gearFace(0)).toBeGreaterThanOrEqual(.39);
  expect(axle - gearFace(0)).toBeLessThanOrEqual(.45);
  expect(gearFace(7) + gearWidth - gearFace(0)).toBeGreaterThanOrEqual(.175);
  expect(gearWidth).toBeGreaterThanOrEqual(.012);
  expect(2 * crownRadius).toBeGreaterThanOrEqual(.205);
  // C5.18: the motor-generator lies wholly ahead of the engine's front face.
  const mesh = mesher();
  const unit = complete(powerUnitSteps(mesh));
  const pose = unit.pose(0, 0, 1);
  for (const { start, end } of unit.parts.filter(p => p.part === "battery")) for (let j = start; j < end; j++) {
    const k = mesh.indices[j]! * 10;
    if (mesh.vertices[k]! + pose[16 * mesh.vertices[k + 9]! + 12]! > engineFront + .005) throw new Error("The motor-generator reaches into the engine");
  }
  // C14.3.2: the light's rear face stands at least 750 mm behind the final drive.
  const light = [Infinity, -Infinity, -Infinity];
  for (let i = 0; i < car.vertices.length; i += 10) {
    const [x, y, z] = car.vertices.slice(i, i + 3) as Point;
    if (car.vertices[i + 6]! % 20 !== lamp || Math.abs(z) > .1) continue;
    light[0] = Math.min(light[0]!, y);
    light[1] = Math.max(light[1]!, y);
    light[2] = Math.max(light[2]!, x);
  }
  expect(light[2]! - axle).toBeGreaterThanOrEqual(.75);
  expect((light[0]! + light[1]!) / 2).toBeCloseTo(.3, 3);
});

test("a finish compiled on its own settles both choices the shared shader leaves open", () => {
  const open = ["uniform bool painted;", "uniform int paintMode;"];
  for (const choice of open) expect(fragment).toContain(choice);
  for (const painted of [true, false]) {
    const source = finishFragment(painted);
    for (const choice of open) expect(source).not.toContain(choice);
    expect(source).toContain(`const bool painted=${painted};`);
  }
});
