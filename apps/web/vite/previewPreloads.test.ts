import { describe, expect, test } from "bun:test";
import type { Rolldown } from "vite";
import { previewPreloads, previewPreloadTags, strayStyles } from "./previewPreloads.ts";

function chunk(fileName: string, options: { entry?: boolean; facade?: string; imports?: string[]; size?: number; css?: string[]; modules?: string[] } = {}) {
  return {
    type: "chunk",
    fileName,
    isEntry: options.entry ?? false,
    facadeModuleId: options.facade ?? null,
    imports: options.imports ?? [],
    code: "x".repeat(options.size ?? 10),
    moduleIds: options.modules ?? [],
    viteMetadata: { importedCss: new Set(options.css), importedAssets: new Set() },
  } as unknown as Rolldown.OutputChunk;
}

describe("previewPreloads", () => {
  test("preloads the previews asked for and their imports, lightest first, skipping the entry's imports and lazy chunks", () => {
    const files = [
      chunk("assets/index.js", { entry: true, imports: ["assets/vendor.js"] }),
      chunk("assets/vendor.js"),
      chunk("assets/preview-a.js", { facade: "/src/live/shaders/Glow/preview.tsx", imports: ["assets/vendor.js", "assets/Switch.js"], size: 900 }),
      chunk("assets/preview-b.js", { facade: "/src/live/controls/Stepper/preview.tsx", imports: ["assets/Switch.js"], size: 40 }),
      chunk("assets/Switch.js", { size: 20 }),
      chunk("assets/engine.js", { facade: "/src/live/shaders/Glow/Glow.tsx" }),
      { type: "asset", fileName: "assets/style.css" } as unknown as Rolldown.OutputAsset,
    ];
    const bundle = Object.fromEntries(files.map(file => [file.fileName, file])) as Rolldown.OutputBundle;
    expect(previewPreloads(bundle, ["controls", "shaders/Glow"])).toEqual(["assets/Switch.js", "assets/preview-b.js", "assets/preview-a.js"]);
  });

  test("a family brings every component on its card, and other cards stay lazy", () => {
    const files = [
      chunk("controls-a.js", { facade: "/src/live/controls/Switch/preview.tsx", imports: ["shared.js"] }),
      chunk("controls-b.js", { facade: "/src/live/controls/Stepper/preview.tsx", imports: ["shared.js"] }),
      chunk("shared.js"),
      chunk("other.js", { facade: "/src/live/controlsExtra/Card/preview.tsx" }),
      chunk("more.js", { facade: "/src/live/text/WordClock/preview.tsx" }),
    ];
    const bundle = Object.fromEntries(files.map(file => [file.fileName, file])) as Rolldown.OutputBundle;
    expect(previewPreloads(bundle, ["controls"]).sort()).toEqual(["controls-a.js", "controls-b.js", "shared.js"]);
  });
});

test("strayStyles finds the styles a preview waits for but never uses, and lets shared ones be", () => {
  const glow = "/src/live/shaders/Glow/preview.tsx",
    stepper = "/src/live/controls/Stepper/preview.tsx";
  const imports: Record<string, string[]> = { [glow]: ["/glow.css", "/kit.ts"], [stepper]: ["/stepper.css", "/kit.ts"], "/kit.ts": ["/kit.css"] };
  const strays = (files: Rolldown.OutputChunk[]) =>
    strayStyles(Object.fromEntries(files.map(file => [file.fileName, file])) as Rolldown.OutputBundle, id => imports[id] ?? []);
  const kit = chunk("kit.js", { modules: ["/kit.ts", "/kit.css"] });
  expect(strays([
    chunk("a.js", { facade: glow, imports: ["kit.js"], modules: [glow, "/glow.css"] }),
    chunk("b.js", { facade: stepper, imports: ["kit.js"], modules: [stepper, "/stepper.css"] }),
    kit,
  ])).toEqual([]);
  expect(strays([
    chunk("a.js", { facade: glow, imports: ["all.js"], modules: [glow] }),
    chunk("b.js", { facade: stepper, imports: ["kit.js"], modules: [stepper, "/stepper.css"] }),
    chunk("all.js", { imports: ["kit.js"], modules: ["/glow.css", "/stepper.css"] }),
    kit,
  ])).toEqual([{ slug: "shaders/Glow", style: "/stepper.css" }]);
});

describe("previewPreloadTags", () => {
  test("asks for a stylesheet the previews share once, ahead of the code that waits for it", () => {
    const files = [
      chunk("preview-a.js", { facade: "/src/live/controls/Switch/preview.tsx", css: ["previews.css"], size: 10 }),
      chunk("preview-b.js", { facade: "/src/live/controls/Stepper/preview.tsx", css: ["previews.css"], size: 20 }),
      chunk("other.js", { facade: "/src/live/text/WordClock/preview.tsx", css: ["other.css"] }),
    ];
    const bundle = Object.fromEntries(files.map(file => [file.fileName, file])) as Rolldown.OutputBundle;
    const attrs = previewPreloadTags(bundle, ["controls"], "/base/").map(tag => tag.tag === "link" && [tag.attrs.rel, tag.attrs.href]);
    expect(attrs).toEqual([["preload", "/base/previews.css"], ["modulepreload", "/base/preview-a.js"], ["modulepreload", "/base/preview-b.js"]]);
  });
});
