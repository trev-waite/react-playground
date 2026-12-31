import type { Page } from "playwright";
import { flight, GRID } from "../src/live/shaders/MeasuredBoxes/Murmuration/flightShaders.ts";
import { createFlock, MINDED, STEP } from "../src/live/shaders/MeasuredBoxes/Murmuration/flock.ts";
import { HALF } from "../src/live/shaders/MeasuredBoxes/Murmuration/shaders.ts";

export async function checkFlight(page: Page) {
  let state = 7;
  const flock = createFlock(3900, HALF, () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const result = await page.evaluate(async ({ code, grid, seed, step, minded }) => {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("The test browser needs a WebGPU adapter.");
    const device = await adapter.requestDevice();
    const { queue } = device;
    const { STORAGE, COPY_SRC, COPY_DST, MAP_READ, UNIFORM } = GPUBufferUsage;
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
    const count = seed.length / 16;
    const bytes = seed.length * 4;
    const birds = () => buffer(bytes, STORAGE | COPY_SRC | COPY_DST);
    const a = birds(), b = birds();
    const heads = buffer(grid ** 3 * 4, STORAGE | COPY_DST);
    const links = buffer(count * 4, STORAGE);
    const weather = buffer(64, UNIFORM | COPY_DST);
    const read = buffer(bytes, MAP_READ | COPY_DST);
    // Expose the selected indices only in the diagnostic pass.
    const diagnostic = code.replace("moved[i]=b;", "b.position=vec3f(first.xyz&vec3u(8191u)); b.own=f32(first.w&8191u); b.velocity=vec3f(last.xyz&vec3u(8191u)); moved[i]=b;");
    const pipeline = (source: string, entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: source }), entryPoint } });
    const [sort, fly, inspect] = await Promise.all([pipeline(code, "sort"), pipeline(code, "fly"), pipeline(diagnostic, "fly")]);
    function bind(p: GPUComputePipeline, ...inputs: GPUBuffer[]) {
      return device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: inputs.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    }
    const phases = [a, b].map((from, index) => {
      const to = index ? a : b;
      return { to, sort: bind(sort, from, heads, links), fly: bind(fly, from, heads, links, to, weather), inspect: bind(inspect, from, heads, links, to, weather) };
    });
    const centers: [number, number, number][] = [];
    async function run(frame: number, hunt: boolean, diagnose = false) {
      const phase = phases[frame % 2]!;
      const t = frame * step;
      const attack = hunt && t >= 5 && t < 8;
      const gap = hunt && t >= 6.5 ? Math.max(0, 52 * (1 - (t - 6.5) / 1.65)) : 0;
      const [x, y, z] = centers[frame] ?? [0, 0, 0];
      queue.writeBuffer(weather, 0, new Float32Array([attack ? x + (t - 6.5) * 80 : 1000, y, z, t, 80, 0, 0, gap, x, y, z, 0, 0, 1, 0, 0]));
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(heads);
      const pass = encoder.beginComputePass();
      pass.setPipeline(sort);
      pass.setBindGroup(0, phase.sort);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.setPipeline(diagnose ? inspect : fly);
      pass.setBindGroup(0, diagnose ? phase.inspect : phase.fly);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      encoder.copyBufferToBuffer(phase.to, 0, read, 0, bytes);
      queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = new Float32Array(read.getMappedRange().slice(0));
      read.unmap();
      return data;
    }
    const initial = new Float32Array(seed);
    // An isolated line in a single cell, with ties broken by bird index.
    for (let i = 0; i < 15; i++) initial.set([80 + i * i / 64, 12, 0], i * 16);
    queue.writeBuffer(a, 0, initial);
    const picked = await run(0, false, true);
    for (let i = 0; i < 15; i++) {
      const nearest = Array.from({ length: 15 }, (_, j) => j).filter(j => j !== i).sort((j, k) => Math.abs(j * j - i * i) - Math.abs(k * k - i * i));
      if (nearest.slice(0, minded).some((j, k) => picked[i * 16 + k] !== j)) throw new Error("The GPU chose the wrong neighbours." + JSON.stringify([i, nearest, Array.from(picked.slice(i * 16, i * 16 + 7))]));
    }
    let last = new Float32Array();
    const rolled = new Set<number>();
    const near = new Set<number>();
    const reach: number[] = [];
    let split = 0, settled = 0, nearest = Infinity, extent = 0;
    for (const hunt of [false, true]) {
      queue.writeBuffer(a, 0, new Float32Array(seed));
      for (let frame = 0; frame < 660; frame++) {
        const data = await run(frame, hunt);
        last = data;
        const t = frame * step;
        let x = 0, y = 0, z = 0, square = 0;
        for (let i = 0; i < count; i++) {
          const at = i * 16;
          const px = data[at]!, py = data[at + 1]!, pz = data[at + 2]!;
          x += px; y += py; z += pz;
          square += px * px + py * py + pz * pz;
          if (hunt && t >= 5 && t < 8) {
            const distance = Math.hypot(px - centers[frame]![0] - (t - 6.5) * 80, py - centers[frame]![1], pz - centers[frame]![2]);
            nearest = Math.min(nearest, distance);
            if (distance < 27) near.add(i);
          }
          if (hunt && t >= 5 && t < 9 && Math.abs(data[at + 7]!) > 1.15) rolled.add(i);
          if (frame === 659) extent = Math.max(extent, Math.abs(px), Math.abs(py), Math.abs(pz));
        }
        const radius = Math.sqrt((square - (x * x + y * y + z * z) / count) / count);
        if (!hunt) { reach.push(radius); centers.push([x / count, y / count, z / count]); }
        else {
          settled = radius / reach[frame]!;
          if (t < 10) split = Math.max(split, settled);
        }
      }
    }
    // The flock as it has flown, across cells. A bird whose seven all lie within a cell's width must have found every one.
    const chosen = await run(660, false, true);
    let compared = 0;
    for (let i = 0; i < count; i += 7) {
      const from = (j: number) => Math.hypot(last[i * 16]! - last[j * 16]!, last[i * 16 + 1]! - last[j * 16 + 1]!, last[i * 16 + 2]! - last[j * 16 + 2]!);
      const closest = Array.from({ length: count }, (_, j) => (j === i ? Infinity : from(j))).sort((a, b) => a - b).slice(0, minded);
      if (closest.at(-1)! >= 4) continue;
      compared++;
      for (const [k, distance] of closest.entries()) {
        const found = from(chosen[i * 16 + k]!);
        if (Math.abs(found - distance) > 0.01) throw new Error(`Bird ${i} minds one ${found} away, not its neighbour at ${distance}.`);
      }
    }
    device.destroy();
    return { nearest, extent, split, settled, rolled: rolled.size, distant: [...rolled].filter(i => !near.has(i)).length, compared };
  }, { code: flight, grid: GRID, seed: Array.from(flock.seed), step: STEP, minded: MINDED });
  if (!(result.nearest < 6 && result.extent < HALF && result.split > 1.15 && result.settled < 1.15 && result.rolled > flock.count * 0.7 && result.distant > 300 && result.compared > 50)) {
    throw new Error(`Starlings should pass the alarm, split, and close again. ${JSON.stringify(result)}`);
  }
}
