import { MARCH } from "./air";
import { computeKernel, drawKernel } from "./device";
import { COLORS, EVEN, PILE, PRESS, PUSH } from "./cloudFlow";
import { BALL, TABLE_TOP } from "./cloudGlass";
import { CAUSTIC, CAUSTIC_SAMPLES, FADE, SHADE, THROWN } from "./light";
import { DRIFT, SPECKS, UNCROWD } from "./motes";
import { RINGS, SWELL } from "./water";

/** What shaders call the things they are given. The bindings go by these names too. */
const frame = "uniform: Frame";
const smooth_ = "sampler";
const volume = "texture_3d<f32>";
const flat = "texture_2d<f32>";
const written = "texture_storage_2d<rgba16float, write>";
const written3 = "texture_storage_3d<rgba16float, write>";

/** Every step of the cloud and its picture, made ready side by side. */
export async function kernels(device: GPUDevice, format: GPUTextureFormat) {
  const cells = "storage, read_write: array<f32>";
  const waves = { swell: flat, tiled: "sampler", rings: flat };
  const table = { thrown: flat, caustic: flat };
  const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const added: GPUBlendComponent = { srcFactor: "constant", dstFactor: "one" };
  const faded: GPUBlendComponent = { srcFactor: "zero", dstFactor: "one-minus-constant" };
  const [swell, drift, specks, march, thrown, caustic, fade, mirrored, sunken, top, ball, ring, push, pile, press, pressOdd, even, colors, uncrowd] = await Promise.all([
    computeKernel(device, "swell", { frame, level: written }, SWELL),
    computeKernel(device, "motes", { frame, flow: volume, smooth_, motes: "storage, read_write: array<vec4f>", crowd: "storage, read_write: array<atomic<u32>>" }, DRIFT),
    drawKernel(device, "specks", { frame, sky: flat, rings: flat, smooth_, motes: "storage, read: array<vec4f>" }, SPECKS, { format: "rgba8unorm", blend: { color: over, alpha: over } }, "point-list"),
    computeKernel(device, "air", { frame, colors: volume, sky: flat, smooth_, ...waves, front: written, mirror: written }, MARCH),
    computeKernel(device, "thrown", { frame, colors: volume, sky: flat, smooth_, thrown: written }, THROWN),
    drawKernel(device, "caustic", { smooth_, ...waves }, CAUSTIC, { format: "r16float", blend: { color: added, alpha: added } }, "triangle-list", CAUSTIC_SAMPLES),
    drawKernel(device, "fade", {}, FADE, { format: "r16float", blend: { color: faded, alpha: faded } }, "triangle-list", CAUSTIC_SAMPLES),
    computeKernel(device, "shade", { smooth_, ...table, shade_: written }, SHADE),
    computeKernel(device, "sunken", { smooth_, ...table, shade_: written }, SHADE, { grounded: 0 }),
    drawKernel(device, "table", { frame, smooth_, ...table }, TABLE_TOP, { format }, "triangle-strip"),
    drawKernel(device, "ball", { frame, colors: volume, sky: flat, smooth_, ...waves, ...table, shade: flat, sunken: flat, front: flat, mirror: flat, specks: flat }, BALL, { format }, "triangle-strip"),
    computeKernel(device, "rings", { rings: flat, rung: written, frame }, RINGS),
    computeKernel(device, "push", { frame, flow: volume, colors: volume, smooth_, crowd: "storage, read: array<u32>", pushed: written3 }, PUSH),
    computeKernel(device, "pile", { pushed: volume, piled: cells, open: "storage, read_write: array<u32>" }, PILE),
    computeKernel(device, "press", { piled: "storage, read: array<f32>", open: "storage, read: array<u32>", pressure: cells }, PRESS),
    computeKernel(device, "press odd", { piled: "storage, read: array<f32>", open: "storage, read: array<u32>", pressure: cells }, PRESS, { odd: 1 }),
    computeKernel(device, "even", { pushed: volume, pressure: "storage, read: array<f32>", flow: written3 }, EVEN),
    computeKernel(device, "colors", { frame, flow: volume, colors: volume, smooth_, carried: written3 }, COLORS),
    computeKernel(device, "uncrowd", { crowd: "storage, read_write: array<u32>" }, UNCROWD),
  ]);
  return { swell, drift, specks, march, thrown, caustic, fade, mirrored, sunken, top, ball, ring, push, pile, press, pressOdd, even, colors, uncrowd };
}
