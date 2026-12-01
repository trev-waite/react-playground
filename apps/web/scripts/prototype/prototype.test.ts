import { describe, expect, test } from "bun:test";
import { gridHoles, PACKING_WIDTHS } from "../../src/app/deck/deckLayout.ts";
import { escapingImports, insertInOrder, isPrototype, packingIndex, parseTarget, prototypeFiles } from "./prototype.ts";

describe("prototype CLI", () => {
  test("names a card as <folder>/<Name> outside the kit and shells", () => {
    expect(parseTarget("text/InkBloom")).toEqual({ folder: "text", name: "InkBloom", slug: "text/InkBloom" });
    expect(() => parseTarget("text/inkBloom")).toThrow("<folder>/<Name>");
    expect(() => parseTarget("InkBloom")).toThrow("<folder>/<Name>");
    expect(() => parseTarget("kit/InkBloom")).toThrow("holds no cards");
  });

  test("writes one card whose component cycles three standalone versions", () => {
    const files = prototypeFiles("InkBloom", "tall");
    expect(Object.keys(files).toSorted()).toEqual([
      "InkBloom.tsx",
      "preview.tsx",
      "v1/InkBloom.module.css",
      "v1/InkBloom.tsx",
      "v2/InkBloom.module.css",
      "v2/InkBloom.tsx",
      "v3/InkBloom.module.css",
      "v3/InkBloom.tsx",
    ]);
    expect(isPrototype(files["InkBloom.tsx"]!)).toBe(true);
    expect(files["InkBloom.tsx"]).toContain('import { InkBloom as Version3 } from "./v3/InkBloom";');
    expect(files["preview.tsx"]).toContain('size: "tall"');
    expect(files["preview.tsx"]).toContain('title: "Ink Bloom"');
    expect(files["preview.tsx"]).toContain("return <InkBloom />;");
    for (const version of ["v1", "v2", "v3"]) expect(escapingImports(files[`${version}/InkBloom.tsx`]!)).toEqual([]);
  });

  test("places a card as late as the grid still packs at every column count", () => {
    const smalls = ["a", "b", "c", "d"].map(slug => ({ slug, size: "small" as const }));
    expect(packingIndex(smalls, { slug: "new", size: "small" })).toBe(4);

    const three = smalls.slice(0, 3);
    const tall = { slug: "new", size: "tall" as const };
    expect(packingIndex(three, tall)).toBe(0);
    for (const width of PACKING_WIDTHS) expect(gridHoles([tall, ...three], width).holes).toEqual([]);
    for (const width of [402, 800]) expect(gridHoles([...three, tall], width).holes.length).toBeGreaterThan(0);

    expect(packingIndex(smalls.slice(0, 1), { slug: "new", size: "large" })).toBeNull();
  });

  test("lists the new card after the one it follows, or first", () => {
    const source = 'export const cardOrder: readonly string[] = [\n  "a/One",\n  "b/Two",\n];\n';
    expect(insertInOrder(source, "c/New", "a/One")).toBe('export const cardOrder: readonly string[] = [\n  "a/One",\n  "c/New",\n  "b/Two",\n];\n');
    expect(insertInOrder(source, "c/New", null)).toBe('export const cardOrder: readonly string[] = [\n  "c/New",\n  "a/One",\n  "b/Two",\n];\n');
    expect(() => insertInOrder(source, "c/New", "z/Gone")).toThrow('"z/Gone"');
  });

  test("finds imports that would break when a version moves up a folder", () => {
    const text = 'import a from "../shared";\nimport b from "./own";\nimport { c } from "@/live/kit/Stage/Stage";\nconst d = import("../lazy");';
    expect(escapingImports(text)).toEqual(["../shared", "../lazy"]);
  });
});
