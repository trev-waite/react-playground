// Run after changing the car's shape: "bun run aero:bake" measures its body, solves the air around it, and solves its
// wake, which needs a C++17 compiler and about 5 minutes. "bun run aero:bake body" leaves the wake alone, and takes about one.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { airShape, saveAirShape } from "./airShape";
import { bodyField, packAir } from "./bodyField";
import { bodyShape } from "./bodyShape";
import { rolling, tunnelMask } from "./tunnelMask";
import { saveWakeShape, wakeShape } from "./wakeShape";

const component = join(import.meta.dir, "../../src/live/shaders/F1Aero");
const { parts, upwash } = bodyShape();
console.log("body", parts, upwash);
// Solved before anything is written, so a solve that fails leaves every file as it was.
const solved = await airShape();
const air = packAir(await bodyField(console.log));
await Bun.write(join(component, "bodyShapeData.ts"), `// Written by scripts/aero/bake.ts: the outside of the drawn car, in square metres and the height of its centre, and the
// upward speed of the air it sends at each wing, over its own speed.
export const measured = {
${Object.entries(parts).map(([part, { area, height }]) => `  ${part}: { area: ${area}, height: ${height} },\n`).join("")}  upwash: { front: ${upwash.front}, rear: ${upwash.rear} },
};
`);
await Bun.write(join(component, "airField.ts"), `// Written by scripts/aero/bake.ts: the solved air around the bodywork, for unpackAir in bodyAir.ts.
export const airField = "${air}";
`);
await saveAirShape(solved);
if (Bun.argv[2] === "body") process.exit();

const corners = [18, 95].flatMap(ride => [0, 100].flatMap(front => [0, 100].map(rear => [ride, front, rear] as const)));
// Midway in ride and front flap. The rear flaps have no middle: they turn right over, so this has them shut.
const holdout = [56.5, 50, 0] as const;
const dir = await mkdtemp(join(tmpdir(), "aero-"));
const program = join(dir, "wake");
async function run(...cmd: string[]) {
  const code = await Bun.spawn(cmd, { stdout: "inherit", stderr: "inherit" }).exited;
  if (code) throw new Error("Tunnel calculation failed with exit code " + code);
}
const length = 11 * 144 * 4;
async function calculate(config: readonly [number, number, number]) {
  const name = config.join("-");
  const output = join(dir, name + ".bin");
  const input = join(dir, name + ".mask");
  await Bun.write(input, tunnelMask(...config));
  await run(program, input, output, ...rolling.map(String));
  const data = new Float32Array(await Bun.file(output).arrayBuffer());
  const half = 13 * 144 * 4;
  if (data.length !== 27 * half || !data.every(Number.isFinite)) throw new Error("Invalid field");
  // Discard the planes nearest the outlet sponge. Reference pressure to
  // the outer corner of each slice to remove the duct pressure gradient.
  const mean = new Float32Array(length);
  let drift = 0;
  for (let i = 0; i < length; i++) {
    mean[i] = (data[i]! + data[i + half]!) / 2;
    if (i % 4 !== 3) drift += (data[i]! - data[i + half]!) ** 2;
  }
  for (let i = 0; i < length; i += 576) {
    const ref = mean[i + 575]!;
    for (let j = i + 3; j < i + 576; j += 4) mean[j]! -= ref;
  }
  console.log(name, "split-window velocity RMS", Math.sqrt(drift / (length * .75)));
  // The wake is still developing between the two mean windows. Remove
  // its linear drift at each cell before looping the resolved fluctuations.
  // A raised-cosine overlap joins the last five blocks to the first five.
  const blocks = new Float64Array(25);
  const history = new Float32Array(20 * length);
  let energy = 0;
  for (let i = 0; i < length; i++) {
    const reference = 575 - i % 576;
    let slope = 0, variance = 0;
    for (let frame = 0; frame < blocks.length; frame++) {
      const k = (frame + 2) * half + i;
      const t = frame - 12;
      const value = data[k]! - (i % 4 === 3 ? data[k + reference]! : 0);
      blocks[frame] = value;
      slope += t * value;
      variance += t * t;
    }
    slope /= variance;
    let sum = 0;
    for (let frame = 0; frame < 20; frame++) {
      const blend = frame < 4 ? .5 + .5 * Math.cos(Math.PI * frame / 4) : 0;
      const start = blocks[frame]! - slope * (frame - 12);
      const end = blend ? blocks[frame + 20]! - slope * (frame + 8) : 0;
      const value = start + blend * (end - start);
      blocks[frame] = value;
      sum += value;
    }
    for (let frame = 0; frame < 20; frame++) {
      const value = blocks[frame]! - sum / 20;
      history[frame * length + i] = value;
      if (i % 4 !== 3) energy += value * value;
    }
  }
  const rms = Math.sqrt(energy / (history.length * .75));
  if (!(rms > 0)) throw new Error("No resolved velocity fluctuations for " + name);
  console.log(name, "detrended velocity RMS", rms);
  return { mean, history, rms };
}

// Taken first, so that a shape edited while the tunnel runs still counts as changed.
const shape = await wakeShape();
try {
  await run("c++", "-std=c++17", "-O3", "-march=native", join(import.meta.dir, "wake.cpp"), "-o", program);
  const cases = [...corners, holdout];
  const results: Awaited<ReturnType<typeof calculate>>[] = [];
  for (let i = 0; i < cases.length; i += 5) results.push(...await Promise.all(cases.slice(i, i + 5).map(calculate)));
  const { mean: check, history, rms } = results.pop()!;
  const fields = results.map(result => result.mean);
  // Retain the midpoint phase relationships. Independently phased runs
  // would cancel if we interpolated their instantaneous velocities.
  const amplitudes = results.map(result => result.rms / rms);
  const peaks = [0, 0, 0, 0];
  history.forEach((v, i) => { peaks[i % 4] = Math.max(peaks[i % 4]!, Math.abs(v)); });
  const motion = Uint8Array.from(history, (v, i) => 128 + Math.round(127 * v / Math.max(1e-9, peaks[i % 4]!)));
  // Orthogonal projection on a constant and three signed setup coordinates.
  const modes = Array.from({ length: 4 }, (_, m) => Float32Array.from(check, (_, i) => fields.reduce((sum, f, j) => sum + f[i]! * (m === 0 || j & (8 >> m) ? 1 : -1) / 8, 0)));
  const scales = modes.flatMap(mode => Array.from({ length: 4 }, (_, c) => Math.max(...mode.filter((_, i) => i % 4 === c).map(Math.abs), 1e-6) / 127));
  const bytes = Int8Array.from(modes.flatMap((mode, m) => Array.from(mode, (v, i) => Math.round(v / scales[m * 4 + i % 4]!))));
  for (let c = 0; c < 4; c++) {
    let error = 0;
    for (let i = c; i < length; i += 4) error += (bytes[i]! * scales[c]! - bytes[3 * length + i]! * scales[12 + c]! - check[i]!) ** 2;
    console.log(["axial", "vertical", "lateral", "pressure"][c], "holdout RMSE", Math.sqrt(error / (length / 4)));
  }
  await Bun.write(join(component, "wakeData.ts"), `// Written by scripts/aero/bake.ts: the wake's mean and its first-order response to each setup control.
// Each station stores signed axial, vertical and lateral velocities and relative pressure.
export const wakeScales = [${scales.join(", ")}];
export const motionScale = [${peaks.join(", ")}];
export const motionGain = [${amplitudes.join(", ")}];
export const wakeBytes = "${Buffer.from(bytes.buffer).toString("base64")}";
`);
  await Bun.write(join(component, "wakeMotion.ts"), `// Written by scripts/aero/bake.ts: 20 frames of the wake's unsteady velocity and pressure.
export const wakeMotion = "${Buffer.from(motion).toString("base64")}";
`);
  await saveWakeShape(shape);
} finally { await rm(dir, { recursive: true, force: true }); }
