import { sectionAtX } from "./bodywork";
import { endplateFace } from "./bodyMesh";
import { fieldRide, isAir, sampleCarField, samplePlate } from "./carField";
import { mix, smooth, table, type V } from "./maths";
import { hubHeight, rearTyre } from "./tyres";
import { endplateBeam, rearEndplate } from "./wings";

const lift = fieldRide / 1000;
const [nose, tail] = [rearEndplate[0]![0]!, rearEndplate.at(-1)![0]!];
/** How far inside the plate's outline a place lies, in metres. */
function within(x: number, y: number) {
  if (x <= nose || x >= tail) return -1;
  const [, foot, top] = sectionAtX(rearEndplate, x);
  return Math.min(x - nose, y - foot!, top! - y);
}
/** Where the plate's front edge crosses each height. */
const front = table(
  Array.from({ length: 30 }, (_, i) => {
    const y = mix(0.28, 0.86, i / 29);
    let x = nose;
    while (x < tail && within(x, y) < 0) x += 0.004;
    return [y, x];
  }),
);
const face = (x: number, y: number) => (within(x, y) > 0 ? endplateFace(x, y) : endplateBeam(y) + 0.004);

/**
 * Particle paths over the rear endplate's creased outer face, for a wing with that circulation. Stations hold x, height
 * above the reference plane, z and velocity over inlet speed.
 */
export function* tracePlate(air: Uint32Array, count: number, circulation: number): Generator<number[]> {
  const v: V = [0, 0, 0],
    near: V = [0, 0, 0];
  function velocity(x: number, y: number, z: number) {
    sampleCarField(air, x, y + lift, z, v);
    const share = smooth((within(x, y) + 0.01) / 0.05);
    if (share) {
      samplePlate(air, x, y, z - face(x, y), circulation, near);
      for (const axis of [0, 1, 2] as const) v[axis] = mix(v[axis], near[axis], share);
    }
    return Math.hypot(...v);
  }
  function trace([x, y, z]: V, step: number) {
    const points: number[] = [];
    for (let i = 0; i < 90; i++) {
      const speed = velocity(x, y, z);
      if (speed < 0.12 || y < 0.05) break;
      points.push(x, y, z, speed);
      if (step > 0 ? x >= 0.75 : x < -0.45) break;
      const half = step / speed / 2;
      const k = step / velocity(x + half * v[0], y + half * v[1], z + half * v[2]);
      x += k * v[0];
      y += k * v[1];
      z += k * v[2];
      if (within(x, y) > -0.02) z = Math.max(z, face(x, y) + 0.005);
      // The tyre is no part of the solved bodywork. The paths ahead of the plate pass between the two.
      if (Math.hypot(x, y + lift - hubHeight(rearTyre)) < rearTyre.radius + 0.03) z = Math.min(z, 0.632);
      if (step < 0 && x < nose && !isAir(air, x, y + lift, z)) break;
    }
    return points;
  }
  // Half pass the front edge, and half come down over the crown, as the wing's load draws them.
  for (let i = 0; i < count; i++) {
    const f = (Math.floor(i / 2) + 0.5) / Math.ceil(count / 2);
    let x = mix(0.24, 0.68, f),
      y = 0.84;
    if (i % 2) {
      y = mix(0.38, 0.84, f);
      x = front(y) + 0.05;
    }
    const seed: V = [x, y, face(x, y) + ((i >> 1) % 2 ? 0.014 : 0.007)];
    const back = trace(seed, -0.014),
      points: number[] = [];
    for (let k = back.length - 4; k > 0; k -= 4) points.push(...back.slice(k, k + 4));
    yield points.concat(trace(seed, 0.014));
  }
}
