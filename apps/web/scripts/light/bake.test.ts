import { expect, test } from "bun:test";
import { unpackLight } from "../../src/live/shaders/TinyWorlds/light";
import { openWorld, worlds } from "../../src/live/shaders/TinyWorlds/worlds";
import { cabinLight } from "../../src/live/shaders/TinyWorlds/bakes/cabinLight";
import { cabin } from "../bakeCabin";
import { pack } from "./pack";
import { fingerprint, soup } from "./soup";
import { tracer } from "./trace";

test("a ray meets the nearest triangle in its path, and only within reach", () => {
  // Two unit squares' worth of triangles facing up, at heights 1 and 2.
  const points = Float32Array.from([0, 1, 0, 0, 1, 1, 1, 1, 0, 0, 2, 0, 0, 2, 1, 1, 2, 0]);
  const { cast } = tracer(points);
  expect(cast([0.2, 0, 0.2], [0, 1, 0], 10)).toEqual({ distance: 1, triangle: 0 });
  expect(cast([0.2, 1.5, 0.2], [0, 1, 0], 10)?.triangle).toBe(1);
  expect(cast([0.2, 0, 0.2], [0, 1, 0], 0.5)).toBeUndefined();
  expect(cast([0.9, 0, 0.9], [0, 1, 0], 10)).toBeUndefined();
});

test("a packed bake unpacks to the same levels, including steps too large for one character", () => {
  const size = [7, 5, 3];
  const cells = 7 * 5 * 3;
  const smooth = (cell: number) => 0.5 + 0.4 * Math.sin(cell * 0.3);
  const cliff = (cell: number) => Number(cell % 7 > 3);
  const texels = pack(size, smooth, cliff, smooth, cliff);
  const rgba = unpackLight({ origin: [0, 0, 0], cell: 1, size, fingerprint: "", texels });
  const level = (v: number) => Math.round((Math.round(63 * v) * 255) / 63);
  for (let cell = 0; cell < cells; cell++) {
    expect(rgba[cell * 4]).toBe(level(smooth(cell)));
    expect(rgba[cell * 4 + 2]).toBe(level(smooth(cell)));
  }
  // A jump from 0 to 63 takes two texels to make up, then the cliff holds exactly.
  for (let cell = 0; cell < cells; cell++)
    if (cell % 7 !== 4) expect(rgba[cell * 4 + 1]).toBe(level(cliff(cell)));
});

test("every baked world's light was baked from the set it draws now", async () => {
  for (const scene of await Promise.all(worlds.map(openWorld))) {
    for (const set of [scene, scene.closeup]) {
      if (!set?.light) continue;
      expect(fingerprint(soup(set).points), `${scene.name} changed since its light was baked; run bun run worlds:light`).toBe(
        set.light.fingerprint,
      );
    }
  }
});

test("the cabin's window light was baked from the cabin it lights now", () => {
  expect(fingerprint(soup(cabin).points), "the cabin changed since its light was baked; run bun run worlds:light").toBe(cabinLight.fingerprint);
});
