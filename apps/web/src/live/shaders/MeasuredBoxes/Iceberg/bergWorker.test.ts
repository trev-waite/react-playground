import { afterAll, expect, test } from "bun:test";
import type { Job, Made } from "./bergWorker";
import { distanceAt } from "./shape";

const worker = new Worker(new URL("./bergWorker.ts", import.meta.url), { type: "module" });
afterAll(() => worker.terminate());

const ask = (job: Job) =>
  new Promise<Made>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Made>) => resolve(data);
    worker.onerror = event => reject(new Error(event.message));
    worker.postMessage(job);
  });

test("grows a berg, then breaks piece after piece off what is left of it", async () => {
  const { id, grown } = await ask({ id: 4, berg: 0, seed: 37, side: Math.PI, facing: 0 });
  expect(id).toBe(4);
  expect(grown!.mesh.triangles.length).toBeGreaterThan(1000);
  let { shape } = grown!.body;
  for (const [cut, way] of ([[1, 0, 0], [0, 0, 1]] as const).entries()) {
    const { broken } = await ask({ id: 5 + cut, berg: 0, way, share: 0.13, cut });
    const { piece, rest, rim } = broken!;
    expect((piece.shape.volume + rest.shape.volume) / shape.volume).toBeCloseTo(1, 1);
    expect(piece.shape.volume).toBeLessThan(rest.shape.volume);
    expect(Math.min(piece.mesh.triangles.length, rest.mesh.triangles.length)).toBeGreaterThan(100);
    // What crumbles off starts at the skin, and flies away from it.
    expect(rim.length).toBeGreaterThan(60);
    for (let i = 0; i < rim.length; i += 6) {
      expect(Math.abs(distanceAt(shape, rim[i]!, rim[i + 1]!, rim[i + 2]!))).toBeLessThan(0.4);
      expect(Math.hypot(rim[i + 3]!, rim[i + 4]!, rim[i + 5]!)).toBeCloseTo(1, 3);
    }
    shape = rest.shape;
  }
});

test("a berg it never grew does not break", async () => {
  expect(await ask({ id: 9, berg: 7, way: [1, 0, 0], share: 0.13, cut: 3 })).toEqual({ id: 9 });
});
