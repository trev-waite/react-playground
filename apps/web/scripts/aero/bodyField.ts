import { Worker } from "node:worker_threads";
import { codeAir, dropped } from "../../src/live/shaders/F1Aero/bodyAir";
import { chassis } from "../../src/live/shaders/F1Aero/bodyMesh";
import { bulkheads } from "../../src/live/shaders/F1Aero/bulkheads";
import { airBoxes, airDims, plateBox, velocityRange } from "../../src/live/shaders/F1Aero/carField";
import { clamp, type V } from "../../src/live/shaders/F1Aero/maths";
import { mesher } from "../../src/live/shaders/F1Aero/mesher";
import { slices } from "../../src/live/shaders/F1Aero/slices";
import type { Job, Replies } from "./airWorker";
import { endplateAir, endplateFill } from "./endplateAir";
import { boxOver, openShare, potentialFlow, type Raster, rasterize, sampled, type Solved } from "./fineAir";

/** The car's bodywork with its openings sealed. */
export function sealedCar() {
  const car = mesher();
  chassis(car);
  const sealed = slices(bulkheads(700));
  sealed.run();
  return [{ vertices: new Float32Array(car.vertices), indices: new Uint32Array(car.indices) }, sealed.result!, endplateFill()];
}

type Parts = ReturnType<typeof sealedCar>;
/** The tunnel the whole car is solved in. Every closer box must fit inside it. */
export const tunnel = [[-5.476, 2.588], [0, 1.76], [0, 1.568]] as const;
/** In cells half the size the page keeps. */
const wholeCar = (parts: Parts) => rasterize(parts, boxOver(tunnel, [0.018, 0.011, 0.014]), 2, 0.02);
// Round each finer grid: the box it is solved in, wider than the part the page keeps, and its cells.
export const closeUps = [
  { spans: [[-3.1, -0.86], [0.4, 1.4], [0, 0.6]], spacing: [0.01, 0.0065, 0.008] },
  { spans: [[-3.06, -0.78], [0, 1.2], [0.12, 1.1]], spacing: [0.012, 0.008, 0.01] },
] as const;
export const closeRaster = (parts: Parts, { spans, spacing }: (typeof closeUps)[number]) => rasterize(parts, boxOver(spans, spacing), 2, 0.009);

/** Every cell of the finer solutions' own rasters, as the page will read them: 3 in open air, 0 in the bodywork. */
export function* airKinds(parts: Parts, rasters: Raster[] = [wholeCar(parts), ...closeUps.map(box => closeRaster(parts, box))]) {
  for (const [n, { dims, spacing, start }] of airBoxes.entries())
    for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
      const from = [i, j, k].map((c, axis) => start[axis]! + c * spacing[axis]!) as V;
      yield openShare(rasters[n]!, from, from.map((p, axis) => p + spacing[axis]!) as V) >= 0.5 ? 3 : 0;
    }
}

/** Rounds to the levels `codeAir` keeps. */
export function pack(velocity: V, kind: number) {
  if (!velocity.every(Number.isFinite)) throw new Error("The solve left a velocity that is not a number.");
  const level = (v: number) => clamp(Math.round((((v - velocityRange[0]) / velocityRange[1]) * 1023) / 2 ** dropped), 0, 1023 >> dropped) << dropped;
  return velocity.reduce((packed, v, axis) => packed | (level(v) << (10 * axis)), kind << 30) >>> 0;
}

/** Starts a solve in a thread of its own. What each gives depends on its inputs alone, never on which ends first. */
function start<J extends Job>(job: J) {
  const worker = new Worker(new URL("./airWorker.ts", import.meta.url), { workerData: job });
  const reply = new Promise<Replies[J]>((done, fail) => {
    worker.once("message", done);
    worker.once("error", fail);
    worker.once("exit", () => fail(new Error(`The solve of the ${job} ended without an answer.`)));
  });
  return { worker, reply };
}

/** The air around the drawn car's bodywork. One solution rides with the body in every setup. */
export async function bodyField(note: (line: string) => void) {
  // Everything but the wing's flow needs the whole car's around it, and gets its own box ready meanwhile.
  const wing = start("wing"),
    car = start("car"),
    cockpit = start("cockpit"),
    inlet = start("inlet");
  const replies = Promise.all([cockpit.reply, inlet.reply, car.reply, wing.reply]);
  const parts = sealedCar();
  const texels = new Uint32Array(airDims[0] * airDims[1] * airDims[2]);
  const place = (i: number, j: number, k: number) => i + airDims[0] * (j + airDims[1] * k);
  const wide = wholeCar(parts),
    whole = potentialFlow(wide, x => -x);
  const report = (name: string, { passes, rounds, moved }: Solved) => note(`${name}: ${passes} passes of up to ${rounds} rounds, the last moved the air ${moved.toExponential(1)}`);
  report("whole car", whole.solved);
  for (const { worker } of [car, cockpit, inlet]) worker.postMessage({ ...whole.solved, velocity: [] });
  const [cockpitAir, inletAir, carAir, wingAir] = await replies;
  report("cockpit", cockpitAir.solved);
  report("sidepod inlet", inletAir.solved);
  report("endplate, car", carAir);
  report("endplate, wing", wingAir);
  const flows = [whole, sampled(cockpitAir.solved), sampled(inletAir.solved)];
  const kinds = airKinds(parts, [wide, cockpitAir.raster, inletAir.raster]);
  for (const [n, { dims, spacing, start, layer }] of airBoxes.entries())
    for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
      const kind = kinds.next().value!;
      // The mean over the cell, from what of it is in the air.
      const sum: V = [0, 0, 0];
      let count = 0;
      for (let m = 0; m < 8; m++) {
        const at = [i, j, k].map((c, axis) => start[axis]! + (c + ((m >> axis) & 1 ? 0.75 : 0.25)) * spacing[axis]!) as V;
        const v = flows[n]!.velocity(...at);
        if (!v) continue;
        count++;
        for (const axis of [0, 1, 2] as const) sum[axis] += v[axis];
      }
      texels[place(i, j, layer + k)] = count ? pack(sum.map(v => v / count) as V, kind || 1) : 0;
    }
  const plate = endplateAir(sampled(carAir), sampled(wingAir));
  note(`endplate: air lifts off ${Math.round(100 * plate.lifted)}% of it`);
  const [across, up] = plateBox.dims;
  for (const [set, beside] of [plate.body, plate.wash].entries())
    for (let sheet = 0; sheet < plateBox.sheets; sheet++) {
      const layer = plateBox.layer + set * plateBox.sheets + sheet;
      let held = new Map<number, V>();
      // At the plate's very edge the ideal air whips round it. Leave that rim out, then carry the rest a little way past the outline.
      const inside = (i: number, j: number) => beside(i, j, sheet * plateBox.gap);
      for (let j = 0; j < up; j++) for (let i = 0; i < across; i++) {
        const v = inside(i, j);
        if (v && inside(i - 1, j) && inside(i + 1, j) && inside(i, j - 1) && inside(i, j + 1)) held.set(i + j * across, v);
      }
      const drawn = new Set(held.keys());
      for (let pass = 0; pass < 4; pass++) {
        const next = new Map(held);
        for (let j = 0; j < up; j++) for (let i = 0; i < across; i++) {
          const q = i + j * across;
          if (held.has(q)) continue;
          const near = [i > 0 && q - 1, i < across - 1 && q + 1, q - across, q + across].flatMap(p => (p === false ? [] : (held.get(p) ? [held.get(p)!] : [])));
          if (near.length) next.set(q, [0, 1, 2].map(axis => near.reduce((sum, v) => sum + v[axis]!, 0) / near.length) as V);
        }
        held = next;
      }
      for (const [q, v] of held) texels[place(q % across, Math.floor(q / across), layer)] = pack(v, drawn.has(q) ? 3 : 1);
    }
  return texels;
}

/** Packs the field for `bodyAir`, with a range coder: a bit costs as much as it surprises the odds `codeAir` keeps. */
export function packAir(texels: Uint32Array) {
  const out: number[] = [];
  let low = 0,
    range = 0xffffffff,
    held = 0,
    waiting = 1;
  function shift() {
    if (low < 0xff000000 || low > 0xffffffff) {
      const carry = low > 0xffffffff ? 1 : 0;
      out.push((held + carry) & 255);
      while (--waiting) out.push((255 + carry) & 255);
      held = Math.floor(low / 0x1000000) & 255;
    }
    waiting++;
    low = (low % 0x1000000) * 256;
  }
  const job = codeAir(texels.slice(), (odds, at, bit) => {
    const share = odds[at]!,
      bound = (range >>> 12) * share;
    if (bit) {
      low += bound;
      range -= bound;
      odds[at] = share - (share >> 5);
    } else {
      range = bound;
      odds[at] = share + ((4096 - share) >> 5);
    }
    while (range < 0x1000000) {
      range = (range << 8) >>> 0;
      shift();
    }
    return bit;
  });
  while (!job.next().done);
  for (let i = 0; i < 5; i++) shift();
  return Buffer.from(out).toString("base64");
}
