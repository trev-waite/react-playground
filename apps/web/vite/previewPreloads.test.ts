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

describe("strayStyles", () => {
  const glow = "/src/live/shaders/Glow/preview.tsx",
    stepper = "/src/live/controls/Stepper/preview.tsx";
  const imports: Record<string, string[]> = {
    "/index.html": ["/app.css", "/kit.ts"],
    [glow]: ["/glow.css", "/kit.ts"],
    [stepper]: ["/stepper.css", "/kit.ts"],
    "/kit.ts": ["/kit.css"],
  };
  const entry = chunk("index.js", { entry: true, facade: "/index.html", imports: ["kit.js"], modules: ["/app.css"], css: ["index.css"] });
  const kit = chunk("kit.js", { modules: ["/kit.ts", "/kit.css"], css: ["kit.css"] });
  const sheet = (fileName: string) => ({ type: "asset", fileName }) as unknown as Rolldown.OutputAsset;
  const strays = (...files: (Rolldown.OutputChunk | Rolldown.OutputAsset)[]) =>
    strayStyles(Object.fromEntries([entry, kit, sheet("index.css"), sheet("kit.css"), ...files].map(file => [file.fileName, file])) as Rolldown.OutputBundle, id => imports[id] ?? []);

  test("lets a preview's own styles be, and those it shares", () => {
    expect(strays(
      chunk("a.js", { facade: glow, imports: ["kit.js"], modules: [glow, "/glow.css"], css: ["a.css"] }),
      chunk("b.js", { facade: stepper, imports: ["kit.js"], modules: [stepper, "/stepper.css"], css: ["b.css"] }),
      sheet("a.css"),
      sheet("b.css"),
    )).toEqual([]);
  });

  test("finds another card's styles in a stylesheet two previews share, though their scripts are apart", () => {
    expect(strays(
      chunk("a.js", { facade: glow, modules: [glow, "/glow.css"], css: ["all.css"] }),
      chunk("b.js", { facade: stepper, modules: [stepper, "/stepper.css"], css: ["all.css"] }),
      sheet("all.css"),
    )).toEqual([{ by: "shaders/Glow", style: "/stepper.css" }, { by: "controls/Stepper", style: "/glow.css" }]);
  });

  test("finds a card's styles among those every page waits for", () => {
    const shell = chunk("index.js", { entry: true, facade: "/index.html", imports: ["all.js"], modules: ["/app.css"], css: ["index.css"] });
    expect(strays(shell, chunk("all.js", { modules: ["/glow.css"], css: ["all.css"] }), sheet("all.css"))).toEqual([{ by: "every page", style: "/glow.css" }]);
    expect(strays(sheet("style.css"))).toEqual([{ by: "every page", style: "style.css" }]);
  });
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
